# Newsletters, contact preferences and markets: plan

Date: 2026-12-16. Status: all three phases built 2026-12-16. **Sending from the app (phase 3) is on hold and the Newsletters tab is hidden.** Consent, phone, markets and the CRM filters ship as normal. Builds on the admin CRM (branch `admin-crm`, migration 185, see `crm-scoping-2026-12-15.md`).

## On hold: sending from the app

Decided 2026-12-16: not ready for bulk email from the app yet.

**For now:** in the CRM People tab, set any filters (market, for example), press **Copy emails**, and paste the list into an outside email service. **Download CSV** gives the same people with more columns.

- Put the addresses in BCC, or import them as a contact list, so recipients do not see each other.
- App users are included only if they opted in. Outside contacts (no account) are included too, and they have not opted in through the app.
- Unsubscribes made in the outside service do not come back to the app. Keep using that service's unsubscribe list.
- A mailing address is still required in marketing email, whichever service sends it.

**Already built and left in place:** `NewslettersTab.tsx`, the `/api/newsletters` routes, the newsletter tables in migration 186 and the Resend sync. Nothing sends or syncs while the Resend settings are blank.

**To pick it up:**

1. Get a mailing address (PO box, private mailbox or business address).
2. Set up a sending subdomain in Resend with its DNS records, and a full access API key.
3. Set `RESEND_MARKETING_API_KEY`, `NEWSLETTER_FROM`, `NEWSLETTER_POSTAL_ADDRESS` and `RESEND_WEBHOOK_SECRET` on the backend, and point the Resend webhook at `/api/newsletters/webhook`.
4. Add the Newsletters entry back to `TABS` in `frontend/src/app/admin/crm/CrmView.tsx`, and restore its line in `external-docs/app-capability-doc.md`.
5. Send a real test, then check unsubscribe and spam complaint handling.
6. Have a lawyer read the consent wording.

## Goal

Let site admins send newsletters about partnerships and marketing opportunities from the app, to users who want them, filtered by market.

## Decisions

- Marketing emails get a toggle on the policy accept popup and in settings. It defaults to on.
- Phone numbers are collected now, optional, for possible texting later. No texting is built.
- Markets are a fixed list (the four cities in the cities geo layer), multi-select, optional. `home_area` stays as it is.
- People with no market selected still get general, non-local newsletters. Local ones go only to people who picked that market.
- Any full site admin (`is_admin`) can send. Every send records who sent it.
- One policy update covers email, phone, texting and markets, so people only re-sign once.

## Phase 1: consent and data (ship first)

**Database (migration 186)**
- `user_contact_prefs`, one row per user: `user_id`, `marketing_emails` (boolean), `marketing_emails_changed_at`, `marketing_source` (popup, signup, settings, unsubscribe link), `phone`, `contact_prompted_at`.
  - A private table, not columns on `profiles`: `profiles` is readable by anyone under the current RLS policy.
  - RLS on with no client policies: only the backend reads or writes these tables.
  - No row means the person has not been asked, so they are **not** emailed. The default-on toggle only counts once they have seen it and continued.
- `markets` (id, slug, name, active), with those four cities inserted by the migration.
- `user_markets` (user_id, market_id).
- Account deletion removes all of it.

**Policy**
- `PrivacyContent.tsx`: replace "We do not send marketing emails without your explicit consent" with what we send and how to turn it off. Add phone numbers and markets to "What We Collect", and state that phone numbers are not shared or sold.
- Bump `CURRENT_PRIVACY_VERSION`. The Terms version does not change.
- Add a short "What's changed" blurb to the accept popup.

**Popup, two steps**
1. Accept the updated Terms or Privacy Policy, with the "Partnership and marketing emails" toggle (on).
2. Skippable: add a phone number and pick markets. Shown only if they are missing, and only once.

**Other places**
- Email signup calls `acceptLegal` directly (`signup/page.tsx`), so it needs the same toggle. Google and Apple sign-ups go through the popup.
- Settings: email toggle, phone and markets, editable at any time.

**Phone field**
- Store in one normalized format, unverified.
- No texting consent box: we don't send texts, so we would ask before ever texting a number.
- Update the app store data declarations to include phone number before the next release.

## Phase 2: CRM

- People list and person page show email opt-in, phone and markets.
- Filters for market and opt-in.
- Email copy and CSV export leave out anyone not opted in, and say how many were left out.

## Phase 3: newsletters

- A Newsletters section inside the CRM tab: draft, send test, send, history.
- Content: subject, plain text, optional image, optional PDF link (files go to R2). No in-app designer. A PDF cannot display inside an email, so designs are exported as images, with the key facts also in text.
- Audience: general (everyone opted in) or one market (opted in and picked it).
- Before sending: a test to yourself, then a confirmation showing the recipient count.
- Sending through Resend Broadcasts. Its unsubscribes sync back to `marketing_emails` by webhook, and settings changes sync to Resend.
- Every email has an unsubscribe link that works without logging in, and a mailing address in the footer.
- Send from a separate subdomain so complaints do not hurt password reset and other transactional email.
- History stores sender, time, audience, content and recipient count.
- **No BCC flood to support:** `send_email` in `services/email.py` BCCs the support address on every send, so newsletters must never loop through it. Broadcasts bypass it. Support gets exactly one copy per newsletter, not one per recipient. Unsubscribe webhooks do not email anyone. Replies still go to the support address.

## How the Resend sync works

Our database is the source of truth. Resend holds a copy that only exists to send newsletters.

**What Resend holds**
- One contact per person who has answered the email toggle (email, first name, unsubscribed flag).
- One segment for everyone opted in ("general") and one per market. Segments are created on first use and their ids are stored in `newsletter_segments`.
- Nobody who has not been asked, and no unconfirmed email addresses. Someone who said no is never created there.
- Phone numbers are never sent to Resend.

**App to Resend**
- A change in the app (popup, signup, settings, market pick) syncs that person right away, in the background.
- Anything that fails stays marked as pending. An admin "Sync now" button clears pending people in batches, and sending is blocked until none are pending.
- A changed email address removes the old contact and creates a new one. Deleting an account deletes the contact.

**Resend to app**
- A webhook reports unsubscribe clicks and spam complaints, and turns `marketing_emails` off for that person.
- The sync never re-subscribes someone who unsubscribed in Resend. Only turning the toggle back on in the app does.
- No emails are sent when an unsubscribe arrives.

**Sending**
- One Resend Broadcast to one segment, then one separate copy to the support address.
- If Resend does not confirm a send, it is marked failed with a note to check Resend first, so it is not sent twice by accident.

**Safety**
- Sync and sending are off unless `RESEND_MARKETING_API_KEY` is set, so local and test data never reach Resend.

## Later, not in scope

- Texting: carrier registration, number verification, STOP and HELP handling, sending.

## Needed from you

- A mailing address for the email footer (a PO box works). Blocks phase 3.
- DNS records for the sending subdomain and the Resend marketing plan (free up to 1,000 contacts). Blocks phase 3.
- A lawyer's read of the new policy and consent wording. Best before phase 1 ships.

## Open points

- CRM outside contacts never agreed to anything. The plan leaves them out of newsletters.
- The default-on toggle assumes a US audience. Canada, the UK and the EU generally require opt-in.
- Separate from this work: `profiles` being publicly readable also covers `stripe_customer_id` and `home_area`. Worth checking in prod.
