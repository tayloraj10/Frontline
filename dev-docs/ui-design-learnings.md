# UI design learnings

Running log of what worked and what did not in Frontline UI passes. Add to it after every pass. Newest pass at the bottom.

## October 2026 rework ("A · Ink", branch `ui-rework`)

Source: `ui-rework-handoff.md`, `mobile-first-design-system.md`. Fill in more detail here when remembered.

Direction: near-black surfaces, emerald accent, full light mode. Desktop keeps the header nav, mobile gets a bottom tab bar.

What worked:
- Full-bleed map with floating chrome (header, back button, search pill, menu) instead of fixed panels. The map dominates the phone viewport.
- Chips plus a bottom sheet for map info, over fixed side panels.
- 44px icon pills for tappable links (`components/ui/SocialIcon.tsx`) instead of small text links.
- One shared nav component with breakpoint-driven chrome, not two separate components. Avoids the drift problem seen with `CreateCleanupEventForm.tsx` and the `ContributionPanel.tsx` modal.
- Written principles up front: 44px targets, no hover-only affordances, safe-area padding, mobile default with desktop overrides.

What was left unfinished (and is the reason this map pass exists):
- Log Cleanup / Report Trash buttons and the Terrain/Streets/Satellite switcher.
- The Layers menu and legend, the tiles-loading chip, and the pin/area/route picker banners.
- Countdown, sky and amber pills and the detail panels not respecting `--map-top` on desktop.
- A full dark/light pass at 390 and 1440 widths.

Lessons:
- A rework that restyles page by page leaves the densest screen (the map) for last, and it is the one users see most. Do the map early next time.
- Keep a "still to do" list in the handoff doc at every stopping point. It made this pass easy to scope.
- Verify visually in both themes with tiles loaded. Screenshots without tiles hid problems.

## December 2026 trash war map pass (branch `worktree-trash-war-map-ui`)

Scope: restyle everything on the trash war map page and what opens from it (Layers menu, stats panels, hotspots). Fix the Layers menu toggles.

Findings so far:
- **Controls must look like what they do.** The geographic stats options were pill chips that looked like tags. Single-select options that behave as on/off switches should be rows with a visible switch, an active tint and a border, so the state reads without color alone.
- **A toggle is not finished until every layer it implies obeys it.** The route glow ignored the Layers menu because the layers added by `routeArrows.ts` were never listed in `applyLayerVisibility`, and an animation loop rewrote their opacity every frame. When a helper adds layers, either have it return the ids or have the visibility function cover its prefix.
- **Animated paint properties cannot be hidden with an opacity multiplier** if a loop keeps setting that property. Use a layer `filter` or `visibility` instead.
- **Audit by layer id.** Compare every `addLayer({ id })` in `CampaignMap.tsx` against `applyLayerVisibility` and the Layers menu when adding a map element.

- **Reuse the row style the rest of the menu already uses.** Chip groups for the geo layers (first as tags, then as bordered chips) were rejected for looking like tags or for repeating the city tags. The shared `LegendToggle` switch row won: compact, obviously a toggle, one set of city tags in a tinted group.
- **Do not repeat info per option.** One set of city tags (NYC, PHL, CHI, LA) above the city-scoped toggles, not one per toggle.
- **Corner badges: small offset, no heavy ring.** On pill-shaped buttons a `-top-0.5 -right-0.5` badge sits correctly; larger offsets float off the pill.
- **Floating controls need a visible edge.** Dark pills on a light map tile blend in. Use a real `border` in an accent tint (emerald for log, amber for report, sky for events). A `ring-*` utility is silently overridden by `shadow-elevation-*` because both use box-shadow, so use `border` next to those shadows.
- **Pixel offsets break chrome that moves.** Detail panels used `sm:top-[200px]` and pills used `sm:top-4`; both now use `var(--map-top)` so they follow the header.

- **Secondary text on zinc-900 needs zinc-500 or lighter.** `text-zinc-600` labels in the detail panels were too faint; bumped to zinc-500.
- **Give every floating pill a tinted border**, including the red hotspot pill and its list cards, so they read on light map tiles.
- **Share one surface recipe across panels**: `rounded-2xl border border-zinc-700/70 bg-zinc-900/95 shadow-elevation-4` for the territory, state and hex panels, `rounded-[20px]` for centered cards.
- **Picker banners and chips** use `--map-top` offsets and `max-w-[calc(100%-1.5rem)]` so they never overflow a 338px viewport.

Open for the next pass: record what we try on the rest of the page here, plus what the user liked or rejected.

## December 2026 bold "Glass HUD" pass (rest of the map page, not the Layers panel)

