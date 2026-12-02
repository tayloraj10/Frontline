from datetime import datetime, timedelta, timezone
from typing import Literal
from uuid import UUID

import stripe
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.rate_limit import limit_money, limit_writes
from app.core.auth import CurrentUser, optional_user, require_payments_admin, require_user
from app.db.database import get_db
from app.services import connect, earn_payouts, earning_limits, sponsored_cleanups
from app.services import sponsorship_cancel
from app.services import sponsorships as sponsorships_service
from app.services.admin_roles import has_admin_role
from app.services.game_settings import MIN_SMALL_PAYMENT_CENTS, max_payment_cents, min_payment_cents, platform_fee_percent

router = APIRouter(prefix="/sponsorships", tags=["sponsorships"])


class CreateSponsorshipCheckoutRequest(BaseModel):
    sponsor_type: sponsorships_service.SponsorType
    sponsor_user_id: UUID | None = None
    sponsor_business_id: UUID | None = None
    target_type: sponsorships_service.TargetType
    target_cleanup_id: UUID | None = None
    target_geo_unit_id: UUID | None = None
    amount_cents: int
    message: str | None = None
    success_url: str
    cancel_url: str
    model: sponsorships_service.Model = "general"
    payout_rule: dict | None = None
    cap_per_user_cents: int | None = None
    site_label: str | None = None
    site_latitude: float | None = None
    site_longitude: float | None = None
    site_radius_meters: int | None = None
    # group_area only: {kind: 'geo_units'|'circle'|'polygon', ...}, see build_area_geometry
    area: dict | None = None
    area_name: str | None = None
    # group_support only: the group being sponsored directly
    target_group_id: UUID | None = None
    # site / group_area: whether other people may add money onto this one (default yes)
    open_to_additions: bool = True
    # site / group_area: optional go-live time. Plus members see it one lead window earlier.
    starts_at: datetime | None = None
    # Admin only: fund from the Frontline balance instead of a card. No Checkout, no service fee.
    house_funded: bool = False

    @model_validator(mode="after")
    def _check_one_of(self):
        if self.starts_at is not None:
            if self.model not in ("site", "group_area"):
                raise ValueError("starts_at only applies to site and group_area sponsorships")
            if self.starts_at.tzinfo is None:
                raise ValueError("starts_at needs a timezone")
            now = datetime.now(timezone.utc)
            if self.starts_at <= now:
                raise ValueError("starts_at must be in the future")
            if self.starts_at > now + timedelta(days=90):
                raise ValueError("starts_at can be at most 90 days out")
        if self.sponsor_type == "user" and not self.sponsor_user_id:
            raise ValueError("sponsor_user_id is required when sponsor_type is 'user'")
        if self.sponsor_type == "business" and not self.sponsor_business_id:
            raise ValueError("sponsor_business_id is required when sponsor_type is 'business'")
        if self.target_type == "cleanup_event" and not self.target_cleanup_id:
            raise ValueError("target_cleanup_id is required when target_type is 'cleanup_event'")
        if self.target_type == "geo_unit" and not self.target_geo_unit_id:
            raise ValueError("target_geo_unit_id is required when target_type is 'geo_unit'")
        if self.model == "site":
            if self.target_type != "site":
                raise ValueError("site model requires target_type 'site'")
            if self.site_latitude is None or self.site_longitude is None or not self.site_radius_meters:
                raise ValueError("site sponsorships need site_latitude, site_longitude and site_radius_meters")
            if not self.site_label:
                raise ValueError("site sponsorships need a site_label")
        if self.model == "group_area":
            if self.target_type != "area":
                raise ValueError("group_area model requires target_type 'area'")
            if not self.area:
                raise ValueError("group_area sponsorships need an area")
        if self.target_type == "area" and self.model != "group_area":
            raise ValueError("target_type 'area' requires the group_area model")
        if self.target_type == "site" and self.model != "site":
            raise ValueError("target_type 'site' requires the site model")
        if self.model == "group_support" or self.target_type == "group":
            if self.model != "group_support" or self.target_type != "group":
                raise ValueError("group sponsorships need model and target_type 'group_support' / 'group'")
            if not self.target_group_id:
                raise ValueError("target_group_id is required for a group sponsorship")
        if self.model in ("site", "group_area") and not self.payout_rule:
            raise ValueError("payout_rule is required for site and group_area sponsorships")
        return self


