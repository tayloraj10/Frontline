"""Stripe one-time Checkout plumbing for sponsorships (payments use case 3 in
dev-docs/payments-scoping-2026-08-20.md), funding-only scope: a sponsor (individual user
or partner business) pays to fund a specific cleanup event or a geo area. No Stripe
Connect / payout rails here -- money collected sits with the platform. "released" is a
manual admin-tracked status flag (see release_sponsorship), not a real transfer out,
until Connect + legal/tax review happens.

Admin-only for now (see app/api/routes/sponsorships.py) -- same dual-gate pattern
(is_admin + shared secret) as subscriptions, until this is deliberately opened up.
"""

import json
import logging
from typing import Literal
from uuid import UUID

import stripe
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.services import stripe_mode
from app.services.checkout_methods import create_checkout_session
from app.services.admin_roles import can_see_house_tag
from app.services import connect as connect_service
from app.services import payments as payments_service
from app.services.game_settings import (
    MIN_SMALL_PAYMENT_CENTS,
    max_payment_cents,
    max_payment_message,
    min_payment_cents,
    min_payment_message,
    platform_fee_cents,
    platform_fee_percent,
)

logger = logging.getLogger(__name__)

SponsorType = Literal["user", "business"]
TargetType = Literal["cleanup_event", "geo_unit", "general", "site", "area", "group"]
Model = Literal["general", "site", "group_area", "group_support"]


def _client() -> stripe.StripeClient:
    return stripe_mode.client()


class AmountLimitError(ValueError):
    """Amount is under the minimum or over the maximum payment."""


