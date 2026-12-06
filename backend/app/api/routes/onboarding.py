"""Trash War onboarding checklist. Every route acts on the signed-in user only."""

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.routes.cleanup_events import CLEANUP_EVENT_GRACE_MINUTES_AFTER_FALLBACK
from app.core.auth import CurrentUser, require_user
from app.db.database import get_db
from app.services import onboarding_checklist as checklist

router = APIRouter(prefix="/campaigns/trash-war/onboarding-checklist", tags=["onboarding"])


@router.get("")
async def get_onboarding_checklist(
    user: CurrentUser = Depends(require_user), db: AsyncSession = Depends(get_db)
):
    return await checklist.get_checklist(db, user.id, CLEANUP_EVENT_GRACE_MINUTES_AFTER_FALLBACK)
