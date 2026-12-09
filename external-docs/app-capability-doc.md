# Frontline — App Capability Doc

Living inventory of what the app actually does today, split by user perspective. This is a **tracking doc**, not a design spec — update it whenever a feature is added, changed, or removed. Source of truth is the code; when this doc and the code disagree, the code wins (fix the doc).

Companion: a human-facing version of this doc (for onboarding/stakeholders, not engineers) lives at `app-capability-doc-external.md` (same folder) — regenerate it from this one after edits, don't maintain it independently. A business-partner-only overview (for sending to prospective partners) lives at `frontline-partner-overview.md`.

Status legend: no tag = fully working · **(Beta)** = shipped but flagged as still being tested in prod · *(stub)* = record/UI exists but the effect isn't implemented yet.

Last updated: 2026-09-13.

---

## 1. Regular / Individual User

### Auth & Account
- Sign up via email+password or Google OAuth (`/signup`). Must check a Terms/Privacy agreement box to enable submit; this stamps `profiles.terms_version_accepted` / `privacy_version_accepted` at current version + timestamp via `acceptLegal()`. Falls back to a "check your email" state if email confirmation is required.
- Log in via email+password or Google OAuth (`/login`), with post-login `next` redirect support.
- Forgot-password / reset-password flow (`/forgot-password`, `/auth/reset-password`).
- Edit profile: display name, username, bio, avatar (R2 upload) — `/settings/profile`, with a live "Profile % complete" status bar for photo, display name, bio, your area (city search, optional), why you are here and causes you care about (both optional, multi-select). All three show on the profile page only.
- Account settings (`/settings/account`): change password (re-verifies current password live before allowing the change), change email (blocked for Google OAuth accounts — "managed through Google"), permanently delete account (must type "delete my account" exactly; cascades to profile + contributions).
- View own or any user's public profile at `/users/[username]`.
- View global leaderboard (`/leaderboard`), including a banner for whoever holds the longest active weekly cleanup streak (ties show everyone).
- See any user's weekly cleanup streak on their profile (the goal progress and actions stay own-profile only).
- **Legal re-acceptance gate exists but is currently disabled** — `LEGAL_GATE_ENABLED = false` in `LegalGate.tsx`. When on, it blocks existing/OAuth/stale-version users with a full-screen re-accept modal.

