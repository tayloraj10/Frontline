"""Keeps Resend contacts and segments in step with user_contact_prefs, for newsletters.

Our database is the source of truth. Everything here is off while RESEND_MARKETING_API_KEY is blank.
Transactional email does not go through this module (see app/services/email.py).
"""

import asyncio
import logging
from urllib.parse import quote

import httpx
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.db.database import AsyncSessionLocal

logger = logging.getLogger(__name__)

API = "https://api.resend.com"
BATCH = 25
GENERAL = "general"

# Who Resend is out of date about. Opted-out people only matter if a contact already exists, and
# unconfirmed email addresses are never sent to Resend.
PENDING = """
    p.marketing_emails_changed_at IS NOT NULL
    AND u.email IS NOT NULL
    AND ((p.marketing_emails AND u.email_confirmed_at IS NOT NULL) OR
         (NOT p.marketing_emails AND p.resend_email IS NOT NULL))
    AND (p.resend_synced_at IS NULL
         OR p.updated_at > p.resend_synced_at
         OR p.resend_email IS DISTINCT FROM lower(u.email))
"""

SELECT_PENDING = f"""
    SELECT p.user_id, p.marketing_emails, p.marketing_emails_changed_at, p.resend_email,
           p.resend_synced_at, p.updated_at, lower(u.email) AS email,
           COALESCE(pr.display_name, pr.username) AS name,
           ARRAY(SELECT m.slug FROM user_markets um JOIN markets m ON m.id = um.market_id
                 WHERE um.user_id = p.user_id) AS markets
    FROM user_contact_prefs p
    JOIN auth.users u ON u.id = p.user_id
    JOIN profiles pr ON pr.id = p.user_id
    WHERE {PENDING}
"""


def enabled() -> bool:
    return bool(settings.resend_marketing_api_key)


async def request(method: str, path: str, json: dict | None = None) -> httpx.Response:
    """One Resend call, waiting out rate limits. Returns the response whatever its status."""
    async with httpx.AsyncClient(timeout=20.0) as client:
        for attempt in range(5):
            response = await client.request(
                method,
                f"{API}{path}",
                json=json,
                headers={"Authorization": f"Bearer {settings.resend_marketing_api_key}"},
            )
            if response.status_code != 429 or attempt == 4:
                break
            try:
                delay = float(response.headers.get("retry-after", 1))
            except ValueError:
                delay = 1.0
            await asyncio.sleep(min(delay, 10.0))
    return response


async def _call(method: str, path: str, json: dict | None = None, ignore: tuple[int, ...] = ()) -> httpx.Response:
    response = await request(method, path, json)
    if response.status_code not in ignore:
        response.raise_for_status()
    return response


def _contact(email: str) -> str:
    return f"/contacts/{quote(email, safe='')}"


async def segment_id(db: AsyncSession, key: str) -> str:
    """The Resend segment for 'general' or a market slug, created the first time it is needed."""
    find = text("SELECT resend_segment_id FROM newsletter_segments WHERE key = :key")
    found = (await db.execute(find, {"key": key})).scalar()
    if found:
        return found
    created = await _call("POST", "/segments", {"name": f"Newsletter: {key}"})
    await db.execute(
        text("""
            INSERT INTO newsletter_segments (key, resend_segment_id) VALUES (:key, :id)
            ON CONFLICT (key) DO NOTHING
        """),
        {"key": key, "id": created.json()["id"]},
    )
    return (await db.execute(find, {"key": key})).scalar()


async def _sync_row(db: AsyncSession, row) -> None:
    email, existing = row["email"], row["resend_email"]
    if existing and existing != email:
        await _call("DELETE", _contact(existing), ignore=(404,))
        existing = None

    if not row["marketing_emails"]:
        if existing:
            await _call("PATCH", _contact(existing), {"unsubscribed": True}, ignore=(404,))
    else:
        wanted = {GENERAL, *row["markets"]}
        segments = {key: await segment_id(db, key) for key in sorted(wanted)}
        # True when the person changed the toggle in the app since the last sync.
        fresh = row["resend_synced_at"] is None or row["marketing_emails_changed_at"] > row["resend_synced_at"]
        found = await _call("GET", _contact(email), ignore=(404,))
        if found.status_code == 404:
            await _call("POST", "/contacts", {
                "email": email,
                "first_name": row["name"] or "",
                "unsubscribed": False,
                "segments": [{"id": i} for i in segments.values()],
            })
        elif found.json().get("unsubscribed") and not fresh:
            # They unsubscribed in Resend and we missed it. Never turn them back on from here.
            await db.execute(
                text("""
                    UPDATE user_contact_prefs
                    SET marketing_emails = false, marketing_source = 'unsubscribe', resend_email = :email,
                        marketing_emails_changed_at = now(), updated_at = now(), resend_synced_at = now()
                    WHERE user_id = :id
                """),
                {"id": row["user_id"], "email": email},
            )
            return
        else:
            patch = {"first_name": row["name"] or ""}
            if fresh:
                patch["unsubscribed"] = False
            await _call("PATCH", _contact(email), patch)
            for sid in segments.values():
                added = await request("POST", f"{_contact(email)}/segments/{sid}")
                if added.status_code != 409 and "already" not in added.text.lower():
                    added.raise_for_status()
            others = await db.execute(
                text("SELECT resend_segment_id FROM newsletter_segments WHERE NOT (key = ANY(:keys))"),
                {"keys": list(wanted)},
            )
            for sid in others.scalars().all():
                await _call("DELETE", f"{_contact(email)}/segments/{sid}", ignore=(404,))
        existing = email

    # The row's updated_at as read, so a change made while syncing stays pending.
    await db.execute(
        text("UPDATE user_contact_prefs SET resend_email = :email, resend_synced_at = :at WHERE user_id = :id"),
        {"id": row["user_id"], "email": existing, "at": row["updated_at"]},
    )


async def pending_count(db: AsyncSession) -> int:
    result = await db.execute(text(f"""
        SELECT count(*) FROM user_contact_prefs p JOIN auth.users u ON u.id = p.user_id WHERE {PENDING}
    """))
    return result.scalar_one()


async def sync_pending(db: AsyncSession, limit: int = BATCH) -> dict:
    synced = failed = 0
    if enabled():
        rows = (await db.execute(text(f"{SELECT_PENDING} ORDER BY random() LIMIT :n"), {"n": limit})).mappings().all()
        for row in rows:
            try:
                await _sync_row(db, row)
                await db.commit()
                synced += 1
            except httpx.HTTPError as exc:
                await db.rollback()
                failed += 1
                logger.warning("Resend sync failed for user %s: %s", row["user_id"], exc)
    return {"synced": synced, "failed": failed, "pending": await pending_count(db)}


async def sync_user(user_id) -> None:
    """Background task after a user changes their preferences. Failures stay pending."""
    if not enabled():
        return
    try:
        async with AsyncSessionLocal() as db:
            row = (
                await db.execute(text(f"{SELECT_PENDING} AND p.user_id = :id"), {"id": user_id})
            ).mappings().first()
            if row:
                await _sync_row(db, row)
                await db.commit()
    except Exception:
        logger.warning("Resend sync failed for user %s", user_id, exc_info=True)


async def delete_contact(email: str) -> None:
    """Best effort, for account deletion."""
    if not enabled():
        return
    try:
        await _call("DELETE", _contact(email), ignore=(404,))
    except httpx.HTTPError as exc:
        logger.warning("Could not delete Resend contact: %s", exc)
