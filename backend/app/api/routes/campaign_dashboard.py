"""
Campaign-wide admin dashboard: rolls up every domain of Trash War activity (group and
individual cleanups, routes, points/contributions, trash reports, partners/offers/
redemptions) into one interactive view for site admins, plus PDF exports (full admin
report and a shorter funder version, rendered by app/services/dashboard_report.py). All endpoints are gated to site admins (profiles.is_admin) via a required
viewer_user_id query param -- same workaround as admin.py/admin_prod.py, since FastAPI
has no auth of its own here (see master-backlog.md).

Aggregation SQL reuses the dedup-before-join CTE pattern from leaderboard.py's
/geo-stats and groups.py's _compute_group_stats: a team-split cleanup event can have
several contribution rows sharing one cleanup_id/cleanup_event_id (one per attendee),
so bag/pound/value totals dedup to one row per event before summing, to avoid
multiplying a split total by attendee count.
"""

import logging
from datetime import datetime, timezone
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.routes.groups import _is_site_admin
from app.db.database import get_db
from app.services.dashboard_report import render_report_html
from app.services.stats_window import resolve_stats_window, trend_bucket_unit

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/campaigns/{campaign_id}/dashboard", tags=["campaign-dashboard"])


async def _require_site_admin(db: AsyncSession, viewer_user_id: UUID) -> None:
    if not await _is_site_admin(db, viewer_user_id):
        raise HTTPException(403, "Admin access required")


def _window_params(campaign_id: UUID, start, end) -> dict:
    return {"campaign_id": str(campaign_id), "start": start, "end": end}


@router.get("/overview")
async def get_dashboard_overview(
    campaign_id: UUID,
    interval: str = Query("all"),
    start_date: str | None = Query(None),
    end_date: str | None = Query(None),
    viewer_user_id: UUID = Query(...),
    db: AsyncSession = Depends(get_db),
):
    await _require_site_admin(db, viewer_user_id)
    start, end = await resolve_stats_window(db, interval, start_date, end_date)
    params = _window_params(campaign_id, start, end)

    # Points are NOT deduped by cleanup here -- unlike bags/pounds (which live once per
    # cleanups row, shared across a team-split event's attendees), each contributions row
    # is one specific user's actual point award, so summing them directly is correct (same
    # as leaderboard.py's /leaderboard aggregate). Deduping by cleanup_id/cleanup_event_id
    # would collapse every attendee but one down to a single row and badly undercount.
    contrib_row = (
        await db.execute(
            text("""
                SELECT COUNT(*)::int AS contribution_count,
                       COUNT(DISTINCT user_id)::int AS unique_participants,
                       COALESCE(SUM(value), 0)::float AS total_points
                FROM contributions c
                WHERE c.campaign_id = :campaign_id
                  AND (CAST(:start AS timestamptz) IS NULL OR c.submitted_at >= :start)
                  AND (CAST(:end AS timestamptz) IS NULL OR c.submitted_at < :end)
            """),
            params,
        )
    ).fetchone()

    cleanup_row = (
        await db.execute(
            text("""
                SELECT
                    COUNT(*) FILTER (WHERE is_group_event)::int AS group_cleanup_count,
                    COUNT(*) FILTER (WHERE NOT is_group_event)::int AS individual_cleanup_count,
                    COALESCE(SUM(metrics_small_bags), 0)::int AS total_small_bags,
                    COALESCE(SUM(metrics_large_bags), 0)::int AS total_large_bags,
                    COALESCE(SUM(metrics_pounds), 0)::float AS total_pounds
                FROM cleanups
                WHERE campaign_id = :campaign_id
                  AND (CAST(:start AS timestamptz) IS NULL OR created_at >= :start)
                  AND (CAST(:end AS timestamptz) IS NULL OR created_at < :end)
            """),
            params,
        )
    ).fetchone()

    trash_row = (
        await db.execute(
            text("""
                SELECT
                    COUNT(*) FILTER (WHERE status IN ('open', 'scheduled', 'in_progress'))::int AS open_count,
                    COUNT(*) FILTER (WHERE status IN ('addressed', 'verified'))::int AS resolved_count,
                    COUNT(*)::int AS total_count
                FROM problem_reports
                WHERE campaign_id = :campaign_id
                  AND (CAST(:start AS timestamptz) IS NULL OR reported_at >= :start)
                  AND (CAST(:end AS timestamptz) IS NULL OR reported_at < :end)
            """),
            params,
        )
    ).fetchone()

    partner_row = (
        await db.execute(
            text("""
                SELECT COUNT(DISTINCT pb.id)::int AS active_partner_count
                FROM partner_businesses pb
                JOIN campaign_partner_businesses cpb ON cpb.business_id = pb.id
                WHERE cpb.campaign_id = :campaign_id AND pb.status = 'active'
            """),
            {"campaign_id": str(campaign_id)},
        )
    ).fetchone()

    redemption_row = (
        await db.execute(
            text("""
                SELECT COUNT(*)::int AS redemption_count, COALESCE(SUM(pr.points_spent), 0)::int AS points_redeemed
                FROM partner_redemptions pr
                JOIN partner_offers po ON po.id = pr.offer_id
                JOIN campaign_partner_businesses cpb ON cpb.business_id = pr.business_id AND cpb.campaign_id = :campaign_id
                WHERE (CAST(:start AS timestamptz) IS NULL OR pr.redeemed_at >= :start)
                  AND (CAST(:end AS timestamptz) IS NULL OR pr.redeemed_at < :end)
            """),
            params,
        )
    ).fetchone()

    return {
        "contribution_count": contrib_row.contribution_count,
        "unique_participants": contrib_row.unique_participants,
        "total_points": contrib_row.total_points,
        "group_cleanup_count": cleanup_row.group_cleanup_count,
        "individual_cleanup_count": cleanup_row.individual_cleanup_count,
        "total_small_bags": cleanup_row.total_small_bags,
        "total_large_bags": cleanup_row.total_large_bags,
        "total_pounds": cleanup_row.total_pounds,
        "trash_reports_open": trash_row.open_count,
        "trash_reports_resolved": trash_row.resolved_count,
        "trash_reports_total": trash_row.total_count,
        "active_partner_count": partner_row.active_partner_count,
        "redemption_count": redemption_row.redemption_count,
        "points_redeemed": redemption_row.points_redeemed,
    }