### Campaigns & Territory Gameplay
- Browse the campaign map (`/campaigns/[slug]`): territory claims, active campaign events ("hotspots"), stats bar, individual + group leaderboard tabs, live activity feed, personal "Mine" tab.
- Log a contribution: pin placement (GPS or manual), bag counts (small/large) and/or pounds and/or route-based cleanup, optional photo. Campaign type (territory / choropleth / heatmap / collage / hex_bloom) determines the specific stat units and form shown.
  - Self-log cleanups (individual only, not organizer team-total/attendee logging) can instead pick one of 4 points-bases: default small/large bag count (no photo required), a granular bag-type breakdown across 7 admin-editable bag types (rolled up to legacy small/large for existing dashboards, with a bonus point folded into the contractor-bag tier's value), pounds (same `pound_value` conversion organizer paths use), or a countable-item count (cigarette butts seeded live at 1pt/20; five more candidate item types seeded inactive, admin-editable). Bases 2-4 all require at least one photo as an anti-abuse check; the default bag-count basis keeps today's optional-photo behavior. Selected detail (`metrics_detail`) surfaces on feed/profile activity rows and in the admin content-flags moderation view.
- Claim territory for self or for a group they belong to (group selector in the contribution flow). **Territory claiming's map layer (claimed/contested/unclaimed outlines) is opt-in and off by default** — a separate, single-select "Geographic Stats" toggle group (Zip/Postcode, and on `trash-war` also Neighborhood/Borough) shows the same underlying activity metrics (points, bag counts, recent activity, photos) with no ownership/claimed-by/group-battle info, via `GET /api/geo-units/{geo_unit_id}/stats`. Claiming itself still works unchanged when the territory layer is manually toggled on.
- **Route mode (Beta)** — trace an actual walked route on the map as a contribution; distinct from a hosted event's purely decorative planned route.
- Report a trash "problem": pin, severity, optional photo.
- **Claim-a-report challenge**: claim an open report (one active claim per user), submit a GPS-gated "before" photo within a countdown window, then a GPS-gated "after" photo within a second countdown, which auto-resolves the report and rolls straight into normal bag/pound contribution logging with both photos attached. Claims can be released voluntarily or expire back to "open."
- Flag a report as inappropriate/spam; auto-hides after a flag-count threshold.
- Flag/report any other user-submitted photo (contribution map-marker photos, cleanup-event gallery photos, profile avatars) as inappropriate; auto-hides after the same flag-count threshold as problem reports.
- Proximity "Log here" banner appears near an in-window, self-log-mode cleanup event (dismissible per session); suppressed entirely for organizer-total events.
- View nearby partner-business offers and event hotspots plotted on the map.
- **Getting started checklist** (`trash-war` only, signed-in users): ten real tasks (log a cleanup, report trash, fill out your profile, join a group, check in at a group event, log a route cleanup, claim a report in time, clean in 3 zip codes or postcode areas, build a 2 week streak, redeem a reward), ticked off automatically from existing activity. Shown as a slim left-edge rail on the Trash War map that expands into the list, in full on `/achievements`, and as a teaser on `/campaigns`, with "Go" links that take the user to the right place and highlight what to tap with a short note, and "How it works" info links into the walkthrough. The map rail can be hidden and turned back on in the Layers menu. Tasks with nothing available are greyed out and left out of the total. No rewards yet.

### Cleanup Events
- Browse a group's events; RSVP Going / Maybe / Can't go (blocked from Going once full).
- Check in via GPS (server-enforced proximity + time window) or a 6-character organizer join code (no GPS needed).
- Self-log an individual contribution at a self-log-mode event.
- View roster (attendee names, checked-in status, logged bags/pounds/points), event photo gallery, add own photos.
- View route/pin, address, "get directions," "show on map."
- At an organizer-total event, no self-log action is offered — the organizer logs the team total.

### Hire, Earn and Pooled Sponsorships (behind the payments gate)
- Earn tab: toggle between sponsored sites (map and list) and neighbor jobs (map and list). Fund tab (placeholder name, formerly Hire): post a job, browse cleaners, view bookings, sponsor a site or area, crowdfund a pool, with a plain-language guide to sponsoring versus hiring. Impact is its own tab.
- Sponsoring a site or area is open to additions by default (neighbors can add money from the list or a map popup, shown as a + on map markers); the sponsor can choose sole credit instead. Site and area pages list "Who chipped in" (the sponsor plus everyone who added money, with amounts); pool pages show the same for contributions. Pools are community crowdfunding for larger projects.
- Visitors without an account can browse the Earn and Fund pages, individual jobs, pools and cleaners to see what money is available. Anything that does something (chip in, claim, take a job, book, post, sponsor) asks them to log in or make an account first, then returns them to the page.
- Cleaners must be tracked while working: live route in the native app, arrival to finished-photo timing, a required end photo with an "all bags are in the photo" confirmation. A job finished without a route is flagged for admin review instead of blocking pay.
- Customers can optionally allow bags to be left at their house; the drop-off address is shown only to participants.
- Snow shoveling is a hireable activity.
- Hireable job types (admin-editable categories): litter pickup, sidewalk and curb, yard cleanup (trash and leaves only), snow shoveling, nature (parks), beach and lake, storm drain and grate, lot or vacant land. Each has its own color and icon, an info sheet explaining what it covers, and an "all job types" explainer on the job list and post form. Trash War map pins show the type icon. Storm drain requires bags with an optional finish photo. Hazardous work is against policy; lot, park and beach jobs need the poster to confirm land permission. Sidewalk carries a "Good for businesses" corner badge on the filter tiles and in the job types sheet, and its description notes anyone can post it and it suits shops that want a clean frontage. Job sizes (small, medium, large) have plain-language descriptions in the job types sheet, the post form, job cards, job detail and map popups.
- Pooled sponsorships: one person starts a pool for a site or a group area and sets an overall goal, then picks what happens to the money once it is reached: pay cleaners per cleanup, pay per bag, hand an area to a group in the app (their admin accepts or declines within 7 days, otherwise it goes back to the starter), create a jobs budget (the starter posts cleaning jobs inside the site or area, paid from the pool with no fee; contributors approve or dispute the finished work, an admin can freeze it, and unspent money is refunded pro rata on close or after 90 days), or let contributors vote (one vote each over 7 days, final once chosen). The starter can change the plan until the first payout, except a vote. If the goal is missed, the starter can go ahead with what was raised, extend the deadline, or cancel and refund; if they do nothing for 14 days everyone is refunded. The starter must make the first contribution (at least the standard minimum payment, with the service fee on top) when creating it: the pool is only created once that payment lands, and leaving checkout creates nothing and charges nothing. Others chip in through Stripe Checkout. When the goal is met the pool becomes one funded site sponsorship; if the deadline passes or the starter cancels, every contribution is refunded. Contributor names and amounts show on the pool page. Open pools appear on the map as a funding-in-progress pin with a progress ring, and the funded site shows a Community funded badge.
- Admins see a "Route review" list of flagged jobs in marketplace moderation.

### Groups
- Browse/search groups (`/groups`) with member and upcoming-event counts.
- **Join or leave any group directly, self-service, no approval needed** (`group_members` insert/delete straight from the client).
- Apply to create a *new* group (`/groups/apply`) — goes into an admin approval queue; approval auto-grants the applicant `admin` role on the new group.
- View a group's public page: members, description, logo, social links, upcoming events, event history **(Beta)**.

### Partners (Businesses)
- Browse partner businesses (`/partners`) and view detail pages (`/partners/[slug]`) — linked campaign, map location(s), active offers. A business can have any number of physical locations (`partner_business_locations`), each shown as its own map marker.
- Redeem offers: "spend" mode deducts `points_cost` from `spendable_points`; "threshold" mode just requires reaching cumulative `points_threshold` without spending; `max_redemptions_per_user` enforced. Offers can optionally be restricted to one location; if not, and the business has multiple locations, the redeemer picks which one they're at. Redemption yields a unique code with tap-to-copy; used redemptions show a crossed-out state once a merchant marks them used.
- Apply to become a partner business (`/partners/apply`) — fill out the form as a guest, but sign-in is required to actually submit; an unauthenticated submitter is redirected to `/login?next=/partners/apply` with their filled-out form preserved and restored on return. The application is attributed to the signer's account (`partner_businesses.created_by`) so that, on admin approval, that account is automatically granted business-admin access to the listing (inserted into `partner_business_admins`), with no manual admin lookup required.

### Legal
- View Terms of Service and Privacy Policy (`/legal/terms`, `/legal/privacy`).

---

## 2. Group Admin (subset of regular users — `group_members.role = 'admin'`)

- Edit group profile: name, description, logo, social links.
- Manage members: promote/demote admins, remove members. Cannot demote/remove the sole remaining admin or self.
- Delete the group (type-to-confirm). Blocked if the group has active/blocking cleanup events — surfaced with links to the specific blocking events.
- Create a cleanup event **(Beta page)** — gated server-side on group-admin role. Configures:
  - Logging mode at creation: `organizer_total` (default — organizer logs one combined total) vs `individual` (each attendee self-logs).
  - Cohost groups (multiple groups jointly hosting one event).
  - Optional decorative planned route (does not credit any zip/geo-unit — separate from the real zip-crediting route-mode contribution).
  - A shareable join code for GPS-free check-in.
- Edit or cancel an existing event (cancel confirms via dialog; cancelled events hide RSVP/check-in).
- Event time sanity warnings (non-blocking): both create flows and the edit form flag a start in the past, a start over a year away, a start between 10 PM and 5 AM, or a duration under 30 minutes or over 6 hours. Creation only (not edit or the event page) also flags a start or end that is not on a quarter hour. Organizers see the same checks (except "in the past") on the event page until the event ends, and can dismiss them. Dismissal is per device and resets if the times change.
- Guided event page for organizers: Before / During / After tabs (opens on the current phase, derived from start, end and check-in window) with a flag strip that calls out what needs attention (no RSVPs, people not checked in, totals not logged, trash reports eligible to clear, no photos or routes) and a button that jumps to the fix. An "Everything" view remains available.
- Manually add an attendee by searching users and RSVPing them on their behalf.
- Manually check in an attendee (skips their own GPS/code check-in).
- Promote/demote attendees to co-organizer.
- "Log for them" — log an individual attendee's contribution on their behalf (by bag count or weight).
- "Log team total" (organizer-total events only) — enter the whole event's haul once; auto-splits points equally across an eligible pool (checked-in-only or everyone-going), excluding anyone already credited individually. **Re-submitting wipes and re-splits from scratch** (cumulative total each time, not a delta) — explicit warning banner. Supports an advanced per-attendee override table and shows log history (current vs. superseded).
- Organizer Dashboard (`/groups/[slug]/organizer`, admin-only, soft-locked for non-admins) — action-focused nudges: schedule a new event once the group has gone 7+ days without one, and log metrics for any event whose check-in window has closed with nothing ever recorded. Surfaced via a pulsing dot on the `/groups` nav link and a bell notification once the daily follow-up cron runs.

---

## Guided walkthroughs (all roles)

Stepped, mobile-first guides (`components/walkthrough/`, registry `src/walkthroughs/index.tsx`) cover Trash War, Touch Grass, Solarpunk, the partner dashboard, group organizer tools, event attendees and the admin panel. Most auto-open once (seen state in localStorage) and can be reopened from a "?" or link. Other help: a notification primer before the OS push prompt, a location-denied recovery card on event check-in, empty-state prompts on activity and My Groups, and "?" tips on logging mode and offer redemption mode.

## 3. Partner Business User (`partner_business_admins` linkage)

- Self-service dashboard at `/partners/dashboard`.
- Edit business profile: name, description, logo, location (map picker), website/Google Maps links, hours.
- **Campaign linkage is pinned to `trash-war`** for non-site-admin business users — the multi-campaign selector is hidden and their business is force-relinked to `trash-war` regardless of any prior setting, since it's the only campaign currently live on the map. Site admins who are also business admins see the full selector.
- Create/edit/cancel offers — same `OfferRow` component the admin panel uses, so this is functionally identical to admin offer management (title, description, redemption mode/cost/threshold, max redemptions per user, active window).
- Mark a redemption as used (in-person merchant confirmation step).
- `is_business_only` accounts are routed straight to `/partners/dashboard` on login and have the main nav de-emphasized, at two independent gating points (login redirect + header nav).

---

## 4. Site Admin (`profiles.is_admin`)

`AdminPanel.tsx` — six tabs:
- **Users** — management/search.
- **Campaigns** — CRUD, plus the "Spendable points" per-campaign toggle (`counts_toward_spendable_points`) with a dry-run impact preview before committing, and "Recompute all balances" (re-sums `points`/`spendable_points` for every user from current contribution/report/redemption data, previewed before committing, flags any resulting negative balance in red, sends `points_adjusted` notifications to affected users).
- **Campaign Events/Triggers** — documented implemented-vs-stub split (see below).
- **Partner Businesses & Offers** — approve/reject applications (kept as records, not deleted; approve also grants the submitter a `partner_business_admins` row), manage offers via the same `OfferRow` businesses use.
- **Groups** — approval queue (approve grants `group_members` admin row + flips status; reject keeps the record), plus the same delete capability as a group admin (site admin alone can delete pending/rejected applications, which have no `group_members` row yet).
- **Leaderboard / verification** — per-campaign, per-user prize-verification detail view (`admin/leaderboard/[campaignId]/[userId]`).

On the campaign map: an "Admin controls" dialog to create timed campaign events by picking an area directly on the map, toggle an NYC-neighborhoods overlay (trash-war only), and dismiss timed events.

Prod-write paths (`admin_prod.py` — points recompute, spendable-points toggle, cleanup-event wipe, user search) are gated by a shared secret (`ADMIN_API_SECRET`) and are only reachable through the six Next.js proxy routes under `frontend/src/app/api/admin/**`, which **do independently re-verify `is_admin` server-side before forwarding the secret** (confirmed by reading the proxy route source, not just inferred from the backend docstring).

An "Admin guide" link in the panel header opens a triggerable, tab-by-tab walkthrough (`walkthroughs/admin.tsx`).

**Payments admins:** a site admin can give someone the Payments admin role (Admin > Admins). They can open Sponsorship admin, release sponsorships, cancel and refund any site, area or group sponsorship (with an optional reason shown to the sponsor) and refund a single Add money top-up, without full admin. Full admins keep all of these powers. Payments admins can also fund from the Frontline balance: a "Fund from the Frontline balance" checkbox on the sponsorship form, Add money, community pool chip-ins and the Hire post form. House-funded money skips Checkout and card charges, carries no service fee, and is paid out from the Stripe balance (fund it by bank transfer in Stripe). Creation is refused if the balance looks too short. House-funded items carry a small violet "Frontline funded" tag (sponsorship admin list, My sponsorships, Hire job list and detail, pool page with the house amount). Everyone sees it, so people know the Frontline team funded that job or sponsorship (also on site and area pages). Visibility is one switch, `can_see_house_tag` in the backend.

Site admins implicitly inherit every group-admin and business-admin capability above (checks for `is_admin` short-circuit several of those gates, e.g. the business campaign-linkage restriction).

**Rewards beta access:** site admins can flag individual users as rewards beta testers (Admin > Admins tab), which opens Earn, Hire and Impact and the Rewards tabs for them before payments go live. Perks and other payment surfaces are unaffected.

**Group payouts:** any group admin can add the bank account the group's sponsorship money goes to (Group edit page, "Set up group payouts", done once through Stripe). A group needs this before it can host a sponsored event or be funded directly. When Frontline approves a group's allocation the money is sent to that account automatically, and group admins are notified. Direct gifts to a group ("Support this group") skip review: the payment goes straight to the group's account and is final, and payments admins can see each gift in the Sponsorships list. If the account is not ready yet the reward waits and is paid as soon as setup finishes.

**Payments v2 (admin preview only, behind `payments_admin_preview`; not visible to regular users):** `/sponsorships` (fund a site, group area, geo unit or the mission, with flat, per-bag or equal-split payout rules, or one payout to a single cleaner), a sponsored-site claim flow (claim, before photo, after photo), an allocation review queue (approve, reject, mark paid out), Frontline Plus subscription widget, and a public-style `/impact` page, reached from two cards on the Partners page. A "Sponsored areas" layer (on by default) on the campaign map shows funded sites and group areas. Sponsors place a site by tapping a map pin (with a visible radius, 25 to 1000 ft, default 150 ft) and define a group area by combining neighborhoods or zip codes (up to 10, any size), dropping a circle, or drawing a shape (up to 2 sq mi). Drawing refuses corners that would cross lines, and a Size meter shows the min and max. Admins can tune all of these size limits in Game Settings. Group admins creating an event will see an optional "Sponsored area" picker once payments are visible to them. Earning limits: each person can earn from a sponsored site once a day, and everything earned through the app (jobs, sites, group payouts) counts toward a rolling 7-day ceiling ($200, $500 with Plus). Crossing it still pays out, but pauses taking new jobs and claiming sites until earnings drop back under; Earn shows a weekly bar and warns louder when close or paused. Sponsors cannot be paid from their own sponsorship, and admin review flags new accounts, repeat payouts and back-to-back payouts from one sponsor.

---

## 5. Known gaps / not-yet-built (tracked so this doc stays honest)

- **Event trigger effects** — `threshold_reached` and `report_count` triggers fire and dedupe correctly, but of the five event *types* only `boss_spawn` and admin-created `timed_event` actually apply their effect (`score_multiplier`). `notification`, `cascade_unlock`, and `seasonal_reset` create a `campaign_events` row but do nothing beyond that *(stub)*. `decay_elapsed` and `external_api` trigger conditions aren't implemented at all — nothing sets `territory_claims.decay_starts_at`, so the deployed decay cron is currently a no-op.
- **Campaign `status` enforcement is frontend-only** for `draft`/`paused`/`completed` hiding from listings; there's no backend guard rejecting contributions to a non-`active` campaign beyond what's already wired (see `dev-docs/campaign-app-scope.md` for the up-to-date matrix).
- **Cleanup-event contribution proximity is honor-system** — the 150m gate only exists client-side to show/hide the "count toward event" checkbox; nothing blocks a submission claiming an event link from an arbitrary location. (Check-in itself *is* server-enforced; this gap is specific to the contribution-submit path.)
- **`census_tract` geo unit is selectable in the campaign-create form but has no data loader** — would silently produce a campaign with zero geo units.
- **Recompute of historical `contributions.value`** if bag/pound point constants change is not built — deferred pending a planned "engine-admin-changes" effort to centralize scoring constants (see `dev-docs/dev-backlog-2026-07-24.md` #8 Part B).
- **Business self-service for multiple admins per business** doesn't exist — currently admin-only via `BusinessAdminsManager`.
- **No redemption-history detail for business owners** — dashboard shows only a raw redemption count per offer, not who/when.
- **Legal re-acceptance gate is built but switched off** (`LEGAL_GATE_ENABLED = false`).
- **NYC borough stats outline layer is built and toggleable in code, but non-functional in prod** — `nyc_borough` geo units (5 boroughs, trimmed of small Jamaica Bay / Pelham Bay islets) are only seeded in local dev (via `POST /admin/geo-units/nyc_borough/reload`), not the prod DB, so the Borough toggle (part of the new Geographic Stats group, `trash-war` only) will show an empty layer in prod until that data load happens. Zip/Postcode and Neighborhood stats toggles are unaffected (`nyc_neighborhood` and `zip`/`uk_postcode_district` geo units are already in prod).

- **Frontline Plus perks (admin preview)**: gold name, avatar ring and Plus badge on the profile, monthly recap with a shareable image card, 2x earning caps on sponsored cleanups, early access to new features, and a 48-hour head start on newly funded sponsored sites. Groups get a gold name, avatar ring and Plus badge on their page, the groups list and leaderboards, a head start on new sponsored areas, a higher per-pool earning cap, and an "Open to sponsors" option that adds a Support button to the group page so anyone can fund the group directly (reviewed and paid out by Frontline). Gear and rewards for Plus are listed as coming soon. Plus members also get a Plus pill beside their name on leaderboards and event attendee lists.
- **One-time donation (admin preview)**: on their own profile a user can give a one-time gift ($5, $10, $25, $50 or a custom amount of at least $5, with an optional message) to Frontline's general fund, without subscribing.
- **Paid cleaner marketplace (admin preview, local only)**: a "Hire" tab under Rewards leads to `/fund` (formerly `/marketplace`; old URLs redirect). The Hire home shows open jobs on a map and list for everyone, with "Post a job" and "Earn as a cleaner" buttons. Customers post a job (4 steps: what, where via address search, pin plus a radius of 25 to 1000 ft, or a drawn area of up to 0.1 sq mi with a Size meter, when, pay; a drawn area that is too small suggests dropping a pin instead; admins can tune the pin radius and area limits in Game Settings) and nearby active cleaners are notified by email and in-app; cleaners take a job at the posted price. A cleaner who thinks the price is too low can flag it (with an optional suggested price), and the poster sees the flags and can change the price. Direct booking and Browse cleaners still exist at their URLs but are not linked from the home. Cleaners set a general work area, sign an agreement (18+, legal name), are active right away (no manual approval; admins can still suspend), then accept requests or take open jobs, each with a safety acknowledgement. Payment is held on acceptance and released when the customer confirms or automatically 3 days after completion. Jobs have before/after photos, messages, reviews, and report/block/dispute tools; admins moderate at `/fund/admin`. Cleaners are paid to their bank through Stripe Connect after the customer confirms. My activity (`/fund/jobs`, formerly My bookings) has up to four tabs, shown only when they have something in them: Hired and Cleaned (blue, jobs), Sponsored (green, everything you sponsored, with totals) and Claimed (green, your history of sponsored sites you claimed, with earned and pending totals). My activity and the cleaner profile live on the user's own profile page. Customers can add up to 4 site photos when posting. Cleaners work through an arrive and finish flow: a before photo and a location check at the site (within about 150 m of the pin or drawn area) to start, an after photo and another location check to finish. If the phone location is wrong they can continue anyway and the job is flagged for admin review. Both sides get notifications at each step, and the cleaner sees their payout. A cleaner holds one job at a time and must start by an arrive-by time or the job returns to the board; cleaners can back out (late back-outs and no-shows are strikes, and 3 strikes in 90 days suspends them). Job chat refuses phone numbers, emails, links and off-app payment, and flags abusive language or threats for admins, who can read any chat. New jobs are fixed price with a minimum; the customer pays the price plus a service fee and the cleaner receives the full price. Posting needs a saved card (added on a Stripe hosted page). The Fund page and the post form show the saved card (brand and last 4) with Change card and Remove; changing replaces the old card, and removing hides the poster's open jobs from the board until a card is added again. Jobs already taken are unaffected because they were charged on acceptance.
- **Payments v2 is not live**: admin-only, test mode, no real payout rail (approved allocations are marked paid out manually). Group sponsored-area allocations are only queued when an organizer logs a team total, not for individual-logging events. Migrations 109-118 are local only, not applied to prod.

---

## Maintenance

Update this doc whenever a feature ships, a gate changes, or a stub gets implemented — treat stale entries here as a bug, same as stale code comments. When updating, regenerate the human-facing companion doc (`app-capability-doc-external.md`) from the new content rather than hand-editing it separately.

- **Earn and Fund pages (routes `/earn` and `/fund`)**: each page is a map with a small All / Sponsored / Jobs filter and a "What do you want to do?" row of chips under it. Earn chips: Take a job, Claim a site (both also set the map filter), My profile, My activity. Fund chips: Post a job, Browse cleaners, My activity, Sponsor a place, Crowdfund, and Moderation for admins. The cleaner profile is its own page at `/earn/profile`. Old `/sponsorships` and `/marketplace` links redirect. On Earn, an accepted job or claimed site becomes the focus of the page: an active task card with a countdown timer for the current step sits on top, the map, filter chips and browse lists are hidden, and the normal content stays below it. It also shows as a chip on the Trash War map; claimed job and site pages show the next steps first. Sponsored sites can be claimed from anywhere and then give you 1 hour to get there (jobs also give 1 hour) and take a starting photo (photos still need you within about 100 m).

- **Group earning limits (group admins):** a group can host one event per sponsored area per day and has a weekly earning limit (higher with Plus). Admins see usage on the group page; hosting new sponsored events pauses while the group is at its limit.
- **Group sponsored earnings (group admins):** the group page shows what the group has been paid: sponsored events (with status) and direct gifts from supporters, with total received and pending amounts.
- **Sponsor start date**: sponsors can optionally schedule a site or area to open later. Frontline Plus members see and can claim it one day (24 hours) before everyone else, shown as a violet Plus-only note on the list, map markers and popups. Before that, only the sponsor sees it.

- **Distances and review maps (Earn and Fund)**: all distances show in feet and miles with clean limits (500 ft on-site check for both jobs and sponsored sites). Cleaners get a "Recheck my location" button on the job page. After a job is done, the customer and admins see a map of the cleaner's route plus pins for where the before and after photos were taken (the cleaner never sees photo locations). Admin site review shows the same photo pins next to the site. The weekly earnings bar is split by color: verified, awaiting approval, in progress.
- **Service fee on sponsorships**: sponsoring a site, a group area or a group, adding money to a site, and chipping in to a pool all add the same service fee as Hire jobs (5.5% by default) on top, so the whole amount goes to cleanups. Each form shows what goes to cleanups, the fee and the total before checkout. A tap-to-open "What is the service fee?" note under every fee breakdown (sponsorship forms and Hire jobs) explains what the fee pays for, that it is added on top, and that refunds include it. If a pool does not reach its goal, contributors get everything back, fee included. Gifts to Frontline's general fund have no fee. Minimums: $15 to sponsor a site, a group area or a group, to set a pool goal, or to post a Hire job or a pool job (admins can change this in Game Settings), and $5 for a general fund gift, an Add money top-up or a pool contribution.
- **Removing a sponsorship**: the sponsor of a site or group area can remove it from its page ("Remove sponsorship"). A preview shows what was already paid to cleaners, what is waiting on review, and what goes back to them and to anyone who added money. Whatever is left is refunded, fee share included; money already paid out is not. If a cleanup is underway it can finish and get paid first, then the rest is refunded automatically. People who added money to a site are told up front that they get their share of what is left back if the sponsor removes it.
- **Activity on the Earn and Fund maps**: open trash reports (orange), logged cleanups (green) and cleanup events from the last 30 days or upcoming (purple) show as dots on the map, so people can see where help is needed and where cleanups already happen. Each kind has a Show on map chip with a count and a legend entry; they are hidden when the map shows Jobs only. Tapping a dot shows when it was reported or logged; an event dot links to the event page.

- Field work needs the phone app: taking a job or claiming a site works on any device, but photos, starting and finishing (and site photo submit) are locked to the native Frontline app in production, with store links shown.
