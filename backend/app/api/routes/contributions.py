import json
from uuid import UUID

import h3
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from pydantic import BaseModel, field_validator
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.database import get_db
from app.services.contribution_scoring import first_action_bonus_eligibility
from app.services.game_settings import get_game_settings
from app.services import planned_routes as planned

router = APIRouter(prefix="/contributions", tags=["contributions"])

BLOOM_THRESHOLDS = [0, 50, 200, 600, 1500]


def _bloom_stage(score: float) -> int:
    stage = 0
    for i, t in enumerate(BLOOM_THRESHOLDS):
        if score >= t:
            stage = i
    return stage


def _h3_boundary_wkt(h3_index: str) -> str:
    boundary = h3.cell_to_boundary(h3_index)  # [(lat, lng), ...]
    coords = [(lng, lat) for lat, lng in boundary]
    coords.append(coords[0])
    return "POLYGON((" + ", ".join(f"{x} {y}" for x, y in coords) + "))"


async def _get_or_create_h3_geo_unit(db: AsyncSession, lat: float, lng: float, resolution: int = 3) -> str:
    h3_index = h3.latlng_to_cell(lat, lng, resolution)

    geo_result = await db.execute(
        text("SELECT id::text FROM geo_units WHERE unit_type = 'h3_hex' AND unit_id = :h3_index"),
        {"h3_index": h3_index},
    )
    geo_row = geo_result.fetchone()
    if geo_row:
        return geo_row[0]

    wkt = _h3_boundary_wkt(h3_index)
    new_result = await db.execute(
        text("""
            INSERT INTO geo_units (unit_type, unit_id, geometry, display_name)
            VALUES ('h3_hex', :h3_index, ST_Multi(ST_GeomFromText(:wkt, 4326)), :h3_index)
            ON CONFLICT (unit_type, unit_id) DO UPDATE SET unit_id = EXCLUDED.unit_id
            RETURNING id::text
        """),
        {"h3_index": h3_index, "wkt": wkt},
    )
    return new_result.scalar()


class ContributionRequest(BaseModel):
    campaign_id: UUID
    user_id: UUID
    group_id: UUID | None = None
    contribution_type: str
    value: float | None = None
    photo_url: str | None = None
    photo_urls: list[str] | None = None
    latitude: float | None = None
    longitude: float | None = None
    notes: str | None = None
    small_bags: int | None = None
    large_bags: int | None = None
    pounds: float | None = None
    points_basis: str | None = None
    bag_type_counts: dict[str, int] | None = None
    countable_item_key: str | None = None
    countable_item_count: int | None = None
    resolve_report_id: UUID | None = None
    claimed_report_id: UUID | None = None
    cleanup_event_id: UUID | None = None
    team_event_id: UUID | None = None
    route: dict | None = None
    route_geo_unit_id: UUID | None = None
    route_photos: list[dict] | None = None
    from_solarpunk_redirect: bool = False

    @field_validator("small_bags", "large_bags", "pounds")
    @classmethod
    def _non_negative(cls, v: float | None) -> float | None:
        if v is not None and v < 0:
            raise ValueError("must be non-negative")
        return v

    @field_validator("pounds")
    @classmethod
    def _round_pounds(cls, v: float | None) -> float | None:
        # Rounding to a whole number before binding avoids asyncpg encoding a
        # non-terminating binary float into the NUMERIC metrics_pounds column
        # (e.g. 123.8 becomes 123.79999999999999715782905695999926515502929688).
        return round(v) if v is not None else None

    @field_validator("points_basis")
    @classmethod
    def _valid_basis(cls, v: str | None) -> str | None:
        if v is not None and v not in ("bags", "granular_bags", "pounds", "countable_item"):
            raise ValueError("points_basis must be one of: bags, granular_bags, pounds, countable_item")
        return v

    @field_validator("bag_type_counts")
    @classmethod
    def _valid_bag_type_counts(cls, v: dict[str, int] | None) -> dict[str, int] | None:
        if v is None:
            return v
        for count in v.values():
            if count < 0:
                raise ValueError("bag_type_counts values must be non-negative")
        return v

    @field_validator("countable_item_count")
    @classmethod
    def _valid_countable_item_count(cls, v: int | None) -> int | None:
        if v is not None and v < 0:
            raise ValueError("must be non-negative")
        return v

    @field_validator("route")
    @classmethod
    def _valid_linestring(cls, v: dict | None) -> dict | None:
        if v is None:
            return v
        if v.get("type") != "LineString":
            raise ValueError("route must be a GeoJSON LineString")
        coords = v.get("coordinates")
        if not isinstance(coords, list) or len(coords) < 2:
            raise ValueError("route must have at least 2 coordinates")
        return v

    @field_validator("route_photos")
    @classmethod
    def _valid_route_photos(cls, v: list[dict] | None) -> list[dict] | None:
        if v is None:
            return v
        for p in v:
            if not isinstance(p.get("url"), str) or not p["url"]:
                raise ValueError("each route photo needs a url")
            if not isinstance(p.get("lat"), (int, float)) or not isinstance(p.get("lng"), (int, float)):
                raise ValueError("each route photo needs numeric lat/lng")
        return v


@router.get("/points-basis-options")
async def get_points_basis_options(db: AsyncSession = Depends(get_db)):
    """Active bag_types + countable_item_types, for the self-log points-basis picker.

    See dev-docs/granular-bag-tracking-scoping-2026-09-02.md §3/§6.
    """
    bag_types_result = await db.execute(
        text("""
            SELECT key, label, size_class, point_value
            FROM bag_types WHERE active ORDER BY sort_order
        """)
    )
    countable_items_result = await db.execute(
        text("""
            SELECT key, label, unit_count, points_per_unit
            FROM countable_item_types WHERE active ORDER BY sort_order
        """)
    )
    return {
        "bag_types": [
            {"key": r.key, "label": r.label, "size_class": r.size_class, "point_value": float(r.point_value)}
            for r in bag_types_result.fetchall()
        ],
        "countable_item_types": [
            {"key": r.key, "label": r.label, "unit_count": r.unit_count, "points_per_unit": float(r.points_per_unit)}
            for r in countable_items_result.fetchall()
        ],
    }