@router.get("/cleanups")
async def get_dashboard_cleanups(
    campaign_id: UUID,
    interval: str = Query("all"),
    start_date: str | None = Query(None),
    end_date: str | None = Query(None),
    viewer_user_id: UUID = Query(...),
    db: AsyncSession = Depends(get_db),
):
    await _require_site_admin(db, viewer_user_id)
    start, end = await resolve_stats_window(db, interval, start_date, end_date)
    params = _window_params(campaign_id, start, end)
    bucket = trend_bucket_unit(start, end)

    trend_rows = (
        await db.execute(
            text(f"""
                SELECT date_trunc(:bucket, created_at) AS bucket,
                       COUNT(*) FILTER (WHERE is_group_event)::int AS group_count,
                       COUNT(*) FILTER (WHERE NOT is_group_event)::int AS individual_count
                FROM cleanups
                WHERE campaign_id = :campaign_id
                  AND (CAST(:start AS timestamptz) IS NULL OR created_at >= :start)
                  AND (CAST(:end AS timestamptz) IS NULL OR created_at < :end)
                GROUP BY bucket
                ORDER BY bucket
            """),
            {**params, "bucket": bucket},
        )
    ).fetchall()

    top_groups_rows = (
        await db.execute(
            text("""
                SELECT g.id::text AS group_id, g.name,
                       COUNT(*)::int AS cleanup_count,
                       COALESCE(SUM(cl.metrics_small_bags), 0)::int AS small_bags,
                       COALESCE(SUM(cl.metrics_large_bags), 0)::int AS large_bags,
                       COALESCE(SUM(cl.metrics_pounds), 0)::float AS pounds
                FROM cleanups cl
                JOIN groups g ON g.id = cl.group_id
                WHERE cl.campaign_id = :campaign_id AND cl.is_group_event
                  AND (CAST(:start AS timestamptz) IS NULL OR cl.created_at >= :start)
                  AND (CAST(:end AS timestamptz) IS NULL OR cl.created_at < :end)
                GROUP BY g.id, g.name
                ORDER BY cleanup_count DESC
                LIMIT 20
            """),
            params,
        )
    ).fetchall()

    rsvp_row = (
        await db.execute(
            text("""
                SELECT
                    COUNT(*)::int AS rsvp_count,
                    COUNT(*) FILTER (WHERE r.status = 'going')::int AS going_count,
                    COUNT(*) FILTER (WHERE r.checked_in_at IS NOT NULL)::int AS checked_in_count
                FROM cleanup_rsvps r
                JOIN cleanups cl ON cl.id = r.cleanup_id
                WHERE cl.campaign_id = :campaign_id
                  AND cl.is_group_event = true
                  AND (CAST(:start AS timestamptz) IS NULL OR cl.created_at >= :start)
                  AND (CAST(:end AS timestamptz) IS NULL OR cl.created_at < :end)
            """),
            params,
        )
    ).fetchone()

    map_rows = (
        await db.execute(
            text("""
                SELECT ST_Y(location::geometry) AS latitude, ST_X(location::geometry) AS longitude,
                       is_group_event, status
                FROM cleanups
                WHERE campaign_id = :campaign_id AND location IS NOT NULL
                  AND (CAST(:start AS timestamptz) IS NULL OR created_at >= :start)
                  AND (CAST(:end AS timestamptz) IS NULL OR created_at < :end)
            """),
            params,
        )
    ).fetchall()

    return {
        "trend": [
            {"bucket": r.bucket.isoformat(), "group_count": r.group_count, "individual_count": r.individual_count}
            for r in trend_rows
        ],
        "top_groups": [
            {
                "group_id": r.group_id,
                "name": r.name,
                "cleanup_count": r.cleanup_count,
                "small_bags": r.small_bags,
                "large_bags": r.large_bags,
                "pounds": r.pounds,
            }
            for r in top_groups_rows
        ],
        "rsvp_count": rsvp_row.rsvp_count,
        "going_count": rsvp_row.going_count,
        "checked_in_count": rsvp_row.checked_in_count,
        "map_points": [
            {"latitude": r.latitude, "longitude": r.longitude, "is_group_event": r.is_group_event, "status": r.status}
            for r in map_rows
        ],
    }