async def create_sponsorship_checkout_session(
    db: AsyncSession,
    *,
    sponsor_type: SponsorType,
    sponsor_user_id: UUID | None,
    sponsor_business_id: UUID | None,
    target_type: TargetType,
    target_cleanup_id: UUID | None,
    target_geo_unit_id: UUID | None,
    amount_cents: int,
    message: str | None,
    success_url: str,
    cancel_url: str,
    model: Model = "general",
    payout_rule: dict | None = None,
    cap_per_user_cents: int | None = None,
    site_label: str | None = None,
    site_latitude: float | None = None,
    site_longitude: float | None = None,
    site_radius_meters: int | None = None,
    area_wkt: str | None = None,
    area_source: str | None = None,
    area_name: str | None = None,
    target_group_id: UUID | None = None,
    open_to_additions: bool = True,
    starts_at=None,
    house_funded_by: UUID | None = None,
) -> str:
    """Starts a sponsorship and returns the URL to send the person to. With house_funded_by set (an admin
    funding from the Frontline balance) there is no Checkout: the row is created already funded, with no fee,
    and the returned URL is just success_url."""
    house = house_funded_by is not None
    if house and model not in ("site", "group_area"):
        raise ValueError("Only sites and areas can be funded from the Frontline balance.")
    # A general fund donation has the small $5 floor; every place or group sponsorship uses min_payment_cents.
    if model == "general":
        if amount_cents < MIN_SMALL_PAYMENT_CENTS:
            raise AmountLimitError(min_payment_message(MIN_SMALL_PAYMENT_CENTS, "donation"))
    else:
        min_cents = await min_payment_cents(db)
        if amount_cents < min_cents:
            raise AmountLimitError(min_payment_message(min_cents, "sponsorship"))
    max_cents = await max_payment_cents(db)
    if amount_cents > max_cents:
        raise AmountLimitError(max_payment_message(max_cents, "donation" if model == "general" else "sponsorship"))

    group_name = None
    if target_type == "group":
        group_name = await _assert_group_accepts_sponsors(db, target_group_id)
        group_account, _ = await connect_service.group_account_for(db, target_group_id)

    target_name = (
        site_label or "Sponsored site"
        if target_type == "site"
        else area_name or "Sponsored area"
        if target_type == "area"
        else f"Support {group_name}"
        if target_type == "group"
        else await _target_display_name(db, target_type, target_cleanup_id, target_geo_unit_id)
    )

    # Service fee on top, like Hire jobs: the whole amount goes to cleanups. A gift to Frontline's general fund
    # (model "general") has no fee.
    fee_pct = await platform_fee_percent(db)
    fee_cents = 0 if model == "general" or house else platform_fee_cents(amount_cents, fee_pct)
    if house:
        await assert_house_balance(db, amount_cents)

    row = (
        await db.execute(
            text("""
                INSERT INTO sponsorships
                    (sponsor_type, sponsor_user_id, sponsor_business_id,
                     target_type, target_cleanup_id, target_geo_unit_id, target_group_id,
                     amount_cents, message, status,
                     model, payout_rule, cap_per_user_cents,
                     site_label, site_location, site_radius_meters,
                     area_geometry, area_source, area_name, open_to_additions, starts_at, livemode,
                     platform_fee_cents, fee_on_top, house_funded, house_funded_by, funded_at, remaining_cents)
                VALUES
                    (:sponsor_type, :sponsor_user_id, :sponsor_business_id,
                     :target_type, :target_cleanup_id, :target_geo_unit_id, :target_group_id,
                     :amount_cents, :message, CASE WHEN :house THEN 'funded' ELSE 'pending_funding' END,
                     :model, CAST(:payout_rule AS jsonb), :cap_per_user_cents,
                     :site_label,
                     CASE WHEN CAST(:site_lat AS double precision) IS NULL THEN NULL
                          ELSE ST_SetSRID(ST_MakePoint(CAST(:site_lon AS double precision),
                                                       CAST(:site_lat AS double precision)), 4326)::geography END,
                     :site_radius_meters,
                     CASE WHEN CAST(:area_wkt AS text) IS NULL THEN NULL
                          ELSE ST_GeomFromEWKT(CAST(:area_wkt AS text)) END,
                     :area_source, :area_name, :open_to_additions, :starts_at, :livemode,
                     :fee_cents, :fee_on_top, :house, :house_by,
                     CASE WHEN :house THEN now() END, CASE WHEN :house THEN CAST(:amount_cents AS integer) END)
                RETURNING id
            """),
            {
                "sponsor_type": sponsor_type,
                "sponsor_user_id": str(sponsor_user_id) if sponsor_user_id else None,
                "sponsor_business_id": str(sponsor_business_id) if sponsor_business_id else None,
                "target_type": target_type,
                "target_cleanup_id": str(target_cleanup_id) if target_cleanup_id else None,
                "target_geo_unit_id": str(target_geo_unit_id) if target_geo_unit_id else None,
                "target_group_id": str(target_group_id) if target_group_id else None,
                "amount_cents": amount_cents,
                "message": message,
                "model": model,
                "payout_rule": json.dumps(payout_rule) if payout_rule else None,
                "cap_per_user_cents": cap_per_user_cents,
                "site_label": site_label,
                "site_lat": site_latitude,
                "site_lon": site_longitude,
                "site_radius_meters": site_radius_meters,
                "area_wkt": area_wkt,
                "area_source": area_source,
                "area_name": area_name,
                "open_to_additions": open_to_additions,
                "starts_at": starts_at,
                "livemode": stripe_mode.is_live(),
                "fee_cents": fee_cents,
                "fee_on_top": fee_cents > 0,
                "house": house,
                "house_by": str(house_funded_by) if house_funded_by else None,
            },
        )
    ).fetchone()
    sponsorship_id = row.id
    await db.commit()

    if house:
        logger.info("House-funded sponsorship %s: %s cents by admin %s", sponsorship_id, amount_cents, house_funded_by)
        return success_url

    client = _client()
    session = create_checkout_session(
        client,
        {
            "mode": "payment",
            "line_items": [
                {
                    "price_data": {
                        "currency": "usd",
                        "unit_amount": amount_cents,
                        "product_data": {
                            "name": f"Sponsorship: {target_name}",
                            "description": message or None,
                        },
                    },
                    "quantity": 1,
                },
                *([{
                    "price_data": {
                        "currency": "usd",
                        "unit_amount": fee_cents,
                        "product_data": {"name": f"Service fee ({fee_pct:g}%)"},
                    },
                    "quantity": 1,
                }] if fee_cents else []),
            ],
            "success_url": success_url,
            "cancel_url": cancel_url,
            "metadata": {"sponsorship_id": str(sponsorship_id)},
            "payment_intent_data": {
                "metadata": {"sponsorship_id": str(sponsorship_id)},
                # Direct group support pays the group's own Stripe account as part of the charge.
                # The group gets exactly the amount; Frontline keeps only the service fee.
                **(
                    {"transfer_data": {"destination": group_account, "amount": amount_cents}}
                    if model == "group_support" and group_account
                    else {}
                ),
            },
        }
    )
    if not session.url:
        raise RuntimeError("Stripe did not return a Checkout Session URL.")

    await db.execute(
        text("UPDATE sponsorships SET stripe_checkout_session_id = :sid WHERE id = :id"),
        {"sid": session.id, "id": str(sponsorship_id)},
    )
    await db.commit()
    return session.url


