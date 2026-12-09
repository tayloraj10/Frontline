"""Paid cleaner marketplace (dev-docs/paid-cleaner-marketplace-scoping-2026-10-22.md).

Two directions on one booking core: direct bookings to a listed cleaner, and open jobs on a
board where cleaners take jobs at the posted price. No money moves yet: hold_status, stripe_* columns and the
auto-release timestamp are tracked so Stripe Connect can be wired in later without a schema
change. Visibility (payments gate plus marketplace_enabled) is enforced by the Next.js proxy.

Job lifecycle:
  requested (direct) / open (board) -> accepted -> in_progress -> completed
    -> confirmed (customer) or released (auto, after release_after) ; or disputed / cancelled
    / declined / expired.
"""

import logging
from datetime import datetime, timedelta, timezone
from typing import Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.services import connect
from app.services.admin_roles import can_see_house_tag, has_admin_role
from app.services import marketplace_chat_filter as chat_filter
from app.services import marketplace_payments as mp
from app.services import stripe_mode
from app.services.game_settings import max_payment_cents, max_payment_message, min_payment_cents, retake_wait_hours, size_limits

logger = logging.getLogger(__name__)

MAX_LISTING_PHOTOS = 4
CATEGORY_COLS = (
    "key, label, short_label, icon, description, rule_note, sort_order, active, "
    "bags_required, after_photo_required, requires_permission, hazard_risk, color, badge"
)


async def list_categories(db: AsyncSession, include_inactive: bool = False) -> list[dict]:
    """Job categories in display order. Editable from admin Settings."""
    rows = (
        await db.execute(
            text(
                f"SELECT {CATEGORY_COLS} FROM job_categories "
                + ("" if include_inactive else "WHERE active ")
                + "ORDER BY sort_order, label"
            )
        )
    ).mappings().all()
    return [dict(r) for r in rows]


async def get_category(db: AsyncSession, key: str) -> dict | None:
    row = (
        await db.execute(text(f"SELECT {CATEGORY_COLS} FROM job_categories WHERE key = :k"), {"k": key})
    ).mappings().first()
    return dict(row) if row else None


_CAT_FIELDS = {
    "label": str, "short_label": str, "icon": str, "description": str, "rule_note": str, "sort_order": int,
    "active": bool, "bags_required": bool, "after_photo_required": bool, "requires_permission": bool, "hazard_risk": bool, "color": str, "badge": str,
}


async def save_category(db: AsyncSession, key: str, data: dict, *, create: bool) -> dict:
    import re

    if create and not re.fullmatch(r"[a-z][a-z0-9_]{1,39}", key or ""):
        raise MarketplaceError("Key must be lowercase letters, numbers and underscores, 2 to 40 characters.")
    clean = {k: _CAT_FIELDS[k](v) for k, v in data.items() if k in _CAT_FIELDS and v is not None}
    for k in ("label", "short_label"):
        if k in clean:
            clean[k] = clean[k].strip()[:60]
            if not clean[k]:
                raise MarketplaceError("Label cannot be empty.")
    for k in ("icon", "color", "badge", "description", "rule_note"):
        if k in clean:
            clean[k] = clean[k].strip()[: (30 if k in ("icon", "color", "badge") else 400)]
    exists = await get_category(db, key)
    if create:
        if exists:
            raise MarketplaceError("A category with that key already exists.", 409)
        if "label" not in clean:
            raise MarketplaceError("Label is required.")
        clean.setdefault("short_label", clean["label"][:20])
        cols = ", ".join(["key", *clean])
        vals = ", ".join([":key", *[f":{c}" for c in clean]])
        await db.execute(text(f"INSERT INTO job_categories ({cols}) VALUES ({vals})"), {"key": key, **clean})
    else:
        if not exists:
            raise MarketplaceError("Category not found.", 404)
        if clean:
            sets = ", ".join(f"{c} = :{c}" for c in clean)
            await db.execute(text(f"UPDATE job_categories SET {sets}, updated_at = now() WHERE key = :key"), {"key": key, **clean})
    await db.commit()
    return await get_category(db, key)  # type: ignore[return-value]


async def delete_category(db: AsyncSession, key: str) -> None:
    """Hard delete only when nothing uses the category. Otherwise it must be turned off, so old jobs keep their type."""
    used = (
        await db.execute(
            text(
                "SELECT (SELECT count(*) FROM marketplace_jobs WHERE job_type = :k) "
                "+ (SELECT count(*) FROM cleaner_profiles WHERE :k = ANY(services))"
            ),
            {"k": key},
        )
    ).scalar_one()
    if used:
        raise MarketplaceError("Jobs or cleaner profiles use this category. Turn it off instead of deleting it.", 409)
    res = await db.execute(text("DELETE FROM job_categories WHERE key = :k"), {"k": key})
    if not res.rowcount:
        raise MarketplaceError("Category not found.", 404)
    await db.commit()
JobStatus = Literal[
    "requested", "open", "accepted", "in_progress", "completed",
    "confirmed", "released", "declined", "cancelled", "expired", "disputed", "refunded",
]


class MarketplaceError(Exception):
    """Raised for rule violations; the route maps status to an HTTP code."""

    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.message = message
        self.status = status




async def _setting(db: AsyncSession, key: str, default: float) -> float:
    row = (await db.execute(text("SELECT value FROM game_settings WHERE key = :k"), {"k": key})).first()
    return float(row[0]) if row else default


async def pricing(db: AsyncSession) -> dict:
    """Fee percent and minimum price, shown to hirers before they post."""
    return {
        "fee_percent": await _setting(db, "marketplace_platform_fee_percent", 5.5),
        "min_price_cents": await min_payment_cents(db),
        "max_price_cents": await max_payment_cents(db),
    }


# ---------------------------------------------------------------- agreements


async def current_agreement(db: AsyncSession, kind: str) -> dict:
    row = (
        await db.execute(
            text("SELECT id, kind, version, title, body FROM marketplace_agreements WHERE kind = :k AND is_current"),
            {"k": kind},
        )
    ).mappings().first()
    if not row:
        raise MarketplaceError("No current agreement is published.", 404)
    return dict(row)


async def agreement_for(db: AsyncSession, user_id: UUID, kind: str) -> dict:
    """The current agreement, with `updated` set when this person signed an older version of it."""
    agreement = await current_agreement(db, kind)
    older = (
        await db.execute(
            text(
                """SELECT 1 FROM marketplace_agreement_acceptances a
                   JOIN marketplace_agreements g ON g.id = a.agreement_id
                   WHERE a.user_id = :u AND g.kind = :k AND NOT g.is_current"""
            ),
            {"u": user_id, "k": kind},
        )
    ).first()
    return {**agreement, "updated": older is not None}


async def has_accepted_current(db: AsyncSession, user_id: UUID, kind: str) -> bool:
    row = (
        await db.execute(
            text(
                """SELECT 1 FROM marketplace_agreement_acceptances a
                   JOIN marketplace_agreements g ON g.id = a.agreement_id
                   WHERE a.user_id = :u AND g.kind = :k AND g.is_current"""
            ),
            {"u": user_id, "k": kind},
        )
    ).first()
    return row is not None


async def accept_agreement(
    db: AsyncSession, user_id: UUID, kind: str, legal_name: str, is_adult: bool, ip: str | None, app_version: str | None
) -> dict:
    legal_name = legal_name.strip()
    if len(legal_name) < 3 or " " not in legal_name:
        raise MarketplaceError("Type your full legal name to accept.")
    if kind == "cleaner" and not is_adult:
        raise MarketplaceError("You must confirm you are at least 18 to become a cleaner.")
    if kind == "beta" and not is_adult:
        raise MarketplaceError("You must confirm you are at least 18 to join the payments beta.")
    if kind == "customer" and not is_adult:
        raise MarketplaceError("You must confirm you are at least 18 to post a job.")
    agreement = await current_agreement(db, kind)
    await db.execute(
        text(
            """INSERT INTO marketplace_agreement_acceptances
                 (user_id, agreement_id, legal_name, is_adult, ip_address, app_version)
               VALUES (:u, :a, :n, :adult, :ip, :v)
               ON CONFLICT (user_id, agreement_id) DO NOTHING"""
        ),
        {"u": user_id, "a": agreement["id"], "n": legal_name, "adult": is_adult, "ip": ip, "v": app_version},
    )
    await db.commit()
    return {"kind": kind, "version": agreement["version"], "accepted": True}


# ------------------------------------------------------------ cleaner profile


async def my_status(db: AsyncSession, user_id: UUID) -> dict:
    profile = (
        await db.execute(text("SELECT * FROM cleaner_profiles WHERE user_id = :u"), {"u": user_id})
    ).mappings().first()
    if profile:  # payout state comes from the person's shared Connect account (payout_accounts)
        profile = dict(profile)
        for column in ("stripe_connect_account_id", "payouts_enabled"):  # old per-cleaner copies, unused
            profile.pop(column, None)
            profile.pop(f"{column}_live", None)
        profile["stripe_connect_account_id"], profile["payouts_enabled"] = await connect.account_for(db, user_id)
    limit = int(await _setting(db, "marketplace_strike_limit", 3))
    days = int(await _setting(db, "marketplace_strike_window_days", 90))
    rows = (
        await db.execute(
            text(
                """SELECT s.kind, s.created_at, s.created_at + make_interval(days => :d) AS expires_at, j.title AS job_title
                   FROM marketplace_strikes s LEFT JOIN marketplace_jobs j ON j.id = s.job_id
                   WHERE s.user_id = :u AND s.created_at > now() - make_interval(days => :d)
                   ORDER BY s.created_at DESC"""
            ),
            {"u": user_id, "d": days},
        )
    ).mappings().all()
    avatar = (await db.execute(text("SELECT avatar_url FROM profiles WHERE id = :u"), {"u": user_id})).scalar_one_or_none()
    return {
        "cleaner_profile": _plain(profile) if profile else None,
        "avatar_url": avatar,
        "strikes": {"limit": limit, "window_days": days, "items": [_plain(r) for r in rows]},
        "cleaner_agreement_accepted": await has_accepted_current(db, user_id, "cleaner"),
        "customer_terms_accepted": await has_accepted_current(db, user_id, "customer"),
        "job_types": [c["key"] for c in await list_categories(db)],
        "categories": await list_categories(db),
        "payouts_required": connect.is_configured(),
    }


async def upsert_cleaner_profile(
    db: AsyncSession,
    user_id: UUID,
    *,
    headline: str,
    bio: str,
    services: list[str],
    rate_type: str,
    rate_cents: int | None,
    service_radius_km: int,
    latitude: float | None,
    longitude: float | None,
    area_label: str | None,
    languages: list[str] | None = None,
    years_experience: int | None = None,
    equipment: list[str] | None = None,
    availability: str | None = None,
    preferred_sizes: list[str] | None = None,
) -> dict:
    valid = {c["key"] for c in await list_categories(db)}
    bad = [s for s in services if s not in valid]
    if bad:
        raise MarketplaceError(f"Unsupported service types: {', '.join(bad)}.")
    if not await has_accepted_current(db, user_id, "cleaner"):
        raise MarketplaceError("Accept the cleaner agreement before creating a listing.", 403)
    avatar = (await db.execute(text("SELECT avatar_url FROM profiles WHERE id = :u"), {"u": user_id})).scalar_one_or_none()
    if not avatar:
        raise MarketplaceError("Add a clear profile photo of yourself to create your cleaner profile.")
    sizes = list(dict.fromkeys(preferred_sizes or []))
    if any(z not in ("small", "medium", "large") for z in sizes):
        raise MarketplaceError("Pick valid preferred job sizes.")
    clean = lambda xs: [x.strip()[:40] for x in (xs or []) if x and x.strip()][:12]  # noqa: E731
    await db.execute(
        text(
            """INSERT INTO cleaner_profiles
                 (user_id, headline, bio, services, rate_type, rate_cents, service_radius_km, home_location, area_label, status,
                  languages, years_experience, equipment, availability, preferred_sizes)
               VALUES (:u, :h, :b, :s, :rt, :rc, :rad,
                       CASE WHEN CAST(:lat AS float8) IS NULL THEN NULL
                            ELSE ST_SetSRID(ST_MakePoint(CAST(:lng AS float8), CAST(:lat AS float8)), 4326)::geography END,
                       :al, 'active', :lang, :yrs, :eq, :av, :ps)
               ON CONFLICT (user_id) DO UPDATE SET
                 headline = EXCLUDED.headline, bio = EXCLUDED.bio, services = EXCLUDED.services,
                 rate_type = EXCLUDED.rate_type, rate_cents = EXCLUDED.rate_cents,
                 service_radius_km = EXCLUDED.service_radius_km, home_location = EXCLUDED.home_location,
                 area_label = EXCLUDED.area_label, languages = EXCLUDED.languages,
                 years_experience = EXCLUDED.years_experience, equipment = EXCLUDED.equipment,
                 availability = EXCLUDED.availability, preferred_sizes = EXCLUDED.preferred_sizes"""
        ),
        {
            "u": user_id, "h": headline.strip(), "b": bio.strip(), "s": services, "rt": rate_type,
            "rc": rate_cents, "rad": service_radius_km, "lat": latitude, "lng": longitude, "al": area_label,
            "lang": clean(languages), "yrs": years_experience, "eq": clean(equipment),
            "av": (availability or "").strip()[:200] or None, "ps": sizes,
        },
    )
    await db.commit()
    return (await my_status(db, user_id))["cleaner_profile"]


