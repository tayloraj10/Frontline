"""Money movement for Hire jobs on Stripe.

Model: the customer saves a payment method (Checkout setup mode). When a cleaner takes the job it is
charged the full price into the platform balance (that is the hold; hold_status 'held'). On release
the cleaner's share is transferred to their Connect account and the platform keeps the fee. On
cancel or refund the charge is refunded. Each call carries an idempotency key per job so a retry
after a crash never double-charges or double-pays.

Everything is a no-op when the active Stripe mode has no key, so local dev and seeded demo jobs keep
working as status flags only. A job's charge, payout and refund all happen in the mode the job was charged
in (marketplace_jobs.livemode), so flipping STRIPE_LIVE never strands a held job.
"""

import logging
from uuid import UUID

import stripe
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.services import connect
from app.services import payments as payments_service
from app.services import stripe_mode
from app.services.checkout_methods import PAYMENT_METHOD_TYPES, create_checkout_session
from app.services.stripe_return import stripe_return_url

logger = logging.getLogger(__name__)


class PaymentError(Exception):
    pass


def is_configured(mode: stripe_mode.Mode | None = None) -> bool:
    return stripe_mode.is_configured(mode)


def _client(mode: stripe_mode.Mode | None = None) -> stripe.StripeClient:
    return stripe_mode.client(mode)


def _job_mode(job: dict) -> stripe_mode.Mode:
    """The mode a job's money lives in. Jobs from before the switch have livemode false (sandbox)."""
    return stripe_mode.mode_of(bool(job.get("livemode")))


async def _customer_id(db: AsyncSession, user_id: UUID) -> str | None:
    column = stripe_mode.col("stripe_customer_id")
    row = (await db.execute(text(f"SELECT {column} AS c FROM profiles WHERE id = :u"), {"u": user_id})).first()
    return row.c if row else None


def _cards(customer_id: str) -> list:
    """Saved payment methods of any kind we offer, newest first. The newest is the one shown and charged, so
    "Change" is just adding one."""
    saved = _client().payment_methods.list(params={"customer": customer_id}).data
    usable = [pm for pm in saved if pm.type in (*PAYMENT_METHOD_TYPES, "link")]
    return sorted(usable, key=lambda pm: pm.created, reverse=True)


async def _set_card_flag(db: AsyncSession, user_id: UUID, has_card: bool) -> None:
    column = stripe_mode.col("hire_card_on_file")
    await db.execute(text(f"UPDATE profiles SET {column} = :c WHERE id = :u"), {"c": has_card, "u": user_id})
    await db.commit()


async def card_status(db: AsyncSession, user_id: UUID) -> dict:
    if not is_configured():
        return {"configured": False, "has_card": True}
    customer_id = await _customer_id(db, user_id)
    cards = _cards(customer_id) if customer_id else []
    # After a card change the old cards are still attached. Drop them so only the card the person sees stays saved.
    for old in cards[1:]:
        try:
            _client().payment_methods.detach(old.id)
        except stripe.StripeError:
            logger.warning("Could not detach replaced card %s for user %s", old.id, user_id)
    await _set_card_flag(db, user_id, bool(cards))
    if not cards:
        return {"configured": True, "has_card": False}
    newest = cards[0]
    if newest.type != "card":  # a Link method has no card number to show
        return {"configured": True, "has_card": True, "brand": newest.type}
    return {"configured": True, "has_card": True, "brand": newest.card.brand, "last4": newest.card.last4}


async def remove_card(db: AsyncSession, user_id: UUID) -> dict:
    """Detaches every saved card. Jobs already taken were charged when accepted, so they are unaffected; open jobs
    drop off the board (it only lists posters with a card) until a card is added again."""
    if not is_configured():
        raise PaymentError("Payments are not configured.")
    customer_id = await _customer_id(db, user_id)
    try:
        for pm in _cards(customer_id) if customer_id else []:
            _client().payment_methods.detach(pm.id)
    except stripe.StripeError as e:
        logger.exception("Stripe card removal failed for user %s", user_id)
        raise PaymentError("Could not remove the payment method. Try again in a moment.") from e
    await _set_card_flag(db, user_id, False)
    return {"configured": True, "has_card": False}


async def create_card_setup_url(db: AsyncSession, user_id: UUID, return_path: str, from_app: bool = False) -> str:
    if not is_configured():
        raise PaymentError("Payments are not configured.")
    customer_id = await payments_service.get_or_create_customer(db, "user", user_id, None, None)
    base = settings.frontend_url.rstrip("/")
    session = create_checkout_session(
        _client(),
        {
            "mode": "setup",
            "customer": customer_id,
            "currency": "usd",
            "success_url": stripe_return_url(base, return_path, "", from_app),
            "cancel_url": stripe_return_url(base, return_path, "", from_app),
        }
    )
    if not session.url:
        raise PaymentError("Stripe did not return a checkout URL.")
    return session.url


