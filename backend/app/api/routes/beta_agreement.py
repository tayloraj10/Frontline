"""Read and accept the payments beta agreement, confirm 18+, and the gate that enforces both on the money routers."""

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.auth import CurrentUser, optional_user, require_user
from app.core.client_ip import signer_ip
from app.core.rate_limit import limit_writes
from app.db.database import get_db
from app.services import marketplace as svc
from app.services.beta_agreement import (
    AGE_MESSAGE,
    UNSIGNED_MESSAGE,
    confirm_age,
    needs_age_confirmation,
    needs_signature,
)

router = APIRouter(prefix="/beta-agreement", tags=["beta-agreement"])


async def require_beta_signature(
    request: Request, user: CurrentUser | None = Depends(optional_user), db: AsyncSession = Depends(get_db)
) -> None:
    """Added to every money router. Blocks writes by a beta tester who has not signed, or by anyone who has
    not confirmed 18+. Reads pass, and so do callers with no user token (Stripe webhooks, cron sweeps): the route's own auth handles those."""
    if request.method in ("GET", "HEAD", "OPTIONS") or user is None:
        return
    if await needs_signature(db, user.id):
        raise HTTPException(403, UNSIGNED_MESSAGE)
    # Signing an agreement is itself a way to confirm 18+ (accept_agreement requires the box).
    if request.scope.get("path", "").endswith("/agreements/accept"):
        return
    if await needs_age_confirmation(db, user.id):
        raise HTTPException(403, AGE_MESSAGE)


@router.get("")
async def status(user: CurrentUser = Depends(require_user), db: AsyncSession = Depends(get_db)):
    if not await needs_signature(db, user.id):
        return {"required": False, "agreement": None, "age_required": await needs_age_confirmation(db, user.id)}
    # The beta agreement has its own 18+ box, so the separate age prompt is not needed first.
    return {"required": True, "agreement": await svc.agreement_for(db, user.id, "beta"), "age_required": False}


@router.post("/confirm-age", dependencies=[Depends(limit_writes)])
async def confirm_age_route(user: CurrentUser = Depends(require_user), db: AsyncSession = Depends(get_db)):
    await confirm_age(db, user.id)
    return {"age_required": False}


class Accept(BaseModel):
    legal_name: str
    is_adult: bool = False
    app_version: str | None = None


@router.post("/accept", dependencies=[Depends(limit_writes)])
async def accept(
    body: Accept, request: Request, user: CurrentUser = Depends(require_user), db: AsyncSession = Depends(get_db)
):
    ip = signer_ip(request)
    try:
        return await svc.accept_agreement(db, user.id, "beta", body.legal_name, body.is_adult, ip, body.app_version)
    except svc.MarketplaceError as e:
        raise HTTPException(e.status, e.message)
