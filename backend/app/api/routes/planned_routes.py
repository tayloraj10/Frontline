"""Splitting a group cleanup event into several planned routes. Unlike the older event
endpoints, which take a user id in the body, every write here identifies the caller from
their verified access token."""

import json
import string
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.routes.cleanup_events import _resolve_geo_unit_id
from app.core.auth import CurrentUser, require_user
from app.db.database import get_db
from app.services import planned_routes as planned
from app.services.event_permissions import can_manage_event

router = APIRouter(prefix="/cleanup-events", tags=["cleanup-event-planned-routes"])


def _check_linestring(v: dict | None) -> dict | None:
    if v is None:
        return v
    coords = v.get("coordinates")
    if v.get("type") != "LineString" or not isinstance(coords, list) or len(coords) < 2:
        raise ValueError("route must be a GeoJSON LineString with at least 2 coordinates")
    return v


def _check_name(v: str | None) -> str | None:
    if v is None:
        return v
    v = v.strip()
    if not 1 <= len(v) <= 40:
        raise ValueError("name must be 1 to 40 characters")
    return v


def _check_color(v: str | None) -> str | None:
    if v is not None and v not in planned.COLORS:
        raise ValueError("color must be one of the route colors")
    return v


class CreatePlannedRouteRequest(BaseModel):
    route: dict
    name: str | None = None
    capacity: int | None = Field(default=None, ge=1)
    color: str | None = None

    _route = field_validator("route")(_check_linestring)
    _name = field_validator("name")(_check_name)
    _color = field_validator("color")(_check_color)


class PatchPlannedRouteRequest(BaseModel):
    route: dict | None = None
    name: str | None = None
    # Send null to clear either of these; leaving them out keeps the current value.
    capacity: int | None = Field(default=None, ge=1)
    leader_user_id: UUID | None = None
    color: str | None = None

    _route = field_validator("route")(_check_linestring)
    _name = field_validator("name")(_check_name)
    _color = field_validator("color")(_check_color)


class MeetupPointRequest(BaseModel):
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)


class AssignmentModeRequest(BaseModel):
    mode: Literal["self", "auto"]


class MyRouteRequest(BaseModel):
    planned_route_id: UUID | None = None


class JoinFriendRequest(BaseModel):
    friend_user_id: UUID


class BulkAssignRequest(BaseModel):
    user_ids: list[UUID] = Field(min_length=1, max_length=1000)
    planned_route_id: UUID | None = None
    # False hands the placement back to rebalancing.
    locked: bool = True


class AutoAssignRequest(BaseModel):
    rebalance: bool = False
    checked_in_only: bool = False


async def _event_or_404(db: AsyncSession, cleanup_id: UUID):
    result = await db.execute(
        text("""
            SELECT group_id, route_assignment_mode, route IS NOT NULL AS has_single_route
            FROM cleanups WHERE id = :id AND is_group_event = true
        """),
        {"id": str(cleanup_id)},
    )
    row = result.fetchone()
    if not row:
        raise HTTPException(404, "Cleanup event not found")
    return row


async def _managed_event(db: AsyncSession, cleanup_id: UUID, user: CurrentUser):
    event = await _event_or_404(db, cleanup_id)
    if not await can_manage_event(db, event.group_id, cleanup_id, user.id):
        raise HTTPException(403, "Only a group admin or event organizer can manage routes")
    await planned.lock_routes(db, cleanup_id)
    return event


async def _require_route(db: AsyncSession, cleanup_id: UUID, route_id: UUID) -> None:
    result = await db.execute(
        text("SELECT 1 FROM cleanup_event_planned_routes WHERE id = :id AND cleanup_id = :cleanup_id"),
        {"id": str(route_id), "cleanup_id": str(cleanup_id)},
    )
    if not result.fetchone():
        raise HTTPException(404, "That route is no longer part of this event")