@router.get("/nearby-hotspot")
async def get_nearby_hotspot(
    campaign_id: UUID,
    lat: float,
    lng: float,
    db: AsyncSession = Depends(get_db),
):
    """
    Find the closest open problem report within cleanup-claim range of the given point, if any.
    Used to offer the user a choice to claim it as resolved when logging a cleanup nearby.
    """
    settings = await get_game_settings(db)
    result = await db.execute(
        text("""
            SELECT
                pr.id::text,
                pr.severity,
                pr.reported_at,
                ST_Distance(pr.location, ST_SetSRID(ST_MakePoint(:lng, :lat), 4326)::geography) AS distance_m,
                gu.unit_type
            FROM problem_reports pr
            LEFT JOIN geo_units gu ON gu.id = pr.geo_unit_id
            WHERE pr.campaign_id = :campaign_id
              AND pr.status = 'open'
              AND ST_DWithin(
                  pr.location,
                  ST_SetSRID(ST_MakePoint(:lng, :lat), 4326)::geography,
                  CASE WHEN gu.unit_type = 'uk_postcode_district' THEN CAST(:threshold_uk AS double precision) ELSE CAST(:threshold_us AS double precision) END
              )
            ORDER BY distance_m ASC
            LIMIT 1
        """),
        {
            "campaign_id": str(campaign_id),
            "lat": lat,
            "lng": lng,
            "threshold_uk": settings.get("hotspot_proximity_meters_uk", 100.0),
            "threshold_us": settings.get("hotspot_proximity_meters_us", 91.44),
        },
    )
    row = result.fetchone()
    if not row:
        return {"nearby_report": None}
    return {
        "nearby_report": {
            "id": row[0],
            "severity": row[1],
            "reported_at": row[2].isoformat() if row[2] else None,
            "distance_m": round(float(row[3])),
            "unit_type": row[4],
        }
    }


@router.get("/first-action-bonus-eligibility")
async def get_first_action_bonus_eligibility(
    user_id: UUID,
    db: AsyncSession = Depends(get_db),
):
    """
    Preview whether a user still qualifies for the new-user first-action bonuses, so the
    frontend can advertise them before the user acts (rather than only revealing them after
    the fact). See migrations 097_first_action_bonus_points.sql and
    098_first_action_bonus_claimed_columns.sql.
    """
    settings = await get_game_settings(db)
    first_cleanup_eligible, first_checkin_eligible = await first_action_bonus_eligibility(db, user_id=user_id)
    return {
        "first_cleanup_bonus_eligible": first_cleanup_eligible,
        "first_cleanup_bonus_value": settings.get("first_cleanup_bonus_value", 10),
        "first_checkin_bonus_eligible": first_checkin_eligible,
        "first_checkin_bonus_extra_value": settings.get("cleanup_event_checkin_value", 5),
    }


def _parse_uuid_list(raw: str, limit: int = 100) -> list[str]:
    ids = []
    for part in raw.split(",")[:limit]:
        try:
            ids.append(str(UUID(part.strip())))
        except ValueError:
            continue
    return ids


@router.get("/activity-locations")
async def get_activity_locations(ids: str = "", report_ids: str = "", db: AsyncSession = Depends(get_db)):
    """Map positions for activity cards. Items without any known location are omitted."""
    items = []

    contribution_ids = _parse_uuid_list(ids)
    if contribution_ids:
        rows = (
            await db.execute(
                text("""
                    SELECT c.id, c.value, c.submitted_at, c.photo_url, c.cleanup_event_id,
                           COALESCE(p.display_name, p.username) AS contributor_name,
                           ST_Y(spot.point) AS latitude, ST_X(spot.point) AS longitude
                    FROM contributions c
                    LEFT JOIN cleanups cl ON cl.id = c.cleanup_id
                    LEFT JOIN cleanups ev ON ev.id = c.cleanup_event_id
                    LEFT JOIN profiles p ON p.id = c.user_id
                    CROSS JOIN LATERAL (
                        SELECT COALESCE(
                            c.location::geometry,
                            cl.location::geometry,
                            ST_LineInterpolatePoint(cl.route::geometry, 0.5),
                            ev.location::geometry,
                            ST_LineInterpolatePoint(ev.route::geometry, 0.5)
                        ) AS point
                    ) spot
                    WHERE c.id = ANY(CAST(:ids AS uuid[])) AND spot.point IS NOT NULL
                """),
                {"ids": contribution_ids},
            )
        ).fetchall()
        items += [
            {
                "id": str(r.id),
                "kind": "contribution",
                "latitude": r.latitude,
                "longitude": r.longitude,
                "submitted_at": r.submitted_at.isoformat() if r.submitted_at else None,
                "photo_url": r.photo_url,
                "value": r.value,
                "cleanup_event_id": str(r.cleanup_event_id) if r.cleanup_event_id else None,
                "contributor_name": r.contributor_name,
            }
            for r in rows
        ]

    problem_ids = _parse_uuid_list(report_ids)
    if problem_ids:
        rows = (
            await db.execute(
                text("""
                    SELECT id, severity, reported_at, image_urls,
                           ST_Y(location::geometry) AS latitude, ST_X(location::geometry) AS longitude
                    FROM problem_reports
                    WHERE id = ANY(CAST(:ids AS uuid[]))
                """),
                {"ids": problem_ids},
            )
        ).fetchall()
        items += [
            {
                "id": str(r.id),
                "kind": "report",
                "latitude": r.latitude,
                "longitude": r.longitude,
                "submitted_at": r.reported_at.isoformat() if r.reported_at else None,
                "photo_url": r.image_urls[0] if r.image_urls else None,
                "severity": r.severity,
            }
            for r in rows
        ]

    return {"items": items}


