# LinkedIn Company Page: Frontline Maps Inc

Everything to paste into LinkedIn's "Create a Company Page" flow, plus how to add yourself as CTO. Copy is drawn from `app-store-listing-2026-08-10.md` so it matches the stores.

## 1. Icon files to upload

| Use | Path | Size |
|---|---|---|
| **Company logo (use this one)** | `frontend/resources/icon.png` | 1254 x 1254 |
| Same art, already 512 | `dev-docs/store-assets/play_store_icon_512.png` | 512 x 512 |
| iOS launch icon | `frontend/ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png` | 1024 x 1024 |
| Web favicon source | `frontend/src/app/icon-original.png` | 1254 x 1254 |
| Banner starting point | `dev-docs/store-assets/play_store_feature_graphic_1024x500.png` | 1024 x 500 |

Full path of the logo: `C:\Users\taylo\OneDrive\Desktop\projects\frontline\frontend\resources\icon.png`

LinkedIn specs: logo is 300 x 300 minimum (square, shown as a square for companies), banner is 1128 x 191 (the Play feature graphic is the wrong shape, so crop or make a wide one). Open the logo once before uploading to confirm the artwork has enough padding, since LinkedIn does not round-mask company logos but does crop to a square.

## 2. Company page fields

**Page type:** Small business (2 to 10 employees).

**Name:**
```
Frontline Maps Inc
```
(If the legal entity is not yet registered as "Frontline Maps Inc", use "Frontline Maps" as the page name. LinkedIn does not verify incorporation, but keep it consistent with your filings.)

**LinkedIn public URL (vanity):**
```
linkedin.com/company/frontlinemaps
```
Fallbacks if taken: `frontline-maps`, `frontlinemapsinc`.

**Website:**
```
https://www.frontlinemaps.com
```

**Industry:** Software Development (alternate: Technology, Information and Internet).

**Company size:** 1 to 10 employees (LinkedIn will show 1 until staff link to the page).

**Company type:** Privately Held.

**Founded:** fill in your incorporation year.

**Location:** New York, NY (rewards and partners are NYC focused). Add your registered address only if you want it public; a city is enough.

**Tagline (120 char max):**
```
The platform for doing good locally: find opportunities, track impact, earn real rewards. Starting with trash.
```
(110 chars.)

**Overview / About (2,000 char max):**
```
Frontline Maps builds Frontline, a platform that helps people find opportunities to do good in their own communities and turns that effort into real-world rewards and money in their pockets.

We are starting with trash. Frontline is a free, live map of neighborhood cleanups where people log what they pick up, report litter, join group events, and watch their impact add up alongside everyone else's. Cleanups, reports, events, partners, and hotspots all appear on one map, with stats by zip code, neighborhood, and borough.

The loop is simple: do good, get rewarded. Verified cleanups earn points that can be redeemed for offers from local partner businesses. Rewards are currently focused on the New York City area, with more markets planned.

Under the hood, Frontline is technical infrastructure for community action: geospatial data collection, verification, and management, plus maps and visualizations that make impact visible to participants, organizers, businesses, and cities. Trash is the first use case. The same system is designed to scale to other social good causes.

What you can do today:
- Log cleanups with a pin, bag counts or pounds, or a walked route, plus a photo
- Report trash, then claim it and turn it into a logged cleanup
- Find group-hosted events, RSVP, and check in with GPS or a join code
- Join or start a group and compete on the leaderboard
- Join Trash War, our flagship cleanup map

If you run a community group, own a local business, or just want your block to look better, we would love to work with you.

Available on iOS, Android, and the web at frontlinemaps.com.
```

**Specialties (add as tags):**
```
Community Cleanups, Civic Tech, Gamification, Mapping, Volunteering, Environmental Impact, Local Business Partnerships, Mobile Apps
```

**Custom button:** "Visit website" -> `https://www.frontlinemaps.com` (or "Sign up").

**Hashtags (up to 3):** `#CommunityCleanup` `#CivicTech` `#NYC`

## 3. Add yourself as CTO

1. Go to your personal profile, click **Add profile section**, then **Add position** (or edit the Experience section).
2. Fill in:
   - **Title:** `Co-Founder & CTO` (or plain `CTO` if you want to match the request exactly)
   - **Employment type:** Self-employed or Full-time
   - **Company name:** start typing `Frontline Maps Inc` and pick the page from the dropdown. This is what links your profile to the page and shows the logo.
   - **Location:** New York, NY
   - **Start date:** when you started on Frontline
   - **Description:**
```
Built and run the full stack behind Frontline, a live map of neighborhood cleanups: web app (Next.js), API (FastAPI), geospatial database (Supabase/PostGIS), maps (MapLibre), and native iOS and Android apps (Capacitor). Shipped to production and both app stores.
```
   - **Skills to tag:** Next.js, TypeScript, Python, FastAPI, PostgreSQL, PostGIS, Capacitor, Technical Leadership.
3. Turn on **Notify network** only after the page has a logo, description, and a first post, so the announcement does not land on a blank page.

If the page does not show you as an admin after creation, open the page, then **Admin tools** > **Manage admins** and add yourself as Super admin.

## 4. First post (optional, paste after launch of the page)

```
Frontline Maps is now on LinkedIn.

Frontline is a free, live map of neighborhood cleanups: log what you pick up, report trash, join group events, and redeem points at local shops. It is live on iOS, Android, and the web.

If you run a cleanup group, own a local business, or just want your block to look better, come see it: frontlinemaps.com

#CommunityCleanup #CivicTech #NYC
```

## 5. Open items for you

- Confirm the legal name is exactly "Frontline Maps Inc" (nothing in the repo records the entity name).
- Pick the founded year and whether to show the NYC address.
- Make a 1128 x 191 banner (not in the repo).
- If you have a company email on the domain, add it to the page contact info; no `@frontlinemaps.com` address appears in the repo.