async def _insert_route(
    db: AsyncSession,
    cleanup_id: UUID,
    name: str | None,
    capacity: int | None,
    route: dict | None,
    color: str | None = None,
) -> str:
    """Inserts a planned route with the next free default name and color. With route=None the
    geometry is copied from the event's own single route."""
    result = await db.execute(
        text("SELECT name, color, sort_order FROM cleanup_event_planned_routes WHERE cleanup_id = :id"),
        {"id": str(cleanup_id)},
    )
    existing = result.fetchall()
    used_names = {r.name for r in existing}
    used_colors = {r.color for r in existing}
    if name is None:
        name = next(
            (f"Route {c}" for c in string.ascii_uppercase if f"Route {c}" not in used_names),
            f"Route {len(existing) + 1}",
        )
    color = color or next(
        (c for c in planned.COLORS if c not in used_colors),
        planned.COLORS[len(existing) % len(planned.COLORS)],
    )
    inserted = await db.execute(
        text("""
            INSERT INTO cleanup_event_planned_routes (cleanup_id, name, color, sort_order, capacity, route)
            VALUES (
                :cleanup_id, :name, :color, :sort_order, :capacity,
                COALESCE(
                    ST_GeomFromGeoJSON(CAST(:route AS text))::geography,
                    (SELECT route FROM cleanups WHERE id = :cleanup_id)
                )
            )
            RETURNING id
        """),
        {
            "cleanup_id": str(cleanup_id),
            "name": name,
            "color": color,
            "sort_order": max((r.sort_order for r in existing), default=-1) + 1,
            "capacity": capacity,
            "route": json.dumps(route) if route is not None else None,
        },
    )
    return str(inserted.scalar())


@router.post("/{cleanup_id}/planned-routes")
async def create_planned_route(
    cleanup_id: UUID,
    payload: CreatePlannedRouteRequest,
    user: CurrentUser = Depends(require_user),
    db: AsyncSession = Depends(get_db),
):
    event = await _managed_event(db, cleanup_id, user)
    count = len(await planned.route_loads(db, cleanup_id))
    if count >= planned.MAX_ROUTES:
        raise HTTPException(400, f"An event can have at most {planned.MAX_ROUTES} routes")

    # Splitting an event that already has a drawn route: that line becomes the first planned
    # route. The meetup pin stays where it is.
    if count == 0 and event.has_single_route:
        await _insert_route(db, cleanup_id, None, None, None)
        await db.execute(
            text("UPDATE cleanups SET route = NULL, updated_at = NOW() WHERE id = :id"),
            {"id": str(cleanup_id)},
        )

    route_id = await _insert_route(
        db, cleanup_id, payload.name, payload.capacity, payload.route, payload.color
    )
    await db.commit()
    return {"id": route_id}


@router.patch("/{cleanup_id}/planned-routes/{route_id}")
async def patch_planned_route(
    cleanup_id: UUID,
    route_id: UUID,
    payload: PatchPlannedRouteRequest,
    user: CurrentUser = Depends(require_user),
    db: AsyncSession = Depends(get_db),
):
    await _managed_event(db, cleanup_id, user)
    await _require_route(db, cleanup_id, route_id)

    await db.execute(
        text("""
            UPDATE cleanup_event_planned_routes SET
                name = COALESCE(:name, name),
                color = COALESCE(:color, color),
                route = COALESCE(ST_GeomFromGeoJSON(CAST(:route AS text))::geography, route),
                capacity = CASE WHEN :set_capacity THEN CAST(:capacity AS int) ELSE capacity END,
                updated_at = NOW()
            WHERE id = :id
        """),
        {
            "id": str(route_id),
            "name": payload.name,
            "color": payload.color,
            "route": json.dumps(payload.route) if payload.route is not None else None,
            "set_capacity": "capacity" in payload.model_fields_set,
            "capacity": payload.capacity,
        },
    )

    if "leader_user_id" in payload.model_fields_set:
        if payload.leader_user_id is not None:
            if str(payload.leader_user_id) not in await planned.pool_user_ids(db, cleanup_id):
                raise HTTPException(409, "A route leader has to be going to the event")
            # Leading a route puts you on it, even if that takes it over capacity.
            await planned.assign(db, cleanup_id, payload.leader_user_id, route_id, "organizer")
        await db.execute(
            text("""
                UPDATE cleanup_event_planned_routes
                SET leader_user_id = CAST(:leader AS uuid), updated_at = NOW()
                WHERE id = :id
            """),
            {"id": str(route_id), "leader": str(payload.leader_user_id) if payload.leader_user_id else None},
        )

    await db.commit()
    return {"id": str(route_id)}