async def set_cleaner_status(db: AsyncSession, user_id: UUID, status: str) -> None:
    """Admin approval: pending_review -> active, or suspend/pause."""
    if status not in ("active", "paused", "suspended", "pending_review"):
        raise MarketplaceError("Invalid status.")
    before = (
        await db.execute(text("SELECT status FROM cleaner_profiles WHERE user_id = :u FOR UPDATE"), {"u": user_id})
    ).scalar_one_or_none()
    if before is None:
        raise MarketplaceError("Cleaner profile not found.", 404)
    await db.execute(text("UPDATE cleaner_profiles SET status = :s WHERE user_id = :u"), {"s": status, "u": user_id})
    await db.commit()
    # Tell the cleaner when an admin suspends or reinstates them, so it is never a silent change.
    if status != before and status == "suspended":
        await _notify_safe(
            db, user_id, "marketplace_strike", "Your cleaner profile was suspended",
            "You cannot take jobs while it is suspended. Contact support to appeal.",
            "/earn/profile", "View",
        )
    elif status != before and status == "active" and before == "suspended":
        await _notify_safe(
            db, user_id, "marketplace_strike", "Your cleaner profile is active again",
            "You can take jobs again. Your strikes still count until they drop off.",
            "/earn/profile", "View",
        )


async def list_cleaners(
    db: AsyncSession, *, service: str | None, latitude: float | None, longitude: float | None, limit: int = 50
) -> list[dict]:
    rows = (
        await db.execute(
            text(
                """SELECT c.user_id, p.username, p.avatar_url, c.headline, c.services, c.rate_type, c.rate_cents,
                          c.service_radius_km, c.area_label, c.rating_avg, c.rating_count, c.jobs_completed,
                          CASE WHEN CAST(:lat AS float8) IS NOT NULL AND c.home_location IS NOT NULL
                               THEN ST_Distance(c.home_location,
                                    ST_SetSRID(ST_MakePoint(CAST(:lng AS float8), CAST(:lat AS float8)), 4326)::geography) / 1000.0
                          END AS distance_km
                   FROM cleaner_profiles c JOIN profiles p ON p.id = c.user_id
                   WHERE c.status = 'active'
                     AND (CAST(:svc AS text) IS NULL OR CAST(:svc AS text) = ANY(c.services) OR cardinality(c.services) = 0)
                   ORDER BY distance_km NULLS LAST, c.rating_avg DESC NULLS LAST
                   LIMIT :lim"""
            ),
            {"svc": service, "lat": latitude, "lng": longitude, "lim": limit},
        )
    ).mappings().all()
    return [_plain(r) for r in rows]


async def get_cleaner(db: AsyncSession, cleaner_id: UUID) -> dict:
    row = (
        await db.execute(
            text(
                """SELECT c.user_id, p.username, p.avatar_url, c.headline, c.bio, c.services, c.rate_type,
                          c.rate_cents, c.service_radius_km, c.area_label, c.rating_avg, c.rating_count, c.jobs_completed,
                          c.languages, c.years_experience, c.equipment, c.availability, c.preferred_sizes
                   FROM cleaner_profiles c JOIN profiles p ON p.id = c.user_id
                   WHERE c.user_id = :u AND c.status = 'active'"""
            ),
            {"u": cleaner_id},
        )
    ).mappings().first()
    if not row:
        raise MarketplaceError("Cleaner not found.", 404)
    reviews = (
        await db.execute(
            text(
                """SELECT r.rating, r.comment, r.created_at, p.username
                   FROM marketplace_reviews r JOIN profiles p ON p.id = r.reviewer_id
                   WHERE r.reviewee_id = :u AND NOT r.removed ORDER BY r.created_at DESC LIMIT 20"""
            ),
            {"u": cleaner_id},
        )
    ).mappings().all()
    out = _plain(row)
    out["reviews"] = [_plain(r) for r in reviews]
    return out


# ----------------------------------------------------------------------- jobs


async def create_job(
    db: AsyncSession,
    customer_id: UUID,
    *,
    cleaner_id: UUID | None,
    title: str,
    description: str,
    job_type: str,
    size: str | None,
    hazards_ack: bool,
    address_label: str | None,
    latitude: float | None,
    longitude: float | None,
    time_mode: str,
    starts_at: datetime | None,
    window_start: datetime | None,
    window_end: datetime | None,
    flexible_days: int | None,
    price_type: str,
    price_cents: int,
    radius_m: int | None = None,
    polygon: list[list[float]] | None = None,
    photos: list[str] | None = None,
    bag_dropoff_ok: bool = False,
    bag_dropoff_address: str | None = None,
    bag_dropoff_note: str | None = None,
    pool_id: UUID | None = None,
    house_funded: bool = False,
) -> dict:
    cat = await get_category(db, job_type)
    if not cat or not cat["active"]:
        raise MarketplaceError("That job type is not available yet.")
    bag_dropoff_address = (bag_dropoff_address or "").strip() or None
    bag_dropoff_note = (bag_dropoff_note or "").strip() or None
    if not cat["bags_required"]:
        bag_dropoff_ok, bag_dropoff_address, bag_dropoff_note = False, None, None
    elif bag_dropoff_ok and not bag_dropoff_address:
        raise MarketplaceError("Add where the cleaner can leave the bags, or turn off the bag drop-off option.")
    elif not bag_dropoff_ok:
        bag_dropoff_address = bag_dropoff_note = None
    if not hazards_ack:
        raise MarketplaceError("Confirm there are no hazardous materials or unsafe conditions at the site.")
    if not await has_accepted_current(db, customer_id, "customer"):
        raise MarketplaceError("Accept the customer terms before posting a job.", 403)
    if house_funded:
        if pool_id is not None:
            raise MarketplaceError("A pool job is already paid from the pool.")
        if not await has_admin_role(db, customer_id, "payments_admin"):
            raise MarketplaceError("Only a payments admin can fund a job from the Frontline balance.", 403)
    if pool_id is None and not house_funded and not (await mp.card_status(db, customer_id))["has_card"]:
        raise MarketplaceError("Add a card or bank account before posting a job. You are only charged when a cleaner takes it.", 402)
    if pool_id is not None:
        cleaner_id = None  # a pool job always goes on the board
    if cleaner_id is not None:
        if cleaner_id == customer_id:
            raise MarketplaceError("You cannot book yourself.")
        ok = (
            await db.execute(
                text("SELECT 1 FROM cleaner_profiles WHERE user_id = :u AND status = 'active'"), {"u": cleaner_id}
            )
        ).first()
        if not ok:
            raise MarketplaceError("That cleaner is not available.", 404)
        if await _blocked(db, customer_id, cleaner_id):
            raise MarketplaceError("That cleaner is not available.", 404)

    wkt: str | None = None
    if polygon:
        if len(polygon) < 3 or any(len(v) != 2 for v in polygon):
            raise MarketplaceError("Draw an area with at least 3 points.")
        ring = [*polygon, polygon[0]] if polygon[0] != polygon[-1] else polygon
        lim = await size_limits(db)
        if len(polygon) > lim["max_vertices"]:
            raise MarketplaceError(f"That area has too many points (limit {lim['max_vertices']}).")
        if any(not (-180 <= float(v[0]) <= 180 and -90 <= float(v[1]) <= 90) for v in polygon):
            raise MarketplaceError("That area has an invalid location.")
        wkt = "POLYGON((" + ",".join(f"{float(v[0])} {float(v[1])}" for v in ring) + "))"
        shape = (
            await db.execute(
                text(
                    "SELECT ST_IsValid(g) AS ok, ST_Area(g::geography) AS sqm "
                    "FROM (SELECT ST_SetSRID(ST_GeomFromText(:w), 4326) AS g) t"
                ),
                {"w": wkt},
            )
        ).first()
        if not shape or not shape.ok:
            raise MarketplaceError("The drawn area crosses over itself. Redraw it without crossing lines.")
        max_sqm = lim["job_max_area_sqm"]
        if shape.sqm < lim["job_min_area_sqm"] - 1:
            raise MarketplaceError("That area is very small. For a yard, a house or one spot, use a pin and describe the job instead.")
        if shape.sqm > max_sqm + 1:
            raise MarketplaceError(f"That area is too large (limit {max_sqm / 2_589_988.11:.2f} sq mi). Draw a smaller area.")
        latitude = longitude = None  # the centroid is computed in SQL below
    elif latitude is None or longitude is None:
        raise MarketplaceError("Pick where the job is: search an address, drop a pin, or draw the area.")

    if radius_m is not None:
        pin = await size_limits(db)
        if not pin["pin_radius_min_m"] <= radius_m <= pin["pin_radius_max_m"]:
            raise MarketplaceError(
                f"Pin radius must be between {pin['pin_radius_min_ft']} and {pin['pin_radius_max_ft']} feet."
            )

    now = datetime.now(timezone.utc)
    expires_at: datetime | None = None
    if time_mode == "specific":
        if not starts_at or starts_at <= now:
            raise MarketplaceError("Pick a start time in the future.")
        expires_at = starts_at
    elif time_mode == "window":
        if not window_start or not window_end or window_end < window_start or window_end <= now:
            raise MarketplaceError("Pick a valid window in the future.")
        expires_at = window_end
    elif time_mode == "flexible":
        cap = int(await _setting(db, "marketplace_flexible_max_days", 14))
        if not flexible_days or flexible_days < 1:
            raise MarketplaceError("Pick how many days the job can wait.")
        flexible_days = min(flexible_days, cap)
        expires_at = now + timedelta(days=flexible_days)
    else:
        raise MarketplaceError("Invalid time option.")

    min_cents = await min_payment_cents(db)
    if price_cents < min_cents:
        raise MarketplaceError(f"The minimum job price is ${min_cents / 100:,.0f}.")
    max_cents = await max_payment_cents(db)
    if price_cents > max_cents:
        raise MarketplaceError(max_payment_message(max_cents, "job price"))
    price_type = "fixed"  # hourly is switched off for launch; the column and enum stay for later
    fee_pct = await _setting(db, "marketplace_platform_fee_percent", 5.5)
    # a pool or the Frontline balance pays the cleaner the full price
    fee_cents = 0 if (pool_id or house_funded) else int(round(price_cents * fee_pct / 100))
    if house_funded and mp.is_configured():
        from app.services.sponsorships import assert_house_balance

        try:
            await assert_house_balance(db, price_cents)
        except ValueError as e:
            raise MarketplaceError(str(e), 402)
    origin = "direct" if cleaner_id else "board"
    status = "requested" if cleaner_id else "open"

    row = (
        await db.execute(
            text(
                """INSERT INTO marketplace_jobs
                     (customer_id, cleaner_id, origin, title, description, job_type, size, hazards_ack, address_label,
                      location, radius_m, area, time_mode, starts_at, window_start, window_end, flexible_days, expires_at,
                      price_type, price_cents, platform_fee_cents, fee_on_top, status,
                      bag_dropoff_ok, bag_dropoff_address, bag_dropoff_note, pool_id, livemode,
                      house_funded, house_funded_by)
                   VALUES (:cu, :cl, :o, :t, :d, :jt, :sz, true, :al,
                           CASE WHEN CAST(:wkt AS text) IS NOT NULL
                                  THEN ST_Centroid(ST_GeogFromText('SRID=4326;' || CAST(:wkt AS text))::geometry)::geography
                                WHEN CAST(:lat AS float8) IS NULL THEN NULL
                                ELSE ST_SetSRID(ST_MakePoint(CAST(:lng AS float8), CAST(:lat AS float8)), 4326)::geography END,
                           :rm, CASE WHEN CAST(:wkt AS text) IS NULL THEN NULL
                                     ELSE ST_GeogFromText('SRID=4326;' || CAST(:wkt AS text)) END,
                           :tm, :ss, :ws, :we, :fd, :ex, :pt, :pc, :fee, :fot, :st,
                           :bdo, :bda, :bdn, :pool, :live, :hf, :hfb)
                   RETURNING id"""
            ),
            {
                "cu": customer_id, "cl": cleaner_id, "o": origin, "t": title.strip(), "d": description.strip(),
                "jt": job_type, "sz": size, "al": address_label, "lat": latitude, "lng": longitude, "rm": radius_m, "wkt": wkt, "tm": time_mode,
                "ss": starts_at, "ws": window_start, "we": window_end, "fd": flexible_days, "ex": expires_at,
                "pt": price_type, "pc": price_cents, "fee": fee_cents, "st": status,
                "bdo": bag_dropoff_ok, "bda": bag_dropoff_address, "bdn": bag_dropoff_note,
                "fot": pool_id is None and not house_funded, "pool": pool_id, "live": stripe_mode.is_live(),
                "hf": house_funded, "hfb": customer_id if house_funded else None,
            },
        )
    ).first()
    for url in (photos or [])[:MAX_LISTING_PHOTOS]:
        await db.execute(
            text("INSERT INTO marketplace_job_photos (job_id, uploader_id, kind, url) VALUES (:j, :u, 'listing', :url)"),
            {"j": row[0], "u": customer_id, "url": url},
        )
    await db.commit()
    if origin == "board":
        try:
            await _notify_nearby_cleaners(db, row[0])
        except Exception:
            logger.exception("marketplace: nearby-cleaner notification failed for job %s", row[0])
    elif cleaner_id:
        await _notify_safe(
            db, cleaner_id, "marketplace_job_requested", "You got a booking request",
            f"Someone asked you to take \"{title.strip()}\". Accept or decline it before it expires.",
            f"/fund/jobs/{row[0]}", "View request",
        )
    return await get_job(db, row[0], customer_id)


