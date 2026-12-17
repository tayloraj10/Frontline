# Frontline — Project Scope

## 1. Tech Stack

| Layer | Technology | Notes |
|---|---|---|
| Frontend | Next.js + TypeScript | Web-first, React Native for mobile post-MVP |
| Styling / Animation | Framer Motion + GSAP | UI transitions + heavy map/campaign animations |
| Map Engine | MapLibre GL JS | Open source, highly customizable, SVG/canvas overlay support |
| Basemap | CartoDB Voyager (current) → **MapTiler Streets** (planned) | CartoDB is free/no-key. Switch to MapTiler Streets (free API key at maptiler.com) for Google Maps-quality styling — just a tile URL + key swap in `MAP_STYLE`. |
| Backend API | FastAPI (Python) | Hosted on Railway or Cloud Run (see note below) |
| Database | Supabase (PostgreSQL + PostGIS) | Includes Auth, Realtime, Row Level Security. PostGIS enabled by default. |
| Geo Libraries | GeoAlchemy2 + Shapely (Python) | Spatial queries and geometry processing in FastAPI |
| File Storage | Cloudflare R2 | Zero egress fees, S3-compatible, Cloudflare CDN in front |
| Hosting (Frontend) | Vercel | Free tier covers MVP, seamless Next.js support |
| Hosting (Backend) | Railway | Always-on, ~$5/mo, git push deploy |

### API Architecture
```
Next.js → Supabase PostgREST      (all standard CRUD)
Next.js → Supabase Edge Functions  (presigned URLs, lightweight logic)
Next.js → FastAPI                  (geo-processing, territory calculation, event engine, decay jobs, MVT tiles)
Next.js → Supabase Realtime        (websocket subscriptions)
```

FastAPI is background/async only — not in the critical user-facing path. Cold starts are acceptable, so hosting can go either way:
- **Railway (~$5/mo)** — always-on, simpler DX, good if job frequency is high
- **Cloud Run (min-0, ~free at low traffic)** — cold starts fine for background jobs, cheaper at low scale

Decision can be deferred — the code is identical either way, just a deployment target change.

If migration off Supabase is ever needed, PostgREST endpoints are pure SQL — replicating them in FastAPI is mechanical work, not architectural work.

### PostGIS
PostGIS is required for all geographic operations. Supabase ships with it enabled by default — no setup needed. Key use cases:
- `GEOGRAPHY(POINT)` columns for storing GPS coordinates
- Point-in-polygon: determining which census tract a GPS submission falls inside
- Proximity validation: confirming a submission is within X meters of a claimed tract
- Viewport queries: fetching only contributions/territory within the current map bounds
- Distance calculations between points
- **MVT tile generation** via `ST_AsMVT()` + `ST_TileEnvelope()` for serving geography at scale

On the FastAPI side, use **GeoAlchemy2** for PostGIS-aware SQLAlchemy queries and **Shapely** for any in-memory geometry processing. Census tract boundaries sourced from Census Bureau TIGER/Line files (free).

### Map Rendering Architecture

Geography (zip codes, census tracts, states) and user-submitted data are served separately:

**Geometry layer — Vector tiles (MVT)**
- FastAPI endpoint: `GET /api/tiles/{campaign_id}/{z}/{x}/{y}.mvt`
- PostGIS generates tiles on demand via `ST_AsMVT()`. Only features intersecting the current viewport tile are returned — no bulk transfer.
- Response is binary protobuf with `Content-Type: application/x-protobuf`
- Tiles are static (geometry never changes) and can be cached aggressively at the CDN layer
- Each feature carries `geo_unit_id` as its MVT feature ID for client-side state lookup

**Dynamic data layer — Regular fetch + MapLibre feature-state**
- `territory_claims` fetched on page load (only claimed rows — a small subset of total geo units)
- MapLibre's `setFeatureState(featureId, { color, totalValue })` applies claim colors to tile features without re-fetching geometry
- Supabase Realtime pushes individual claim updates → `setFeatureState` called surgically on just the changed feature
- Net result: Total War-style territory coloring that updates live, with zero tile re-requests on claim changes

This separation scales to campaigns with 32k+ geographic units (e.g., all US zip codes) without bandwidth or memory issues on the client.

### Cost Estimate at Launch
- Supabase Pro: $25/mo
- FastAPI: Railway $5/mo or Cloud Run ~free at low traffic
- Vercel: Free (upgrade to $20/mo if multi-environment needed)
- Cloudflare R2: Free up to 10GB, then usage-based
- **Total floor: ~$25-30/mo**

### Portability Notes
- Database is standard Postgres — switching hosts is a connection string change + `pg_dump`
- FastAPI is containerized — portable to Railway, Cloud Run, ECS, Fly.io, or any VM
- R2 is S3-compatible — SDK code is nearly identical to AWS S3
- Auth is Supabase Auth (stickiest dependency — plan accordingly)
- PostgREST CRUD can be replicated in FastAPI if moving off Supabase — mechanical not architectural

---

## 2. App Purpose & Vision

### Core Concept
A gamified social good platform where users participate in large-scale **campaigns** — collective goals that no individual or group can accomplish alone. The app unifies people through shared action, tracks real-world impact, and visualizes progress through a stylized geographic map inspired by strategy games (Total War aesthetic — territory, factions, dynamic events).

### The Core Loop
1. A **Campaign** is created with a geographic scope, a goal threshold, contribution type, and win/decay conditions
2. **Groups** (nonprofits, clubs, community orgs) and **Individuals** join campaigns and contribute actions
3. Contributions are logged (photo + proximity validation, honor system for MVP)
4. Progress is visualized live on the map — territory changes hands, regions fill, animations fire
5. **Dynamic events** keep campaigns alive: boss events spawn, territory decays, cascading unlocks trigger
6. Social layer (profiles, group pages, activity feed) makes participation sticky and visible

### Two Participation Layers
- **Contribution layer** — log your action (cleanup, photo, registration, etc.), primary purpose
- **Territory/meta layer** — optional competitive overlay, leaderboards, tract claiming (think Strava segments vs. the main run log)

### Groups
- Organizations can register, build a profile, and participate as a collective unit
- Group members contribute individually but their actions roll up to group totals
- Unaffiliated individuals can also participate in any campaign
- Groups can "claim" territory in competitive campaigns

### Social Layer
- User profiles with contribution history and impact stats
- Group pages with member lists, campaign participation, and achievements
- Activity feed showing recent contributions across the map
- Push notifications for boss events, territory changes, campaign milestones

---

## 3. Campaign Examples & Data Visualizations

### Campaign Engine Design
Each campaign is its own mini-game running on a shared geographic foundation. The engine supports:

| Component | Description |
|---|---|
| `base_layer` | Geographic scope + map style (territory, collage, heatmap, choropleth) |
| `win_condition` | Threshold, deadline, or open-ended |
| `contribution_type` | Cleanup bags, photos, voter registration, time outdoors, etc. |
| `scoring_rules` | How contributions map to territory/progress |
| `event_triggers` | Conditions that fire dynamic events |
| `active_events` | Currently live modifiers on the campaign |

### Dynamic Event System (Helldivers 2 Model)
- **Boss events** — limited-time surge challenges tied to real events ("Oil spill reported in Lake Erie — 72hrs to respond")
- **Decay** — territory un-claimed if no activity for X days, creates ongoing tension
- **Counter-reporting** — users can report trash/problems to trigger boss events (verified with photo + location)
- **Cascade unlocks** — hitting milestones unlocks new features, zones, or campaign types
- **Seasonal resets** — competitive maps reset quarterly with weighted scoring to help smaller groups compete
- **Weather integration** — NOAA / Open-Meteo APIs (free) can trigger real-world weather events on the map (post-MVP)

### Event System — Implementation Status

#### How the trigger pipeline works
1. A contribution is submitted → FastAPI `POST /api/contributions/process` runs point-in-polygon, upserts `territory_claims`, then enqueues `_evaluate_triggers` as a background task.
2. `_evaluate_triggers` loads all `is_active = TRUE` triggers for the campaign and evaluates their conditions.
3. If a condition is met and no duplicate active event exists, a row is inserted into `campaign_events`. `campaign_events` is on Supabase Realtime, so the frontend receives the event live.

#### Condition types
| Condition | Status | Notes |
|---|---|---|
| `threshold_reached` | ✅ Implemented | Fires when campaign-wide or geo-unit total crosses a numeric threshold |
| `report_count` | ✅ Implemented | Fires when open problem reports in a geo unit reach a count threshold |
| `time_elapsed` | ✅ Implemented | `_check_time_elapsed_trigger` handler implemented in `events.py` |
| `decay_elapsed` | ❌ Not implemented | In DB schema only, not in admin UI or evaluator. Nothing sets `territory_claims.decay_starts_at`, so the deployed decay cron (`POST /api/decay/run`) is currently a no-op — it has no rows to act on |
| `external_api` | ❌ Not implemented | In DB schema only, not in admin UI or evaluator |
| `group_tie` | ❌ Not designed yet | Not in DB schema or evaluator. Idea: detect when two groups are tied (or within a small margin) on contribution totals for the same geo unit. Requires aggregating `contributions` by `(geo_unit_id, group_id)` since `territory_claims` only stores the current claimant, not per-group totals — no existing table tracks runner-up standings. Proposed first version: don't auto-spawn an event; fire a `notification` to admin users so they can review and manually create an event (boss spawn, tiebreaker challenge, etc.) rather than guessing the right automatic response. |

#### Event types
| Event type | Status | Notes |
|---|---|---|
| `boss_spawn` | ✅ Implemented | Event record created, displayed on map with icon. Active `score_multiplier` events are fetched and applied to `effective_value` in `submit_contribution` |
| `notification` | ⚠️ Stub | Event record created but no message is dispatched — users are not notified |
| `cascade_unlock` | ⚠️ Stub | Event record created but no unlock handler reads the `unlocks` key |
| `seasonal_reset` | ⚠️ Stub | Event record created but no reset logic runs |
| `decay_start` | ⚠️ Stub | Event record created but no decay logic is triggered by it |
| `timed_event` | ✅ Implemented | Admin-manual only (never fired by `event_triggers`) — a dedicated event type for timed, multi-area bonus events. Created via `EventsTab` in the admin panel (map picker shown only for this type, with a unit-type selector when a campaign has more than one configured `geo_unit`) or a new admin-only "✨ New Timed Event" button on the campaign page itself (`CreateTimedEventButton`), both sharing one form (`TimedEventForm`) and one creation function (`createTimedEvent` in `lib/events.ts`). The admin-panel flow picks areas via an embedded `EventAreaMapPicker` (`mode="multi"`); the campaign-page flow instead lets the admin pick areas directly on the live `CampaignMap` (area-picker mode: click territories to toggle selection, confirm/cancel toolbar), avoiding a second embedded map. Areas are stored via `campaign_event_geo_units`. Duration is entered as separate days/hours/minutes inputs and combined into minutes (0 = indefinite) before being sent. Uses the same `effect_config: {type: "score_multiplier", multiplier}` shape as `boss_spawn`; `/active-multiplier` checks both the legacy `geo_unit_id` column and `campaign_event_geo_units` so the multiplier applies correctly in every selected area, not just the first. Map markers get a distinct ✨/amber-gold style vs. `boss_spawn`'s 🔥/red. |

#### What works today if you create a trigger
Creating a `threshold_reached` or `report_count` trigger through the admin panel will work end-to-end: the condition evaluates after every contribution, the event fires once when met, deduplicates against active events, and the `campaign_events` row is stored and surfaced in the admin events tab. The **effect** of the event (score bonus, notification, unlock, reset, decay) is not implemented for any type yet — that is the next layer to build.

---

### Campaign Status — Implementation Gap

The `campaigns` table has a `status` field constrained to `draft | active | paused | completed`. The admin panel lets you set and change status. However, **status is only enforced on the frontend** — the backend has no guards anywhere.

| Status | Frontend behavior | Backend behavior |
|---|---|---|
| `draft` | Hidden from `/campaigns` listing and homepage count | Contributions rejected (403), trigger evaluation skipped |
| `active` | Visible publicly; all features work normally | Contributions accepted, triggers evaluate normally |
| `paused` | Hidden from public listing (same as draft) | Contributions rejected (403), trigger evaluation skipped |
| `completed` | Hidden from public listing | Contributions rejected (403), trigger evaluation skipped |

#### What still needs to be built
- **`completed` transition logic:** Optional — auto-set status to `completed` when `ends_at` is passed or a win condition is met

---

### Cleanup Event Contribution — Anti-Fraud Gap (Future Work)

`POST /contributions/submit` with a `cleanup_event_id` attached (the only path that creates a contribution/territory claim for an event) has **no server-side check that the submitted location is actually near the event**. The 150m proximity gate (`CLEANUP_EVENT_PROXIMITY_METERS`) only exists client-side, to decide whether to show the "count toward event" checkbox — it's not enforced when the submission is saved. This is separate from `POST /cleanup-events/{id}/check-in`, which does enforce proximity server-side, but only marks attendance (`cleanup_rsvps.checked_in_at`) and never creates a contribution.

Deliberately not fixing this now (submissions stay honor-system, same as the rest of the app) — but the cheap, non-blocking steps to revisit later, in order of effort:
1. **Flag instead of block**: compute a distance-from-event field on submission (similar to the existing `is_late` flag) and surface it as a badge in the organizer attendee list — e.g. "Off-site" if GPS was present but > some threshold from the event, or if the submission had no GPS at all (event-location fallback). No rejection, just visibility for organizers.
2. **Require a photo for event-linked submissions**: cheap deterrent, doesn't require any new geo logic. Could be event-linked-only or global.
3. **Only if fraud actually becomes a problem**: harder server-side proximity enforcement on `/contributions/submit` itself, mirroring the `ST_DWithin` check already used in `/check-in`.

---

### Cleanup Pin Picker — ZIP-Lock Confusing/Outdated (Future Work)

When logging a cleanup contribution, the drag pin (`CampaignMap.tsx`, pin-picker effect around line 4064) is constrained to stay within the same `geo_unit` (zip/postcode) as the user's starting GPS point, via `/api/contributions/{id}/geo-unit-at`. It's client-side only — nothing on the server rejects a submission based on it. The warning text always says "ZIP code"/"postcode" regardless of which geo layer (if any) the user has toggled on, which is confusing since [[territory capture]] is off by default now (see "Territory / geo stats" section) and the constraint was built for the old territory-claiming anti-gaming mechanic. Other pin-picker flows (`solarpunk_photo`, `report`, `host_event`) already pass `constrained=false` — only the `contribute` flow still locks it.

Options considered, not yet decided:
1. **Drop the lock entirely** — rely on GPS capture + photo evidence, same as the other unconstrained flows.
2. **Swap zip-boundary for a distance radius** (reuse `cleanup_event_proximity_meters` or similar) — decouples from any geo layer, so the warning becomes layer-agnostic ("stay within Xm") instead of naming ZIP/postcode. Leaning toward this option.
3. Keep zip-locking but only enforce/word it when the campaign's `geo_unit` is actually zip/postcode-based.

---

### Campaign Create Form — Known Gaps

#### Contribution types
The four options (`cleanup`, `photo`, `registration`, `advocacy`) were defined to match the first four campaigns exactly. They are confusing out of that context — a new campaign creator has no way to know which one applies to their use case or what the label actually controls. What needs to be done:
- Decide whether `contribution_type` stays a fixed enum or becomes a free-text/configurable field
- If keeping the enum: rename the options to be more generic and self-describing (e.g. `physical_action`, `media_submission`, `civic_action`, `awareness_action`)
- Add a description below the select (same pattern as event type info panel) explaining what each type controls at runtime

#### Geo unit — census_tract
`census_tract` appears in the dropdown and in the DB `CHECK` constraint but **no census tract data is loaded anywhere** — there is no `/admin/load-geo-units/census-tracts` route and no seeder for it. Selecting census_tract when creating a campaign will produce a campaign with no geo units, meaning contributions will fail point-in-polygon matching and be rejected.

What needs to be done:
- Remove `census_tract` from the create form dropdown until a loader is built, **or** build the loader
- If building the loader: Census Bureau TIGER/Web API has tract GeoJSON by state FIPS — same pattern as the ZIP loader
- `point` is also in the dropdown; verify whether point-based campaigns work end-to-end before exposing it

---

### Campaign 1: Trash War 🗑️
**Concept:** Territory control map where cleanups claim geographic units (census tracts). The more bags/pounds cleaned in a tract, the stronger the claim.

**Map Style:** Total War-style territory map, census tract boundaries, faction colors per group

**Contribution:** Log cleanup with photo + weight/bag count + GPS location

**Scoring:** Pounds cleaned → territory strength. Highest cumulative cleaner in a tract owns it. Decay after X days of inactivity.

**Special Mechanic:** Users can also *report* trash (photo + location). Enough reports in a tract triggers a **Boss Event** — a visual trash pile grows on the map and a surge challenge fires with bonus XP for cleaning it.

**Visualization:** Animated trash pile that grows with reports and shrinks with cleanups. Territory pulses when claimed. Heat map overlay showing historical activity.

**Dynamic Events:**
- Trash pile boss events from community reports
- "Mega haul" bonus when a single cleanup exceeds threshold
- Seasonal reset with weighted scoring (smaller groups get multiplier)

---

### Campaign 2: Road to Independence 🗳️
**Concept:** Civic action campaign for America's 250th anniversary. Users log real-world civic actions to grow the independence movement and break free from the two-party system.

**Map Style:** US political choropleth — states colored by civic engagement density

**Contribution (7 accepted actions):**
1. Re-register as Independent (primary focus — move away from Democrat/Republican)
2. Attend a town hall or city council meeting
3. Contact your representative (call, letter, email)
4. Volunteer for a local civic organization
5. Visit a historical landmark
6. Attend a protest or rally
7. Read a founding document in full