@router.delete("/{cleanup_id}/planned-routes/{route_id}")
async def delete_planned_route(
    cleanup_id: UUID,
    route_id: UUID,
    user: CurrentUser = Depends(require_user),
    db: AsyncSession = Depends(get_db),
):
    await _managed_event(db, cleanup_id, user)
    await _require_route(db, cleanup_id, route_id)

    await db.execute(
        text("DELETE FROM cleanup_event_planned_routes WHERE id = :id"), {"id": str(route_id)}
    )

    # One route left over means the event isn't split anymore: fold it back into the event's
    # own route so it behaves like any other route event, meetup at the start of the line.
    remaining = await planned.route_loads(db, cleanup_id)
    if len(remaining) == 1:
        await db.execute(
            text("""
                UPDATE cleanups c
                SET route = r.route,
                    location = ST_StartPoint(r.route::geometry)::geography,
                    updated_at = NOW()
                FROM cleanup_event_planned_routes r
                WHERE c.id = :cleanup_id AND r.id = :route_id
            """),
            {"route_id": remaining[0]["id"], "cleanup_id": str(cleanup_id)},
        )
        await db.execute(
            text("DELETE FROM cleanup_event_planned_routes WHERE id = :id"), {"id": remaining[0]["id"]}
        )

    await db.commit()
    return {"deleted": True}


@router.put("/{cleanup_id}/planned-routes-meetup")
async def move_meetup_point(
    cleanup_id: UUID,
    payload: MeetupPointRequest,
    user: CurrentUser = Depends(require_user),
    db: AsyncSession = Depends(get_db),
):
    """Moves the meetup pin of a split event, independently of any route. A single-route
    event keeps its pin on the start of the line, so this is refused there."""
    await _managed_event(db, cleanup_id, user)
    if not await planned.has_planned_routes(db, cleanup_id):
        raise HTTPException(409, "This event is not split into routes")
    campaign_id = (
        await db.execute(text("SELECT campaign_id FROM cleanups WHERE id = :id"), {"id": str(cleanup_id)})
    ).scalar()
    geo_unit_id = await _resolve_geo_unit_id(db, campaign_id, payload.latitude, payload.longitude)
    await db.execute(
        text("""
            UPDATE cleanups SET
                location = ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::geography,
                geo_unit_id = CAST(:geo_unit_id AS uuid),
                updated_at = NOW()
            WHERE id = :id
        """),
        {"id": str(cleanup_id), "lat": payload.latitude, "lon": payload.longitude, "geo_unit_id": geo_unit_id},
    )
    await db.commit()
    return {"latitude": payload.latitude, "longitude": payload.longitude}


@router.put("/{cleanup_id}/route-assignment-mode")
async def set_route_assignment_mode(
    cleanup_id: UUID,
    payload: AssignmentModeRequest,
    user: CurrentUser = Depends(require_user),
    db: AsyncSession = Depends(get_db),
):
    """Existing assignments are kept either way."""
    await _managed_event(db, cleanup_id, user)
    await db.execute(
        text("UPDATE cleanups SET route_assignment_mode = :mode, updated_at = NOW() WHERE id = :id"),
        {"id": str(cleanup_id), "mode": payload.mode},
    )
    await db.commit()
    return {"mode": payload.mode}


