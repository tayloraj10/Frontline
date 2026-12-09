"""Removing a sponsorship and refunding what is left.

A site or group area being removed goes to 'closing': it leaves the map and takes no new claims or
events, but claims already running and allocations waiting for review can still finish and get paid.
Once nothing is in flight, the balance is refunded pro rata to everyone who put money in (the
original sponsor and every Add money top-up), service fee share included, and the rows become
'cancelled'. Group support can only be removed while its single payout is still unreviewed.

Pool-born sponsorships are closed through the pool instead, which already refunds its contributors.
"""

import logging
import time
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.services import stripe_mode

logger = logging.getLogger(__name__)

REMOVABLE_MODELS = ("site", "group_area", "group_support")
# After a failed Stripe refund, wait this long before a read path tries the same sponsorship again.
RETRY_BACKOFF_S = 300
_last_failure: dict[str, float] = {}


class CancelError(Exception):
    def __init__(self, status_code: int, detail: str):
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


def _usd(cents: int) -> str:
    return f"${cents / 100:,.2f}"


async def _load(db: AsyncSession, sponsorship_id: UUID | str, lock: bool = False):
    return (
        await db.execute(
            text(f"""
                SELECT s.*, COALESCE(s.sponsor_user_id, (SELECT b.created_by FROM partner_businesses b
                                                         WHERE b.id = s.sponsor_business_id)) AS notify_uid
                FROM sponsorships s WHERE s.id = :id {"FOR UPDATE OF s" if lock else ""}
            """),
            {"id": str(sponsorship_id)},
        )
    ).fetchone()


async def _is_sponsor(db: AsyncSession, row, user_id: UUID) -> bool:
    if row.sponsor_user_id and str(row.sponsor_user_id) == str(user_id):
        return True
    if not row.sponsor_business_id:
        return False
    hit = await db.execute(
        text("""
            SELECT 1 FROM partner_businesses b
            WHERE b.id = :bid AND b.status = 'active'
              AND (b.created_by = :uid
                   OR EXISTS (SELECT 1 FROM partner_business_admins a WHERE a.business_id = b.id AND a.user_id = :uid))
        """),
        {"bid": str(row.sponsor_business_id), "uid": str(user_id)},
    )
    return hit.first() is not None


async def _is_pool_born(db: AsyncSession, sponsorship_id: UUID | str) -> bool:
    hit = await db.execute(
        text("SELECT 1 FROM sponsorship_pools WHERE sponsorship_id = :id"), {"id": str(sponsorship_id)}
    )
    return hit.first() is not None


async def _in_flight(db: AsyncSession, sponsorship_id: UUID | str) -> tuple[int, int, int]:
    """(live claims, pending_review allocation count, pending_review cents)."""
    row = (
        await db.execute(
            text("""
                SELECT
                  (SELECT count(*) FROM sponsorship_site_claims
                   WHERE sponsorship_id = :id AND status IN ('claimed', 'in_progress')) AS claims,
                  (SELECT count(*) FROM sponsorship_allocations
                   WHERE sponsorship_id = :id AND status = 'pending_review') AS pending_n,
                  (SELECT COALESCE(sum(amount_cents), 0) FROM sponsorship_allocations
                   WHERE sponsorship_id = :id AND status = 'pending_review') AS pending_cents
            """),
            {"id": str(sponsorship_id)},
        )
    ).fetchone()
    return int(row.claims), int(row.pending_n), int(row.pending_cents)


async def _contributors(db: AsyncSession, parent_id: UUID | str) -> list:
    """The parent and every funded top-up still holding a share of the balance."""
    return (
        await db.execute(
            text("""
                SELECT s.id, s.topup_of, s.amount_cents, s.refunded_cents, s.livemode, s.stripe_payment_intent_id,
                       s.amount_cents + CASE WHEN s.fee_on_top THEN s.platform_fee_cents ELSE 0 END AS charged_cents,
                       COALESCE(s.sponsor_user_id, (SELECT b.created_by FROM partner_businesses b
                                                    WHERE b.id = s.sponsor_business_id)) AS notify_uid
                FROM sponsorships s
                WHERE (s.id = :id OR s.topup_of = :id)
                  AND s.status IN ('funded', 'closing', 'exhausted', 'released')
                ORDER BY s.topup_of NULLS FIRST, s.created_at
            """),
            {"id": str(parent_id)},
        )
    ).fetchall()