@router.post("/submit")
async def submit_contribution(
    payload: ContributionRequest,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
):
    """
    Full contribution submission: inserts the contribution row, assigns it to a geo_unit,
    and upserts territory_claims. For h3_hex campaigns uses H3 math instead of PostGIS
    point-in-polygon. Called directly from the frontend.
    """
    from app.api.routes.events import _evaluate_triggers
    from app.services.contribution_scoring import (
        claim_first_cleanup_bonus,
        record_contribution,
        resolve_bag_types,
        rollup_bag_types_to_legacy_counts,
    )

    settings = await get_game_settings(db)
    has_location = payload.latitude is not None and payload.longitude is not None
    geo_unit_id = None
    location_verified = False

    # Verify campaign is active and get its geo_unit type
    camp_result = await db.execute(
        text("SELECT geo_unit, status FROM campaigns WHERE id = :campaign_id"),
        {"campaign_id": str(payload.campaign_id)},
    )
    camp_row = camp_result.fetchone()
    if not camp_row:
        raise HTTPException(status_code=404, detail="Campaign not found")
    if camp_row[1] != "active":
        raise HTTPException(status_code=403, detail="Campaign is not accepting contributions")
    campaign_geo_unit = camp_row[0]

    event_logging_mode = None
    if payload.cleanup_event_id:
        event_result = await db.execute(
            text("""
                SELECT logging_mode FROM cleanups
                WHERE id = :id AND campaign_id = :campaign_id AND is_group_event = true
            """),
            {"id": str(payload.cleanup_event_id), "campaign_id": str(payload.campaign_id)},
        )
        event_row = event_result.fetchone()
        if not event_row:
            raise HTTPException(status_code=404, detail="Cleanup event not found")
        event_logging_mode = event_row.logging_mode

    team_event_team_id = None
    effective_team_event_id = payload.team_event_id
    team_event_excluded_reason = None
    if payload.team_event_id:
        team_event_result = await db.execute(
            text("SELECT status, requires_photo FROM team_events WHERE id = :id"),
            {"id": str(payload.team_event_id)},
        )
        team_event_row = team_event_result.fetchone()
        if not team_event_row:
            raise HTTPException(status_code=404, detail="Team event not found")
        if team_event_row.status != "active":
            raise HTTPException(status_code=403, detail="This event is not currently active")

        participant_result = await db.execute(
            text("""
                SELECT tep.team_id, tet.geo_unit_ids
                FROM team_event_participants tep
                JOIN team_event_teams tet ON tet.id = tep.team_id
                WHERE tep.team_event_id = :event_id AND tep.user_id = :user_id
            """),
            {
                "event_id": str(payload.team_event_id),
                "user_id": str(payload.user_id),
            },
        )
        participant_row = participant_result.fetchone()
        if not participant_row:
            raise HTTPException(status_code=403, detail="You are not opted into this event")
        team_event_team_id = str(participant_row.team_id)
        team_geo_unit_ids = list(participant_row.geo_unit_ids) if participant_row.geo_unit_ids else []

        # Soft-skip when the team has no boundary polygon(s) loaded yet (Phase 3
        # city-limits geo data) — event still runs on active + membership alone.
        #
        # When a boundary IS set and the submission falls outside every assigned
        # area, we don't reject the submission (an "automatic" event silently
        # attaches team_event_id to every cleanup a member logs while it's active,
        # including ones that have nothing to do with the event) — we just drop
        # the event attribution and let it go through as a normal, unattributed
        # contribution. The caller is told why via team_event_excluded_reason.
        if team_geo_unit_ids and has_location:
            boundary_check = await db.execute(
                text("""
                    SELECT bool_or(ST_Contains(geometry, ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)))
                    FROM geo_units WHERE id = ANY(CAST(:geo_unit_ids AS uuid[]))
                """),
                {"lon": payload.longitude, "lat": payload.latitude, "geo_unit_ids": team_geo_unit_ids},
            )
            if not boundary_check.scalar():
                team_event_team_id = None
                effective_team_event_id = None
                team_event_excluded_reason = "outside_team_area"

        if (
            effective_team_event_id
            and team_event_row.requires_photo
            and not (payload.photo_url or payload.photo_urls)
        ):
            raise HTTPException(status_code=400, detail="This event requires a photo with every submission")

    if payload.route_photos and not payload.route:
        raise HTTPException(status_code=400, detail="route_photos requires a route")

    if payload.route:
        if not payload.route_geo_unit_id:
            raise HTTPException(status_code=400, detail="route_geo_unit_id is required when submitting a route")

        intersecting = await db.execute(
            text("""
                SELECT id FROM geo_units
                WHERE unit_type = ANY(:geo_unit)
                  AND ST_Intersects(geometry, ST_GeomFromGeoJSON(:route))
            """),
            {"geo_unit": campaign_geo_unit or ["zip"], "route": json.dumps(payload.route)},
        )
        intersecting_ids = {str(row[0]) for row in intersecting.fetchall()}
        if str(payload.route_geo_unit_id) not in intersecting_ids:
            raise HTTPException(status_code=400, detail="route_geo_unit_id does not intersect the submitted route")

        geo_unit_id = str(payload.route_geo_unit_id)
        location_verified = True

    elif has_location:
        if campaign_geo_unit and "h3_hex" in campaign_geo_unit:
            geo_unit_id = await _get_or_create_h3_geo_unit(db, payload.latitude, payload.longitude)
            location_verified = True

        else:
            geo_result = await db.execute(
                text("""
                    SELECT id FROM geo_units
                    WHERE ST_Contains(geometry, ST_SetSRID(ST_MakePoint(:lon, :lat), 4326))
                    AND unit_type = ANY(:geo_unit)
                    LIMIT 1
                """),
                {"lon": payload.longitude, "lat": payload.latitude, "geo_unit": campaign_geo_unit},
            )
            geo_unit_row = geo_result.fetchone()
            geo_unit_id = str(geo_unit_row[0]) if geo_unit_row else None

            if geo_unit_id:
                prox = await db.execute(
                    text("""
                        SELECT ST_DWithin(
                            geography(ST_Centroid(geometry)),
                            ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::geography,
                            5000
                        ) FROM geo_units WHERE id = :geo_unit_id
                    """),
                    {"lon": payload.longitude, "lat": payload.latitude, "geo_unit_id": geo_unit_id},
                )
                location_verified = bool(prox.scalar())

    primary_photo_url = payload.photo_url or (payload.photo_urls[0] if payload.photo_urls else None)
    cleanup_image_urls = payload.photo_urls if payload.photo_urls else ([payload.photo_url] if payload.photo_url else [])

    # Points-basis choice (individual self-log only): "bags" is today's default and
    # keeps its no-photo-required behavior; the other 3 bases are opt-in detail that
    # requires a photo, since they're harder to spot-check than a plain bag count.
    # See dev-docs/granular-bag-tracking-scoping-2026-09-02.md §3.
    basis = payload.points_basis or "bags"
    if (
        payload.contribution_type == "cleanup"
        and basis != "bags"
        and not (payload.photo_url or payload.photo_urls)
    ):
        raise HTTPException(status_code=400, detail="A photo is required for this points basis")

    metrics_small_bags = payload.small_bags
    metrics_large_bags = payload.large_bags
    metrics_detail: dict | None = None
    if basis == "granular_bags":
        if not payload.bag_type_counts:
            raise HTTPException(status_code=400, detail="bag_type_counts is required for the granular_bags basis")
        bag_type_lookup = await resolve_bag_types(db, list(payload.bag_type_counts.keys()))
        metrics_small_bags, metrics_large_bags = rollup_bag_types_to_legacy_counts(payload.bag_type_counts, bag_type_lookup)
        metrics_detail = {"basis": basis, "bag_types": payload.bag_type_counts}
    elif basis == "pounds":
        if payload.pounds is None:
            raise HTTPException(status_code=400, detail="pounds is required for the pounds basis")
        metrics_detail = {"basis": basis, "pounds": payload.pounds}
    elif basis == "countable_item":
        if not payload.countable_item_key or payload.countable_item_count is None:
            raise HTTPException(
                status_code=400, detail="countable_item_key and countable_item_count are required for the countable_item basis"
            )
        metrics_detail = {"basis": basis, "countable_items": {payload.countable_item_key: payload.countable_item_count}}

    cleanup_id = None
    if payload.contribution_type == "cleanup":
        cleanup_result = await db.execute(
            text("""
                INSERT INTO cleanups
                    (campaign_id, geo_unit_id, location, route, route_photos, status, image_urls,
                     metrics_small_bags, metrics_large_bags, metrics_pounds, metrics_detail,
                     submitted_by_user_id, attended_user_ids)
                VALUES
                    (:campaign_id, :geo_unit_id,
                     CASE WHEN CAST(:lon AS double precision) IS NOT NULL AND CAST(:lat AS double precision) IS NOT NULL
                          THEN ST_SetSRID(ST_MakePoint(CAST(:lon AS double precision), CAST(:lat AS double precision)), 4326)::geography
                          ELSE NULL END,
                     CASE WHEN CAST(:route AS text) IS NOT NULL
                          THEN ST_GeomFromGeoJSON(CAST(:route AS text))::geography
                          ELSE NULL END,
                     CASE WHEN CAST(:route_photos AS text) IS NOT NULL
                          THEN CAST(:route_photos AS jsonb)
                          ELSE NULL END,
                     'completed', :image_urls, :metrics_small_bags, :metrics_large_bags, :metrics_pounds,
                     CASE WHEN CAST(:metrics_detail AS text) IS NOT NULL
                          THEN CAST(:metrics_detail AS jsonb)
                          ELSE NULL END,
                     :user_id, ARRAY[:user_id]::uuid[])
                RETURNING id
            """),
            {
                "campaign_id": str(payload.campaign_id),
                "geo_unit_id": geo_unit_id,
                "lon": payload.longitude,
                "lat": payload.latitude,
                "route": json.dumps(payload.route) if payload.route else None,
                "route_photos": json.dumps(payload.route_photos) if payload.route_photos else None,
                "image_urls": cleanup_image_urls,
                "metrics_small_bags": metrics_small_bags,
                "metrics_large_bags": metrics_large_bags,
                "metrics_pounds": payload.pounds,
                "metrics_detail": json.dumps(metrics_detail) if metrics_detail else None,
                "user_id": str(payload.user_id),
            },
        )
        cleanup_id = str(cleanup_result.scalar())

    # Hotspot claiming is opt-in: the user must explicitly choose to resolve a specific
    # report (surfaced via GET /nearby-hotspot), and we re-verify proximity server-side
    # rather than trusting the client's distance calculation.
    hotspot_cleared = False
    if payload.contribution_type == "cleanup" and payload.resolve_report_id and has_location:
        resolved_report = await db.execute(
            text("""
                UPDATE problem_reports
                SET status = 'addressed',
                    resolved_by_cleanup_id = :cleanup_id,
                    resolved_by_user_id = :user_id,
                    resolved_at = NOW()
                WHERE id = :report_id
                  AND campaign_id = :campaign_id
                  AND status = 'open'
                  AND ST_DWithin(
                      location,
                      ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::geography,
                      CASE WHEN (SELECT unit_type FROM geo_units WHERE id = problem_reports.geo_unit_id) = 'uk_postcode_district'
                           THEN CAST(:threshold_uk AS double precision) ELSE CAST(:threshold_us AS double precision) END
                  )
                RETURNING geo_unit_id
            """),
            {
                "cleanup_id": cleanup_id,
                "user_id": str(payload.user_id),
                "report_id": str(payload.resolve_report_id),
                "campaign_id": str(payload.campaign_id),
                "lon": payload.longitude,
                "lat": payload.latitude,
                "threshold_uk": settings.get("hotspot_proximity_meters_uk", 100.0),
                "threshold_us": settings.get("hotspot_proximity_meters_us", 91.44),
            },
        )
        resolved_row = resolved_report.fetchone()

        if resolved_row:
            hotspot_cleared = True
            report_geo_unit_id = resolved_row[0]

            # If that was the last open report in the geo unit, the boss spawn it fed is defeated too.
            remaining_open = await db.execute(
                text("SELECT 1 FROM problem_reports WHERE geo_unit_id = :geo_unit_id AND status = 'open' LIMIT 1"),
                {"geo_unit_id": report_geo_unit_id},
            )
            if not remaining_open.fetchone():
                await db.execute(
                    text("""
                        UPDATE campaign_events
                        SET status = 'resolved',
                            resolved_at = NOW()
                        WHERE campaign_id = :campaign_id
                          AND geo_unit_id = :geo_unit_id
                          AND event_type = 'boss_spawn'
                          AND status = 'active'
                    """),
                    {"campaign_id": str(payload.campaign_id), "geo_unit_id": report_geo_unit_id},
                )

            # A bonus spot's source report may be resolved without the resolving
            # contribution having landed inside radius_m (e.g. claimed from just
            # outside it) - clear the bonus spot too so it doesn't sit active with
            # nothing left to find.
            await db.execute(
                text("""
                    UPDATE campaign_events
                    SET status = 'resolved',
                        resolved_at = NOW()
                    WHERE campaign_id = :campaign_id
                      AND source_problem_report_id = :report_id
                      AND event_type = 'bonus_spot'
                      AND status = 'active'
                """),
                {"campaign_id": str(payload.campaign_id), "report_id": str(payload.resolve_report_id)},
            )

    # Challenge-mode completion: the report was already resolved by POST
    # /problem-reports/{id}/claim/after-photo (which verified the claim/timers); this just
    # links the resulting cleanup contribution to it and applies the challenge bonus.
    challenge_bonus_applied = False
    if payload.contribution_type == "cleanup" and payload.claimed_report_id:
        claimed_report = await db.execute(
            text("""
                UPDATE problem_reports
                SET resolved_by_cleanup_id = :cleanup_id
                WHERE id = :report_id
                  AND campaign_id = :campaign_id
                  AND status = 'addressed'
                  AND resolved_by_user_id = :user_id
                  AND resolved_by_cleanup_id IS NULL
                RETURNING geo_unit_id
            """),
            {
                "cleanup_id": cleanup_id,
                "report_id": str(payload.claimed_report_id),
                "campaign_id": str(payload.campaign_id),
                "user_id": str(payload.user_id),
            },
        )
        if claimed_report.fetchone():
            hotspot_cleared = True
            challenge_bonus_applied = True

    # Atomically claims profiles.first_cleanup_bonus_claimed_at, so it's the single source
    # of truth for whether this call gets the bonus even under concurrent submissions.
    is_first_cleanup = payload.contribution_type == "cleanup" and await claim_first_cleanup_bonus(
        db, user_id=payload.user_id
    )

    recorded = await record_contribution(
        db,
        user_id=payload.user_id,
        campaign_id=payload.campaign_id,
        group_id=payload.group_id,
        geo_unit_id=geo_unit_id,
        cleanup_id=cleanup_id,
        contribution_type=payload.contribution_type,
        value=payload.value,
        small_bags=metrics_small_bags,
        large_bags=metrics_large_bags,
        metrics_detail=metrics_detail,
        photo_url=primary_photo_url,
        latitude=payload.latitude,
        longitude=payload.longitude,
        notes=payload.notes,
        location_verified=location_verified,
        apply_multiplier=payload.cleanup_event_id is None and effective_team_event_id is None,
        challenge_multiplier=settings.get("claim_challenge_multiplier", 2.5) if challenge_bonus_applied else 1.0,
        cleanup_event_id=str(payload.cleanup_event_id) if payload.cleanup_event_id else None,
        team_event_id=str(effective_team_event_id) if effective_team_event_id else None,
        team_event_team_id=team_event_team_id,
    )

    if recorded.bonus_spot_event_id:
        # First contribution to land inside the bonus spot's radius claims it -
        # single-claim "jackpot" semantics, same as a boss_spawn resolving once
        # its last report clears.
        await db.execute(
            text("""
                UPDATE campaign_events
                SET status = 'resolved',
                    resolved_at = NOW()
                WHERE id = :id AND status = 'active'
            """),
            {"id": recorded.bonus_spot_event_id},
        )

    if payload.cleanup_event_id:
        # Self-log attendance: an RSVP row is "attended" once it has a linked
        # contribution, regardless of whether the user RSVP'd or checked in first.
        #
        # For an organizer_total (team-log) event, attendees aren't expected to log their
        # own bags/pounds — the only individual submission they'd make here is a tracked
        # route (optionally with photos), carrying no metrics. That shouldn't claim
        # contribution_id: log_team_total's eligible-pool query treats a non-NULL
        # contribution_id as "already credited by team total, skip on next split," and its
        # wipe step only clears rows it created itself (cleanup_id IS NULL). A metrics-free
        # route submission would set a non-NULL contribution_id the wipe never reaches,
        # permanently excluding that attendee from every future team-total split.
        has_metrics = bool(payload.small_bags or payload.large_bags or payload.pounds)
        claims_contribution_id = event_logging_mode != "organizer_total" or has_metrics
        await db.execute(
            text("""
                INSERT INTO cleanup_rsvps (cleanup_id, user_id, status, checked_in_at, contribution_id)
                VALUES (:cleanup_id, :user_id, 'going', NOW(), :contribution_id)
                ON CONFLICT (cleanup_id, user_id) DO UPDATE SET
                    checked_in_at = COALESCE(cleanup_rsvps.checked_in_at, EXCLUDED.checked_in_at),
                    contribution_id = CASE WHEN :claims_contribution_id
                        THEN EXCLUDED.contribution_id ELSE cleanup_rsvps.contribution_id END,
                    updated_at = NOW()
            """),
            {
                "cleanup_id": str(payload.cleanup_event_id),
                "user_id": str(payload.user_id),
                "contribution_id": recorded.contribution_id if claims_contribution_id else None,
                "claims_contribution_id": claims_contribution_id,
            },
        )
        await planned.place_on_checkin(db, payload.cleanup_event_id, payload.user_id)

    # New-user hook: a one-time fixed bonus on a user's first-ever individually-logged
    # cleanup (any campaign), awarded as its own side-credit contribution so it shows
    # separately in activity history without touching the bag/pound points math on the
    # real 'cleanup' row. See migration 097_first_action_bonus_points.sql.
    first_cleanup_bonus_points = settings.get("first_cleanup_bonus_value", 10) if is_first_cleanup else 0
    if is_first_cleanup:
        await record_contribution(
            db,
            user_id=payload.user_id,
            campaign_id=payload.campaign_id,
            group_id=payload.group_id,
            geo_unit_id=None,
            cleanup_id=None,
            contribution_type="first_cleanup_bonus",
            value=first_cleanup_bonus_points,
            apply_multiplier=False,
        )

    # Only the Solarpunk -> Trash War redirect (`ref=solarpunk`) earns this hex credit, and
    # only for an individually-logged cleanup — not group/team-total logs (a different entry
    # point entirely; see contribution_scoring.record_contribution's docstring) and not the
    # claim-a-report timed challenge. It uses a dedicated contribution_type so it still bumps
    # the hex's bloom score (territory_claims.total_value) and shows in activity history, but
    # contributes 0 lifetime/spendable points (see contribution_points() in migration 051) —
    # the user's points/spendable already come entirely from the Trash War cleanup itself.
    solarpunk_credit_id = None
    if (
        payload.contribution_type == "cleanup"
        and has_location
        and payload.from_solarpunk_redirect
        and payload.cleanup_event_id is None
        and payload.claimed_report_id is None
    ):
        solarpunk_result = await db.execute(
            text("SELECT id FROM campaigns WHERE slug = 'solarpunk' AND status = 'active'")
        )
        solarpunk_row = solarpunk_result.fetchone()
        if solarpunk_row:
            solarpunk_credit_id = solarpunk_row[0]
            solarpunk_geo_unit_id = await _get_or_create_h3_geo_unit(db, payload.latitude, payload.longitude)

            await record_contribution(
                db,
                user_id=payload.user_id,
                campaign_id=solarpunk_credit_id,
                group_id=payload.group_id,
                geo_unit_id=solarpunk_geo_unit_id,
                cleanup_id=None,
                contribution_type="solarpunk_hex_credit",
                value=settings.get("trash_war_solarpunk_credit", 8),
                latitude=payload.latitude,
                longitude=payload.longitude,
                notes="trash_war_cleanup_credit",
                location_verified=True,
                apply_multiplier=False,
            )

    await db.commit()

    background_tasks.add_task(_evaluate_triggers, payload.campaign_id)
    if solarpunk_credit_id:
        background_tasks.add_task(_evaluate_triggers, solarpunk_credit_id)

    return {
        "geo_unit_id": geo_unit_id,
        "location_verified": location_verified,
        "claimed_territory": geo_unit_id is not None,
        "hotspot_cleared": hotspot_cleared,
        "cleanup_id": cleanup_id,
        "contribution_id": recorded.contribution_id,
        "team_event_excluded_reason": team_event_excluded_reason,
        "first_cleanup_bonus_points": first_cleanup_bonus_points or None,
    }