@router.get("/routes")
async def get_dashboard_routes(
    campaign_id: UUID,
    interval: str = Query("all"),
    start_date: str | None = Query(None),
    end_date: str | None = Query(None),
    viewer_user_id: UUID = Query(...),
    db: AsyncSession = Depends(get_db),
):
    await _require_site_admin(db, viewer_user_id)
    start, end = await resolve_stats_window(db, interval, start_date, end_date)
    params = _window_params(campaign_id, start, end)

    summary_row = (
        await db.execute(
            text("""
                SELECT COUNT(*)::int AS routed_cleanup_count,
                       COALESCE(SUM(ST_Length(route) / 1609.34), 0)::float AS total_distance_miles
                FROM cleanups
                WHERE campaign_id = :campaign_id AND route IS NOT NULL
                  AND (CAST(:start AS timestamptz) IS NULL OR created_at >= :start)
                  AND (CAST(:end AS timestamptz) IS NULL OR created_at < :end)
            """),
            params,
        )
    ).fetchone()

    route_rows = (
        await db.execute(
            text("""
                SELECT id::text AS cleanup_id, title,
                       ST_AsGeoJSON(route)::text AS route_geojson,
                       (ST_Length(route) / 1609.34)::float AS distance_miles
                FROM cleanups
                WHERE campaign_id = :campaign_id AND route IS NOT NULL
                  AND (CAST(:start AS timestamptz) IS NULL OR created_at >= :start)
                  AND (CAST(:end AS timestamptz) IS NULL OR created_at < :end)
                ORDER BY created_at DESC
                LIMIT 200
            """),
            params,
        )
    ).fetchall()

    return {
        "routed_cleanup_count": summary_row.routed_cleanup_count,
        "total_distance_miles": summary_row.total_distance_miles,
        "routes": [
            {
                "cleanup_id": r.cleanup_id,
                "title": r.title,
                "geojson": r.route_geojson,
                "distance_miles": r.distance_miles,
            }
            for r in route_rows
        ],
    }