async def house_balance_cents(db: AsyncSession) -> tuple[int, int]:
    """(available, owed) in the current Stripe mode. Available is the platform balance Stripe can transfer from
    now; owed is what house-funded sponsorships still have unpaid."""
    balance = _client().balance.retrieve()
    available = sum(b.amount for b in (balance.available or []) if b.currency == "usd")
    owed = (
        await db.execute(
            text("""
                SELECT (SELECT COALESCE(SUM(remaining_cents), 0) FROM sponsorships
                         WHERE house_funded AND status = 'funded' AND livemode = :live)
                     + (SELECT COALESCE(SUM(LEAST(COALESCE(p.remaining_cents, 0), t.total)), 0)
                         FROM (SELECT topup_of, SUM(amount_cents) AS total FROM sponsorships
                                WHERE house_funded AND topup_of IS NOT NULL AND status = 'funded'
                                  AND livemode = :live GROUP BY topup_of) t
                         JOIN sponsorships p ON p.id = t.topup_of
                        WHERE NOT p.house_funded AND p.status = 'funded')
                     + (SELECT COALESCE(SUM(price_cents), 0) FROM marketplace_jobs
                         WHERE house_funded AND livemode = :live
                           AND status IN ('open', 'requested', 'accepted', 'in_progress', 'completed')
                           AND hold_status NOT IN ('released', 'refunded'))
            """),
            {"live": stripe_mode.is_live()},
        )
    ).scalar_one()
    return int(available), int(owed)


async def assert_house_balance(db: AsyncSession, amount_cents: int) -> None:
    """Refuses a house sponsorship the Stripe balance cannot cover. Advisory: the transfer at payout time is the
    real guard (a failed one records payout_error and can be retried)."""
    try:
        available, owed = await house_balance_cents(db)
    except stripe.StripeError as e:
        logger.exception("Could not read the Stripe balance")
        raise ValueError("Could not check the Frontline balance in Stripe. Try again in a moment.") from e
    short = owed + amount_cents - available
    if short > 0:
        raise ValueError(
            f"The Frontline balance in Stripe is short by ${short / 100:,.2f} "
            f"(available ${available / 100:,.2f}, already committed ${owed / 100:,.2f}). "
            "Add funds in Stripe and try again once they settle."
        )


async def _assert_group_accepts_sponsors(db: AsyncSession, group_id: UUID | None) -> str:
    """A group can be sponsored directly only while it has Frontline Plus and has opted in.
    Returns the group name for the Stripe line item."""
    if group_id is None:
        raise ValueError("target_group_id is required for a group sponsorship")
    row = (
        await db.execute(
            text("SELECT name, open_to_sponsors, status FROM groups WHERE id = :id"), {"id": str(group_id)}
        )
    ).fetchone()
    if row is None or row.status != "approved":
        raise ValueError("This group is not available for sponsorship")
    if not row.open_to_sponsors or not await payments_service.has_premium(db, "group", group_id):
        raise ValueError("This group is not accepting sponsors right now")
    if not await connect_service.group_payouts_ready(db, group_id):
        raise ValueError("This group has not set up payouts yet")
    return row.name


async def _target_display_name(
    db: AsyncSession, target_type: TargetType, cleanup_id: UUID | None, geo_unit_id: UUID | None
) -> str:
    if target_type == "general":
        return "Frontline's general fund"
    if target_type == "cleanup_event":
        row = (
            await db.execute(text("SELECT title FROM cleanups WHERE id = :id"), {"id": str(cleanup_id)})
        ).fetchone()
        if row is None:
            raise ValueError(f"cleanup {cleanup_id} not found")
        return row.title
    row = (
        await db.execute(
            text("SELECT display_name, unit_id FROM geo_units WHERE id = :id"), {"id": str(geo_unit_id)}
        )
    ).fetchone()
    if row is None:
        raise ValueError(f"geo_unit {geo_unit_id} not found")
    return row.display_name or row.unit_id


