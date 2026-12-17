"""Newsletters: drafts, test and real sends for full site admins, plus the Resend webhook."""

import base64
import hashlib
import hmac
import json
import logging
import time
from datetime import datetime, timezone
from typing import Literal
from uuid import UUID

import httpx
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.auth import CurrentUser, require_admin
from app.core.config import settings
from app.db.database import get_db
from app.services import newsletter_email, resend_marketing
from app.services.email import SUPPORT_EMAIL

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/newsletters", tags=["newsletters"])

UNCONFIRMED = "Could not confirm the send. Check Resend before sending again."


class NewsletterBody(BaseModel):
    subject: str = Field(min_length=1, max_length=200)
    body: str = Field(default="", max_length=20000)
    image_url: str | None = None
    pdf_url: str | None = None
    market_id: UUID | None = None

    @field_validator("subject")
    @classmethod
    def subject_not_blank(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("Subject is required.")
        return v.strip()

    @field_validator("image_url", "pdf_url")
    @classmethod
    def web_url(cls, v: str | None) -> str | None:
        if not v:
            return None
        if not v.startswith(("https://", "http://")):
            raise ValueError("Must be a web address.")
        return v


async def _get(db: AsyncSession, newsletter_id: UUID) -> dict:
    row = (
        await db.execute(text("SELECT * FROM newsletters WHERE id = :id"), {"id": newsletter_id})
    ).mappings().first()
    if not row:
        raise HTTPException(404, "Newsletter not found.")
    return dict(row)


async def _recipients(db: AsyncSession, market_id: UUID | None) -> int:
    market = "AND EXISTS (SELECT 1 FROM user_markets um WHERE um.user_id = p.user_id AND um.market_id = :market)"
    result = await db.execute(
        text(f"""
            SELECT count(*) FROM user_contact_prefs p JOIN auth.users u ON u.id = p.user_id
            WHERE p.marketing_emails AND u.email_confirmed_at IS NOT NULL {market if market_id else ""}
        """),
        {"market": market_id} if market_id else {},
    )
    return result.scalar_one()


def _missing_config() -> list[str]:
    required = {
        "RESEND_MARKETING_API_KEY": settings.resend_marketing_api_key,
        "NEWSLETTER_FROM": settings.newsletter_from,
        "NEWSLETTER_POSTAL_ADDRESS": settings.newsletter_postal_address,
    }
    return [name for name, value in required.items() if not value]


@router.get("")
async def list_newsletters(_: CurrentUser = Depends(require_admin), db: AsyncSession = Depends(get_db)):
    rows = (
        await db.execute(text("""
            SELECT n.*, m.name AS market_name, COALESCE(p.display_name, p.username) AS sent_by_name
            FROM newsletters n
            LEFT JOIN markets m ON m.id = n.market_id
            LEFT JOIN profiles p ON p.id = n.sent_by
            ORDER BY COALESCE(n.sent_at, n.updated_at) DESC
        """))
    ).mappings().all()
    markets = (
        await db.execute(text("SELECT id, name FROM markets WHERE active ORDER BY name"))
    ).mappings().all()
    audiences = [{"market_id": None, "name": "Everyone opted in", "count": await _recipients(db, None)}]
    for m in markets:
        audiences.append({"market_id": m["id"], "name": m["name"], "count": await _recipients(db, m["id"])})
    return {
        "newsletters": [dict(r) for r in rows],
        "audiences": audiences,
        "missing_config": _missing_config(),
        "pending": await resend_marketing.pending_count(db),
    }


@router.post("")
async def create_newsletter(
    body: NewsletterBody, user: CurrentUser = Depends(require_admin), db: AsyncSession = Depends(get_db)
):
    new_id = (
        await db.execute(
            text("""
                INSERT INTO newsletters (created_by, subject, body, image_url, pdf_url, market_id)
                VALUES (:by, :subject, :body, :image_url, :pdf_url, :market_id) RETURNING id
            """),
            {"by": user.id, **body.model_dump()},
        )
    ).scalar_one()
    await db.commit()
    return await _get(db, new_id)


@router.post("/sync")
async def sync_contacts(_: CurrentUser = Depends(require_admin), db: AsyncSession = Depends(get_db)):
    if not resend_marketing.enabled():
        raise HTTPException(503, "Resend is not configured.")
    return await resend_marketing.sync_pending(db)


@router.put("/{newsletter_id}")
async def update_newsletter(
    newsletter_id: UUID,
    body: NewsletterBody,
    _: CurrentUser = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    updated = await db.execute(
        text("""
            UPDATE newsletters SET subject = :subject, body = :body, image_url = :image_url,
                   pdf_url = :pdf_url, market_id = :market_id, error = NULL, updated_at = now()
            WHERE id = :id AND status = 'draft' RETURNING id
        """),
        {"id": newsletter_id, **body.model_dump()},
    )
    if not updated.first():
        raise HTTPException(409, "Only drafts can be edited.")
    await db.commit()
    return await _get(db, newsletter_id)


@router.delete("/{newsletter_id}")
async def delete_newsletter(
    newsletter_id: UUID, _: CurrentUser = Depends(require_admin), db: AsyncSession = Depends(get_db)
):
    deleted = await db.execute(
        text("DELETE FROM newsletters WHERE id = :id AND status = 'draft' RETURNING id"), {"id": newsletter_id}
    )
    if not deleted.first():
        raise HTTPException(409, "Only drafts can be deleted.")
    await db.commit()
    return {"deleted": True}


@router.post("/{newsletter_id}/test")
async def send_test(
    newsletter_id: UUID, user: CurrentUser = Depends(require_admin), db: AsyncSession = Depends(get_db)
):
    if not resend_marketing.enabled() or not settings.newsletter_from:
        raise HTTPException(503, "Resend is not configured.")
    if not user.email:
        raise HTTPException(400, "Your account has no email address.")
    n = await _get(db, newsletter_id)
    html, plain = newsletter_email.render(
        body=n["body"], image_url=n["image_url"], pdf_url=n["pdf_url"],
        unsubscribe_url=f"{settings.frontend_url}/settings/account",
    )
    try:
        response = await resend_marketing.request("POST", "/emails", {
            "from": settings.newsletter_from, "to": [user.email], "reply_to": SUPPORT_EMAIL,
            "subject": f"[Test] {n['subject']}", "html": html, "text": plain,
        })
        response.raise_for_status()
    except httpx.HTTPError as exc:
        logger.warning("Newsletter test send failed: %s", exc)
        raise HTTPException(502, "Resend rejected the test email.")
    return {"sent_to": user.email}


async def _finish(
    db: AsyncSession, newsletter_id: UUID, status: str, error: str | None = None, broadcast_id: str | None = None
) -> None:
    await db.execute(
        text("""
            UPDATE newsletters SET status = :status, error = :error, resend_broadcast_id = :broadcast_id,
                   sent_at = CASE WHEN :sent THEN now() END, updated_at = now()
            WHERE id = :id
        """),
        {"id": newsletter_id, "status": status, "sent": status == "sent", "error": error,
         "broadcast_id": broadcast_id},
    )
    await db.commit()


@router.post("/{newsletter_id}/send")
async def send_newsletter(
    newsletter_id: UUID, user: CurrentUser = Depends(require_admin), db: AsyncSession = Depends(get_db)
):
    missing = _missing_config()
    if missing:
        raise HTTPException(503, f"Sending is not set up. Missing: {', '.join(missing)}.")
    n = await _get(db, newsletter_id)
    if not n["body"].strip() and not n["image_url"]:
        raise HTTPException(400, "Add some text or an image before sending.")
    if await resend_marketing.pending_count(db):
        raise HTTPException(409, "Some contacts are not synced yet. Sync before sending.")
    count = await _recipients(db, n["market_id"])
    if not count:
        raise HTTPException(400, "Nobody in this audience has opted in.")

    key = resend_marketing.GENERAL
    if n["market_id"]:
        key = (
            await db.execute(text("SELECT slug FROM markets WHERE id = :id"), {"id": n["market_id"]})
        ).scalar_one()
    try:
        segment = await resend_marketing.segment_id(db, key)
    except httpx.HTTPError:
        raise HTTPException(502, "Could not reach Resend. Nothing was sent.")

    # Claim the draft first so a double click cannot send it twice.
    claimed = (
        await db.execute(
            text("""
                UPDATE newsletters SET status = 'sending', sent_by = :by, recipient_count = :count,
                       error = NULL, updated_at = now()
                WHERE id = :id AND status = 'draft' RETURNING *
            """),
            {"id": newsletter_id, "by": user.id, "count": count},
        )
    ).mappings().first()
    await db.commit()
    if not claimed:
        raise HTTPException(409, "This newsletter has already been sent.")

    content = {"body": claimed["body"], "image_url": claimed["image_url"], "pdf_url": claimed["pdf_url"]}
    html, plain = newsletter_email.render(**content, unsubscribe_url=newsletter_email.UNSUBSCRIBE_VARIABLE)
    try:
        response = await resend_marketing.request("POST", "/broadcasts", {
            "segment_id": segment, "from": settings.newsletter_from, "subject": claimed["subject"],
            "name": claimed["subject"], "html": html, "text": plain, "reply_to": SUPPORT_EMAIL, "send": True,
        })
    except httpx.HTTPError as exc:
        logger.error("Newsletter %s send unconfirmed: %s", newsletter_id, exc)
        await _finish(db, newsletter_id, "failed", error=UNCONFIRMED)
        raise HTTPException(502, UNCONFIRMED)
    if response.status_code >= 500:
        await _finish(db, newsletter_id, "failed", error=UNCONFIRMED)
        raise HTTPException(502, UNCONFIRMED)
    if response.status_code >= 400:
        logger.warning("Newsletter %s rejected: %s", newsletter_id, response.text)
        message = f"Resend rejected the send ({response.status_code}). Nothing was sent."
        await _finish(db, newsletter_id, "draft", error=message)
        raise HTTPException(502, message)
    await _finish(db, newsletter_id, "sent", broadcast_id=response.json().get("id"))

    # One copy for support, not a BCC on every recipient.
    copy_html, copy_plain = newsletter_email.render(
        **content, unsubscribe_url=f"{settings.frontend_url}/settings/account"
    )
    try:
        await resend_marketing.request("POST", "/emails", {
            "from": settings.newsletter_from, "to": [SUPPORT_EMAIL],
            "subject": f"[Copy, {count} recipients] {claimed['subject']}", "html": copy_html, "text": copy_plain,
        })
    except httpx.HTTPError as exc:
        logger.warning("Newsletter support copy failed: %s", exc)
    return await _get(db, newsletter_id)


def verify_signature(secret: str, headers, payload: bytes, now: float | None = None) -> bool:
    """Svix signature scheme, which Resend webhooks use."""
    msg_id, timestamp = headers.get("svix-id"), headers.get("svix-timestamp")
    signatures = headers.get("svix-signature")
    if not (msg_id and timestamp and signatures):
        return False
    try:
        if abs((now or time.time()) - int(timestamp)) > 300:
            return False
        key = base64.b64decode(secret.removeprefix("whsec_"))
    except ValueError:
        return False
    signed = f"{msg_id}.{timestamp}.".encode() + payload
    expected = base64.b64encode(hmac.new(key, signed, hashlib.sha256).digest())
    return any(
        hmac.compare_digest(expected, part.removeprefix("v1,").encode())
        for part in signatures.split()
        if part.startswith("v1,")
    )


async def opt_out(db: AsyncSession, email: str, source: Literal["unsubscribe", "complaint"], at: datetime):
    """Turns marketing off for an address, unless the person changed their choice after the event.
    A complaint stays pending so the next sync also unsubscribes the contact in Resend."""
    synced = "resend_synced_at = now()," if source == "unsubscribe" else ""
    result = await db.execute(
        text(f"""
            UPDATE user_contact_prefs p
            SET marketing_emails = false, marketing_source = :source, {synced}
                marketing_emails_changed_at = now(), updated_at = now()
            FROM auth.users u
            WHERE u.id = p.user_id AND p.marketing_emails
              AND (p.resend_email = :email OR lower(u.email) = :email)
              AND p.marketing_emails_changed_at <= :at
            RETURNING p.user_id
        """),
        {"email": email.strip().lower(), "source": source, "at": at},
    )
    return result.scalars().all()


@router.post("/webhook")
async def resend_webhook(request: Request, background: BackgroundTasks, db: AsyncSession = Depends(get_db)):
    if not settings.resend_webhook_secret:
        raise HTTPException(503, "Webhook is not configured.")
    payload = await request.body()
    if not verify_signature(settings.resend_webhook_secret, request.headers, payload):
        raise HTTPException(400, "Invalid signature.")
    event = json.loads(payload)
    data = event.get("data") or {}
    try:
        at = datetime.fromisoformat(event["created_at"])
    except (KeyError, TypeError, ValueError):
        at = datetime.now(timezone.utc)

    if event.get("type") == "contact.updated" and data.get("unsubscribed") is True and data.get("email"):
        await opt_out(db, data["email"], "unsubscribe", at)
    elif event.get("type") == "email.complained":
        for email in data.get("to") or []:
            for user_id in await opt_out(db, email, "complaint", at):
                background.add_task(resend_marketing.sync_user, user_id)
    await db.commit()
    return {"received": True}
