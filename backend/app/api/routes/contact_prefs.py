"""The signed-in user's marketing email choice, phone number and markets."""

import re
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.auth import CurrentUser, require_user
from app.db.database import get_db
from app.services import resend_marketing

router = APIRouter(prefix="/contact-prefs", tags=["contact-prefs"])


class ContactPrefsUpdate(BaseModel):
    """Only the fields sent are changed."""

    source: Literal["popup", "signup", "settings"]
    marketing_emails: bool | None = None
    phone: str | None = Field(default=None, max_length=40)
    market_ids: list[UUID] | None = None
    prompted: bool = False


def normalize_phone(raw: str | None) -> str | None:
    """E.164-style. A bare 10 digit number is read as US."""
    value = (raw or "").strip()
    if not value:
        return None
    digits = re.sub(r"\D", "", value)
    if re.fullmatch(r"\+?[\d\s().-]+", value):
        if value.startswith("+"):
            if 8 <= len(digits) <= 15:
                return f"+{digits}"
        elif len(digits) == 10:
            return f"+1{digits}"
        elif len(digits) == 11 and digits.startswith("1"):
            return f"+{digits}"
    raise HTTPException(422, "Enter a valid phone number. Add the country code if it is outside the US.")


async def _read(db: AsyncSession, user_id: UUID) -> dict:
    row = (
        await db.execute(text("SELECT * FROM user_contact_prefs WHERE user_id = :id"), {"id": user_id})
    ).mappings().first()
    markets = (
        await db.execute(text("SELECT id, name FROM markets WHERE active ORDER BY name"))
    ).mappings().all()
    selected = (
        await db.execute(text("SELECT market_id FROM user_markets WHERE user_id = :id"), {"id": user_id})
    ).scalars().all()
    return {
        "asked": bool(row and row["marketing_emails_changed_at"]),
        "marketing_emails": bool(row and row["marketing_emails"]),
        "phone": row["phone"] if row else None,
        "contact_prompted": bool(row and row["contact_prompted_at"]),
        "market_ids": [str(i) for i in selected],
        "markets": [{"id": str(m["id"]), "name": m["name"]} for m in markets],
    }


@router.get("")
async def get_prefs(user: CurrentUser = Depends(require_user), db: AsyncSession = Depends(get_db)):
    return await _read(db, user.id)


@router.put("")
async def update_prefs(
    body: ContactPrefsUpdate,
    background: BackgroundTasks,
    user: CurrentUser = Depends(require_user),
    db: AsyncSession = Depends(get_db),
):
    await db.execute(
        text("INSERT INTO user_contact_prefs (user_id) VALUES (:id) ON CONFLICT (user_id) DO NOTHING"),
        {"id": user.id},
    )
    row = (
        await db.execute(
            text("SELECT * FROM user_contact_prefs WHERE user_id = :id FOR UPDATE"), {"id": user.id}
        )
    ).mappings().one()
    resync = False

    if body.marketing_emails is not None and (
        row["marketing_emails_changed_at"] is None or body.marketing_emails != row["marketing_emails"]
    ):
        await db.execute(
            text("""
                UPDATE user_contact_prefs
                SET marketing_emails = :value, marketing_source = :source, marketing_emails_changed_at = now()
                WHERE user_id = :id
            """),
            {"id": user.id, "value": body.marketing_emails, "source": body.source},
        )
        resync = True

    if "phone" in body.model_fields_set:
        phone = normalize_phone(body.phone)
        if phone != row["phone"]:
            await db.execute(
                text("UPDATE user_contact_prefs SET phone = :phone WHERE user_id = :id"),
                {"id": user.id, "phone": phone},
            )

    if body.market_ids is not None:
        await db.execute(text("DELETE FROM user_markets WHERE user_id = :id"), {"id": user.id})
        await db.execute(
            text("""
                INSERT INTO user_markets (user_id, market_id)
                SELECT :id, m.id FROM markets m WHERE m.active AND m.id = ANY(:markets)
            """),
            {"id": user.id, "markets": body.market_ids},
        )
        resync = True

    if body.prompted:
        await db.execute(
            text("""
                UPDATE user_contact_prefs SET contact_prompted_at = COALESCE(contact_prompted_at, now())
                WHERE user_id = :id
            """),
            {"id": user.id},
        )
    if resync:
        await db.execute(
            text("UPDATE user_contact_prefs SET updated_at = now() WHERE user_id = :id"), {"id": user.id}
        )

    await db.commit()
    if resync:
        background.add_task(resend_marketing.sync_user, user.id)
    return await _read(db, user.id)