@router.get("/contributions/breakdown")
async def get_dashboard_contributions_breakdown(
    campaign_id: UUID,
    interval: str = Query("all"),
    start_date: str | None = Query(None),
    end_date: str | None = Query(None),
    viewer_user_id: UUID = Query(...),
    db: AsyncSession = Depends(get_db),
):
    await _require_site_admin(db, viewer_user_id)
    start, end = await resolve_stats_window(db, interval, start_date, end_date)
    params = _window_params(campaign_id, start, end)

    # See the no-dedup comment on /overview's contrib_row -- points are per-user, not
    # per-event, so they're summed directly rather than deduped by cleanup.
    type_rows = (
        await db.execute(
            text("""
                SELECT contribution_type, COUNT(*)::int AS count, COALESCE(SUM(value), 0)::float AS total_value
                FROM contributions c
                WHERE c.campaign_id = :campaign_id
                  AND (CAST(:start AS timestamptz) IS NULL OR c.submitted_at >= :start)
                  AND (CAST(:end AS timestamptz) IS NULL OR c.submitted_at < :end)
                GROUP BY contribution_type
                ORDER BY total_value DESC
            """),
            params,
        )
    ).fetchall()

    top_contributors_rows = (
        await db.execute(
            text("""
                SELECT c.user_id::text AS user_id, p.username, p.display_name,
                       COUNT(*)::int AS contribution_count, COALESCE(SUM(c.value), 0)::float AS total_value
                FROM contributions c
                JOIN profiles p ON p.id = c.user_id
                WHERE c.campaign_id = :campaign_id
                  AND (CAST(:start AS timestamptz) IS NULL OR c.submitted_at >= :start)
                  AND (CAST(:end AS timestamptz) IS NULL OR c.submitted_at < :end)
                GROUP BY c.user_id, p.username, p.display_name
                ORDER BY total_value DESC
                LIMIT 25
            """),
            params,
        )
    ).fetchall()

    return {
        "by_type": [{"contribution_type": r.contribution_type, "count": r.count, "total_value": r.total_value} for r in type_rows],
        "top_contributors": [
            {
                "user_id": r.user_id,
                "username": r.username,
                "display_name": r.display_name,
                "contribution_count": r.contribution_count,
                "total_value": r.total_value,
            }
            for r in top_contributors_rows
        ],
    }


@router.get("/contributions/trend")
async def get_dashboard_contributions_trend(
    campaign_id: UUID,
    interval: str = Query("all"),
    start_date: str | None = Query(None),
    end_date: str | None = Query(None),
    viewer_user_id: UUID = Query(...),
    db: AsyncSession = Depends(get_db),
):
    await _require_site_admin(db, viewer_user_id)
    start, end = await resolve_stats_window(db, interval, start_date, end_date)
    params = _window_params(campaign_id, start, end)
    bucket = trend_bucket_unit(start, end)

    # See the no-dedup comment on /overview's contrib_row -- points are per-user, not
    # per-event, so they're summed directly rather than deduped by cleanup.
    rows = (
        await db.execute(
            text("""
                SELECT date_trunc(:bucket, submitted_at) AS bucket,
                       COUNT(*)::int AS count, COALESCE(SUM(value), 0)::float AS total_value
                FROM contributions c
                WHERE c.campaign_id = :campaign_id
                  AND (CAST(:start AS timestamptz) IS NULL OR c.submitted_at >= :start)
                  AND (CAST(:end AS timestamptz) IS NULL OR c.submitted_at < :end)
                GROUP BY bucket
                ORDER BY bucket
            """),
            {**params, "bucket": bucket},
        )
    ).fetchall()

    return {"bucket_unit": bucket, "trend": [{"bucket": r.bucket.isoformat(), "count": r.count, "total_value": r.total_value} for r in rows]}


@router.get("/trash-reports")
async def get_dashboard_trash_reports(
    campaign_id: UUID,
    interval: str = Query("all"),
    start_date: str | None = Query(None),
    end_date: str | None = Query(None),
    viewer_user_id: UUID = Query(...),
    db: AsyncSession = Depends(get_db),
):
    await _require_site_admin(db, viewer_user_id)
    start, end = await resolve_stats_window(db, interval, start_date, end_date)
    params = _window_params(campaign_id, start, end)

    status_rows = (
        await db.execute(
            text("""
                SELECT status, severity, COUNT(*)::int AS count
                FROM problem_reports
                WHERE campaign_id = :campaign_id
                  AND (CAST(:start AS timestamptz) IS NULL OR reported_at >= :start)
                  AND (CAST(:end AS timestamptz) IS NULL OR reported_at < :end)
                GROUP BY status, severity
                ORDER BY status, severity
            """),
            params,
        )
    ).fetchall()

    resolution_row = (
        await db.execute(
            text("""
                SELECT AVG(EXTRACT(EPOCH FROM (resolved_at - reported_at)) / 3600)::float AS avg_resolution_hours,
                       COUNT(*)::int AS resolved_count
                FROM problem_reports
                WHERE campaign_id = :campaign_id AND resolved_at IS NOT NULL
                  AND (CAST(:start AS timestamptz) IS NULL OR reported_at >= :start)
                  AND (CAST(:end AS timestamptz) IS NULL OR reported_at < :end)
            """),
            params,
        )
    ).fetchone()

    map_rows = (
        await db.execute(
            text("""
                SELECT ST_Y(location::geometry) AS latitude, ST_X(location::geometry) AS longitude, status, severity
                FROM problem_reports
                WHERE campaign_id = :campaign_id AND location IS NOT NULL
                  AND (CAST(:start AS timestamptz) IS NULL OR reported_at >= :start)
                  AND (CAST(:end AS timestamptz) IS NULL OR reported_at < :end)
            """),
            params,
        )
    ).fetchall()

    return {
        "by_status_severity": [{"status": r.status, "severity": r.severity, "count": r.count} for r in status_rows],
        "avg_resolution_hours": resolution_row.avg_resolution_hours,
        "resolved_count": resolution_row.resolved_count,
        "map_points": [{"latitude": r.latitude, "longitude": r.longitude, "status": r.status, "severity": r.severity} for r in map_rows],
    }