@router.get("/{campaign_id}/hex-bloom")
async def get_hex_bloom(campaign_id: UUID, db: AsyncSession = Depends(get_db)):
    """Return all bloomed H3 hexes for a hex_bloom campaign with stage data."""
    result = await db.execute(
        text("""
            SELECT
                tc.geo_unit_id::text,
                gu.unit_id AS h3_index,
                tc.total_value AS bloom_score,
                gu.seed_source
            FROM territory_claims tc
            JOIN geo_units gu ON gu.id = tc.geo_unit_id
            WHERE tc.campaign_id = :campaign_id
              AND gu.unit_type = 'h3_hex'
            ORDER BY tc.total_value DESC
        """),
        {"campaign_id": str(campaign_id)},
    )
    rows = result.fetchall()
    return [
        {
            "geo_unit_id": row.geo_unit_id,
            "h3_index": row.h3_index,
            "bloom_score": float(row.bloom_score or 0),
            "bloom_stage": _bloom_stage(float(row.bloom_score or 0)),
            "seed_source": row.seed_source,
        }
        for row in rows
    ]


@router.get("/{campaign_id}/hex/{h3_index}/photos")
async def get_hex_photos(campaign_id: UUID, h3_index: str, db: AsyncSession = Depends(get_db)):
    """Return recent contributions with photos for a specific H3 hex in a campaign."""
    result = await db.execute(
        text("""
            SELECT c.id, c.photo_url, c.submitted_at, p.display_name, p.username
            FROM contributions c
            LEFT JOIN profiles p ON p.id = c.user_id
            WHERE c.campaign_id = :campaign_id
              AND c.photo_url IS NOT NULL
              AND c.geo_unit_id = (
                  SELECT id FROM geo_units
                  WHERE unit_type = 'h3_hex' AND unit_id = :h3_index
                  LIMIT 1
              )
            ORDER BY c.submitted_at DESC
            LIMIT 20
        """),
        {"campaign_id": str(campaign_id), "h3_index": h3_index},
    )
    rows = result.fetchall()
    return [
        {
            "contribution_id": str(row.id),
            "photo_url": row.photo_url,
            "submitted_at": row.submitted_at.isoformat() if row.submitted_at else None,
            "display_name": row.display_name,
            "username": row.username,
        }
        for row in rows
    ]


