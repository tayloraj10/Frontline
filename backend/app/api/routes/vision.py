import json
import logging
import uuid

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.routes.upload import _key_from_public_url
from app.core.auth import CurrentUser, require_user
from app.core.config import settings
from app.core.rate_limit import rate_limit
from app.db.database import get_db
from app.services import vision
from app.services.admin_roles import is_site_admin
from app.services.game_settings import get_game_settings

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/vision", tags=["vision"])

# Only the calls that spend money are rate limited, not the usage lookup.
limit_analyses = [Depends(rate_limit("vision", 10, 60))]

MAX_CLEANUP_PHOTOS = 4
DEFAULT_USER_DAILY_CAP = 10
DEFAULT_GLOBAL_DAILY_CAP = 100
SHARED_LIMIT_MESSAGE = "Photo reading has reached its limit for today. Please fill this in yourself."
ALLOWED_KEY_PREFIXES = ("uploads/contributions/", "dev/uploads/contributions/")


class CleanupRequest(BaseModel):
    photo_urls: list[str] = Field(min_length=1, max_length=MAX_CLEANUP_PHOTOS)


class TrashReportRequest(BaseModel):
    photo_url: str


def _check_photo_urls(urls: list[str]) -> None:
    """Only photos uploaded to our own storage may be sent to the model."""
    for url in urls:
        key = _key_from_public_url(url) if settings.r2_public_url else None
        if key is None or ".." in key or not key.startswith(ALLOWED_KEY_PREFIXES):
            raise HTTPException(400, "Photos must be uploaded to Frontline first.")


async def _daily_counts(db: AsyncSession, user: CurrentUser) -> tuple[int, int]:
    """Analyses in the last 24 hours: (by this person, by everyone)."""
    counts = (
        await db.execute(
            text(
                "SELECT count(*) FILTER (WHERE user_id = :user_id), count(*) FROM vision_analyses "
                "WHERE created_at > now() - interval '24 hours'"
            ),
            {"user_id": str(user.id)},
        )
    ).first()
    return counts[0], counts[1]


async def _reserve(db: AsyncSession, user: CurrentUser, kind: str, urls: list[str]) -> str:
    """Check the switches and daily caps, then record the attempt so it counts against them."""
    game = await get_game_settings(db)
    if not game.get("vision_autofill_enabled", 0) or (settings.is_production and not settings.anthropic_api_key):
        raise HTTPException(503, "Photo auto-fill is not available right now.")
    if not game.get("vision_autofill_public", 0) and not await is_site_admin(db, user.id):
        raise HTTPException(503, "Photo auto-fill is not available right now.")

    by_user, by_everyone = await _daily_counts(db, user)
    user_cap = int(game.get("vision_daily_cap_per_user", DEFAULT_USER_DAILY_CAP))
    if by_user >= user_cap:
        raise HTTPException(
            429, f"You've used all {user_cap} photo reads for today. Please fill this in yourself."
        )
    if by_everyone >= game.get("vision_daily_cap_global", DEFAULT_GLOBAL_DAILY_CAP):
        raise HTTPException(429, SHARED_LIMIT_MESSAGE)

    analysis_id = str(uuid.uuid4())
    await db.execute(
        text(
            "INSERT INTO vision_analyses (id, user_id, kind, photo_urls) "
            "VALUES (:id, :user_id, :kind, :photo_urls)"
        ),
        {"id": analysis_id, "user_id": str(user.id), "kind": kind, "photo_urls": urls},
    )
    # Committing here also frees the database connection while we wait on the model.
    await db.commit()
    return analysis_id


async def _run(db: AsyncSession, analysis_id: str, urls: list[str], system: str, prompt: str, schema):
    try:
        return await vision.analyze(urls, system, prompt, schema)
    except vision.VisionUnavailable:
        logger.exception("Photo analysis %s failed", analysis_id)
        raise HTTPException(503, "Could not read that photo. Please fill in the form yourself.")


async def _store(db: AsyncSession, analysis_id: str, reply: vision.VisionReply, result: dict) -> None:
    await db.execute(
        text(
            "UPDATE vision_analyses SET model = :model, input_tokens = :input_tokens, "
            "output_tokens = :output_tokens, result = CAST(:result AS jsonb) WHERE id = :id"
        ),
        {
            "id": analysis_id,
            "model": reply.model,
            "input_tokens": reply.input_tokens,
            "output_tokens": reply.output_tokens,
            "result": json.dumps(result),
        },
    )
    await db.commit()


@router.get("/usage")
async def usage(user: CurrentUser = Depends(require_user), db: AsyncSession = Depends(get_db)):
    """How many analyses this person has left, shown under the form's button."""
    game = await get_game_settings(db)
    by_user, by_everyone = await _daily_counts(db, user)
    limit = int(game.get("vision_daily_cap_per_user", DEFAULT_USER_DAILY_CAP))
    shared_full = by_everyone >= game.get("vision_daily_cap_global", DEFAULT_GLOBAL_DAILY_CAP)
    return {
        "limit": limit,
        "remaining": max(limit - by_user, 0),
        "blocked_message": SHARED_LIMIT_MESSAGE if shared_full else None,
    }


@router.post("/cleanup", dependencies=limit_analyses)
async def analyze_cleanup(
    body: CleanupRequest,
    user: CurrentUser = Depends(require_user),
    db: AsyncSession = Depends(get_db),
):
    _check_photo_urls(body.photo_urls)
    analysis_id = await _reserve(db, user, "cleanup", body.photo_urls)
    reply = await _run(
        db,
        analysis_id,
        body.photo_urls,
        vision.CLEANUP_SYSTEM,
        "Count the filled trash bags in these photos.",
        vision.CleanupAnswer,
    )

    answer = reply.parsed
    result = {
        "small_bags": min(max(answer.small_bags, 0), vision.MAX_BAG_COUNT),
        "large_bags": min(max(answer.large_bags, 0), vision.MAX_BAG_COUNT),
        "unclear": answer.unclear,
        "note": answer.note,
    }
    await _store(db, analysis_id, reply, result)
    return result


@router.post("/trash-report", dependencies=limit_analyses)
async def analyze_trash_report(
    body: TrashReportRequest,
    user: CurrentUser = Depends(require_user),
    db: AsyncSession = Depends(get_db),
):
    _check_photo_urls([body.photo_url])
    analysis_id = await _reserve(db, user, "trash_report", [body.photo_url])
    reply = await _run(
        db,
        analysis_id,
        [body.photo_url],
        vision.TRASH_REPORT_SYSTEM,
        "How big is the cleanup job in this photo?",
        vision.TrashReportAnswer,
    )
    answer = reply.parsed
    result = {
        "trash_visible": answer.trash_visible,
        "severity": answer.severity if answer.trash_visible else None,
        "note": answer.note,
    }
    await _store(db, analysis_id, reply, result)
    return result
