# Beta agreement gate: testing plan

Date: 2026-12-08. Local only (your env files point at local Supabase). Migration 178 is already applied locally.

Being a site admin does **not** skip the gate. Anyone flagged as a rewards beta tester must sign, so you can test with your own account. Frontend and backend must both be running this branch.

## Setup

1. Check settings: `payments_enabled` = 0, `payments_admin_preview` = 1, `marketplace_enabled` = 1 (already true locally).
2. Admin > Admins > Rewards beta testers: search your username and click Add.
3. Hard reload the browser. Do this after every flag, setting or database change.

## A. Your admin account

- [ ] 1. Open `/earn`. The agreement covers the page.
- [ ] 2. Same on `/fund`, a `/fund` subpage and `/impact`.
- [ ] 3. The home page and map are not blocked.
- [ ] 4. Click "Not now". You land on `/`.
- [ ] 5. Navigate to `/earn` from inside the app (no reload). Still blocked.
- [ ] 6. Server block: on a group you admin, try the Frontline Plus checkout. It fails with "Sign the payments beta agreement first. Open the Earn page to review it."
- [ ] 7. Back on `/earn`: checkboxes stay disabled until you scroll to the end of the text.
- [ ] 8. Signing is not possible with a single-word name or without the 18+ box.
- [ ] 9. Sign. The overlay disappears and the page works.
- [ ] 10. Reload and visit `/fund`. It does not ask again.
- [ ] 11. Repeat step 6. Checkout now starts (use a Stripe test card only).
- [ ] 12. Check the record (query below): name, 18+, app version and time are filled. IP may be empty or local.

## B. A normal tester (non-admin)

The local `test` account is a site admin, so sign up a new local account. Use a private window.

- [ ] 13. Before flagging it: `/earn` redirects or is hidden, and no agreement appears.
- [ ] 14. Leave the tester window open on the home page, flag the account from your admin window, then go to `/earn` in the tester window **without reloading** (this one skips step 3). It asks for a signature. Same for `/fund` and `/impact`.
- [ ] 15. Sign, then try one money action (for example, start posting a job). No signature error.
- [ ] 16. Check it on a phone-sized screen: text scrolls, the button is reachable, "Not now" is visible.

Expected: this account does not see Plus checkout or event sponsorship widgets. Those stay admin only until payments are on.

## C. Turning the gate off

Reset your signature first (query below) so the gate is showing.

- [ ] 17. Remove yourself from beta testers and reload. No agreement.
- [ ] 18. Add yourself back, turn `payments_enabled` on, reload. No agreement. **Turn it off again afterwards.**

## Queries

Run in Supabase Studio (local, `http://127.0.0.1:54323`) under SQL Editor. Replace the username if needed.

See signatures:

```sql
SELECT p.username, a.legal_name, a.is_adult, a.ip_address, a.app_version, a.accepted_at
FROM marketplace_agreement_acceptances a
JOIN marketplace_agreements g ON g.id = a.agreement_id AND g.kind = 'beta'
JOIN profiles p ON p.id = a.user_id;
```

Reset your signature so you can test again (never on prod):

```sql
DELETE FROM marketplace_agreement_acceptances a
USING marketplace_agreements g, profiles p
WHERE a.agreement_id = g.id AND g.kind = 'beta'
  AND a.user_id = p.id AND p.username = 'tayloraj10';
```

## Cleanup

Remove your own beta flag when done. While flagged and unsigned, you are also blocked from admin money actions such as reviewing and paying.

## Note

The agreement lists Frontline Plus and one-time gifts, but non-admin testers cannot reach Plus checkout. Either leave the wording as is or decide to open Plus to testers.