_JOB_COLS = """j.id, j.customer_id, j.cleaner_id, j.origin, j.title, j.description, j.job_type, j.size,
  j.address_label, j.time_mode, j.starts_at, j.window_start, j.window_end, j.flexible_days, j.scheduled_at,
  j.expires_at, j.price_type, j.price_cents, j.platform_fee_cents, j.fee_on_top, j.status, j.hold_status, j.cancel_reason,
  j.accepted_at, j.arrive_by, j.started_at, j.completed_at, j.confirmed_at, j.release_after, j.created_at,
  cu.username AS customer_username, cl.username AS cleaner_username,
  j.radius_m, j.check_in_distance_m, j.finish_distance_m, j.location_flagged, j.track_flagged,
  j.bag_dropoff_ok, j.bag_dropoff_address, j.bag_dropoff_note, j.bags_ack_at, j.bags_count, j.pool_id,
  j.house_funded,
  CASE WHEN j.area IS NULL THEN NULL ELSE ST_AsGeoJSON(j.area::geometry)::json END AS area"""


async def _retake_at(db: AsyncSession, job_id: UUID, cleaner_id: UUID) -> datetime | None:
    """When this cleaner may take the job again after giving it up, or None if they are free to."""
    released = (
        await db.execute(
            text("SELECT created_at FROM marketplace_job_releases WHERE job_id = :j AND cleaner_id = :c"),
            {"j": job_id, "c": cleaner_id},
        )
    ).scalar_one_or_none()
    if not released:
        return None
    until = released + timedelta(hours=await retake_wait_hours(db))
    return until if until > datetime.now(timezone.utc) else None