async def _is_business_member(db: AsyncSession, user_id: UUID, business_id: UUID | None) -> bool:
    row = await db.execute(
        text(
            """
            SELECT 1 FROM partner_businesses b
            WHERE b.id = :bid AND b.status = 'active'
              AND (b.created_by = :uid
                   OR EXISTS (SELECT 1 FROM partner_business_admins a
                              WHERE a.business_id = b.id AND a.user_id = :uid))
            """
        ),
        {"bid": business_id, "uid": user_id},
    )
    return row.first() is not None


@router.post("/checkout-session", dependencies=[Depends(limit_money)])
async def create_checkout_session(
    payload: CreateSponsorshipCheckoutRequest,
    user: CurrentUser = Depends(require_user),
    db: AsyncSession = Depends(get_db),
):
    if payload.house_funded and not await has_admin_role(db, user.id, "payments_admin"):
        raise HTTPException(403, "Only a payments admin can fund from the Frontline balance.")
    # The sponsor is the signed-in user, or an active business they created or administer.
    if payload.sponsor_type == "business":
        if not await _is_business_member(db, user.id, payload.sponsor_business_id):
            raise HTTPException(403, "You can only sponsor as a business you belong to.")
        sponsor_user_id = None
    else:
        sponsor_user_id = user.id
    payout_rule = None
    area_wkt = area_source = area_default_name = None
    try:
        if payload.model in ("site", "group_area"):
            payout_rule = sponsored_cleanups.validate_payout_rule(payload.model, payload.payout_rule or {})
        if payload.model == "site":
            await sponsored_cleanups.validate_site_radius(db, payload.site_radius_meters or 0)
        if payload.model == "group_area":
            area_wkt, area_source, area_default_name = await sponsored_cleanups.build_area_geometry(
                db, payload.area or {}
            )
    except sponsored_cleanups.SponsoredError as e:
        raise HTTPException(e.status_code, e.detail) from e
    try:
        url = await sponsorships_service.create_sponsorship_checkout_session(
            db,
            sponsor_type=payload.sponsor_type,
            sponsor_user_id=sponsor_user_id,
            sponsor_business_id=payload.sponsor_business_id,
            target_type=payload.target_type,
            target_cleanup_id=payload.target_cleanup_id,
            target_geo_unit_id=payload.target_geo_unit_id,
            amount_cents=payload.amount_cents,
            message=payload.message,
            success_url=payload.success_url,
            cancel_url=payload.cancel_url,
            model=payload.model,
            payout_rule=payout_rule,
            cap_per_user_cents=None,  # retired: no per-person cap on a site
            site_label=payload.site_label,
            site_latitude=payload.site_latitude,
            site_longitude=payload.site_longitude,
            site_radius_meters=payload.site_radius_meters,
            area_wkt=area_wkt,
            area_source=area_source,
            area_name=(payload.area_name or "").strip()[:80] or area_default_name,
            target_group_id=payload.target_group_id,
            open_to_additions=payload.open_to_additions,
            starts_at=payload.starts_at,
            house_funded_by=user.id if payload.house_funded else None,
        )
    except sponsorships_service.AmountLimitError as e:
        raise HTTPException(400, str(e)) from e
    except ValueError as e:
        raise HTTPException(404, str(e)) from e
    except (RuntimeError, stripe.StripeError) as e:
        raise HTTPException(400, str(e)) from e
    return {"url": url}


class TopUpRequest(BaseModel):
    amount_cents: int
    message: str | None = None
    success_url: str
    cancel_url: str
    house_funded: bool = False