async def mark_funded_from_checkout_session(db: AsyncSession, session: dict) -> None:
    """Called from the Stripe webhook on checkout.session.completed for mode=payment
    sessions. Marks the sponsorship funded and stores the payment intent id."""
    sponsorship_id = (session.get("metadata") or {}).get("sponsorship_id")
    if not sponsorship_id:
        logger.warning("Checkout session %s (payment mode) has no sponsorship_id metadata", session.get("id"))
        return
    from app.services.sponsorship_cancel import refund_stray_payment

    if await refund_stray_payment(db, sponsorship_id, session.get("payment_intent"), session.get("livemode")):
        return

    topup = (
        await db.execute(
            text("""
            UPDATE sponsorships
            SET status = 'funded',
                funded_at = now(),
                remaining_cents = 0,
                stripe_payment_intent_id = :payment_intent_id,
                stripe_customer_id = :customer_id
            WHERE id = :id AND status = 'pending_funding' AND topup_of IS NOT NULL
            RETURNING topup_of, amount_cents
        """),
            {
                "id": sponsorship_id,
                "payment_intent_id": session.get("payment_intent"),
                "customer_id": session.get("customer"),
            },
        )
    ).fetchone()
    if topup is not None:
        # Add the money to the parent site's balance. An exhausted parent comes back to life.
        await db.execute(
            text("""
                UPDATE sponsorships
                SET remaining_cents = COALESCE(remaining_cents, 0) + :amt,
                    status = CASE WHEN status = 'exhausted' THEN 'funded' ELSE status END
                WHERE id = :pid AND status IN ('funded', 'exhausted')
            """),
            {"amt": topup.amount_cents, "pid": str(topup.topup_of)},
        )
        await db.commit()
        return

    funded = (
        await db.execute(
            text("""
            UPDATE sponsorships
            SET status = CASE WHEN model = 'group_support' THEN 'released' ELSE 'funded' END,
                funded_at = now(),
                released_at = CASE WHEN model = 'group_support' THEN now() END,
                remaining_cents = CASE WHEN model = 'group_support' THEN 0 ELSE amount_cents END,
                stripe_payment_intent_id = :payment_intent_id,
                stripe_customer_id = :customer_id
            WHERE id = :id AND status = 'pending_funding'
            RETURNING model, target_group_id, amount_cents, sponsor_user_id, site_label, area_name
        """),
            {
                "id": sponsorship_id,
                "payment_intent_id": session.get("payment_intent"),
                "customer_id": session.get("customer"),
            },
        )
    ).fetchone()

    # Direct group support needs nothing further: the charge already paid the group's Stripe account
    # (transfer_data), so it is recorded as released and there is no review or payout step.
    await db.commit()
    if funded is not None and funded.sponsor_user_id:
        from app.services.marketplace import _notify_safe

        place = funded.site_label or funded.area_name
        await _notify_safe(
            db, funded.sponsor_user_id, "sponsorship_funded", "Your sponsorship is live",
            f"Thanks. Your ${funded.amount_cents / 100:,.2f} sponsorship" + (f" for {place}" if place else "") + " is funded.",
            "/earn", "Open Earn",
        )