def _remaining_label(until: datetime) -> str:
    minutes = max(1, int((until - datetime.now(timezone.utc)).total_seconds() // 60))
    hours, mins = divmod(minutes, 60)
    if hours and mins:
        return f"{hours} hr {mins} min"
    return f"{hours} hr" if hours else f"{mins} min"


async def get_job(db: AsyncSession, job_id: UUID, viewer_id: UUID, *, is_admin: bool = False) -> dict:
    row = (
        await db.execute(
            text(
                f"""SELECT {_JOB_COLS},
                           ST_Y(j.location::geometry) AS latitude, ST_X(j.location::geometry) AS longitude
                    FROM marketplace_jobs j
                    JOIN profiles cu ON cu.id = j.customer_id
                    LEFT JOIN profiles cl ON cl.id = j.cleaner_id
                    WHERE j.id = :id"""
            ),
            {"id": job_id},
        )
    ).mappings().first()
    if not row:
        raise MarketplaceError("Job not found.", 404)
    job = _plain(row)
    # "Frontline funded" is for payments admins only. Customers, cleaners and board viewers never get the flag.
    if not await can_see_house_tag(db, viewer_id):
        job.pop("house_funded", None)
    participant = viewer_id in (row["customer_id"], row["cleaner_id"])
    is_open_board = row["status"] == "open"
    if not (participant or is_admin or is_open_board):
        raise MarketplaceError("Job not found.", 404)
    # The map pin, radius and drawn area are shown to anyone who can see the open job. Only the written
    # address stays private until a cleaner is assigned.
    if not (participant or is_admin):
        job["address_label"] = None
        job["bag_dropoff_address"] = None
        job["bag_dropoff_note"] = None
    # Route tracking is the cleaner's own location history: only they and admins see its flag.
    if not (viewer_id == row["cleaner_id"] or is_admin):
        job.pop("track_flagged", None)
    # Time on the job, from arrival check-in to the finished-photo submission (both server-set).
    started, done = row["started_at"], row["completed_at"]
    job["duration_seconds"] = int((done - started).total_seconds()) if started and done else None
    job["viewer_role"] = (
        "customer" if viewer_id == row["customer_id"] else "cleaner" if viewer_id == row["cleaner_id"] else "viewer"
    )
    job["on_site_m"] = int(await _setting(db, "marketplace_site_radius_m", 152))
    if row["status"] == "open":
        # The deadline a cleaner would get if they took the job right now, shown before they commit.
        minutes = await _arrive_minutes(db)
        start = row["starts_at"] or row["window_start"]
        base = max(datetime.now(timezone.utc), start) if start else datetime.now(timezone.utc)
        job["arrive_minutes"] = minutes
        job["arrive_deadline"] = (base + timedelta(minutes=minutes)).isoformat()
        # Set when the viewer gave this job up in the last 24 hours, so the page can say so before they try.
        until = None if participant else await _retake_at(db, job_id, viewer_id)
        job["retake_at"] = until.isoformat() if until else None
    fee = row["platform_fee_cents"] or 0
    job["cleaner_payout_cents"] = row["price_cents"] if row["fee_on_top"] else row["price_cents"] - fee
    job["total_cents"] = row["price_cents"] + fee if row["fee_on_top"] else row["price_cents"]
    flags = (
        await db.execute(
            text(
                """SELECT cleaner_id, suggested_price_cents, note FROM marketplace_price_flags
                   WHERE job_id = :id ORDER BY created_at"""
            ),
            {"id": job_id},
        )
    ).all()
    job["price_flag_count"] = len(flags) if viewer_id == row["customer_id"] or is_admin else 0
    job["price_flagged_by_me"] = any(f[0] == viewer_id for f in flags)
    if viewer_id == row["customer_id"]:
        sug = [f[1] for f in flags if f[1]]
        job["price_suggested_cents"] = max(sug) if sug else None
        job["price_flag_notes"] = [f[2] for f in flags if f[2]]
    job["listing_photos"] = [
        r[0]
        for r in (
            await db.execute(
                text("SELECT url FROM marketplace_job_photos WHERE job_id = :id AND kind = 'listing' ORDER BY created_at"),
                {"id": job_id},
            )
        ).all()
    ]
    return job


async def list_my_jobs(db: AsyncSession, user_id: UUID, role: Literal["customer", "cleaner"]) -> list[dict]:
    col = "customer_id" if role == "customer" else "cleaner_id"
    rows = (
        await db.execute(
            text(
                f"""SELECT {_JOB_COLS},
                           ST_Y(j.location::geometry) AS latitude, ST_X(j.location::geometry) AS longitude
                    FROM marketplace_jobs j
                    JOIN profiles cu ON cu.id = j.customer_id
                    LEFT JOIN profiles cl ON cl.id = j.cleaner_id
                    WHERE j.{col} = :u AND j.livemode = {stripe_mode.livemode_sql()}
                    ORDER BY j.created_at DESC LIMIT 100"""
            ),
            {"u": user_id},
        )
    ).mappings().all()
    jobs = [_plain(r) for r in rows]
    if not await can_see_house_tag(db, user_id):
        for j in jobs:
            j.pop("house_funded", None)
    return jobs


async def job_money_summary(db: AsyncSession, user_id: UUID, role: Literal["customer", "cleaner"]) -> dict:
    """Lifetime totals for My bookings: money already paid out (spent or earned), plus money held for
    jobs still in flight. Covers every job in the current Stripe mode, not just the 100 the list shows."""
    col = "customer_id" if role == "customer" else "cleaner_id"
    if role == "customer":
        amount = "j.price_cents + CASE WHEN j.fee_on_top THEN coalesce(j.platform_fee_cents, 0) ELSE 0 END"
    else:
        amount = "j.price_cents - CASE WHEN j.fee_on_top THEN 0 ELSE coalesce(j.platform_fee_cents, 0) END"
    row = (
        await db.execute(
            text(
                f"""SELECT
                      coalesce(sum({amount}) FILTER (WHERE j.status IN ('confirmed', 'released')), 0) AS paid_cents,
                      count(*) FILTER (WHERE j.status IN ('confirmed', 'released')) AS paid_jobs,
                      coalesce(sum({amount}) FILTER (WHERE j.hold_status = 'held'
                                 AND j.status IN ('accepted', 'in_progress', 'completed')), 0) AS pending_cents,
                      count(*) FILTER (WHERE j.hold_status = 'held'
                                 AND j.status IN ('accepted', 'in_progress', 'completed')) AS pending_jobs
                    FROM marketplace_jobs j WHERE j.{col} = :u AND j.livemode = {stripe_mode.livemode_sql()}"""
            ),
            {"u": user_id},
        )
    ).mappings().one()
    return {k: int(v) for k, v in row.items()}


def _board_where() -> str:
    return _BOARD_WHERE.replace("{card_on_file}", stripe_mode.col("hire_card_on_file")).replace(
        "{livemode}", stripe_mode.livemode_sql()
    )


_BOARD_WHERE = """WHERE j.status = 'open' AND j.livemode = {livemode}
                      AND (NOT CAST(:cards_required AS boolean) OR cu.{card_on_file} OR j.customer_id = :u OR j.house_funded)
                      AND (CAST(:tm AS text) IS NULL OR j.time_mode = CAST(:tm AS text))
                      AND (CAST(:jt AS text) IS NULL OR j.job_type = CAST(:jt AS text))
                      AND NOT EXISTS (SELECT 1 FROM marketplace_blocks b
                                      WHERE (b.blocker_id = :u AND b.blocked_id = j.customer_id)
                                         OR (b.blocker_id = j.customer_id AND b.blocked_id = :u))"""

_BOARD_PIN_LIMIT = 300


async def board_pins(
    db: AsyncSession,
    user_id: UUID,
    *,
    time_mode: str | None,
    latitude: float | None,
    longitude: float | None,
    job_type: str | None = None,
) -> dict:
    """Every open job as a small map pin (nearest first, capped), plus the true total. The list pages separately."""
    await expire_stale_jobs(db)
    params = {"u": user_id, "tm": time_mode, "jt": job_type, "cards_required": mp.is_configured()}
    total = (
        await db.execute(
            text(f"SELECT count(*) FROM marketplace_jobs j JOIN profiles cu ON cu.id = j.customer_id {_board_where()}"),
            params,
        )
    ).scalar_one()
    rows = (
        await db.execute(
            text(
                f"""SELECT j.id, j.title, j.job_type, j.size, j.price_type, j.price_cents, j.time_mode, j.starts_at,
                           j.window_start, j.window_end, j.flexible_days, (j.customer_id = :u) AS is_mine,
                           ROUND(ST_Y(j.location::geometry)::numeric, 2)::float8 AS latitude,
                           ROUND(ST_X(j.location::geometry)::numeric, 2)::float8 AS longitude
                    FROM marketplace_jobs j
                    JOIN profiles cu ON cu.id = j.customer_id
                    {_board_where()}
                      AND j.location IS NOT NULL
                    ORDER BY CASE WHEN CAST(:lat AS float8) IS NOT NULL
                                  THEN ST_Distance(j.location, ST_SetSRID(ST_MakePoint(CAST(:lng AS float8), CAST(:lat AS float8)), 4326)::geography)
                             END NULLS LAST, j.created_at DESC, j.id
                    LIMIT :lim"""
            ),
            {**params, "lat": latitude, "lng": longitude, "lim": _BOARD_PIN_LIMIT},
        )
    ).mappings().all()
    return {"total": total, "pins": [_plain(r) for r in rows]}


async def list_board(
    db: AsyncSession,
    user_id: UUID,
    *,
    time_mode: str | None,
    latitude: float | None,
    longitude: float | None,
    job_type: str | None = None,
    limit: int = 20,
    offset: int = 0,
) -> list[dict]:
    """One page of the open-job board, nearest first when a location is given, newest first otherwise.
    There is no radius cutoff: paging outward keeps remote cleaners from running out of jobs."""
    await expire_stale_jobs(db)
    rows = (
        await db.execute(
            text(
                f"""SELECT {_JOB_COLS},
                           ROUND(ST_Y(j.location::geometry)::numeric, 3)::float8 AS latitude,
                           ROUND(ST_X(j.location::geometry)::numeric, 3)::float8 AS longitude,
                           CASE WHEN CAST(:lat AS float8) IS NOT NULL AND j.location IS NOT NULL
                                THEN ST_Distance(j.location,
                                     ST_SetSRID(ST_MakePoint(CAST(:lng AS float8), CAST(:lat AS float8)), 4326)::geography) / 1000.0
                           END AS distance_km,
                           (j.customer_id = :u) AS is_mine
                    FROM marketplace_jobs j
                    JOIN profiles cu ON cu.id = j.customer_id
                    LEFT JOIN profiles cl ON cl.id = j.cleaner_id
                    {_board_where()}
                    ORDER BY distance_km NULLS LAST, j.created_at DESC, j.id LIMIT :lim OFFSET :off"""
            ),
            {"u": user_id, "tm": time_mode, "jt": job_type, "lim": max(1, min(limit, 50)), "off": max(0, offset), "lat": latitude, "lng": longitude, "cards_required": mp.is_configured()},
        )
    ).mappings().all()
    out = []
    show_house = await can_see_house_tag(db, user_id)
    for r in rows:
        job = _plain(r)
        if not show_house:
            job.pop("house_funded", None)
        if not job["is_mine"]:
            # Exact site details unlock for the assigned cleaner. The board gets a neighborhood-level pin.
            job["address_label"] = None
            job["bag_dropoff_address"] = None
            job["bag_dropoff_note"] = None
            job["area"] = None
            job["radius_m"] = None
            if job.get("latitude") is not None:
                job["latitude"] = round(job["latitude"], 2)
                job["longitude"] = round(job["longitude"], 2)
            if job.get("distance_km") is not None:
                job["distance_km"] = round(job["distance_km"] * 2) / 2  # nearest 0.5 km
        out.append(job)
    return out


_ARRIVE_BY_SQL = "GREATEST(now(), COALESCE(starts_at, window_start, now())) + make_interval(mins => :m)"


async def _arrive_minutes(db: AsyncSession) -> int:
    return int(await _setting(db, "marketplace_arrive_minutes", 60))


async def _require_no_active_job(db: AsyncSession, cleaner_id: UUID) -> None:
    """One job at a time, so nobody can lock up several jobs they will not get to."""
    busy = (
        await db.execute(
            text("SELECT 1 FROM marketplace_jobs WHERE cleaner_id = :c AND status IN ('accepted', 'in_progress') AND livemode = :live LIMIT 1"),
            {"c": cleaner_id, "live": stripe_mode.is_live()},
        )
    ).first()
    if busy:
        raise MarketplaceError("You already have an active job. Finish it or cancel it before taking another.", 409)
    busy_site = (
        await db.execute(
            text("SELECT 1 FROM sponsorship_site_claims WHERE user_id = :c AND status IN ('claimed', 'in_progress') LIMIT 1"),
            {"c": cleaner_id},
        )
    ).first()
    if busy_site:
        raise MarketplaceError("You have a claimed cleanup site. Finish it or back out before taking a job.", 409)


_CANCEL_DIRECT_SQL = """UPDATE marketplace_jobs SET status = 'cancelled', cancel_reason = :r,
                          hold_status = 'refunded', payment_error = NULL WHERE id = :id"""
_REOPEN_SQL = """UPDATE marketplace_jobs SET status = 'open', cleaner_id = NULL, accepted_at = NULL, safety_ack_at = NULL,
                   started_at = NULL, check_in_distance_m = NULL, arrive_by = NULL, hold_status = 'none', stripe_payment_intent_id = NULL, payment_error = NULL
                 WHERE id = :id"""


async def _reopen(db: AsyncSession, job_id: UUID, cleaner_id: UUID | None, reason: str) -> None:
    """Puts a board job back up for someone else. The previous cleaner is remembered so they cannot retake it,
    and their before/after photos and route are cleared so the next cleaner starts clean. Does not commit."""
    if cleaner_id:
        await db.execute(
            text(
                """INSERT INTO marketplace_job_releases (job_id, cleaner_id, reason) VALUES (:j, :c, :r)
                   ON CONFLICT (job_id, cleaner_id) DO UPDATE SET reason = EXCLUDED.reason, created_at = now()"""
            ),
            {"j": job_id, "c": cleaner_id, "r": reason},
        )
    await db.execute(
        text("DELETE FROM marketplace_job_photos WHERE job_id = :j AND kind IN ('before', 'after', 'checkin')"), {"j": job_id}
    )
    await db.execute(text("DELETE FROM marketplace_job_track_points WHERE job_id = :j"), {"j": job_id})
    await db.execute(text(_REOPEN_SQL), {"id": job_id})


async def _add_strike(db: AsyncSession, user_id: UUID, job_id: UUID, kind: str) -> None:
    """Record a no-show or late back-out. Hitting the limit inside the window suspends the cleaner profile."""
    await db.execute(
        text("INSERT INTO marketplace_strikes (user_id, job_id, kind) VALUES (:u, :j, :k)"),
        {"u": user_id, "j": job_id, "k": kind},
    )
    limit = int(await _setting(db, "marketplace_strike_limit", 3))
    days = int(await _setting(db, "marketplace_strike_window_days", 90))
    n = (
        await db.execute(
            text("SELECT count(*) FROM marketplace_strikes WHERE user_id = :u AND created_at > now() - make_interval(days => :d)"),
            {"u": user_id, "d": days},
        )
    ).scalar_one()
    suspended = n >= limit
    if suspended:
        await db.execute(text("UPDATE cleaner_profiles SET status = 'suspended' WHERE user_id = :u AND status = 'active'"), {"u": user_id})
    await db.commit()
    await _notify_safe(
        db, user_id, "marketplace_strike",
        "Your cleaner profile was suspended" if suspended else "You got a strike",
        "You took jobs and did not do them, so your cleaner profile is suspended. Contact support to appeal."
        if suspended
        else f"Taking a job and not doing it earns a strike. You have {n} of {limit}; at {limit} your cleaner profile is suspended.",
        "/earn/profile" if suspended else "/fund", "View" if suspended else "Hire",
    )


async def _lapse_unstarted_jobs(db: AsyncSession) -> int:
    """A cleaner who took a job but never started it by arrive_by loses it: the customer is refunded and an
    open job goes back on the board (a direct request is cancelled instead)."""
    due = (
        await db.execute(
            text("SELECT id FROM marketplace_jobs WHERE status = 'accepted' AND arrive_by IS NOT NULL AND arrive_by < now()")
        )
    ).scalars().all()
    lapsed = 0
    for jid in due:
        job = await _load_for_update(db, jid)
        if job["status"] != "accepted":
            await db.rollback()
            continue
        try:
            await mp.refund(job)
        except mp.PaymentError:
            await db.rollback()
            logger.warning("Refund failed lapsing job %s, will retry next sweep", jid)
            continue
        if job["origin"] == "direct":
            await db.execute(text(_CANCEL_DIRECT_SQL), {"id": jid, "r": "The cleaner did not arrive in time"})
        else:
            await _reopen(db, jid, job["cleaner_id"], "no_show")
        await db.commit()
        await _add_strike(db, job["cleaner_id"], jid, "no_show")
        lapsed += 1
        await _notify_safe(
            db, job["cleaner_id"], "marketplace_job_lapsed", "You lost a job",
            f"You did not start \"{job['title']}\" in time, so it went back to the board.", "/fund/jobs", "My jobs",
        )
        await _notify_safe(
            db, job["customer_id"], "marketplace_job_lapsed", "Your cleaner did not arrive",
            f"The cleaner did not reach \"{job['title']}\" in time. You were refunded"
            + (", and the job is back on the board." if job["origin"] != "direct" else "."),
            f"/fund/jobs/{jid}", "View job",
        )
    return lapsed


async def expire_stale_jobs(db: AsyncSession) -> int:
    """Expire unclaimed jobs past their deadline and auto-release completed ones past the review window."""
    expired = (
        await db.execute(
            text(
                """UPDATE marketplace_jobs SET status = 'expired'
                   WHERE status IN ('open', 'requested') AND expires_at IS NOT NULL AND expires_at < now()
                   RETURNING id, customer_id, title, cleaner_id, status"""
            )
        )
    ).mappings().all()
    await db.commit()
    for j in expired:
        await _notify_safe(
            db, j["customer_id"], "marketplace_job_expired", "Your job expired",
            f"Nobody took \"{j['title']}\" in time. You were not charged. Repost it, or raise the price, to try again.",
            f"/fund/jobs/{j['id']}", "View job",
        )
    lapsed = await _lapse_unstarted_jobs(db)
    due = (
        await db.execute(
            text(
                """SELECT id FROM marketplace_jobs
                   WHERE status = 'completed' AND release_after IS NOT NULL AND release_after < now()"""
            )
        )
    ).scalars().all()
    released = 0
    for jid in due:
        job = await _load_for_update(db, jid)
        if job["status"] != "completed":
            await db.rollback()
            continue
        try:
            await _release(db, job, "released")
        except MarketplaceError:
            logger.warning("Auto-release failed for job %s, will retry next sweep", jid)
            continue
        released += 1
        await _notify_safe(
            db, job["cleaner_id"], "marketplace_job_paid", "Payment released",
            f"\"{job['title']}\" was released automatically. Your payout is on its way.", f"/fund/jobs/{jid}", "View job",
        )
    return len(expired) + released + lapsed


async def _load_for_update(db: AsyncSession, job_id: UUID) -> dict:
    row = (
        await db.execute(text("SELECT * FROM marketplace_jobs WHERE id = :id FOR UPDATE"), {"id": job_id})
    ).mappings().first()
    if not row:
        raise MarketplaceError("Job not found.", 404)
    return dict(row)


async def _require_cleaner_ready(db: AsyncSession, user_id: UUID) -> None:
    if not await has_accepted_current(db, user_id, "cleaner"):
        raise MarketplaceError("Accept the current cleaner agreement before taking jobs.", 403)
    ok = (
        await db.execute(
            text(
                """SELECT c.status, p.avatar_url
                   FROM cleaner_profiles c JOIN profiles p ON p.id = c.user_id WHERE c.user_id = :u"""
            ),
            {"u": user_id},
        )
    ).first()
    if not ok:
        raise MarketplaceError("Create your cleaner profile before taking jobs.", 403)
    if not ok.avatar_url:
        raise MarketplaceError("Add a clear profile photo of yourself before taking jobs.", 403)
    if ok.status == "suspended":
        raise MarketplaceError("Your cleaner profile is suspended, so you cannot take jobs. Contact support to appeal.", 403)
    if ok.status == "paused":
        raise MarketplaceError("Your cleaner profile is paused. Ask support to turn it back on before taking jobs.", 403)
    if ok.status != "active":
        raise MarketplaceError("Your cleaner profile is not active yet.", 403)
    if connect.is_configured() and not (await connect.account_for(db, user_id))[1]:
        raise MarketplaceError("Set up payouts before taking jobs, so we can pay you.", 403)


async def _charge(db: AsyncSession, job: dict) -> str | None:
    """Charges the customer when a cleaner takes the job (this is the hold). Nothing changes if it fails."""
    if job.get("house_funded"):
        return None  # paid from the Frontline balance at release, nothing to charge
    try:
        return await mp.charge_job(db, job)
    except mp.PaymentError as e:
        await db.rollback()
        raise MarketplaceError(str(e), 402)


async def _fail_payment(db: AsyncSession, job_id: UUID, err: Exception) -> MarketplaceError:
    await db.rollback()
    await _notify_admins(db, "marketplace_admin_payment_error", "Hire payment problem", f"Job {job_id}: {str(err)[:200]}", "/fund/admin")
    await db.execute(
        text("UPDATE marketplace_jobs SET payment_error = :e WHERE id = :id"), {"e": str(err)[:500], "id": job_id}
    )
    await db.commit()
    return MarketplaceError(str(err), 502)


async def _release(db: AsyncSession, job: dict, status: str, *, confirmed: bool = False) -> None:
    """Pays the cleaner and marks the job released (or confirmed). If Stripe fails the job is left as it
    was with payment_error set, so it can be retried by the sweep or by an admin. Commits."""
    try:
        transfer_id = await mp.pay_out(db, job)
    except mp.PaymentError as e:
        raise await _fail_payment(db, job["id"], e)
    await db.execute(
        text(
            """UPDATE marketplace_jobs SET status = :s, hold_status = 'released', released_at = now(),
                 confirmed_at = CASE WHEN CAST(:c AS boolean) THEN now() ELSE confirmed_at END,
                 stripe_transfer_id = coalesce(:t, stripe_transfer_id), payment_error = NULL
               WHERE id = :id"""
        ),
        {"s": status, "c": confirmed, "t": transfer_id, "id": job["id"]},
    )
    if job["cleaner_id"]:
        await _bump_cleaner_jobs(db, job["cleaner_id"])
    await db.commit()


async def _refund(db: AsyncSession, job: dict, status: str) -> None:
    """Refunds the customer and marks the job. Same failure behavior as _release. Commits."""
    try:
        await mp.refund(job)
    except mp.PaymentError as e:
        raise await _fail_payment(db, job["id"], e)
    await db.execute(
        text(
            """UPDATE marketplace_jobs SET status = :s, hold_status = 'refunded', payment_error = NULL WHERE id = :id"""
        ),
        {"s": status, "id": job["id"]},
    )
    await db.commit()


async def _require_under_weekly_ceiling(db: AsyncSession, cleaner_id: UUID) -> None:
    from app.services import earning_limits

    if await earning_limits.is_locked(db, cleaner_id):
        raise MarketplaceError(earning_limits.LOCKED_MESSAGE, 403)


async def accept_direct_job(db: AsyncSession, job_id: UUID, cleaner_id: UUID, safety_ack: bool) -> dict:
    job = await _load_for_update(db, job_id)
    if job["origin"] != "direct" or job["cleaner_id"] != cleaner_id or job["status"] != "requested":
        raise MarketplaceError("This request cannot be accepted.", 409)
    if not safety_ack:
        raise MarketplaceError("Confirm you understand the job and will check the site for hazards on arrival.")
    await _require_cleaner_ready(db, cleaner_id)
    await _require_no_active_job(db, cleaner_id)
    await _require_under_weekly_ceiling(db, cleaner_id)
    intent_id = await _charge(db, job)
    await db.execute(
        text(
            f"""UPDATE marketplace_jobs SET status = 'accepted', accepted_at = now(), safety_ack_at = now(),
                 hold_status = 'held', stripe_payment_intent_id = :pi, livemode = :live, claim_count = claim_count + 1,
                 arrive_by = {_ARRIVE_BY_SQL} WHERE id = :id"""
        ),
        {"id": job_id, "pi": intent_id, "live": stripe_mode.is_live(), "m": await _arrive_minutes(db)},
    )
    await db.commit()
    await _notify_safe(
        db, job["customer_id"], "marketplace_job_accepted", "Your booking request was accepted",
        f"\"{job['title']}\" was accepted. You have been charged and the cleaner will contact you in the job chat.",
        f"/fund/jobs/{job_id}", "View job",
    )
    return await get_job(db, job_id, cleaner_id)


async def decline_direct_job(db: AsyncSession, job_id: UUID, cleaner_id: UUID) -> dict:
    job = await _load_for_update(db, job_id)
    if job["cleaner_id"] != cleaner_id or job["status"] != "requested":
        raise MarketplaceError("This request cannot be declined.", 409)
    await db.execute(text("UPDATE marketplace_jobs SET status = 'declined' WHERE id = :id"), {"id": job_id})
    await db.commit()
    await _notify_safe(
        db, job["customer_id"], "marketplace_job_declined", "Your booking request was declined",
        f"The cleaner could not take \"{job['title']}\". You were not charged. You can post it to the open board instead.",
        f"/fund/jobs/{job_id}", "View job",
    )
    return await get_job(db, job_id, cleaner_id)


async def take_job(db: AsyncSession, job_id: UUID, cleaner_id: UUID, safety_ack: bool) -> dict:
    """A ready cleaner takes an open job at the posted price. First one in wins (row lock)."""
    job = await _load_for_update(db, job_id)
    if job["status"] != "open" or bool(job.get("livemode")) != stripe_mode.is_live():
        raise MarketplaceError("This job is no longer open.", 409)
    if job["customer_id"] == cleaner_id:
        raise MarketplaceError("You cannot take your own job.")
    if await _blocked(db, cleaner_id, job["customer_id"]):
        raise MarketplaceError("Job not found.", 404)
    if not safety_ack:
        raise MarketplaceError("Confirm you understand the job and will check the site for hazards on arrival.")
    await _require_cleaner_ready(db, cleaner_id)
    await _require_no_active_job(db, cleaner_id)
    await _require_under_weekly_ceiling(db, cleaner_id)
    retake_at = await _retake_at(db, job_id, cleaner_id)
    if retake_at:
        raise MarketplaceError(
            f"You gave this job up recently. You can take it again in {_remaining_label(retake_at)}, or pick another job.", 409
        )
    if job.get("pool_id"):
        paused = (
            await db.execute(
                text("SELECT jobs_frozen OR status <> 'active' FROM sponsorship_pools WHERE id = :p"), {"p": job["pool_id"]}
            )
        ).scalar_one_or_none()
        if paused is None or paused:
            raise MarketplaceError("This job is paused right now.", 409)
        fee, intent_id = 0, None  # paid from the pool's balance when released, nothing to charge
    else:
        fee_pct = await _setting(db, "marketplace_platform_fee_percent", 5.5)
        fee = 0 if job.get("house_funded") else int(round(job["price_cents"] * fee_pct / 100))
        job = {**job, "platform_fee_cents": fee}  # charge exactly what the stored fee will say
        intent_id = await _charge(db, job)
    await db.execute(
        text(
            f"""UPDATE marketplace_jobs SET status = 'accepted', cleaner_id = :c, platform_fee_cents = :f,
                 accepted_at = now(), safety_ack_at = now(), hold_status = 'held', stripe_payment_intent_id = :pi,
                 livemode = :live, claim_count = claim_count + 1, arrive_by = {_ARRIVE_BY_SQL}
               WHERE id = :j"""
        ),
        {"c": cleaner_id, "f": fee, "j": job_id, "pi": intent_id, "live": stripe_mode.is_live(), "m": await _arrive_minutes(db)},
    )
    await db.commit()
    await _notify_safe(
        db, job["customer_id"], "marketplace_job_taken", "A cleaner took your job",
        f"\"{job['title']}\" was taken at your price of ${job['price_cents'] / 100:,.0f}. Open it to see who is coming.",
        f"/fund/jobs/{job_id}", "View job",
    )
    return await get_job(db, job_id, cleaner_id)


async def flag_price(db: AsyncSession, job_id: UUID, cleaner_id: UUID, suggested_cents: int | None, note: str | None) -> dict:
    """A cleaner says the posted price is too low. The poster is told once, then sees a running count."""
    job = await _load_for_update(db, job_id)
    if job["status"] != "open":
        raise MarketplaceError("This job is no longer open.", 409)
    if job["customer_id"] == cleaner_id:
        raise MarketplaceError("You cannot flag your own job.")
    if await _blocked(db, cleaner_id, job["customer_id"]):
        raise MarketplaceError("Job not found.", 404)
    await _require_cleaner_ready(db, cleaner_id)
    if suggested_cents is not None:
        max_cents = await max_payment_cents(db)
        if suggested_cents > max_cents:
            raise MarketplaceError(max_payment_message(max_cents, "job price"))
    await db.execute(
        text(
            """INSERT INTO marketplace_price_flags (job_id, cleaner_id, suggested_price_cents, note)
               VALUES (:j, :c, :s, :n)
               ON CONFLICT (job_id, cleaner_id) DO UPDATE SET suggested_price_cents = EXCLUDED.suggested_price_cents,
                 note = EXCLUDED.note"""
        ),
        {"j": job_id, "c": cleaner_id, "s": suggested_cents, "n": note},
    )
    count = (
        await db.execute(text("SELECT count(*) FROM marketplace_price_flags WHERE job_id = :j"), {"j": job_id})
    ).scalar_one()
    await db.commit()
    if count == 1:
        await _notify_safe(
            db, job["customer_id"], "marketplace_price_flag", "A cleaner says your price is low",
            f"\"{job['title']}\" has not been taken yet. A nearby cleaner flagged the price as too low. Raising it may get it picked up.",
            f"/fund/jobs/{job_id}", "Review price",
        )
    return {"ok": True, "flags": count}


async def update_price(db: AsyncSession, job_id: UUID, customer_id: UUID, price_cents: int) -> dict:
    """The poster changes the price of an open job. Existing flags are cleared so the count starts fresh."""
    job = await _load_for_update(db, job_id)
    if job["customer_id"] != customer_id:
        raise MarketplaceError("Job not found.", 404)
    if job["status"] != "open":
        raise MarketplaceError("The price can only change while the job is open.", 409)
    min_cents = await min_payment_cents(db)
    if price_cents < min_cents:
        raise MarketplaceError(f"The minimum job price is ${min_cents / 100:,.0f}.")
    max_cents = await max_payment_cents(db)
    if price_cents > max_cents:
        raise MarketplaceError(max_payment_message(max_cents, "job price"))
    fee_pct = await _setting(db, "marketplace_platform_fee_percent", 5.5)
    await db.execute(
        text("UPDATE marketplace_jobs SET price_cents = :p, platform_fee_cents = :f WHERE id = :j"),
        {"p": price_cents, "f": int(round(price_cents * fee_pct / 100)), "j": job_id},
    )
    await db.execute(text("DELETE FROM marketplace_price_flags WHERE job_id = :j"), {"j": job_id})
    await db.commit()
    return await get_job(db, job_id, customer_id)


async def cancel_job(db: AsyncSession, job_id: UUID, user_id: UUID, reason: str | None) -> dict:
    job = await _load_for_update(db, job_id)
    if user_id not in (job["customer_id"], job["cleaner_id"]):
        raise MarketplaceError("Job not found.", 404)
    is_cleaner = user_id == job["cleaner_id"]
    # A cleaner can always give a job back, even after starting it (that costs a strike). The customer can only
    # cancel before work starts: after that they open a dispute instead.
    allowed = ("requested", "open", "accepted") + (("in_progress",) if is_cleaner else ())
    if job["status"] not in allowed:
        raise MarketplaceError("This job can no longer be cancelled.", 409)
    refunded = job["hold_status"] == "held"
    if refunded:
        try:
            await mp.refund(job)
        except mp.PaymentError as e:
            raise await _fail_payment(db, job_id, e)
    # A cleaner backing out of a board job puts it back on the board for someone else.
    reopened = is_cleaner and job["status"] in ("accepted", "in_progress") and job["origin"] != "direct"
    # Backing out before the job's start time is free. Backing out after it is a strike.
    late = is_cleaner and (
        job["status"] == "in_progress"
        or (
            job["status"] == "accepted"
            and (
                await db.execute(
                    text("SELECT COALESCE(starts_at, window_start) < now() FROM marketplace_jobs WHERE id = :id"),
                    {"id": job_id},
                )
            ).scalar_one()
        )
    )
    if reopened:
        await _reopen(db, job_id, job["cleaner_id"], "late_back_out" if late else "back_out")
    else:
        await db.execute(
            text(
                """UPDATE marketplace_jobs SET status = 'cancelled', cancelled_by = :u, cancel_reason = :r,
                     hold_status = CASE WHEN hold_status = 'held' THEN 'refunded' ELSE hold_status END,
                     payment_error = NULL WHERE id = :id"""
            ),
            {"u": user_id, "r": reason, "id": job_id},
        )
    await db.commit()
    if late:
        await _add_strike(db, user_id, job_id, "late_back_out")
    other = job["cleaner_id"] if user_id == job["customer_id"] else job["customer_id"]
    await _notify_safe(
        db, other, "marketplace_job_cancelled",
        "Your cleaner backed out" if reopened else "A job was cancelled",
        (f"The cleaner backed out of \"{job['title']}\". It is back on the board." if reopened else f"\"{job['title']}\" was cancelled.")
        + (" The payment was refunded in full." if refunded else ""),
        f"/fund/jobs/{job_id}", "View job",
    )
    out = await get_job(db, job_id, user_id)
    out["refunded"] = refunded
    return out


async def _transition(
    db: AsyncSession, job_id: UUID, user_id: UUID, *, role: str, from_status: str, set_sql: str, message: str
) -> dict:
    job = await _load_for_update(db, job_id)
    owner = job["cleaner_id"] if role == "cleaner" else job["customer_id"]
    if owner != user_id:
        raise MarketplaceError("Job not found.", 404)
    if job["status"] != from_status:
        raise MarketplaceError(message, 409)
    await db.execute(text(f"UPDATE marketplace_jobs SET {set_sql} WHERE id = :id"), {"id": job_id})
    await db.commit()
    return await get_job(db, job_id, user_id)


async def _site_distance(db: AsyncSession, job_id: UUID, lat: float, lng: float) -> int:
    """Meters outside the job site: 0 anywhere inside the drawn area or the pin's radius."""
    d = (
        await db.execute(
            text(
                """SELECT GREATEST(
                          ST_Distance(COALESCE(area, location), ST_SetSRID(ST_MakePoint(:lng, :lat), 4326)::geography)
                            - CASE WHEN area IS NULL THEN COALESCE(radius_m, 0) ELSE 0 END, 0)
                   FROM marketplace_jobs WHERE id = :id"""
            ),
            {"id": job_id, "lat": lat, "lng": lng},
        )
    ).scalar_one()
    return int(round(d))


def _distance_label(meters: float) -> str:
    """US units for messages: feet under about a fifth of a mile, else miles (matches the frontend)."""
    feet = meters * 3.28084
    if feet < 1000:
        return f"{max(5, int(round(feet / 5.0)) * 5)} ft"
    miles = feet / 5280
    return f"{miles:.1f} miles" if miles < 10 else f"{int(round(miles)):,} miles"


async def _check_on_site(
    db: AsyncSession, job_id: UUID, lat: float | None, lng: float | None, override: bool, what: str
) -> tuple[int | None, bool]:
    """Returns (distance_m, flagged). Raises when the cleaner is too far away and has not used the override."""
    allowed = int(await _setting(db, "marketplace_site_radius_m", 152))
    if lat is None or lng is None:
        if not override:
            raise MarketplaceError(f"We need your location to {what}. Allow location access and try again.")
        return None, True
    dist = await _site_distance(db, job_id, lat, lng)
    if dist <= allowed:
        return dist, False
    if not override:
        raise MarketplaceError(
            f"You are about {_distance_label(dist)} from the job site. Get to the site to {what}, or use 'My location is wrong' if this is a mistake."
        )
    return dist, True


async def start_job(
    db: AsyncSession, job_id: UUID, cleaner_id: UUID, *, latitude: float | None = None, longitude: float | None = None,
    override: bool = False,
) -> dict:
    job = await _load_for_update(db, job_id)
    if job["cleaner_id"] != cleaner_id:
        raise MarketplaceError("Job not found.", 404)
    if job["status"] != "accepted":
        raise MarketplaceError("This job has not been accepted yet.", 409)
    if job.get("arrive_by") and job["arrive_by"] < datetime.now(timezone.utc):
        raise MarketplaceError("Your time to start this job has run out, so it is going back on the board.", 409)
    before = (
        await db.execute(
            text("SELECT count(*) FROM marketplace_job_photos WHERE job_id = :id AND kind = 'before' AND uploader_id = :u AND deleted_at IS NULL"),
            {"id": job_id, "u": cleaner_id},
        )
    ).scalar_one()
    if before < 1:
        raise MarketplaceError("Take a before photo of the site first.")
    dist, flagged = await _check_on_site(db, job_id, latitude, longitude, override, "start")
    await db.execute(
        text(
            """UPDATE marketplace_jobs SET status = 'in_progress', started_at = now(), check_in_distance_m = :d,
                 location_flagged = location_flagged OR :f WHERE id = :id"""
        ),
        {"d": dist, "f": flagged, "id": job_id},
    )
    await db.commit()
    await _notify_safe(
        db, job["customer_id"], "marketplace_job_started", "Your cleaner has started",
        f"Work has started on \"{job['title']}\". You will be told when it is done.", f"/fund/jobs/{job_id}", "View job",
    )
    return await get_job(db, job_id, cleaner_id)


async def complete_job(
    db: AsyncSession, job_id: UUID, cleaner_id: UUID, *, latitude: float | None = None, longitude: float | None = None,
    override: bool = False, bags_ack: bool = False, bags_count: int | None = None,
    track_override: bool = False, track_reason: str | None = None,
) -> dict:
    days = int(await _setting(db, "marketplace_auto_release_days", 3))
    job = await _load_for_update(db, job_id)
    if job["cleaner_id"] != cleaner_id:
        raise MarketplaceError("Job not found.", 404)
    if job["status"] != "in_progress":
        raise MarketplaceError("Start the job before marking it complete.", 409)
    cat = await get_category(db, job["job_type"]) or {"bags_required": True, "after_photo_required": True}
    needs_bags = cat["bags_required"]
    if needs_bags and not bags_ack:
        raise MarketplaceError("Confirm that all the bags are in your finished photo before marking the job complete.")
    if not needs_bags:
        bags_ack, bags_count = False, None
    photos = (
        await db.execute(
            text("SELECT count(*) FROM marketplace_job_photos WHERE job_id = :id AND kind = 'after' AND uploader_id = :u AND deleted_at IS NULL"),
            {"id": job_id, "u": cleaner_id},
        )
    ).scalar_one()
    if photos < 1 and cat["after_photo_required"]:
        raise MarketplaceError("Add at least one after photo before marking the job complete.")
    dist, flagged = await _check_on_site(db, job_id, latitude, longitude, override, "finish")
    # Route tracking is required, but a dead phone must never strand a cleaner without pay: with too few
    # points they can finish through the override, which flags the job for admin review.
    min_pts = int(await _setting(db, "marketplace_min_track_points", 3))
    pts = (
        await db.execute(text("SELECT count(*) FROM marketplace_job_track_points WHERE job_id = :id"), {"id": job_id})
    ).scalar_one()
    track_flagged = pts < min_pts
    if track_flagged and not track_override:
        raise MarketplaceError(
            "We did not record your route for this job. Keep the app open while you work. "
            "If your phone or signal failed, you can finish anyway and we will review it.",
            422,
        )
    await db.execute(
        text(
            """UPDATE marketplace_jobs SET status = 'completed', completed_at = now(), finish_distance_m = :d,
                 location_flagged = location_flagged OR :f,
                 track_flagged = :tf, track_flag_reason = :tr,
                 bags_ack_at = CASE WHEN :ack THEN now() ELSE NULL END, bags_count = :bc,
                 release_after = now() + make_interval(days => :days) WHERE id = :id"""
        ),
        {
            "days": days, "d": dist, "f": flagged, "id": job_id, "ack": bags_ack, "bc": bags_count,
            "tf": track_flagged, "tr": (track_reason or "").strip()[:300] or None if track_flagged else None,
        },
    )
    await db.commit()
    await _notify_safe(
        db, job["customer_id"], "marketplace_job_completed", "Your job is done: please confirm",
        f"\"{job['title']}\" is finished. Check the photos, then confirm to release payment. It releases on its own in {days} days if you do nothing.",
        f"/fund/jobs/{job_id}", "Review and confirm",
    )
    return await get_job(db, job_id, cleaner_id)


def _haversine_m(a: tuple[float, float], b: tuple[float, float]) -> float:
    from math import asin, cos, radians, sin, sqrt

    dlat, dlng = radians(b[0] - a[0]), radians(b[1] - a[1])
    h = sin(dlat / 2) ** 2 + cos(radians(a[0])) * cos(radians(b[0])) * sin(dlng / 2) ** 2
    return 2 * 6371000 * asin(sqrt(h))


async def add_track_points(db: AsyncSession, job_id: UUID, cleaner_id: UUID, points: list[dict]) -> dict:
    """Appends a batch of device location points. Only the assigned cleaner, only while the job is in progress.
    Re-sent points (a retry after bad signal) are ignored, so the device can safely resend its queue."""
    job = (
        await db.execute(text("SELECT cleaner_id, status FROM marketplace_jobs WHERE id = :id"), {"id": job_id})
    ).mappings().first()
    if not job or job["cleaner_id"] != cleaner_id:
        raise MarketplaceError("Job not found.", 404)
    if job["status"] != "in_progress":
        raise MarketplaceError("Route points are only recorded while the job is in progress.", 409)
    for p in points[:200]:
        await db.execute(
            text(
                """INSERT INTO marketplace_job_track_points (job_id, user_id, latitude, longitude, accuracy_m, recorded_at)
                   VALUES (:j, :u, :lat, :lng, :acc, :at) ON CONFLICT (job_id, recorded_at) DO NOTHING"""
            ),
            {"j": job_id, "u": cleaner_id, "lat": p["latitude"], "lng": p["longitude"], "acc": p.get("accuracy"), "at": p["recorded_at"]},
        )
    await db.commit()
    n = (await db.execute(text("SELECT count(*) FROM marketplace_job_track_points WHERE job_id = :id"), {"id": job_id})).scalar_one()
    return {"points": n}


async def get_track(db: AsyncSession, job_id: UUID, viewer_id: UUID, *, is_admin: bool = False) -> dict:
    """The recorded route. Visible to the cleaner and admins, and to the customer once the work is done.
    Where each photo was taken goes to the customer and admins only, never back to the cleaner."""
    job = (
        await db.execute(
            text("SELECT cleaner_id, customer_id, status, started_at, completed_at, track_flagged, track_flag_reason FROM marketplace_jobs WHERE id = :id"),
            {"id": job_id},
        )
    ).mappings().first()
    is_customer = bool(job) and job["customer_id"] == viewer_id and job["status"] in ("completed", "confirmed", "released")
    if not job or not (is_admin or is_customer or job["cleaner_id"] == viewer_id):
        raise MarketplaceError("Job not found.", 404)
    photos: list[dict] = []
    if is_admin or is_customer:
        prow = (
            await db.execute(
                text(
                    """SELECT kind, latitude, longitude, created_at FROM marketplace_job_photos
                       WHERE job_id = :id AND deleted_at IS NULL AND latitude IS NOT NULL AND longitude IS NOT NULL ORDER BY created_at"""
                ),
                {"id": job_id},
            )
        ).mappings().all()
        photos = [_plain(r) for r in prow]
    rows = (
        await db.execute(
            text(
                """SELECT latitude, longitude, accuracy_m, recorded_at FROM marketplace_job_track_points
                   WHERE job_id = :id ORDER BY recorded_at LIMIT 5000"""
            ),
            {"id": job_id},
        )
    ).mappings().all()
    pts = [_plain(r) for r in rows]
    dist = sum(_haversine_m((a["latitude"], a["longitude"]), (b["latitude"], b["longitude"])) for a, b in zip(pts, pts[1:]))
    return {
        "points": pts,
        "distance_m": round(dist),
        "photos": photos,
        "track_flagged": bool(job["track_flagged"]),
        "track_flag_reason": job["track_flag_reason"],
    }


async def confirm_job(db: AsyncSession, job_id: UUID, customer_id: UUID) -> dict:
    job = await _load_for_update(db, job_id)
    if job["customer_id"] != customer_id:
        raise MarketplaceError("Job not found.", 404)
    if job.get("pool_id"):
        raise MarketplaceError("This job is paid from a crowdfund pool. The people who chipped in approve the work.", 403)
    if job["status"] != "completed":
        raise MarketplaceError("The cleaner has not marked this job complete.", 409)
    await _release(db, job, "confirmed", confirmed=True)
    await _notify_safe(
        db, job["cleaner_id"], "marketplace_job_paid", "Payment released",
        f"The customer confirmed \"{job['title']}\". Your payout is on its way.", f"/fund/jobs/{job_id}", "View job",
    )
    return await get_job(db, job_id, customer_id)


async def _bump_cleaner_jobs(db: AsyncSession, cleaner_id: UUID) -> None:
    await db.execute(
        text("UPDATE cleaner_profiles SET jobs_completed = jobs_completed + 1 WHERE user_id = :u"), {"u": cleaner_id}
    )


async def approve_pool_job(db: AsyncSession, job_id: UUID, approver_id: UUID) -> dict:
    """A contributor (checked by the pool service) approves finished work on a pool job. Pays the cleaner."""
    job = await _load_for_update(db, job_id)
    if not job.get("pool_id") or approver_id in (job["customer_id"], job["cleaner_id"]):
        raise MarketplaceError("Job not found.", 404)
    if job["status"] != "completed":
        raise MarketplaceError("The cleaner has not marked this job complete.", 409)
    await _release(db, job, "confirmed", confirmed=True)
    await _notify_safe(
        db, job["cleaner_id"], "marketplace_job_paid", "Payment released",
        f"A contributor approved \"{job['title']}\". Your payout is on its way.", f"/fund/jobs/{job_id}", "View job",
    )
    return {"ok": True}


async def dispute_job(db: AsyncSession, job_id: UUID, user_id: UUID, details: str, *, as_contributor: bool = False) -> dict:
    job = await _load_for_update(db, job_id)
    if as_contributor:
        if not job.get("pool_id") or user_id in (job["customer_id"], job["cleaner_id"]):
            raise MarketplaceError("Job not found.", 404)
    elif user_id not in (job["customer_id"], job["cleaner_id"]):
        raise MarketplaceError("Job not found.", 404)
    if job["status"] not in ("accepted", "in_progress", "completed"):
        raise MarketplaceError("This job cannot be disputed now.", 409)
    other = job["cleaner_id"] if user_id == job["customer_id"] or as_contributor else job["customer_id"]
    await db.execute(
        text("UPDATE marketplace_jobs SET status = 'disputed', release_after = NULL WHERE id = :id"), {"id": job_id}
    )
    await db.execute(
        text(
            """INSERT INTO marketplace_reports (reporter_id, job_id, reported_user_id, kind, details)
               VALUES (:r, :j, :o, 'dispute', :d)"""
        ),
        {"r": user_id, "j": job_id, "o": other, "d": details},
    )
    await db.commit()
    await _notify_safe(
        db, other, "marketplace_job_disputed", "A dispute was opened",
        f"A dispute was opened on \"{job['title']}\". Payment is on hold while Frontline reviews it.",
        f"/fund/jobs/{job_id}", "View job",
    )
    await _notify_admins(db, "marketplace_admin_dispute", "Hire dispute needs review", f"\"{job['title']}\" is in dispute.", "/fund/admin")
    return await get_job(db, job_id, user_id)


# ---------------------------------------------------------- messages, photos


async def _participant_job(db: AsyncSession, job_id: UUID, user_id: UUID) -> dict:
    row = (
        await db.execute(
            text("SELECT id, customer_id, cleaner_id, status FROM marketplace_jobs WHERE id = :id"), {"id": job_id}
        )
    ).mappings().first()
    if not row or user_id not in (row["customer_id"], row["cleaner_id"]):
        raise MarketplaceError("Job not found.", 404)
    return dict(row)


async def list_messages(db: AsyncSession, job_id: UUID, user_id: UUID) -> list[dict]:
    await _participant_job(db, job_id, user_id)
    rows = (
        await db.execute(
            text(
                """SELECT m.id, m.sender_id, p.username, m.body, m.created_at FROM marketplace_messages m
                   JOIN profiles p ON p.id = m.sender_id WHERE m.job_id = :j ORDER BY m.created_at"""
            ),
            {"j": job_id},
        )
    ).mappings().all()
    return [_plain(r) for r in rows]


async def post_message(db: AsyncSession, job_id: UUID, user_id: UUID, body: str) -> dict:
    job = await _participant_job(db, job_id, user_id)
    other = job["cleaner_id"] if user_id == job["customer_id"] else job["customer_id"]
    if other and await _blocked(db, user_id, other):
        raise MarketplaceError("You cannot message this person.", 403)
    body = body.strip()
    if not body:
        raise MarketplaceError("Message is empty.")
    if chat_filter.has_contact_info(body):
        raise MarketplaceError("Keep phone numbers, emails, links and payments inside the app. Contact details stay private.")
    await db.execute(
        text("INSERT INTO marketplace_messages (job_id, sender_id, body, flag_reason) VALUES (:j, :s, :b, :f)"),
        {"j": job_id, "s": user_id, "b": body[:2000], "f": chat_filter.flag_reason(body)},
    )
    await db.commit()
    if other:
        # Push and in-app only (chat email would be noise). One unread alert per job, so a long
        # back-and-forth does not pile up notifications.
        link = f"/fund/jobs/{job_id}"
        already = (
            await db.execute(
                text("SELECT 1 FROM user_notifications WHERE user_id = :u AND type = 'marketplace_message' AND link_url = :l AND read IS NOT TRUE LIMIT 1"),
                {"u": other, "l": link},
            )
        ).first()
        if not already:
            await _notify_safe(
                db, other, "marketplace_message", "New message", f"New message about \"{job['title']}\".", link, "Open chat", email=False
            )
    return {"ok": True}


async def admin_job_messages(db: AsyncSession, job_id: UUID) -> list[dict]:
    rows = (
        await db.execute(
            text(
                """SELECT m.id, m.sender_id, p.username, m.body, m.created_at, m.flag_reason, m.reviewed_at
                   FROM marketplace_messages m JOIN profiles p ON p.id = m.sender_id
                   WHERE m.job_id = :j ORDER BY m.created_at"""
            ),
            {"j": job_id},
        )
    ).mappings().all()
    return [_plain(r) for r in rows]


async def admin_review_message(db: AsyncSession, message_id: UUID) -> dict:
    res = await db.execute(text("UPDATE marketplace_messages SET reviewed_at = now() WHERE id = :id"), {"id": message_id})
    if res.rowcount == 0:
        raise MarketplaceError("Message not found.", 404)
    await db.commit()
    return {"ok": True}


async def add_photo(
    db: AsyncSession, job_id: UUID, user_id: UUID, kind: str, url: str,
    latitude: float | None = None, longitude: float | None = None,
) -> dict:
    job = await _participant_job(db, job_id, user_id)
    if kind not in ("listing", "before", "after", "checkin", "dispute"):
        raise MarketplaceError("Invalid photo kind.")
    is_cleaner = job["cleaner_id"] == user_id
    late = False
    if kind == "listing":
        if job["customer_id"] != user_id or job["status"] not in ("requested", "open"):
            raise MarketplaceError("Photos of the site can only be added while the job is open.", 409)
        n = (
            await db.execute(
                text("SELECT count(*) FROM marketplace_job_photos WHERE job_id = :j AND kind = 'listing'"), {"j": job_id}
            )
        ).scalar_one()
        if n >= MAX_LISTING_PHOTOS:
            raise MarketplaceError(f"You can add up to {MAX_LISTING_PHOTOS} photos.")
    elif kind in ("before", "after", "checkin"):
        if not is_cleaner:
            raise MarketplaceError("Only the cleaner can add this photo.", 403)
        if kind in ("before", "after") and job["status"] in ("completed", "disputed"):
            late = True  # asked-for extras after the work was submitted; flagged for reviewers
        elif job["status"] != ("accepted" if kind == "before" else "in_progress"):
            raise MarketplaceError("Add before photos when you arrive and after photos while the job is in progress.", 409)
    distance = await _site_distance(db, job_id, latitude, longitude) if latitude is not None and longitude is not None else None
    await db.execute(
        text(
            """INSERT INTO marketplace_job_photos (job_id, uploader_id, kind, url, latitude, longitude, distance_m, late)
               VALUES (:j, :u, :k, :url, :lat, :lng, :d, :late)"""
        ),
        {"j": job_id, "u": user_id, "k": kind, "url": url, "lat": latitude, "lng": longitude, "d": distance, "late": late},
    )
    await db.commit()
    return {"ok": True}


async def delete_photo(db: AsyncSession, job_id: UUID, photo_id: UUID, user_id: UUID) -> dict:
    """The cleaner can remove their own before/after photo. It is kept (soft-deleted) so reviewers see it."""
    job = await _participant_job(db, job_id, user_id)
    if job["cleaner_id"] != user_id:
        raise MarketplaceError("Only the cleaner can remove these photos.", 403)
    if job["status"] not in ("in_progress", "completed", "disputed"):
        raise MarketplaceError("Photos can no longer be changed.", 409)
    row = (
        await db.execute(
            text(
                """UPDATE marketplace_job_photos SET deleted_at = now(), deleted_by = :u
                   WHERE id = :p AND job_id = :j AND uploader_id = :u AND kind IN ('before', 'after') AND deleted_at IS NULL
                   RETURNING id"""
            ),
            {"p": photo_id, "j": job_id, "u": user_id},
        )
    ).fetchone()
    if row is None:
        raise MarketplaceError("Photo not found.", 404)
    await db.commit()
    return {"ok": True}


async def list_photos(db: AsyncSession, job_id: UUID, user_id: UUID) -> list[dict]:
    await _participant_job(db, job_id, user_id)
    rows = (
        await db.execute(
            text("SELECT id, uploader_id, kind, url, distance_m, created_at, late, deleted_at FROM marketplace_job_photos WHERE job_id = :j ORDER BY created_at"),
            {"j": job_id},
        )
    ).mappings().all()
    return [_plain(r) for r in rows]


# -------------------------------------------------------------- reviews, safety


async def add_review(db: AsyncSession, job_id: UUID, reviewer_id: UUID, rating: int, comment: str | None) -> dict:
    job = await _participant_job(db, job_id, reviewer_id)
    if job["status"] not in ("confirmed", "released"):
        raise MarketplaceError("You can review once the job is finished.", 409)
    if not 1 <= rating <= 5:
        raise MarketplaceError("Rating must be 1 to 5.")
    reviewee = job["cleaner_id"] if reviewer_id == job["customer_id"] else job["customer_id"]
    try:
        await db.execute(
            text(
                """INSERT INTO marketplace_reviews (job_id, reviewer_id, reviewee_id, rating, comment)
                   VALUES (:j, :r, :e, :rt, :c)"""
            ),
            {"j": job_id, "r": reviewer_id, "e": reviewee, "rt": rating, "c": comment},
        )
    except Exception:
        await db.rollback()
        raise MarketplaceError("You already reviewed this job.", 409)
    if reviewee == job["cleaner_id"]:
        await db.execute(
            text(
                """UPDATE cleaner_profiles SET
                     rating_count = s.n, rating_avg = s.a
                   FROM (SELECT count(*) n, round(avg(rating)::numeric, 2) a FROM marketplace_reviews
                         WHERE reviewee_id = :e AND NOT removed) s
                   WHERE user_id = :e"""
            ),
            {"e": reviewee},
        )
    await db.commit()
    await _notify_safe(
        db, reviewee, "marketplace_review", "You got a review",
        f"You were rated {rating} out of 5 on \"{job['title']}\".", f"/fund/jobs/{job_id}", "View job", email=False,
    )
    return {"ok": True}


async def create_report(
    db: AsyncSession, reporter_id: UUID, job_id: UUID | None, reported_user_id: UUID | None, kind: str, details: str
) -> dict:
    if kind not in ("safety", "abuse", "other"):
        raise MarketplaceError("Invalid report kind.")
    if not details.strip():
        raise MarketplaceError("Tell us what happened.")
    await db.execute(
        text(
            """INSERT INTO marketplace_reports (reporter_id, job_id, reported_user_id, kind, details)
               VALUES (:r, :j, :u, :k, :d)"""
        ),
        {"r": reporter_id, "j": job_id, "u": reported_user_id, "k": kind, "d": details.strip()},
    )
    await db.commit()
    return {"ok": True}


async def block_user(db: AsyncSession, blocker_id: UUID, blocked_id: UUID) -> dict:
    if blocker_id == blocked_id:
        raise MarketplaceError("You cannot block yourself.")
    await db.execute(
        text("INSERT INTO marketplace_blocks (blocker_id, blocked_id) VALUES (:a, :b) ON CONFLICT DO NOTHING"),
        {"a": blocker_id, "b": blocked_id},
    )
    await db.commit()
    return {"ok": True}


async def _blocked(db: AsyncSession, a: UUID, b: UUID) -> bool:
    row = (
        await db.execute(
            text(
                """SELECT 1 FROM marketplace_blocks
                   WHERE (blocker_id = :a AND blocked_id = :b) OR (blocker_id = :b AND blocked_id = :a)"""
            ),
            {"a": a, "b": b},
        )
    ).first()
    return row is not None


# ----------------------------------------------------------------------- admin


async def admin_overview(db: AsyncSession) -> dict:
    pending = (
        await db.execute(
            text(
                """SELECT c.user_id, p.username, c.headline, c.services, c.created_at FROM cleaner_profiles c
                   JOIN profiles p ON p.id = c.user_id WHERE c.status = 'pending_review' ORDER BY c.created_at"""
            )
        )
    ).mappings().all()
    reports = (
        await db.execute(
            text(
                """SELECT r.id, r.kind, r.details, r.job_id, r.created_at, rp.username AS reporter, ru.username AS reported
                   FROM marketplace_reports r JOIN profiles rp ON rp.id = r.reporter_id
                   LEFT JOIN profiles ru ON ru.id = r.reported_user_id
                   WHERE r.status = 'open' ORDER BY r.created_at"""
            )
        )
    ).mappings().all()
    held = (
        await db.execute(
            text(
                f"""SELECT count(*) n, coalesce(sum(price_cents), 0) total FROM marketplace_jobs
                    WHERE hold_status = 'held' AND livemode = {stripe_mode.livemode_sql()}"""
            )
        )
    ).mappings().first()
    disputed = (
        await db.execute(
            text(
                f"""SELECT j.id, j.title, j.price_cents, j.created_at,
                          cu.username AS customer_username, cl.username AS cleaner_username,
                          (SELECT r.details FROM marketplace_reports r
                            WHERE r.job_id = j.id AND r.kind = 'dispute' ORDER BY r.created_at DESC LIMIT 1) AS details
                   FROM marketplace_jobs j JOIN profiles cu ON cu.id = j.customer_id
                   LEFT JOIN profiles cl ON cl.id = j.cleaner_id
                   WHERE j.status = 'disputed' AND j.livemode = {stripe_mode.livemode_sql()} ORDER BY j.created_at"""
            )
        )
    ).mappings().all()
    awaiting = (
        await db.execute(
            text(
                f"""SELECT j.id, j.title, j.price_cents, j.completed_at, j.release_after, j.payment_error,
                          cu.username AS customer_username, cl.username AS cleaner_username
                   FROM marketplace_jobs j JOIN profiles cu ON cu.id = j.customer_id
                   LEFT JOIN profiles cl ON cl.id = j.cleaner_id
                   WHERE j.status = 'completed' AND j.livemode = {stripe_mode.livemode_sql()} ORDER BY j.completed_at"""
            )
        )
    ).mappings().all()
    flagged = (
        await db.execute(
            text(
                f"""SELECT m.id, m.job_id, m.body, m.flag_reason, m.created_at, p.username AS sender, j.title
                   FROM marketplace_messages m JOIN profiles p ON p.id = m.sender_id
                   JOIN marketplace_jobs j ON j.id = m.job_id
                   WHERE m.flag_reason IS NOT NULL AND m.reviewed_at IS NULL AND j.livemode = {stripe_mode.livemode_sql()} ORDER BY m.created_at DESC LIMIT 50"""
            )
        )
    ).mappings().all()
    chats = (
        await db.execute(
            text(
                f"""SELECT j.id AS job_id, j.title, cu.username AS customer_username, cl.username AS cleaner_username,
                          count(*) AS messages, max(m.created_at) AS last_at
                   FROM marketplace_messages m JOIN marketplace_jobs j ON j.id = m.job_id
                   JOIN profiles cu ON cu.id = j.customer_id LEFT JOIN profiles cl ON cl.id = j.cleaner_id
                   WHERE j.livemode = {stripe_mode.livemode_sql()}
                   GROUP BY j.id, j.title, cu.username, cl.username ORDER BY max(m.created_at) DESC LIMIT 30"""
            )
        )
    ).mappings().all()
    days = int(await _setting(db, "marketplace_strike_window_days", 90))
    strikes = (
        await db.execute(
            text(
                """SELECT c.user_id, p.username, c.status, count(*) AS strikes, max(s.created_at) AS last_strike_at
                   FROM marketplace_strikes s JOIN cleaner_profiles c ON c.user_id = s.user_id
                   JOIN profiles p ON p.id = s.user_id
                   WHERE s.created_at > now() - make_interval(days => :d)
                   GROUP BY c.user_id, p.username, c.status ORDER BY count(*) DESC, max(s.created_at) DESC"""
            ),
            {"d": days},
        )
    ).mappings().all()
    track_review = (
        await db.execute(
            text(
                f"""SELECT j.id, j.title, j.status, j.started_at, j.completed_at, j.track_flag_reason,
                          cl.username AS cleaner_username,
                          EXTRACT(EPOCH FROM (j.completed_at - j.started_at))::int AS worked_seconds
                   FROM marketplace_jobs j LEFT JOIN profiles cl ON cl.id = j.cleaner_id
                   WHERE j.track_flagged = true AND j.livemode = {stripe_mode.livemode_sql()} ORDER BY j.completed_at DESC NULLS LAST LIMIT 30"""
            )
        )
    ).mappings().all()
    return {
        "track_review": [_plain(r) for r in track_review],
        "flagged_messages": [_plain(r) for r in flagged],
        "chats": [_plain(r) for r in chats],
        "struck_cleaners": [_plain(r) for r in strikes],
        "awaiting_release": [_plain(r) for r in awaiting],
        "pending_cleaners": [_plain(r) for r in pending],
        "disputed_jobs": [_plain(r) for r in disputed],
        "open_reports": [_plain(r) for r in reports],
        "held_jobs": held["n"],
        "held_cents": int(held["total"]),
    }


async def resolve_report(db: AsyncSession, report_id: UUID, admin_id: UUID, status: str, resolution: str | None) -> dict:
    if status not in ("resolved", "dismissed"):
        raise MarketplaceError("Invalid status.")
    res = await db.execute(
        text(
            """UPDATE marketplace_reports SET status = :s, resolution = :r, resolved_by = :a, resolved_at = now()
               WHERE id = :id AND status = 'open'"""
        ),
        {"s": status, "r": resolution, "a": admin_id, "id": report_id},
    )
    if res.rowcount == 0:
        raise MarketplaceError("Report not found.", 404)
    await db.commit()
    return {"ok": True}


async def admin_resolve_dispute(db: AsyncSession, job_id: UUID, outcome: Literal["release", "refund"]) -> dict:
    job = await _load_for_update(db, job_id)
    if job["status"] != "disputed":
        raise MarketplaceError("This job is not in dispute.", 409)
    if outcome == "release":
        await _release(db, job, "released")
    else:
        await _refund(db, job, "refunded")
    verdict = "released to the cleaner" if outcome == "release" else "refunded to the customer"
    for uid in (job["customer_id"], job["cleaner_id"]):
        await _notify_safe(
            db, uid, "marketplace_dispute_resolved", "Your dispute was resolved",
            f"Frontline reviewed \"{job['title']}\". The payment was {verdict}.", f"/fund/jobs/{job_id}", "View job",
        )
    return {"ok": True, "outcome": outcome}


async def admin_release_job(db: AsyncSession, job_id: UUID) -> dict:
    """Admin approval for a finished job whose customer has not confirmed in time (or whose
    payout failed and needs a retry). Pays the cleaner the same way the customer's confirm does."""
    job = await _load_for_update(db, job_id)
    if job["status"] != "completed":
        raise MarketplaceError("Only a job the cleaner marked complete can be released.", 409)
    await _release(db, job, "released")
    if job["cleaner_id"]:
        await _notify_safe(
            db, job["cleaner_id"], "marketplace_job_paid", "Payment released",
            f"\"{job['title']}\" was approved by Frontline. Your payout is on its way.", f"/fund/jobs/{job_id}", "View job",
        )
    return {"ok": True}


# --------------------------------------------------------------------- helpers


def _plain(row) -> dict:
    """RowMapping to a JSON-friendly dict (UUIDs and datetimes to strings, Decimals to floats)."""
    out: dict = {}
    for k, v in dict(row).items():
        if isinstance(v, UUID):
            out[k] = str(v)
        elif isinstance(v, datetime):
            out[k] = v.isoformat()
        elif hasattr(v, "quantize"):  # Decimal
            out[k] = float(v)
        elif k == "home_location":
            continue
        else:
            out[k] = v
    return out


async def _notify_admins(db: AsyncSession, kind: str, title: str, body: str, path: str, email: bool = True) -> None:
    """Tells every site admin about something that needs a human (disputes, stuck payments)."""
    try:
        ids = (await db.execute(text("SELECT id FROM profiles WHERE is_admin"))).scalars().all()
    except Exception:
        logger.exception("marketplace: admin lookup failed for %s", kind)
        return
    for uid in ids:
        await _notify_safe(db, uid, kind, title, body, path, "Open admin", email=email)


async def _notify_safe(
    db: AsyncSession, user_id: UUID | None, kind: str, title: str, body: str, path: str, cta: str, email: bool = True
) -> None:
    """Lifecycle notifications must never fail the action that triggered them."""
    if not user_id:
        return
    try:
        await _notify(db, user_id, kind, title, body, path, cta, email=email)
    except Exception:
        logger.exception("marketplace: notification %s failed", kind)


async def _notify(
    db: AsyncSession, user_id: UUID, kind: str, title: str, body: str, path: str, cta: str, email: bool = True
) -> None:
    """In-app notification plus email. Inserting into user_notifications also fires the push trigger
    (migration 062 -> send-push edge function), so link_url doubles as the push deep link."""
    from app.core.config import settings
    from app.services.email import render_cta_button, send_email, wrap_email_html

    await db.execute(
        text("INSERT INTO user_notifications (user_id, type, title, body, link_url) VALUES (:u, :t, :ti, :b, :l)"),
        {"u": user_id, "t": kind, "ti": title, "b": body, "l": path},
    )
    await db.commit()
    if not email:
        return
    address = (await db.execute(text("SELECT email FROM auth.users WHERE id = :u"), {"u": user_id})).scalar()
    if not address:
        return
    url = f"{settings.frontend_url}{path}"
    html = wrap_email_html(f"<h2 style=\"margin:0 0 12px\">{title}</h2><p>{body}</p><p>{render_cta_button(url, cta)}</p>")
    await send_email(db, to=[address], subject=title, html=html, kind=kind)


async def _notify_nearby_cleaners(db: AsyncSession, job_id: UUID, limit: int = 25) -> None:
    """Tell active cleaners who offer this service (or set no types, meaning any) and whose area covers the job."""
    rows = (
        await db.execute(
            text(
                """SELECT c.user_id, j.title FROM marketplace_jobs j
                   JOIN cleaner_profiles c ON c.status = 'active' AND c.user_id <> j.customer_id
                        AND (cardinality(c.services) = 0 OR j.job_type = ANY(c.services))
                        AND c.home_location IS NOT NULL AND j.location IS NOT NULL
                        AND ST_DWithin(c.home_location, j.location, c.service_radius_km * 1000)
                   WHERE j.id = :j AND NOT EXISTS (
                     SELECT 1 FROM marketplace_blocks b
                     WHERE (b.blocker_id = c.user_id AND b.blocked_id = j.customer_id)
                        OR (b.blocker_id = j.customer_id AND b.blocked_id = c.user_id))
                   ORDER BY ST_Distance(c.home_location, j.location) LIMIT :lim"""
            ),
            {"j": job_id, "lim": limit},
        )
    ).all()
    for user_id, title in rows:
        await _notify(
            db, user_id, "marketplace_job", "New job near you", f"\"{title}\" was just posted in your area.",
            f"/fund/jobs/{job_id}", "View job",
        )