@router.post("/{sponsorship_id}/top-up", dependencies=[Depends(limit_money)])
async def top_up_sponsorship(
    sponsorship_id: UUID,
    payload: TopUpRequest,
    user: CurrentUser = Depends(require_user),
    db: AsyncSession = Depends(get_db),
):
    """Add money onto a funded site or area whose sponsor left it open to additions."""
    if payload.house_funded and not await has_admin_role(db, user.id, "payments_admin"):
        raise HTTPException(403, "Only a payments admin can fund from the Frontline balance.")
    try:
        url = await sponsorships_service.create_topup_checkout_session(
            db,
            parent_id=sponsorship_id,
            user_id=user.id,
            amount_cents=payload.amount_cents,
            message=(payload.message or "").strip()[:280] or None,
            success_url=payload.success_url,
            cancel_url=payload.cancel_url,
            house_funded_by=user.id if payload.house_funded else None,
        )
    except ValueError as e:
        raise HTTPException(400, str(e)) from e
    except (RuntimeError, stripe.StripeError) as e:
        raise HTTPException(400, str(e)) from e
    return {"url": url}


@router.get("")
async def list_sponsorships(
    status: str | None = None,
    user: CurrentUser = Depends(require_payments_admin),
    db: AsyncSession = Depends(get_db),
):
    return {"sponsorships": await sponsorships_service.list_sponsorships(db, status)}


@router.get("/mine")
async def my_sponsorships(user: CurrentUser = Depends(require_user), db: AsyncSession = Depends(get_db)):
    return {"sponsorships": await sponsorships_service.list_my_sponsorships(db, user.id)}


@router.post("/{sponsorship_id}/release", dependencies=[Depends(limit_money)])
async def release_sponsorship(
    sponsorship_id: UUID,
    user: CurrentUser = Depends(require_payments_admin),
    db: AsyncSession = Depends(get_db),
):
    ok = await sponsorships_service.release_sponsorship(db, sponsorship_id, user.id)
    if not ok:
        raise HTTPException(404, "Sponsorship not found or not in 'funded' status.")
    return {"released": True}


class CancelRequest(BaseModel):
    reason: str | None = Field(default=None, max_length=500)


@router.get("/{sponsorship_id}/cancel-preview")
async def cancel_preview(
    sponsorship_id: UUID,
    user: CurrentUser = Depends(require_user),
    db: AsyncSession = Depends(get_db),
):
    """What removing this sponsorship would refund, to whom, and anything blocking it."""
    try:
        return await sponsorship_cancel.cancel_preview(
            db, sponsorship_id, user.id, await has_admin_role(db, user.id, "payments_admin")
        )
    except sponsorship_cancel.CancelError as e:
        raise HTTPException(e.status_code, e.detail) from e


@router.post("/{sponsorship_id}/cancel", dependencies=[Depends(limit_money)])
async def cancel_sponsorship(
    sponsorship_id: UUID,
    payload: CancelRequest,
    user: CurrentUser = Depends(require_user),
    db: AsyncSession = Depends(get_db),
):
    """Sponsor or payments admin: remove it. Refunds what is left now, or once in-flight work ends."""
    try:
        return await sponsorship_cancel.cancel_sponsorship(
            db, sponsorship_id, user.id, await has_admin_role(db, user.id, "payments_admin"), payload.reason
        )
    except sponsorship_cancel.CancelError as e:
        raise HTTPException(e.status_code, e.detail) from e


@router.post("/{sponsorship_id}/refund-topup", dependencies=[Depends(limit_money)])
async def refund_topup(
    sponsorship_id: UUID,
    payload: CancelRequest,
    user: CurrentUser = Depends(require_payments_admin),
    db: AsyncSession = Depends(get_db),
):
    """Payments admin: refund one Add money top-up's share of what is left."""
    try:
        return await sponsorship_cancel.refund_topup(db, sponsorship_id, user.id, payload.reason)
    except sponsorship_cancel.CancelError as e:
        raise HTTPException(e.status_code, e.detail) from e