@router.get("/{campaign_id}/locations")
async def get_contribution_locations(campaign_id: UUID, db: AsyncSession = Depends(get_db)):
    result = await db.execute(
        text("""
            SELECT
                c.id::text,
                c.user_id::text,
                c.value,
                c.photo_url,
                c.submitted_at,
                c.cleanup_event_id::text,
                c.cleanup_event_id IS NOT NULL AS is_group_event,
                ST_Y(c.location::geometry) AS latitude,
                ST_X(c.location::geometry) AS longitude,
                COALESCE(p.display_name, p.username) AS contributor_name
            FROM contributions c
            LEFT JOIN profiles p ON p.id = c.user_id
            WHERE c.campaign_id = :campaign_id
              AND c.location IS NOT NULL
            ORDER BY c.submitted_at DESC
            LIMIT 1000
        """),
        {"campaign_id": str(campaign_id)},
    )
    rows = result.fetchall()
    return [
        {
            "id": row.id,
            "user_id": row.user_id,
            "value": row.value,
            "photo_url": row.photo_url,
            "submitted_at": row.submitted_at.isoformat() if row.submitted_at else None,
            "is_group_event": row.is_group_event,
            "cleanup_event_id": row.cleanup_event_id,
            "latitude": float(row.latitude),
            "longitude": float(row.longitude),
            "contributor_name": row.contributor_name,
        }
        for row in rows
        if row.latitude is not None and row.longitude is not None
    ]