@router.get("/partners")
async def get_dashboard_partners(
    campaign_id: UUID,
    interval: str = Query("all"),
    start_date: str | None = Query(None),
    end_date: str | None = Query(None),
    viewer_user_id: UUID = Query(...),
    db: AsyncSession = Depends(get_db),
):
    await _require_site_admin(db, viewer_user_id)
    start, end = await resolve_stats_window(db, interval, start_date, end_date)
    params = _window_params(campaign_id, start, end)

    business_rows = (
        await db.execute(
            text("""
                SELECT pb.id::text AS business_id, pb.name, pb.status,
                       COUNT(pr.id)::int AS redemption_count,
                       COALESCE(SUM(pr.points_spent), 0)::int AS points_redeemed
                FROM partner_businesses pb
                JOIN campaign_partner_businesses cpb ON cpb.business_id = pb.id AND cpb.campaign_id = :campaign_id
                LEFT JOIN partner_redemptions pr ON pr.business_id = pb.id
                    AND (CAST(:start AS timestamptz) IS NULL OR pr.redeemed_at >= :start)
                    AND (CAST(:end AS timestamptz) IS NULL OR pr.redeemed_at < :end)
                GROUP BY pb.id, pb.name, pb.status
                ORDER BY redemption_count DESC
            """),
            params,
        )
    ).fetchall()

    offer_rows = (
        await db.execute(
            text("""
                SELECT po.id::text AS offer_id, po.title, pb.name AS business_name, po.status,
                       COUNT(pr.id)::int AS redemption_count,
                       COALESCE(SUM(pr.points_spent), 0)::int AS points_redeemed
                FROM partner_offers po
                JOIN partner_businesses pb ON pb.id = po.business_id
                JOIN campaign_partner_businesses cpb ON cpb.business_id = pb.id AND cpb.campaign_id = :campaign_id
                LEFT JOIN partner_redemptions pr ON pr.offer_id = po.id
                    AND (CAST(:start AS timestamptz) IS NULL OR pr.redeemed_at >= :start)
                    AND (CAST(:end AS timestamptz) IS NULL OR pr.redeemed_at < :end)
                GROUP BY po.id, po.title, pb.name, po.status
                ORDER BY redemption_count DESC
                LIMIT 25
            """),
            params,
        )
    ).fetchall()

    bucket = trend_bucket_unit(start, end)
    # Fixed set from trend_bucket_unit()'s {"hour","day","week","month"} return values, never
    # user input -- safe to interpolate directly. Bound as an interval-typed *parameter*
    # (CAST(:step AS interval)), asyncpg's client-side codec demands a datetime.timedelta and
    # rejects a plain str with "'str' object has no attribute 'days'"; a timedelta can't
    # represent a calendar month either, so the interval literal is written directly into the
    # SQL text instead of parameterized.
    bucket_step_literal = {"hour": "1 hour", "day": "1 day", "week": "1 week", "month": "1 month"}[bucket]

    # Redemption counts alone tend to read as a flat, uninformative line (this campaign's
    # offer catalog is small, so weekly redemption counts sit at 1-2 the whole window) --
    # pairing it with a running "how many offers were live at this point" line gives useful
    # context (catalog growth vs. redemption activity) instead of one lonely flat series.
    # Bucketed as a continuous generate_series (unlike the other trend endpoints, which only
    # emit buckets with activity) so the offer-count line doesn't have gaps.
    trend_rows = (
        await db.execute(
            text(f"""
                WITH first_offer AS (
                    SELECT MIN(po.created_at) AS min_created
                    FROM partner_offers po
                    JOIN partner_businesses pb ON pb.id = po.business_id
                    JOIN campaign_partner_businesses cpb ON cpb.business_id = pb.id AND cpb.campaign_id = :campaign_id
                ),
                bounds AS (
                    SELECT date_trunc(:bucket, COALESCE(CAST(:start AS timestamptz), (SELECT min_created FROM first_offer), now())) AS start_ts,
                           COALESCE(CAST(:end AS timestamptz), now()) AS end_ts
                ),
                buckets AS (
                    SELECT generate_series(start_ts, end_ts, INTERVAL '{bucket_step_literal}') AS bucket
                    FROM bounds
                ),
                redemptions AS (
                    SELECT date_trunc(:bucket, pr.redeemed_at) AS bucket,
                           COUNT(*)::int AS redemption_count, COALESCE(SUM(pr.points_spent), 0)::int AS points_redeemed
                    FROM partner_redemptions pr
                    JOIN campaign_partner_businesses cpb ON cpb.business_id = pr.business_id AND cpb.campaign_id = :campaign_id
                    WHERE (CAST(:start AS timestamptz) IS NULL OR pr.redeemed_at >= :start)
                      AND (CAST(:end AS timestamptz) IS NULL OR pr.redeemed_at < :end)
                    GROUP BY bucket
                )
                SELECT b.bucket,
                       COALESCE(r.redemption_count, 0) AS redemption_count,
                       COALESCE(r.points_redeemed, 0) AS points_redeemed,
                       (
                           SELECT COUNT(*)::int
                           FROM partner_offers po
                           JOIN partner_businesses pb ON pb.id = po.business_id
                           JOIN campaign_partner_businesses cpb2 ON cpb2.business_id = pb.id AND cpb2.campaign_id = :campaign_id
                           WHERE po.status = 'active' AND po.starts_at <= b.bucket
                             AND (po.ends_at IS NULL OR po.ends_at >= b.bucket)
                       ) AS active_offer_count
                FROM buckets b
                LEFT JOIN redemptions r ON r.bucket = b.bucket
                ORDER BY b.bucket
            """),
            {**params, "bucket": bucket},
        )
    ).fetchall()

    return {
        "businesses": [
            {
                "business_id": r.business_id,
                "name": r.name,
                "status": r.status,
                "redemption_count": r.redemption_count,
                "points_redeemed": r.points_redeemed,
            }
            for r in business_rows
        ],
        "offers": [
            {
                "offer_id": r.offer_id,
                "title": r.title,
                "business_name": r.business_name,
                "status": r.status,
                "redemption_count": r.redemption_count,
                "points_redeemed": r.points_redeemed,
            }
            for r in offer_rows
        ],
        "trend": [
            {
                "bucket": r.bucket.isoformat(),
                "redemption_count": r.redemption_count,
                "points_redeemed": r.points_redeemed,
                "active_offer_count": r.active_offer_count,
            }
            for r in trend_rows
        ],
    }