def _raise(e: sponsored_cleanups.SponsoredError):
    raise HTTPException(e.status_code, e.detail) from e


@router.get("/sites")
async def list_sites(
    user: CurrentUser | None = Depends(optional_user),
    db: AsyncSession = Depends(get_db),
):
    return {"sites": await sponsored_cleanups.list_sites(db, user.id if user else None)}


@router.get("/my-limits")
async def my_limits(
    user: CurrentUser = Depends(require_user),
    db: AsyncSession = Depends(get_db),
):
    return await sponsored_cleanups.daily_limit_status(db, user.id)


@router.get("/map")
async def map_features(
    user: CurrentUser | None = Depends(optional_user),
    db: AsyncSession = Depends(get_db),
):
    return await sponsored_cleanups.list_map_features(db, user.id if user else None)


@router.get("/fee")
async def service_fee(db: AsyncSession = Depends(get_db)):
    """Service fee percent added on top of a sponsorship, an Add money top-up or a pool contribution (same as Hire),
    plus the payment floors: min_cents for a place or group sponsorship, small_min_cents for a donation, top-up or
    pool contribution, and max_cents, the ceiling on any single payment. Public so the group page's Support card
    can check amounts before sign-in."""
    return {
        "fee_percent": await platform_fee_percent(db),
        "min_cents": await min_payment_cents(db),
        "small_min_cents": MIN_SMALL_PAYMENT_CENTS,
        "max_cents": await max_payment_cents(db),
    }


@router.get("/map-activity")
async def map_activity(
    west: float = Query(ge=-180, le=180),
    south: float = Query(ge=-90, le=90),
    east: float = Query(ge=-180, le=180),
    north: float = Query(ge=-90, le=90),
    db: AsyncSession = Depends(get_db),
):
    """Open trash reports, logged cleanups and recent or upcoming cleanup events inside a map viewport, for the
    activity layers on the Earn and Fund maps. Same point kinds as the business radius map, across every campaign."""
    box = {"w": west, "s": south, "e": east, "n": north}
    in_box = "ST_Intersects(location::geometry, ST_MakeEnvelope(:w, :s, :e, :n, 4326))"
    reports = await db.execute(
        text(f"""
            SELECT id, ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng, reported_at AS at
            FROM problem_reports
            WHERE location IS NOT NULL AND status IN ('open', 'verified') AND {in_box}
            ORDER BY reported_at DESC NULLS LAST
            LIMIT 1000
        """),
        box,
    )
    cleanups = await db.execute(
        text(f"""
            SELECT id, ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng, submitted_at AS at,
                   cleanup_event_id IS NOT NULL AS at_event
            FROM contributions
            WHERE location IS NOT NULL AND review_status IS DISTINCT FROM 'flagged' AND {in_box}
            ORDER BY submitted_at DESC NULLS LAST
            LIMIT 1500
        """),
        box,
    )
    events = await db.execute(
        text(f"""
            SELECT id, ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng, scheduled_start AS at,
                   title, COALESCE(scheduled_end, scheduled_start) < NOW() AS ended
            FROM cleanups
            WHERE location IS NOT NULL AND status != 'cancelled'
              AND COALESCE(scheduled_end, scheduled_start, created_at) >= NOW() - INTERVAL '30 days'
              AND {in_box}
            ORDER BY scheduled_start NULLS LAST
            LIMIT 300
        """),
        box,
    )

    def at(r):
        return r.at.isoformat() if r.at else None

    return {
        "trash_reports": [{"id": str(r.id), "lat": r.lat, "lng": r.lng, "at": at(r)} for r in reports],
        "cleanups": [
            {"id": str(r.id), "lat": r.lat, "lng": r.lng, "at": at(r), "at_event": r.at_event} for r in cleanups
        ],
        "events": [
            {"id": str(r.id), "lat": r.lat, "lng": r.lng, "at": at(r), "title": r.title, "ended": bool(r.ended)}
            for r in events
        ],
    }