@router.get("/{campaign_id}/data-bbox")
async def get_campaign_data_bbox(campaign_id: UUID, db: AsyncSession = Depends(get_db)):
    """Per-category bounding boxes of this campaign's actual activity — used by the map's
    "zoom to data extent" button. Broken out by category (rather than one combined box) so
    the frontend can union only the categories whose layers are currently toggled on, instead
    of always zooming to everything. Deliberately distinct from the choropleth's initial US/UK
    camera bounds, which cover the full geo-unit coverage area rather than where contributions
    have actually happened."""
    rows = (
        await db.execute(
            text("""
                SELECT
                    category,
                    ST_XMin(ext) AS min_lng, ST_YMin(ext) AS min_lat,
                    ST_XMax(ext) AS max_lng, ST_YMax(ext) AS max_lat
                FROM (
                    SELECT category, ST_Extent(geom) AS ext FROM (
                        SELECT 'contributions' AS category, location::geometry AS geom FROM contributions
                        WHERE campaign_id = :campaign_id AND location IS NOT NULL
                        UNION ALL
                        SELECT 'contributions', location::geometry FROM cleanups
                        WHERE campaign_id = :campaign_id AND location IS NOT NULL
                        UNION ALL
                        SELECT 'routes', route::geometry FROM cleanups
                        WHERE campaign_id = :campaign_id AND route IS NOT NULL
                        UNION ALL
                        SELECT 'routes', pr.route::geometry
                        FROM cleanup_event_planned_routes pr
                        JOIN cleanups c ON c.id = pr.cleanup_id
                        WHERE c.campaign_id = :campaign_id
                        UNION ALL
                        SELECT 'reports', location::geometry FROM problem_reports
                        WHERE campaign_id = :campaign_id
                        UNION ALL
                        SELECT 'events', location::geometry FROM campaign_events
                        WHERE campaign_id = :campaign_id AND location IS NOT NULL
                    ) pts
                    GROUP BY category
                ) e
            """),
            {"campaign_id": str(campaign_id)},
        )
    ).fetchall()
    bboxes: dict[str, list[float] | None] = {
        "contributions": None,
        "routes": None,
        "reports": None,
        "events": None,
    }
    for row in rows:
        if row.min_lng is not None:
            bboxes[row.category] = [row.min_lng, row.min_lat, row.max_lng, row.max_lat]
    return {"bboxes": bboxes}