async def mark_refunded_from_charge(db: AsyncSession, charge: dict) -> None:
    """charge.refunded from Stripe. Refunds made by the in-app removal flow carry frontline_cancel
    metadata and are booked by that flow, so only the rest (dashboard refunds) are counted here.
    A partial refund takes its amount share (the fee share stripped) off the balance and keeps the
    row live; only a full refund marks it refunded."""
    payment_intent_id = charge.get("payment_intent")
    if not payment_intent_id:
        return
    row = (
        await db.execute(
            text("""
                SELECT id, topup_of, amount_cents, platform_fee_cents, fee_on_top, refunded_cents, status,
                       COALESCE(sponsor_user_id, (SELECT b.created_by FROM partner_businesses b
                                                  WHERE b.id = sponsor_business_id)) AS notify_uid
                FROM sponsorships
                WHERE stripe_payment_intent_id = :pi AND status IN ('funded', 'released', 'exhausted', 'closing')
                FOR UPDATE
            """),
            {"pi": payment_intent_id},
        )
    ).fetchone()
    if row is None:
        await db.rollback()
        return
    try:
        refunds = stripe_mode.client_for(charge.get("livemode")).refunds.list(
            params={"payment_intent": payment_intent_id, "limit": 100}
        )
        outside = sum(
            r.amount for r in refunds.data
            if r.status in ("succeeded", "pending") and not (r.metadata or {}).get("frontline_cancel")
        )
    except Exception:
        logger.exception("sponsorship refund: could not list refunds for %s, using charge total", payment_intent_id)
        outside = int(charge.get("amount_refunded") or 0)
    delta = outside - int(row.refunded_cents)
    if delta <= 0:
        await db.rollback()
        return
    charged = int(row.amount_cents) + (int(row.platform_fee_cents) if row.fee_on_top else 0)
    amount_part = min(delta * int(row.amount_cents) // max(charged, 1), int(row.amount_cents))
    # A closing sponsorship stays closing even when fully refunded here, so its removal still finishes and
    # refunds everyone who added money. Its own share is then capped at what is left on the charge.
    full = outside >= charged and row.status != "closing"
    await db.execute(
        text("""
            UPDATE sponsorships
            SET refunded_cents = :outside, status = CASE WHEN :full THEN 'refunded' ELSE status END
            WHERE id = :id
        """),
        {"id": str(row.id), "outside": outside, "full": full},
    )
    await db.execute(
        text("UPDATE sponsorships SET remaining_cents = GREATEST(COALESCE(remaining_cents, 0) - :amt, 0) WHERE id = :id"),
        {"amt": amount_part, "id": str(row.topup_of or row.id)},
    )
    await db.commit()
    from app.services.marketplace import _notify_safe

    if full:
        body = f"${charged / 100:,.2f} went back to your original payment method, so the sponsorship is closed."
    elif row.status == "closing":
        body = f"${delta / 100:,.2f} of your ${charged / 100:,.2f} went back to your original payment method."
    else:
        body = f"${delta / 100:,.2f} of your ${charged / 100:,.2f} went back to your original payment method. The rest stays in the sponsorship."
    await _notify_safe(db, row.notify_uid, "sponsorship_refunded", "Your sponsorship was refunded", body, "/earn", "Open Earn")


async def release_sponsorship(db: AsyncSession, sponsorship_id: UUID, released_by: UUID) -> bool:
    """Manually flips a funded sponsorship to 'released' -- an administrative record
    that fulfillment was verified out-of-band, NOT a real payout (no Connect yet)."""
    result = await db.execute(
        text("""
            UPDATE sponsorships
            SET status = 'released', released_at = now(), released_by = :released_by
            WHERE id = :id AND status = 'funded'
            RETURNING id
        """),
        {"id": str(sponsorship_id), "released_by": str(released_by)},
    )
    await db.commit()
    return result.fetchone() is not None


async def list_sponsorships(db: AsyncSession, status: str | None = None) -> list[dict]:
    query = f"""
        SELECT
            s.id, s.sponsor_type, s.sponsor_user_id, s.sponsor_business_id,
            s.target_type, s.target_cleanup_id, s.target_geo_unit_id,
            s.amount_cents, s.currency, s.message, s.status,
            s.released_at, s.created_at, s.topup_of, s.refunded_cents, s.cancelled_at, s.cancel_reason,
            s.model, s.payout_rule, s.remaining_cents, s.site_label, s.area_name, s.house_funded,
            s.target_group_id, tg.name AS target_group_name,
            up.display_name AS sponsor_user_name,
            pb.name AS sponsor_business_name,
            c.title AS target_cleanup_title,
            gu.display_name AS target_geo_unit_name
        FROM sponsorships s
        LEFT JOIN profiles up ON up.id = s.sponsor_user_id
        LEFT JOIN partner_businesses pb ON pb.id = s.sponsor_business_id
        LEFT JOIN cleanups c ON c.id = s.target_cleanup_id
        LEFT JOIN geo_units gu ON gu.id = s.target_geo_unit_id
        LEFT JOIN groups tg ON tg.id = s.target_group_id
        WHERE s.livemode = {stripe_mode.livemode_sql()}
          AND (CAST(:status AS text) IS NULL OR s.status = CAST(:status AS text))
        ORDER BY s.created_at DESC
        LIMIT 200
    """
    rows = (await db.execute(text(query), {"status": status})).mappings().all()
    return [dict(r) for r in rows]


async def list_my_sponsorships(db: AsyncSession, user_id: UUID) -> list[dict]:
    """Everything the caller sponsored, their own or through a business they created, newest first.
    Unpaid checkouts are left out. Add money top-ups carry the label of the site they went to."""
    rows = (
        await db.execute(
            text(f"""
                SELECT s.id, s.model, s.target_type, s.status, s.amount_cents, s.remaining_cents,
                       s.refunded_cents, s.created_at, s.cancelled_at, s.topup_of, s.house_funded,
                       COALESCE(s.site_label, p.site_label) AS site_label,
                       COALESCE(s.area_name, p.area_name) AS area_name,
                       s.target_group_id, tg.name AS target_group_name
                FROM sponsorships s
                LEFT JOIN sponsorships p ON p.id = s.topup_of
                LEFT JOIN groups tg ON tg.id = s.target_group_id
                WHERE s.status <> 'pending_funding' AND s.livemode = {stripe_mode.livemode_sql()}
                  AND (s.sponsor_user_id = :u
                       OR s.sponsor_business_id IN (SELECT b.id FROM partner_businesses b WHERE b.created_by = :u))
                ORDER BY s.created_at DESC
                LIMIT 200
            """),
            {"u": str(user_id)},
        )
    ).mappings().all()
    show_house = await can_see_house_tag(db, user_id)
    return [
        {
            **{
                k: v
                for k, v in dict(r).items()
                if k not in ("id", "created_at", "cancelled_at", "target_group_id", "topup_of")
                and (show_house or k != "house_funded")
            },
            "id": str(r["id"]),
            "created_at": r["created_at"].isoformat(),
            "cancelled_at": r["cancelled_at"].isoformat() if r["cancelled_at"] else None,
            "target_group_id": str(r["target_group_id"]) if r["target_group_id"] else None,
            "is_topup": r["topup_of"] is not None,
            "topup_of": str(r["topup_of"]) if r["topup_of"] else None,
        }
        for r in rows
    ]


async def create_topup_checkout_session(
    db: AsyncSession,
    *,
    parent_id: UUID,
    user_id: UUID,
    amount_cents: int,
    message: str | None,
    success_url: str,
    cancel_url: str,
    house_funded_by: UUID | None = None,
) -> str:
    """Checkout for adding money onto someone else's funded site or area. Refused when the
    sponsor chose sole credit (open_to_additions = false). With house_funded_by (a payments admin) there is no
    Checkout: the money comes from the Frontline balance and is added to the site straight away."""
    house = house_funded_by is not None
    if amount_cents < MIN_SMALL_PAYMENT_CENTS:
        raise ValueError(min_payment_message(MIN_SMALL_PAYMENT_CENTS, "addition"))
    max_cents = await max_payment_cents(db)
    if amount_cents > max_cents:
        raise ValueError(max_payment_message(max_cents, "addition"))
    parent = (
        await db.execute(
            text("""
                SELECT id, model, target_type, status, open_to_additions, topup_of,
                       site_label, site_radius_meters, area_name, area_source,
                       ST_AsEWKT(area_geometry) AS area_wkt,
                       ST_Y(site_location::geometry) AS lat, ST_X(site_location::geometry) AS lon,
                       payout_rule, cap_per_user_cents, livemode
                FROM sponsorships WHERE id = :id
            """),
            {"id": str(parent_id)},
        )
    ).mappings().fetchone()
    if parent is None or parent["topup_of"] is not None or parent["model"] not in ("site", "group_area"):
        raise ValueError("That site can't be added to.")
    if parent["status"] not in ("funded", "exhausted"):
        raise ValueError("That site is not currently funded.")
    if not parent["open_to_additions"]:
        raise ValueError("The sponsor kept this one as sole credit.")
    if parent["livemode"] != stripe_mode.is_live():
        raise ValueError("That site can't be added to.")  # a sandbox site never takes real money, or the reverse
    fee_pct = await platform_fee_percent(db)
    fee_cents = 0 if house else platform_fee_cents(amount_cents, fee_pct)  # on top: the whole amount goes into the pot
    if house:
        await assert_house_balance(db, amount_cents)

    row = (
        await db.execute(
            text("""
                INSERT INTO sponsorships
                    (sponsor_type, sponsor_user_id, target_type, amount_cents, message, status,
                     model, site_label, site_location, site_radius_meters,
                     area_geometry, area_source, area_name, payout_rule, cap_per_user_cents,
                     open_to_additions, topup_of, livemode, platform_fee_cents, fee_on_top,
                     house_funded, house_funded_by, funded_at, remaining_cents)
                VALUES
                    ('user', :uid, :target_type, :amount, :message,
                     CASE WHEN :house THEN 'funded' ELSE 'pending_funding' END,
                     :model, :site_label,
                     CASE WHEN CAST(:lat AS double precision) IS NULL THEN NULL
                          ELSE ST_SetSRID(ST_MakePoint(CAST(:lon AS double precision),
                                                       CAST(:lat AS double precision)), 4326)::geography END,
                     :radius,
                     CASE WHEN CAST(:area_wkt AS text) IS NULL THEN NULL
                          ELSE ST_GeomFromEWKT(CAST(:area_wkt AS text)) END,
                     :area_source, :area_name, CAST(:payout_rule AS jsonb), :cap,
                     false, :pid, :livemode, :fee_cents, :fot,
                     :house, :house_by, CASE WHEN :house THEN now() END, CASE WHEN :house THEN 0 END)
                RETURNING id
            """),
            {
                "uid": str(user_id),
                "target_type": parent["target_type"],
                "amount": amount_cents,
                "message": message,
                "model": parent["model"],
                "site_label": parent["site_label"],
                "lat": parent["lat"],
                "lon": parent["lon"],
                "radius": parent["site_radius_meters"],
                "area_wkt": parent["area_wkt"],
                "area_source": parent["area_source"],
                "area_name": parent["area_name"],
                "payout_rule": json.dumps(parent["payout_rule"]) if parent["payout_rule"] else None,
                "cap": parent["cap_per_user_cents"],
                "pid": str(parent_id),
                "livemode": stripe_mode.is_live(),
                "fee_cents": fee_cents,
                "fot": not house,
                "house": house,
                "house_by": str(house_funded_by) if house else None,
            },
        )
    ).fetchone()
    new_id = row.id
    if house:
        # Same as a paid top-up: the amount joins the parent's balance, and an exhausted parent comes back to life.
        await db.execute(
            text("""
                UPDATE sponsorships
                SET remaining_cents = COALESCE(remaining_cents, 0) + :amt,
                    status = CASE WHEN status = 'exhausted' THEN 'funded' ELSE status END
                WHERE id = :pid AND status IN ('funded', 'exhausted')
            """),
            {"amt": amount_cents, "pid": str(parent_id)},
        )
        await db.commit()
        logger.info("house-funded top-up %s of %s cents onto %s by %s", new_id, amount_cents, parent_id, house_funded_by)
        return success_url
    await db.commit()

    name = parent["site_label"] or parent["area_name"] or "a sponsored cleanup"
    session = create_checkout_session(
        _client(),
        {
            "mode": "payment",
            "line_items": [
                {
                    "price_data": {
                        "currency": "usd",
                        "unit_amount": amount_cents,
                        "product_data": {"name": f"Add to: {name}", "description": message or None},
                    },
                    "quantity": 1,
                },
                {
                    "price_data": {
                        "currency": "usd",
                        "unit_amount": fee_cents,
                        "product_data": {"name": f"Service fee ({fee_pct:g}%)"},
                    },
                    "quantity": 1,
                },
            ],
            "success_url": success_url,
            "cancel_url": cancel_url,
            "metadata": {"sponsorship_id": str(new_id)},
            "payment_intent_data": {"metadata": {"sponsorship_id": str(new_id)}},
        }
    )
    if not session.url:
        raise RuntimeError("Stripe did not return a Checkout Session URL.")
    await db.execute(
        text("UPDATE sponsorships SET stripe_checkout_session_id = :sid WHERE id = :id"),
        {"sid": session.id, "id": str(new_id)},
    )
    await db.commit()
    return session.url
