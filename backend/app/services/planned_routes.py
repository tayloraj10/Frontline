"""Planned routes: the organizer-drawn lines a large group event is split into, and who is
on each one. Distinct from the GPS routes attendees record. An event with no planned routes
behaves exactly as before, using cleanups.route / cleanups.location.

Every function that reads a count and then writes an assignment expects the caller to hold
lock_routes() for the event."""

import random
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

MAX_ROUTES = 20
# Most people who can end up together by joining one another, so friends can't stack a route.
MAX_FRIEND_GROUP = 5
COLORS = ["#2563eb", "#ea580c", "#16a34a", "#9333ea", "#dc2626", "#0891b2", "#ca8a04", "#db2777",
          "#4f46e5", "#65a30d", "#92400e", "#475569"]

# Who takes up a spot on a route: anyone going, plus anyone who actually showed up.
_IN_POOL = "(r.status = 'going' OR r.checked_in_at IS NOT NULL)"


async def lock_routes(db: AsyncSession, cleanup_id: UUID) -> None:
    """Serializes capacity-sensitive writes for one event until the transaction ends. An
    advisory lock, not FOR UPDATE on the cleanups row: check-ins already hold a foreign key
    share lock on that row, so two of them upgrading it would deadlock."""
    await db.execute(
        text("SELECT pg_advisory_xact_lock(hashtext(:key))"),
        {"key": f"planned_routes:{cleanup_id}"},
    )


async def has_planned_routes(db: AsyncSession, cleanup_id: UUID) -> bool:
    result = await db.execute(
        text("SELECT 1 FROM cleanup_event_planned_routes WHERE cleanup_id = :id LIMIT 1"),
        {"id": str(cleanup_id)},
    )
    return result.fetchone() is not None


async def route_loads(db: AsyncSession, cleanup_id: UUID) -> list[dict]:
    result = await db.execute(
        text(f"""
            SELECT pr.id, pr.capacity, pr.sort_order, COUNT(r.user_id) AS assigned_count
            FROM cleanup_event_planned_routes pr
            LEFT JOIN cleanup_event_route_assignments a ON a.planned_route_id = pr.id
            LEFT JOIN cleanup_rsvps r
                   ON r.cleanup_id = a.cleanup_id AND r.user_id = a.user_id AND {_IN_POOL}
            WHERE pr.cleanup_id = :id
            GROUP BY pr.id
            ORDER BY pr.sort_order, pr.created_at
        """),
        {"id": str(cleanup_id)},
    )
    return [
        {
            "id": str(row.id),
            "capacity": row.capacity,
            "sort_order": row.sort_order,
            "assigned_count": row.assigned_count,
        }
        for row in result.fetchall()
    ]


async def describe_planned_routes(db: AsyncSession, cleanup_id: UUID, radius_meters: float) -> list[dict]:
    """The event detail payload: geometry, check-in corridor, headcount and leader per route."""
    result = await db.execute(
        text("""
            SELECT pr.id, pr.name, pr.color, pr.capacity,
                   ST_AsGeoJSON(pr.route)::json AS route,
                   ST_AsGeoJSON(ST_Buffer(pr.route, :radius))::json AS buffer,
                   p.id AS leader_id, p.username, p.display_name, p.avatar_url
            FROM cleanup_event_planned_routes pr
            LEFT JOIN profiles p ON p.id = pr.leader_user_id
            WHERE pr.cleanup_id = :id
            ORDER BY pr.sort_order, pr.created_at
        """),
        {"id": str(cleanup_id), "radius": radius_meters},
    )
    rows = result.fetchall()
    if not rows:
        return []
    counts = {r["id"]: r["assigned_count"] for r in await route_loads(db, cleanup_id)}
    return [
        {
            "id": str(row.id),
            "name": row.name,
            "color": row.color,
            "capacity": row.capacity,
            "route": row.route,
            "buffer": row.buffer,
            "assigned_count": counts.get(str(row.id), 0),
            "leader": {
                "user_id": str(row.leader_id),
                "username": row.username,
                "display_name": row.display_name,
                "avatar_url": row.avatar_url,
            } if row.leader_id else None,
        }
        for row in rows
    ]


async def assignments_by_user(db: AsyncSession, cleanup_id: UUID) -> dict[str, str]:
    result = await db.execute(
        text("SELECT user_id, planned_route_id FROM cleanup_event_route_assignments WHERE cleanup_id = :id"),
        {"id": str(cleanup_id)},
    )
    return {str(row.user_id): str(row.planned_route_id) for row in result.fetchall()}


async def locked_user_ids(db: AsyncSession, cleanup_id: UUID) -> set[str]:
    """People a rebalance leaves where they are: placed by the organizer or by themselves."""
    result = await db.execute(
        text("""
            SELECT user_id FROM cleanup_event_route_assignments
            WHERE cleanup_id = :id AND assigned_by <> 'auto'
        """),
        {"id": str(cleanup_id)},
    )
    return {str(row.user_id) for row in result.fetchall()}