@router.get("/{campaign_id}/geo-unit-at")
async def get_geo_unit_at_point(
    campaign_id: UUID,
    lat: float,
    lng: float,
    db: AsyncSession = Depends(get_db),
):
    # Determine campaign geo_unit type
    camp_result = await db.execute(
        text("SELECT geo_unit FROM campaigns WHERE id = :campaign_id"),
        {"campaign_id": str(campaign_id)},
    )
    camp_row = camp_result.fetchone()
    campaign_geo_unit = camp_row[0] if camp_row and camp_row[0] else ["zip"]

    if "h3_hex" in campaign_geo_unit:
        h3_index = h3.latlng_to_cell(lat, lng, 3)
        result = await db.execute(
            text("SELECT id::text FROM geo_units WHERE unit_type = 'h3_hex' AND unit_id = :h3_index"),
            {"h3_index": h3_index},
        )
        row = result.fetchone()
        return {"geo_unit_id": row[0] if row else h3_index, "display_name": h3_index}

    result = await db.execute(
        text("""
            SELECT id::text, display_name
            FROM geo_units
            WHERE unit_type = ANY(:geo_unit)
              AND ST_Contains(geometry, ST_SetSRID(ST_MakePoint(:lng, :lat), 4326))
            LIMIT 1
        """),
        {"geo_unit": campaign_geo_unit, "lat": lat, "lng": lng},
    )
    row = result.fetchone()
    if not row:
        return {"geo_unit_id": None, "display_name": None}
    return {"geo_unit_id": row[0], "display_name": row[1]}


