"""Read and accept the payments beta agreement, plus the gate that enforces it on the money routers."""

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.auth import CurrentUser, optional_user, require_user
from app.core.rate_limit import limit_writes
from app.db.database import get_db
from app.services import marketplace as svc
from app.services.beta_agreement import UNSIGNED_MESSAGE, needs_signature

router = APIRouter(prefix="/beta-agreement", tags=["beta-agreement"])


async def require_beta_signature(
    request: Request, user: CurrentUser | None = Depends(optional_user), db: AsyncSession = Depends(get_db)
) -> None:
    """Added to every money router. Blocks writes by a beta tester who has not signed. Reads pass, and so
    do callers with no user token (Stripe webhooks, cron sweeps): the route's own auth handles those."""
    if request.method in ("GET", "HEAD", "OPTIONS") or user is None:
        return
    if await needs_signature(db, user.id):
        raise HTTPException(403, UNSIGNED_MESSAGE)


@router.get("")
async def status(user: CurrentUser = Depends(require_user), db: AsyncSession = Depends(get_db)):
    if not await needs_signature(db, user.id):
        return {"required": False, "agreement": None}
    return {"required": True, "agreement": await svc.current_agreement(db, "beta")}


class Accept(BaseModel):
    legal_name: str
    is_adult: bool = False
    app_version: str | None = None


@router.post("/accept", dependencies=[Depends(limit_writes)])
async def accept(
    body: Accept, request: Request, user: CurrentUser = Depends(require_user), db: AsyncSession = Depends(get_db)
):
    ip = request.headers.get("x-forwarded-for", request.client.host if request.client else None)
    try:
        return await svc.accept_agreement(db, user.id, "beta", body.legal_name, body.is_adult, ip, body.app_version)
    except svc.MarketplaceError as e:
        raise HTTPException(e.status, e.message)
