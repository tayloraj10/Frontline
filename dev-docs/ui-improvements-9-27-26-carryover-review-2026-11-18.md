# ui-improvements-9-27-26 carryover review (2026-11-18)

Read-only review of branch `ui-improvements-9-27-26` (one commit, `5b93db9`, 35 files) against current master after the UI rework. Nothing was changed.

## What the branch did

1. Added `lib/errors.ts` with `friendlyErrorMessage()`. It swaps cryptic browser fetch failures ("Load Failed" on Safari/WKWebView, "Failed to fetch" on Chrome, "network error") for "Couldn't connect. Check your internet connection and try again."
2. Wrapped about 34 call sites that surface `error.message` or `err.message` to users.
3. Added a `HelpButton` in `AppHeader` that replays the onboarding modal on demand, and made `OnboardingModal` controllable (`open` / `onClose`).

## Verdict by piece

### 1. Help button and onboarding replay: SUPERSEDED, drop it
- `OnboardingModal` no longer exists on master. `WelcomeTour` plus `components/walkthrough/*` (Walkthrough, FlowGuide, InlineTip) replaced it. `WelcomeTour` reuses the same `frontline_onboarded` storage key.
- The replay need is already met by the "Welcome tour" action on `/campaigns` (`app/campaigns/page.tsx:237`) and by `FlowGuide` on earn, fund, impact, groups and partners pages.
- The branch's `AppHeader` edit would also conflict. Header buttons are now `SupportButton` plus bell. Do not port this.
- Open question only: whether a global header Help entry is wanted on mobile. That is a design call, not carryover.

### 2. `friendlyErrorMessage`: STILL VALID, worth carrying over
- `lib/errors.ts` does not exist on master.
- A private copy of the same function already lives in `app/partners/dashboard/PartnerDashboardClient.tsx:16`. So the idea was adopted for one file only. This is the clearest sign the rest is still open.
- The rework did not touch this problem. It is about error strings, not styling.
- Recommended shape: create `lib/errors.ts`, delete the private copy in `PartnerDashboardClient`, and import the shared one.

### 3. Call-site wrapping: MOSTLY STILL OPEN, must be redone by hand
A cherry-pick will not apply cleanly. `AdminPanel.tsx` alone shows 49 insertions and 223 deletions against master, so it has been heavily reworked. Re-apply the pattern instead.

Files on master that still pass raw `.message` to the UI and were in the branch's scope:
- `app/auth/reset-password/page.tsx`, `app/forgot-password/page.tsx`
- `app/login/page.tsx` (3 sites), `app/signup/page.tsx` (2 sites)
- `app/groups/[slug]/edit/` DeleteGroupSection, GroupEditForm, MemberManager (3 sites)
- `app/groups/apply/ApplyGroupForm.tsx`
- `app/partners/` PartnersBrowseClient, RedemptionConfirmationModal
- `app/settings/account/AccountSettingsForm.tsx`, `app/settings/profile/ProfileEditForm.tsx`
- `app/team-events/[id]/stats/EventTerritoryMap.tsx`
- `app/admin/AdminPanel.tsx`, `admin/leaderboard/.../VerificationClient.tsx`
- `components/` ReportPhotoButton, groups/GroupMembershipButton, cleanups/CleanupEventDetail, events/BonusSpotForm, events/TimedEventForm, geo/TerritoryMapModal, partners/BusinessForm, BusinessRadiusView, RedemptionHistoryTable
- `lib/events.ts` (createTimedEvent, updateEvent, and the area-link error)

Files added since the branch (new code) with the same raw-message pattern, which the branch never covered:
- `app/admin/RewardsBetaCard.tsx`, `app/admin/JobCategoriesAdmin.tsx`
- `app/earn/SitePlacePicker.tsx`
- `app/fund/pools/[id]/PoolActions.tsx`, `app/fund/pools/new/NewPoolForm.tsx`
- `components/marketplace/` AgreementAccept, CleanerOnboarding, JobLocationPicker, MarketplaceHome
- `components/contributions/ContributionPanel.tsx`
- `components/sponsorships/AddToSiteButton.tsx`
- `app/legal/actions.ts`

Roughly 37 files in total, so the original "35 files" is now slightly more.

## Recommended approach

Do not merge or cherry-pick the branch. Instead:
1. Add `lib/errors.ts` and dedupe the `PartnerDashboardClient` copy.
2. Wrap the call sites above in one pass, mobile and Capacitor first (login, signup, reset, contribution, marketplace), since "Load Failed" is the WKWebView failure that real app users hit.
3. Consider a stronger version while there: also map Supabase auth messages ("Invalid login credentials" is fine, but "AuthRetryableFetchError" and rate-limit strings are not) and Postgres constraint text that leaks to users.
4. Skip the Help button and `OnboardingModal` changes entirely.
5. After that, delete the stale branch and mark the todo.md item done.

## Related
- `todo.md:10` (this item), `master-backlog.md` raw error messages item (already marked done on the branch, but master still shows it open in practice, so the done mark at `todo.md:140` is misleading until this ships).
- Both the duplicated-copy and the "mark done" mismatch are worth fixing at the same time.
