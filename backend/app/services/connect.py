"""Stripe Connect Express plumbing for payouts: Hire cleaners, Earn recipients and groups.

People onboard through a Stripe-hosted flow, so identity checks and bank details never touch our app.
Each person has one Connect account per Stripe mode in payout_accounts, used for both Hire and Earn
money; groups have their own in group_payout_accounts. payouts_enabled mirrors whether Stripe says the
account can receive transfers.
"""

import logging
from uuid import UUID

import stripe
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.services import stripe_mode
from app.services.stripe_return import stripe_return_url

logger = logging.getLogger(__name__)


class ConnectError(Exception):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


def is_configured() -> bool:
    return stripe_mode.is_configured()


def _client(mode: stripe_mode.Mode | None = None) -> stripe.StripeClient:
    try:
        return stripe_mode.client(mode)
    except stripe_mode.StripeNotConfigured:
        raise ConnectError("Payments are not configured.", 503)


def _acct(mode: stripe_mode.Mode | None = None) -> str:
    """Account id column for a mode (each mode has its own Connect accounts, see stripe_mode)."""
    return stripe_mode.col("stripe_connect_account_id", mode)


def _ready(mode: stripe_mode.Mode | None = None) -> str:
    return stripe_mode.col("payouts_enabled", mode)


def _account_ready(account) -> bool:
    return bool(account.get("payouts_enabled") and account.get("details_submitted"))


def _payout_destination(account) -> dict:
    """Name and last 4 of where Stripe pays this account out, for the app to show. Empty if unknown."""
    attached = (account.get("external_accounts") or {}).get("data") or []
    chosen = next((a for a in attached if a.get("default_for_currency")), attached[0] if attached else None)
    if not chosen or not chosen.get("last4"):
        return {}
    # Bank accounts have a bank_name, debit cards a brand.
    return {"bank_name": chosen.get("bank_name") or chosen.get("brand"), "last4": chosen.get("last4")}


async def _require_cleaner_profile(db: AsyncSession, user_id: UUID) -> None:
    exists = (await db.execute(text("SELECT 1 FROM cleaner_profiles WHERE user_id = :u"), {"u": user_id})).first()
    if exists is None:
        raise ConnectError("Create your cleaner profile first.", 409)


async def create_onboarding_link(db: AsyncSession, user_id: UUID, email: str | None, from_app: bool = False) -> dict:
    """Cleaner payout setup. Same account as Earn, it just returns to the cleaner profile."""
    await _require_cleaner_profile(db, user_id)
    return await create_payout_onboarding_link(db, user_id, email, "/earn/profile", from_app)


async def refresh_status(db: AsyncSession, user_id: UUID) -> dict:
    await _require_cleaner_profile(db, user_id)
    return await refresh_payout_status(db, user_id)


async def sync_account_from_webhook(db: AsyncSession, account: dict, mode: stripe_mode.Mode | None = None) -> None:
    """account.updated: keep payouts_enabled in step with Stripe, in the mode the event came from."""
    mode = mode or stripe_mode.current_mode()
    acct, ready = _acct(mode), _ready(mode)
    args = {"r": _account_ready(account), "a": account.get("id")}
    await db.execute(text(f"UPDATE payout_accounts SET {ready} = :r WHERE {acct} = :a"), args)
    group = (
        await db.execute(
            text(f"UPDATE group_payout_accounts SET {ready} = :r WHERE {acct} = :a RETURNING group_id"),
            args,
        )
    ).first()
    await db.commit()
    if group and args["r"]:  # each waiting allocation pays out in its own sponsorship's mode
        from app.services import earn_payouts

        await earn_payouts.pay_waiting_group_allocations(db, group.group_id, mode)


# ---------------------------------------------------------------------------
# Personal accounts: one per person and mode, shared by Hire and Earn so nobody onboards twice.
# ---------------------------------------------------------------------------


async def account_for(db: AsyncSession, user_id: UUID, mode: stripe_mode.Mode | None = None):
    """(account_id, payouts_enabled) for this user, or (None, False)."""
    row = (
        await db.execute(
            text(f"SELECT {_acct(mode)} AS a, {_ready(mode)} AS r FROM payout_accounts WHERE user_id = :u"),
            {"u": user_id},
        )
    ).first()
    if row and row.a:
        return row.a, bool(row.r)
    return None, False


async def create_payout_onboarding_link(
    db: AsyncSession, user_id: UUID, email: str | None, return_path: str, from_app: bool = False
) -> dict:
    client = _client()
    account_id, _ = await account_for(db, user_id)
    if not account_id:
        account = client.accounts.create(
            params={
                "type": "express",
                "country": "US",
                "email": email or None,
                "capabilities": {"transfers": {"requested": True}},
                "metadata": {"user_id": str(user_id)},
            },
            options={"idempotency_key": f"earn-acct-{stripe_mode.current_mode()}-{user_id}"},
        )
        account_id = account.id
        await db.execute(
            text(f"""
                INSERT INTO payout_accounts (user_id, {_acct()}) VALUES (:u, :a)
                ON CONFLICT (user_id) DO UPDATE SET {_acct()} = EXCLUDED.{_acct()}
            """),
            {"u": user_id, "a": account_id},
        )
        await db.commit()
    base = settings.frontend_url.rstrip("/")
    link = client.account_links.create(
        params={
            "account": account_id,
            "type": "account_onboarding",
            "refresh_url": stripe_return_url(base, return_path, "payouts=refresh", from_app),
            "return_url": stripe_return_url(base, return_path, "payouts=return", from_app),
        }
    )
    return {"url": link.url}