def charge_total(job: dict) -> int:
    """What the hirer's card is charged: the posted price plus the service fee on fee-on-top jobs."""
    fee = (job.get("platform_fee_cents") or 0) if job.get("fee_on_top") else 0
    return job["price_cents"] + fee


async def charge_job(db: AsyncSession, job: dict) -> str | None:
    """Charges the customer's saved card for the job price in the current mode. Returns the PaymentIntent id
    (None when payments are off); the caller stores it with livemode = stripe_mode.is_live(). Raises
    PaymentError with a message safe to show."""
    if not is_configured():
        return None
    customer_id = await _customer_id(db, job["customer_id"])
    try:
        cards = _cards(customer_id) if customer_id else []
    except stripe.StripeError as e:
        logger.exception("Stripe card lookup failed for job %s", job["id"])
        raise PaymentError("The person who posted this job has no usable payment method on file.") from e
    if not cards:
        raise PaymentError("The person who posted this job has no payment method on file.")
    try:
        pi = _client().payment_intents.create(
            params={
                "amount": charge_total(job),
                "currency": "usd",
                "customer": customer_id,
                "payment_method": cards[0].id,
                "payment_method_types": [cards[0].type],
                "off_session": True,
                "confirm": True,
                "description": f"Frontline Hire: {job['title']}"[:200],
                "transfer_group": f"job_{job['id']}",
                "metadata": {"job_id": str(job["id"])},
            },
            options={"idempotency_key": f"mk-charge-{job['id']}-{job.get('claim_count') or 0}"},
        )
    except stripe.CardError as e:
        raise PaymentError("The customer's payment was declined, so this job cannot be taken right now.") from e
    except stripe.StripeError as e:
        logger.exception("Stripe charge failed for job %s", job["id"])
        raise PaymentError("Payment could not be processed. Try again in a moment.") from e
    if pi.status != "succeeded":
        raise PaymentError("The customer's payment needs extra verification, so this job cannot be taken right now.")
    return pi.id


async def pay_out(db: AsyncSession, job: dict) -> str | None:
    """Transfers the cleaner's share. Returns the transfer id, or None when there is nothing to move
    (payments off, or a job that was never charged through Stripe)."""
    pool_job = bool(job.get("pool_id"))
    house_job = bool(job.get("house_funded"))
    mode = _job_mode(job)
    if not is_configured(mode) or not (job.get("stripe_payment_intent_id") or pool_job or house_job):
        return None
    if job.get("stripe_transfer_id"):
        return job["stripe_transfer_id"]
    account_id, _ = await connect.account_for(db, job["cleaner_id"], mode)
    if not account_id:
        raise PaymentError("The cleaner has not set up payouts yet.")
    payout = job["price_cents"] if job.get("fee_on_top") else job["price_cents"] - (job["platform_fee_cents"] or 0)
    try:
        client = _client(mode)
        params = {
            "amount": payout,
            "currency": "usd",
            "destination": account_id,
            "transfer_group": f"job_{job['id']}",
            "metadata": {"job_id": str(job["id"])},
        }
        if pool_job:  # paid from the platform balance the contributions sit in
            params["metadata"]["pool_id"] = str(job["pool_id"])
        elif house_job:  # paid from the platform balance Frontline topped up
            params["metadata"]["house_funded"] = "true"
        else:
            params["source_transaction"] = client.payment_intents.retrieve(job["stripe_payment_intent_id"]).latest_charge
        transfer = client.transfers.create(
            params=params,
            options={"idempotency_key": f"mk-transfer-{job['id']}"},
        )
    except stripe.StripeError as e:
        logger.exception("Stripe transfer failed for job %s", job["id"])
        msg = getattr(e, "user_message", None) or e
        if getattr(e, "code", None) == "balance_insufficient":
            msg = "the Frontline balance in Stripe is too low. Add funds in Stripe, then retry"
        raise PaymentError(f"Stripe could not send the payout: {msg}") from e
    return transfer.id


async def refund(job: dict) -> None:
    """Refunds the customer's charge in full. No-op when there was no Stripe charge."""
    mode = _job_mode(job)
    if not is_configured(mode) or not job.get("stripe_payment_intent_id"):
        return
    try:
        _client(mode).refunds.create(
            params={"payment_intent": job["stripe_payment_intent_id"]},
            options={"idempotency_key": f"mk-refund-{job['id']}-{job.get('claim_count') or 0}"},
        )
    except stripe.StripeError as e:
        logger.exception("Stripe refund failed for job %s", job["id"])
        raise PaymentError(f"Stripe could not refund the payment: {getattr(e, 'user_message', None) or e}") from e