- **Stat chip and hotspot pill**: gradient glass (accent tint into zinc-950), 1px accent border, a hairline highlight on top, big glowing numerals over tiny uppercase labels. Reads as a HUD, not a tag.
- **Primary actions**: emerald gradient FAB and Log Cleanup with a glow; Report Trash is dark amber glass. Hierarchy comes from fill vs glass, not size.
- **Map controls**: dark frosted groups with an emerald edge. Built-in maplibre icons are dark SVG backgrounds, so `filter: invert(1)` them. Custom buttons with inline `color` need `!important` to recolor.
- **Narrow viewports first**: a chip plus pill row that fit at 390px overflowed at 338px. Hide decorative emoji and shrink numerals and tracking on mobile.
- **Stale hot reload looks like a bug**: pale buttons after a big class change were just the old CSS. Wait and re-screenshot before debugging.

## December 2026 flat pass (supersedes the "Glass HUD" section above)

User rejected the sheen (gradients, glows, hairline highlights) on buttons. Direction is now flat, modeled on the "getting started" checklist.

- **Flat surfaces**: `bg-zinc-900`, `border-zinc-800`, dot plus uppercase tracking-widest headers, segmented meters, solid pills, 44px targets. No gradients or glows.
- **Do not reuse the checklist tier colors (emerald/sky/violet) for stats.** Reads as the same system and confuses. Stats labels are neutral zinc; data encodings use other hues (cyan/fuchsia for small/large bags).
- **Match map colors in the chrome.** The hotspot pill, cards and modal use the same orange (`#f97316`) as the hotspot layer. Timed events stay amber.
- **Collapsible lists need an affordance**: a chevron circle that rotates and fills with the accent color when open, plus an accent border.
- **Stacked sections are not navigation.** Leaderboard individuals/groups became a segmented switch with counts, one list at a time.
- **Sheets that show a detail view should open fully** (`BottomSheet openExpanded`), not at peek.
- **Map controls follow the theme**: use `var(--color-zinc-*)` and `--ctrl-invert` for icons instead of hardcoded black, with 8px (squarer) radius rather than circles.
- **Never put `overflow: hidden` on `.maplibregl-ctrl-group`**: it clipped the city picker's absolutely positioned popout, so nothing appeared on click.
- **Action buttons**: solid accent fill plus a lighter 2px border of the same hue (emerald for Log Cleanup, amber for Report Trash), no glow. Verify with the user; this is the third attempt.
- **Long profile chip lists belong in their own About section**, not the header.

### Round 2 additions

- Flat does not mean neutral. Keep a varied hue per card (sky, violet, amber, emerald, fuchsia, cyan) as `border-X-400/30 bg-X-400/10` with an `X-300` label.
- Inverting map control icons with `filter: invert()` flips hues (blue geolocate turned orange). Add `hue-rotate(180deg)` scaled by the same variable to compensate.
- Everything on the map must follow the theme, not just controls: MapLibre popups, vanilla DOM markers and hover cards use `var(--color-zinc-*)` and `var(--elev-*)` in inline styles.
- Urgency without noise: a pulsing ping ring plus a pulsing emoji (`motion-reduce:animate-none`) on a solid orange badge beats a colored border.
- Full-color action buttons need dark `-950` icon and text on the `-400` fill. Never reuse the fill color for the icon (the Report Trash icon was invisible).
- List rows (leaderboard, activity, mine) are cards with avatars (group logos included), pill chips for values, and tinted podium cards for ranks 1 to 3.

## Round 3 additions

- Flat checklist style (colored dot + uppercase tracking-widest section headers, divide-y rows, colored values, white action pill) beat every card/accent-bar variant. Use it for all panels, including the geo stats panels.
- .legacy-palette pins dark --ink-*/accent values on the map page and blocks the theme. globals.css now re-asserts the light values on .legacy-palette under the light selectors. Any new overlay should use theme-following bg-zinc-* classes.
- Translucent hotspot pill follows the theme better than a solid orange one.
- Cleanup actions use violet (green was disliked). Cleanup chip is a solid violet pill, not grey.
- Hotspot card icon: small round tinted badge, no ping or pulse.
## Round 4: restrained palette

- Max 3 hues per panel (emerald, sky, violet), orange only for hotspot meaning. Color lives only in section header dots/labels and bars. Values are neutral zinc-50, labels zinc-400/500. No emoji or icon glyphs as decoration.
- Light mode: do not re-assert the accent color scales in the `.legacy-palette` light override. Buttons and chips keep vivid colors in both themes.
- Cleanup actions use a rich emerald (emerald-600 bg, white text), not a pale tint.
- The hotspot pill is a grey chip like the other map chips; orange only on the dot and label.