def _net(c) -> tuple[int, int]:
    """(amount still in the balance, charge still refundable) for one contributor, after any earlier
    partial refund from the Stripe dashboard (which already took its amount share off the balance)."""
    amount, charged, refunded = int(c.amount_cents), int(c.charged_cents), int(c.refunded_cents)
    net_charged = max(charged - refunded, 0)
    net_amount = max(amount - refunded * amount // max(charged, 1), 0)
    return net_amount, net_charged


def _shares(contributors: list, refundable: int) -> list[dict]:
    """Pro rata on what each contributor still has in the balance. The refund carries the matching
    fee share, so 'refund' is what goes back to the card and 'amount_part' is what leaves the balance.
    Rounding leftovers stay with the platform, same as pool close."""
    nets = [_net(c) for c in contributors]
    total = sum(n[0] for n in nets)
    out = []
    for c, (net_amount, net_charged) in zip(contributors, nets):
        if total <= 0 or refundable <= 0:
            refund = amount_part = 0
        else:
            amount_part = net_amount * refundable // total
            refund = min(net_charged * refundable // total, net_charged)
        out.append({"row": c, "refund": refund, "amount_part": amount_part})
    return out


def _place(row) -> str:
    if row.model == "group_support":
        return "your group sponsorship"
    return row.site_label or row.area_name or "this sponsorship"


async def cancel_preview(db: AsyncSession, sponsorship_id: UUID, user_id: UUID, is_payments_admin: bool) -> dict:
    row = await _load(db, sponsorship_id)
    if row is None:
        raise CancelError(404, "Sponsorship not found")
    if not is_payments_admin and not await _is_sponsor(db, row, user_id):
        raise CancelError(403, "Only the sponsor or a payments admin can remove this.")
    blocker = await _blocker(db, row)
    claims, pending_n, pending_cents = await _in_flight(db, row.id)
    if row.model == "group_support":
        # Removing it rejects the group's unreviewed payout, so that money comes back too.
        pending_n = pending_cents = 0
    remaining = int(row.remaining_cents or 0)
    refundable = max(remaining - pending_cents, 0) if row.status in ("funded", "closing") else 0
    shares = _shares(await _contributors(db, row.id), refundable) if refundable else []
    mine = next((s for s in shares if s["row"].topup_of is None), None)
    others = [s for s in shares if s["row"].topup_of is not None]
    funded_total = int(row.amount_cents) + sum(
        int(s["row"].amount_cents) for s in others
    ) if row.status != "pending_funding" else 0
    return {
        "id": str(row.id),
        "model": row.model,
        "status": row.status,
        "blocker": blocker,
        "funded_cents": funded_total,
        "spent_cents": max(funded_total - remaining, 0),
        "pending_cents": pending_cents,
        "pending_count": pending_n,
        "live_claims": claims,
        "refundable_cents": refundable,
        "refund_to_sponsor_cents": mine["refund"] if mine else 0,
        "topup_count": len(others),
        "refund_to_others_cents": sum(s["refund"] for s in others),
        "contributors": [
            {
                "id": str(s["row"].id),
                "is_topup": s["row"].topup_of is not None,
                "charged_cents": int(s["row"].charged_cents),
                "refund_cents": s["refund"],
            }
            for s in shares
        ],
        "winds_down": row.status == "funded" and row.model != "group_support" and (claims > 0 or pending_n > 0),
    }


async def _blocker(db: AsyncSession, row) -> str | None:
    if row.topup_of is not None:
        return "This is an Add money top-up. Remove the site itself, or ask a payments admin to refund this top-up."
    if row.model not in REMOVABLE_MODELS:
        return "This kind of sponsorship can't be removed here."
    if await _is_pool_born(db, row.id):
        return "This was funded by a pool. Close the pool instead, which refunds its contributors."
    if row.status == "closing":
        return "This is already being removed. The refund goes out once the last cleanup is reviewed."
    if row.status in ("cancelled", "refunded"):
        return "This was already refunded."
    if row.status in ("exhausted", "released"):
        return "Nothing is left to refund. All of it went to cleanups."
    if row.model == "group_support" and row.status == "funded":
        alloc = (
            await db.execute(
                text("SELECT status FROM sponsorship_allocations WHERE sponsorship_id = :id AND is_direct"),
                {"id": str(row.id)},
            )
        ).fetchone()
        if alloc is not None and alloc.status != "pending_review":
            return "The group's payout was already reviewed, so this can no longer be removed."
    return None


async def cancel_sponsorship(
    db: AsyncSession, sponsorship_id: UUID, user_id: UUID, is_payments_admin: bool, reason: str | None
) -> dict:
    row = await _load(db, sponsorship_id, lock=True)
    if row is None:
        await db.rollback()
        raise CancelError(404, "Sponsorship not found")
    if not is_payments_admin and not await _is_sponsor(db, row, user_id):
        await db.rollback()
        raise CancelError(403, "Only the sponsor or a payments admin can remove this.")
    blocker = await _blocker(db, row)
    if blocker:
        await db.rollback()
        raise CancelError(409, blocker)
    reason = (reason or "").strip()[:500] or None
    params = {"id": str(row.id), "by": str(user_id), "reason": reason}

    if row.status == "pending_funding":
        await db.execute(
            text("""
                UPDATE sponsorships SET status = 'cancelled', cancelled_at = now(), cancelled_by = :by, cancel_reason = :reason
                WHERE id = :id
            """),
            params,
        )
        await db.commit()
        if row.stripe_checkout_session_id:
            try:
                stripe_mode.client_for(row.livemode).checkout.sessions.expire(row.stripe_checkout_session_id)
            except Exception:
                logger.info("sponsorship cancel: checkout session %s was not open", row.stripe_checkout_session_id)
        return {"status": "cancelled", "refunded_cents": 0}

    if row.model == "group_support":
        # Nothing reviewed yet (checked in _blocker): drop the queued payout so the full amount is free.
        await db.execute(
            text("""
                UPDATE sponsorship_allocations
                SET status = 'rejected', reviewed_by = :by, reviewed_at = now(), reject_reason = 'Sponsor removed this sponsorship'
                WHERE sponsorship_id = :id AND is_direct AND status = 'pending_review'
            """),
            params,
        )

    await db.execute(
        text("""
            UPDATE sponsorships SET status = 'closing', cancelled_at = now(), cancelled_by = :by, cancel_reason = :reason
            WHERE id = :id
        """),
        params,
    )
    await db.commit()
    if row.model == "group_area":
        await _tell_event_hosts(db, row)
    result = await finalize_if_ready(db, row.id, force=True)
    return result or {"status": "closing"}


async def _tell_event_hosts(db: AsyncSession, row) -> None:
    from app.services.marketplace import _notify_safe
    from app.services.sponsored_cleanups import HOLD_STATUSES

    events = (
        await db.execute(
            text("""
                SELECT DISTINCT c.id, c.title, gm.user_id
                FROM cleanups c JOIN group_members gm ON gm.group_id = c.group_id AND gm.role = 'admin'
                WHERE c.sponsorship_id = :id AND c.status = ANY(:statuses)
                  AND COALESCE(c.scheduled_start, now()) > now() - interval '1 day'
            """),
            {"id": str(row.id), "statuses": list(HOLD_STATUSES)},
        )
    ).fetchall()
    area = row.area_name or "the sponsored area"
    for e in events:
        await _notify_safe(
            db, e.user_id, "sponsorship_area_removed", "Sponsored area removed",
            f"The sponsor removed {area}, so it will not pay for {e.title or 'your cleanup'}. "
            "Events already finished and waiting for review still get paid.",
            f"/cleanup-events/{e.id}", "Open event",
        )


async def _already_refunded_here(client, payment_intent_id: str, sponsorship_id: str) -> bool:
    """A refund this flow already made for this removal, found on Stripe itself so a retry after a
    crash never pays twice (idempotency keys only last 24 hours)."""
    refunds = client.refunds.list(params={"payment_intent": payment_intent_id, "limit": 100})
    return any((r.metadata or {}).get("frontline_cancel") == sponsorship_id for r in refunds.data)


async def _refund(row, amount: int, cancel_id: str) -> None:
    client = stripe_mode.client_for(row.livemode)
    if await _already_refunded_here(client, row.stripe_payment_intent_id, cancel_id):
        return
    client.refunds.create(
        params={
            "payment_intent": row.stripe_payment_intent_id,
            "amount": amount,
            "metadata": {"frontline_cancel": cancel_id},
        },
        options={"idempotency_key": f"sponsorship-cancel-{cancel_id}-{row.id}"},
    )


async def finalize_if_ready(db: AsyncSession, sponsorship_id: UUID | str, force: bool = False) -> dict | None:
    """Refund the balance of a closing sponsorship once no claim is live and nothing waits for review.
    Returns None when the row is not closing. Safe to call from any hook: it does nothing until ready."""
    sid = str(sponsorship_id)
    if not force and time.monotonic() - _last_failure.get(sid, 0) < RETRY_BACKOFF_S:
        return None
    row = await _load(db, sid, lock=True)
    if row is None or row.status != "closing":
        await db.rollback()
        return None
    claims, pending_n, _ = await _in_flight(db, sid)
    if claims or pending_n:
        await db.rollback()
        return {"status": "closing", "live_claims": claims, "pending_count": pending_n}

    refundable = max(int(row.remaining_cents or 0), 0)
    contributors = await _contributors(db, sid)
    shares = _shares(contributors, refundable)
    try:
        for s in shares:
            if s["refund"] > 0 and s["row"].stripe_payment_intent_id:
                await _refund(s["row"], s["refund"], sid)
    except Exception:
        await db.rollback()
        _last_failure[sid] = time.monotonic()
        logger.exception("sponsorship cancel: refund failed for %s, will retry", sid)
        from app.services.marketplace import _notify_admins

        await _notify_admins(
            db, "payments_admin_alert", "Sponsorship refund failed",
            f"Refunding removed sponsorship {sid} failed. It will retry; check Stripe if it keeps failing.", "/admin",
        )
        return {"status": "closing", "refund_failed": True}
    _last_failure.pop(sid, None)

    for s in shares:
        c = s["row"]
        await db.execute(
            text("""
                UPDATE sponsorships
                SET refunded_cents = refunded_cents + :refund,
                    status = 'cancelled',
                    remaining_cents = 0,
                    cancelled_at = COALESCE(cancelled_at, now()),
                    cancelled_by = COALESCE(cancelled_by, :by),
                    cancel_reason = COALESCE(cancel_reason, :reason)
                WHERE id = :id
            """),
            {
                "id": str(c.id),
                "refund": s["refund"] if c.stripe_payment_intent_id else 0,
                "by": str(row.cancelled_by) if row.cancelled_by else None,
                "reason": row.cancel_reason,
            },
        )
    if not any(c.topup_of is None for c in contributors):
        await db.execute(text("UPDATE sponsorships SET status = 'cancelled', remaining_cents = 0 WHERE id = :id"), {"id": sid})
    await db.commit()

    by_sponsor = bool(row.cancelled_by) and await _is_sponsor(db, row, row.cancelled_by)
    await _notify_contributors(db, row, shares, by_sponsor)
    total = sum(s["refund"] for s in shares if s["row"].stripe_payment_intent_id)
    return {"status": "cancelled", "refunded_cents": total}


async def _notify_contributors(db: AsyncSession, parent, shares: list[dict], by_sponsor: bool) -> None:
    from app.services.marketplace import _notify_safe

    place = _place(parent)
    for s in shares:
        c = s["row"]
        charged, refund = int(c.charged_cents), s["refund"] if c.stripe_payment_intent_id else 0
        if refund >= charged:
            money = f"All {_usd(charged)} went back to your original payment method."
        elif refund > 0:
            money = f"{_usd(refund)} of your {_usd(charged)} went back to your original payment method. The rest had already been paid to cleaners."
        else:
            money = f"Your {_usd(charged)} had already been paid to cleaners, so there was nothing left to refund."
        if c.topup_of is None:
            title = "Your sponsorship was removed"
            lead = f"{place[0].upper() + place[1:]} was removed." if not by_sponsor else f"You removed {place}."
        else:
            title = "A site you added money to was removed"
            lead = f"The sponsor removed {place}." if by_sponsor else f"{place[0].upper() + place[1:]} was removed."
        await _notify_safe(db, c.notify_uid, "sponsorship_cancelled", title, f"{lead} {money}", "/earn", "Open Earn")


async def sweep_closing(db: AsyncSession, only: list[str] | None = None) -> None:
    """Backstop: try to finish every closing sponsorship (or just the given ones). Called from read
    paths and claim/review hooks, so no scheduler is needed."""
    if only is not None:
        ids = [str(i) for i in only]
    else:
        ids = [str(r[0]) for r in (await db.execute(text("SELECT id FROM sponsorships WHERE status = 'closing'"))).all()]
    for sid in ids:
        try:
            await finalize_if_ready(db, sid)
        except Exception:
            await db.rollback()
            logger.exception("sponsorship cancel: finalize failed for %s", sid)


async def refund_topup(db: AsyncSession, topup_id: UUID, admin_id: UUID, reason: str | None) -> dict:
    """Payments admin only: refund one top-up's share of what is left and take it off the site."""
    topup = await _load(db, topup_id)
    if topup is None or topup.topup_of is None:
        await db.rollback()
        raise CancelError(404, "Top-up not found")
    parent = await _load(db, topup.topup_of, lock=True)
    if parent is None or parent.status != "funded":
        await db.rollback()
        raise CancelError(409, "Only a top-up on a live site can be refunded on its own.")
    if topup.status != "funded":
        await db.rollback()
        raise CancelError(409, "This top-up was not paid or was already refunded.")
    _, _, pending_cents = await _in_flight(db, parent.id)
    refundable = max(int(parent.remaining_cents or 0) - pending_cents, 0)
    share = next((s for s in _shares(await _contributors(db, parent.id), refundable) if str(s["row"].id) == str(topup.id)), None)
    if share is None or share["refund"] <= 0 or not topup.stripe_payment_intent_id:
        await db.rollback()
        raise CancelError(409, "Nothing is left of this top-up to refund.")
    try:
        await _refund(share["row"], share["refund"], str(topup.id))
    except Exception:
        await db.rollback()
        logger.exception("sponsorship cancel: top-up refund failed for %s", topup.id)
        raise CancelError(502, "Stripe did not accept the refund. Try again in a minute.")
    await db.execute(
        text("""
            UPDATE sponsorships
            SET status = 'cancelled', refunded_cents = refunded_cents + :refund, cancelled_at = now(),
                cancelled_by = :by, cancel_reason = :reason
            WHERE id = :id
        """),
        {"id": str(topup.id), "refund": share["refund"], "by": str(admin_id), "reason": (reason or "").strip()[:500] or None},
    )
    await db.execute(
        text("""
            UPDATE sponsorships
            SET remaining_cents = GREATEST(remaining_cents - :amt, 0),
                status = CASE WHEN remaining_cents - :amt <= 0 THEN 'exhausted' ELSE status END
            WHERE id = :id
        """),
        {"id": str(parent.id), "amt": share["amount_part"]},
    )
    await db.commit()
    from app.services.marketplace import _notify_safe

    charged = int(share["row"].charged_cents)
    await _notify_safe(
        db, share["row"].notify_uid, "sponsorship_cancelled", "Your added money was refunded",
        f"{_usd(share['refund'])} of the {_usd(charged)} you added to {_place(parent)} went back to your original payment method.",
        "/earn", "Open Earn",
    )
    return {"status": "cancelled", "refunded_cents": share["refund"]}


async def refund_stray_payment(db: AsyncSession, sponsorship_id: str, payment_intent_id: str | None, livemode: bool | None) -> bool:
    """A Checkout that completes after its sponsorship (or the site it tops up) was removed: refund it
    in full so the money is never stranded. Returns True when it handled the payment."""
    row = await _load(db, sponsorship_id)
    if row is None or not payment_intent_id:
        return False
    parent = await _load(db, row.topup_of) if row.topup_of else None
    stray = row.status == "cancelled" or (
        row.status == "pending_funding" and parent is not None and parent.status not in ("funded", "exhausted")
    )
    if not stray:
        return False
    try:
        stripe_mode.client_for(livemode).refunds.create(
            params={"payment_intent": payment_intent_id, "metadata": {"frontline_cancel": str(row.id)}},
            options={"idempotency_key": f"sponsorship-stray-{row.id}"},
        )
    except Exception:
        logger.exception("sponsorship cancel: stray payment refund failed for %s", row.id)
        from app.services.marketplace import _notify_admins

        await _notify_admins(
            db, "payments_admin_alert", "Payment for a removed sponsorship",
            f"Sponsorship {row.id} was paid after it was removed and the automatic refund failed. Refund {payment_intent_id} in Stripe.",
            "/admin",
        )
        return True
    charged = int(row.amount_cents) + (int(row.platform_fee_cents) if row.fee_on_top else 0)
    await db.execute(
        text("""
            UPDATE sponsorships
            SET status = 'cancelled', stripe_payment_intent_id = :pi, refunded_cents = :charged,
                cancelled_at = COALESCE(cancelled_at, now())
            WHERE id = :id
        """),
        {"id": str(row.id), "pi": payment_intent_id, "charged": charged},
    )
    await db.commit()
    from app.services.marketplace import _notify_safe

    await _notify_safe(
        db, row.notify_uid, "sponsorship_cancelled", "Your payment was refunded",
        f"The sponsorship you paid for was removed before your payment went through, so all {_usd(charged)} went back to your original payment method.",
        "/earn", "Open Earn",
    )
    return True
