# Multiple routes per cleanup event: scoping (2026-12-09)

Goal: a large group event can be split into several routes. Organizers assign people, attendees can pick their own, or people are placed automatically.

Status: phases 1 and 2 built (2026-12-09), not yet browser tested.

## Decisions

1. One meetup point for the event, but routes do not have to start there (changed 2026-12-09). The route drawing map shows the meetup point as a red pin; tapping it starts or continues a line there. The existing meetup notes box covers specifics, so there are no per-route notes. Deleting down to one route moves the meetup point to that route's start.
2. Every route has a drawn line. No name-only routes.
3. The organizer picks a mode per event, "pick your own" or "auto assign", and can change it during the event. Switching keeps existing assignments.
4. Route capacity is optional and off by default.
5. The organizer can name an optional route leader from the attendee list. Name and avatar are shown, with no extra permissions.

## What existed before

- A group event is a `cleanups` row (`is_group_event = true`) with one optional `route` LineString.
- With a route, the meetup pin is snapped to the route's first point (`_snap_pin_to_route_start`).
- `cleanup_rsvps` has one row per user per event.
- "Routes" already meant attendee GPS-tracked routes, and "teams" already meant team-vs-team events.

## Design

### Naming

- Code: `planned_routes`, to stay clear of the tracked routes.
- UI: "Route A", "Route B" (organizer can rename). The tracked routes page is now titled "Tracked routes & photos".

### Data model (migration 182, additive)

`cleanup_event_planned_routes`: `id`, `cleanup_id` (cascade), `name` (1 to 40 chars), `color`, `sort_order`, `route` (LineString, NOT NULL), `capacity` (nullable), `leader_user_id` (nullable).

`cleanup_event_route_assignments`: primary key `(cleanup_id, user_id)` so one route per person, `planned_route_id` (composite FK with `cleanup_id`, cascade), `assigned_by` (`self`, `organizer`, `auto`).

`cleanups.route_assignment_mode`: `self` (default) or `auto`.

A separate table, not a column on `cleanup_rsvps`, because users can update their own RSVP row directly, which would bypass the mode and capacity rules. Both new tables are public select with no client write policies.

### How it coexists with the single route

- Events without planned routes behave as before.
- A split event has `cleanups.route = NULL`, and `cleanups.location` is the shared meetup pin (no snapping).
- Splitting an event that already has a line moves it into Route A and keeps the pin.
- Deleting down to one route folds it back into `cleanups.route`. That route's name, limit, leader and assignments are dropped, and the confirm dialog says so.
- Maximum 20 routes.

### Assignment rules

- The people who take a spot are those who are "going" or checked in.
- **Pick your own:** an attendee in that pool can pick, switch or leave a route. A full route cannot be picked.
- **Auto assign:** attendees cannot change routes. An unassigned person gets the route with the fewest people that still has room when they check in (including organizer and join code check-ins).
- **Organizer, either mode:** move anyone, even over capacity. "Assign checked in" places unassigned people who have checked in. "Assign all going" places every unassigned person. "Rebalance" redistributes earlier automatic picks, adds anyone checked in without a route, and leaves self and organizer picks alone.
- **Over capacity:** auto never overfills. Overflow people can still RSVP and check in, stay unassigned and are told the organizer will place them. The organizer sees the unassigned count, and a warning when every route has a limit and the limits add up to less than the number going. Capacity never blocks check-in.
- **Leader:** assigning one places them on that route. A leader who switches, is moved or cancels stops being leader.
- Writes take a per-event advisory lock so a last spot is not taken twice.

### Geometry consumers

| Where | Behaviour on a split event |
|---|---|
| Check-in endpoint and client distance hint | within range of the meetup pin or any planned route |
| Event page map, flyer, nearby reports map | all lines, colored, plus the meetup pin |
| Nearby report listing and clearing | any planned route or the pin |
| Campaign map | one marker at the meetup pin, plus the route lines |
| Midpoint and bounds queries in `contributions.py` | include planned routes |

Check-in is deliberately not limited to your assigned route, so a wrong assignment never blocks someone.

### API (`/api/cleanup-events`, token auth)

| Endpoint | Who |
|---|---|
| `POST /{id}/planned-routes`, `PATCH` and `DELETE /{id}/planned-routes/{route_id}` | organizer |
| `PUT /{id}/route-assignment-mode` | organizer |
| `PUT /{id}/my-planned-route` | attendee |
| `PUT /{id}/route-assignments` (bulk) | organizer |
| `POST /{id}/route-assignments/auto` | organizer |

`GET /{id}` adds `planned_routes[]` (with counts and leader), `route_assignment_mode`, and `planned_route_id` on each RSVP.

### Frontend

- Organizer: a "Manage routes" card on the event page (add, edit, delete, mode, assign, rebalance, leaders, move people), plus a route badge and filter on the check-in list.
- Attendee: a "Routes" card with spots, leader and, in pick your own mode, a Pick button.
- Create forms are unchanged. Create the event, then split it. The edit page of a split event only moves the meetup point.

## Later (phase 3)

- Route in the reminder email, route leader view, per-route stats.

## Out of scope for v1

- Per-route team totals. Logging stays event-wide, so scoring is unchanged.
- Keeping friends or groups together during auto assign.
- Separate start times per route.
- Walk-ups without accounts.

## Verification

- Done: backend end to end against local Postgres in a rolled back transaction, route auth tests, typecheck and lint of the new files.
- To test in the browser: single-route and pin-only events unchanged, split and fold back, picking on a phone, drawing a route on a phone, flyer of a split event.