@router.put("/{cleanup_id}/my-planned-route")
async def choose_my_planned_route(
    cleanup_id: UUID,
    payload: MyRouteRequest,
    user: CurrentUser = Depends(require_user),
    db: AsyncSession = Depends(get_db),
):
    await _event_or_404(db, cleanup_id)
    await planned.lock_routes(db, cleanup_id)
    # Re-read under the lock so a mode switch in flight can't be sidestepped.
    event = await _event_or_404(db, cleanup_id)
    if event.route_assignment_mode == "auto":
        raise HTTPException(403, "The organizer is assigning routes for this event")
    if str(user.id) not in await planned.pool_user_ids(db, cleanup_id):
        raise HTTPException(409, "RSVP as going before picking a route")

    if payload.planned_route_id is None:
        await planned.unassign(db, cleanup_id, user.id)
    else:
        await _require_route(db, cleanup_id, payload.planned_route_id)
        wanted = str(payload.planned_route_id)
        if (await planned.assignments_by_user(db, cleanup_id)).get(str(user.id)) != wanted:
            target = next(r for r in await planned.route_loads(db, cleanup_id) if r["id"] == wanted)
            if target["capacity"] is not None and target["assigned_count"] >= target["capacity"]:
                raise HTTPException(409, "That route is full")
            await planned.assign(db, cleanup_id, user.id, wanted, "self")

    await db.commit()
    return await planned.route_status(db, cleanup_id, user.id)


@router.put("/{cleanup_id}/my-planned-route/friend")
async def join_friends_route(
    cleanup_id: UUID,
    payload: JoinFriendRequest,
    user: CurrentUser = Depends(require_user),
    db: AsyncSession = Depends(get_db),
):
    """Auto mode only (in self mode friends just pick the same route). Both must have
    checked in themselves, so this never checks anyone in or awards points."""
    await _event_or_404(db, cleanup_id)
    await planned.lock_routes(db, cleanup_id)
    if (await _event_or_404(db, cleanup_id)).route_assignment_mode != "auto":
        raise HTTPException(409, "Pick the same route as your friend instead")
    problem = await planned.join_friend(db, cleanup_id, user.id, payload.friend_user_id)
    if problem:
        raise HTTPException(409, problem)
    await db.commit()
    return await planned.route_status(db, cleanup_id, user.id)


@router.put("/{cleanup_id}/route-assignments")
async def move_attendees(
    cleanup_id: UUID,
    payload: BulkAssignRequest,
    user: CurrentUser = Depends(require_user),
    db: AsyncSession = Depends(get_db),
):
    """Organizer placement, in either mode. Allowed to go over capacity."""
    await _managed_event(db, cleanup_id, user)
    if payload.planned_route_id is not None:
        await _require_route(db, cleanup_id, payload.planned_route_id)

    pool = set(await planned.pool_user_ids(db, cleanup_id))
    moved = 0
    for user_id in {str(u) for u in payload.user_ids} & pool:
        if payload.planned_route_id is None:
            await planned.unassign(db, cleanup_id, user_id)
        else:
            assigned_by = "organizer" if payload.locked else "auto"
            await planned.assign(db, cleanup_id, user_id, payload.planned_route_id, assigned_by)
        moved += 1

    await db.commit()
    return {"moved": moved}


@router.post("/{cleanup_id}/route-assignments/auto")
async def auto_assign_attendees(
    cleanup_id: UUID,
    payload: AutoAssignRequest,
    user: CurrentUser = Depends(require_user),
    db: AsyncSession = Depends(get_db),
):
    """Assigns everyone going who has no route, or only those checked in. With rebalance,
    earlier automatic picks are shuffled again and the only new people added are checked in;
    self picks, organizer moves and leaders stay put."""
    await _managed_event(db, cleanup_id, user)
    if (await _event_or_404(db, cleanup_id)).route_assignment_mode != "auto":
        raise HTTPException(409, "Switch to auto assign first")

    reshuffled: set[str] = set()
    if payload.rebalance:
        removed = await db.execute(
            text("""
                DELETE FROM cleanup_event_route_assignments
                WHERE cleanup_id = :id AND assigned_by = 'auto'
                RETURNING user_id
            """),
            {"id": str(cleanup_id)},
        )
        reshuffled = {str(row.user_id) for row in removed.fetchall()}

    assigned = await planned.assignments_by_user(db, cleanup_id)
    waiting = [u for u in await planned.pool_user_ids(db, cleanup_id) if u not in assigned]
    if payload.rebalance or payload.checked_in_only:
        eligible = reshuffled | set(await planned.pool_user_ids(db, cleanup_id, checked_in_only=True))
        waiting = [u for u in waiting if u in eligible]
    placed = await planned.auto_assign(db, cleanup_id, waiting)

    await db.commit()
    return {"placed": placed, "unassigned": len(waiting) - placed}