async def _pounds_trend(db: AsyncSession, params: dict) -> list[dict]:
    rows = (
        await db.execute(
            text("""
                SELECT date_trunc('day', created_at) AS bucket, COALESCE(SUM(metrics_pounds), 0)::float AS pounds
                FROM cleanups
                WHERE campaign_id = :campaign_id
                  AND (CAST(:start AS timestamptz) IS NULL OR created_at >= :start)
                  AND (CAST(:end AS timestamptz) IS NULL OR created_at < :end)
                GROUP BY bucket
                ORDER BY bucket
            """),
            params,
        )
    ).fetchall()
    return [{"bucket": r.bucket.isoformat(), "pounds": r.pounds} for r in rows]


async def _attendance(db: AsyncSession, params: dict) -> dict:
    """How many different people checked in at group cleanups, and how many came back."""
    row = (
        await db.execute(
            text("""
                WITH per_person AS (
                    SELECT r.user_id, COUNT(*) AS events
                    FROM cleanup_rsvps r
                    JOIN cleanups cl ON cl.id = r.cleanup_id
                    WHERE cl.campaign_id = :campaign_id AND cl.is_group_event
                      AND r.checked_in_at IS NOT NULL AND r.user_id IS NOT NULL
                      AND (CAST(:start AS timestamptz) IS NULL OR cl.created_at >= :start)
                      AND (CAST(:end AS timestamptz) IS NULL OR cl.created_at < :end)
                    GROUP BY r.user_id
                )
                SELECT COUNT(*)::int AS people,
                       COUNT(*) FILTER (WHERE events >= 2)::int AS repeat,
                       COUNT(*) FILTER (WHERE events >= 5)::int AS regular
                FROM per_person
            """),
            params,
        )
    ).fetchone()
    return {"people": row.people, "repeat": row.repeat, "regular": row.regular}