@router.get("/group-areas")
async def list_group_areas(
    group_id: UUID | None = None,
    lat: float | None = None,
    lng: float | None = None,
    user: CurrentUser | None = Depends(optional_user),
    db: AsyncSession = Depends(get_db),
):
    return {"areas": await sponsored_cleanups.list_group_areas(db, group_id, lat, lng, user.id if user else None)}


class SiteClaimRequest(BaseModel):
    latitude: float | None = None  # not needed to claim, only for photos
    longitude: float | None = None
    timezone: str | None = None  # IANA name from the browser, used to find the person's local midnight


class SitePhotoRequest(SiteClaimRequest):
    photo_url: str
    bags: int | None = None
    # "My location is wrong, continue anyway": the claim is flagged for admin review.
    override: bool = False
    reason: str | None = Field(default=None, max_length=300)
    # After photo only.
    bags_ack: bool = False
    track_override: bool = False
    track_reason: str | None = Field(default=None, max_length=300)


@router.post("/{sponsorship_id}/claim", dependencies=[Depends(limit_writes)])
async def claim_site(
    sponsorship_id: UUID,
    payload: SiteClaimRequest,
    user: CurrentUser = Depends(require_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        return await sponsored_cleanups.claim_site(
            db, sponsorship_id, user.id, payload.latitude, payload.longitude, payload.timezone
        )
    except sponsored_cleanups.SponsoredError as e:
        _raise(e)


@router.post("/{sponsorship_id}/claim/before-photo", dependencies=[Depends(limit_writes)])
async def site_before_photo(
    sponsorship_id: UUID,
    payload: SitePhotoRequest,
    user: CurrentUser = Depends(require_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        return await sponsored_cleanups.submit_before_photo(
            db, sponsorship_id, user.id, payload.photo_url, payload.latitude, payload.longitude,
            payload.override, payload.reason,
        )
    except sponsored_cleanups.SponsoredError as e:
        _raise(e)


@router.get("/{sponsorship_id}/claim/result")
async def site_claim_result(
    sponsorship_id: UUID,
    user: CurrentUser = Depends(require_user),
    db: AsyncSession = Depends(get_db),
):
    return {"result": await sponsored_cleanups.claim_result(db, sponsorship_id, user.id)}


@router.get("/claims/mine")
async def my_claims(user: CurrentUser = Depends(require_user), db: AsyncSession = Depends(get_db)):
    return await sponsored_cleanups.list_my_claims(db, user.id)


@router.get("/claims/history")
async def my_claim_history(user: CurrentUser = Depends(require_user), db: AsyncSession = Depends(get_db)):
    return {"claims": await sponsored_cleanups.list_my_claim_history(db, user.id)}


class MorePhotoRequest(BaseModel):
    kind: Literal["before", "after"]
    photo_url: str = Field(min_length=5, max_length=1000)
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    # Same "my location is wrong" choice the main photo made, so extra photos do not fail the location check.
    override: bool = False


@router.post("/{sponsorship_id}/claim/photos", dependencies=[Depends(limit_writes)])
async def site_more_photo(
    sponsorship_id: UUID,
    payload: MorePhotoRequest,
    user: CurrentUser = Depends(require_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        return await sponsored_cleanups.add_more_photo(
            db, sponsorship_id, user.id, payload.kind, payload.photo_url, payload.latitude, payload.longitude,
            payload.override,
        )
    except sponsored_cleanups.SponsoredError as e:
        _raise(e)


class TrackPointIn(BaseModel):
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    accuracy: float | None = None
    recorded_at: datetime


class TrackIn(BaseModel):
    points: list[TrackPointIn] = Field(min_length=1, max_length=200)


@router.post("/{sponsorship_id}/claim/track", dependencies=[Depends(limit_writes)])
async def site_claim_track(
    sponsorship_id: UUID,
    payload: TrackIn,
    user: CurrentUser = Depends(require_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        return await sponsored_cleanups.add_claim_track_points(
            db, sponsorship_id, user.id, [p.model_dump() for p in payload.points]
        )
    except sponsored_cleanups.SponsoredError as e:
        _raise(e)


@router.get("/claims/{claim_id}/track")
async def site_claim_route(
    claim_id: UUID,
    user: CurrentUser = Depends(require_payments_admin),
    db: AsyncSession = Depends(get_db),
):
    return await sponsored_cleanups.get_claim_track(db, claim_id)


@router.delete("/{sponsorship_id}/claim/photos/{photo_id}", dependencies=[Depends(limit_writes)])
async def site_delete_photo(
    sponsorship_id: UUID,
    photo_id: UUID,
    user: CurrentUser = Depends(require_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        return await sponsored_cleanups.delete_claim_photo(db, sponsorship_id, user.id, photo_id)
    except sponsored_cleanups.SponsoredError as e:
        _raise(e)


@router.post("/{sponsorship_id}/claim/after-photo", dependencies=[Depends(limit_writes)])
async def site_after_photo(
    sponsorship_id: UUID,
    payload: SitePhotoRequest,
    user: CurrentUser = Depends(require_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        return await sponsored_cleanups.submit_after_photo(
            db, sponsorship_id, user.id, payload.photo_url, payload.latitude, payload.longitude, payload.bags,
            payload.override, payload.reason, payload.bags_ack, payload.track_override, payload.track_reason,
        )
    except sponsored_cleanups.SponsoredError as e:
        _raise(e)


@router.post("/{sponsorship_id}/claim/extend", dependencies=[Depends(limit_writes)])
async def site_extend(
    sponsorship_id: UUID,
    user: CurrentUser = Depends(require_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        return await sponsored_cleanups.extend_claim(db, sponsorship_id, user.id)
    except sponsored_cleanups.SponsoredError as e:
        _raise(e)


@router.post("/{sponsorship_id}/claim/release", dependencies=[Depends(limit_writes)])
async def site_release(
    sponsorship_id: UUID,
    user: CurrentUser = Depends(require_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        return await sponsored_cleanups.release_claim(db, sponsorship_id, user.id)
    except sponsored_cleanups.SponsoredError as e:
        _raise(e)


@router.get("/allocations")
async def list_allocations(
    status: str | None = None,
    user: CurrentUser = Depends(require_payments_admin),
    db: AsyncSession = Depends(get_db),
):
    return {"allocations": await sponsored_cleanups.list_allocations(db, status)}


class ReviewAllocationRequest(BaseModel):
    approve: bool
    reject_reason: str | None = None


@router.post("/allocations/{allocation_id}/review", dependencies=[Depends(limit_money)])
async def review_allocation(
    allocation_id: UUID,
    payload: ReviewAllocationRequest,
    user: CurrentUser = Depends(require_payments_admin),
    db: AsyncSession = Depends(get_db),
):
    try:
        return await sponsored_cleanups.review_allocation(
            db, allocation_id, user.id, payload.approve, payload.reject_reason
        )
    except sponsored_cleanups.SponsoredError as e:
        _raise(e)


@router.post("/allocations/{allocation_id}/paid-out", dependencies=[Depends(limit_money)])
async def mark_paid_out(
    allocation_id: UUID,
    user: CurrentUser = Depends(require_payments_admin),
    db: AsyncSession = Depends(get_db),
):
    try:
        return await sponsored_cleanups.mark_paid_out(db, allocation_id, user.id)
    except sponsored_cleanups.SponsoredError as e:
        _raise(e)


@router.post("/allocations/{allocation_id}/pay", dependencies=[Depends(limit_money)])
async def pay_allocation(
    allocation_id: UUID,
    user: CurrentUser = Depends(require_payments_admin),
    db: AsyncSession = Depends(get_db),
):
    """Retry the Stripe transfer for an approved allocation (e.g. after the recipient finishes setup)."""
    return await earn_payouts.pay_allocation(db, allocation_id)


@router.get("/payouts/status")
async def payout_status(user: CurrentUser = Depends(require_user), db: AsyncSession = Depends(get_db)):
    try:
        return await connect.refresh_payout_status(db, user.id)
    except connect.ConnectError as e:
        raise HTTPException(e.status, str(e))


class PayoutOnboard(BaseModel):
    from_app: bool = False


@router.post("/payouts/onboard", dependencies=[Depends(limit_money)])
async def payout_onboard(
    body: PayoutOnboard | None = None, user: CurrentUser = Depends(require_user), db: AsyncSession = Depends(get_db)
):
    try:
        return await connect.create_payout_onboarding_link(db, user.id, user.email, "/earn", bool(body and body.from_app))
    except connect.ConnectError as e:
        raise HTTPException(e.status, str(e))
    except stripe.StripeError:
        raise HTTPException(502, "Could not open payout setup right now. Try again in a moment.")


@router.post("/payouts/dashboard", dependencies=[Depends(limit_money)])
async def payout_dashboard(user: CurrentUser = Depends(require_user), db: AsyncSession = Depends(get_db)):
    try:
        return await connect.create_dashboard_link(db, user.id)
    except connect.ConnectError as e:
        raise HTTPException(e.status, str(e))


# ---------------------------------------------------------------------------
# Group payout accounts: any admin of the group sets up where the group's money goes.
# ---------------------------------------------------------------------------


async def _group_admin(group_id: UUID, user: CurrentUser, db: AsyncSession) -> None:
    from app.services.event_permissions import is_group_admin

    if not await is_group_admin(db, group_id, user.id):
        raise HTTPException(403, "Only a group admin can manage group payouts.")


@router.get("/groups/{group_id}/earning-limit")
async def group_earning_limit(group_id: UUID, user: CurrentUser = Depends(require_user), db: AsyncSession = Depends(get_db)):
    await _group_admin(group_id, user, db)
    return await earning_limits.group_weekly_status(db, group_id)


@router.get("/groups/{group_id}/earnings")
async def group_earnings(group_id: UUID, user: CurrentUser = Depends(require_user), db: AsyncSession = Depends(get_db)):
    await _group_admin(group_id, user, db)
    return await sponsored_cleanups.list_group_earnings(db, group_id)


@router.get("/groups/{group_id}/payouts/status")
async def group_payout_status(group_id: UUID, user: CurrentUser = Depends(require_user), db: AsyncSession = Depends(get_db)):
    await _group_admin(group_id, user, db)
    try:
        return await connect.refresh_group_status(db, group_id)
    except connect.ConnectError as e:
        raise HTTPException(e.status, str(e))


class GroupPayoutOnboard(BaseModel):
    return_path: str = "/groups"
    from_app: bool = False


@router.post("/groups/{group_id}/payouts/onboard", dependencies=[Depends(limit_money)])
async def group_payout_onboard(
    group_id: UUID,
    payload: GroupPayoutOnboard,
    user: CurrentUser = Depends(require_user),
    db: AsyncSession = Depends(get_db),
):
    await _group_admin(group_id, user, db)
    # Only same-site paths: this is where Stripe sends the admin back to.
    path = payload.return_path if payload.return_path.startswith("/") and not payload.return_path.startswith("//") else "/groups"
    try:
        return await connect.create_group_onboarding_link(db, group_id, user.id, user.email, path, payload.from_app)
    except connect.ConnectError as e:
        raise HTTPException(e.status, str(e))
    except stripe.StripeError:
        raise HTTPException(502, "Could not open payout setup right now. Try again in a moment.")


@router.post("/groups/{group_id}/payouts/dashboard", dependencies=[Depends(limit_money)])
async def group_payout_dashboard(group_id: UUID, user: CurrentUser = Depends(require_user), db: AsyncSession = Depends(get_db)):
    await _group_admin(group_id, user, db)
    try:
        return await connect.create_group_dashboard_link(db, group_id)
    except connect.ConnectError as e:
        raise HTTPException(e.status, str(e))
