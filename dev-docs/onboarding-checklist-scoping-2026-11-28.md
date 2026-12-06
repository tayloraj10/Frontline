# Onboarding Checklist: Scoping (2026-11-28)

**Status (2026-12-02): Phase 1 code built, not yet run against a database or tested in a browser.** Phases 2 to 4 are not built. See "Phase 1 as built". Goal: give every user a "Getting started" checklist of real tasks that walks them through each major **Trash War** feature at least once (log a cleanup, report trash, go to a group event, redeem a reward, beat a claim-a-report timer, and so on). It turns the feature list into a to-do list, gives new users a next step after the Trash War walkthrough, and gives existing users a reason to try the features they have never touched.

**Scope: Trash War only** (campaign slug `trash-war`). Every task happens in Trash War, and every "done" check is filtered to the Trash War campaign (e.g. a contribution or trash report only counts if its `campaign_id` is Trash War's). Touch Grass, Solarpunk, Earn/Hire/Impact and other campaigns are out of scope and get no checklist items. If other campaigns want a checklist later, the item registry below can take a `campaign_id`, but do not build that now.

Related docs: `onboarding-ux-scoping-2026-09-24` (welcome tour, walkthroughs, help surfaces), `walkthroughs-scoping-2026-10-15`, `user-gamification-scoping-2026-10-17` (item 9 "First-cleanup guide" is folded into this doc), `community-challenges-scoping-2026-11-22`.

Rules for everything here: app is in production, additive changes only, mobile-first, migrations are applied by the user (never Claude), seeding goes through the Seeder registry, tuning values live in `game_settings`.

## Phase 1 as built (2026-12-02)

- **Items (10):** log a cleanup, report trash, fill out your profile (photo, display name, bio, your area, why you are here and causes all set; Tier 1); join a group, check in at a group event, log a route cleanup (Tier 2); claim a report in time, clean in 3 zip codes, build a 2 week streak, redeem a reward (Tier 3). Completion is derived from existing tables.
- **Added 2026-12-05, to steer people to features they may not find:** route cleanup points at the Log button, then the Route tab (and Track, where available). Zip codes ("postcode areas" for UK users) shows "1 of 3" and opens the Layers panel and highlights the Zip codes button for the user to tap; only logged cleanups count, not event check-ins, and a route counts its one picked zip. Streak uses Monday-start UTC weeks (same as profile and leaderboard), stays done once earned, and links to the profile streak card.
- **Later:** profile completion task, with an edit profile overhaul and completion status bar.
- **Backend:** `services/onboarding_checklist.py` and `GET /api/campaigns/trash-war/onboarding-checklist`. No migration: nothing is stored.
- **Surfaces:** slim left-edge rail on the Trash War map, one chip per section filled by its progress, that expands into the list (replaced the pill and card on 2026-12-05; can be hidden per device and turned back on in the Layers menu), full list on `/achievements`, teaser on `/campaigns`, `?action=log|report|claim|route|zips` deep links, "How it works" walkthrough links (labelled "Show me how" in the sketch below).

- **"Go" points, it does not open (2026-12-05):** each task outlines the control to tap with a short green note. Map tasks use `?action=`; other pages use `?guide=<item key>` (`GuideTarget`). The group event task now lands on Groups (its old `/cleanup-events` link had no page).

Differences from the sketch below:

- Event availability is campaign-wide, not "within N km" (no stored user location).
- No `game_settings` overrides yet.
- No skipping (decided 2026-12-05). Skip mentions below are superseded.
- Flagged reports do not count.
- Claim availability includes expired claims.
- The two `profiles` columns were not added.

## What already exists and gets reused

- **Walkthroughs** (`frontend/src/walkthroughs/*`, shared `components/walkthrough/` infra). The `trashWar` guide already explains almost every task on this list one step at a time (log, report, join event, rewards, hot spots, claim a report, routes, layers, leaderboard). Each checklist item can open the matching walkthrough step as its "how do I do this?" help, so no new explainer copy is needed.
- **`WelcomeTour.tsx`** (`frontline_onboarded` in localStorage), auto-opens once on `/campaigns`, and the **Trash War walkthrough** (`walkthroughs/trashWar.tsx`), auto-shown on first visit to the Trash War map. The checklist is what comes *after* the Trash War walkthrough.
- **First-action bonuses**: `profiles.first_cleanup_bonus_claimed_at` and `first_checkin_bonus_claimed_at` (`contribution_scoring.py`). These are the pattern for "reward once per user" and already reward two of the tasks below, so the checklist must not pay those twice (see Rewards).
- **`/achievements`** milestone ladders (points, bags, cleanups) read from `game_settings` category `milestones`, plus `user_notifications` for "you crossed a threshold" moments. The checklist is a natural first section on this page.
- **Source tables already record every task**, so completion can be derived instead of tracked: `contributions`, `problem_reports` (incl. `claimed_by_user_id`, claim deadlines), `cleanup_rsvps.checked_in_at`, `partner_redemptions`, `group_members`, `team_event_participants`, `device_tokens`, `profiles`.
- **`rewardsVisible()` gate** (`rewards_beta` / admin) for Earn, Hire and Impact. Those surfaces are out of scope (not Trash War), so the checklist never links into them.

## The checklist

Grouped into tiers so it is not a wall of 15 items on day one. Tier 1 is shown first; later tiers unlock (or just expand) as the earlier ones are done. Every item deep-links into the exact flow, and has a "Show me how" link to the matching walkthrough step.

### Tier 1: Get started

| # | Task | Done when | Deep link |
|---|------|-----------|-----------|
| 1 | Finish the Trash War walkthrough | walkthrough completed (needs a server-side flag, see Data) | Trash War map, opens walkthrough |
| 2 | **Log your first cleanup** | ≥1 Trash War `contributions` row by the user (approved or pending, not flagged) | Trash War map, open contribution panel |
| 3 | **Report trash** | ≥1 Trash War `problem_reports` row created by the user | Trash War map, Report Trash |
| 4 | Set up your profile | username changed from default and/or avatar set (verify which profile fields exist) | `/profile` |

### Tier 2: Join the community

| # | Task | Done when | Deep link |
|---|------|-----------|-----------|
| 5 | Join a group | ≥1 `group_members` row | `/groups` |
| 6 | **Go to a group cleanup event** | ≥1 `cleanup_rsvps` row with `checked_in_at` set, for an event in Trash War (RSVP alone does not count) | `/cleanup-events` or Trash War map events layer |
| 7 | Turn on notifications | ≥1 `device_tokens` row (native) or push permission granted (web) | settings / notification primer walkthrough |
| 8 | Check the leaderboard | viewed once (event flag) | `/leaderboard` |

### Tier 3: Level up

| # | Task | Done when | Deep link |
|---|------|-----------|-----------|
| 9 | **Beat the clock: claim a trash report** | a claimed Trash War report resolved by the user before `claim_after_deadline_at` *and* the follow-up contribution logged (the "pending challenge completion" path in `problem_reports.py`). An expired claim does not count. | Trash War map, open reports layer |
| 10 | Log a route | ≥1 Trash War contribution logged as a route (`cleanup_id` / route mode, verify column) | contribution panel, Route mode |
| 11 | Clean inside a hot spot | ≥1 Trash War contribution that received the hotspot multiplier (verify it is recorded on the contribution or derivable from `campaign_events`) | Trash War map, hot spot layer |
| 12 | **Redeem a reward** | ≥1 `partner_redemptions` row by the user, for a partner offer tied to Trash War (`campaign_partner_businesses`, verify the link) | reward pins on the Trash War map / partner offers |
| 13 | Check your achievements | viewed `/achievements` once (event flag) | `/achievements` |

### Bonus (shown only when relevant, never required for "complete")

- Join a Trash War team event (`team_event_participants`). Team events exist but are lightly used, so keep this optional.
- Host your first Trash War event (only for group organizers; reuses the organizer walkthrough).
- Turn on the layers / zip leaders view (covered by the walkthrough's "Layers and zip leaders" step).
- Invite a friend (once referrals from the gamification doc exist).

Not included (out of scope, not Trash War): other campaigns (Touch Grass, Solarpunk), Earn, Hire, Impact, Fund. The money features get their own checklist later, see "Future: Earn & Fund checklist".

Bold items are the ones named in the original ask and should survive any trimming.

## Availability: tasks that may be impossible near you

Some tasks depend on supply the user cannot control: no cleanup events nearby, no partner offers in their city, no open trash reports to claim, no active hot spot. These must not make the checklist feel broken.

- Each item has an `availability` check (e.g. any upcoming event within N km of the user's last location or campaign area, any active partner offer, any open report). If unavailable, show the item greyed with a short reason ("No events near you yet. Host one or check back.") and **exclude it from the completion denominator**.
- User can also **skip** any non-Tier-1 item. Skipped items count as resolved for "checklist complete" but do not earn the item reward.
- Availability is computed at read time and is a soft hint; if the user completes an "unavailable" task anyway, it still counts.

## UX surfaces

- **Trash War map**: compact "Getting started: 3 of 8" pill or card on the Trash War campaign page with a progress bar and the single next recommended task as a button. Dismissable (collapse, not delete). This is the primary surface. A small teaser on the Trash War card on `/campaigns` is optional.
- **`/achievements`**: full checklist as the top section, above milestone ladders. Collapses to a "Getting started complete" badge once done.
- **Celebration**: on completing a task, a toast plus a `user_notifications` row (type `checklist_step`). Completing the whole checklist gets a bigger moment (confetti-level, plus share card later).
- **Contextual nudge after a flow**: e.g. after logging a first cleanup, the success sheet says "Next: report a spot you could not clean" with a button. Cheap and probably the highest-converting surface.
- **Order with the walkthroughs**: welcome tour, then the Trash War walkthrough, then the checklist appears once the walkthrough closes. Never show two at once (same concern as item 6 in the walkthrough rollout list).
- **Mobile**: must fit on a small phone without pushing the map off screen. Prefer a floating pill ("2 steps left") on the Trash War map that opens a bottom sheet with the full list.

## Data model (sketch, not final)

**Recommendation: derive completion from source tables, store only what cannot be derived.** This means existing users get correct progress on day one with no backfill, moderation removals automatically un-complete a task, and there is no second source of truth to drift.

```sql
-- Per-user checklist state that cannot be derived from source tables
CREATE TABLE user_checklist_items (
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  item_key TEXT NOT NULL,              -- 'log_cleanup', 'report_trash', 'claim_challenge', ...
  completed_at TIMESTAMPTZ,            -- set for event-only items (viewed leaderboard, finished tour) and stamped when a derived item is first seen complete
  skipped_at TIMESTAMPTZ,
  reward_granted_at TIMESTAMPTZ,       -- idempotency for the per-item reward
  PRIMARY KEY (user_id, item_key)
);

ALTER TABLE profiles ADD COLUMN onboarding_checklist_dismissed_at TIMESTAMPTZ;
ALTER TABLE profiles ADD COLUMN onboarding_checklist_completed_at TIMESTAMPTZ;
```

- **Item definitions live in code** (a registry in the backend: key, tier, title, deep link, walkthrough step, `is_done(user)` SQL, `is_available(user)` SQL). Titles, order and on/off can be overridden from `game_settings` (category `onboarding_checklist`) so items can be tuned or hidden without a deploy. A DB-authored catalog is overkill for ~15 items.
- **Endpoint**: `GET /api/users/me/onboarding-checklist` (or the campaign-scoped path below) runs the EXISTS checks in one round trip (one query with a `SELECT EXISTS(...) AS log_cleanup, EXISTS(...) AS report_trash, ...`), merges stored rows, returns items with `status: done | todo | skipped | unavailable`. `POST .../{item_key}/skip` and `POST .../{item_key}/seen` for event-only items.
- **Reward grant**: on read, any newly-done item without `reward_granted_at` gets its reward in the same transaction (upsert with `WHERE reward_granted_at IS NULL` for idempotency). Alternatively grant inline in the contribution/report/redemption handlers; read-time is simpler and catches all paths, at the cost of the reward landing when the user next opens the app rather than instantly. Recommend read-time plus a call from the main success flows so it feels instant.
- **Trash War walkthrough completion** moves from localStorage-only to also writing `user_checklist_items('finish_walkthrough')` so it survives device changes. Keep the localStorage key as the fast path.
- **Campaign filter**: the endpoint resolves the Trash War campaign id once (by slug `trash-war`, cached) and every EXISTS check filters on it. Endpoint can live at `GET /api/campaigns/trash-war/onboarding-checklist` to make the scope explicit.
- **Performance**: all checks are indexed EXISTS on `user_id`-style columns plus `campaign_id`. Confirm indexes exist on `problem_reports` creator column, `partner_redemptions.user_id`, `cleanup_rsvps(user_id) WHERE checked_in_at IS NOT NULL`. Cache the response client-side and invalidate after the relevant flows.

## Rewards

- Small points per item, a larger bonus for finishing the checklist. Values in `game_settings` (`checklist_item_points`, `checklist_complete_points`), seeded through the Seeder registry.
- **No double paying**: items 2 and 6 already pay the first-cleanup and first-check-in bonuses. Either give those items 0 extra points (the checklist just surfaces the existing bonus in its UI: "+N pts first-cleanup bonus") or retire the old bonuses into the checklist. Recommend the former; it changes nothing existing.
- **Spendable vs. leaderboard points**: decide whether checklist points count toward `spendable_points` (redeemable at partners) and the leaderboard. Recommend leaderboard/total points yes, spendable no or capped, since partners fund the rewards and the checklist is easy to farm with new accounts.
- **Anti-gaming**: rewards only for tasks with a real-world anchor (approved/not-flagged contribution, checked-in event, completed claim, real redemption). View-only items (leaderboard, achievements) give 0 points. Flagged contributions do not satisfy the task.
- Optional: a profile badge / `/achievements` entry "Frontline Rookie" for finishing. Ties in with the achievements page without a new badge system (badges as a separate system were dropped in the gamification doc).

## Existing users

Because completion is derived, long-time users will open the app to a mostly-complete checklist. Options:

1. Show it to everyone, with progress already filled in. The few undone items are exactly the "features you have never tried" nudge. Rewards only for items completed **after launch** (compare source timestamp to `checklist_launched_at` in `game_settings`) so nobody gets a windfall.
2. Show it only to users created after launch.

Recommend option 1. It is the cheapest way to drive feature discovery for the current base, and the launch-date rule keeps rewards honest.

## Analytics

The onboarding UX doc (Phase 3) wanted drop-off tracking. The checklist gives it for free: per-item completion rates, time from signup to each item, and skip/unavailable rates per item. An admin view (or a simple query in the admin digest) showing the funnel is worth adding in Phase 2; the "unavailable" rate per city is also a useful signal for where to recruit partners and organizers.

## Phased plan

| Phase | What | Size | Depends on |
|---|---|---|---|
| 1 | Item registry + derived endpoint, Tier 1-3 core items (the bold ones plus join group), campaigns-page card, full list on `/achievements`, deep links + walkthrough links, skip, availability for events/rewards/claims | Medium | nothing |
| 2 | Per-item and completion rewards (`game_settings`, idempotent grant), notifications/toasts, post-flow "next step" nudges, welcome tour server flag, admin funnel view | Medium | Phase 1 |
| 3 | Bonus items (team events, host event, layers, referrals), completion share card, push nudge for "1 step left" | Medium | push fix, referrals |

## Future: Earn & Fund checklist (after payments go live)

**Not part of the Trash War checklist, and not built until the money features are live for everyone**: Stripe go-live done, the `rewardsVisible()` / `rewards_beta` gate removed, and (for jobs) Stripe Identity cleaner verification shipped. Until then these surfaces are admin and beta only, so a checklist for them has no audience.

This is a **second, separate checklist** built on the same item registry, endpoint pattern and UI (bottom sheet, deep links, walkthrough links). It lives on the Earn and Fund tabs, not the Trash War map. Its help links go to the existing `funding` (earning), `marketplace` (funding) and `impact` walkthroughs.

### Two tracks, the user picks

Money features split cleanly into people who **get paid** and people who **pay**. Most users are one or the other, so show a one-time "What brings you here? Earn money cleaning / Fund cleanups near me / Both" choice and show only the matching track. Changeable any time. Never push someone into spending money just to tick a box: the Fund track is opt-in only.

### Earn track (cleaners)

| # | Task | Done when | Deep link |
|---|------|-----------|-----------|
| E1 | Set up payouts | `payout_accounts.payouts_enabled = true` (Stripe Connect onboarding finished) | Earn, payout setup card |
| E2 | Create your cleaner profile | `cleaner_profiles` row with `status = 'active'` (needed for neighbor jobs) | `/earn/profile` |
| E3 | Verify your ID | Stripe Identity status verified (column TBD, depends on that build) | Earn profile |
| E4 | **Claim and clean a sponsored site** | a `sponsorship_site_claims` row with before and after photos submitted and the claim approved (verify the final status value) | Earn map, site pins |
| E5 | **Take and finish a neighbor job** | a `marketplace_jobs` row with `cleaner_id` = user and `confirmed_at` or `released_at` set | Earn, job board |
| E6 | Get your first payout | first released payout to the user (released job transfer or paid allocation) | Earn, earnings |
| E7 | Get your first review | ≥1 non-removed `marketplace_reviews` row with `reviewee_id` = user | cleaner profile |
| Bonus | Clean at a sponsored group area event | checked-in RSVP on an event inside a sponsored group area that paid out | group area page |
| Bonus | Use Plus early access | claimed a site during its Plus head-start window (Plus members only) | Earn map |

Rules: E1 to E3 are setup and should be done in order (the UI shows them as one "Get set up to earn" step with sub-steps, since an unverified cleaner cannot take a job anyway). E4 and E5 are subject to availability (no sites or jobs nearby makes them unavailable, same rule as the Trash War checklist).

### Fund track (neighbors, sponsors, businesses)

| # | Task | Done when | Deep link |
|---|------|-----------|-----------|
| F1 | **Post a job** | `marketplace_jobs` row with `customer_id` = user, past `requested` (taken by a cleaner) | `/fund/post` |
| F2 | Confirm and rate a finished job | the user's job has `confirmed_at` set and a review by the user exists (confirming, not the 3-day auto-release) | job detail |
| F3 | **Sponsor a site or area** | `sponsorships` row with `sponsor_user_id` = user, paid (not just a Checkout session) | `/fund/sponsor` |
| F4 | Add to a neighbor's sponsorship or pool | ≥1 `sponsorship_pool_contributions` row by the user (or top-up on someone else's sponsorship, verify how top-ups are stored) | Fund map, + pins |
| F5 | Start a crowdfund pool | `sponsorship_pools` row with `creator_id` = user, `status` past draft | `/fund/pools` |
| F6 | Check your Impact recap | viewed `/impact` after at least one funded cleanup was verified (event flag) | `/impact` |
| Bonus | Try Plus | active `subscriptions` row owned by the user | Plus page |
| Bonus | Sponsor your group | sponsorship targeting a group area the user belongs to | group page |
| Bonus | Vote in a pool hand-off | ≥1 `sponsorship_pool_votes` row by the user (only when a vote happens) | pool page |

Rules: the Fund track is shorter and softer on purpose. F1 and F3 are the two real "try it once" moments (one is a one-off job, one is ongoing sponsorship); everything else is bonus or follow-through. Don't show the Fund track at all unless the user picked "Fund" or "Both" or already has a paid sponsorship or job.

### Rewards and fairness for money tasks

- **No points for spending money.** Fund-track tasks must not give leaderboard or spendable points, or the leaderboard becomes pay-to-win and the points can be farmed by funding your own alt account. Reward funders with recognition instead: an Impact page badge, the sponsor credit on the map, a completion card for sharing.
- **No extra money for Earn tasks.** The payout is the reward. A small points bonus for E4/E5 is fine (matches the Trash War cleanup reward), but never a cash bonus from the checklist; that would need its own budget and fraud review.
- **Self-dealing**: a user funding a job or site and then claiming it themselves (or with an alt) must not complete both tracks' tasks. Reuse whatever self-take block the marketplace and sponsored-claim flows already have (verify one exists), and exclude those rows from the done checks.
- Only count completed, paid, non-refunded, non-disputed money rows. A refunded job or cancelled sponsorship un-completes the task (derived completion handles this for free).

### Phase

| Phase | What | Size | Depends on |
|---|---|---|---|
| 4 | Earn & Fund checklist: track picker, Earn and Fund item sets, surfaces on the Earn and Fund tabs, badge-style rewards for Fund | Medium | Trash War checklist Phase 1-2, Stripe go-live, rewards gate removed, Stripe Identity for E3 |

Open questions specific to this section:
1. Should the Earn track count Trash War cleanups at all (e.g. "your Trash War cleanups qualify you for sponsored sites")? Probably a one-line hint on the Trash War checklist's completion screen ("Want to get paid for this? Try Earn") rather than a shared item.
2. Business sponsors (`sponsor_business_id`) are a third audience. Give them a track from the partner dashboard, or leave them out? Recommend leave them out for v1.
3. Exact "done" statuses for site claims, allocations and payouts need checking against the live payment flows once they are final, since that code is still changing.

## Open questions

1. **Exact list and order.** Is ~13 core items too many? Alternative: Tier 1 only (4 items) as the "onboarding" checklist, and Tiers 2-3 reframed as an ongoing "Explore Frontline" list.
2. **Gated tiers or all visible?** Recommend all visible but Tier 1 expanded and later tiers collapsed, so users can jump to whatever is available nearby.
3. **Claim-a-report definition**: does "beat the timer" require finishing within the before-photo window, the after-photo window, or just not letting the claim expire? Recommend "resolved and logged before the claim expired".
4. **Campaign scope**: decided 2026-11-28, Trash War only.
5. **Group and profile items**: joining a group, profile setup and notifications are not campaign-specific. Keep them as Trash War checklist items (they support Trash War play) or drop them? Recommend keep.
6. **Rewards in spendable points**, see Rewards.
7. **Field verification before build**: problem report creator column name, how route contributions and hotspot multipliers are recorded on `contributions`, which profile fields count as "set up", how partner offers link to the Trash War campaign.
8. **Web push**: is web push permission trackable server-side, or does item 7 become native-only?