@router.delete("/{contribution_id}")
async def delete_contribution(contribution_id: UUID, user_id: UUID, db: AsyncSession = Depends(get_db)):
    """Delete a user's own contribution and recalculate territory scores from remaining contributions."""
    result = await db.execute(
        text("SELECT campaign_id, geo_unit_id, user_id, cleanup_id FROM contributions WHERE id = :id"),
        {"id": str(contribution_id)},
    )
    row = result.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Contribution not found")

    campaign_id, geo_unit_id, owner_id, cleanup_id = row

    if str(owner_id) != str(user_id):
        raise HTTPException(status_code=403, detail="Not authorized")

    await db.execute(
        text("DELETE FROM contributions WHERE id = :id"),
        {"id": str(contribution_id)},
    )

    if cleanup_id:
        # Each cleanup-type contribution creates its own dedicated cleanups row
        # (see submit_contribution), so it's safe to delete it here rather than
        # leaving it orphaned. problem_reports.resolved_by_cleanup_id and
        # cleanup_rsvps.contribution_id are both ON DELETE SET NULL, so those
        # related rows survive with their link cleared.
        await db.execute(
            text("DELETE FROM cleanups WHERE id = :cleanup_id"),
            {"cleanup_id": str(cleanup_id)},
        )

    total: float | None = None
    if geo_unit_id:
        new_total = await db.execute(
            text("""
                SELECT COALESCE(SUM(value), 0)
                FROM contributions
                WHERE campaign_id = :campaign_id AND geo_unit_id = :geo_unit_id
            """),
            {"campaign_id": str(campaign_id), "geo_unit_id": str(geo_unit_id)},
        )
        total = float(new_total.scalar())

        if total == 0:
            await db.execute(
                text("""
                    DELETE FROM territory_claims
                    WHERE campaign_id = :campaign_id AND geo_unit_id = :geo_unit_id
                """),
                {"campaign_id": str(campaign_id), "geo_unit_id": str(geo_unit_id)},
            )
        else:
            await db.execute(
                text("""
                    WITH top_group AS (
                        SELECT group_id FROM contributions
                        WHERE campaign_id = :campaign_id AND geo_unit_id = :geo_unit_id
                          AND group_id IS NOT NULL
                        GROUP BY group_id ORDER BY SUM(value) DESC LIMIT 1
                    ),
                    top_user AS (
                        SELECT user_id FROM contributions
                        WHERE campaign_id = :campaign_id AND geo_unit_id = :geo_unit_id
                        GROUP BY user_id ORDER BY SUM(value) DESC LIMIT 1
                    )
                    UPDATE territory_claims SET
                        total_value = :total,
                        claimed_by_group = (SELECT group_id FROM top_group),
                        claimed_by_user  = (SELECT user_id  FROM top_user),
                        updated_at = NOW()
                    WHERE campaign_id = :campaign_id AND geo_unit_id = :geo_unit_id
                """),
                {
                    "campaign_id": str(campaign_id),
                    "geo_unit_id": str(geo_unit_id),
                    "total": total,
                },
            )

    await db.commit()
    return {"deleted": True, "new_bloom_score": total}


@router.post("/process")
async def process_contribution(payload: ContributionRequest, db: AsyncSession = Depends(get_db)):
    """
    Assigns the contribution to the correct geo_unit via point-in-polygon,
    then upserts territory_claims. Called by the Next.js server after the
    contribution row is already inserted via Supabase PostgREST.
    """
    result = await db.execute(
        text("""
            SELECT id FROM geo_units
            WHERE ST_Contains(geometry, ST_SetSRID(ST_MakePoint(:lon, :lat), 4326))
            AND unit_type = ANY(SELECT unnest(geo_unit) FROM campaigns WHERE id = :campaign_id)
            LIMIT 1
        """),
        {"lon": payload.longitude, "lat": payload.latitude, "campaign_id": str(payload.campaign_id)},
    )
    geo_unit_row = result.fetchone()

    if not geo_unit_row:
        raise HTTPException(status_code=422, detail="Location does not fall within any campaign geo unit")

    geo_unit_id = geo_unit_row[0]
    settings = await get_game_settings(db)

    proximity_check = await db.execute(
        text("""
            SELECT ST_DWithin(
                geography(ST_Centroid(geometry)),
                ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::geography,
                5000
            ) FROM geo_units WHERE id = :geo_unit_id
        """),
        {"lon": payload.longitude, "lat": payload.latitude, "geo_unit_id": str(geo_unit_id)},
    )
    within_range = proximity_check.scalar()

    claimed_by_group = str(payload.group_id) if payload.group_id else None
    await db.execute(
        text("""
            INSERT INTO territory_claims (campaign_id, geo_unit_id, claimed_by_user, claimed_by_group, total_value, last_contribution_at)
            VALUES (:campaign_id, :geo_unit_id, :user_id, :group_id, :value, NOW())
            ON CONFLICT (campaign_id, geo_unit_id) DO UPDATE SET
                total_value = territory_claims.total_value + EXCLUDED.total_value,
                last_contribution_at = NOW(),
                decay_starts_at = NULL,
                updated_at = NOW()
        """),
        {
            "campaign_id": str(payload.campaign_id),
            "geo_unit_id": str(geo_unit_id),
            "user_id": str(payload.user_id),
            "group_id": claimed_by_group,
            "value": payload.value or settings.get("civic_action_value", 1),
        },
    )
    await db.execute(
        text("""
            WITH top_group AS (
                SELECT group_id FROM contributions
                WHERE campaign_id = :campaign_id AND geo_unit_id = :geo_unit_id
                  AND group_id IS NOT NULL
                GROUP BY group_id ORDER BY SUM(value) DESC LIMIT 1
            ),
            top_user AS (
                SELECT user_id FROM contributions
                WHERE campaign_id = :campaign_id AND geo_unit_id = :geo_unit_id
                GROUP BY user_id ORDER BY SUM(value) DESC LIMIT 1
            )
            UPDATE territory_claims SET
                claimed_by_group = (SELECT group_id FROM top_group),
                claimed_by_user  = (SELECT user_id  FROM top_user)
            WHERE campaign_id = :campaign_id AND geo_unit_id = :geo_unit_id
        """),
        {
            "campaign_id": str(payload.campaign_id),
            "geo_unit_id": str(geo_unit_id),
        },
    )
    await db.commit()

    return {
        "geo_unit_id": str(geo_unit_id),
        "location_verified": within_range,
    }
