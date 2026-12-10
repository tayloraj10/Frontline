# Team events overhaul plan

Started 2026-12-09. Branch `team-events-overhaul`, one commit per phase.

| Phase | What | Status |
|---|---|---|
| 1 | UI pass | Done, committed (`fa7d801`) |
| 2 | Admin setup and editing | Done, committed |
| 3 | Visibility in the app | Built, awaiting testing (not committed) |

Local example event for testing: the NYC borough vs borough "Winter Warriors" event, copied from prod.

## Phase 1: UI pass (done)

- Event page: new look, collapsible description, expandable cleanup map with "Move the pin".
- Review page: photo enlargement, basemap toggle, mark as reviewed, flag comment (migration 183), team areas on the location and route map with an inside or outside check.
- Stats page: scoreboard, map that zooms to an area from its card, top 3 podium, photo gallery, one set of export buttons (organizers only).

Known quirk, not fixed: a team with several areas has its points counted once per area on the geo view.

Deferred: consolidate full screen maps (low priority item in `todo.md`).

## Phase 2: admin setup and editing

### Asks

- Saving is awkward.
- Auto-generate teams from the geo unit options (e.g. one team per NYC borough).
- The team area picker should zoom to the extent of the geo units instead of the whole US.
- Fix other rough edges found along the way.

### Today

- Each team has its own Save button, area clicks save instantly, details have a separate Save, status saves on change.
- The create form has no area picker, so areas can only be assigned after creating the event.
- Teams cannot be deleted.

### Decisions

1. Saving: one save bar (same pattern as profile editing) for details, teams and areas. Status stays instant.
2. Auto-generate: pick an area type, choose all or specific areas on the map, one team per area with its name and a color. A starting version to test.
3. Areas and auto-generate are on the create form too.
4. Team deletion: a team with participants or submissions is protected. Admins can override through a multi-step flow that is deliberately de-emphasized.

The picker opens on the selected areas, or on the extent of the chosen area type if none are selected.

Zip codes can be picked by hand (not for auto-generate), with a zip search. They draw once zoomed in. Custom drawn areas: skipped for now.

### To test

- Edit the example event: change details, a team name, color, logo and areas, then Save and Cancel.
- Switch admin tabs or press Back with unsaved changes.
- Generate teams on the create form and create the event.
- Delete an unused team, and walk the protected flow on a team with participants.

### Limits

- Leaving through a link outside the admin tabs (such as the app header) does not warn. Closing or reloading the page does.
- Swapping two team names in a single save fails with a "name already exists" error.

### Files

- `frontend/src/app/admin/team-events/` (create form, edit view, `GeofencePicker`, `TeamEditorRow`, `GenerateTeamsPanel`, `TeamDeleteDialog`, `teamDrafts.ts`)
- `frontend/src/app/admin/AdminPanel.tsx`, `frontend/src/lib/teamEvents.ts`
- `backend/app/api/routes/team_events.py`, `geo_units.py`

## Phase 3: visibility in the app

Show in the app when a team event is on. Before this the only entry point was the More section of the bottom nav.

- 3a. Ways in to team events (a map chip with a standings card was tried and dropped as too intrusive):
  - Events chip in the same row as the stats and hotspots chips, opening a card that switches between the team event standings and upcoming group events. Each of the three has a condensed and an expanded look; they expand in the order stats, hotspots, events while the row has room (`useFitChips`). To be removed from the map entirely if it does not look good.
  - A row on the Leaderboard page for the live or next event, otherwise a quiet link to past ones.
  - Live dot on the More button in the bottom nav.
- 3b. Log dialog line for people who have not joined a live event.
- 3c. "Live" in the nav and on the map now checks dates, not only status.

Skipped for now: announcement popup, moving Events out of More into a main tab.

Open: the backend accepts a team event cleanup based on status only, not start and end dates.