**Scoring:** Each logged action contributes to state-level progress. `contribution_type = civic_action`, action subtype stored in scoring_rules.action_types.

**Dynamic Events:**
- Election season surge events
- State "flips" when threshold reached — triggers celebration animation
- Leaderboard of most active states

---

### Campaign 3: Touch Grass 🌿
**Concept:** Encourage people to go outside. Photo submissions fill the map like a giant geographic photo collage.

**Map Style:** Real map covered in user photo thumbnails pinned to submission location — becomes a living mosaic

**Contribution:** Submit a photo of yourself enjoying the outdoors with GPS location

**Scoring:** Coverage — the goal is filling the map with photos. Density visualization shows hotspots and blank spots.

**Visualization:** Photos appear as pins that expand into thumbnails. Blank regions of the map are visually "dull/gray" until covered. Collage fills in over time.

**Dynamic Events:**
- Weather tie-in: heat waves "wilt" the map in affected regions requiring more submissions
- Seasonal push events ("First Day of Summer Challenge")
- Regional leaderboards for most submissions per capita

---

### Campaign 4: BRAINROT 🧠
**Full name:** Building Resistance Against Influencers, Narcissism, Ragebait, Overconsumption, and Time-wasting

**Concept:** Log every account you unfollow — rage-bait political commentators, content farms, clout chasers, cringe humor accounts. The leaderboard tracks which accounts are being dethroned the most globally.

**Map Style:** Global heatmap — density of people doing the digital detox, by location

**Contribution:** Required — account handle you unfollowed (stored in `notes`). Optional — photo. Location captured for heatmap.

**Scoring:** Each unfollow = 1 point. Secondary "Dethrone Leaderboard" aggregates `notes` values to rank accounts by total unfollows received.

**Visualization:** Heat clusters show where the detox movement is spreading. Dethrone leaderboard shows most-unfollowed accounts.

---

### Campaign 5: Solarpunk 🌱

**Concept:** A cooperative, globally scoped campaign to document, grow, and celebrate the real-world solarpunk movement. Players log real-world actions, submit photos of existing solarpunk infrastructure and culture in the wild, and collectively "bloom" a world map from industrial gray to lush illustrated green. No territory competition — the whole map wins together.

**Map Style:** Global H3 hex grid (resolution 5, ~250 km² per hex). Each hex is rendered with a solar panel aesthetic — dark surface, subtle internal grid lines, metallic border — before blooming. As the collective Bloom Score grows, hexes visually transform through staged illustrations:

> **Stage 0** — Dark solar panel grid (default / unseeded)
> **Stage 1** — Cracked asphalt with weeds pushing through
> **Stage 2** — Garden beds, rain barrels, rooftop solar
> **Stage 3** — Full canopy, murals, community structures
> **Stage 4** — Thriving solarpunk district (max bloom — warm yellows and greens, illustrated style)

Pre-seeded hexes start at Stage 1–2 based on real-world data for cities and countries already aligned with solarpunk values.

**Three Contribution Pillars:**

1. **Action Log** (self-reported, like Road to Independence) — categorized actions with point values, each contributing to the Bloom Score of the player's current H3 hex
2. **Solarpunk in the Wild** (geotagged photo submission, like Touch Grass) — photos of real-world solarpunk sightings: community gardens, solar arrays, living walls, mutual aid fridges, repair cafes, urban farms. Each validated photo adds to the hex's Bloom Score and feeds a per-hex photo collage panel
3. **Collective Milestones** — when a hex reaches a Bloom Stage threshold, every contributor to that hex receives a celebratory unlock (illustrated badge, "Blueprint" card previewing the next stage). No individual winner — earned together

**Action Categories & Point Values:**

*Green Infrastructure & Biodiversity*
- Planted a tree or native plant (+3)
- Started or joined a community garden (+3)
- Installed a green roof or living wall (+3)
- Created a rain garden or bioswale (+2)
- Set up a compost system (+2)
- Participated in a rewilding effort (+2)
- Installed a bird/bat/bee habitat (+1)
- Restored a natural area — beach, trail, wetland cleanup (+2)

*Energy & Green Technology*
- Installed solar panels — home or shared (+4)
- Joined a community energy co-op (+3)
- Switched to a renewable electricity provider (+2)
- Repaired something instead of replacing it (+1)
- Attended a repair cafe (+1)
- Reduced home energy consumption — insulation, smart thermostat (+2)
- Switched to an e-bike or cargo bike (+2)

*Food Systems*
- Joined a CSA or food co-op (+2)
- Grew your own food (+2)
- Preserved, fermented, or reduced food waste (+1)
- Participated in urban foraging (+2)
- Contributed to a seed library (+2)
- Sourced a meal entirely locally (+1)

*Mutual Aid & Social Change*
- Contributed to a mutual aid network (+2)
- Organized or attended a skill share (+2)
- Started or used a tool/resource library (+2)
- Supported a worker-owned cooperative (+2)
- Participated in local governance or a community meeting (+1)
- Helped a neighbor with something tangible (+1)

*Built Environment & Mobility*
- Advocated for bike infrastructure or public transit (+2)
- Chose public transit or bike over car (+1)
- Participated in a walkability or placemaking project (+2)
- Contributed to co-housing or intentional community (+2)

*Art, Culture & Education*
- Created or commissioned solarpunk art or a mural (+2)
- Ran or attended a solarpunk education event (+2)
- Published or distributed a zine or guide (+1)
- Upcycled clothing or materials into something new (+1)

*Water*
- Installed a rain barrel or greywater system (+3)
- Participated in watershed or wetland restoration (+2)
- Reduced household water consumption significantly (+1)

**Scoring:**
- Each logged action contributes to the `bloom_score` of the player's H3 hex (determined by GPS location at submission)
- Photo submissions add a fixed +2 to the hex's bloom_score after basic review
- Hex stage thresholds (example): 0 → 50 → 200 → 600 → 1500 total bloom points
- No competitive leaderboard — a global "World Bloom Score" tracks collective progress. Regional leaderboards show most-bloomed cities/countries for discovery, not competition

**Pre-Seeding — Existing Solarpunk World:**
Research-backed baseline scores seeded into specific hexes at campaign launch, reflecting real-world leadership in renewable energy, green infrastructure, and community cooperation. Pre-seeded hexes are visually distinct at launch — showing a world already partially bloomed — with an info panel explaining why that area is highlighted.

*Candidates to research and validate scores for:*
- Iceland (near-100% renewable energy)
- Denmark / Copenhagen (cycling infrastructure, wind energy, district heating)
- Costa Rica (biodiversity, renewable electricity)
- Bhutan (carbon negative, Gross National Happiness policy)
- Germany (Energiewende, community solar — Freiburg especially)
- Uruguay (high renewable electricity share)
- Singapore (vertical gardens, integrated urban greenery)
- Medellín, Colombia (urban transformation, green corridors)
- Curitiba, Brazil (bus rapid transit, urban parks)
- Amsterdam (cycling modal share, circular economy programs)
- Vienna (social housing density, public transit quality)

Each pre-seeded hex stores a `seed_source` note (e.g., "IEA 2024: 99% renewable electricity share") for transparency.

**Visualization:**
- World map with full H3 resolution-5 hex grid overlay
- Hex illustration shifts through bloom stages as collective score grows (GSAP transitions)
- Per-hex photo collage panel: thumbnail grid of "Solarpunk in the Wild" submissions for that area
- Animated global Bloom Score counter
- "Bloom wave" ripple animation when a hex advances to a new stage
- Pre-seeded hexes show a distinct "existing leader" glow before user actions begin

**Dynamic Events:**
- **Solarpunk Spotlight** — weekly featured hex: most-active hex gets a highlighted border, surfaced in the activity feed globally
- **Bloom Burst** — when a hex advances a full stage, neighboring hexes get a temporary score multiplier (spreading the wave)
- **Infrastructure Milestone** — global event tied to real-world news (e.g., a country crosses 50% renewable) — celebratory announcement + bonus points for that country's hexes
- **Seasonal campaigns** — spring planting drive, repair cafe month, water conservation sprint

---

### Campaign 6: Ground Truth 🌍 *(post-launch)*
**Concept:** Crowdsourced global news — people submit events, incidents, and stories from their location with a photo and short description. A living map of what's actually happening on the ground, unfiltered by media gatekeepers.

**Map Style:** Global point map — event pins clustered by proximity, expanding into cards on click. Density heatmap toggle to see activity hotspots.

**Contribution:** Photo + title + short description + GPS location. Optional: category tag (protest, natural event, infrastructure, community, etc.)

**Scoring:** Open-ended — each submission adds a pin. No territory. Leaderboard by most submissions (per user/group) and most-viewed reports.

**Visualization:** Live wire of pins appearing globally. Cluster bubbles show density. Clicking a cluster expands to individual event cards with photo, timestamp, and description.

**Moderation:** Community flagging + threshold-based auto-hide. Verified contributors (groups) get a badge. Phase 1 is honor system — heavier moderation post-launch.

**Post-launch priority:** UI and moderation complexity are high. Ship after the core 4 campaigns are stable.

---

### Campaign 7: Life Detox 🧩 *(future — board game campaign type)*

**Concept:** A personal journey campaign where each user moves a piece along a board by completing real-life steps to break unhealthy digital habits. Inspired by the BRAINROT campaign theme but driven by personal linear progression rather than a collective geographic map. The board is the same for everyone; your piece's position is your own.

**Campaign type:** `board_game` *(new type — not yet implemented)*

**Why this needs a new campaign type:** All current campaign types (territory, collage, choropleth, heatmap) are map/geography-centric and visualize collective action across a geographic plane. A board game campaign tracks per-user linear progress along a defined sequence of steps. It needs a board UI instead of a MapLibre map, per-user position state, and step-gated contribution forms.

**Board concept — "30 Steps Off the Grid":**
Each space on the board is a concrete detox action. Completing the action (via a logged contribution) advances your piece. Other players' pieces are visible on the board — social pressure and celebration are built in.

*Example spaces:*
1. Unfollow 5 rage-bait or clout-chasing accounts
2. Turn off all non-essential push notifications
3. Set a daily screen time limit and stick to it for 3 days
4. Delete one social app for 7 days
5. Replace one doom-scroll session with going outside
6. Read a book (not an article, a book) for 30 minutes
7. Cook a meal instead of ordering delivery
8. Have a phone-free dinner
9. Go 24 hours without opening any social app
10. Introduce a friend to the detox and get them to join
11. Spend a full weekend morning outside before touching your phone
12. Audit your subscriptions and cancel one you don't use
13. Replace social media time with a new hobby for one week
14. Document your screen time before/after — share the diff
15. Complete the board: log your final reflection

**Data model additions needed:**
- `board_steps` array in campaign `scoring_rules` JSONB — each step has an id, title, description, and completion criteria
- Per-user position tracking — either a new `user_campaign_progress` table (`user_id`, `campaign_id`, `current_step`, `completed_steps[]`) or derived from ordered contributions
- Step-gated contribution form — UI shows only the current step's task; submitting a contribution advances position

**Visualization:**
- Linear or winding board path rendered in the campaign detail view (replaces MapLibre map)
- Each space shows a name, icon, and completion count across all players
- Your piece highlighted; other players' pieces visible for social context
- Celebration animation when advancing spaces (GSAP)
- Global leaderboard: who is furthest along the board

**Post-launch priority:** Requires new `campaign_type` enum value, new board UI component, and per-user progress tracking. Not geo-dependent — no PostGIS required for this campaign type.

---

### Campaign 8: Full Life 🥗 *(future — health & lifestyle campaign)*

**Concept:** A cooperative health campaign where users log real-world healthy choices across food, movement, sleep, and lifestyle. No competition — the whole community wins together as collective healthy actions accumulate. Designed to be encouraging and habit-building, not a calorie counter or fitness tracker.

**Campaign type:** `choropleth` or `heatmap` *(geographic density of healthy activity, or a new cooperative type)*

**Contribution pillars:**

*Food & Nutrition*
- Cooked a meal from whole ingredients (+2)
- Ate a vegetable or fruit as a snack instead of processed food (+1)
- Meal prepped for the week (+3)
- Went to a farmers market (+2)
- Tried a new healthy recipe (+1)
- Reduced or eliminated a processed food for a week (+2)
- Ate mindfully — no screens, sat down, full meal (+1)

*Movement & Exercise*
- Walked or biked instead of driving — any trip (+2)
- Completed a workout — any kind, any duration (+2)
- Went for a walk of 20+ minutes (+1)
- Tried a new physical activity or sport (+2)
- Stretched or did mobility work (+1)
- Reached 10,000 steps (+2)
- Worked out with a friend or group (+2)

*Sleep & Recovery*
- Got 7–9 hours of sleep (+2)
- Kept a consistent sleep/wake time for 3 days (+2)
- No screens 30 minutes before bed (+1)
- Took a genuine rest day (+1)

*Mental & Lifestyle*
- Meditated or did breathwork (+2)
- Spent time in nature for mental health (+1)
- Journaled (+1)
- Connected with a friend or family member in person (+2)
- Did something creative (+1)
- Reduced or eliminated alcohol for a week (+3)
- Quit or reduced caffeine dependency (+2)

**Scoring:** Each logged action contributes to a global "Vitality Score" — a single collective number climbing over time. Geographic visualization shows where the health movement is densest. Individual streaks tracked on user profiles.