@router.get("/export.pdf")
async def export_dashboard_pdf(
    campaign_id: UUID,
    interval: str = Query("all"),
    start_date: str | None = Query(None),
    end_date: str | None = Query(None),
    variant: Literal["full", "funder"] = Query("full"),
    viewer_user_id: UUID = Query(...),
    db: AsyncSession = Depends(get_db),
):
    await _require_site_admin(db, viewer_user_id)

    try:
        from weasyprint import HTML
    except ImportError as exc:  # pragma: no cover
        raise HTTPException(500, "PDF export is not available on this server") from exc

    campaign_row = (
        await db.execute(text("SELECT title FROM campaigns WHERE id = :campaign_id"), {"campaign_id": str(campaign_id)})
    ).fetchone()
    if not campaign_row:
        raise HTTPException(404, "Campaign not found")

    overview = await get_dashboard_overview(campaign_id, interval, start_date, end_date, viewer_user_id, db)
    cleanups = await get_dashboard_cleanups(campaign_id, interval, start_date, end_date, viewer_user_id, db)
    routes = await get_dashboard_routes(campaign_id, interval, start_date, end_date, viewer_user_id, db)
    breakdown = await get_dashboard_contributions_breakdown(campaign_id, interval, start_date, end_date, viewer_user_id, db)
    contrib_trend = await get_dashboard_contributions_trend(campaign_id, interval, start_date, end_date, viewer_user_id, db)
    trash_reports = await get_dashboard_trash_reports(campaign_id, interval, start_date, end_date, viewer_user_id, db)
    partners = await get_dashboard_partners(campaign_id, interval, start_date, end_date, viewer_user_id, db)

    start, end = await resolve_stats_window(db, interval, start_date, end_date)
    params = _window_params(campaign_id, start, end)

    html_str = render_report_html(
        variant=variant,
        campaign_name=campaign_row.title,
        start=start,
        end=end,
        overview=overview,
        cleanups=cleanups,
        routes=routes,
        breakdown=breakdown,
        contrib_trend=contrib_trend,
        trash_reports=trash_reports,
        partners=partners,
        pounds_trend=await _pounds_trend(db, params),
        attendance=await _attendance(db, params),
    )

    pdf_bytes = HTML(string=html_str).write_pdf()

    filename = f"{campaign_row.title.lower().replace(' ', '-')}-{'impact-report' if variant == 'funder' else 'report'}-{datetime.now(timezone.utc).strftime('%Y-%m-%d')}.pdf"
    return StreamingResponse(
        iter([pdf_bytes]),
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


# Every campaign photo in one read-only list, for the admin photo gallery. Hidden photos
# are already removed from their source rows (see content_flags._HIDE_HANDLERS) and
# flagged trash reports are excluded here. When one URL is stored in more than one place
# (a contribution's photo is usually also on its cleanups row), the lowest priority wins.
_PHOTOS_SQL = """
WITH logs AS (
    SELECT cl.id, cl.image_urls, cl.route_photos, cl.created_at, cl.submitted_by_user_id,
           ev.cleanup_event_id AS event_id
    FROM cleanups cl
    LEFT JOIN LATERAL (
        SELECT cleanup_event_id FROM contributions
        WHERE cleanup_id = cl.id AND cleanup_event_id IS NOT NULL LIMIT 1
    ) ev ON true
    WHERE cl.campaign_id = :campaign_id AND NOT cl.is_group_event
),
photos AS (
    SELECT u.url, 'event_header' AS kind, 'group' AS scope, 1 AS priority,
           COALESCE(cl.scheduled_start, cl.created_at) AS taken_at, cl.id AS event_id,
           cl.submitted_by_user_id AS user_id, NULL::uuid AS group_id,
           'cleanup_log_photo' AS content_type, cl.id AS content_id
    FROM cleanups cl CROSS JOIN LATERAL unnest(cl.image_urls) AS u(url)
    WHERE cl.campaign_id = :campaign_id AND cl.is_group_event

    UNION ALL
    SELECT p.photo_url, 'event', 'group', 2, p.created_at, cl.id, p.user_id, NULL::uuid,
           'cleanup_event_photo', p.id
    FROM cleanup_event_photos p JOIN cleanups cl ON cl.id = p.cleanup_id
    WHERE cl.campaign_id = :campaign_id

    UNION ALL
    SELECT r.value->>'url', 'route', CASE WHEN l.event_id IS NULL THEN 'individual' ELSE 'group' END, 3,
           l.created_at, l.event_id, l.submitted_by_user_id, NULL::uuid, NULL::text, NULL::uuid
    FROM logs l CROSS JOIN LATERAL jsonb_array_elements(
        CASE WHEN jsonb_typeof(l.route_photos) = 'array' THEN l.route_photos ELSE '[]'::jsonb END
    ) AS r(value)

    UNION ALL
    SELECT u.url, CASE WHEN l.event_id IS NULL THEN 'individual' ELSE 'event' END,
           CASE WHEN l.event_id IS NULL THEN 'individual' ELSE 'group' END, 4,
           l.created_at, l.event_id, l.submitted_by_user_id, NULL::uuid, 'cleanup_log_photo', l.id
    FROM logs l CROSS JOIN LATERAL unnest(l.image_urls) AS u(url)

    UNION ALL
    SELECT c.photo_url, CASE WHEN c.cleanup_event_id IS NULL THEN 'individual' ELSE 'event' END,
           CASE WHEN c.cleanup_event_id IS NULL THEN 'individual' ELSE 'group' END, 5,
           c.submitted_at, c.cleanup_event_id, c.user_id, c.group_id, 'contribution_photo', c.id
    FROM contributions c
    WHERE c.campaign_id = :campaign_id AND c.photo_url IS NOT NULL

    UNION ALL
    SELECT r.before_photo_url, 'report_before', NULL, 6, r.reported_at, NULL::uuid,
           r.claimed_by_user_id, NULL::uuid, NULL::text, NULL::uuid
    FROM problem_reports r
    WHERE r.campaign_id = :campaign_id AND r.status <> 'flagged' AND r.before_photo_url IS NOT NULL

    UNION ALL
    -- The claim flow appends the after photo to the end of image_urls.
    SELECT u.url,
           CASE WHEN r.before_photo_url IS NOT NULL AND r.status IN ('addressed', 'verified')
                     AND u.position = cardinality(r.image_urls) AND u.position > 1
                THEN 'report_after' ELSE 'report' END,
           NULL, 7, r.reported_at, NULL::uuid, r.submitted_by_user_id, NULL::uuid,
           'problem_report', r.id
    FROM problem_reports r CROSS JOIN LATERAL unnest(r.image_urls) WITH ORDINALITY AS u(url, position)
    WHERE r.campaign_id = :campaign_id AND r.status <> 'flagged'
),
unique_photos AS (
    SELECT DISTINCT ON (url) * FROM photos WHERE url <> '' ORDER BY url, priority, taken_at
)
SELECT p.url, p.kind, p.scope, p.taken_at, e.title AS event_title,
       g.id AS group_id, g.name AS group_name,
       COALESCE(pr.display_name, pr.username) AS uploaded_by,
       EXISTS (
           SELECT 1 FROM content_flags f
           WHERE f.content_type = p.content_type AND f.content_id = p.content_id
             AND f.photo_url = p.url AND f.resolved_at IS NULL
       ) AS flagged
FROM unique_photos p
LEFT JOIN cleanups e ON e.id = p.event_id
LEFT JOIN groups g ON g.id = COALESCE(e.group_id, p.group_id)
LEFT JOIN profiles pr ON pr.id = p.user_id
ORDER BY p.taken_at DESC NULLS LAST
"""


@router.get("/photos")
async def list_campaign_photos(
    campaign_id: UUID,
    viewer_user_id: UUID = Query(...),
    db: AsyncSession = Depends(get_db),
):
    await _require_site_admin(db, viewer_user_id)
    result = await db.execute(text(_PHOTOS_SQL), {"campaign_id": str(campaign_id)})
    return [
        {
            "url": r.url,
            "kind": r.kind,
            "scope": r.scope,
            "taken_at": r.taken_at.isoformat() if r.taken_at else None,
            "event_title": r.event_title,
            "group_id": str(r.group_id) if r.group_id else None,
            "group_name": r.group_name,
            "uploaded_by": r.uploaded_by,
            "flagged": r.flagged,
        }
        for r in result.fetchall()
    ]
