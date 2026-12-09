"""Who is blocked from money writes: unsigned payments beta testers, and anyone who has not confirmed 18+.

A user must sign when they are flagged profiles.rewards_beta, payments are not yet live for everyone
(payments_enabled != 1), and a current 'beta' agreement exists that they have not accepted.
"""

from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

UNSIGNED_MESSAGE = "Sign the payments beta agreement first. Open the Earn page to review it."
AGE_MESSAGE = "Confirm you are at least 18 first. Open the Earn page to do it."


async def needs_signature(db: AsyncSession, user_id: UUID) -> bool:
    row = (
        await db.execute(
            text(
                """SELECT 1 FROM profiles p
                   JOIN marketplace_agreements g ON g.kind = 'beta' AND g.is_current
                   WHERE p.id = :u AND p.rewards_beta
                     AND NOT EXISTS (SELECT 1 FROM game_settings s WHERE s.key = 'payments_enabled' AND s.value = 1)
                     AND NOT EXISTS (SELECT 1 FROM marketplace_agreement_acceptances a
                                     WHERE a.user_id = p.id AND a.agreement_id = g.id)"""
            ),
            {"u": user_id},
        )
    ).first()
    return row is not None


async def needs_age_confirmation(db: AsyncSession, user_id: UUID) -> bool:
    """18+ counts from the confirmation prompt or from any agreement signed with the 18+ box ticked."""
    row = (
        await db.execute(
            text(
                """SELECT 1 FROM profiles p
                   WHERE p.id = :u AND p.adult_confirmed_at IS NULL
                     AND NOT EXISTS (SELECT 1 FROM marketplace_agreement_acceptances a
                                     WHERE a.user_id = p.id AND a.is_adult)"""
            ),
            {"u": user_id},
        )
    ).first()
    return row is not None


async def confirm_age(db: AsyncSession, user_id: UUID) -> None:
    await db.execute(
        text("UPDATE profiles SET adult_confirmed_at = now() WHERE id = :u AND adult_confirmed_at IS NULL"),
        {"u": user_id},
    )
    await db.commit()