async def pool_user_ids(db: AsyncSession, cleanup_id: UUID, checked_in_only: bool = False) -> list[str]:
    where = "r.checked_in_at IS NOT NULL" if checked_in_only else _IN_POOL
    result = await db.execute(
        text(f"SELECT r.user_id FROM cleanup_rsvps r WHERE r.cleanup_id = :id AND {where}"),
        {"id": str(cleanup_id)},
    )
    return [str(row.user_id) for row in result.fetchall()]


async def clear_leadership(
    db: AsyncSession, cleanup_id: UUID, user_id: UUID | str, keep_route_id: UUID | str | None = None
) -> None:
    """A leader is always on the route they lead, so moving or removing them ends it."""
    await db.execute(
        text("""
            UPDATE cleanup_event_planned_routes
            SET leader_user_id = NULL, updated_at = NOW()
            WHERE cleanup_id = :cleanup_id AND leader_user_id = :user_id
              AND id IS DISTINCT FROM CAST(:keep AS uuid)
        """),
        {"cleanup_id": str(cleanup_id), "user_id": str(user_id), "keep": str(keep_route_id) if keep_route_id else None},
    )


async def assign(
    db: AsyncSession, cleanup_id: UUID, user_id: UUID | str, route_id: UUID | str, assigned_by: str
) -> None:
    await db.execute(
        text("""
            INSERT INTO cleanup_event_route_assignments (cleanup_id, user_id, planned_route_id, assigned_by)
            VALUES (:cleanup_id, :user_id, :route_id, :assigned_by)
            ON CONFLICT (cleanup_id, user_id) DO UPDATE SET
                planned_route_id = EXCLUDED.planned_route_id,
                assigned_by = EXCLUDED.assigned_by,
                joined_friend_id = NULL,
                updated_at = NOW()
        """),
        {"cleanup_id": str(cleanup_id), "user_id": str(user_id), "route_id": str(route_id), "assigned_by": assigned_by},
    )
    await clear_leadership(db, cleanup_id, user_id, keep_route_id=route_id)


async def unassign(db: AsyncSession, cleanup_id: UUID, user_id: UUID | str) -> None:
    await db.execute(
        text("DELETE FROM cleanup_event_route_assignments WHERE cleanup_id = :cleanup_id AND user_id = :user_id"),
        {"cleanup_id": str(cleanup_id), "user_id": str(user_id)},
    )
    await clear_leadership(db, cleanup_id, user_id)


async def auto_assign(db: AsyncSession, cleanup_id: UUID, user_ids: list[str]) -> int:
    """Puts each user on whichever route has the fewest people and still has room, in random
    order so RSVP time doesn't decide who gets which route. Never overfills: whoever doesn't
    fit stays unassigned for the organizer to place. Returns how many were placed."""
    routes = await route_loads(db, cleanup_id)
    order = list(user_ids)
    random.shuffle(order)
    placed = 0
    for user_id in order:
        open_routes = [r for r in routes if r["capacity"] is None or r["assigned_count"] < r["capacity"]]
        if not open_routes:
            break
        target = min(open_routes, key=lambda r: (r["assigned_count"], r["sort_order"]))
        await assign(db, cleanup_id, user_id, target["id"], "auto")
        target["assigned_count"] += 1
        placed += 1
    return placed


async def place_on_checkin(db: AsyncSession, cleanup_id: UUID, user_id: UUID | str) -> None:
    """Call after any path that marks someone checked in. In auto mode, gives an unassigned
    attendee a route if one has room. Never blocks the check-in."""
    result = await db.execute(
        text("""
            SELECT 1 FROM cleanups c
            WHERE c.id = :id AND c.route_assignment_mode = 'auto'
              AND EXISTS (SELECT 1 FROM cleanup_event_planned_routes pr WHERE pr.cleanup_id = c.id)
        """),
        {"id": str(cleanup_id)},
    )
    if not result.fetchone():
        return
    await lock_routes(db, cleanup_id)
    existing = await db.execute(
        text("SELECT 1 FROM cleanup_event_route_assignments WHERE cleanup_id = :cleanup_id AND user_id = :user_id"),
        {"cleanup_id": str(cleanup_id), "user_id": str(user_id)},
    )
    if not existing.fetchone():
        await auto_assign(db, cleanup_id, [str(user_id)])