**Visualization:**
- Global heatmap or choropleth showing health action density by location
- Vitality Score counter animated on the campaign hero (similar to Solarpunk's Bloom Score)
- Personal streak tracker — consecutive days with at least one logged action
- "Health wave" — when a region crosses a threshold, neighboring regions get a temporary multiplier
- Weekly featured category (e.g., "This week: Sleep Week — sleep actions worth 2x")

**Dynamic Events:**
- Weekly category spotlights (double points for a specific pillar)
- "Community Challenge" — e.g., collectively log 10,000 workouts this month
- Seasonal pushes — New Year habit streaks, summer fitness challenge, mental health month

**Post-launch priority:** Data model is compatible with existing architecture (point contributions, scoring_rules for action categories). Main work is the contribution form with category/action picker and the streak tracking UI on user profiles.

---

## 4. Data Models

### Core Schema

```sql
-- Users (managed by Supabase Auth, extended here)
CREATE TABLE profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id),
  username TEXT UNIQUE NOT NULL,
  display_name TEXT,
  avatar_url TEXT,
  bio TEXT,
  total_contributions INT DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Groups (orgs, clubs, movements)
CREATE TABLE groups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  slug TEXT UNIQUE NOT NULL,
  description TEXT,
  logo_url TEXT,
  website TEXT,
  verified BOOLEAN DEFAULT FALSE,
  created_by UUID REFERENCES profiles(id),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Group membership
CREATE TABLE group_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID REFERENCES groups(id) ON DELETE CASCADE,
  user_id UUID REFERENCES profiles(id) ON DELETE CASCADE,
  role TEXT DEFAULT 'member', -- 'admin' | 'member'
  joined_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(group_id, user_id)
);

-- Campaigns
CREATE TABLE campaigns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  campaign_type TEXT NOT NULL, -- 'territory' | 'collage' | 'choropleth' | 'heatmap'
  contribution_type TEXT NOT NULL, -- 'cleanup' | 'photo' | 'registration' | 'advocacy' | 'civic_action' | 'unfollow'
  geo_scope JSONB, -- bounding box or region list
  geo_unit TEXT, -- 'census_tract' | 'zip' | 'state' | 'point'
  win_condition JSONB, -- { type: 'threshold', value: 10000, unit: 'lbs' }
  scoring_rules JSONB, -- how contributions map to territory/progress
  status TEXT DEFAULT 'active', -- 'draft' | 'active' | 'completed' | 'paused'
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Geographic units (census tracts, states, etc.)
CREATE TABLE geo_units (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id UUID REFERENCES campaigns(id) ON DELETE CASCADE,
  unit_id TEXT NOT NULL, -- census tract FIPS, state FIPS, etc.
  unit_type TEXT NOT NULL,
  geometry GEOMETRY(MULTIPOLYGON, 4326) NOT NULL, -- PostGIS boundary polygon (indexed for spatial queries)
  geojson JSONB, -- cached GeoJSON for frontend rendering
  display_name TEXT,
  UNIQUE(campaign_id, unit_id)
);

-- Contributions (the core action log)
CREATE TABLE contributions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id UUID REFERENCES campaigns(id) ON DELETE CASCADE,
  user_id UUID REFERENCES profiles(id),
  group_id UUID REFERENCES groups(id), -- nullable, if contributing as group member
  geo_unit_id UUID REFERENCES geo_units(id),
  contribution_type TEXT NOT NULL,
  value NUMERIC, -- bags, lbs, minutes, count depending on campaign
  photo_url TEXT,
  location GEOGRAPHY(POINT, 4326), -- PostGIS point, used for proximity validation + tract assignment
  location_verified BOOLEAN DEFAULT FALSE,
  notes TEXT,
  submitted_at TIMESTAMPTZ DEFAULT NOW(),
  validated_at TIMESTAMPTZ -- null until validated
);

-- Territory claims (derived from contributions, updated async)
CREATE TABLE territory_claims (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id UUID REFERENCES campaigns(id) ON DELETE CASCADE,
  geo_unit_id UUID REFERENCES geo_units(id),
  claimed_by_user UUID REFERENCES profiles(id),
  claimed_by_group UUID REFERENCES groups(id),
  total_value NUMERIC DEFAULT 0, -- cumulative score in this unit
  last_contribution_at TIMESTAMPTZ,
  decay_starts_at TIMESTAMPTZ, -- when territory starts decaying
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(campaign_id, geo_unit_id)
);

-- Campaign leaderboards (materialized, refreshed periodically)
CREATE TABLE leaderboard_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id UUID REFERENCES campaigns(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL, -- 'user' | 'group'
  entity_id UUID NOT NULL,
  rank INT,
  total_value NUMERIC DEFAULT 0,
  contribution_count INT DEFAULT 0,
  tracts_claimed INT DEFAULT 0,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
```

### Event System Schema

```sql
-- Event trigger definitions (set up per campaign)
CREATE TABLE event_triggers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id UUID REFERENCES campaigns(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  condition_type TEXT NOT NULL, -- 'threshold_reached' | 'decay_elapsed' | 'report_count' | 'external_api' | 'time_elapsed'
  condition_config JSONB NOT NULL, -- { threshold: 100, unit: 'reports', geo_unit_id: '...' }
  event_type TEXT NOT NULL, -- 'boss_spawn' | 'decay_start' | 'cascade_unlock' | 'seasonal_reset' | 'notification'
  effect_config JSONB NOT NULL, -- what happens when triggered
  cooldown_hours INT DEFAULT 0,
  is_active BOOLEAN DEFAULT TRUE
);

-- Active / historical events
CREATE TABLE campaign_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id UUID REFERENCES campaigns(id) ON DELETE CASCADE,
  trigger_id UUID REFERENCES event_triggers(id),
  geo_unit_id UUID REFERENCES geo_units(id), -- nullable, for localized events
  event_type TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  effect_config JSONB, -- active modifiers (score multipliers, decay rates, etc.)
  status TEXT DEFAULT 'active', -- 'active' | 'resolved' | 'expired'
  started_at TIMESTAMPTZ DEFAULT NOW(),
  ends_at TIMESTAMPTZ,
  resolved_at TIMESTAMPTZ
);

-- Trash/problem reports (feeds into boss event triggers)
CREATE TABLE problem_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id UUID REFERENCES campaigns(id),
  geo_unit_id UUID REFERENCES geo_units(id),
  reported_by UUID REFERENCES profiles(id),
  photo_url TEXT NOT NULL,
  location GEOGRAPHY(POINT, 4326) NOT NULL, -- PostGIS point, required for report verification
  severity TEXT DEFAULT 'medium', -- 'low' | 'medium' | 'high'
  status TEXT DEFAULT 'open', -- 'open' | 'addressed' | 'verified'
  reported_at TIMESTAMPTZ DEFAULT NOW()
);
```

### Spatial Indexes
Add these after table creation for performant geo queries:

```sql
-- Spatial index on geo_units boundaries (point-in-polygon queries)
CREATE INDEX geo_units_geometry_idx ON geo_units USING GIST (geometry);

-- Spatial index on contribution locations
CREATE INDEX contributions_location_idx ON contributions USING GIST (location);

-- Spatial index on problem report locations
CREATE INDEX problem_reports_location_idx ON problem_reports USING GIST (location);
```

Example point-in-polygon query (tract assignment on contribution submit):
```sql
SELECT g.id FROM geo_units g
WHERE ST_Contains(g.geometry, ST_SetSRID(ST_MakePoint($1, $2), 4326))
AND g.campaign_id = $3
LIMIT 1;
```

### Realtime Subscriptions (Supabase)
Tables that drive live map updates:
- `contributions` — new contribution appears on map instantly
- `territory_claims` — Realtime change → `map.setFeatureState()` on the affected geo_unit (no tile re-fetch)
- `campaign_events` — boss event spawns trigger map animation
- `leaderboard_entries` — live leaderboard updates

---

## 5. Development Steps

### Payments v2 (branch `money-and-payments`, admin-only preview)
- [x] Visibility toggle `payments_admin_preview`
- [x] Restyle sponsorships, Frontline Plus, insights cards, billing pages
- [x] Frontline Plus redesign: one-button subscribe/manage card with member-since and renewal dates, gold name, avatar ring and Plus badge on profiles (Plus badge on group pages), monthly recap with shareable image card, 2x sponsored earning caps (`plus_earning_cap_multiplier`, migration 118), early-access flag (`hasEarlyAccess` in `lib/plus.ts`, no beta features gated yet). Plus pill also shows on leaderboards (global, campaign, team event) and cleanup attendee lists via `is_plus` on those queries and `PlusFlair`, gated by payments visibility.
- [x] One-time donation: "Or give once" card on the user's profile (presets or custom amount, optional message) reusing the sponsorship checkout as a general-fund gift
- [x] Mock seeder can create a non-Plus login (`create_free_user=true`, freeuser / password)
- [x] `/impact` page
- [x] Sponsored sites: funding, claim flow, allocation review queue (migration 115)
- [x] Group sponsored areas: picker in event creation, event-to-pool link, allocation on team-total log (migration 116)
- [x] Pool first contribution required (2026-12-01, migration 173): creating a pool starts Stripe Checkout for the creator's first contribution (min = `min_payment_cents`, max = goal). The pool is `pending_funding` (hidden, creator-only) until the payment lands, then goes `open` and the deadline clock starts. Leaving checkout hits `POST /sponsorship-pools/{id}/abandon` (deletes the pool); the Checkout session expires after 30 minutes and stale unfunded pools are swept lazily; a payment arriving after deletion is refunded automatically.
- [x] Sponsored areas map layer (opt-in toggle) and local mock seeder `POST /admin/seed/payments-mock`
- [x] Hire page local test data: `POST /api/admin/seed/marketplace` (`MarketplaceSeeder`; mk_maria/mk_devon/mk_priya customers, mk_jamal/mk_sofia/mk_theo cleaners, password `password`; `?remove=true` deletes)
- [x] Sponsor-defined areas: map pin picker for sites; group areas as merged neighborhoods, circle or drawn polygon, stored as one geometry with server-enforced limits (migration 117)
- [x] Paid cleaner marketplace (local only, admin preview, migration 121): cleaner agreements and profiles (active on save, no manual approval; admins can suspend), direct bookings and an open job board where cleaners take jobs at the posted price (no offers or bartering; cleaners can flag a price as too low, migration 124), specific/window/flexible timing, hold-then-release payment status, before/after photos, messages, reviews, reports, blocks, dispute queue and `/marketplace/admin`. "Hire" tab added to the rewards tabs; Rewards, Sponsorships and Impact pages revamped with `RewardsTabs`
- [x] Marketplace photos and on-site verification (migration 123, local only until applied in prod): customers attach 1 to 4 site photos when posting; cleaner flow is arrive (before photo plus GPS within `marketplace_site_radius_m`, default 150 m of the pin radius or drawn area), work, finish (after photo plus GPS), then customer confirm or auto-release; "My location is wrong" override proceeds but sets `location_flagged` for admins; lifecycle push/in-app notifications to both sides; seeded accepted job `j7` for mk_jamal
- [x] Marketplace active job, strikes and chat filter (migrations 133-135, local until applied in prod): one active job per cleaner with an arrive-by window that lapses back to the board, cleaner back-out, `marketplace_strikes` with auto-suspend at 3 in 90 days, active-job home view and banner, chat filter that refuses contact info and flags abuse/threats, admin flagged-messages queue, chat reader and strike list
- [x] Rewards beta allowlist (2026-10-31, migration 129): `profiles.rewards_beta`, admin-only writes via trigger, `rewardsVisible` gate for Earn, Hire, Impact and the Perks tab bar only; admin toggle in Admin > Admins. Mobile tap-target pass over Earn, Hire, Impact
- [x] Payments beta agreement gate (2026-12-08, migration 178): beta testers sign an in-app agreement before using Earn, Fund, Impact or any money write; legal placeholders and counsel review still open
- [x] Group payout accounts (2026-10-31, migration 131): `group_payout_accounts` (one Stripe Connect Express account per group, any group admin can set it up from the group edit page via `PayoutSetupCard groupId=...`). A group without a ready account cannot be funded directly (`_assert_group_accepts_sponsors`) or attach an event to a sponsored area (`validate_event_pool`). Approving a group allocation now transfers to the group account (`earn_payouts.pay_allocation`); approved group allocations waiting on setup are paid when the account becomes ready (webhook `account.updated` or status refresh). Routes: `/api/sponsorships/groups/{id}/payouts/{status,onboard,dashboard}`. Stale-sweep alert (migration 130, `service_heartbeats`) and `dev-docs/payments-incident-runbook.md` also added.
- [ ] Marketplace: Stripe Connect payouts (test mode), notifications, service tests, counsel review of agreements
- [ ] Live Stripe test-mode verification, prod migrations 109-116
- [ ] Manual end-to-end testing (owner: user) of jobs and sponsorships, each from both the lister/funder side and the taker/claimer side, plus the Stripe return handoff on a phone (migrations 139-145 batch; see `payments-batch-review-checklist-2026-11-11.md`)

### Phase 1: Foundation (Week 1)
**Goal:** Auth, database, and project scaffolding working end to end

- [x] Initialize Next.js project with TypeScript
- [x] Set up Supabase project, run schema migrations (core tables)
- [x] Enable PostGIS extension in Supabase (`CREATE EXTENSION postgis;`)
- [x] Add spatial indexes to geo_units, contributions, problem_reports
- [x] Configure Supabase Auth (email/password)
- [x] OAuth providers — Google sign-in implemented and active. Additional providers (GitHub, Apple, Discord, Twitter/X) are supported by Supabase; deferred to post-beta. See Post-MVP section.
- [x] Initialize FastAPI project with health check endpoint (local; Railway deploy deferred)
- [x] Configure Cloudflare R2 bucket + presigned URL upload flow
- [x] Set up environment variable management (local `.env` / `.env.local`, VS Code launch.json)
- [x] Basic user profile creation on first login (DB trigger on auth.users INSERT)

**Deliverable:** Can sign up, log in, and have a profile row created in DB

**Also completed (beyond original checklist):**
- Monorepo structure (`frontend/`, `backend/`, `supabase/`) in a single git repo
- FastAPI routes: `POST /api/contributions/process` (PostGIS point-in-polygon + territory upsert), `POST /api/events/check-triggers/{id}`, `POST /api/decay/run`
- Event system schema + RLS policies (migrations 002, 003)
- Supabase Realtime enabled on contributions, territory_claims, campaign_events, leaderboard_entries
- TypeScript types for all DB tables (`frontend/src/types/database.ts`)
- Campaign list page (server component, queries active campaigns)
- Auth callback route for OAuth
- VS Code `launch.json` + `settings.json` for one-click full-stack launch with debugger

---

### Phase 2: Map Foundation (Week 1–2)
**Goal:** MapLibre rendering with campaign territory data

- [x] Integrate MapLibre GL JS into Next.js
- [x] Implement basic territory color layer (neutral → claimed)
- [x] Wire Supabase Realtime subscription to territory_claims table
- [x] Territory updates reflect on map without page refresh
- [x] Basic Total War-style map styling (muted terrain, stylized borders)
- [x] MVT tile endpoint (`GET /api/tiles/{campaign_id}/{z}/{x}/{y}.mvt`) serving geometry from PostGIS
- [x] CampaignMap uses vector tile source + feature-state for claim coloring (replaces bulk GeoJSON fetch)
- [x] Realtime claim updates routed through `setFeatureState` instead of layer rebuild

**Deliverable:** A live map that updates in real time when territory_claims change

---

### Phase 3: First Campaign — Trash War (Week 2–3)
**Goal:** Full contribution flow for one campaign end to end

- [x] Campaign detail page with map + stats
- [x] Contribution submission form (photo upload to R2, GPS capture, bag count)
- [~] Photo auto-fill for Log Cleanup (small and large bag counts only) and Report Trash (severity): built 2026-12-12 (migration 184), admin-only until `vision_autofill_public` is on, accuracy not yet tested on real photos, consent prompt and privacy policy disclosure needed before cutover. See `dev-docs/photo-autofill-scoping-2026-12-11.md`.
- [x] Proximity validation via PostGIS `ST_DWithin` (check GPS within reasonable distance of claimed tract)
- [x] Point-in-polygon tract assignment via PostGIS `ST_Contains` (auto-assign submission to correct census tract)
- [x] FastAPI endpoint to process contribution, update territory_claims
- [x] Problem reporting flow (photo + GPS → problem_reports table)
- [x] Boss event trigger: X reports in a tract → spawn campaign_event
- [x] Boss event visible on map (trash pile animation with GSAP)
- [~] Territory decay cron job (FastAPI background task) — `POST /api/decay/run` + Railway cron deployed and running every 6h, but it's currently a no-op: nothing in the codebase ever sets `decay_starts_at` to a future timestamp, so the `WHERE decay_starts_at < NOW()` filter never matches. Need a `decay_elapsed` trigger/job that sets `decay_starts_at = last_contribution_at + decay window` once a claim goes stale. See condition types table below.

**Deliverable:** End-to-end Trash War campaign playable by real users

---

### Phase 4: Groups & Social Layer (Week 3–4)
**Goal:** Groups can participate and there's a social feed

- [x] Group creation and profile pages
- [x] Group membership (join, admin roles)
- [x] Contributions attributed to group when user is a member
- [x] Group leaderboard per campaign
- [x] Individual leaderboard per campaign
- [x] Persistent per-user points total — normalized per-type scoring map (cleanup/photo pass through bag-weighted value, solarpunk flattened to 1/2, road-to-independence + brainrot excluded, trash reports worth 1), synced via DB triggers on contributions + problem_reports — + global leaderboard page
- [x] Activity feed (recent contributions, events, claims — paginated)
- [x] User profile page with contribution history and impact stats
- [x] Basic push/in-app notifications for boss events and milestones

**Deliverable:** Groups can compete, users have profiles, feed is live

---

### Phase 5: Campaign 2 + Engine Generalization (Week 4–5)
**Goal:** Launch second campaign, prove engine is reusable

- [x] Touch Grass campaign (photo collage map type)
- [x] Refactor campaign engine to support photo collage map type
- [x] Photo pin drop on map, thumbnail expansion, mosaic fill visualization
- [x] Campaign-agnostic contribution form (driven by `contribution_type` config)
- [x] Event trigger system generalized (condition evaluation runs as FastAPI background task)
- [x] Admin panel (internal only): create campaigns, configure triggers, monitor events
- [x] Admin panel: date-scoped ("weekly") leaderboard tab per campaign, with per-user submission verification page (enlargeable photos) — supports running real-money/prize promotions on a campaign with visual proof of top contenders
- [x] Cleanup contribution `value` is recomputed server-side from `small_bags`/`large_bags` (never trusted from the client) — closes the scoring-spoof gap that a real-money prize would otherwise be vulnerable to
- [x] `POST /api/admin/cleanup-events/{cleanup_id}/wipe` — reverses a cleanup event's logged data (contributions, territory claim recompute, group-total audit rows, event metrics) so an organizer can re-log from scratch. Dev/local only (`admin.py` router is excluded in production). A narrow, secret-header-protected mirror is mounted in every environment at `POST /api/admin-wipe/cleanup-events/{cleanup_id}` (`admin_wipe.py`), fronted by a Next.js route (`/api/admin/cleanup-events/[id]/wipe`) that re-checks `is_admin` server-side before forwarding — used by the AdminPanel Events tab UI.
- [x] Admin `game_settings` overhaul (migrations `056`/`057`, `engine-admin-changes` branch): settings tab reordered/grouped by category with units (min/hr/×/pts/m+ft) and live feet↔meters sync, `civic_action_value` row removed (both backend call sites already had a hardcoded fallback so removal is a no-op for non-cleanup contribution types), `hotspot_multiplier`→2 and `trash_report_value`→0.5 tuning applied. Fixed a bind-param type-truncation bug in the points-recompute SQL (`COUNT(*) * :trash_report_value` was silently floored to 0 for fractional values since Postgres inferred the bind type from `COUNT(*)`'s bigint — fixed via explicit `CAST(:trash_report_value AS numeric)`) in both the bulk recompute and the per-campaign spendable-points-toggle preview. The toggle-preview modal now matches the bulk-recompute modal's layout (separate Points/Spendable columns each with their own change column) and only lists users whose balance would actually change. Full test pass against `testing-strategy-game-settings-overhaul.md` completed 2026-08-03 (see `dev-docs/testing-strategy-game-settings-overhaul.md`); explicitly out of scope: recalibrating already-submitted bag/pound cleanup contributions when `small_bag_value`/`large_bag_value`/`pound_value`/`hotspot_multiplier`/`claim_challenge_multiplier` change, since those values are baked into `contributions.value` at submission time and there's no safe way to rewrite that history — decided against 2026-08-03, mitigated with an admin UI notice instead.
- [ ] `admin.py` has **no auth/permission checks on any route** — the prod exclusion (`if not settings.is_production`) is currently the only thing preventing unauthenticated access. TODO: add a real admin-role check (e.g. require `profiles.is_admin` via a dependency) to every route in `admin.py`, then remove the prod exclusion so the full admin panel works in production, not just the one wipe escape hatch.

**Deliverable:** Second campaign live, engine is data-driven not hardcoded

---

### Phase 6: Polish & MVP Launch Prep
**Goal:** App is presentable to real users

- [x] Road to Independence campaign (state choropleth, registration self-report)
- [x] Choropleth map type support — state color fade visualization, state-level progress bars
- [x] Map animations: territory pulse on claim, boss spawn particle effect, photo pin drop
- [x] Onboarding flow for new users
- [x] Trash War "Getting started" checklist, Phase 1 (2026-12-02; route, zip code and weekly streak tasks added 2026-12-05; fill out your profile task and Edit profile completion status bar added 2026-12-06; migration 177 adds profile home_area, usage_reasons and interests columns; not yet browser tested; see `onboarding-checklist-scoping-2026-11-28.md`)
- [x] Campaign discovery / home page
- [x] Multiple planned routes per cleanup event (2026-12-09, migration 182, not yet browser tested; see multi-route-event-scoping-2026-12-09.md). Auto assign events also have "Here with a friend?" after check-in to join a friend's route, capped at 5 per group (2026-12-10)
- [x] Switch basemap to MapTiler Streets (get free API key at maptiler.com, swap tile URL in `MAP_STYLE` in `CampaignMap.tsx`)
- [x] Mobile responsive UI audit
- [x] Performance audit: map tile caching, image optimization, query indexing
- [x] Error handling, loading states, empty states throughout
- [x] Set up monitoring (Sentry for errors, basic analytics)

**Deliverable:** Public MVP launch with 3 campaigns

---

### Phase 7: Launch Campaigns 4 & 5
**Goal:** Ship BRAINROT and Road to Independence v2, lay groundwork for Ground Truth

- [x] Road to Independence v2 — expand contribution form to 7 civic action types (action selector UI, store subtype in `notes`)
- [x] Road to Independence v2 — update description and scope doc to reflect 250th anniversary framing
- [x] BRAINROT campaign — heatmap map type rendering (MapLibre heatmap layer from point contributions)
- [x] BRAINROT contribution form — required account handle input, optional photo, location capture
- [x] BRAINROT dethrone leaderboard — aggregate `notes` field to rank most-unfollowed accounts
- [x] DB migration 011 — expand `contribution_type` CHECK constraint to include `civic_action` and `unfollow`
- [x] Demo data for BRAINROT (Digital Detox Collective group + 24 global unfollow contributions)
- [ ] Ground Truth campaign — design and spec (post-launch; ship UI after core 5 are stable)

**Deliverable:** 4 campaigns complete — Solarpunk (Campaign 5) built in Phase 8

---

### Phase 8: Campaign 5 — Solarpunk
**Goal:** Launch Solarpunk as the fifth campaign, introducing the hex bloom map type, cooperative scoring, and pre-seeded real-world data

**New technical dependencies:**
- `h3-js` (frontend) — H3 hex index lookup by lat/lng, hex boundary GeoJSON generation
- `h3` Python package (backend) — hex assignment during contribution processing
- New `campaign_type`: `hex_bloom`
- New `geo_unit` type: `h3_hex` (unit_id = H3 index string at resolution 5)
- New `contribution_type` values: `solarpunk_action` (action log) and `solarpunk_photo` (in-the-wild photo)

**Data model additions:**
- `bloom_score` column on `territory_claims` (or a dedicated `hex_bloom_scores` table) storing cumulative bloom points per H3 hex
- `bloom_stage` derived column (0–4) computed from thresholds
- `seed_source` text field on `geo_units` for pre-seeded hex provenance notes
- DB migration to expand `contribution_type` CHECK constraint and add `h3_hex` to `geo_unit` CHECK

**Development checklist:**
- [x] Research and finalize pre-seed hex list with sources (renewable energy data, green index data)
- [x] Build H3 hex loader — `POST /admin/seed/solarpunk-preseed` — `SolarpunkPreseedSeeder` upserts 11 pre-seeded cities into `geo_units` + `territory_claims`
- [x] Backend: H3 hex assignment on contribution submit — replace PostGIS point-in-polygon with `h3.latlng_to_cell` (faster, no polygon needed); auto-creates `geo_unit` row if needed
- [x] Backend: Bloom score upsert logic — accumulates points via `territory_claims.total_value` (bloom_score) on each contribution
- [x] Backend: Pre-seed endpoint — `POST /admin/seed/solarpunk-preseed` loads baseline bloom scores for 11 research-validated hexes with `seed_source` metadata (kept under the 5,000-point "First Sparks" milestone so real contributions are what cross it)
- [x] Frontend: H3 hex grid MapLibre layer — GeoJSON fill layer generated client-side via `h3-js cellToBoundary`; refreshed on contribution and Realtime events
- [x] Frontend: Hex bloom stage coloring — `bloom_score` mapped to stage 0–4 palette (5 green shades) via `bloom_stage` property on each feature
- [x] Frontend: Solar panel aesthetic for Stage 0 hexes — dark fill, subtle internal grid line overlay
- [x] Frontend: GSAP bloom wave animation — ripple effect when a hex advances a stage
- [x] Frontend: Per-hex photo collage panel — thumbnail grid of `solarpunk_photo` contributions for the selected hex
- [x] Frontend: Global Bloom Score counter — World Bloom Score shown in the campaign stats bar (sum of all `territory_claims.total_value`)
- [x] Frontend: Solarpunk action log form — 7-category / 35-action picker with point values, GPS capture, optional photo (`SolarpunkActionModal`)
- [x] Frontend: Solarpunk in the Wild form — photo upload, GPS capture, optional caption (`SolarpunkPhotoModal`)
- [x] Frontend: Pre-seeded hex info panel — `HexPanel` shows `seed_source` explanation and bloom progress bar on hex click
- [x] Seeder: Demo data — sample contributions across 8–10 cities, photo submissions, pre-seeded hexes at Stage 1–2
- [x] Milestone unlock system — when hex crosses a stage threshold, create a `campaign_events` record and award a badge to all contributors
- [ ] **Future: multi-resolution hex grid** — at high zoom levels (z ≥ 7), switch from res-3 (~120 km diameter) to res-5 (~9 km) hexes so dense cities show neighborhood-level bloom. Requires zoom-triggered tile source swap in MapLibre, a second MVT endpoint for res-5, and an aggregation model that rolls res-5 bloom scores up to their parent res-3 cell for the zoomed-out view.

**Deliverable:** 5 campaigns live at launch — cooperative hex bloom map, full action log, photo collage per hex, pre-seeded world data visible on load

---

### Trash War: UK Expansion
**Goal:** Extend Trash War coverage from US ZIP codes to UK postcode districts (e.g. `SW1A`, `M1`, `EH3`), so the campaign is playable in both countries simultaneously.

**New technical dependencies:**
- New `geo_unit` type: `uk_postcode_district` (unit_id = UK postcode district code), separately namespaced from `zip`
- `campaigns.geo_unit` converted from scalar `TEXT` to `TEXT[]` so a single campaign can span multiple geo unit types at once

**Data model additions:**
- Migration `020_uk_postcode_districts.sql` — drops old `geo_unit` CHECK, converts column to `TEXT[]`, adds new CHECK including `uk_postcode_district`
- Boundary polygons sourced from doogal.co.uk's free OGL-licensed postcode district KML export (2,877 districts)

**Development checklist:**
- [x] KML → simplified GeoJSON conversion (`geo.py: simplify_uk_postcode_districts`) — handles `MultiGeometry` and interior rings/holes
- [x] `UkPostcodeDistrictSeeder` + `POST /admin/load-geo-units/uk-postcode-districts` loader (mirrors `ZipCodeSeeder`)
- [x] DB migration: `campaigns.geo_unit` TEXT → TEXT[], CHECK constraint includes `uk_postcode_district`
- [x] Backend: all point-in-polygon/tile queries switched from `=` to `= ANY(...)` for array-typed `geo_unit` (`tiles.py`, `contributions.py`, `problem_reports.py`)
- [x] Backend: `GET /geo-units/uk-postcode/{postcode}/centroid` endpoint for map search-to-postcode
- [x] Trash War campaign row updated: `geo_unit = ARRAY['zip', 'uk_postcode_district']`, `geo_scope` includes `countries: ["US", "UK"]`
- [x] Frontend: `GeoUnit`/`campaigns.geo_unit` types changed to arrays; all scalar equality checks converted to `.includes(...)`
- [x] Frontend: UK postcode search form on the map (parallel to existing ZIP search), map bounds/center widened to cover both US and UK when applicable

**Deliverable:** Trash War playable across both US ZIP codes and UK postcode districts on the same map/campaign

---

### Pre-Launch Requirement: External Model Imports
- [x] **Groups** — `groups` table reshaped to match the DOGS `DirectoryEntry` shape (`image_url`, `social_links`, `categories`, `featured`). `group_members` remains the source of truth for membership/roles; DOGS's `user_ids` is treated as derived, never synced.
- [x] **Cleanups** — new `cleanups` table matching the DOGS `Cleanup` shape (location, image_urls, structured metrics, organizer/rsvp/attended user id arrays). Trash War cleanup contributions now create a linked `cleanups` row (`contributions.cleanup_id`).
- [x] **Trash Reports** — `problem_reports` reshaped to match the DOGS `TrashReport` shape (`submitted_by_user_id`, `image_urls`, full `ActivityStatus` enum, `resolved_by_user_id`/`resolved_by_cleanup_id`/`resolved_at`). Table name unchanged to avoid touching Realtime subscriptions.

Per decision, Frontline does not call the live DOGS API at runtime — all data stays in Frontline's own Supabase DB; DOGS's OpenAPI schema (`frontend/src/types/dogs.ts`) is only the shape contract these tables/types were aligned to. RSVP/scheduling UI for cleanups has since shipped (see "Group-hosted cleanup events + RSVP/attendance" below). Deferred: category-tagging UI for groups — schema exists, UI does not yet.

---

### Pre-Launch Polish: Auth & User Accounts
**Goal:** Production-ready auth flow and user account management before going public

**Auth hardening:**
- [x] Password reset flow (Supabase magic link → reset page with new password form)
- [x] Email confirmation on signup (currently skipped in dev)
- [x] "Forgot password" link on login page
- [x] Account deletion — self-serve from settings (delete profile row + Supabase auth user, cascade via RLS/triggers)
- [x] Session expiry handling — middleware calls `getUser()` on every request, auto-refreshes token, redirects expired sessions to `/login?next=<path>`

**Legal:**
- [x] Terms of Service page (`/legal/terms`) — basic ToS covering UGC, conduct, data usage
- [x] Privacy Policy page (`/legal/privacy`)
- [x] Link both in signup flow (footer links on signup page)

**User profile:**
- [x] Profile image upload — presigned R2 upload, store URL in `profiles.avatar_url`, display everywhere avatars appear
- [x] Profile page (`/users/[username]`) — contribution history, joined groups, campaign activity stats, bio
- [x] Profile edit page — display name, bio, avatar upload (`/settings/profile`)
- [x] Account settings — email change, password change, danger zone (`/settings/account`)

---

---

### Groups Page Cleanup

#### Create Group — access control
Direct creation replaced with an admin-approved application flow: `/groups/apply` (formerly `/groups/new`) is open to any logged-in user who has at least one contribution on record — same gate as before (listing page hides the button otherwise, server component redirects contribution-less users back to `/groups`) — but the insert now lands with `status: "pending"` instead of going live immediately. A site admin reviews it in the admin panel's Groups tab: **Approve** flips `status` to `approved` and grants the applicant a `group_members` admin row (skipped at insert time now); **Reject** flips it to `rejected` (kept as a record, not deleted); **Delete** (pending/rejected only) permanently removes it via `DELETE /api/groups/{id}`. Visiting a pending/rejected group's `/groups/[slug]` page shows a simple "pending review"/"not approved" placeholder instead of the full profile. RLS (`groups_insert`, `groups_select`, new `groups_update_site_admin`/`group_members_insert_site_admin`, migration `047_group_applications.sql`) mirrors the pre-existing `partner_businesses` pending pattern; the partner-business reject flow was also retrofitted at the same time from hard-delete to `status: "rejected"` for consistency. **Migration 047 is written but not yet applied to the (production) database.**

#### Group profile page (`/groups/[slug]`) — what's built

- **Edit group info** — `/groups/[slug]/edit` route, gated behind `isAdmin`. Supports name, description, website.
- **Profile picture upload** — presigned R2 upload wired in `GroupEditForm`; `logo_url` rendered in avatar slot on group profile and listing cards.
- **Member management** — `MemberManager` component on the edit page; admins can promote members or remove them.
- **Edit button** — visible on `/groups/[slug]` when `isAdmin` is true, routes to `/groups/[slug]/edit`.

#### What works today
- Group application/approval flow (any logged-in user with a contribution can apply at `/groups/apply`; site admin approves/rejects/deletes in the admin panel Groups tab; pending/rejected groups show a placeholder page instead of the full profile)
- Groups nav link hidden in `AppHeader` for logged-out users
- Group profile display: name, description, website, logo, verified badge, member list with roles
- Join / leave membership (`GroupMembershipButton`)
- Admin role badge display
- Edit group info, logo upload, member management (admin only)

#### Cleanup Event Time Warnings
- [x] Non-blocking sanity checks on event times in both create forms and the edit form, plus a dismissable organizer-only banner on the event page (`frontend/src/lib/eventTimeChecks.ts`, `EventTimeWarning.tsx`)

#### Group Organizer Dashboard (`/groups/[slug]/organizer`)
Admin-only, action-focused (not stats) view for group organizers: nudges to schedule a new event once a group has gone 7+ days without one scheduled or has never had one, and per-event "log your metrics" nudges once an event's check-in window has closed with no metrics ever recorded (checked against the event row, `contributions`, and `cleanup_rsvps.contribution_id`). Soft-locks with a "🔒 Admins only" message for non-admin viewers instead of redirecting. Surfaced via a pulsing dot on the `/groups` nav link (`GET /api/users/me/has-pending-organizer-items`) and via a daily Railway cron (`organizer-followups-cron`, `POST /api/cleanup-events/organizer-followups/run`, gated by the `email_organizer_followup_enabled` game setting, off by default) that emails each event's organizer(s) a stats summary or a log-metrics nudge once the check-in window closes, and drops a `user_notifications` row (type `organizer_action_needed`, linking to the organizer dashboard via the new generic `link_url` column) for every group admin when metrics are still missing.

---

### Post-MVP: Mobile & Monetization
- [x] Partner businesses (discounts/redemption) — DB schema (`partner_businesses`, `partner_offers`, `partner_offer_codes`, `partner_redemptions`, migration 026) + admin panel "Partners" tab to create businesses/offers and bulk-add single-use redemption codes. Offers support two independent modes: `spend` (deducts points on redemption) and `threshold` (points balance just gates access, nothing deducted). Deferred: the user-facing browse/redeem flow and the backend endpoint that atomically checks balance, decrements points, and claims a code — schema is ready for it but no user can redeem anything yet.
- [x] **Partner offer redemption flow (user-facing)** — closes the loop so a user can actually redeem points for a discount.
  - **Backend:** `POST /api/partners/offers/{offer_id}/redeem` (`backend/app/api/routes/partners.py`), taking `{user_id}` in the body (same unauthenticated-FastAPI, session-derived-`user_id` posture used by `contributions.py`). Runs as a single DB transaction on the backend's direct Postgres connection (bypasses RLS, per the `partner_redemptions_select` policy comment): (1) re-checks the offer and its business are both `active` and the offer is within `starts_at`/`ends_at`, (2) locks the user's `profiles` row (`SELECT ... FOR UPDATE`) and confirms their points are sufficient (`>= points_cost` for `spend` mode, `>= points_threshold` for `threshold` mode — 409 if not), (3) enforces `max_redemptions_per_user` by counting existing `partner_redemptions` rows for that user+offer, (4) atomically claims one row from `partner_offer_codes` (`UPDATE ... WHERE id = (SELECT id FROM partner_offer_codes WHERE offer_id = :id AND status = 'available' LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING code`, 409 "out of stock" if none available), (5) decrements `profiles.points` for `spend` mode only, (6) inserts the `partner_redemptions` ledger row, (7) returns the claimed code.
  - **Backend:** `GET /api/partners/offers/{offer_id}/redemptions/me?user_id=` — returns a user's past redemptions (code + points spent + timestamp) for one offer by joining through to `partner_offer_codes`, which is otherwise admin-only under RLS. Used by the browse page to show "already redeemed" instead of a redundant direct-Supabase existence check.
  - **Frontend:** public "Partners" browse page (`/partners`, `PartnersBrowseClient.tsx`) — server component reads active businesses + active/in-window offers straight from Supabase (public RLS), passes them to a client component that shows the user's points balance, greys out offers they can't afford, and calls the redeem endpoint on click, displaying the returned code inline and decrementing the shown balance optimistically. Logged-out users see a "log in to redeem" prompt instead of a button. Added `/partners` to the header nav (desktop + mobile).
  - **Deferred:** no standalone per-business detail page (offers are listed inline on the single browse page instead — judged sufficient for the current number of partners); no expiry/refund flow if a user redeems and a business goes inactive after the fact (manual admin cleanup); no push/email notification on redemption, only the in-app response.
- [x] **Partner offer redemption redesign — shared code + total cap + admin edit/cancel + confirmation screen** (migration 030) — replaced the manual `partner_offer_codes` pool (admin had to paste one-per-line single-use codes) with a single `code` text field stored directly on the offer, shown to everyone who redeems, plus an optional offer-level `max_total_redemptions` cap so a partner can still limit total giveaways without maintaining a code inventory. `partner_offers` gained `code` and `max_total_redemptions` columns and a `cancelled` status value; `partner_redemptions` gained its own `code` column (a snapshot of what the user got) and `code_id` was made nullable. `partner_offer_codes` and the `code_id` FK are left in the schema untouched (unused going forward, historical rows preserved) — non-destructive per the app's live-production posture.
  - **Backend:** `redeem_offer` (`backend/app/api/routes/partners.py`) no longer claims from a code pool — it locks the offer row (`FOR UPDATE`), and when `max_total_redemptions` is set, counts existing `partner_redemptions` for that offer and 409s ("This offer has reached its redemption limit") once the cap is hit. The ledger insert now writes `code = offer.code` directly. `get_my_redemptions` reads `code` straight off `partner_redemptions` instead of joining through `partner_offer_codes`.
  - **Admin UI:** new shared `frontend/src/components/partners/OfferForm.tsx` (same `initial`/`onSubmit`/`onCancel`/`submitLabel` pattern as `BusinessForm.tsx`) used for both create and edit, with fields for the shared code and max total redemptions. Offers in the admin Partners tab now show an `{redeemed}/{max_total_redemptions ?? "∞"}` counter, an **Edit** button (opens the form inline, pre-filled), and a **Cancel offer** button (soft-cancel via `status: 'cancelled'`, not a hard delete, since `partner_redemptions` reference the offer by id) — mirroring the existing pending-business reject pattern but non-destructive. Cancelled offers are excluded from the public `partner_offers_select` RLS policy the same way expired ones are.
  - **User-facing:** successful redemption now opens `RedemptionConfirmationModal.tsx` — a full-screen overlay (checkmark, offer/business name, large tap-to-copy code, points spent, redeemed timestamp) instead of a QR code, since the ask was visual proof of redemption, not a scannable payload. The modal is reopenable from the offer card afterward (clicking the "Redeemed" / "Last code" row), so it works as durable proof (e.g. to show a cashier) rather than a one-time toast.
- [x] **Partner redemption — merchant "mark as used" step** (migration 031) — closes a gap in the confirmation-screen model: `redeemed_at` only records when the user claimed the offer in-app, so nothing stopped the same confirmation screen from being shown to more than one cashier. `partner_redemptions` gained a nullable `used_at` column. New `POST /api/partners/redemptions/{redemption_id}/mark-used` (`backend/app/api/routes/partners.py`) is a merchant-facing consume step — tapped on the customer's phone at the register — that sets `used_at = now()` once and 409s ("This redemption has already been used") on any later attempt; `redeem_offer`'s response and `get_my_redemptions` both now include the redemption's `id` and `used_at` so the frontend can carry them through. `RedemptionConfirmationModal.tsx` shows a relative "Redeemed X min/hr/days ago" label plus a "Mark as used" button on the live proof screen; once `used_at` is set, reopening the same proof (from the offer card's "Redeemed"/"Last code" row) renders a distinct grayed-out "Already used — honored at [time]" state instead of the redeemable one, so a second cashier sees at a glance it's already been consumed.
- [x] Partner businesses — location, socials, and map presence (migration 028) — `partner_businesses` gained address fields, `lat`/`lng`, `google_maps_url`, and a `social_links` jsonb column (same shape as `groups.social_links`). New `campaign_partner_businesses` join table ties a business to any number of campaigns, editable after creation. Admin "Partners" tab create/edit form gained a logo upload, address inputs, an embedded MapLibre lat/lng picker, a Google Maps URL field, the social links block, and a per-campaign checklist that reconciles the join table on save. Active businesses with coordinates render as circular logo markers (🏪 fallback) on `CampaignMap`, clicking one opens an info panel with name/description/website/Google Maps link.
- [x] Partner businesses — address autofill/geocoding, public self-apply flow, and admin review queue (migration 029) — the admin add/edit form's address fields are now backed by `AddressAutocomplete` (MapTiler geocoding, debounced suggestions) which also fills lat/lng, feeding the same `BusinessLocationMapPicker` used for manual pin placement; the duplicate "Website" field bug was fixed. The admin create/edit form (`AdminPanel.tsx`) and its `uploadPartnerLogo`/`BusinessForm` logic were extracted into a shared `frontend/src/components/partners/BusinessForm.tsx`, with the campaign-assignment checklist now an optional prop so the form can be reused without it. A new public, unauthenticated route (`/partners/apply`) lets a business self-submit a listing via that shared form (no campaign picker shown); the submission inserts directly as `status: 'pending'` (new status value + a permissive public INSERT RLS policy scoped to `status = 'pending'`) and is invisible to everyone but admins until reviewed. The admin Partners tab surfaces pending submissions in a dedicated "Pending review" section, auto-expanded into edit mode with an amber-bordered card; saving the edit form both assigns campaigns (existing checklist) and flips status to `active` in one step ("Approve & publish"), and a "Reject" action deletes the pending row (campaign links cascade-delete automatically).
- [x] Campaign events — multi-area map picker + event image + map area highlighting (migration 027) — admin "Events" tab replaced the free-text area-type/unit-id inputs with `EventAreaMapPicker`, a click-to-select MapLibre area picker scoped to the campaign's own tiles, supporting multiple areas per event via the new `campaign_event_geo_units` join table (additive to the existing single `geo_unit_id` column, which is left untouched for the live trigger-firing backend code and auto-backfilled from it). Events also gained an `image_url` field (R2 upload, same presign flow as groups/partners). On `CampaignMap`, active events highlight all of their linked areas via feature-state (not just the primary one), the event marker shows the event image as a circular thumbnail (emoji badge in the corner) when set, and clicking a multi-area event marker fits the map to the bounds of all its areas instead of flying to a single point.
- [x] **Spendable vs. lifetime points split** (migration 032) — redeeming a partner offer no longer moves a user down any leaderboard, since leaderboards rank lifetime contribution, not current balance. `profiles` gained a `spendable_points` column (backfilled from `points`), and the earn-side DB triggers that increment `points` now increment both columns together, so the two only diverge on redemption. `redeem_offer` (`backend/app/api/routes/partners.py`) checks and decrements `spendable_points` instead of `points`; `points` itself is never decremented and stays the sole source for every leaderboard query, the header points badge, and profile pages. The `/partners` browse page's balance display and afford-ability checks were switched to `spendable_points`.
- [x] **Map: highlight businesses with an active offer** — on `CampaignMap`, a partner business marker renders with a distinct highlighted style (ring/badge) when it currently has at least one `active` offer within its `starts_at`/`ends_at` window, and the business's info-panel/modal lists its live offers inline instead of requiring a trip to `/partners` to discover them.
- [x] **Partner self-service dashboard** (migration 033) — lets a partner log in and manage their own business/offers directly instead of routing every change through a site admin. New `partner_business_admins` join table (`business_id`, `user_id`, unique pair) supports multiple staff per business and multiple businesses per user. `is_business_admin(business_id)` mirrors the existing `is_site_admin()` SQL function (008) and is layered on as additional *permissive* RLS policies alongside the existing site-admin-only ones on `partner_businesses` (UPDATE only — creation/deletion stays site-admin-only), `partner_offers` (INSERT/UPDATE), and `partner_redemptions` (SELECT) — Postgres ORs permissive policies together, so nothing already granted to site admins changed.
  - **Backend:** three new endpoints on `backend/app/api/routes/partners.py` — `GET/POST /api/partners/businesses/{business_id}/admins` (list/grant by email) and `DELETE .../admins/{admin_id}` (revoke). Email-to-user-id lookup reads `auth.users` directly over the backend's own Postgres connection since that table isn't exposed via RLS/PostgREST from the public schema. No auth/identity check on these endpoints, consistent with the rest of this backend (all authorization here is enforced via Postgres RLS on the frontend's direct-Supabase calls; the FastAPI layer as a whole has no auth middleware).
  - **Admin UI:** `AdminPanel.tsx` gained a "Business admins" section per business (`BusinessAdminsManager`) to grant/revoke access by email.
  - **Frontend:** new `/partners/dashboard` route, gated on having at least one `partner_business_admins` row, reusing the existing `BusinessForm`/`OfferForm`/`OfferRow` components with campaign-linking and business creation/deletion omitted (still site-admin-only). Header nav shows a "Manage Business" link for users with dashboard access.
- [x] **Business "radius of influence" view + redemption-history detail** (built 2026-08-13, no migration — reuses `contributions.location GEOGRAPHY(POINT,4326)` and its existing GIST index) — two additions to `/partners/dashboard`. New `_is_business_admin()` gate helper in `backend/app/api/routes/partners.py` (this file previously had no permission checks on any route; added real ones here rather than replicating the gap for new code). **Radius view:** `GET /partners/businesses/{business_id}/locations/{location_id}/radius-stats?radius_tier=block|neighborhood|wide` — server-side tier→meters map (250/800/2400m, never client-supplied), `ST_DWithin` against nearby `contributions` per campaign the business is linked to via `campaign_partner_businesses` (confirmed via `EXPLAIN ANALYZE` to use `contributions_location_idx`, not a sequential scan). Sparse-data risk (a near-empty radius reading as "nothing is happening") solved by returning a citywide/campaign-wide comparison number alongside the local one, plus a `floor_state: "building"` for genuinely new locations/campaigns rather than a bare zero. New `BusinessRadiusView.tsx` (tier toggle, location picker if multiple locations). **Redemption history:** `GET /partners/businesses/{business_id}/redemptions?offer_id=&limit=&offset=` — joins `partner_offers`/`profiles`/`partner_business_locations`, deliberately a JOIN not LEFT JOIN on `partner_offers` so an offer going `expired` doesn't hide its title from historical redemption records (verified: an expired offer's title still returns correctly). New `RedemptionHistoryTable.tsx` (per-offer filter, paginated "Load more", used/unused status badge). Both are new tabs in `PartnerDashboardClient.tsx` alongside the existing Offers tab. No ShareCard/map-snapshot visual and no CSV export in v1 (deferred as fast-follows, not built). → `dev-backlog-2026-07-24.md` (item 9), master backlog item 3
- [x] **Route-event check-in fix** (2026-10-31, no migration) — prod event "Bushwick Halloween Clean Up" had its pin ~900m from its drawn route (the form only used the searched address to center the map), so everyone at the route start failed the 150m check and had to use the join code. `POST /cleanup-events/{id}/check-in` now measures proximity to `COALESCE(route, location)` (anywhere in the blue route zone counts), `POST`/`PATCH /cleanup-events` snap `location` to the route's first point, `CleanupEventDetail.tsx` computes the "X away" hint against the route (`distanceToRouteMeters` in `cleanupRoutes.ts`) and the passive + tap geolocation calls now use `enableHighAccuracy`. Existing events with a stray pin are fixed by the route-aware check without a data change. The campaign map now anchors a group event's logo marker (plus its click tooltip and date label) at the route start, i.e. the meetup point, while solo/ad hoc routes keep the middle-vertex marker. Route drawing (create form picker and the in-map picker) now renders the first point as a larger green dot with a "place your starting point (the meetup point)" prompt, and the form copy states that Get directions goes to that first point, not the searched address.
- [x] **NYC neighborhoods mosaic overlay (Trash War, admin-only)** — a new campaign-independent `geo_unit_type` (`nyc_neighborhood`, seeded from NYC Open Data's Neighborhood Tabulation Areas via `backend/app/services/seeders/nyc_neighborhoods.py`) rendered as a colored mosaic layer purely for visual flavor — contributions still score against zip codes, this doesn't change scoring. A `geo_unit_adjacency` table (populated via `ST_Touches` at seed time) drives a client-side greedy graph-coloring pass on load so touching neighborhoods never share a color, and the randomized coloring order means the palette pattern differs each page load. New `GET /tiles/nyc-neighborhoods/{z}/{x}/{y}.mvt` and `GET /tiles/nyc-neighborhoods/adjacency` endpoints. Gated to `campaign.slug === "trash-war"` and admins only; hover shows the neighborhood's display name (tap-to-show with 2s auto-hide on touch devices, since MapLibre's layer-scoped hover events don't fire on mobile). Deliberately has no visible toggle in the normal UI — too visually confusing layered over the zip choropleth for a general audience — reachable only via a new admin-only gear-button dialog (`AdminDialog.tsx`) on the map, which also now hosts the "New Timed Event" trigger (relocated off its own standalone button) and a "hide admin controls until next refresh" option for screenshots/recording.
- [x] **Group-hosted cleanup events + RSVP/attendance** (migration 034) — one-off, Meetup-style cleanups organized by a group, distinct from the passive `campaign_events` multiplier system. `cleanups` gained `group_id`, `is_group_event`, and a unique `join_code`; a new `cleanup_rsvps` table (one row per attendee, `status` + `checked_in_at` + linked `contribution_id`) replaces the array-column pattern used in the sibling project, with RLS letting a user manage their own row and a group admin (`is_group_admin()`, mirrors `is_business_admin()`) check anyone in. `contributions` gained `recorded_by_user_id` for the organizer-logs-on-behalf-of-attendee audit trail. New `backend/app/api/routes/cleanup_events.py`: create/edit (organizer-gated), RSVP, check-in (join code or GPS proximity+time-window via `CLEANUP_EVENT_PROXIMITY_METERS`/`CLEANUP_EVENT_GRACE_MINUTES_BEFORE/AFTER`), and organizer log-for-attendee. The scoring tail of `POST /contributions/submit` was extracted into `backend/app/services/contribution_scoring.py::record_contribution()` (pure extraction, `/submit`'s own behavior unchanged) so the new event endpoints reuse it; `/submit` also gained an optional `cleanup_event_id` that skips the multiplier and upserts the caller's own RSVP as attended. Frontend: `frontend/src/lib/cleanupEvents.ts` client helpers, an event-creation form gated by group admin, `CampaignMap` renders event markers with the hosting group's logo, `frontend/src/components/cleanups/CleanupEventDetail.tsx` (RSVP, attendee list, join code, organizer log-for-attendee mini-form), and a geofence auto-prompt (banner deep-linking into `ContributeModal` pre-bound to the event, which suppresses the multiplier display/fetch entirely) reusing the GPS-watch plumbing already shared between `CampaignMap` and `ContributionPanel`. `cleanup_rsvps` added to the realtime publication for a live attendee count. A "Host Event" button also sits directly on the campaign map next to "Log Cleanup" (visible only to users who admin at least one group — `userGroups` now carries `isAdmin` per group, sourced from `group_members.role`), opening `HostEventModal` in `ContributionPanel.tsx`: a group picker (skipped if only one admin group), title/description/schedule/optional photo, and the same pin-drop flow (`onEnterPinPicker`) used by the panel's other modals rather than a separate embedded map picker. On success it shows the join code and refreshes the page (`router.refresh()`) so the new event's marker appears immediately. Both event-creation surfaces (`HostEventModal` and `CreateCleanupEventForm.tsx`) use `AddressAutocomplete` for address search, feeding coordinates into the existing pin-drop/map-picker flow rather than replacing it. `CampaignMap` also has a dedicated zoom-to-my-location control (`ZoomToLocationControl`), separate from the tracking-toggle button `GeolocateControl` already provides. Cleanup events can optionally set an RSVP capacity (`cleanups.max_attendees`, migration 035, nullable = unlimited); enforced only at RSVP time (not check-in) via a row-locked count in `POST /cleanup-events/{id}/rsvp`, with `CleanupEventDetail.tsx` showing spots remaining / "Event full" and disabling the Going RSVP once full. Events also carry an optional `external_link` (migration 036, `http(s)://` validated server-side) for a site/waiver/sign-up link, settable on both creation forms and shown as an "Event link ↗" on `CleanupEventDetail.tsx`. In `HostEventModal`, the coordinate priority `overrideCoords > addressCoords > gps.coords` (`submitCoords`) is now passed explicitly into "Fine-tune pin on map" instead of the parent independently falling back to raw GPS, and the GPS indicator hides once an address or pin override is set, fixing a bug where the pin picker jumped to the user's GPS location instead of a just-searched address. `MiniMapPreview` in `HostEventModal` is now `interactive` (pan/zoom) instead of static. `BusinessLocationMapPicker` (shared by the business-admin form and `CreateCleanupEventForm.tsx`) gained a one-shot `GeolocateControl` (`trackUserLocation: false`) for a "zoom to my location" button, and an optional `locationNoun` prop (default `"business"`, set to `"event"` on the cleanup form) so its help text reads correctly on both call sites. The group profile page (`/groups/[slug]`) now lists a group's hosted events via `GET /cleanup-events/group/{group_id}` (new endpoint, `is_past` computed in SQL against `NOW()` to avoid timezone drift): an "Upcoming Events" section visible to everyone, and an admin-only "Event History" section showing past/cancelled events, filtered server-side (not just hidden client-side) so non-admins never receive past/cancelled event data at all. `GET /cleanup-events/{id}` now also returns `check_in_window_start`/`check_in_window_end` (the same grace-period math already used by the check-in endpoint, `CLEANUP_EVENT_GRACE_MINUTES_BEFORE/AFTER`) and `check_in_radius_meters`; `CleanupEventDetail.tsx` displays the window and, via a passive one-shot `getCurrentPosition()` call (silent no-op on permission denial, not `watchPosition`), shows attendees whether they're currently within check-in range ahead of tapping the check-in button. `CampaignMap` renders a translucent radius circle (sky-blue, matching the event marker) around every group cleanup event marker at a fixed `CLEANUP_EVENT_RADIUS_METERS = 150` for all events (mirroring the existing trash-report radius circles; no per-event configurable radius, per explicit decision to keep event creation simple). Events also carry an optional full address split across `address_line1`/`city`/`state`/`postal_code`/`country` (migration 053, all nullable, not backfilled for pre-existing events since there's no reverse-geocoding in the codebase) — mirroring `partner_businesses`' location columns rather than one flat string. Both creation forms already resolved a typed address via `AddressAutocomplete` into all of these fields but previously discarded everything except the street line; now the full breakdown is sent alongside lat/lng and shown on `CleanupEventDetail.tsx`, formatted as a single line, next to the "Get directions" link when present.
- [x] **Cleanup routes (Beta)** — a polyline alternative to a single-point cleanup submission, usable by individuals, group members, and group events alike, crediting a single user-chosen zip among the ones the route crosses. `GET/POST` endpoints live alongside cleanup events on `backend/app/api/routes/cleanup_events.py`'s second router (`routes_router`, prefix `/cleanup-routes`): `POST /cleanup-routes/intersecting-geo-units` takes a raw GeoJSON `LineString` and runs `ST_Intersects` against `geo_units` to return the candidate zips for the picker, and `GET /cleanup-routes/{cleanup_id}` returns the shareable detail payload (route geometry, submitter, group, metrics, photos, campaign link). `POST /contributions/submit` was extended with an optional `route` (GeoJSON LineString) alongside the existing point path; when present the server re-runs the same `ST_Intersects` query itself and rejects with 400 if the client-submitted `geo_unit_id` isn't in that server-computed set, so a client can never credit a zip the route doesn't actually cross. Frontend: `frontend/src/lib/cleanupRoutes.ts` client helpers (`getIntersectingGeoUnits`, `getCleanupRoute`); `CampaignMap.tsx` gained a click-to-add-vertex `RoutePicker` mode (undo/clear/finish/cancel toolbar, Beta-badged instructional banner) reusing the codebase's existing custom-built map-picker convention, plus a distinct dashed-line rendering layer for routes separate from zip fill coloring; `ContributionPanel.tsx`'s `ContributeModal` gained a Point/Route segmented toggle (Route side Beta-badged, only shown for cleanup contributions) — Route mode swaps in the map's route picker for the location field, shows a loading state while fetching intersecting zips, an orange warning if the drawn route crosses no zips, and a chip picker to choose exactly one credited zip once it does. State for the in-progress route (live vertices while drawing, the frozen finished route, the map-picker-active flag) is owned by `CampaignPageClient.tsx` and threaded down as props to both the map and the contribution panel, mirroring the existing pin-picker pattern. New shareable route detail page `frontend/src/app/routes/[cleanup_id]/page.tsx` + `frontend/src/components/cleanups/CleanupRouteDetail.tsx` — Beta-badged heading, a bounds-fit `RoutePreviewMap.tsx` (new, sibling to `MiniMapPreview.tsx`) showing the full route with start/end markers, submitter, optional group credit, bag/pound metrics, a photo grid reusing the existing `Lightbox` component, and a back-link to the parent campaign — the findable/followable, social-shareable surface for a completed route.
  - **Fix — route-mode hotspot/multiplier staleness:** `ContributionPanel.tsx`'s nearby-hotspot-report and active-multiplier banners were being computed from the user's live GPS/pin location even in route mode, so drawing a route into a different, non-hotspot zip than the user's current location still showed the origin zip's hotspot banner. `get_intersecting_geo_units` (`cleanup_events.py`) now does a `LEFT JOIN LATERAL` per returned geo_unit computing its own currently-active `campaign_events` score multiplier (same resolution logic already used by `events.py`'s point-based `active-multiplier` endpoint), returned as `active_multiplier: {multiplier, title} | null` per zip. `ContributionPanel.tsx` now sources route mode's effective multiplier from the selected zip's `active_multiplier` (`selectedRouteMultiplier`) instead of the stale point-based `activeMultiplier`, and the nearby-report/active-multiplier `useEffect`s are gated off entirely in route mode. The "Credit which zip?" chip picker now also shows a 🔥`{multiplier}x` badge (title on hover) on any chip whose zip currently has an active multiplier, so a multi-zip route visibly shows which segment is boosted.
  - **Group event pre-planned routes:** `HostEventModal` (group event creation, in `ContributionPanel.tsx`) gained the same route-drawing capability as individual/group-member contributions — a "Draw route on map (optional)" button and `RoutePreviewMap` preview, reusing the existing route-picker plumbing (`routePickerActive`/`placedRouteVertices`, already mode-agnostic at the `CampaignPageClient.tsx` level) via a new `hostEventRouteOverride` state and a `mode === "host_event"` branch in the same transition-capture effect used for `ContributeModal`. Unlike contribution route mode, an event's route is purely decorative/pre-planning (many groups pre-plan a route and post it to social media ahead of time) — it does not affect which zip the event credits, so there's no zip-crediting chip picker here. `cleanups.route` (previously unused at event-creation time) is now populated on `POST /cleanup-events` when a route is drawn; `CreateCleanupEventRequest` gained an optional `route` field (same GeoJSON LineString validation as the contribution-submit path) and `frontend/src/lib/cleanupEvents.ts`'s `createCleanupEvent` forwards it.
  - **Social-sharing visual polish on `RoutePreviewMap.tsx`:** the hosting group's logo (`groups.image_url`, newly joined into `GET /cleanup-routes/{cleanup_id}` as `group_logo_url`) renders as a circular badge over the bottom-left corner of the route map when present; the route line now also renders repeating "▶" direction-of-travel glyphs along its length (a MapLibre line-placed symbol layer, no custom icon asset needed) so a shared screenshot shows which way the route goes; and `CleanupRouteDetail.tsx`'s map preview gained an enlarge (⛶) button opening a full-screen, larger interactive view of the same route — specifically for groups to screenshot for a social media post, per the explicit ask.
  - **Fix — group logo no longer swallows the route on zoom-out:** the `RoutePreviewMap.tsx` logo badge is a fixed-center DOM overlay, not a MapLibre layer, so it didn't shrink as the map zoomed out and would visually overwhelm the (now smaller-rendered) route line. It now tracks the map's `zoom`/`load` events and scales itself down (`transform: scale()`, floor 0.4x over 4 zoom levels below the initial fit) the same way `CampaignMap`'s existing `getEventMarkerScale` keeps point markers legible across zoom.
  - **Event-route visibility on `CampaignMap`:** event-linked routes previously rendered an near-identical "🧹" midpoint marker right next to the event's own point marker (same glyph, same styling, same general spot — since a route is drawn centered on the event's meetup point), making it easy to miss that a route existed at all. Both point-based and route-based upcoming cleanup events also now show a small always-visible date/time pill (`createDateTimeLabelMarker()`) above their marker, so a glance at the map shows when an event is happening without a click. (The route midpoint glyph and the "zone" corridor mentioned in the original version of this note were superseded — see the follow-up entry below.)
  - **Route marker legibility, group logos, and a true buffer corridor (follow-up):** the route midpoint marker's emoji glyph (previously "🛤️") rendered inconsistently small across platforms, so it was replaced with a small inline SVG route pictogram (two dots joined by a dashed line) injected via `el.innerHTML` for crisp, font-independent rendering; the point-event "🧹" marker is unchanged. Route markers now also show the hosting/attached group's logo as a circular badge, same as point-event markers — `list_campaign_cleanup_routes` (`cleanup_events.py`) gained a `LEFT JOIN groups` returning `group_id`/`group_name`/`group_logo_url` for any route with a group attached, not just event-linked ones. The old `cleanup-routes-zone` line-width hack (and its `metersToPixelWidth()`/`zone_w10`/`zone_w16` helpers) has been fully removed and replaced with a real geodesic buffer: `list_campaign_cleanup_routes` computes `ST_AsGeoJSON(ST_Buffer(route::geography, 150))` for event-linked routes, rendered client-side as a `cleanup-routes-buffer` fill+line layer pair styled identically to the existing point-event radius circle for direct visual parity. `RoutePreviewMap.tsx` (the shareable route detail page's map) now matches the main map's look: a 3-way Terrain/Streets/Satellite basemap switcher (same `setStyle()` + re-add-layers-on-`style.load` pattern used by `CampaignMap`'s own switcher) and route-line coloring/casing that matches `CampaignMap` (`#0284c7` for event-linked routes, `#f59e0b` for individual ones, white casing underneath).
  - **Fix — route contributions weren't fully attributed:** `record_contribution` (`contribution_scoring.py`)'s no-location `contributions` INSERT branch (the one every route submission takes, since routes only carry a polyline, never lat/lon) hardcoded SQL literals `NULL` for `geo_unit_id` and `FALSE` for `location_verified` instead of using the already-correctly-computed function parameters. This didn't break the headline "claimed territory" response (the `territory_claims` upsert uses the `geo_unit_id` parameter directly, independent of the `contributions` row), but it did silently break anything joining back through `contributions.geo_unit_id` — notably the "top contributor" resolution that sets `territory_claims.claimed_by_user`/`claimed_by_group`, which came back `NULL` for every route-based claim.
  - **Loop-closing snap in `RoutePicker.tsx`:** since most routes are circuits, clicking near the start vertex (within 20m, haversine) now snaps the new point exactly onto the start instead of leaving a stray closing node, with an inline "Route closed — click Undo to reopen" hint replacing the point-count indicator.
  - **Point-event map parity with route events:** `CleanupEventDetail.tsx`'s point-based (single lat/lng) event map now matches the route-based event map's feature set instead of showing a bare static preview — `RoutePreviewMap.tsx` was generalized to accept an optional `point`/`pointRadiusMeters` in place of `coordinates`, branching internally between bounds-fit (route) and center+zoom (point) map init, and between a route-corridor buffer and a circle-polygon buffer (`event.check_in_radius_meters`) for the zone-toggle layer. Point events render the same sky-blue glow badge marker (group logo, 🧹 fallback) used by `CampaignMap.tsx`'s own event markers, and get the same basemap style toggle and enlarge/screenshot behavior route events already had.
  - **Late-submission flag for cleanup events:** group-event territory claiming was confirmed intentional — each attendee's contribution is scored and credited independently (its own `contributions` row + its own additive `territory_claims` upsert), there is no pooled group total, and submission is deliberately unrestricted by time (no hard cutoff). What's new: `GET /cleanup-events/{id}` now computes `is_late` per attendee (`contributed_at > COALESCE(scheduled_end, scheduled_start) + 24h`) and `CleanupEventDetail.tsx` shows a small amber "Late" badge next to any late attendee — visibility only, doesn't block submission or change scoring.
  - **Event organizer promotion/demotion:** group admins can promote/demote any attendee to co-organizer (`POST`/`DELETE /cleanup-events/{id}/organizers`), giving them the same event-management rights (log-for-attendee, log-team-total, editing) as the event's creator — surfaced in `CleanupEventDetail.tsx`'s attendee list as an "Organizer" badge plus a promote/demote link, gated to existing organizers. Migration `042` adds the `cleanup_event_organizers` table; `041` backfills each event's creator as its own first organizer row.
  - **Team-total logging — organizer-entered total split as individual per-attendee credit:** closes the gap where group events with no individual self-logging left most attendees with zero credit. `POST /cleanup-events/{id}/log-team-total` lets an organizer enter one bags-or-pounds total for the whole event and splits it as an equal point share across an organizer-chosen attendee pool (checked-in-only or everyone RSVP'd "going"), with an optional collapsed "Advanced options" per-attendee override (capped at the entered total, can't inflate it) — each attendee gets their own `contributions` row under their own `user_id` (not one lump sum credited to the organizer), so territory credit lands on the people who actually did the work. Re-running the endpoint (e.g. after more people check in) only credits newly-eligible attendees, never double-credits. `record_contribution` (`contribution_scoring.py`) gained an `allow_explicit_value` opt-in flag so this endpoint's pre-computed split share can bypass the normal bag-derived scoring — defaults closed, so the public self-log endpoint still can't have its `value` field trusted directly (would otherwise let a client spoof points). Migration `043` adds `cleanup_team_total_logs` for a per-submission history, shown in the UI alongside the form. Non-negative validation was added/unified across bags, pounds, and per-attendee overrides on every logging path (`ContributionRequest`, `LogForAttendeeRequest`, `LogTeamTotalRequest`), and all three logging UIs ("Log a cleanup," "Log for them," "Log team total") now share one disabled-submit-button behavior on negative input instead of three inconsistent outcomes.
  - **Fixed: `log-for-attendee` bugs (pounds ignored, wrong bags shown, crash):** it was reusing the event's own `cleanups` row for every attendee instead of a dedicated row per attendee (unlike self-log), which made displayed bags/pounds always read the shared row (usually 0) and crashed `GET /cleanup-events/{id}` (`array_agg`/"cannot accumulate empty arrays") once 2+ attendees were logged this way; `pounds` was also accepted by the request model but never passed to scoring, silently awarding 0 points. Fixed by giving each attendee their own `cleanups` row and scoring pounds via `POUND_VALUE` when provided. `OrganizerLogButton`'s "Log for them" modal now shows small bags, large bags, and pounds inputs together with a "By bags"/"By pounds" scoring-method picker and live points preview, matching `LogTeamTotalForm`'s pattern.
  - **Fixed: territory summary card mislabeled points as "bags":** `TerritoryPanel` (`CampaignMap.tsx`) displayed `total_value`/`contribution.value` — the weighted point value (small bag = 1 pt, large bag = 3 pt, or 0.5 pt/lb for pound-based team-total logging) — under the label "bags," which over/understated the actual physical bag count depending on the small/large mix and didn't correspond to a bag count at all for pounds-based contributions. Relabeled to "points" everywhere it's `.value`/`total_value`-driven (territory total, group-battle breakdown bars, recent-activity contribution list, and the `territory-fill` hover tooltip); genuine bag-count displays (`metrics_small_bags`/`metrics_large_bags`/`total_small_bags`/`total_large_bags`) were left as "bags." Added a "ⓘ" info modal next to the territory total explaining the point values and pounds conversion. `TerritoryPanel` only backs `territory`-type campaigns (Trash War) — Solarpunk (`hex_bloom`) has its own separate `HexPanel`, and Touch Grass (`heatmap`) has no territory tiles/zip info card at all (early-returns before the `territory-fill` layer is added), so this fix and its follow-ups are Trash-War-only; nothing to change for the other two. Follow-up: also added a real physical bag count line ("N bags picked up") below the points total, summed client-side from `cleanups.metrics_small_bags`/`metrics_large_bags` for the geo unit (not `.value`) — points rank the territory, bags reflect actual impact, and the two intentionally don't always match. Second follow-up: both the zip total and the per-contribution Recent Activity rows now show the small/large split, not just a combined count — the recent-activity split comes from `contributions.cleanup_id` embedding `cleanups(metrics_small_bags, metrics_large_bags)`, so it's only shown for contributions with their own dedicated cleanup row (self-log, log-for-attendee); team-total-split credit (`cleanup_id IS NULL`) still shows points only. Third follow-up: the "ⓘ" info button got a larger invisible tap target (`p-2`/`-m-2`, ~36px) for mobile without changing its visible size; still reported too small, so replaced with a proper 32px circular button with a visible background (`h-8 w-8 rounded-full bg-zinc-800`). Info modal copy also had its em dashes removed. Fixed regression: the per-contribution `cleanups(...)` embed added for the small/large split was ambiguous — `contributions` has two FKs to `cleanups` (`cleanup_id` and `cleanup_event_id`) — so PostgREST rejected the query and silently emptied Recent Activity for every zip; fixed by disambiguating with `cleanups!cleanup_id(...)`.
  - **Photo-only add to an event's gallery:** any attendee can add a photo directly to an event's Photos section without going through any bags/pounds logging flow — no points, no territory credit, no `contributions` row. New standalone `cleanup_event_photos` table (migration `044`, no per-user bag/pound attribution) + `POST /cleanup-events/{id}/photos`, merged into `GET /cleanup-events/{id}`'s existing flattened `photos` array alongside contribution-derived photos. `CleanupEventDetail.tsx`'s Photos section header gained an "Add a photo" button, shown to any logged-in attendee on a non-cancelled event regardless of organizer status.
  - **Stats bar: split "bags collected" into small/large/pounds:** the campaign stats bar (`CampaignStatBar` in `CampaignPageClient.tsx`) previously showed one combined "Bags collected" figure for Trash War; it now shows a "Total bags" stat (`smallBags + largeBags`) alongside Territories claimed / Contributions / Hotspots, sourced from a campaign-wide `SUM` of `cleanups.metrics_small_bags/large_bags/pounds` (fetched server-side, kept live via a `cleanups` INSERT/UPDATE realtime subscription). On mobile the bar defaults to a single non-wrapping row (with `overflow-x-auto` as a fallback), and a dropdown arrow next to "Total bags" reveals a second row — a centered, visually-grouped pill — with the "Small bags" / "Large bags" / "Pounds" breakdown (pounds hidden when zero). On desktop (`sm:` and up) all stats, including the breakdown, show inline in a single row with no click needed, also falling back to horizontal scroll if it ever overflowed.
- [x] **Report-a-photo (App Store UGC requirement):** every user-submitted photo surface now has a working flag/report control, closing the gap flagged during app-store-listing review (`problem_reports` photos already had their own flag mechanism and were out of scope here). New generic `content_flags` table (migration `071`) + `POST /api/content-flags` (`backend/app/api/routes/content_flags.py`), mirroring the existing `problem_report_flags` dedup-by-unique-constraint + threshold-based auto-hide pattern (`game_settings.flag_auto_hide_threshold`, default 3). Four `content_type`s cover every remaining photo surface: `contribution_photo` (map marker photos on collage/hex_bloom campaigns → nulls `contributions.photo_url` on auto-hide), `cleanup_log_photo` (contribution-derived entries in `cleanups.image_urls`, which have no per-row id of their own — `cleanup_events.py`'s photo aggregation now zips each flattened URL against its parent `cleanups.id` via `array_agg` so it can still be uniquely targeted → `array_remove`s the URL on auto-hide), `cleanup_event_photo` (standalone `cleanup_event_photos` rows → row delete on auto-hide), and `avatar` (`profiles.avatar_url` → nulled on auto-hide). New reusable `ReportPhotoButton.tsx` client component wired into: `CampaignMap.tsx`'s photo-marker lightbox (threaded a new `userId` prop down through `CampaignPageClient.tsx` → `CampaignMapWrapper.tsx`), `CleanupEventDetail.tsx`'s event photo gallery (via a new optional `renderActions` render-prop on the shared `Lightbox.tsx`, unused by `ContributionPanel.tsx`'s separate problem-report photo lightbox), and `users/[username]/page.tsx`'s profile avatar (shown to other logged-in users viewing someone else's profile, not the profile owner). Scoped out of this pass: `ZipPanel`/`HexPanel`'s secondary aggregated photo-thumbnail strips (`reportPhotos`, `cleanupPhotos`, `HexPhoto[]`) remain preview-only, since their underlying data carries no per-photo id to flag against.
- [ ] **Bug — problem report submissions can be silently rolled back by the push-notification cascade:** `submit_problem_report` (`problem_reports.py`) inserts the report and calls `_check_report_triggers` in the same DB transaction, committing both together. When a report crosses the hotspot threshold, the `campaign_events` insert fires `on_campaign_event_insert` → inserts into `user_notifications` → fires `on_user_notification_insert_push` (migrations `062`/`063`) → `net.http_post(...)`. Hit in prod 2026-08-08 (TestFlight): `pg_net` wasn't enabled on the prod Supabase project, so `net.http_post` threw `InvalidSchemaNameError: schema "net" does not exist`, which propagated up and rolled back the whole transaction — the user's problem report itself was lost, not just the hotspot event. Enabling `pg_net` in the Supabase dashboard fixed this specific trigger, but the underlying coupling is still there: **any** future failure in the notification/push chain (bad Vault secret, Edge Function down, FCM outage) will still silently eat a problem report submission the same way. Needs a real fix — wrap `_check_report_triggers` (or the notification cascade generally) so a failure there logs but doesn't roll back the primary report insert.
- **Group cleanup events + active map multipliers** — group-hosted cleanup events currently never apply a score multiplier, even if an active `campaign_events` multiplier is running over the event's geo_unit at the time (`record_contribution`'s `apply_multiplier` is hardcoded `False` for both the self-log-via-`cleanup_event_id` and organizer-log-for-attendee paths). Long-term this is probably wrong — an event happening during a "double points" window should likely still get the boost — but needs real design work first: does the multiplier apply only if the event's location is inside the multiplier's geo_unit, does a multiplier that starts/ends mid-event get prorated, and does this reopen the "predictable points regardless of when a group schedules" property called out in `backend/docs/cleanup-events-flow.md`. Revisit before changing the `apply_multiplier=False` calls.
- [x] **Global Geo Stats page (`/leaderboard`) — interactive drill-down map + stat-card detail views** — extends the existing `GeoStatsExplorer.tsx` breakdown (interval filter, borough/neighborhood/zip drill-down list, top users/groups) with a visual layer. New `GET /api/geo-units/{geo_unit_id}/bbox` (`geo_units.py`) returns an arbitrary geo unit's centroid + bbox (existing endpoints only covered zip/UK-postcode-district lookups by code), used to `fitBounds`/`flyTo` the map when the drill-down focus changes. New `GeoStatsMap.tsx` renders the current level's MVT tiles (`nyc_boroughs`/`nyc_neighborhoods`/campaign territory tiles, reusing the existing tile endpoints — no new tile infrastructure) as a MapLibre choropleth: since tile features carry no app-level stat data, colors are computed client-side via a quantile-rank `match` expression keyed on `geo_unit_id` against an emerald ramp; clicking a shape calls the same `drillInto()` used by the list rows, so map and list navigation stay in sync. The 4 summary stat cards (pts/contributions/contributors/groups active) are now clickable, opening `StatDetailModal.tsx` with a distinct hand-rolled SVG visualization each (no charting library in the project): pts → 30-day daily trend bar chart backed by a new `GET /api/campaigns/{campaign_id}/geo-stats/trend` endpoint (scope-filtered identically to the main geo-stats endpoint via a new shared `_scope_filter()` helper in `leaderboard.py`); contributions → ranked bar chart of children breakdown by geo unit (falls back to ranked-by-contributor when no drill level is active); contributors/groups active → ranked bar charts from the already-fetched `top_users`/`top_groups`. Drilling all the way down to a terminal (zip-level) unit previously blanked the map entirely, since `level` becomes `null` once there's nothing left below to drill into — fixed by deriving a synthetic single-item "self view" `ChildUnit[]` from the focused unit + its own aggregate whenever `levelsBelow()` is empty, so the map still renders (highlighting just that unit, `onDrill` a no-op) instead of disappearing. `/geo-stats` also now returns `small_bags`/`large_bags`/`pounds` alongside `total_value` for the aggregate, `top_users`, `top_groups`, and `children` (zip-level via exact join, neighborhood/borough-level via a dedup-before-join CTE to avoid double-counting team-split cleanup events matched multiple times by the spatial join), surfaced in the UI as a "bags collected" summary tile and a conditional bags column on each breakdown/group/individual row (hidden on mobile, shown only when nonzero). Verified via `tsc --noEmit` (clean), `eslint` (no new errors beyond pre-existing `set-state-in-effect`/ref-during-render warnings already present elsewhere in these files), and live curl checks against the running dev backend confirming correct bag/pound totals at both campaign-wide and borough-scoped levels; not yet exercised in a live browser session.
- [x] **Group data portal (Phase 1 + CSV export)** — deep-dive stats page at `/groups/[slug]/stats`, reachable from a new "Stats" button on the group profile page's action row. New `GET /api/groups/{group_id}/stats` (`groups.py`, `_compute_group_stats`) reuses the `/geo-stats` dedup-before-join CTE pattern (avoids overcounting bag/pound metrics from team-split cleanup events) scoped by `group_id` instead of geography, with the same `interval` filter convention (today/week/month/all). Returns one block per distinct campaign the group has activity in rather than summing across campaigns — points/bags/lbs aren't comparable units across campaigns, same trap flagged for Community Goals scoping. All group members can view; `GET /api/groups/{group_id}/stats/export.csv` (gated via `_is_group_admin`) is admin-only. While scoping this, found and deliberately left unfixed a pre-existing gap: `/submit`'s self-logging path never server-side-checks that the caller is a member of the `group_id` they submit against — not fixed because the client UI (`ContributionPanel.tsx`) only ever offers the caller's actual `userGroups`, so it's not reachable through normal use; flagged for awareness if a public API surface is ever exposed. Not yet built: shareable visualization export, map snapshot export, Excel export, historical import — see `group-data-portal-scoping-2026-08-11.md`.
  - **Custom day/week/month navigation (Today/This Week/This Month/deep-dive pages):** both `/groups/[slug]/stats` and the admin deep-dive page previously only showed the *current* today/week/month period. `resolve_stats_window()` (new `backend/app/services/stats_window.py`) replaces the old `date_trunc(unit, now())`-with-no-upper-bound resolution used at every interval-filtered endpoint in `groups.py`, accepting an optional explicit `start_date`/`end_date` (YYYY-MM-DD) pair that takes priority over the bare `interval`, with a matching upper bound (`< end`) added everywhere a lower bound (`>= start`) already existed — letting any past day/week/month be queried, not just the current one. Trend-chart bucketing (`_compute_group_trend`, `get_group_geo_stats_trend`) switched from a literal `interval == "today" ? hour : day` check to a span-based rule (hour/day/week/month buckets keyed off the resolved window's actual length), since a custom range can now span anything from one day to years. Frontend: new shared `frontend/src/app/groups/[slug]/stats/statsWindow.ts` (`StatsWindow = { interval; anchor }`, `shiftAnchor`, `statsWindowParams`, `detailedIntervalLabel`) and `IntervalPicker.tsx` (existing Today/Week/Month/All pills plus, for non-"all" intervals, prev/next arrows and a native date-jump input) replace 4 independently-redeclared local `Interval` types across `GroupStatsView.tsx`, `GroupStatsAdminView.tsx`, `GroupGeoStatsExplorer.tsx`, and `GroupStatBreakdownCharts.tsx`; `MemberDrilldownModal.tsx` also wired through. "All Time" keeps no navigation, since it has no single anchor date.
  - **Admin deep-dive page: 7 usability fixes.** (1) Bags trend chart (`GroupTrendChart.tsx`) now renders small/large as two side-by-side bars per bucket (emerald/sky) with a small legend, instead of collapsing them into one bar. (2) Breakdown donut charts (`GroupStatBreakdownCharts.tsx`) gained "By Zip Code" (frontend-only, reuses the existing `children_level=zip` support on `/geo-stats`) and "By Type" slices — the latter backed by a new `GET /api/groups/{group_id}/stats/type-breakdown` endpoint grouping points by `CASE WHEN cleanup_event_id ... 'event' WHEN cleanup_id ... 'individual_log' ELSE 'manual'`. (3) The admin deep-dive's "Activity Map" section (`GroupEventsMap.tsx` — the events/contribution-points map, distinct from the "Geographic Deep Dive" section's `GeoStatsMap.tsx`) gained a compact legend strip under the map: green dot = contribution location, blue/amber/gray dots = upcoming/ongoing/past event. (The shared `GeoStatsMap.tsx`, used by both the "Geographic Deep Dive" section and `/leaderboard`, separately also gained its own legend strip — activity-ramp gradient plus, when rank coloring is on, gold/silver/bronze swatches — as part of item 4/5 work below, though the user's original "legend for the activity map" ask specifically meant the `GroupEventsMap.tsx` one.) (4) Fixed `GeoStatsMap.tsx`'s bbox-fit auto-zoom: `top3()` was including zero-value units in its top-3-by-value pick, so drilling into a sparsely-populated area could zoom to arbitrary empty units instead of falling back to the parent's full extent — now filters to `total_value > 0` first. (5) The group deep-dive's map previously passed `useRankColors={false}`, opting out of the gold/silver/bronze choropleth coloring that `/leaderboard`'s map already had by default (list rank badges were already consistent) — now matches. (6, 7) `GroupGeoStatsExplorer.tsx`'s and leaderboard `GeoStatsExplorer.tsx`'s top-members/individuals lists rendered plain initials instead of the shared `Avatar` component, even though `avatar_url` was already present in both `TopUser` payloads — both swapped to `<Avatar />`, matching the app's main members list and `MemberDrilldownModal.tsx`. ("Top Groups" on `/leaderboard` intentionally left as initials — represents groups, not users.)
- [x] **Event-redeemable offers** (migrations `081`-`083`, scoped in `event-redeemable-offers-and-nearby-business-suggestions-scoping-2026-08-26.md`) — lets a business offer attend-and-redeem freebies to a specific group cleanup event's attendees, resolving the doc's open question 1 toward a per-attachment model rather than either of the originally-proposed group-scoped or proximity-scoped designs: `partner_offers.event_eligible` (migration `081`) is an orthogonal flag (a spend/threshold offer can also be event-eligible), and an organizer attaches a specific event-eligible offer to their specific cleanup event via a new `cleanup_event_offers` junction row (created from `NearbyPartnersPanel.tsx`, shown in both `CreateCleanupEventForm.tsx` and `ContributionPanel.tsx`'s duplicated host-event flow) rather than the doc's proposed `event_group_id` (which would have made the offer apply to every event a group ever hosts). A pure `event_only` redemption mode (migration `082`, added to the existing `spend`/`threshold` CHECK) covers offers with no points price at all — `PartnersBrowseClient.tsx`, `CampaignMap.tsx`, and `campaigns/[slug]/page.tsx` all show an explanatory message instead of a disabled buy button for these. Eligibility at redemption time checks the attendee checked into the specific attached cleanup within `EVENT_OFFER_REDEMPTION_WINDOW = 4h` after the event's check-in window closes (`backend/app/api/routes/partners.py`), not the doc's proposed "any past event from the group within N days" — deliberately tighter, reading as "thank you for today's cleanup" rather than ongoing group VIP status. Redemption surfaces inside the event itself (`CleanupEventDetail.tsx`'s `EventOfferRedemptionCard`), resolving the doc's open question 5, not folded into the general points-redeemable browse list. Offers are still admin/business-dashboard-created (`OfferForm.tsx`), resolving open question 2 toward the doc's recommended v1 (no self-serve group-side offer creation). An organizer can optionally cap redemptions per event-attachment (`cleanup_event_offers.max_redemptions`, migration `083`, nullable = unlimited, default) — e.g. "only the first 20 attendees" — enforced in `redeem_offer` via a `SELECT ... FOR UPDATE`-then-count check (mirrors the existing `max_total_redemptions` pattern) against a new `partner_redemptions.cleanup_id` column (migration `083`) that attributes each event redemption to the specific event it came through; `CleanupEventDetail.tsx` shows "N of M left" / "Fully claimed" once hit. Piece 2 (nearby-business proximity suggestions at event creation, contact-email field, `GET /partners/nearby`) was not built in this pass — still open per the scoping doc. When an offer is attached to an event, the business's admins (To) and the organizer (CC) are emailed via a new `POST /partners/offers/{offer_id}/events/{cleanup_id}/notify-attachment`, called from both `CreateCleanupEventForm.tsx` and `ContributionPanel.tsx` right after their `cleanup_event_offers` insert; a failed send never blocks event creation. Email is sent through a new general-purpose `send_email()` service (`backend/app/services/email.py`) that calls Resend's HTTP API directly (no new SDK dependency), from `notifications@frontlinemaps.com`, BCC'd and Reply-To'd to `frontlinemapsapp@gmail.com` on every send regardless of kind, and logged to a new `emails_sent` table (migration `084`, no RLS, backend-only) so future email kinds reuse the same audit trail. Migrations `082`-`084` were applied to the local dev DB only (`supabase migration up --local`); not yet applied to prod.
- React Native app sharing API and auth layer
- Collective Action Fund (legal review required — pooled donation vehicle with voting)
- Campaign creation tools for verified groups
- Weather API integration for dynamic environmental events
- Advanced moderation layer for user-generated content
- Ground Truth (Campaign 5) — crowdsourced global news map

### Post-Beta: Additional Sign-In Methods
Supabase supports additional OAuth providers with minimal effort — each requires enabling the provider in the Supabase dashboard, adding a client ID/secret env var pair, and wiring a sign-in button in the login/signup UI. Candidates to evaluate:
- **GitHub** — natural fit for early adopters and tech-adjacent users
- **Apple** — required for iOS App Store compliance once mobile app ships
- **Discord** — strong fit for community/gaming-adjacent campaign types
- **Twitter/X** — high reach for civic action campaigns (Road to Independence, BRAINROT)
- **Passkeys / magic link** — passwordless options Supabase supports out of the box; lowers friction for non-technical users

- [x] **Plus monetary incentives** (built 2026-10-15, migration 119, admin preview only) - early access window on newly funded sponsored sites and areas (`plus_early_access_hours`, default 48, locked for non-Plus in `list_sites`, `list_group_areas`, `claim_site`, `validate_event_pool`), per-group-per-pool earning cap (`sponsored_default_cap_per_group_usd`, multiplied for Plus groups), and Plus groups can opt in to direct sponsorship (`groups.open_to_sponsors`, `sponsor_pitch`, `group_support` model, `GroupSponsorCard`, `GroupSponsorSettings`) which queues a direct allocation through the existing review and manual payout flow. Rewards perk is copy only. See `payments-v2-test-plan-2026-10-15.md` section 7.

### Payments v2 (branch `money-and-payments`)

Built, admin-only until `payments_enabled` is turned on: Frontline Plus subscriptions (individual and group, Stripe Checkout and billing portal, deduped webhook), sponsorships (site, group area, general fund), sponsored cleanups with per-bag or flat payout rules and pool holds, allocation review queue, and the Impact page. Migrations 109-120.

**Payments meeting batch (2026-11-10, local only, migrations 139-142 not on prod).** See `payments-meeting-notes-scoping-2026-11-10.md`.
- [x] Earn/Hire tab split, Hire page with post a job, browse cleaners, bookings, sponsor a cleanup
- [x] Mandatory live route tracking (native app), time on site, end photo with bags confirmation, flagged-job override
- [x] Optional "ok to leave bags at my house" with a participants-only drop-off address
- [x] Pooled sponsorships (migration 142): start, chip in via Stripe Checkout, auto-fund at goal, refund on expiry or cancel
- [x] Pool payout options + missed-goal flow (2026-11-14, migration 155 `155_pool_missed_goal.sql`, local only): the form's Money step is an overall goal (default $1,000) plus pick-one choices (pay per cleanup, pay per bag, interim "pay people who show up" equal split for areas). No "decide later". The starter can change the plan (`POST /sponsorship-pools/{id}/plan`) until the first payout. A pool that misses its deadline with money raised moves to `goal_missed`; the starter chooses run with what was raised (`/run`), extend (`/extend`) or cancel and refund (`/cancel`); after 14 days of nothing, everyone is refunded. UI: `PoolManage.tsx`.
- [x] Pool batch 2 (2026-11-14, migration 156 `156_pool_group_handoff_vote.sql`, local only; code written, type-checked, NOT yet exercised end to end): group hand-off (group admin accepts or declines on the pool page, 7-day ignore or decline returns the choice to the starter, who then has 14 days before a refund; accepted area is directed to that group only) and contributor vote (one contributor one vote, 7 days, locked once chosen, no votes = refund). Pool page now covers every status for the starter and for regular viewers (`PoolManage.tsx`, `PoolRespond.tsx`).
- [x] Pool batch 3: jobs budget (2026-11-14, migration 157 `157_pool_jobs_budget.sql`, local only; code written and type-checked, NOT yet exercised end to end): a funded pool becomes a balance the starter spends by posting marketplace jobs (inside the pool's site or area, capped at the remaining balance, no card and no fee). The starter cannot approve their own jobs; contributors approve or dispute completed work, the cleaner is paid by Stripe Connect transfer from the platform balance, an admin can freeze, and unspent money is refunded pro rata on close or after 90 days. Pages: pool page jobs panel, `/fund/pools/[id]/post`.
- [x] Pools fund a site or a group area with any payout rule (migration 154, 2026-11-14); open pools show a progress-ring pin on the map and funded ones a "Community funded" badge. Future directions in crowdfund-pools-future-directions.md
- [x] Public browsing (2026-11-14): logged-out visitors can view /earn, /fund, job pages, pool pages, cleaners and the sites map once payments are on for everyone (preview + enabled, plus marketplace_enabled for jobs). Backend reads use `optional_user`; job addresses and bag drop-off stay hidden from non-participants. Actions (chip in, claim, accept, request a booking, post, sponsor, create a pool) are locked behind a log in / sign up prompt (`LoginPrompt`, `ensureLoggedIn`). Pool pages show contributor names to visitors; confirm that is wanted.
- [x] Route rename and Earn/Fund chooser (2026-11-11): `/sponsorships` to `/earn`, `/marketplace` to `/fund`, cleaner profile at `/earn/profile`, old paths redirect (307); one page each with a "What do you want to do?" chip row (`DoChooser`) that also sets the map filter (`?do=`); separate "Take a job" page removed; smaller map filter, basemap and Layers controls
- [x] Admin "Route review" list in marketplace moderation
- [x] Cleaner profile completeness meter and badges
- [x] Stripe-hosted tax and ID capture, agreement updates (tracking consent, contractor and 1099 e-delivery, snow wording)
- [x] Snow area/salt variant, re-point FlowGuide walkthroughs to Earn/Hire
- [x] Job categories now live in the `job_categories` table (migration 147) with admin Settings > Job categories (add, edit, delete, toggles for bags, finish photo, land permission, hazard risk, order, icon); Park renamed Nature; drain requires bags with optional photo; type chip/icon shown on job lists, details and map pins; info sheet explains each category; picker ordered by expected use
- [x] Job type polish: per-category accent colors (migration 148), color-coded chips and filter-tile icons, admin categories table with sticky header, horizontal scroll and drag reorder, hazard-risk UI (chip triangle, notice, required acknowledgement; no hazardous category seeded), an "all job types" explainer sheet on /earn?do=jobs and /fund/post, an info button on the job detail page, and Trash War map pins that show the type icon with the type name in the popup. Also: a "Good for businesses" corner badge on Sidewalk (admin-editable `badge` column, migration 149) with business wording in its description, and job size descriptions (small, medium, large, hardcoded in `lib/jobSizes.ts`) shown in the guide sheet, post form, job cards, job detail and map popups.
- [x] Job types reworked to 8 flat types (litter, lot/vacant, sidewalk/curb, storm drain/grate, park/nature, yard cleanup, snow, beach/lake); drain and snow skip the bag step; lot/park/beach need a land-permission checkbox; hazard policy text on job and sponsor forms

**Work left on payments and money flow:**
- Stripe Connect payouts and KYC for earners. Today "Mark paid out" and "Mark released" only record state; no money moves out.
- Legal and tax review before real money moves either direction.
- Stripe account setup and real checkout and webhook testing.
- Sponsor reward fulfillment (manual today).
- Store bag count on allocations, cap-reason reporting, allocation review paging, changing sponsorship after event create.

See the Deploy runbook in `payments-v2-scoping-2026-10-15.md` and `payments-v2-verification-checklist-2026-10-16.md`.
- [x] **Payments feedback pass (2026-11-11, migration 144 local only)**: Earn toggle between sponsored sites and neighbor jobs, condensed payouts card, two action tiles, one-line job filters, `open_to_additions` and top-ups (`topup_of`) with Add money buttons and map + markers, pools repositioned as crowdfunding, sponsor-vs-hire guide card and walkthrough steps, tab renamed to Fund (placeholder, `lib/rewardsLabels.ts`). Not done: single combined map of sites and jobs. Untested on real Stripe: top-ups.

- [x] **Earn/Fund map pickers and area limits (2026-11-12, migration 146 applied to local DB only)**: Sponsor page is "Fund a cleanup" with aligned Cleanup site and Group area tiles; "Sponsor or hire?" explainer is a modal button (`InfoModal`). Post a job and sponsored-area map pickers (`ShapePickerMap`) now refuse a corner at draw time if it would cross lines, exceed 60 vertices or exceed the size cap, and use a single Layers button for the basemap. Both builders show a Size meter with Min and Max, sizes shown in sq mi. Every size limit is an admin game setting stored in imperial units (migration 146), read by the backend (`size_limits()` in `game_settings.py`) and the frontend (`useLimits()`), with the shipped values as fallbacks: job drawn area 500 sq ft to 0.1 sq mi (`marketplace_job_min_area_sqft`, `marketplace_job_max_area_sqmi`); sponsored drawn area 21,528 sq ft to 2 sq mi (`sponsored_area_min_sqft`, `sponsored_area_max_sqmi`); pin radius 25 to 1000 ft (`marketplace_pin_radius_min_ft`, `marketplace_pin_radius_max_ft`); max points 60 (`marketplace_max_vertices`); max geo units 10 (`sponsored_max_geo_units`); circle radius 100 to 1000 ft, not used by any screen, API only (`sponsored_circle_radius_min_ft`, `sponsored_circle_radius_max_ft`). Picked geo units (neighborhoods, zip codes, up to 10) skip the size limits on frontend and backend. A too-small drawn job suggests Drop a pin. The backend also validates job polygons (vertex cap, coordinates, `ST_IsValid`, min and max area). Pin radius for job pins and sponsored site claim radius is shown in feet, 25 to 1000 ft, default 150 ft (stored in meters, converted from the feet settings with rounding, enforced in `sponsored_cleanups.py` and `marketplace.py`). Note 1000 ft is about 0.11 sq mi, slightly above the 0.1 sq mi job draw max. Migration 146 is not in `supabase/combined_139_145.sql` and not applied to prod.
- [x] **Weekly earning ceiling and sponsored-site fraud rules (2026-11-14, migration 151 applied to local DB only)**: the sponsor-facing "most one person can earn" field and the per-site and daily dollar caps are gone (game settings `sponsored_default_cap_per_user_usd` and `sponsored_daily_cap_per_user_usd` deleted; `cap_per_user_cents` column kept but ignored). Replaced by one rolling 7-day ceiling on everything a person earns through the app (jobs, sponsored sites, group payouts): `earning_weekly_ceiling_usd` $200, `earning_weekly_ceiling_plus_usd` $500. The payout that crosses it is paid through normal review; afterward the person is blocked from taking jobs (`take_job`, `accept_direct_job`) and claiming sites until back under (`services/earning_limits.py`; `/api/sponsored/my-limits` now returns the weekly shape). Once per site per local day per person (client sends its IANA timezone, UTC fallback), paid in full whatever the size. A `one_winner` marker on single-payout sites exempts them from both. Fraud checks: sponsors cannot claim their own site or be paid through a group they created; admin allocation review shows flags for accounts newer than `fraud_new_account_days` (7), repeat payouts from one site in 30 days, and back-to-back payouts across sites by the same sponsor. Same device or IP is not flagged because it is not recorded. UI: weekly bar on Earn, lockout banner on site lists and the take-job card, once-a-day wording on site cards and map popups, rewritten sponsor summary. Needs migrations 146-151 applied to prod by hand.
- [x] **Group sponsored-area earning limits** (2026-11-14, migration 152, local only until applied to prod) - a group can host one event per sponsored area per local day (client `timezone` sent on event create), plus a rolling 7 day group earning ceiling (`earning_weekly_ceiling_group_usd` 500, `earning_weekly_ceiling_group_plus_usd` 1000). Event creation is blocked while a group is at its ceiling (`validate_event_pool`). Replaces the per-group-per-pool cap. Group admins see usage on the group page (`GroupEarningLimit`, `GET /groups/{id}/earning-limit`). "Show in list" highlight now stays until another card is chosen (`lib/flashRow.ts`). Limit notes only show at 80% or more of the ceiling (`FORCE_SHOW` and `FORCE_SHOW_LIMIT` review flags are off).
- [x] **Group sponsored earnings history** (2026-12-01) - group admins see a "Sponsored earnings" section on the group page (`GroupSponsoredEarnings`, `GET /sponsorships/groups/{id}/earnings`, admin only, proxied at `groups/{id}/earnings`): total received and pending cards, a list of sponsored event/area allocations (label, date, amount, status, reject reason) and a list of direct gifts (giver, date, amount, message). Hidden when the group has neither.
- [x] **Sponsor start date and Plus lead window** (2026-11-14, migration 153, local only until applied to prod): sponsors can optionally set a start date on site and group-area sponsorships (`sponsorships.starts_at`, future, max 90 days out). Visibility is a rolling window, not a calendar day: `public_at = GREATEST(funded_at, COALESCE(starts_at, funded_at + early_hours))`, Plus members see it from `public_at - early_hours`, everyone from `public_at`, and before that only the sponsor sees it (`scheduled`). `plus_early_access_hours` lowered from 48 to 24. The Plus-only state shows on the list, maps (violet marker, area tag), popups and the group area picker, and non-Plus viewers cannot claim during the window.
- [x] **Sponsored site page and one-active-task rule (2026-11-15, no migration)**: `/earn/sites/[id]` shows status (open, claimed, Plus window), payout rule, directions, a claimer's step-by-step instructions with photo upload and bag count, and an open Add money box (fixes the `?add=` no-op on `/earn`). Map popup "Add money" and "View details" link to it. Claiming a site is blocked while you hold an accepted or in-progress job, and taking a job is blocked while you hold a claimed site. Take-job no longer 500s on a bad saved Stripe customer, and the marketplace seeder replaces stale customer ids.
- [x] **Group area page and popup button rework (2026-11-15, no migration)**: `/earn/areas/[id]` shows an area's payout rule, minimum bags, message, how groups earn, and an Add money box. Area cards and popups link to it. Site and area list cards have colored Show on map and View info half buttons. Popups use one full-width primary action with the rest as half buttons (Show in list is a half button). Site photo radius is now 500 ft (migration 162).
- [x] **Active work surfacing and claim from anywhere (2026-11-15, migration 158)**: an accepted job or claimed site becomes the focus of the Earn page: an active task card with a per-step countdown timer (scheduled jobs show the wait until the start time), the site map for claimed sites, map, chips and browse lists hidden, normal content kept below; the Fund banner is gone and shows as a chip on the Trash War map; claimed job and site pages put next steps first. Sponsored sites can be claimed from anywhere with a 1 hour travel window for both sites (`sponsored_claim_before_window_minutes`, was 30) and jobs (`marketplace_arrive_minutes`, was 120); distance is enforced on the before and after photos only. Rules comparison: `earner-rules-jobs-vs-sites-2026-11-15.md`.

- [x] Imperial units and clean limits across Earn and Fund (migration 159: 152 m = 500 ft jobs, 91 m = 300 ft sites), `lib/distance.ts` helpers (2026-11-15)
- [x] **Sponsorship service fee (2026-11-30, migration 171)**: the Hire fee percent (`marketplace_platform_fee_percent`, default 5.5, same rounding) is added on top of site, group area and group support sponsorships, Add money top-ups and pool contributions as a separate Stripe Checkout line; general-fund gifts have no fee. `sponsorships` and `sponsorship_pool_contributions` gain `platform_fee_cents` and `fee_on_top` (existing rows stay fee-free). Payouts and webhooks use `amount_cents`, so the full amount goes to cleanups. Pool refunds return the fee: full refunds refund the whole charge, partial close refunds use amount plus fee for each share. Public `GET /api/sponsored/fee`; forms show a Goes to cleanups / Service fee / You pay breakdown (`ServiceFeeBreakdown`, `useServiceFee`). Migration 171 must be applied to prod before deploying the backend.
- [x] **Service fee explainer (2026-12-01)**: shared `ServiceFeeInfo` (tap-to-open "What is the service fee?") renders under every fee breakdown: `ServiceFeeBreakdown` (all sponsorship forms), the Hire `JobForm` fee card, and the customer side of `JobDetail` when a fee was charged. Says what the fee pays for, that it is added on top, and that refunds include it.
- [x] **Who chipped in on sites and areas (2026-12-01, no migration)**: site and area pages list the sponsor and every Add money contributor with amounts (`list_contributors` in `sponsored_cleanups.py`, `WhoChippedIn.tsx`). Pools already showed contributors.
- [x] **Payment minimums aligned (2026-12-01)**: general fund donations now have a $5 floor (was the $15 `min_payment_cents`, while the card allowed $1). Shared `MIN_SMALL_PAYMENT_CENTS` = 500 in `game_settings.py` covers donations, Add money top-ups and pool contributions. Public `GET /sponsorships/fee` also returns `min_cents` and `small_min_cents`; `useMinPaymentCents()` lets the group Support card enforce the real $15 floor (it allowed $5 with a $10 preset).
- [x] **Sponsorship removal and refunds, payments_admin role (2026-11-30, migration 172)**: sponsors (and payments admins) can remove site, group area and group support sponsorships. Refundable = `remaining_cents` minus pending-review allocations, split pro rata across the parent and every funded Add money top-up, fee included when `fee_on_top`; money already paid out is not refunded. With live claims or pending reviews the row goes to `closing` (off the map, no new claims), in-flight work finishes, then the leftover is refunded automatically (`services/sponsorship_cancel.py`); otherwise it goes straight to `cancelled`. Stripe refunds carry `metadata.frontline_cancel` and idempotency keys, a `refunds.list` check prevents double refunds, and `charge.refunded` only counts outside (dashboard) refunds. New columns `refunded_cents`, `cancelled_at`, `cancelled_by`, `cancel_reason`. Routes: `GET/POST /api/sponsorships/{id}/cancel-preview|cancel`, admin `POST /{id}/refund-topup`. New scoped role `payments_admin` (`require_payments_admin`, `canManageMoney`) gates sponsorship admin, release, cancel and top-up refunds; full admins keep these powers. UI: `RemoveSponsorshipButton` on site and area detail pages and the admin sponsorship list, per top-up refund in admin, Closing/Cancelled statuses in the Hub. Direct group support is not removable by sponsors (see the group support entry below). Migration 172 must be applied to prod before deploying the backend.
- [x] **Earn and Fund map activity layers (2026-11-30, no migration)**: open trash reports, logged cleanups and recent or upcoming cleanup events show as colored dots on the Earn and Fund maps (same colors as the business radius map), loaded for the visible area from public `GET /api/sponsored/map-activity` (bbox; open/verified reports, unflagged contributions, events not cancelled within the last 30 days or upcoming). On by default, each with a Show on map chip and count; hidden in the Jobs-only view. Tapping a dot opens a small card (events link to the event page) and does not also open the sponsored area card underneath. Hook: `useMapActivityLayers`.
- [x] Recheck location button on the cleaner job page (2026-11-15)
- [x] Review map: route plus photo pins for the customer after completion and for admin site review; photo locations hidden from the cleaner (2026-11-15)
- [x] Weekly earnings bar color coded by verified / awaiting approval / in progress (2026-11-15)

- [x] Field work (job photos, start, complete, site photo submit) locked to the native app in production via `useFieldApp` and `FieldAppNotice`; taking/claiming still works on desktop. Lock off outside production; `NEXT_PUBLIC_ALLOW_WEB_FIELD_WORK=1` lifts it.
- [x] **Direct group support pays the group immediately (2026-12-01)**: a `group_support` sponsorship is now a Stripe destination charge (`transfer_data` to the group's Connect account for the exact amount; Frontline keeps only the service fee). It is recorded as `released` with `remaining_cents=0`, with no allocation, admin review, payout step or sponsor cancel; payments to groups are final (the card says so). Payments admins see these in the Sponsorships list as "{sponsor} gave {group}" with a "paid to group" badge. Legacy pending `is_direct` allocations still use the old review path. Refunds of these (Stripe dashboard only) need `reverse_transfer`.
- [x] **My activity history tabs (2026-12-01)**: `/fund/jobs` (page and chips renamed from My bookings and My jobs to My activity) now has up to four tabs colored by type, jobs blue and sponsorships green; Fund chips recolored to match (Post a job blue, Sponsor a cleanup green, Crowdfund violet, Browse cleaners rose, My activity amber, all distinct). It has up to four tabs (Hired, Cleaned, Sponsored, Claimed), and a tab only shows when the user has at least one item in it (the bar hides when only one applies). Each tab has the same two summary cards plus a list of linked cards, with no Remove buttons (Remove stays on the site and area detail pages and in admin). Sponsored lists everything the user or a business they created sponsored (`GET /api/sponsorships/mine`) with total sponsored and still-available cards. Claimed is the earner history of individual site claims (`GET /api/sponsorships/claims/history`) with total earned and pending cards and the review or reject status. Group area sponsorships show up under Sponsored like a site. Group area earnings are paid to the group, so they are not personal claims and do not appear under Claimed. Not covered: pool contributions and a group-page earnings section.
- [x] **Show activity on the map (2026-12-08, no migration)**: cards in the Activity and Mine tabs and in the area panel's Recent Activity fly to the contribution and open its popup; profile activity rows have a map pin link (`?activity=` or `?report=` on the campaign page). Positions come from public `GET /api/contributions/activity-locations`, falling back from the contribution to its cleanup, then its event. Not covered: the campaign Activity page and the group member drilldown.

- [x] **Admin CRM (2026-12-15, migration 185)**: a CRM tab in the Admin Panel with a people directory (app users and outside contacts), filters, saved filters, email copy and CSV export with an export log, person pages with app activity, notes, tags and follow-ups, and funding, sponsor and partner pipeline boards. Admin only, no email sending. Scoping: `crm-scoping-2026-12-15.md`.
- [x] **Newsletters, contact preferences and markets (2026-12-16, migration 186)**: marketing email checkbox on the accept popup, signup and settings (default on), optional phone and markets, privacy policy update, CRM market and opt-in filters, and admin newsletters sent through Resend Broadcasts. Sending from the app is on hold and its CRM tab is hidden; for now admins use Copy emails on the People tab with an outside email service. Plan: `newsletter-plan-2026-12-16.md`.
