# In-app CRM scoping (2026-12-15)

Status: phases 1 to 3 built on branch `admin-crm` (migration 185), waiting on feedback.

Not included from the lists below: task assignee (one admin), and per-user RSVP counts, team events, job history, platform and push status (RSVPs, reports, sponsorships, pool contributions and sent email do show in the timeline).

## What a CRM normally does

A CRM is one place to see everyone you deal with, what has happened with them, and what you owe them next.

| Feature | What it means | For us? |
|---|---|---|
| Contact list | Searchable, filterable, sortable list of people and organizations | Yes, phase 1 |
| Contact profile | Everything about one person on one screen | Yes, phase 1 |
| Activity timeline | Dated history: what they did, what we sent them | Yes, phase 1 |
| Notes and tags | Free text and labels ("organizer", "press", "power user") | Yes, phase 2 |
| Tasks and follow-ups | "Email Sam on Friday", with due dates | Yes, phase 2 |
| Segments | Saved filters ("active in Brooklyn, not in a group") | Yes, phase 1 filters, saved in phase 2 |
| Pipeline | Stages for a relationship: lead, contacted, meeting, committed, declined | Only if tracking outside contacts, phase 3 |
| Email sending | One-off and bulk email, templates, history | No, export instead |
| Automation | "If inactive 30 days, send X" | Skip for now |
| Open and click tracking, lead scoring, forecasting | Sales team tooling | Skip |

## App data we can show per user

All of this is already in the database, so there is nothing new to collect.

| Area | Fields | Source |
|---|---|---|
| Identity | name, username, email, avatar, joined, last sign-in | `profiles`, `auth.users` |
| Onboarding answers | home area, interests, usage reasons | `profiles` |
| Points | earned points, spendable points | `profiles.points`, `profiles.spendable_points` |
| Contributions | count, total value by type, per campaign, first and latest | `contributions` |
| Groups | which groups, role, joined date | `group_members`, `groups` |
| Events | organized, RSVPed, checked in | `cleanups`, `cleanup_rsvps` |
| Team events | teams joined | `team_event_participants` |
| Reports | trash reports filed | `problem_reports` |
| Money | subscription, sponsorships, pool contributions, jobs posted or done | `subscriptions`, `sponsorships`, `sponsorship_pool_contributions`, `marketplace_jobs` |
| Reach | platform (iOS or Android), push enabled | `device_tokens` |
| Email history | what we sent them and whether it failed | `emails_sent` (matched on address) |

`emails_sent` only covers mail the backend sends through Resend. Signup and password reset emails are not in it, and neither is anything you send from your own inbox.

## What already exists

- Admin gating: `require_admin` in `backend/app/core/auth.py`, and `profiles.is_admin` checks on the admin pages.
- User search by username or email: `search_users_by_username_or_email` in `backend/app/api/routes/admin.py`.
- Email sending with a log: `send_email` in `backend/app/services/email.py`.
- Not there: any notes, tags, tasks or external contacts, and any marketing consent or unsubscribe.

## Proposed design

**Where it lives.** A tab in the admin panel (`/admin?tab=crm`), with its code kept in `app/admin/crm/` so `AdminPanel.tsx` barely grows. Each person has their own page at `/admin/crm/[id]`. Backend is a new `crm.py` router with `require_admin` on the whole router, mounted in all environments.

**Data model.** App users are not copied into a CRM table. Stats are queried live, so nothing needs syncing.

| Table | Holds |
|---|---|
| `crm_contacts` | `user_id` (nullable, unique), email, name, organization, type, tags. A row is created only for outside contacts, or the first time you add something to a user |
| `crm_notes` | contact, author, body, date |
| `crm_tasks` | contact, assignee, due date, done |
| `crm_deals` | contact, pipeline (funding, sponsor, partner), stage, amount, next step |

All four (phases 2 and 3) get RLS enabled with no client policies, so only the backend can read them. Notes about a person must never be reachable from the browser's Supabase client.

## Decisions

- One user: a single app admin, using the existing `is_admin` gate. No separate CRM role.
- No email sending from the CRM. Filtering people and exporting their emails is enough for now.

## Phases

| Phase | Contents | Size | Migration |
|---|---|---|---|
| 1. Directory and export | List with columns (points, contributions, groups, last active), search, filters, sort, per-user page with stats and timeline, copy emails or download CSV for the filtered list | Medium | None |
| 2. Relationship layer | Notes, tags, tasks, saved filters | Medium | Yes |
| 3. Outside contacts and pipeline (only if wanted) | Add non-users, link them when they sign up with the same email, pipeline board | Medium | Yes |

Phase 1 covers the stated need and changes no data. Email sending is out of scope.

Phase 1 filters: group, campaign, contribution count, points, joined date, last active, home area, interests.

## Things to get right

1. **Exported lists still need consent for marketing.** The privacy policy says "We do not send marketing emails without your explicit consent," and that applies when the list is mailed from another tool. There is no opt-in field today, so use exports for service messages, or add an opt-in first.
2. **Export is the sensitive action.** Admin only, and log who exported, when, and which filters.
3. **Account deletion.** Once phase 2 lands, deleting an account must also remove that person's CRM row, notes and tasks. Check `account.py`.
4. **Define "last active" once.** Suggested: the latest of sign-in, contribution, RSVP check-in and report.

## Outside contacts

Funders, sponsors and partners who are not app users are tracked, so phase 3 was built.