async def refresh_payout_status(db: AsyncSession, user_id: UUID) -> dict:
    account_id, was_ready = await account_for(db, user_id)
    if not account_id:
        return {"payouts_enabled": False, "has_account": False}
    account = _client().accounts.retrieve(account_id).to_dict()
    ready = _account_ready(account)
    if ready != was_ready:
        await db.execute(
            text(f"UPDATE payout_accounts SET {_ready()} = :r WHERE {_acct()} = :a"), {"r": ready, "a": account_id}
        )
        await db.commit()
    return {"payouts_enabled": ready, "has_account": True, **_payout_destination(account)}


async def create_dashboard_link(db: AsyncSession, user_id: UUID) -> dict:
    """One-time link to the Stripe Express dashboard (balance, payouts, bank details)."""
    account_id, ready = await account_for(db, user_id)
    if not account_id or not ready:
        raise ConnectError("Set up payouts first.", 409)
    try:
        return {"url": _client().accounts.login_links.create(account_id).url}
    except stripe.StripeError:
        raise ConnectError("Could not open Stripe right now. Try again in a moment.", 502)


# ---------------------------------------------------------------------------
# Group payout accounts: one Connect account per group, set up by any of its admins. Group sponsorship
# money is paid here, so a group without a ready account cannot take group money.
# ---------------------------------------------------------------------------


async def group_account_for(db: AsyncSession, group_id: UUID, mode: stripe_mode.Mode | None = None):
    """(account_id, payouts_enabled) for this group, or (None, False)."""
    row = (
        await db.execute(
            text(f"SELECT {_acct(mode)} AS a, {_ready(mode)} AS r FROM group_payout_accounts WHERE group_id = :g"),
            {"g": group_id},
        )
    ).first()
    if row and row.a:
        return row.a, bool(row.r)
    return None, False


async def group_payouts_ready(db: AsyncSession, group_id: UUID) -> bool:
    """True when the group can be paid. With Stripe unconfigured (local dev) payouts are manual, so it never blocks."""
    if not is_configured():
        return True
    return (await group_account_for(db, group_id))[1]


async def create_group_onboarding_link(
    db: AsyncSession, group_id: UUID, user_id: UUID, email: str | None, return_path: str, from_app: bool = False
) -> dict:
    client = _client()
    account_id, _ = await group_account_for(db, group_id)
    if not account_id:
        account = client.accounts.create(
            params={
                "type": "express",
                "country": "US",
                "email": email or None,
                "capabilities": {"transfers": {"requested": True}},
                "metadata": {"group_id": str(group_id), "set_up_by": str(user_id)},
            },
            options={"idempotency_key": f"group-acct-{stripe_mode.current_mode()}-{group_id}"},
        )
        account_id = account.id
        # The row may already exist from the other mode, so fill this mode's column if it is still empty.
        await db.execute(
            text(f"""
                INSERT INTO group_payout_accounts (group_id, {_acct()}, set_up_by) VALUES (:g, :a, :u)
                ON CONFLICT (group_id) DO UPDATE SET {_acct()} = EXCLUDED.{_acct()}
                WHERE group_payout_accounts.{_acct()} IS NULL
            """),
            {"g": group_id, "a": account_id, "u": user_id},
        )
        await db.commit()
    base = settings.frontend_url.rstrip("/")
    link = client.account_links.create(
        params={
            "account": account_id,
            "type": "account_onboarding",
            "refresh_url": stripe_return_url(base, return_path, "payouts=refresh", from_app),
            "return_url": stripe_return_url(base, return_path, "payouts=return", from_app),
        }
    )
    return {"url": link.url}


async def refresh_group_status(db: AsyncSession, group_id: UUID) -> dict:
    account_id, was_ready = await group_account_for(db, group_id)
    if not account_id:
        return {"payouts_enabled": False, "has_account": False}
    account = _client().accounts.retrieve(account_id).to_dict()
    ready = _account_ready(account)
    if ready != was_ready:
        await db.execute(
            text(f"UPDATE group_payout_accounts SET {_ready()} = :r WHERE group_id = :g"), {"r": ready, "g": group_id}
        )
        await db.commit()
    if ready:
        from app.services import earn_payouts

        await earn_payouts.pay_waiting_group_allocations(db, group_id)
    return {"payouts_enabled": ready, "has_account": True, **_payout_destination(account)}


async def create_group_dashboard_link(db: AsyncSession, group_id: UUID) -> dict:
    account_id, ready = await group_account_for(db, group_id)
    if not account_id or not ready:
        raise ConnectError("Set up payouts first.", 409)
    try:
        return {"url": _client().accounts.login_links.create(account_id).url}
    except stripe.StripeError:
        raise ConnectError("Could not open Stripe right now. Try again in a moment.", 502)