async def join_friend(db: AsyncSession, cleanup_id: UUID, user_id: UUID | str, friend_id: UUID | str) -> str | None:
    """Moves a checked-in attendee onto a checked-in friend's route and locks them both.
    Returns why it can't be done, or None once it has."""
    user_id, friend_id = str(user_id), str(friend_id)
    if user_id == friend_id:
        return "Pick someone other than yourself"
    result = await db.execute(
        text("""
            SELECT r.user_id, a.planned_route_id, a.assigned_by, a.joined_friend_id
            FROM cleanup_rsvps r
            LEFT JOIN cleanup_event_route_assignments a
                   ON a.cleanup_id = r.cleanup_id AND a.user_id = r.user_id
            WHERE r.cleanup_id = :id AND r.checked_in_at IS NOT NULL
              AND r.user_id IN (:user_id, :friend_id)
        """),
        {"id": str(cleanup_id), "user_id": user_id, "friend_id": friend_id},
    )
    rows = {str(row.user_id): row for row in result.fetchall()}
    me, friend = rows.get(user_id), rows.get(friend_id)
    if me is None:
        return "Check in first"
    if friend is None or friend.planned_route_id is None:
        return "Your friend needs to check in and have a route first"

    route_id = str(friend.planned_route_id)
    moving = str(me.planned_route_id) != route_id
    # The friend who started the group, so joining a joiner counts toward the same limit.
    anchor = str(friend.joined_friend_id or friend_id)
    if anchor == user_id:
        return None  # they joined you, so you are already together

    if moving:
        if me.assigned_by == "organizer":
            return "The organizer placed you on your route. Ask them to move you."
        leads = await db.execute(
            text("SELECT 1 FROM cleanup_event_planned_routes WHERE cleanup_id = :id AND leader_user_id = :user_id"),
            {"id": str(cleanup_id), "user_id": user_id},
        )
        if leads.fetchone():
            return "You're leading a route. Ask the organizer to move you."

    members = await db.execute(
        text("""
            SELECT joined_friend_id, user_id FROM cleanup_event_route_assignments
            WHERE cleanup_id = :id AND joined_friend_id IN (:anchor, :user_id) AND user_id <> :user_id
        """),
        {"id": str(cleanup_id), "anchor": anchor, "user_id": user_id},
    )
    followers = members.fetchall()
    if moving and any(str(f.joined_friend_id) == user_id for f in followers):
        return "Friends have joined you. Ask the organizer to move your group."
    # The anchor counts as one of the group.
    if 1 + sum(str(f.joined_friend_id) == anchor for f in followers) >= MAX_FRIEND_GROUP:
        return f"That group is full ({MAX_FRIEND_GROUP} people). Ask the organizer if you need to be together."

    if moving:
        target = next(r for r in await route_loads(db, cleanup_id) if r["id"] == route_id)
        if target["capacity"] is not None and target["assigned_count"] >= target["capacity"]:
            return "That route is full. Ask the organizer to move you."

    if me.assigned_by != "organizer":
        await assign(db, cleanup_id, user_id, route_id, "self")
    await db.execute(
        text("""
            UPDATE cleanup_event_route_assignments SET joined_friend_id = :anchor, updated_at = NOW()
            WHERE cleanup_id = :id AND user_id = :user_id
        """),
        {"id": str(cleanup_id), "user_id": user_id, "anchor": anchor},
    )
    await db.execute(
        text("""
            UPDATE cleanup_event_route_assignments SET assigned_by = 'self', updated_at = NOW()
            WHERE cleanup_id = :id AND user_id = :friend_id AND assigned_by = 'auto'
        """),
        {"id": str(cleanup_id), "friend_id": friend_id},
    )
    return None


async def route_status(db: AsyncSession, cleanup_id: UUID, user_id: UUID | str) -> dict:
    """What to tell someone who just checked in: their route, or that they still need one."""
    if not await has_planned_routes(db, cleanup_id):
        return {"planned_route": None, "needs_route": False}
    result = await db.execute(
        text("""
            SELECT pr.id, pr.name, pr.color
            FROM cleanup_event_route_assignments a
            JOIN cleanup_event_planned_routes pr ON pr.id = a.planned_route_id
            WHERE a.cleanup_id = :cleanup_id AND a.user_id = :user_id
        """),
        {"cleanup_id": str(cleanup_id), "user_id": str(user_id)},
    )
    row = result.fetchone()
    if not row:
        return {"planned_route": None, "needs_route": True}
    return {"planned_route": {"id": str(row.id), "name": row.name, "color": row.color}, "needs_route": False}


async def sync_with_rsvp(db: AsyncSession, cleanup_id: UUID, user_id: UUID | str, status: str) -> None:
    """Frees someone's spot when they back out. A "maybe" who already checked in is there in
    person, so they keep theirs."""
    if status == "going":
        return
    if status == "maybe":
        result = await db.execute(
            text("""
                SELECT 1 FROM cleanup_rsvps
                WHERE cleanup_id = :cleanup_id AND user_id = :user_id AND checked_in_at IS NOT NULL
            """),
            {"cleanup_id": str(cleanup_id), "user_id": str(user_id)},
        )
        if result.fetchone():
            return
    await unassign(db, cleanup_id, user_id)
