"use client";

import { useFitChips } from "@/lib/useFitChips";
import InlineTip from "@/components/walkthrough/InlineTip";
import {
  ACTIVITY_FOCUS_ZOOM,
  MAP_ROW_CLASS,
  mapRowProps,
  useActivityLocations,
  type ActivityFocus,
  type ActivityLocation,
} from "@/lib/activityLocations";
import Avatar from "@/components/ui/Avatar";
import { useEffect, useRef, useCallback, useState, useMemo } from "react";
import { useRouter } from "@/lib/useProgressRouter";
import Link from "next/link";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import gsap from "gsap";
import { cellToBoundary } from "h3-js";
import { createClient } from "@/lib/supabase/client";
import { useGameSettings, SettingValue } from "@/lib/gameSettings";
import type { Database } from "@/types/database";
import type { ClaimLabel } from "./CampaignMapWrapper";
import type { ProblemReports, ProblemReportMapData } from "@/app/campaigns/[slug]/CampaignPageClient";
import type { Feature, Point } from "geojson";
import type { SelectedArea } from "@/app/admin/EventAreaMapPicker";
import { getCleanupRoute, type CampaignCleanupRoute } from "@/lib/cleanupRoutes";
import { formatPoints } from "@/lib/formatPoints";
import { setChecklistHidden, useChecklistHidden, useChecklistRailAvailable } from "@/lib/onboardingChecklist";
import { saveMapPosition } from "@/lib/mapPosition";
import IconButton from "@/components/ui/IconButton";
import ReportPhotoButton from "@/components/ReportPhotoButton";
import AdultsOnlyBadge from "@/components/partners/AdultsOnlyBadge";
import BodyPortal from "@/components/ui/BodyPortal";
import { useSponsoredMapLayer } from "./useSponsoredMapLayer";
import { useJobPinsLayer } from "./useJobPinsLayer";
import { addRouteArrowLayers, routeColorShades } from "./routeArrows";

type Campaign = Database["public"]["Tables"]["campaigns"]["Row"];
type TerritoryClaim = Database["public"]["Tables"]["territory_claims"]["Row"];
type CampaignEvent = Database["public"]["Tables"]["campaign_events"]["Row"];

type BonusSpotMapData = {
  id: string;
  lat: number;
  lng: number;
  radius_m: number;
  multiplier: number;
  title: string | null;
  ends_at: string | null;
};

const CONTINENTAL_US_BOUNDS: maplibregl.LngLatBoundsLike = [
  [-125, 24.5],
  [-66.9, 49.5],
];
const UK_BOUNDS: maplibregl.LngLatBoundsLike = [
  [-8.65, 49.85],
  [1.87, 60.9],
];
// Full extent of all 5 NYC boroughs (Manhattan, Brooklyn, Queens, the Bronx, Staten
// Island), including the Rockaways and Staten Island's southern/western edges.
const NYC_BOUNDS: maplibregl.LngLatBoundsLike = [
  [-74.26, 40.49],
  [-73.68, 40.92],
];
// City of LA proper — matches the extent of the LA neighborhoods mosaic layer
// (LaNeighborhoodSeeder), not the greater metro area. The irregular "shoestring
// strip" shape (LA annexed a thin corridor down to the port at San Pedro) means
// this bounding box necessarily includes some Culver City/Inglewood/etc. enclaves
// it doesn't actually contain, same tradeoff NYC_BOUNDS makes at its edges.
const LA_BOUNDS: maplibregl.LngLatBoundsLike = [
  [-118.67, 33.70],
  [-118.15, 34.34],
];
const PHILLY_BOUNDS: maplibregl.LngLatBoundsLike = [
  [-75.28, 39.87],
  [-74.96, 40.14],
];
const CHICAGO_BOUNDS: maplibregl.LngLatBoundsLike = [
  [-87.94, 41.64],
  [-87.52, 42.02],
];
const WORLD_BOUNDS: maplibregl.LngLatBoundsLike = [
  [-170, -58],
  [179, 80],
];
// Desktop starting extent for Hex Bloom campaigns — tighter than WORLD_BOUNDS since
// solarpunk's real activity (as opposed to its seeded example hexes scattered
// worldwide) concentrates in North America and Europe. Mobile keeps the full
// WORLD_BOUNDS fit since its narrower aspect ratio already zooms in similarly.
const NORTH_AMERICA_EUROPE_BOUNDS: maplibregl.LngLatBoundsLike = [
  [-130, 15],
  [40, 72],
];

// Mirrors HOTSPOT_PROXIMITY_METERS_UK/US in backend/app/api/routes/contributions.py — the max
// distance a cleanup submission may be from a reported hotspot to claim it as resolved.
// These mirror the game_settings defaults and are used only until the live values load via
// useGameSettings (mapGameSettingsRef below) — the DB row is the source of truth.
const REPORT_CLAIM_RADIUS_METERS_UK_FALLBACK = 100;
const REPORT_CLAIM_RADIUS_METERS_US_FALLBACK = 91.44; // 300 ft
const EARTH_RADIUS_METERS = 6371000;
const FLAG_AUTO_HIDE_THRESHOLD_FALLBACK = 3;
const CLEANUP_EVENT_RADIUS_METERS_FALLBACK = 150;

const ROUTE_LOOP_CLOSE_METERS = 20;

/** Haversine distance in meters between two [lng, lat] points. */
// Calls cb once the map looks ready. "idle" alone is unreliable here because
// continuous paint animations (bonus-spot pulse) keep the map from ever going
// idle, so also poll for style + tiles loaded and cap the wait.
function whenMapSettled(m: maplibregl.Map, cb: () => void, maxMs = 7000) {
  let done = false;
  let poll: ReturnType<typeof setInterval> | undefined;
  let cap: ReturnType<typeof setTimeout> | undefined;
  const finish = () => {
    if (done) return;
    done = true;
    clearInterval(poll);
    clearTimeout(cap);
    m.off("idle", finish);
    cb();
  };
  m.once("idle", finish);
  poll = setInterval(() => {
    try {
      if (m.isStyleLoaded() && m.areTilesLoaded()) finish();
    } catch {
      finish();
    }
  }, 150);
  cap = setTimeout(finish, maxMs);
}

function distanceMeters(a: [number, number], b: [number, number]): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b[1] - a[1]);
  const dLng = toRad(b[0] - a[0]);
  const lat1 = toRad(a[1]);
  const lat2 = toRad(b[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// Approximates a real-world-meter circle as a GeoJSON polygon so it scales correctly
// with zoom (a DOM marker, by contrast, stays a fixed pixel size regardless of zoom).
function circlePolygon(lat: number, lng: number, radiusMeters: number, steps = 48): [number, number][] {
  const latRad = (lat * Math.PI) / 180;
  const coords: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const angle = (i / steps) * 2 * Math.PI;
    const dx = radiusMeters * Math.cos(angle);
    const dy = radiusMeters * Math.sin(angle);
    const dLat = (dy / EARTH_RADIUS_METERS) * (180 / Math.PI);
    const dLng = (dx / (EARTH_RADIUS_METERS * Math.cos(latRad))) * (180 / Math.PI);
    coords.push([lng + dLng, lat + dLat]);
  }
  return coords;
}

function formatBonusSpotCountdown(endsAt: string | null): string {
  if (!endsAt) return "";
  const msLeft = new Date(endsAt).getTime() - Date.now();
  if (msLeft <= 0) return "ending…";
  const totalSeconds = Math.floor(msLeft / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours}h ${String(minutes).padStart(2, "0")}m`;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

// Builds an overlapping row of same-size host-group logo circles (primary + cohosts),
// mirroring the "in partnership with" avatar stack used on the event detail page. Uses
// display:inline-flex so the wrapper shrink-wraps to its actual content width — a plain
// block div here would stretch to the container's full width and throw off maplibre's
// -50%/-50% centering transform on the marker.
function createHostLogoStack(
  hosts: { logo_url?: string | null }[],
  size: number,
  isPast: boolean,
): HTMLDivElement {
  const wrapper = document.createElement("div");
  // Explicit z-index (and the `position` it requires to take effect) so this marker
  // stays clickable when a partner/business marker lands at the same coordinates --
  // without it, `position` falls back to the maplibregl-marker class's default and the
  // z-index is ignored, letting business markers (which do set one) paint on top and
  // swallow clicks meant for this marker.
  wrapper.style.cssText = "display:inline-flex;align-items:center;cursor:pointer;position:relative;z-index:9;";

  // Only groups with an actual logo get a circle here — a group without one is skipped
  // rather than shown as a generic placeholder. If nothing has a logo, fall back to a
  // single generic circle so the marker stays visible/clickable on the map.
  const logoHosts = hosts.filter((h) => h.logo_url);
  const renderHosts = logoHosts.length > 0 ? logoHosts : [{ logo_url: null }];

  const overlap = Math.round(size * 0.35);
  renderHosts.forEach((host, i) => {
    const el = document.createElement("div");
    el.style.cssText =
      `width:${size}px;height:${size}px;border-radius:50%;overflow:hidden;flex-shrink:0;` +
      `position:relative;z-index:${renderHosts.length - i};` +
      (i > 0 ? `margin-left:-${overlap}px;` : "") +
      (isPast
        ? "border:2px solid #71717a;box-shadow:0 1px 4px rgba(0,0,0,0.6);opacity:0.5;filter:grayscale(60%);"
        : "border:2px solid #38bdf8;box-shadow:0 0 8px rgba(56,189,248,0.7),0 1px 4px rgba(0,0,0,0.6);") +
      "display:flex;align-items:center;justify-content:center;background:rgba(12,74,110,0.9)";

    if (host.logo_url) {
      const img = document.createElement("img");
      img.src = host.logo_url;
      img.style.cssText = "width:100%;height:100%;object-fit:cover";
      el.appendChild(img);
    } else {
      el.textContent = "🧹";
      el.style.fontSize = `${Math.round(size * 0.5)}px`;
    }
    wrapper.appendChild(el);
  });

  return wrapper;
}

// Short "at a glance" date/time text for the small pill shown above a cleanup event's
// marker on the map — same fields as the full detail popup's format, just on one line.
function formatEventDateTime(iso: string | null): string | null {
  if (!iso) return null;
  return new Date(iso).toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

// A small always-visible label anchored above a marker's icon, used for the date/time
// pill on cleanup event markers — a second maplibregl.Marker at the same lnglat rather
// than a Popup, since it needs to stay open (not hover/click triggered) and reposition
// with the map like any other marker.
function createDateTimeLabelMarker(
  map: maplibregl.Map,
  lngLat: [number, number],
  text: string,
  aboveOffsetPx: number,
): maplibregl.Marker {
  const el = document.createElement("div");
  el.style.cssText =
    "pointer-events:none;white-space:nowrap;font-size:10px;font-weight:600;color:var(--color-zinc-100);" +
    "background:var(--color-zinc-900);border:1px solid var(--color-zinc-700);border-radius:4px;" +
    "padding:1px 6px;box-shadow:0 1px 4px rgba(0,0,0,0.5);";
  el.textContent = text;
  return new maplibregl.Marker({ element: el, anchor: "bottom", offset: [0, -aboveOffsetPx] })
    .setLngLat(lngLat)
    .addTo(map);
}

// Event markers shrink at low zoom so they don't dominate the viewport, and reach full
// size once zoomed in. Campaigns are bounds-fit (not a fixed initial zoom), so this curve
// is generic rather than tuned to any one campaign's natural zoom level.
const EVENT_MARKER_SCALE_MAX_ZOOM = 12;
const EVENT_MARKER_SCALE_MIN_ZOOM = 5;
const EVENT_MARKER_SCALE_MIN = 0.45;

function getEventMarkerScale(zoom: number): number {
  if (zoom >= EVENT_MARKER_SCALE_MAX_ZOOM) return 1;
  if (zoom <= EVENT_MARKER_SCALE_MIN_ZOOM) return EVENT_MARKER_SCALE_MIN;
  const t =
    (zoom - EVENT_MARKER_SCALE_MIN_ZOOM) / (EVENT_MARKER_SCALE_MAX_ZOOM - EVENT_MARKER_SCALE_MIN_ZOOM);
  return EVENT_MARKER_SCALE_MIN + t * (1 - EVENT_MARKER_SCALE_MIN);
}

// Businesses grow (rather than shrink) as you zoom in, so they stand out more once
// they're the thing you're most likely to be looking for at street-level zoom.
const BUSINESS_MARKER_SCALE_MIN_ZOOM = 8;
const BUSINESS_MARKER_SCALE_MAX_ZOOM = 16;
const BUSINESS_MARKER_SCALE_MAX = 1.6;

function getBusinessMarkerScale(zoom: number): number {
  if (zoom <= BUSINESS_MARKER_SCALE_MIN_ZOOM) return 1;
  if (zoom >= BUSINESS_MARKER_SCALE_MAX_ZOOM) return BUSINESS_MARKER_SCALE_MAX;
  const t =
    (zoom - BUSINESS_MARKER_SCALE_MIN_ZOOM) / (BUSINESS_MARKER_SCALE_MAX_ZOOM - BUSINESS_MARKER_SCALE_MIN_ZOOM);
  return 1 + t * (BUSINESS_MARKER_SCALE_MAX - 1);
}

// Route photo markers are dense along a route and, unlike event markers, aren't the
// primary thing being scanned for at a glance — so they shrink more aggressively as you
// zoom out, instead of staying full-size and dominating the viewport.
const ROUTE_PHOTO_MARKER_SCALE_MAX_ZOOM = 14;
const ROUTE_PHOTO_MARKER_SCALE_MIN_ZOOM = 6;
const ROUTE_PHOTO_MARKER_SCALE_MIN = 0.2;

function getRoutePhotoMarkerScale(zoom: number): number {
  if (zoom >= ROUTE_PHOTO_MARKER_SCALE_MAX_ZOOM) return 1;
  if (zoom <= ROUTE_PHOTO_MARKER_SCALE_MIN_ZOOM) return ROUTE_PHOTO_MARKER_SCALE_MIN;
  const t =
    (zoom - ROUTE_PHOTO_MARKER_SCALE_MIN_ZOOM) /
    (ROUTE_PHOTO_MARKER_SCALE_MAX_ZOOM - ROUTE_PHOTO_MARKER_SCALE_MIN_ZOOM);
  return ROUTE_PHOTO_MARKER_SCALE_MIN + t * (1 - ROUTE_PHOTO_MARKER_SCALE_MIN);
}

// Zero-cost, no-permission-prompt signal for a UK vs. US default view. Only consulted
// for campaigns whose geo_unit already covers uk_postcode_district (e.g. Trash War).
function isLikelyUK(): boolean {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return /^Europe\/(London|Belfast|Jersey|Guernsey|Isle_of_Man)$/.test(tz);
  } catch {
    return false;
  }
}

interface ContributionPoint {
  id: string;
  user_id: string | null;
  value: number | null;
  photo_url: string | null;
  submitted_at: string | null;
  is_group_event?: boolean;
  cleanup_event_id?: string | null;
  contributor_name?: string | null;
  latitude: number;
  longitude: number;
}

interface SelectedZip {
  geoUnitId: string;
  displayName: string;
  unitLabel: string;
  variant?: "territory" | "stats";
}

interface HexBloomEntry {
  geo_unit_id: string;
  h3_index: string;
  bloom_score: number;
  bloom_stage: number;
  seed_source: string | null;
}

const BLOOM_STAGE_LABELS = [
  "Untouched",    // stage 0 — no contributions
  "Dormant",      // stage 1 — 1–49 pts
  "Germinating",  // stage 2 — 50–199 pts
  "Growing",      // stage 3 — 200–599 pts
  "Thriving",     // stage 4 — 600–1499 pts
  "Flourishing",  // stage 5 — 1500+ pts
];
const BLOOM_STAGE_COLORS = ["#3d4a5c", "#2a3d50", "#1f3a18", "#2d5c24", "#3d7a2e", "#5ca84a"];
const BLOOM_THRESHOLDS = [null, 0, 50, 200, 600, 1500];

// Fixed, visually distinct palette for the NYC neighborhoods overlay. Sized well above the
// observed max adjacency degree (~6-8) both so greedy coloring never runs out of options and
// so the mosaic reads as varied rather than repetitive across ~200 neighborhoods.
const NYC_NEIGHBORHOOD_PALETTE = [
  "#ef4444", "#f97316", "#f59e0b", "#eab308", "#84cc16", "#22c55e",
  "#10b981", "#14b8a6", "#06b6d4", "#0ea5e9", "#3b82f6", "#6366f1",
  "#8b5cf6", "#a855f7", "#d946ef", "#ec4899", "#f43f5e", "#78716c",
  "#fb923c", "#4ade80", "#38bdf8", "#c084fc",
];

// Greedy graph coloring: visits neighborhoods in a randomized order (so the resulting
// palette pattern varies per page load) and assigns each a color picked at random from
// every index not already used by an already-colored neighbor. Picking randomly among
// valid options (rather than always the lowest-indexed one) is what actually spreads
// usage across the full palette — a "lowest available" strategy is a color-minimizing
// algorithm by design and will converge on using only ~chromatic-number colors no
// matter how large the palette is. No two adjacent neighborhoods share a color as long
// as paletteSize > the graph's max node degree.
function computeGraphColoring(
  adjacency: Record<string, string[]>,
  paletteSize: number,
): Record<string, number> {
  const nodes = Object.keys(adjacency);
  for (let i = nodes.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [nodes[i], nodes[j]] = [nodes[j], nodes[i]];
  }

  const colors: Record<string, number> = {};
  for (const node of nodes) {
    const usedByNeighbors = new Set(
      (adjacency[node] ?? []).map((n) => colors[n]).filter((c) => c !== undefined),
    );
    const available: number[] = [];
    for (let c = 0; c < paletteSize; c++) {
      if (!usedByNeighbors.has(c)) available.push(c);
    }
    colors[node] =
      available.length > 0
        ? available[Math.floor(Math.random() * available.length)]
        : Math.floor(Math.random() * paletteSize); // degree >= paletteSize: extremely unlikely clash
  }
  return colors;
}

function hexEntryToFeature(entry: HexBloomEntry): GeoJSON.Feature<GeoJSON.Polygon> {
  const boundary = cellToBoundary(entry.h3_index);
  const coords = boundary.map(([lat, lng]) => [lng, lat] as [number, number]);
  coords.push(coords[0]);
  return {
    type: "Feature",
    id: entry.geo_unit_id,
    geometry: { type: "Polygon", coordinates: [coords] },
    properties: {
      h3_index: entry.h3_index,
      bloom_score: entry.bloom_score,
      bloom_stage: entry.bloom_stage,
      seed_source: entry.seed_source,
    },
  };
}

export type MapBusinessLocation = {
  id: string;
  label: string | null;
  lat: number;
  lng: number;
  google_maps_url: string | null;
  // Offers are location-scoped (an offer with location_id === null applies to every
  // location of the business; one with a specific location_id applies only there), so
  // the gift-icon/eligibility fields live on the location, not the business.
  activeOfferTitle?: string | null;
  // Public offer catalog (safe to cache); used server-side, after the cache read, to
  // derive affordableOfferTitle below for the current viewer. Not otherwise rendered.
  offers?: { title: string; mode: "spend" | "threshold" | "event_only"; requirement: number }[];
  // Server-computed per-viewer (never cached alongside the rest of this object — see
  // campaigns/[slug]/page.tsx's cache-boundary comment): set when the signed-in viewer
  // currently has enough points for at least one of this location's active offers.
  affordableOfferTitle?: string | null;
};

export type MapBusiness = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  logo_url: string | null;
  website_url: string | null;
  adults_only: boolean;
  locations: MapBusinessLocation[];
};

export type MapCleanupEvent = {
  id: string;
  title: string;
  description: string | null;
  scheduled_start: string | null;
  scheduled_end: string | null;
  status: string;
  image_url: string | null;
  lat: number;
  lng: number;
  group_id: string;
  group_name: string;
  group_slug: string;
  group_logo_url: string | null;
  cohost_groups?: { group_id: string; group_name: string; group_slug: string; group_logo_url: string | null }[];
  is_past?: boolean;
  total_small_bags?: number;
  total_large_bags?: number;
  logging_mode?: "organizer_total" | "individual";
};

interface Props {
  campaign: Campaign;
  claims: TerritoryClaim[];
  activeEvents: CampaignEvent[];
  claimLabels: Record<string, ClaimLabel>;
  campaignType?: string;
  pinPickerActive?: boolean;
  pinPickerInitialCoords?: { latitude: number; longitude: number } | null;
  pinPickerConstrained?: boolean;
  pinPickerLabel?: string;
  onPinPlaced?: (lat: number, lng: number) => void;
  onPinCancelled?: () => void;
  areaPickerActive?: boolean;
  areaPickerUnitType?: string | null;
  onAreaPickerChange?: (areas: SelectedArea[]) => void;
  onAreaPickerConfirm?: () => void;
  onAreaPickerCancel?: () => void;
  routePickerActive?: boolean;
  routePickerStartCoords?: { latitude: number; longitude: number } | null;
  onRoutePickerChange?: (coordinates: [number, number][]) => void;
  onRoutePickerFinish?: () => void;
  onRoutePickerCancel?: () => void;
  // Live coordinates from an in-progress Track Route session, shown on the main map
  // while the Log Cleanup modal is closed — null/omitted hides the layer entirely.
  liveTrackingCoords?: [number, number][] | null;
  cleanupRoutes?: CampaignCleanupRoute[];
  userId?: string | null;
  newContribution?: { id?: string | null; lat: number; lng: number; value: number; photoUrl?: string; isGroupEvent?: boolean; key: number } | null;
  removedContribution?: { id: string; key: number } | null;
  newReport?: { id: string; lat: number; lng: number; severity: string; photoUrl?: string; key: number } | null;
  removedReport?: { id: string; key: number } | null;
  userLocation?: { latitude: number; longitude: number } | null;
  focusCoords?: { latitude: number; longitude: number; zoom?: number } | null;
  // Id of a group event or hotspot to open the card for on load (push notification deep link).
  focusEventId?: string | null;
  activeStyle?: StyleId;
  onStyleChange?: (id: StyleId) => void;
  problemReports?: ProblemReports | null;
  onReportClick?: (report: ProblemReportMapData) => void;
  eventCentroids?: Record<string, { lat: number; lng: number }>;
  eventGeoUnitIds?: Record<string, string[]>;
  partnerBusinesses?: MapBusiness[];
  cleanupEvents?: MapCleanupEvent[];
  /** Compact stats chip rendered in the top-left stack; opens the stats sheet. */
  statsChip?: React.ReactNode;
  /** Team and group events chip, at the end of the same row as the stats and hotspots chips. */
  eventsChip?: React.ReactNode;
  onUserLocationChange?: (coords: { latitude: number; longitude: number } | null) => void;
  onUserLocationError?: (code: number) => void;
  onGeolocateTrigger?: (trigger: () => boolean) => void;
  /** Bump to turn the reports layer on. */
  forceShowReportsSignal?: number;
  focusActivity?: ActivityFocus | null;
  forceZipStatsSignal?: number;
  nycNeighborhoodsVisible?: boolean;
}

const MAPTILER_KEY = process.env.NEXT_PUBLIC_MAPTILER_KEY;

const MAP_STYLES = [
  { id: "outdoor", label: "Terrain" },
  { id: "streets", label: "Streets" },
  { id: "hybrid", label: "Satellite" },
] as const;

type StyleId = typeof MAP_STYLES[number]["id"];

function styleUrl(id: StyleId) {
  return `https://api.maptiler.com/maps/${id}/style.json?key=${MAPTILER_KEY}`;
}

function lerp(a: number, b: number, t: number) { return a + (b - a) * t; }

// ─── Choropleth (state partisan-lean) helpers ────────────────────────────────

// D = positive, R = negative, 0 = swing. Based on 2024 presidential results.
const US_STATE_LEAN: Record<string, number> = {
  Alabama: -1.0, Alaska: -0.4, Arizona: -0.1, Arkansas: -0.9,
  California: 0.9, Colorado: 0.5, Connecticut: 0.6, Delaware: 0.6,
  Florida: -0.5, Georgia: -0.1, Hawaii: 0.9, Idaho: -0.9,
  Illinois: 0.6, Indiana: -0.7, Iowa: -0.6, Kansas: -0.8,
  Kentucky: -0.9, Louisiana: -0.8, Maine: 0.3, Maryland: 0.8,
  Massachusetts: 0.8, Michigan: 0.1, Minnesota: 0.3, Mississippi: -0.8,
  Missouri: -0.8, Montana: -0.6, Nebraska: -0.6, Nevada: 0.0,
  "New Hampshire": 0.1, "New Jersey": 0.5, "New Mexico": 0.4, "New York": 0.7,
  "North Carolina": -0.1, "North Dakota": -0.9, Ohio: -0.6, Oklahoma: -0.9,
  Oregon: 0.6, Pennsylvania: 0.0, "Rhode Island": 0.7, "South Carolina": -0.6,
  "South Dakota": -0.9, Tennessee: -0.9, Texas: -0.5, Utah: -0.5,
  Vermont: 0.9, Virginia: 0.4, Washington: 0.7, "West Virginia": -0.9,
  Wisconsin: 0.0, Wyoming: -1.0, "District of Columbia": 0.95,
};

const CHOROPLETH_THRESHOLD = 500;

function choroplethFillColor(lean: number, totalRegistrations: number): string {
  const progress = Math.min(Math.max(totalRegistrations, 0) / CHOROPLETH_THRESHOLD, 1);
  const isR = lean < 0;
  const s = Math.abs(lean);
  const rS = isR ? Math.round(lerp(180, 220, s)) : 100;
  const gS = isR ? 38 : Math.round(lerp(100, 38, s));
  const bS = isR ? 38 : Math.round(lerp(180, 235, s));
  return `rgb(${Math.round(lerp(rS, 113, progress))},${Math.round(lerp(gS, 113, progress))},${Math.round(lerp(bS, 122, progress))})`;
}

function choroplethBorderColor(lean: number, totalRegistrations: number): string {
  const progress = Math.min(Math.max(totalRegistrations, 0) / CHOROPLETH_THRESHOLD, 1);
  const isR = lean < 0;
  const s = Math.abs(lean);
  const rS = isR ? Math.round(lerp(160, 200, s)) : 80;
  const gS = isR ? 60 : Math.round(lerp(80, 50, s));
  const bS = isR ? 60 : Math.round(lerp(160, 210, s));
  return `rgb(${Math.round(lerp(rS, 82, progress))},${Math.round(lerp(gS, 82, progress))},${Math.round(lerp(bS, 91, progress))})`;
}

function getChoroplethLeanLookup(m: maplibregl.Map): Record<string, number> {
  const features = m.querySourceFeatures("territory", { sourceLayer: "territories" });
  const lookup: Record<string, number> = {};
  for (const f of features) {
    if (!f.id) continue;
    const dn = (f.properties as { display_name?: string }).display_name ?? "";
    lookup[String(f.id)] = US_STATE_LEAN[dn] ?? 0;
  }
  return lookup;
}

function initializeChoroplethColors(m: maplibregl.Map): void {
  const features = m.querySourceFeatures("territory", { sourceLayer: "territories" });
  for (const f of features) {
    if (!f.id) continue;
    const dn = (f.properties as { display_name?: string }).display_name ?? "";
    const lean = US_STATE_LEAN[dn] ?? 0;
    const color = choroplethFillColor(lean, 0);
    const borderColor = choroplethBorderColor(lean, 0);
    m.setFeatureState(
      { source: "territory", sourceLayer: "territories", id: f.id },
      { color, border_color: borderColor, opacity: 0.55, border_width: 1.5, border_opacity: 0.85 },
    );
  }
}

// ─── Territory heat helpers ───────────────────────────────────────────────────

function claimHeatColor(isGroup: boolean, totalValue: number): string {
  const t = Math.min(Math.max(totalValue, 0) / 50, 1);
  if (isGroup) {
    return `rgb(${Math.round(lerp(6, 16, t))},${Math.round(lerp(120, 185, t))},${Math.round(lerp(80, 129, t))})`;
  }
  return `rgb(${Math.round(lerp(30, 59, t))},${Math.round(lerp(80, 130, t))},${Math.round(lerp(180, 246, t))})`;
}

function claimHeatOpacity(owned: boolean, totalValue: number): number {
  if (!owned) return 0.22;
  return lerp(0.32, 0.50, Math.min(totalValue / 50, 1));
}

function claimBorderWidth(owned: boolean, totalValue: number): number {
  if (!owned) return 1.3;
  return lerp(2.5, 4.5, Math.min(totalValue / 50, 1));
}

function claimBorderOpacity(owned: boolean, _totalValue: number): number {
  return owned ? 1.0 : 0.7;
}

function claimBorderColor(owned: boolean, isGroup: boolean, totalValue: number): string {
  if (!owned) return "#a1a1aa";
  return claimHeatColor(isGroup, totalValue);
}

// ─── Legend layer-visibility toggles ──────────────────────────────────────────

type LayerToggleState = {
  showUnclaimedTerritory: boolean;
  showGroupTerritory: boolean;
  showIndividualTerritory: boolean;
  showCleanupDots: boolean;
  showGroupEventDots: boolean;
  showReports: boolean;
  showHotspots: boolean;
  showEventRadius: boolean;
  showGroupRoutes: boolean;
  showAdhocRoutes: boolean;
  showGroupEvents: boolean;
  showMapEvents: boolean;
  showPartners: boolean;
  showBonusSpots: boolean;
  showZipStats: boolean;
  showNeighborhoodStats: boolean;
  showBoroughStats: boolean;
  showCityStats: boolean;
  showPhiladelphiaNeighborhoodStats: boolean;
  showChicagoNeighborhoodStats: boolean;
  showLaNeighborhoodStats: boolean;
};

// Persists the legend's layer-visibility toggles across page visits (per browser,
// shared across all campaigns/maps — these are display prefs, not per-campaign data).
const LEGEND_TOGGLE_STORAGE_KEY = "frontline:map-legend-toggles";

let cachedStoredToggles: Partial<LayerToggleState> | null | undefined;

function readStoredToggles(): Partial<LayerToggleState> {
  if (cachedStoredToggles === undefined) {
    cachedStoredToggles = null;
    if (typeof window !== "undefined") {
      try {
        const raw = window.localStorage.getItem(LEGEND_TOGGLE_STORAGE_KEY);
        cachedStoredToggles = raw ? (JSON.parse(raw) as Partial<LayerToggleState>) : null;
      } catch {
        cachedStoredToggles = null;
      }
    }
  }
  return cachedStoredToggles ?? {};
}

function storedToggle(key: keyof LayerToggleState, defaultValue = true): boolean {
  const value = readStoredToggles()[key];
  return typeof value === "boolean" ? value : defaultValue;
}

// Case expression resolving to 1/0 per-feature based on which territory category
// (unclaimed / group / individual) it currently is, driven by the `claim_owned` /
// `claim_is_group` feature-state set in applyClaimsAsFeatureState. Multiplying this
// into an opacity expression's per-stop output (not wrapping the whole interpolate)
// keeps "zoom" as the direct input to the top-level interpolate, per the existing
// restriction noted where territory-fill/territory-border are defined.
function territoryCategoryFactor(t: LayerToggleState): unknown {
  return [
    "case",
    ["==", ["coalesce", ["feature-state", "claim_owned"], false], false], t.showUnclaimedTerritory ? 1 : 0,
    ["==", ["coalesce", ["feature-state", "claim_is_group"], false], true], t.showGroupTerritory ? 1 : 0,
    t.showIndividualTerritory ? 1 : 0,
  ];
}

// MapLibre's layer-bound mouse events (hover/click) fire based on rendered
// geometry regardless of paint opacity, so a feature hidden via
// territoryFillOpacityExpr (opacity 0) is still hoverable/clickable unless
// callers separately check this before showing a tooltip or opening a panel.
function territoryFeatureToggledOn(
  state: { claim_owned?: boolean; claim_is_group?: boolean },
  t: LayerToggleState,
): boolean {
  if (!state.claim_owned) return t.showUnclaimedTerritory;
  return state.claim_is_group ? t.showGroupTerritory : t.showIndividualTerritory;
}

function territoryFillOpacityExpr(t: LayerToggleState): unknown {
  const factor = territoryCategoryFactor(t);
  return [
    "interpolate", ["linear"], ["zoom"],
    9, ["*", ["min", ["+", ["coalesce", ["feature-state", "opacity"], 0.14], ["coalesce", ["feature-state", "pulse_extra"], 0]], 0.95], factor],
    15, ["*", ["min", ["+", ["coalesce", ["feature-state", "opacity"], 0.4], ["coalesce", ["feature-state", "pulse_extra"], 0]], 0.95], factor],
  ];
}

function territoryBorderOpacityExpr(t: LayerToggleState): unknown {
  const factor = territoryCategoryFactor(t);
  return [
    "interpolate", ["linear"], ["zoom"],
    9, ["*", ["case",
      ["boolean", ["feature-state", "hover"], false],
      ["coalesce", ["feature-state", "border_opacity"], 0.85],
      ["*", ["coalesce", ["feature-state", "border_opacity"], 0.85], 0.35],
    ], factor],
    15, ["*", ["case",
      ["boolean", ["feature-state", "hover"], false],
      ["coalesce", ["feature-state", "border_opacity"], 0.85],
      ["coalesce", ["feature-state", "border_opacity"], 0.85],
    ], factor],
  ];
}

// Case expression resolving to 1/0 per-feature for the two route categories (a
// pre-planned group event route vs. an ad-hoc route), driven by the `is_event`
// geojson property already on each route feature.
function routeCategoryFactor(t: LayerToggleState): unknown {
  return ["case", ["get", "is_event"], t.showGroupRoutes ? 1 : 0, t.showAdhocRoutes ? 1 : 0];
}

// Maps legend toggles to the data-bbox endpoint's category keys, so the fit-to-extent button
// can zoom to only what's currently visible instead of always fitting to every category.
function dataBboxCategoriesForToggles(t: LayerToggleState): string[] {
  const categories: string[] = [];
  if (t.showCleanupDots || t.showGroupEventDots) categories.push("contributions");
  if (t.showGroupRoutes || t.showAdhocRoutes) categories.push("routes");
  if (t.showReports) categories.push("reports");
  if (t.showGroupEvents || t.showMapEvents) categories.push("events");
  return categories;
}

// The territory-event-highlight layer's dashed border is driven by two separate
// feature-state flags (event_highlight_hotspot / event_highlight_map, set in
// applyEventAreaHighlights) so each category's toggle can independently hide its
// own highlight without affecting the other's.
function territoryEventHighlightOpacityExpr(t: LayerToggleState): unknown {
  return [
    "case",
    ["all", ["boolean", ["feature-state", "event_highlight_hotspot"], false], t.showHotspots],
    0.95,
    ["all", ["boolean", ["feature-state", "event_highlight_map"], false], t.showMapEvents],
    0.95,
    0,
  ];
}

/** Feature properties that draw a split event's route in its own color. Past events stay grey. */
function ownColorProps(r: CampaignCleanupRoute, event: MapCleanupEvent | undefined) {
  if (!r.color || event?.is_past) return {};
  const { textColor, glowColor } = routeColorShades(r.color);
  return { color: r.color, arrow_color: textColor, glow_color: glowColor };
}

function applyLayerVisibility(m: maplibregl.Map, t: LayerToggleState): void {
  if (m.getLayer("territory-fill")) {
    m.setPaintProperty("territory-fill", "fill-opacity", territoryFillOpacityExpr(t) as never);
  }
  if (m.getLayer("territory-border")) {
    m.setPaintProperty("territory-border", "line-opacity", territoryBorderOpacityExpr(t) as never);
  }

  const vis = (show: boolean) => (show ? "visible" : "none");
  const setVis = (layerId: string, show: boolean) => {
    if (m.getLayer(layerId)) m.setLayoutProperty(layerId, "visibility", vis(show));
  };
  setVis("contribution-dots", t.showCleanupDots);
  setVis("contribution-dots-hit", t.showCleanupDots);
  setVis("contribution-dots-halo", t.showGroupEventDots);
  setVis("report-dots", t.showReports);
  setVis("report-dots-hit", t.showReports);
  setVis("report-radius-fill", t.showReports);
  setVis("report-radius-line", t.showReports);
  setVis("cleanup-event-radius-fill", t.showEventRadius && t.showGroupEvents);
  setVis("cleanup-event-radius-line", t.showEventRadius && t.showGroupEvents);
  setVis("cleanup-routes-buffer-fill", t.showEventRadius && t.showGroupEvents);
  setVis("cleanup-routes-buffer-line", t.showEventRadius && t.showGroupEvents);
  setVis("bonus-spot-radius-fill", t.showBonusSpots);
  setVis("bonus-spot-radius-line", t.showBonusSpots);
  setVis("zip-stats-fill", t.showZipStats);
  setVis("zip-stats-outline", t.showZipStats);
  setVis("nyc-neighborhoods-stats-fill", t.showNeighborhoodStats);
  setVis("nyc-neighborhoods-stats-outline", t.showNeighborhoodStats);
  setVis("nyc-boroughs-stats-fill", t.showBoroughStats);
  setVis("nyc-boroughs-stats-outline", t.showBoroughStats);
  setVis("cities-stats-fill", t.showCityStats);
  setVis("cities-stats-outline", t.showCityStats);
  setVis("philadelphia-neighborhoods-stats-fill", t.showPhiladelphiaNeighborhoodStats);
  setVis("philadelphia-neighborhoods-stats-outline", t.showPhiladelphiaNeighborhoodStats);
  setVis("chicago-neighborhoods-stats-fill", t.showChicagoNeighborhoodStats);
  setVis("chicago-neighborhoods-stats-outline", t.showChicagoNeighborhoodStats);
  setVis("la-neighborhoods-stats-fill", t.showLaNeighborhoodStats);
  setVis("la-neighborhoods-stats-outline", t.showLaNeighborhoodStats);

  if (m.getLayer("territory-event-highlight")) {
    m.setPaintProperty("territory-event-highlight", "line-opacity", territoryEventHighlightOpacityExpr(t) as never);
  }

  const routeFactor = routeCategoryFactor(t);
  if (m.getLayer("cleanup-routes-casing")) {
    m.setPaintProperty("cleanup-routes-casing", "line-opacity", [
      "*", ["case", ["get", "is_past"], 0.45, 0.9], routeFactor,
    ] as never);
  }
  if (m.getLayer("cleanup-routes-line")) {
    m.setPaintProperty("cleanup-routes-line", "line-opacity", [
      "*", ["case", ["get", "is_past"], 0.55, 1], routeFactor,
    ] as never);
  }
  if (m.getLayer("cleanup-routes-arrows")) {
    m.setPaintProperty("cleanup-routes-arrows", "text-opacity", [
      "*", ["case", ["get", "is_past"], 0.5, 1], routeFactor,
    ] as never);
  }

  // Glow, comet, comet-glow and arrows (added by addRouteArrowLayers) are re-painted by an
  // animation loop every frame, so an opacity multiplier would be overwritten. Filter them
  // by route category instead; filters are not touched by that loop.
  const routeCategoryFilter = ["case", ["get", "is_event"], t.showGroupRoutes, t.showAdhocRoutes];
  const setFilter = (layerId: string, filter: unknown) => {
    if (m.getLayer(layerId)) m.setFilter(layerId, filter as never);
  };
  setFilter("cleanup-routes-glow", routeCategoryFilter);
  setFilter("cleanup-routes-arrows", routeCategoryFilter);
  // The comet layers only draw upcoming/ad-hoc routes (never past events).
  setFilter("cleanup-routes-comet", ["all", ["!", ["get", "is_past"]], routeCategoryFilter]);
  // The wash is one light blue gradient for the whole layer, so own-color routes skip it.
  setFilter("cleanup-routes-comet-glow", ["all", ["!", ["get", "is_past"]], ["!", ["has", "color"]], routeCategoryFilter]);
  // The start ring only exists for group event routes, so it follows that toggle.
  setVis("cleanup-routes-start", t.showGroupRoutes);
}

// Trash report dot radius by severity, shared by the map layer and its legend.
const REPORT_DOT_RADIUS = { low: 4, medium: 7, high: 11 };

function LegendToggle({
  checked,
  onChange,
  indent,
  children,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  indent?: boolean;
  children: React.ReactNode;
}) {
  return (
    <label
      className={`flex items-center gap-2.5 min-h-10 px-3 rounded-xl cursor-pointer select-none transition-[background-color,transform] duration-150 hover:bg-zinc-800/70 active:bg-zinc-800 active:scale-[0.98] touch-manipulation ${indent ? "ml-4" : ""
        }`}
    >
      <span className={`flex flex-1 items-center gap-2.5 min-w-0 text-[13px] ${checked ? "" : "opacity-50"}`}>{children}</span>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="peer sr-only"
      />
      <span
        aria-hidden="true"
        className={`relative w-9 h-5 shrink-0 rounded-full transition-colors duration-150 ${checked ? "bg-emerald-400" : "bg-zinc-700"}`}
      >
        <span
          className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform duration-150 ${checked ? "translate-x-4" : ""}`}
        />
      </span>
    </label>
  );
}

function applyClaimsAsFeatureState(
  map: maplibregl.Map,
  claims: TerritoryClaim[],
  claimLabels: Record<string, ClaimLabel> = {},
  isChoropleth = false,
): void {
  if (isChoropleth) {
    const leanLookup = getChoroplethLeanLookup(map);
    for (const claim of claims) {
      if (!claim.geo_unit_id) continue;
      const lean = leanLookup[claim.geo_unit_id] ?? 0;
      const totalValue = claim.total_value ?? 0;
      map.setFeatureState(
        { source: "territory", sourceLayer: "territories", id: claim.geo_unit_id },
        {
          color: choroplethFillColor(lean, totalValue),
          border_color: choroplethBorderColor(lean, totalValue),
          opacity: 0.55,
          border_width: 1.5,
          border_opacity: 0.9,
          total_value: totalValue,
        },
      );
    }
    return;
  }

  for (const claim of claims) {
    if (!claim.geo_unit_id) continue;
    const owned = !!(claim.claimed_by_group || claim.claimed_by_user);
    const isGroup = !!claim.claimed_by_group;
    const totalValue = claim.total_value ?? 0;
    const color = owned ? claimHeatColor(isGroup, totalValue) : "#a1a1aa";
    const opacity = claimHeatOpacity(owned, totalValue);
    const borderWidth = claimBorderWidth(owned, totalValue);
    const label = claimLabels[claim.geo_unit_id] ?? null;
    map.setFeatureState(
      { source: "territory", sourceLayer: "territories", id: claim.geo_unit_id },
      {
        color,
        border_color: claimBorderColor(owned, isGroup, totalValue),
        opacity,
        border_width: borderWidth,
        border_opacity: claimBorderOpacity(owned, totalValue),
        total_value: totalValue,
        claimed_label: label?.name ?? null,
        claim_is_group: label?.isGroup ?? false,
        claim_owned: owned,
      },
    );
  }
}

function applyEventAreaHighlights(
  map: maplibregl.Map,
  events: CampaignEvent[],
  eventGeoUnitIds: Record<string, string[]>,
): void {
  for (const event of events) {
    const isHotspot = event.event_type === "boss_spawn";
    const ids = eventGeoUnitIds[event.id] ?? (event.geo_unit_id ? [event.geo_unit_id] : []);
    for (const id of ids) {
      map.setFeatureState(
        { source: "territory", sourceLayer: "territories", id },
        isHotspot ? { event_highlight_hotspot: true } : { event_highlight_map: true },
      );
    }
  }
}

// ─── Photo marker helper (module-level to avoid stale closure) ───────────────

function addPhotoMarker(
  m: maplibregl.Map,
  loc: { id: string; latitude: number; longitude: number; photo_url: string | null; submitted_at?: string | null },
  onSelect: (photo: { url: string; contentType: "contribution_photo"; contentId: string }) => void,
  size = 48,
  offset?: [number, number],
  // When provided, the photo is wrapped in its own zoom-scalable element (pushed here) instead
  // of being sized directly on the positioning element — MapLibre applies its own `transform`
  // to the positioning element for geo-placement, so scaling needs an independent inner wrapper.
  scaleElsRef?: { current: HTMLDivElement[] },
  initialScale = 1,
): maplibregl.Marker {
  const el = document.createElement("div");
  el.style.cssText = `width:${size}px;height:${size}px;flex-shrink:0`;

  const inner = scaleElsRef ? document.createElement("div") : el;
  if (scaleElsRef) {
    inner.style.cssText =
      `width:${size}px;height:${size}px;transform-origin:center;` +
      `transform:scale(${initialScale});transition:transform 0.15s ease-out`;
    el.appendChild(inner);
    scaleElsRef.current.push(inner);
  }

  const photoEl = scaleElsRef ? document.createElement("div") : inner;
  photoEl.style.cssText =
    `width:${size}px;height:${size}px;border-radius:50%;overflow:hidden;border:2px solid rgba(255,255,255,0.7);` +
    "box-shadow:0 2px 10px rgba(0,0,0,0.6);cursor:pointer;flex-shrink:0;background:#27272a";
  if (scaleElsRef) inner.appendChild(photoEl);

  if (loc.photo_url) {
    const img = document.createElement("img");
    img.src = loc.photo_url;
    img.style.cssText = "width:100%;height:100%;object-fit:cover";
    photoEl.appendChild(img);
    photoEl.onclick = () => onSelect({ url: loc.photo_url!, contentType: "contribution_photo", contentId: loc.id });
  } else {
    photoEl.style.display = "flex";
    photoEl.style.alignItems = "center";
    photoEl.style.justifyContent = "center";
    photoEl.style.fontSize = "20px";
    photoEl.textContent = "📷";
  }

  return new maplibregl.Marker({ element: el, anchor: "center", offset })
    .setLngLat([loc.longitude, loc.latitude])
    .addTo(m);
}

// ─── Territory detail panel ───────────────────────────────────────────────────

const GROUP_PALETTE = ["#10b981", "#3b82f6", "#f59e0b", "#ec4899", "#8b5cf6"];

type ContribRow = {
  id: string;
  value: number | null;
  submitted_at: string | null;
  group_id: string | null;
  user_id: string | null;
  cleanup_id: string | null;
  profiles: { display_name: string | null; username: string; avatar_url: string | null } | null;
  groups: { name: string; slug: string | null; image_url: string | null } | null;
  cleanups: { metrics_small_bags: number | null; metrics_large_bags: number | null } | null;
};

type StatsDisplayRow = {
  id?: string;
  name: string;
  username: string | null;
  avatarUrl: string | null;
  groupName: string | null;
  groupSlug: string | null;
  groupImageUrl: string | null;
  points: number;
  submittedAt: string | null;
  smallBags: number;
  largeBags: number;
};

type SelectablePhoto = {
  url: string;
  contentType?: "contribution_photo" | "cleanup_log_photo";
  contentId?: string;
  gallery?: { url: string; contentId: string }[];
  galleryIndex?: number;
};

type ContributionPopupProps = {
  value?: number | null;
  submitted_at?: string | null;
  cleanup_event_id?: string | null;
  contributor_name?: string | null;
  photo_url?: string | null;
  id?: string;
};

type PopupRef = { current: maplibregl.Popup | null };

function openContributionPopup(
  m: maplibregl.Map,
  coords: [number, number],
  props: ContributionPopupProps,
  popupRef: PopupRef,
  onPhotoSelect: (photo: SelectablePhoto) => void,
) {
  popupRef.current?.remove();
  const box = document.createElement("div");
  box.style.cssText = "font-family:inherit;font-size:12px;";

  if (props.cleanup_event_id) {
    box.innerHTML =
      `<div style="color:#e4e4e7;font-weight:600;margin-bottom:4px;">Logged for a group event</div>` +
      `<a href="/cleanup-events/${props.cleanup_event_id}" style="color:#38bdf8;text-decoration:underline;">View event page ↗</a>`;
  } else {
    const date = props.submitted_at
      ? new Date(props.submitted_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })
      : "";
    const displayValue = props.value ?? 1;
    box.innerHTML =
      `<div>` +
      `<span style="font-size:13px">🗑️</span>` +
      `<span style="font-weight:600;font-size:12px;color:#f4f4f5;margin-left:6px">${displayValue} pt${displayValue !== 1 ? "s" : ""}</span>` +
      (date ? `<span style="color:#71717a;font-size:11px;margin-left:6px">${date}</span>` : "") +
      `</div>`;
    // textContent, not innerHTML: display names are user input.
    const by = document.createElement("div");
    by.style.cssText = "color:#a1a1aa;font-size:11px;margin-top:2px";
    by.textContent = `by ${props.contributor_name || "Anonymous"}`;
    box.appendChild(by);
  }

  // Tappable thumbnail that opens the shared photo lightbox (same one the photo markers use).
  if (props.photo_url) {
    const url = props.photo_url;
    const contentId = props.id;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.setAttribute("aria-label", "Enlarge photo");
    btn.style.cssText =
      "display:block;width:100%;margin-top:6px;padding:0;border:0;background:none;cursor:zoom-in;position:relative;touch-action:manipulation;";
    const img = document.createElement("img");
    img.src = url;
    img.alt = "Cleanup photo";
    img.loading = "lazy";
    img.style.cssText = "display:block;width:100%;height:110px;object-fit:cover;border-radius:8px;";
    const hint = document.createElement("span");
    hint.textContent = "Tap to enlarge";
    hint.style.cssText =
      "position:absolute;right:4px;bottom:4px;padding:1px 6px;border-radius:999px;background:rgba(0,0,0,0.65);color:#f4f4f5;font-size:10px;";
    btn.append(img, hint);
    btn.onclick = () => {
      popupRef.current?.remove();
      onPhotoSelect(contentId ? { url, contentType: "contribution_photo", contentId } : { url });
    };
    box.appendChild(btn);
  }

  popupRef.current = new maplibregl.Popup({
    closeButton: true,
    closeOnClick: true,
    maxWidth: props.cleanup_event_id ? "220px" : "200px",
  })
    .setLngLat(coords)
    .setDOMContent(box)
    .addTo(m);
}

// Fly to an activity item and open its popup. Built from the looked-up location rather than
// the map's own features, which only hold the most recent contributions.
function showActivity(
  m: maplibregl.Map,
  activity: ActivityLocation & { offsetX?: number },
  popupRef: PopupRef,
  onPhotoSelect: (photo: SelectablePhoto) => void,
) {
  const coords: [number, number] = [activity.longitude, activity.latitude];
  m.flyTo({ center: coords, zoom: ACTIVITY_FOCUS_ZOOM, offset: [activity.offsetX ?? 0, 0], duration: 900 });
  if (activity.kind === "contribution") {
    openContributionPopup(m, coords, activity, popupRef, onPhotoSelect);
    return;
  }
  popupRef.current?.remove();
  const box = document.createElement("div");
  box.style.cssText = "font-family:inherit;font-size:12px;color:#f4f4f5;font-weight:600;";
  box.textContent = "Trash report";
  popupRef.current = new maplibregl.Popup({ closeButton: true, closeOnClick: true, maxWidth: "200px" })
    .setLngLat(coords)
    .setDOMContent(box)
    .addTo(m);
}

type CleanupPhoto = { url: string; cleanupId: string };

function activityAgo(dateStr: string | null | undefined): string {
  if (!dateStr) return "";
  const minutes = Math.floor((Date.now() - new Date(dateStr).getTime()) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(dateStr).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function ActorName({ name, username }: { name: string; username?: string | null }) {
  const cls = "truncate text-sm font-bold text-zinc-50";
  return username ? (
    <Link href={`/users/${encodeURIComponent(username)}`} className={`${cls} hover:text-white`}>{name}</Link>
  ) : (
    <span className={cls}>{name}</span>
  );
}

function GroupTag({ name, slug, imageUrl }: { name: string; slug?: string | null; imageUrl?: string | null }) {
  const inner = (
    <>
      <Avatar avatarUrl={imageUrl} name={name} size="xs" />
      <span className="truncate">{name}</span>
    </>
  );
  const cls = "inline-flex min-w-0 items-center gap-1.5 text-xs font-semibold text-zinc-300";
  return slug ? (
    <Link href={`/groups/${slug}`} className={`${cls} hover:text-zinc-50`}>{inner}</Link>
  ) : (
    <span className={cls}>{inner}</span>
  );
}

function TerritoryPanel({
  geoUnitId,
  displayName,
  unitLabel,
  claim,
  claimLabel,
  reportCount,
  reportThreshold,
  reportPhotos,
  onClose,
  onPhotoSelect,
  onShowActivity,
  variant = "territory",
  campaignId,
}: {
  geoUnitId: string;
  displayName: string;
  unitLabel: string;
  claim: TerritoryClaim | null;
  claimLabel: ClaimLabel | null;
  reportCount: number;
  reportThreshold: number | null;
  reportPhotos: string[];
  onClose: () => void;
  onPhotoSelect: (photo: SelectablePhoto) => void;
  onShowActivity: (activity: ActivityLocation) => void;
  variant?: "territory" | "stats";
  campaignId?: string;
}) {
  const [contribs, setContribs] = useState<ContribRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [cleanupPhotos, setCleanupPhotos] = useState<CleanupPhoto[]>([]);
  const [showPointsInfo, setShowPointsInfo] = useState(false);
  const [bagTotals, setBagTotals] = useState({ small: 0, large: 0 });
  const [statsTotalPoints, setStatsTotalPoints] = useState(0);
  const [statsRecent, setStatsRecent] = useState<StatsDisplayRow[]>([]);
  const [statsReportCount, setStatsReportCount] = useState(0);
  const [statsTotalReportCount, setStatsTotalReportCount] = useState(0);
  const activityLocations = useActivityLocations(
    variant === "stats" ? statsRecent.slice(0, 7).map((r) => r.id) : contribs.slice(0, 7).map((c) => c.id),
  );
  const { values: pointValues, loading: pointValuesLoading } = useGameSettings([
    "small_bag_value",
    "large_bag_value",
    "pound_value",
  ] as const);

  useEffect(() => {
    if (variant === "stats") {
      setLoading(true);
      fetch(`${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/geo-units/${geoUnitId}/stats?campaign_id=${campaignId ?? ""}`)
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (!data) return;
          setStatsTotalPoints(data.total_points ?? 0);
          setBagTotals(data.bag_totals ?? { small: 0, large: 0 });
          setStatsReportCount(data.open_report_count ?? 0);
          setStatsTotalReportCount(data.total_report_count ?? 0);
          setCleanupPhotos(
            (data.cleanup_photos ?? []).map((p: { url: string; cleanup_id: string }) => ({
              url: p.url,
              cleanupId: p.cleanup_id,
            })),
          );
          setStatsRecent(
            (data.recent_contributions ?? []).map((r: {
              id?: string;
              value: number | null;
              submitted_at: string | null;
              group_name: string | null;
              contributor_name: string;
              contributor_username: string | null;
              contributor_avatar_url: string | null;
              group_slug: string | null;
              group_image_url: string | null;
              small_bags: number;
              large_bags: number;
            }) => ({
              id: r.id,
              name: r.contributor_name,
              username: r.contributor_username,
              avatarUrl: r.contributor_avatar_url,
              groupName: r.group_name,
              groupSlug: r.group_slug,
              groupImageUrl: r.group_image_url,
              points: r.value ?? 1,
              submittedAt: r.submitted_at,
              smallBags: r.small_bags,
              largeBags: r.large_bags,
            })),
          );
        })
        .finally(() => setLoading(false));
      return;
    }

    const supabase = createClient();
    (async () => {
      const {
        data: { user: currentUser },
      } = await supabase.auth.getUser();
      const { data: blockedRows } = currentUser
        ? await supabase.from("blocked_users").select("blocked_id").eq("blocker_id", currentUser.id)
        : { data: [] as { blocked_id: string }[] };
      const blockedIds = (blockedRows ?? []).map((b) => b.blocked_id);

      let contribsQuery = supabase
        .from("contributions")
        .select("id, value, submitted_at, group_id, user_id, cleanup_id, groups(name, slug, image_url), cleanups!cleanup_id(metrics_small_bags, metrics_large_bags)")
        .eq("geo_unit_id", geoUnitId)
        .order("submitted_at", { ascending: false })
        .limit(20);
      if (blockedIds.length > 0) {
        contribsQuery = contribsQuery.not("user_id", "in", `(${blockedIds.join(",")})`);
      }
      return (contribsQuery as unknown as Promise<{ data: Omit<ContribRow, "profiles">[] | null }>);
    })()
      .then(async ({ data }) => {
        const rows = data ?? [];
        const userIds = [...new Set(rows.map((r) => r.user_id).filter((id): id is string => !!id))];
        const profilesById = new Map<string, { display_name: string | null; username: string; avatar_url: string | null }>();
        if (userIds.length > 0) {
          const { data: profiles } = await supabase
            .schema("public")
            .from("profiles")
            .select("id, display_name, username, avatar_url")
            .in("id", userIds);
          for (const p of profiles ?? []) profilesById.set(p.id, p);
        }
        setContribs(rows.map((r) => ({ ...r, profiles: r.user_id ? profilesById.get(r.user_id) ?? null : null })));
        setLoading(false);
      });

    supabase
      .from("cleanups")
      .select("id, image_urls")
      .eq("geo_unit_id", geoUnitId)
      .order("created_at", { ascending: false })
      .limit(10)
      .then(({ data }) => {
        const photos = (data ?? []).flatMap((c: { id: string; image_urls: string[] | null }) =>
          (c.image_urls ?? []).map((url) => ({ url, cleanupId: c.id })),
        );
        setCleanupPhotos(photos);
      });

    supabase
      .from("cleanups")
      .select("metrics_small_bags, metrics_large_bags")
      .eq("geo_unit_id", geoUnitId)
      .then(({ data }) => {
        const totals = (data ?? []).reduce(
          (acc, c: { metrics_small_bags: number | null; metrics_large_bags: number | null }) => {
            acc.small += c.metrics_small_bags ?? 0;
            acc.large += c.metrics_large_bags ?? 0;
            return acc;
          },
          { small: 0, large: 0 },
        );
        setBagTotals(totals);
      });
  }, [geoUnitId, variant, campaignId]);

  const holdingGroupId = claim?.claimed_by_group ?? null;

  const groupBreakdown = useMemo(() => {
    if (variant === "stats") return [];
    const map = new Map<string, { name: string; points: number }>();
    for (const c of contribs) {
      if (!c.group_id) continue;
      const name = c.groups?.name ?? "Unknown";
      const points = c.value ?? 1;
      const existing = map.get(c.group_id);
      if (existing) existing.points += points;
      else map.set(c.group_id, { name, points });
    }
    return Array.from(map.entries())
      .map(([id, v]) => ({ id, ...v }))
      .sort((a, b) => b.points - a.points);
  }, [contribs, variant]);

  const groupColors = useMemo(() => {
    const colors: Record<string, string> = {};
    let idx = 1;
    for (const g of groupBreakdown) {
      if (g.id === holdingGroupId) colors[g.id] = GROUP_PALETTE[0];
      else { colors[g.id] = GROUP_PALETTE[idx % GROUP_PALETTE.length]; idx++; }
    }
    return colors;
  }, [groupBreakdown, holdingGroupId]);

  const totalPoints = variant === "stats" ? statsTotalPoints : (claim?.total_value ?? 0);
  const totalBagCount = bagTotals.small + bagTotals.large;
  const isContested = variant === "territory" && groupBreakdown.length > 1;
  const isClaimed = variant === "territory" && !!(claim?.claimed_by_group || claim?.claimed_by_user);
  const maxGroupPoints = groupBreakdown[0]?.points ?? 1;
  const isGroup = claimLabel?.isGroup ?? false;
  const hasStats = variant === "stats" ? (statsTotalPoints > 0 || totalBagCount > 0 || statsTotalReportCount > 0) : isClaimed;

  const GEO_LABEL_TONE: Record<string, string> = {
    ZIP: "text-sky-500",
    Postcode: "text-sky-500",
    Neighborhood: "text-emerald-500",
    Borough: "text-violet-500",
    City: "text-rose-500",
  };

  const accentHex = variant === "stats"
    ? "#3b82f6"
    : isClaimed
      ? (holdingGroupId ? (groupColors[holdingGroupId] ?? GROUP_PALETTE[0]) : "#3b82f6")
      : "#3f3f46";

  return (
    <>
      <div className="absolute top-auto bottom-[calc(var(--bottom-nav-h,0px)+7rem)] sm:top-[calc(var(--map-top,0px)+8.5rem)] sm:bottom-4 right-2 left-2 sm:left-auto z-40 sm:w-64 max-h-[60dvh] overflow-y-auto rounded-t-2xl sm:rounded-2xl border border-zinc-800 bg-zinc-900/95 shadow-elevation-4 backdrop-blur-md pb-safe flex flex-col">

        {/* Header */}
        <div className="border-b border-zinc-800 pb-3 pl-4 pr-3 pt-3">
          <div className="flex items-start justify-between">
            <div>
              <p className={`mb-1 text-[11px] font-bold uppercase tracking-widest ${GEO_LABEL_TONE[unitLabel] ?? "text-emerald-500"}`}>
                {variant === "stats" ? `${unitLabel} Stats` : `${unitLabel} Leader`}
              </p>
              <p className="text-xl font-black leading-none tracking-tight text-zinc-100">
                {variant === "stats" ? displayName : `${unitLabel} ${displayName}`}
              </p>
            </div>
            <div className="flex items-center gap-2 mt-0.5">
              {isClaimed && isContested && (
                <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded uppercase tracking-wide ${isContested
                  ? "bg-amber-950/80 text-amber-400 border border-amber-800/60"
                  : "bg-emerald-950/80 text-emerald-400 border border-emerald-800/60"
                  }`}>
                  Contested
                </span>
              )}
              <IconButton onClick={onClose} className="-mr-2.5 -mt-1.5 text-3xl leading-none text-zinc-400 hover:text-zinc-100 active:text-zinc-100 transition-colors duration-150" aria-label="Close">×</IconButton>
            </div>
          </div>

          <div className="mt-2.5">
            {variant === "territory" && (
              claimLabel ? (
                <div className="flex items-center gap-1.5">
                  {isGroup && claimLabel.groupSlug ? (
                    <Link
                      href={`/groups/${claimLabel.groupSlug}`}
                      className="truncate text-sm font-semibold hover:underline active:underline"
                      style={{ color: accentHex }}
                    >
                      {claimLabel.name}
                    </Link>
                  ) : (
                    <span className="truncate text-sm font-semibold" style={{ color: accentHex }}>
                      {claimLabel.name}
                    </span>
                  )}
                  <span className="ml-auto text-[10px] font-bold uppercase tracking-widest text-zinc-500 shrink-0">leads</span>
                </div>
              ) : (
                <span className="text-sm text-zinc-500">No leader yet</span>
              )
            )}
            {hasStats && (
              <div className="mt-3 flex gap-6">
                <div>
                  <p className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-widest text-zinc-500">
                    Points
                    <button
                      onClick={() => setShowPointsInfo(true)}
                      className="-my-2 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-zinc-500 hover:text-zinc-200 active:text-zinc-200 active:scale-[0.92] transition-[color,transform] duration-150 touch-manipulation"
                      aria-label="What are points?"
                      title="What are points?"
                    >
                      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
                        <circle cx="8" cy="8" r="6.25" />
                        <path d="M8 7.25v3.5" />
                        <circle cx="8" cy="5" r="0.5" fill="currentColor" />
                      </svg>
                    </button>
                  </p>
                  <p className="mt-0.5 text-2xl font-black leading-none text-zinc-50 tabular-nums">{totalPoints}</p>
                </div>
                {totalBagCount > 0 && (
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-widest text-zinc-500">Bags</p>
                    <p className="mt-2 text-2xl font-black leading-none text-zinc-50 tabular-nums">{totalBagCount}</p>
                    {bagTotals.small > 0 && bagTotals.large > 0 && (
                      <p className="mt-1 text-[11px] text-zinc-500 tabular-nums">{bagTotals.small} small, {bagTotals.large} large</p>
                    )}
                  </div>
                )}
                {variant === "stats" && statsTotalReportCount > 0 && (
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-widest text-zinc-500">Reports</p>
                    <p className="mt-2 text-2xl font-black leading-none text-zinc-50 tabular-nums">{statsTotalReportCount}</p>
                    {statsReportCount > 0 && (
                      <p className="mt-1 text-[11px] font-semibold text-orange-400 tabular-nums">{statsReportCount} open</p>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto">
          {/* Group battle bars */}
          {isContested && (
            <div className="border-b border-zinc-800 px-4 py-3">
              <p className="mb-3 flex items-center gap-2 text-[11px] font-bold uppercase tracking-widest text-violet-400"><span aria-hidden="true" className="h-2 w-2 rounded-full bg-violet-400" />Group Battle</p>
              <div className="space-y-2.5">
                {groupBreakdown.map((g) => {
                  const color = groupColors[g.id] ?? "#71717a";
                  const isHolder = g.id === holdingGroupId;
                  const pct = (g.points / maxGroupPoints) * 100;
                  return (
                    <div key={g.id}>
                      <div className="flex items-start justify-between mb-1">
                        <div className="flex items-start gap-1.5">
                          <div className="w-2 h-2 rounded-full shrink-0 mt-0.5" style={{ background: color }} />
                          <span className={`text-xs break-words ${isHolder ? "font-semibold" : "text-zinc-400"}`}
                            style={isHolder ? { color } : {}}>
                            {g.name}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0 ml-2">
                          {isHolder && <span className="text-[10px] text-zinc-500 leading-none">holds</span>}
                          <span className="text-xs font-mono tabular-nums text-zinc-300">{g.points}</span>
                        </div>
                      </div>
                      <div className="h-2 bg-zinc-800 rounded-full overflow-hidden">
                        <div className="h-full rounded-full transition-all duration-500" style={{ width: `${pct}%`, background: color }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Hotspot progress */}
          {reportThreshold !== null && (
            <div className="px-4 py-3 border-t border-zinc-800 first:border-t-0">
              <p className="mb-2 flex items-center gap-2 text-[11px] font-bold uppercase tracking-widest text-orange-400"><span aria-hidden="true" className="h-2 w-2 rounded-full bg-orange-400" />Hotspot Status</p>
              {reportCount === 0 ? (
                <p className="text-xs text-zinc-500">No reports yet</p>
              ) : (
                <>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-xs font-semibold text-orange-400">{reportCount} open report{reportCount !== 1 ? "s" : ""}</span>
                    <span className="text-xs text-zinc-500 tabular-nums">{reportCount} / {reportThreshold}</span>
                  </div>
                  <div className="h-1.5 bg-zinc-800 rounded-full overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-500 bg-orange-500"
                      style={{ width: `${Math.min((reportCount / reportThreshold) * 100, 100)}%` }}
                    />
                  </div>
                  {reportCount >= reportThreshold && (
                    <p className="mt-1.5 text-[11px] text-orange-400 font-semibold">Threshold reached. Hotspot active!</p>
                  )}
                  {reportPhotos.length > 0 && (
                    <div className="mt-2 flex gap-1.5 flex-wrap">
                      {reportPhotos.slice(0, 4).map((url, i) => (
                        <button
                          key={i}
                          onClick={() => onPhotoSelect({ url })}
                          className="w-11 h-11 rounded-lg overflow-hidden border border-zinc-700 flex-shrink-0 hover:border-orange-500 active:border-orange-500 active:scale-[0.95] transition-[border-color,transform] duration-150 touch-manipulation"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={url} alt="Report photo" className="w-full h-full object-cover" />
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* Cleanup photos */}
          {cleanupPhotos.length > 0 && (
            <div className="px-4 py-3 border-t border-zinc-800">
              <p className="mb-2 flex items-center gap-2 text-[11px] font-bold uppercase tracking-widest text-emerald-400"><span aria-hidden="true" className="h-2 w-2 rounded-full bg-emerald-400" />Cleanup Photos</p>
              <div className="flex gap-1.5 flex-wrap">
                {cleanupPhotos.slice(0, 4).map((photo, i) => (
                  <button
                    key={i}
                    onClick={() =>
                      onPhotoSelect({
                        url: photo.url,
                        contentType: "cleanup_log_photo",
                        contentId: photo.cleanupId,
                        gallery: cleanupPhotos.map((p) => ({ url: p.url, contentId: p.cleanupId })),
                        galleryIndex: i,
                      })
                    }
                    className="w-11 h-11 rounded-lg overflow-hidden border border-zinc-700 flex-shrink-0 hover:border-emerald-500 active:border-emerald-500 active:scale-[0.95] transition-[border-color,transform] duration-150 touch-manipulation"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={photo.url} alt="Cleanup photo" className="w-full h-full object-cover" />
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Recent activity */}
          <div className="px-4 py-3">
            <p className="mb-2 flex items-center gap-2 text-[11px] font-bold uppercase tracking-widest text-sky-400"><span aria-hidden="true" className="h-2 w-2 rounded-full bg-sky-400" />Recent Activity</p>
            {loading ? (
              <p className="text-xs text-zinc-700">Loading…</p>
            ) : variant === "stats" ? (
              statsRecent.length === 0 ? (
                <p className="text-xs text-zinc-700">No cleanups logged yet</p>
              ) : (
                <div className="divide-y divide-zinc-800">
                  {statsRecent.slice(0, 7).map((r, i) => {
                    const spot = r.id ? activityLocations.get(r.id) : undefined;
                    return (
                      <div
                        key={r.id ?? i}
                        className={`flex min-w-0 items-start gap-3 py-2.5 ${spot ? MAP_ROW_CLASS : ""}`}
                        {...(spot ? mapRowProps(() => onShowActivity(spot)) : {})}
                      >
                      <Avatar avatarUrl={r.avatarUrl} name={r.name} username={r.username} size="sm" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2">
                          <ActorName name={r.name} username={r.username} />
                          <span className="shrink-0 text-[11px] text-zinc-500">{activityAgo(r.submittedAt)}</span>
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                          <span className="text-xs font-extrabold text-zinc-50 tabular-nums">{r.points} pts</span>
                          {r.smallBags > 0 && <span className="text-xs text-zinc-400 tabular-nums">{r.smallBags} small</span>}
                          {r.largeBags > 0 && <span className="text-xs text-zinc-400 tabular-nums">{r.largeBags} large</span>}
                          {r.groupName && <GroupTag name={r.groupName} slug={r.groupSlug} imageUrl={r.groupImageUrl} />}
                        </div>
                      </div>
                    </div>
                    );
                  })}
                </div>
              )
            ) : contribs.length === 0 ? (
              <p className="text-xs text-zinc-700">No cleanups logged yet</p>
            ) : (
              <div className="divide-y divide-zinc-800">
                {contribs.slice(0, 7).map((c, i) => {
                  const name = c.profiles?.display_name ?? c.profiles?.username ?? "Anonymous";
                  const groupName = c.groups?.name;
                  const small = c.cleanups?.metrics_small_bags ?? 0;
                  const large = c.cleanups?.metrics_large_bags ?? 0;
                  const spot = activityLocations.get(c.id);
                  return (
                    <div
                      key={c.id}
                      className={`flex min-w-0 items-start gap-3 py-2.5 ${spot ? MAP_ROW_CLASS : ""}`}
                      {...(spot ? mapRowProps(() => onShowActivity(spot)) : {})}
                    >
                      <Avatar avatarUrl={c.profiles?.avatar_url} name={name} username={c.profiles?.username} size="sm" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2">
                          <ActorName name={name} username={c.profiles?.username} />
                          <span className="shrink-0 text-[11px] text-zinc-500">{activityAgo(c.submitted_at)}</span>
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                          <span className="text-xs font-extrabold text-zinc-50 tabular-nums">{c.value ?? 1} pts</span>
                          {small > 0 && <span className="text-xs text-zinc-400 tabular-nums">{small} small</span>}
                          {large > 0 && <span className="text-xs text-zinc-400 tabular-nums">{large} large</span>}
                          {groupName && <GroupTag name={groupName} slug={c.groups?.slug} imageUrl={c.groups?.image_url} />}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
      {showPointsInfo && (
        <BodyPortal>
          <div
            className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 px-4"
            onClick={() => setShowPointsInfo(false)}
          >
            <div
              className="w-full max-w-xs rounded-[20px] bg-zinc-900 ring-1 ring-inset ring-white/5 p-5 shadow-elevation-4"
              onClick={(e) => e.stopPropagation()}
            >
              <h2 className="text-base font-bold text-zinc-100">What are points?</h2>
              <p className="mt-2 text-sm text-zinc-400">Points are how we rank cleanups. Bigger hauls earn more.</p>
              <ul className="mt-3 space-y-1.5 text-sm text-zinc-300">
                <li className="flex justify-between"><span>Small bag</span><span className="tabular-nums"><SettingValue value={pointValues.small_bag_value} loading={pointValuesLoading} /> pt{pointValues.small_bag_value !== 1 ? "s" : ""}</span></li>
                <li className="flex justify-between"><span>Large bag</span><span className="tabular-nums"><SettingValue value={pointValues.large_bag_value} loading={pointValuesLoading} /> pts</span></li>
                <li className="flex justify-between"><span>Per pound</span><span className="tabular-nums"><SettingValue value={pointValues.pound_value} loading={pointValuesLoading} /> pts</span></li>
              </ul>
              <button
                type="button"
                onClick={() => setShowPointsInfo(false)}
                className="mt-5 w-full min-h-11 rounded-xl bg-zinc-800 px-4 py-2.5 text-sm font-semibold text-zinc-100 hover:bg-zinc-700 active:scale-[0.96] transition-[background-color,transform] duration-150 touch-manipulation"
              >
                Got it
              </button>
            </div>
          </div>
        </BodyPortal>
      )}
    </>
  );
}

// ─── State detail panel (choropleth campaigns) ────────────────────────────────

function StatePanel({
  geoUnitId,
  displayName,
  totalActions,
  onClose,
}: {
  geoUnitId: string;
  displayName: string;
  totalActions: number;
  onClose: () => void;
}) {
  const lean = US_STATE_LEAN[displayName] ?? 0;
  const progress = Math.min(totalActions / CHOROPLETH_THRESHOLD, 1);
  const isR = lean < 0;
  const accentColor = isR ? "#ef4444" : "#3b82f6";
  const party = Math.abs(lean) < 0.15 ? "Swing" : isR ? "Republican" : "Democrat";

  return (
    <div className="absolute top-auto bottom-[calc(var(--bottom-nav-h,0px)+7rem)] sm:top-[calc(var(--map-top,0px)+8.5rem)] sm:bottom-4 right-2 left-2 sm:left-auto z-40 sm:w-64 max-h-[60dvh] overflow-y-auto rounded-t-2xl sm:rounded-2xl border border-zinc-800 bg-zinc-900/95 shadow-elevation-4 backdrop-blur-md pb-safe flex flex-col">
      <div className="border-b border-zinc-800 pb-3 pl-4 pr-3 pt-3">
        <div className="flex items-start justify-between">
          <div>
            <p className="mb-1 flex items-center gap-2 text-[11px] font-bold uppercase tracking-widest" style={{ color: accentColor }}><span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ background: accentColor }} />State</p>
            <p className="text-xl font-black leading-none tracking-tight text-zinc-100">{displayName}</p>
            <p className="mt-1 text-xs font-bold" style={{ color: accentColor }}>{party}</p>
          </div>
          <IconButton onClick={onClose} className="ml-2 -mr-2.5 -mt-1.5 text-3xl leading-none text-zinc-400 hover:text-zinc-100 active:text-zinc-100 transition-colors duration-150" aria-label="Close">×</IconButton>
        </div>
      </div>
      <div className="px-4 pt-3 pb-4">
        <div className="flex items-baseline justify-between mb-1.5">
          <span className="text-xs text-zinc-500">Actions</span>
          <span className="text-sm font-black text-zinc-50 tabular-nums">
            {totalActions.toLocaleString()} / {CHOROPLETH_THRESHOLD.toLocaleString()}
          </span>
        </div>
        <div className="h-2 bg-zinc-800 rounded-full overflow-hidden">
          <div
            className="h-full rounded-full transition-all duration-500"
            style={{ width: `${progress * 100}%`, background: accentColor }}
          />
        </div>
        <p className="mt-2 text-xs text-zinc-500">
          {progress >= 1 ? "Fully neutralized ✓" : `${Math.round((1 - progress) * CHOROPLETH_THRESHOLD - totalActions + 1)} more to neutralize`}
        </p>
      </div>
    </div>
  );
}

function makeSolarPanelPattern(): ImageData {
  const size = 16;
  const data = new Uint8ClampedArray(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const o = i * 4;
    data[o] = 13; data[o + 1] = 20; data[o + 2] = 36; data[o + 3] = 255; // #0d1424
  }
  for (let k = 4; k < size; k += 4) {
    for (let i = 0; i < size; i++) {
      const h = (k * size + i) * 4;
      data[h] = 30; data[h + 1] = 53; data[h + 2] = 88; data[h + 3] = 255; // #1e3558
      const v = (i * size + k) * 4;
      data[v] = 30; data[v + 1] = 53; data[v + 2] = 88; data[v + 3] = 255;
    }
  }
  return new ImageData(data, size, size);
}

function pulseClaim(m: maplibregl.Map, geoUnitId: string): void {
  const obj = { v: 0.45 };
  gsap.to(obj, {
    v: 0,
    duration: 0.9,
    ease: "power2.out",
    onUpdate: () => {
      m.setFeatureState(
        { source: "territory", sourceLayer: "territories", id: geoUnitId },
        { pulse_extra: obj.v },
      );
    },
  });
}

// ─── Hex bloom detail panel ───────────────────────────────────────────────────

type HexPhoto = { photo_url: string; contribution_id: string; display_name: string | null; submitted_at: string | null };

function HexPanel({
  entry,
  campaignId,
  onClose,
  onPhotoSelect,
  refreshKey,
}: {
  entry: HexBloomEntry;
  campaignId: string;
  onClose: () => void;
  onPhotoSelect: (photo: SelectablePhoto) => void;
  refreshKey: number;
}) {
  const stageFloor = BLOOM_THRESHOLDS[entry.bloom_stage] ?? 0;
  const nextThreshold = BLOOM_THRESHOLDS[entry.bloom_stage + 1] ?? null;
  const stageColor = BLOOM_STAGE_COLORS[entry.bloom_stage];
  const stageLabel = BLOOM_STAGE_LABELS[entry.bloom_stage];
  const [photos, setPhotos] = useState<HexPhoto[]>([]);

  useEffect(() => {
    const base = process.env.NEXT_PUBLIC_FASTAPI_URL;
    fetch(`${base}/api/contributions/${campaignId}/hex/${entry.h3_index}/photos`)
      .then((r) => (r.ok ? r.json() : []))
      .then(setPhotos)
      .catch(() => { });
  }, [campaignId, entry.h3_index, refreshKey]);

  return (
    <div className="absolute top-auto bottom-[calc(var(--bottom-nav-h,0px)+7rem)] sm:top-[calc(var(--map-top,0px)+8.5rem)] sm:bottom-4 right-2 left-2 sm:left-auto z-40 sm:w-64 max-h-[60dvh] overflow-y-auto rounded-t-2xl sm:rounded-2xl border border-zinc-700/70 bg-zinc-900/95 shadow-elevation-4 backdrop-blur-sm pb-safe flex flex-col">
      <div className="absolute inset-y-0 left-0 w-[2px]" style={{ background: stageColor }} />
      <div className="border-b border-zinc-800 pb-2.5 pl-4 pr-3 pt-3">
        <div className="flex items-start justify-between">
          <div>
            <p className="mb-0.5 text-[10px] font-medium uppercase tracking-widest text-zinc-500">H3 Hex · Stage {entry.bloom_stage}</p>
            <p className="text-base font-bold text-zinc-100 leading-tight" style={{ color: stageColor }}>{stageLabel}</p>
          </div>
          <IconButton onClick={onClose} className="ml-2 -mr-2.5 -mt-1.5 text-3xl leading-none text-zinc-400 hover:text-zinc-100 active:text-zinc-100 transition-colors duration-150" aria-label="Close">×</IconButton>
        </div>
      </div>
      <div className="px-4 pt-3 pb-4">
        <div className="flex items-baseline justify-between mb-1.5">
          <span className="text-xs text-zinc-500">Bloom Score</span>
          <span className="text-sm font-bold text-zinc-200 tabular-nums">
            {formatPoints(entry.bloom_score)}
            {nextThreshold !== null ? ` / ${nextThreshold.toLocaleString()}` : " ✓ Max"}
          </span>
        </div>
        {nextThreshold !== null && (
          <div className="h-2 bg-zinc-800 rounded-full overflow-hidden">
            <div
              className="h-full rounded-full transition-all duration-500"
              style={{
                width: `${Math.min(((entry.bloom_score - stageFloor) / (nextThreshold - stageFloor)) * 100, 100)}%`,
                background: stageColor,
              }}
            />
          </div>
        )}
        {entry.seed_source && (
          <p className="mt-3 text-xs text-zinc-500">🌍 {entry.seed_source}</p>
        )}
        {photos.length > 0 && (
          <div className="mt-3">
            <p className="text-[10px] font-medium uppercase tracking-widest text-zinc-500 mb-1.5">
              Photos ({photos.length})
            </p>
            <div className="grid grid-cols-3 gap-1 max-h-56 overflow-y-auto">
              {photos.map((p, i) => (
                <div
                  key={i}
                  className="aspect-square overflow-hidden rounded-md bg-zinc-800 cursor-pointer hover:opacity-80 active:opacity-80 active:scale-[0.96] transition-[opacity,transform] duration-150 touch-manipulation"
                  onClick={() =>
                    onPhotoSelect({ url: p.photo_url, contentType: "contribution_photo", contentId: p.contribution_id })
                  }
                >
                  <img
                    src={p.photo_url}
                    alt={p.display_name ?? "contribution"}
                    className="w-full h-full object-cover"
                  />
                </div>
              ))}
            </div>
          </div>
        )}
        <p className="mt-3 text-[10px] text-zinc-700 font-mono break-all">{entry.h3_index}</p>
      </div>
    </div>
  );
}

// ─── Fit-to-extent control ────────────────────────────────────────────────────

// maplibre's GeolocateControl only drops its ACTIVE_LOCK camera-follow when a movestart
// arrives while !map.isZooming(), and programmatic fitBounds() zooms — so the zoom-to
// buttons below never broke the lock and every later watchPosition fix yanked the camera
// back to the user. Each button calls this before moving the camera.
const geolocateLockReleasers = new WeakMap<maplibregl.Map, () => void>();
const releaseGeolocateLock = (map: maplibregl.Map | null) => {
  if (map) geolocateLockReleasers.get(map)?.();
};

class FitExtentControl implements maplibregl.IControl {
  private _map: maplibregl.Map | null = null;
  private _container: HTMLDivElement | null = null;
  private readonly _getBounds: () => maplibregl.LngLatBoundsLike | null;

  constructor(getBounds: () => maplibregl.LngLatBoundsLike | null) {
    this._getBounds = getBounds;
  }

  onAdd(map: maplibregl.Map): HTMLElement {
    this._map = map;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.title = "Zoom to data extent";
    btn.style.cssText =
      "width:29px;height:29px;display:flex;align-items:center;justify-content:center;" +
      "background:none;border:none;cursor:pointer;padding:0;color:#333";
    btn.innerHTML =
      `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">` +
      `<path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/>` +
      `</svg>`;
    btn.onclick = () => {
      const bounds = this._getBounds();
      if (bounds && this._map) {
        releaseGeolocateLock(this._map);
        this._map.fitBounds(bounds as maplibregl.LngLatBoundsLike, {
          padding: 60,
          maxZoom: 12,
          duration: 800,
        });
      }
    };
    const container = document.createElement("div");
    container.className = "maplibregl-ctrl maplibregl-ctrl-group";
    container.appendChild(btn);
    this._container = container;
    return container;
  }

  onRemove(): void {
    this._container?.parentNode?.removeChild(this._container);
    this._map = null;
  }
}

// Simplified inline SVG flags (16x11) for the zoom-to-region buttons below.
// Flag *emoji* render as bare letters ("US"/"GB") or nothing on Windows —
// Segoe UI Emoji doesn't ship colored flag glyphs — so an emoji icon isn't
// reliable there. Drawing the flags as SVG sidesteps OS/browser font support
// entirely.
const US_FLAG_SVG =
  `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="11" viewBox="0 0 16 11">` +
  `<rect width="16" height="11" fill="#B22234"/>` +
  `<g fill="#fff"><rect y="0.85" width="16" height="0.85"/><rect y="2.55" width="16" height="0.85"/>` +
  `<rect y="4.25" width="16" height="0.85"/><rect y="5.95" width="16" height="0.85"/>` +
  `<rect y="7.65" width="16" height="0.85"/><rect y="9.35" width="16" height="0.85"/></g>` +
  `<rect width="6.4" height="5.95" fill="#3C3B6E"/>` +
  `</svg>`;
const UK_FLAG_SVG =
  `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="11" viewBox="0 0 16 11">` +
  `<rect width="16" height="11" fill="#00247D"/>` +
  `<path d="M0 0 16 11M16 0 0 11" stroke="#fff" stroke-width="2.2"/>` +
  `<path d="M0 0 16 11M16 0 0 11" stroke="#CF142B" stroke-width="0.9"/>` +
  `<path d="M8 0V11M0 5.5H16" stroke="#fff" stroke-width="3.6"/>` +
  `<path d="M8 0V11M0 5.5H16" stroke="#CF142B" stroke-width="1.6"/>` +
  `</svg>`;
// Cities offered by the "zoom to city" radial FAB below, in display order.
// Emoji icons (not SVG) are fine here since Segoe UI Emoji ships these glyphs on
// Windows — unlike the flag sequences above, which need hand-drawn SVGs instead.
const CITY_ZOOM_REGIONS: { bounds: maplibregl.LngLatBoundsLike; icon: string; label: string }[] = [
  { bounds: NYC_BOUNDS, icon: "🗽", label: "NYC" },
  { bounds: LA_BOUNDS, icon: "🌴", label: "LA" },
  { bounds: PHILLY_BOUNDS, icon: "🔔", label: "Philly" },
  { bounds: CHICAGO_BOUNDS, icon: "🌭", label: "Chicago" },
];

// Radial FAB (mirrors ContributionPanel's mobile Log Cleanup/Host Event arc pattern)
// offering a zoom-to shortcut per supported city, replacing what used to be a single
// "Zoom to NYC" ZoomToRegionControl. Implemented as a vanilla IControl (like the
// flag buttons above) rather than a React component since it lives in MapLibre's
// native top-right control stack, not the React overlay tree — CSS transitions
// stand in for framer-motion's spring animations.
class MultiCityZoomControl implements maplibregl.IControl {
  private _map: maplibregl.Map | null = null;
  private _container: HTMLDivElement | null = null;
  private _mainBtn: HTMLButtonElement | null = null;
  private _subButtons: HTMLButtonElement[] = [];
  private _expanded = false;
  private _onDocClick = (e: MouseEvent) => {
    if (this._expanded && this._container && !this._container.contains(e.target as Node)) {
      this._setExpanded(false);
    }
  };

  onAdd(map: maplibregl.Map): HTMLElement {
    this._map = map;
    const container = document.createElement("div");
    container.className = "maplibregl-ctrl maplibregl-ctrl-group";
    container.style.position = "relative";

    const menu = document.createElement("div");
    menu.style.cssText =
      "position:absolute;top:0;right:32px;display:flex;flex-direction:row-reverse;gap:4px;";

    this._subButtons = CITY_ZOOM_REGIONS.map((city, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.title = `Zoom to ${city.label}`;
      b.style.cssText =
        "width:38px;height:38px;display:flex;flex-direction:column;align-items:center;" +
        "justify-content:center;gap:1px;background:#fff;border:none;border-radius:6px;" +
        "cursor:pointer;padding:0;box-shadow:0 1px 4px rgba(0,0,0,0.35);opacity:0;" +
        "pointer-events:none;transform:translateX(10px) scale(0.6);" +
        `transition:opacity 160ms ease,transform 160ms ease;transition-delay:${i * 30}ms`;
      b.innerHTML =
        `<span style="font-size:15px;line-height:1">${city.icon}</span>` +
        `<span style="font-size:8px;line-height:1;color:#3f3f46">${city.label}</span>`;
      b.onclick = (e) => {
        e.stopPropagation();
        releaseGeolocateLock(this._map);
        this._map?.fitBounds(city.bounds, {
          padding: 60,
          duration: 800,
        });
        this._setExpanded(false);
      };
      menu.appendChild(b);
      return b;
    });

    const mainBtn = document.createElement("button");
    mainBtn.type = "button";
    mainBtn.title = "Zoom to city";
    mainBtn.style.cssText =
      "width:29px;height:29px;display:flex;align-items:center;justify-content:center;" +
      "background:none;border:none;cursor:pointer;padding:0;font-size:16px";
    mainBtn.textContent = "🏙️";
    mainBtn.onclick = () => this._setExpanded(!this._expanded);
    this._mainBtn = mainBtn;

    container.appendChild(menu);
    container.appendChild(mainBtn);
    this._container = container;
    document.addEventListener("click", this._onDocClick);
    return container;
  }

  private _setExpanded(expanded: boolean): void {
    this._expanded = expanded;
    if (this._mainBtn) this._mainBtn.textContent = expanded ? "✕" : "🏙️";
    for (const b of this._subButtons) {
      b.style.pointerEvents = expanded ? "auto" : "none";
      b.style.opacity = expanded ? "1" : "0";
      b.style.transform = expanded ? "translateX(0) scale(1)" : "translateX(10px) scale(0.6)";
    }
  }

  onRemove(): void {
    document.removeEventListener("click", this._onDocClick);
    this._container?.parentNode?.removeChild(this._container);
    this._map = null;
  }
}

// Zoom-to-region shortcut buttons (flag icon) — one control per region so
// they can each be conditionally added/omitted per campaign type.
class ZoomToRegionControl implements maplibregl.IControl {
  private _map: maplibregl.Map | null = null;
  private _container: HTMLDivElement | null = null;
  private readonly _bounds: maplibregl.LngLatBoundsLike;
  private readonly _flagSvg: string;
  private readonly _label: string;

  constructor(bounds: maplibregl.LngLatBoundsLike, flagSvg: string, label: string) {
    this._bounds = bounds;
    this._flagSvg = flagSvg;
    this._label = label;
  }

  onAdd(map: maplibregl.Map): HTMLElement {
    this._map = map;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.title = this._label;
    btn.style.cssText =
      "width:29px;height:29px;display:flex;align-items:center;justify-content:center;" +
      "background:none;border:none;cursor:pointer;padding:0";
    btn.innerHTML = this._flagSvg;
    btn.onclick = () => {
      releaseGeolocateLock(this._map);
      this._map?.fitBounds(this._bounds, { padding: 40, duration: 800 });
    };
    const container = document.createElement("div");
    container.className = "maplibregl-ctrl maplibregl-ctrl-group";
    container.appendChild(btn);
    this._container = container;
    return container;
  }

  onRemove(): void {
    this._container?.parentNode?.removeChild(this._container);
    this._map = null;
  }
}


// ─── Main map component ───────────────────────────────────────────────────────

export default function CampaignMap({
  campaign,
  claims,
  activeEvents,
  claimLabels,
  campaignType,
  pinPickerActive = false,
  pinPickerInitialCoords,
  pinPickerConstrained = true,
  pinPickerLabel,
  onPinPlaced,
  onPinCancelled,
  areaPickerActive = false,
  areaPickerUnitType = null,
  onAreaPickerChange,
  onAreaPickerConfirm,
  onAreaPickerCancel,
  routePickerActive = false,
  routePickerStartCoords = null,
  onRoutePickerChange,
  onRoutePickerFinish,
  onRoutePickerCancel,
  liveTrackingCoords,
  cleanupRoutes,
  userId,
  newContribution,
  removedContribution,
  newReport,
  removedReport,
  userLocation,
  focusCoords,
  focusEventId,
  activeStyle = "outdoor",
  onStyleChange,
  problemReports,
  onReportClick,
  eventCentroids,
  eventGeoUnitIds,
  partnerBusinesses,
  cleanupEvents,
  statsChip,
  eventsChip,
  onUserLocationChange,
  onUserLocationError,
  onGeolocateTrigger,
  forceShowReportsSignal = 0,
  focusActivity,
  forceZipStatsSignal = 0,
  nycNeighborhoodsVisible = false,
}: Props) {
  const isCollage = campaignType === "collage";
  const isChoropleth = campaignType === "choropleth";
  const isHeatmap = campaignType === "heatmap";
  const isHexBloom = campaignType === "hex_bloom";
  const pinPickerUnitLabel = campaign.geo_unit?.includes("uk_postcode_district") ? "Postcode" : "ZIP";

  const router = useRouter();
  // Popup content is raw HTML, so its internal links would do a full page load.
  // Route them through the client router instead (faster, shows progress).
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.(".maplibregl-popup a[href^=\"/\"]") as HTMLAnchorElement | null;
      if (!a || (a.target && a.target !== "_self")) return;
      e.preventDefault();
      router.push(a.getAttribute("href")!);
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, [router]);

  const mapContainer = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const [tilesLoading, setTilesLoading] = useState(true);
  const [selectedZip, setSelectedZip] = useState<SelectedZip | null>(null);
  const [geoSearch, setGeoSearch] = useState("");
  const [geoSearchError, setGeoSearchError] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<{ id: string; place_name: string; center: [number, number]; bbox?: number[] }[]>([]);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const geoSearchErrorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [selectedHex, setSelectedHex] = useState<HexBloomEntry | null>(null);
  const [hexPhotoVersion, setHexPhotoVersion] = useState(0);
  const [outOfZoneWarning, setOutOfZoneWarning] = useState(false);
  const [selectedPhoto, setSelectedPhoto] = useState<SelectablePhoto | null>(null);
  const [selectedBusiness, setSelectedBusiness] = useState<{ business: MapBusiness; location: MapBusinessLocation } | null>(null);
  const [selectedCleanupEvent, setSelectedCleanupEvent] = useState<MapCleanupEvent | null>(null);
  const [selectedEvent, setSelectedEvent] = useState<CampaignEvent | null>(null);
  const [liveReports, setLiveReports] = useState<ProblemReports | null>(problemReports ?? null);
  const [liveClaims, setLiveClaims] = useState<Record<string, TerritoryClaim>>({});
  const [eventsExpanded, setEventsExpanded] = useState(false);
  const [legendOpen, setLegendOpen] = useState(false);
  // Opening the Layers panel closes any open map popup, so a card never hides behind or competes with it.
  // Clicking each popup's own close button lets MapLibre and the owning layer clean up normally.
  useEffect(() => {
    if (!legendOpen) return;
    mapContainer.current
      ?.querySelectorAll<HTMLElement>(".maplibregl-popup-close-button")
      .forEach((b) => b.click());
  }, [legendOpen]);
  // Safety net alongside the per-handler setLegendOpen(false) calls below: guarantees the
  // Layers menu closes whenever a stats/territory panel opens no matter which code path
  // set selectedZip, instead of relying on every future click handler to remember to do it.
  useEffect(() => {
    if (selectedZip) setLegendOpen(false);
  }, [selectedZip]);
  const [showUnclaimedTerritory, setShowUnclaimedTerritoryRaw] = useState(() => storedToggle("showUnclaimedTerritory", false));
  const [showGroupTerritory, setShowGroupTerritoryRaw] = useState(() => storedToggle("showGroupTerritory", false));
  const [showIndividualTerritory, setShowIndividualTerritoryRaw] = useState(() => storedToggle("showIndividualTerritory", false));
  const [showCleanupDots, setShowCleanupDots] = useState(() => storedToggle("showCleanupDots"));
  const [showGroupEventDots, setShowGroupEventDots] = useState(() => storedToggle("showGroupEventDots"));
  const [showReports, setShowReports] = useState(() => storedToggle("showReports"));
  const checklistAvailable = useChecklistRailAvailable();
  const checklistHidden = useChecklistHidden();
  // Bumping the signal turns the reports layer on (onboarding checklist "claim a report").
  const [seenReportsSignal, setSeenReportsSignal] = useState(0);
  if (forceShowReportsSignal !== seenReportsSignal) {
    setSeenReportsSignal(forceShowReportsSignal);
    if (forceShowReportsSignal) setShowReports(true);
  }
  // Showing an activity item turns its layer on so there is a dot under the popup.
  const [seenActivityKey, setSeenActivityKey] = useState(0);
  if (focusActivity && focusActivity.key !== seenActivityKey) {
    setSeenActivityKey(focusActivity.key);
    if (focusActivity.kind === "report") setShowReports(true);
    else setShowCleanupDots(true);
  }
  const chipRowRef = useFitChips();
  const [showHotspots, setShowHotspots] = useState(() => storedToggle("showHotspots"));
  const [showEventRadius, setShowEventRadius] = useState(() => storedToggle("showEventRadius"));
  const [showGroupRoutes, setShowGroupRoutes] = useState(() => storedToggle("showGroupRoutes"));
  const [showAdhocRoutes, setShowAdhocRoutes] = useState(() => storedToggle("showAdhocRoutes"));
  const [showGroupEvents, setShowGroupEvents] = useState(() => storedToggle("showGroupEvents"));
  const [showMapEvents, setShowMapEvents] = useState(() => storedToggle("showMapEvents"));
  const [showPartners, setShowPartners] = useState(() => storedToggle("showPartners"));
  const [showBonusSpots, setShowBonusSpots] = useState(() => storedToggle("showBonusSpots"));
  // Payments v2 sponsored areas: on by default, only offered when the viewer can see payments.
  const [showSponsored, setShowSponsored] = useState(true);
  const sponsoredLayer = useSponsoredMapLayer(map, showSponsored);
  const [showJobs, setShowJobs] = useState(true);
  const jobsLayer = useJobPinsLayer(map, showJobs);
  // Drives the "Zip"/"Postcode" segmented-control label — reflects whichever region
  // (US vs UK) the map is currently centered over, not the campaign's static geo_unit
  // config, so a campaign spanning both regions relabels as the user pans around.
  const [isUkViewport, setIsUkViewport] = useState(false);
  const [showZipStats, setShowZipStatsRaw] = useState(() => storedToggle("showZipStats", false));
  const [showNeighborhoodStats, setShowNeighborhoodStatsRaw] = useState(() => storedToggle("showNeighborhoodStats", false));
  const [showBoroughStats, setShowBoroughStatsRaw] = useState(() => storedToggle("showBoroughStats", false));
  const [showCityStats, setShowCityStatsRaw] = useState(() => storedToggle("showCityStats", false));
  const [showPhiladelphiaNeighborhoodStats, setShowPhiladelphiaNeighborhoodStatsRaw] = useState(() => storedToggle("showPhiladelphiaNeighborhoodStats", false));
  const [showChicagoNeighborhoodStats, setShowChicagoNeighborhoodStatsRaw] = useState(() => storedToggle("showChicagoNeighborhoodStats", false));
  const [showLaNeighborhoodStats, setShowLaNeighborhoodStatsRaw] = useState(() => storedToggle("showLaNeighborhoodStats", false));
  // The territory layer (claim/contested/unclaimed) and the geographic-stats layers
  // (zip/neighborhood/borough/city/philadelphia/chicago/la) are visually incompatible
  // outlines/fills over the same geo units, so at most one of these can be on at
  // once — turning any one on clears the others, even though they live in separate
  // UI controls (segmented control vs. Legend) by design.
  const clearTerritoryToggles = () => {
    setShowUnclaimedTerritoryRaw(false);
    setShowGroupTerritoryRaw(false);
    setShowIndividualTerritoryRaw(false);
  };
  const clearStatsToggles = () => {
    setShowZipStatsRaw(false);
    setShowNeighborhoodStatsRaw(false);
    setShowBoroughStatsRaw(false);
    setShowCityStatsRaw(false);
    setShowPhiladelphiaNeighborhoodStatsRaw(false);
    setShowChicagoNeighborhoodStatsRaw(false);
    setShowLaNeighborhoodStatsRaw(false);
  };
  const setShowUnclaimedTerritory = (show: boolean) => {
    setShowUnclaimedTerritoryRaw(show);
    if (show) clearStatsToggles();
  };
  const setShowGroupTerritory = (show: boolean) => {
    setShowGroupTerritoryRaw(show);
    if (show) clearStatsToggles();
  };
  const setShowIndividualTerritory = (show: boolean) => {
    setShowIndividualTerritoryRaw(show);
    if (show) clearStatsToggles();
  };
  const setShowZipStats = (show: boolean) => {
    setShowZipStatsRaw(show);
    if (show) { clearStatsToggles(); setShowZipStatsRaw(true); clearTerritoryToggles(); }
  };
  // Bumping the signal opens Layers and points at the zip stats button (onboarding checklist "clean in
  // 3 zips"). The user taps it themselves, so they learn where the geographic layers live.
  const [seenZipStatsSignal, setSeenZipStatsSignal] = useState(0);
  const [zipStatsHint, setZipStatsHint] = useState(false);
  if (forceZipStatsSignal !== seenZipStatsSignal) {
    setSeenZipStatsSignal(forceZipStatsSignal);
    if (forceZipStatsSignal) {
      setZipStatsHint(true);
      setLegendOpen(true);
    }
  } else if (zipStatsHint && !legendOpen) {
    setZipStatsHint(false);
  }
  const setShowNeighborhoodStats = (show: boolean) => {
    setShowNeighborhoodStatsRaw(show);
    if (show) { clearStatsToggles(); setShowNeighborhoodStatsRaw(true); clearTerritoryToggles(); }
  };
  const setShowBoroughStats = (show: boolean) => {
    setShowBoroughStatsRaw(show);
    if (show) { clearStatsToggles(); setShowBoroughStatsRaw(true); clearTerritoryToggles(); }
  };
  const setShowCityStats = (show: boolean) => {
    setShowCityStatsRaw(show);
    if (show) { clearStatsToggles(); setShowCityStatsRaw(true); clearTerritoryToggles(); }
  };
  const setShowPhiladelphiaNeighborhoodStats = (show: boolean) => {
    setShowPhiladelphiaNeighborhoodStatsRaw(show);
    if (show) { clearStatsToggles(); setShowPhiladelphiaNeighborhoodStatsRaw(true); clearTerritoryToggles(); }
  };
  const setShowChicagoNeighborhoodStats = (show: boolean) => {
    setShowChicagoNeighborhoodStatsRaw(show);
    if (show) { clearStatsToggles(); setShowChicagoNeighborhoodStatsRaw(true); clearTerritoryToggles(); }
  };
  const setShowLaNeighborhoodStats = (show: boolean) => {
    setShowLaNeighborhoodStatsRaw(show);
    if (show) { clearStatsToggles(); setShowLaNeighborhoodStatsRaw(true); clearTerritoryToggles(); }
  };
  // Single "Neighborhood" toggle in the panel controls all four city-specific
  // neighborhood layers (NYC/PHL/CHI/LA) together — they're kept as separate booleans
  // above because each drives its own MapLibre layers/adjacency coloring, but the
  // UI presents them as one entry with NYC/PHL/CHI/LA badges rather than 4 rows.
  const showAnyNeighborhoodStats = showNeighborhoodStats || showPhiladelphiaNeighborhoodStats || showChicagoNeighborhoodStats || showLaNeighborhoodStats;
  const setShowAnyNeighborhoodStats = (show: boolean) => {
    setShowNeighborhoodStatsRaw(show);
    setShowPhiladelphiaNeighborhoodStatsRaw(show);
    setShowChicagoNeighborhoodStatsRaw(show);
    setShowLaNeighborhoodStatsRaw(show);
    if (show) {
      clearStatsToggles();
      setShowNeighborhoodStatsRaw(true);
      setShowPhiladelphiaNeighborhoodStatsRaw(true);
      setShowChicagoNeighborhoodStatsRaw(true);
      setShowLaNeighborhoodStatsRaw(true);
      clearTerritoryToggles();
    }
  };
  const layerToggleRef = useRef<LayerToggleState>({
    showUnclaimedTerritory,
    showGroupTerritory,
    showIndividualTerritory,
    showCleanupDots,
    showGroupEventDots,
    showReports,
    showHotspots,
    showEventRadius,
    showGroupRoutes,
    showAdhocRoutes,
    showGroupEvents,
    showMapEvents,
    showPartners,
    showBonusSpots,
    showZipStats,
    showNeighborhoodStats,
    showBoroughStats,
    showCityStats,
    showPhiladelphiaNeighborhoodStats,
    showChicagoNeighborhoodStats,
    showLaNeighborhoodStats,
  });
  const eventMarkerIsHotspotRef = useRef<boolean[]>([]);
  const photoMarkersRef = useRef<maplibregl.Marker[]>([]);

  const { values: mapGameSettings } = useGameSettings([
    "claim_proximity_meters_uk",
    "claim_proximity_meters_us",
    "cleanup_event_proximity_meters",
    "flag_auto_hide_threshold",
  ] as const);
  const mapGameSettingsRef = useRef(mapGameSettings);
  mapGameSettingsRef.current = mapGameSettings;

  const claimsRef = useRef(claims);
  const activeEventsRef = useRef(activeEvents);
  const claimLabelsRef = useRef(claimLabels);
  const problemReportsRef = useRef(problemReports);
  const onReportClickRef = useRef(onReportClick);
  const eventCentroidsRef = useRef(eventCentroids ?? {});
  const eventGeoUnitIdsRef = useRef(eventGeoUnitIds ?? {});
  const contributionFeaturesRef = useRef<Feature<Point>[]>([]);
  const eventMarkersRef = useRef<maplibregl.Marker[]>([]);
  const eventTweensRef = useRef<gsap.core.Tween[]>([]);
  const eventMarkerScaleElsRef = useRef<HTMLDivElement[]>([]);
  const eventMarkerZoomListenerRef = useRef(false);
  const partnerBusinessesRef = useRef(partnerBusinesses ?? []);
  const businessMarkersRef = useRef<maplibregl.Marker[]>([]);
  const businessTweensRef = useRef<gsap.core.Tween[]>([]);
  const businessMarkerScaleElsRef = useRef<HTMLDivElement[]>([]);
  const businessMarkerZoomListenerRef = useRef(false);
  const bonusSpotsRef = useRef<BonusSpotMapData[]>([]);
  const bonusSpotMarkersRef = useRef<maplibregl.Marker[]>([]);
  const bonusSpotTweensRef = useRef<gsap.core.Tween[]>([]);
  const bonusSpotCountdownRef = useRef<{ el: HTMLDivElement; endsAt: string | null }[]>([]);
  const bonusSpotCountdownIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const bonusSpotPulseFrameRef = useRef<number | null>(null);
  const cleanupEventsRef = useRef(cleanupEvents ?? []);
  const cleanupEventMarkersRef = useRef<maplibregl.Marker[]>([]);
  const cleanupEventDateLabelsRef = useRef<maplibregl.Marker[]>([]);
  const cleanupRouteMarkersRef = useRef<maplibregl.Marker[]>([]);
  const cleanupRouteMarkerIsEventRef = useRef<boolean[]>([]);
  const cleanupRouteDateLabelsRef = useRef<maplibregl.Marker[]>([]);
  const routePhotoMarkersRef = useRef<maplibregl.Marker[]>([]);
  const routePhotoMarkerIsEventRef = useRef<boolean[]>([]);
  const routePhotoMarkerScaleElsRef = useRef<HTMLDivElement[]>([]);
  const routePhotoMarkerZoomListenerRef = useRef(false);
  const routePopupRef = useRef<maplibregl.Popup | null>(null);
  const bonusSpotPopupRef = useRef<maplibregl.Popup | null>(null);
  const contributionPopupRef = useRef<maplibregl.Popup | null>(null);
  const setSelectedZipRef = useRef(setSelectedZip);
  const hoverDivRef = useRef<HTMLDivElement | null>(null);
  const pinPickerMarkerRef = useRef<maplibregl.Marker | null>(null);
  const userLocationMarkerRef = useRef<maplibregl.Marker | null>(null);
  const userLocationRef = useRef<{ latitude: number; longitude: number } | null>(null);
  const geolocateControlRef = useRef<maplibregl.GeolocateControl | null>(null);
  const onUserLocationChangeRef = useRef(onUserLocationChange);
  const onUserLocationErrorRef = useRef(onUserLocationError);
  const pinPickerActiveRef = useRef(pinPickerActive);
  const pinPickerConstrainedRef = useRef(pinPickerConstrained);
  const areaPickerActiveRef = useRef(areaPickerActive);
  const areaPickerUnitTypeRef = useRef(areaPickerUnitType);
  const onAreaPickerChangeRef = useRef(onAreaPickerChange);
  const pickedAreasRef = useRef<Map<string, SelectedArea>>(new Map());
  const [areaPickerCount, setAreaPickerCount] = useState(0);
  const routePickerActiveRef = useRef(routePickerActive);
  const onRoutePickerChangeRef = useRef(onRoutePickerChange);
  const routeVerticesRef = useRef<[number, number][]>([]);
  const [routePickerVertexCount, setRoutePickerVertexCount] = useState(0);
  const [routePickerJustClosedLoop, setRoutePickerJustClosedLoop] = useState(false);
  const cleanupRoutesRef = useRef(cleanupRoutes ?? []);
  const outOfZoneTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mapReadyRef = useRef(false);
  const choroplethListenerRef = useRef(false);
  const eventHighlightListenerRef = useRef(false);
  const dataBoundsRef = useRef<maplibregl.LngLatBoundsLike | null>(null);
  // Per-category data extent (choropleth/territory campaigns only) so the fit-to-extent button
  // can zoom to only the categories whose layers are currently toggled on in the legend, rather
  // than always fitting to every category regardless of what's actually visible on screen.
  const dataBoundsByCategoryRef = useRef<Record<string, [number, number, number, number] | null> | null>(null);
  const hexDataRef = useRef<HexBloomEntry[]>([]);
  const nycNeighborhoodsVisibleRef = useRef(false);
  const nycAdjacencyRef = useRef<Record<string, string[]> | null>(null);
  const nycColorAssignmentRef = useRef<Record<string, number> | null>(null);
  const philadelphiaAdjacencyRef = useRef<Record<string, string[]> | null>(null);
  const philadelphiaColorAssignmentRef = useRef<Record<string, number> | null>(null);
  const chicagoAdjacencyRef = useRef<Record<string, string[]> | null>(null);
  const chicagoColorAssignmentRef = useRef<Record<string, number> | null>(null);
  const laAdjacencyRef = useRef<Record<string, string[]> | null>(null);
  const laColorAssignmentRef = useRef<Record<string, number> | null>(null);

  useEffect(() => { claimsRef.current = claims; }, [claims]);
  useEffect(() => { activeEventsRef.current = activeEvents; }, [activeEvents]);
  useEffect(() => { claimLabelsRef.current = claimLabels; }, [claimLabels]);
  useEffect(() => { eventCentroidsRef.current = eventCentroids ?? {}; }, [eventCentroids]);
  useEffect(() => { eventGeoUnitIdsRef.current = eventGeoUnitIds ?? {}; }, [eventGeoUnitIds]);
  useEffect(() => { partnerBusinessesRef.current = partnerBusinesses ?? []; }, [partnerBusinesses]);
  useEffect(() => { cleanupEventsRef.current = cleanupEvents ?? []; }, [cleanupEvents]);
  useEffect(() => { setSelectedZipRef.current = setSelectedZip; }, [setSelectedZip]);
  useEffect(() => { nycNeighborhoodsVisibleRef.current = nycNeighborhoodsVisible; }, [nycNeighborhoodsVisible]);
  useEffect(() => { pinPickerActiveRef.current = pinPickerActive; }, [pinPickerActive]);
  useEffect(() => {
    routePickerActiveRef.current = routePickerActive;
    if (!routePickerActive) {
      routeVerticesRef.current = [];
      setRoutePickerVertexCount(0);
      setRoutePickerJustClosedLoop(false);
      const src = map.current?.getSource("route-picker") as maplibregl.GeoJSONSource | undefined;
      src?.setData({ type: "FeatureCollection", features: [] });
    }
  }, [routePickerActive]);
  // Entering the route picker from a host-event form with an address already set: start
  // the camera there rather than wherever the map happened to be (often the user's GPS fix).
  useEffect(() => {
    if (!routePickerActive || !routePickerStartCoords || !map.current) return;
    map.current.flyTo({
      center: [routePickerStartCoords.longitude, routePickerStartCoords.latitude],
      zoom: 16,
      duration: 700,
    });
  }, [routePickerActive, routePickerStartCoords]);
  useEffect(() => { pinPickerConstrainedRef.current = pinPickerConstrained; }, [pinPickerConstrained]);
  useEffect(() => { areaPickerActiveRef.current = areaPickerActive; }, [areaPickerActive]);
  useEffect(() => { areaPickerUnitTypeRef.current = areaPickerUnitType; }, [areaPickerUnitType]);
  useEffect(() => { onAreaPickerChangeRef.current = onAreaPickerChange; }, [onAreaPickerChange]);
  useEffect(() => { onRoutePickerChangeRef.current = onRoutePickerChange; }, [onRoutePickerChange]);
  useEffect(() => { onReportClickRef.current = onReportClick; }, [onReportClick]);

  const redrawRoutePicker = () => {
    const src = map.current?.getSource("route-picker") as maplibregl.GeoJSONSource | undefined;
    if (!src) return;
    const vertices = routeVerticesRef.current;
    // The first vertex is the meetup point for events (pin, directions, check-in), so it
    // is drawn larger and green to stand apart from the amber route nodes.
    const features: GeoJSON.Feature[] = vertices.map((coord, i) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: coord },
      properties: { start: i === 0 },
    }));
    if (vertices.length >= 2) {
      features.push({
        type: "Feature",
        geometry: { type: "LineString", coordinates: vertices },
        properties: {},
      });
    }
    src.setData({ type: "FeatureCollection", features });
  };

  const handleUndoRouteVertex = () => {
    routeVerticesRef.current = routeVerticesRef.current.slice(0, -1);
    setRoutePickerVertexCount(routeVerticesRef.current.length);
    setRoutePickerJustClosedLoop(false);
    onRoutePickerChangeRef.current?.(routeVerticesRef.current);
    redrawRoutePicker();
  };

  const handleClearRouteVertices = () => {
    routeVerticesRef.current = [];
    setRoutePickerVertexCount(0);
    setRoutePickerJustClosedLoop(false);
    onRoutePickerChangeRef.current?.(routeVerticesRef.current);
    redrawRoutePicker();
  };
  useEffect(() => { onUserLocationChangeRef.current = onUserLocationChange; }, [onUserLocationChange]);
  useEffect(() => { onUserLocationErrorRef.current = onUserLocationError; }, [onUserLocationError]);

  const updateEventMarkers = useCallback((events: CampaignEvent[]) => {
    if (!map.current) return;

    eventTweensRef.current.forEach((t) => t.kill());
    eventTweensRef.current = [];
    eventMarkersRef.current.forEach((m) => m.remove());
    eventMarkersRef.current = [];
    eventMarkerScaleElsRef.current = [];
    eventMarkerIsHotspotRef.current = [];

    for (const event of events) {
      const areaIds = eventGeoUnitIdsRef.current[event.id] ?? (event.geo_unit_id ? [event.geo_unit_id] : []);
      if (areaIds.length === 0) continue;
      const primaryId = areaIds[0];

      // Prefer averaging server-supplied centroids across all selected areas; fall back to
      // computing from viewport features for the primary area if none have a centroid yet.
      let lat: number;
      let lng: number;
      const centroids = areaIds
        .map((id) => eventCentroidsRef.current[id])
        .filter((c): c is { lat: number; lng: number } => !!c);
      if (centroids.length > 0) {
        lat = centroids.reduce((s, c) => s + c.lat, 0) / centroids.length;
        lng = centroids.reduce((s, c) => s + c.lng, 0) / centroids.length;
      } else {
        const features = map.current.querySourceFeatures("territory", {
          sourceLayer: "territories",
          filter: ["==", ["id"], primaryId],
        });
        if (!features.length) continue;
        const geom = features[0].geometry;
        if (geom.type !== "Polygon" && geom.type !== "MultiPolygon") continue;
        const ring = geom.type === "Polygon" ? geom.coordinates[0] : geom.coordinates[0][0];
        lng = ring.reduce((s, c) => s + c[0], 0) / ring.length;
        lat = ring.reduce((s, c) => s + c[1], 0) / ring.length;
      }

      const isHotspot = event.event_type === "boss_spawn";
      const isTimedEvent = event.event_type === "timed_event";
      const badgeEmoji = isTimedEvent ? "✨" : (isHotspot ? "🔥" : "⚡");
      const imageUrl = event.image_url;

      // MapLibre sets `transform` on the provided element for geo-positioning, and GSAP
      // animates `innerEl`'s transform directly. Zoom-based visual scaling is a third,
      // independent transform concern, so it gets its own wrapper (`scaleWrapper`) to
      // avoid clobbering either of the other two.
      const el = document.createElement("div");
      const size = imageUrl ? 40 : (isHotspot || isTimedEvent ? 32 : 24);
      el.style.cssText = `width:${size}px;height:${size}px;display:flex;align-items:center;justify-content:center;cursor:pointer;z-index:10`;

      const scaleWrapper = document.createElement("div");
      scaleWrapper.style.cssText =
        `width:${size}px;height:${size}px;position:relative;transform-origin:center;` +
        `transform:scale(${getEventMarkerScale(map.current.getZoom())});transition:transform 0.15s ease-out`;
      el.appendChild(scaleWrapper);

      const innerEl = document.createElement("div");
      if (imageUrl) {
        innerEl.style.cssText =
          `width:${size}px;height:${size}px;border-radius:50%;overflow:hidden;border:2px solid ${isTimedEvent ? "#f59e0b" : "#ef4444"};` +
          `box-shadow:0 0 8px rgba(${isTimedEvent ? "245,158,11" : "239,68,68"},0.35),0 2px 6px rgba(0,0,0,0.6);transform-origin:center`;
        const img = document.createElement("img");
        img.src = imageUrl;
        img.style.cssText = "width:100%;height:100%;object-fit:cover";
        innerEl.appendChild(img);

        const badge = document.createElement("div");
        badge.style.cssText =
          `position:absolute;bottom:-2px;right:-2px;width:18px;height:18px;border-radius:50%;` +
          `background:${isTimedEvent ? "rgba(120,53,15,0.95)" : "rgba(127,29,29,0.95)"};border:1px solid ${isTimedEvent ? "#f59e0b" : "#ef4444"};display:flex;align-items:center;` +
          "justify-content:center;font-size:11px;pointer-events:none";
        badge.textContent = badgeEmoji;
        scaleWrapper.appendChild(innerEl);
        scaleWrapper.appendChild(badge);
      } else if (isTimedEvent) {
        innerEl.style.cssText =
          "display:flex;align-items:center;justify-content:center;width:32px;height:32px;border-radius:50%;background:rgba(120,53,15,0.92);border:1.5px solid #f59e0b;font-size:17px;box-shadow:0 0 8px rgba(245,158,11,0.35),0 2px 6px rgba(0,0,0,0.6);transform-origin:center";
        innerEl.textContent = badgeEmoji;
      } else {
        innerEl.style.cssText = isHotspot
          ? "display:flex;align-items:center;justify-content:center;width:32px;height:32px;border-radius:50%;background:rgba(127,29,29,0.92);border:1.5px solid #ef4444;font-size:17px;box-shadow:0 0 8px rgba(239,68,68,0.3),0 2px 6px rgba(0,0,0,0.6);transform-origin:center"
          : "display:flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:50%;background:rgba(120,27,27,0.88);border:1px solid #f87171;font-size:12px;box-shadow:0 0 5px rgba(239,68,68,0.2),0 2px 4px rgba(0,0,0,0.5);transform-origin:center";
        innerEl.textContent = badgeEmoji;
      }
      innerEl.title = event.title;
      if (!imageUrl) scaleWrapper.appendChild(innerEl);
      eventMarkerScaleElsRef.current.push(scaleWrapper);

      if (isHotspot ? !layerToggleRef.current.showHotspots : !layerToggleRef.current.showMapEvents) {
        el.style.display = "none";
      }

      const marker = new maplibregl.Marker({ element: el })
        .setLngLat([lng, lat])
        .addTo(map.current!);

      el.onclick = () => {
        setSelectedEvent(event);
        if (!map.current) return;
        if (areaIds.length <= 1) {
          map.current.flyTo({ center: [lng, lat], zoom: 13, duration: 800 });
          return;
        }
        const bounds = new maplibregl.LngLatBounds();
        let found = false;
        for (const id of areaIds) {
          const features = map.current.querySourceFeatures("territory", {
            sourceLayer: "territories",
            filter: ["==", ["id"], id],
          });
          for (const f of features) {
            const geom = f.geometry;
            if (geom.type === "Polygon") {
              for (const c of geom.coordinates[0]) { bounds.extend(c as [number, number]); found = true; }
            } else if (geom.type === "MultiPolygon") {
              for (const poly of geom.coordinates) for (const c of poly[0]) { bounds.extend(c as [number, number]); found = true; }
            }
          }
        }
        if (found) {
          map.current.fitBounds(bounds, { padding: 60, duration: 800, maxZoom: 14 });
        } else {
          map.current.flyTo({ center: [lng, lat], zoom: 13, duration: 800 });
        }
      };

      eventMarkersRef.current.push(marker);
      eventMarkerIsHotspotRef.current.push(isHotspot);

      const entranceTween = gsap.from(innerEl, { scale: 0, duration: 0.4, ease: "back.out(1.4)" });
      const pulseTween = gsap.to(innerEl, { scale: 1.08, duration: 1.6, repeat: -1, yoyo: true, ease: "sine.inOut", delay: 0.4 });
      eventTweensRef.current.push(entranceTween, pulseTween);
    }
  }, []);

  const updateBusinessMarkers = useCallback((businesses: MapBusiness[]) => {
    if (!map.current) return;

    businessMarkersRef.current.forEach((m) => m.remove());
    businessMarkersRef.current = [];
    businessTweensRef.current.forEach((t) => t.kill());
    businessTweensRef.current = [];
    businessMarkerScaleElsRef.current = [];

    for (const business of businesses) {
      for (const location of business.locations) {
        const hasOffer = !!location.activeOfferTitle;
        const affordable = !!location.affordableOfferTitle;

        // MapLibre sets `transform` on `el` for geo-positioning, so GSAP must never touch
        // `el` directly (see the same isolation pattern on event markers above) — the pulse
        // tween below targets `innerEl`, a separate nested element, instead.
        const el = document.createElement("div");
        const size = hasOffer ? 30 : 26;
        el.style.cssText = `width:${size}px;height:${size}px;cursor:pointer;z-index:${hasOffer ? 6 : 5}`;

        const scaleWrapper = document.createElement("div");
        scaleWrapper.style.cssText =
          `width:100%;height:100%;position:relative;transform-origin:center;` +
          `transform:scale(${map.current ? getBusinessMarkerScale(map.current.getZoom()) : 1});transition:transform 0.15s ease-out`;
        el.appendChild(scaleWrapper);
        businessMarkerScaleElsRef.current.push(scaleWrapper);

        const innerEl = document.createElement("div");
        const adultsRing = business.adults_only ? ",0 0 0 2px #ef4444" : "";
        innerEl.style.cssText = hasOffer
          ? `width:100%;height:100%;border-radius:50%;overflow:hidden;` +
          `border:2px solid #fbbf24;box-shadow:0 0 ${affordable ? "12px rgba(251,191,36,0.9)" : "8px rgba(251,191,36,0.7)"},0 1px 4px rgba(0,0,0,0.6)${adultsRing};` +
          "display:flex;align-items:center;justify-content:center;background:rgba(120,53,15,0.9);transform-origin:center"
          : `width:100%;height:100%;border-radius:50%;overflow:hidden;` +
          `border:1.5px solid #22c55e;box-shadow:0 0 4px rgba(34,197,94,0.35),0 1px 4px rgba(0,0,0,0.6)${adultsRing};` +
          "display:flex;align-items:center;justify-content:center;background:rgba(20,83,45,0.9)";
        scaleWrapper.appendChild(innerEl);
        if (affordable) {
          const pulseTween = gsap.to(innerEl, { scale: 1.08, duration: 1.6, repeat: -1, yoyo: true, ease: "sine.inOut", delay: 0.4 });
          businessTweensRef.current.push(pulseTween);
        }

        if (business.logo_url) {
          const img = document.createElement("img");
          img.src = business.logo_url;
          img.style.cssText = "width:100%;height:100%;object-fit:cover";
          innerEl.appendChild(img);
        } else {
          innerEl.textContent = hasOffer ? "🎁" : "🏪";
          innerEl.style.fontSize = hasOffer ? "15px" : "13px";
        }
        const locationSuffix = location.label ? ` (${location.label})` : "";
        const adultsSuffix = business.adults_only ? " (21+ only)" : "";
        el.title = affordable
          ? `${business.name}${locationSuffix}: you have enough points for ${location.affordableOfferTitle}!${adultsSuffix}`
          : hasOffer
            ? `${business.name}${locationSuffix}: ${location.activeOfferTitle}${adultsSuffix}`
            : `${business.name}${locationSuffix}${adultsSuffix}`;

        if (!layerToggleRef.current.showPartners) {
          el.style.display = "none";
        }

        const marker = new maplibregl.Marker({ element: el })
          .setLngLat([location.lng, location.lat])
          .addTo(map.current!);

        el.onclick = () => setSelectedBusiness({ business, location });

        businessMarkersRef.current.push(marker);
      }
    }
  }, []);

  const updateCleanupEventMarkers = useCallback((events: MapCleanupEvent[], routes: CampaignCleanupRoute[]) => {
    if (!map.current) return;

    cleanupEventMarkersRef.current.forEach((m) => m.remove());
    cleanupEventMarkersRef.current = [];
    cleanupEventDateLabelsRef.current.forEach((m) => m.remove());
    cleanupEventDateLabelsRef.current = [];

    // Events with a route are already rendered by updateCleanupRouteMarkers (at the
    // route's midpoint) — drawing a second point marker here at the event's own lat/lng
    // produced two markers (and two radius circles) for what is really one event.
    // Split events (planned routes) are the exception: their one marker is the meetup pin.
    const routeEventIds = new Set(routes.filter((r) => !r.planned).map((r) => r.id));
    const pointOnlyEvents = events.filter((event) => !routeEventIds.has(event.id));

    for (const event of pointOnlyEvents) {
      const size = 24;
      const cohostGroups = event.cohost_groups ?? [];
      const hosts = [{ logo_url: event.group_logo_url }, ...cohostGroups.map((g) => ({ logo_url: g.group_logo_url }))];
      const wrapper = createHostLogoStack(hosts, size, !!event.is_past);

      const cohostNames = cohostGroups.map((g) => g.group_name).join(", ");
      const hostLabel = cohostNames ? `${event.group_name} + ${cohostNames}` : event.group_name;
      wrapper.title = event.is_past ? `${event.title}: ${hostLabel} (ended)` : `${event.title}: ${hostLabel}`;

      if (!layerToggleRef.current.showGroupEvents) {
        wrapper.style.display = "none";
      }

      const marker = new maplibregl.Marker({ element: wrapper })
        .setLngLat([event.lng, event.lat])
        .addTo(map.current!);

      wrapper.onclick = () => setSelectedCleanupEvent(event);

      cleanupEventMarkersRef.current.push(marker);

      if (!event.is_past) {
        const dateText = formatEventDateTime(event.scheduled_start);
        if (dateText) {
          const dateLabel = createDateTimeLabelMarker(map.current!, [event.lng, event.lat], dateText, size / 2 + 4);
          if (!layerToggleRef.current.showGroupEvents) {
            dateLabel.getElement().style.display = "none";
          }
          cleanupEventDateLabelsRef.current.push(dateLabel);
        }
      }
    }

    const radiusSource = map.current.getSource("cleanup-event-radius") as maplibregl.GeoJSONSource | undefined;
    if (radiusSource) {
      radiusSource.setData({
        type: "FeatureCollection",
        features: pointOnlyEvents.map((event) => ({
          type: "Feature",
          geometry: {
            type: "Polygon",
            coordinates: [
              circlePolygon(
                event.lat,
                event.lng,
                mapGameSettingsRef.current.cleanup_event_proximity_meters ?? CLEANUP_EVENT_RADIUS_METERS_FALLBACK,
              ),
            ],
          },
          properties: {},
        })),
      });
    }
  }, []);

  // Re-render cleanup event markers whenever the parent's cleanupEvents prop changes
  // (e.g. router.refresh() after hosting a new event) — the initial draw only happens
  // once on map/style load, so without this a newly created event never appears until
  // a full page reload.
  useEffect(() => {
    updateCleanupEventMarkers(cleanupEvents ?? [], cleanupRoutes ?? []);
  }, [cleanupEvents, cleanupRoutes, updateCleanupEventMarkers]);

  const updateReportMarkers = useCallback((reports: ProblemReportMapData[]) => {
    if (!map.current) return;

    const pointsSource = map.current.getSource("report-points") as maplibregl.GeoJSONSource | undefined;
    if (pointsSource) {
      pointsSource.setData({
        type: "FeatureCollection",
        features: reports.map((report) => ({
          type: "Feature",
          geometry: { type: "Point", coordinates: [report.longitude, report.latitude] },
          properties: {
            id: report.id,
            severity: report.severity,
            reported_at: report.reported_at,
            photo_url: report.photo_url,
            status: report.status,
            claimed_by_user_id: report.claimed_by_user_id,
            claim_before_deadline_at: report.claim_before_deadline_at,
            claim_after_deadline_at: report.claim_after_deadline_at,
            flag_count: report.flag_count,
            unit_type: report.unit_type,
            reported_by_name: report.reported_by_name,
          },
        })),
      });
    }

    const radiusSource = map.current.getSource("report-radius") as maplibregl.GeoJSONSource | undefined;
    if (radiusSource) {
      radiusSource.setData({
        type: "FeatureCollection",
        features: reports.map((report) => ({
          type: "Feature",
          geometry: {
            type: "Polygon",
            coordinates: [
              circlePolygon(
                report.latitude,
                report.longitude,
                report.unit_type === "uk_postcode_district"
                  ? mapGameSettingsRef.current.claim_proximity_meters_uk ?? REPORT_CLAIM_RADIUS_METERS_UK_FALLBACK
                  : mapGameSettingsRef.current.claim_proximity_meters_us ?? REPORT_CLAIM_RADIUS_METERS_US_FALLBACK,
              ),
            ],
          },
          properties: { severity: report.severity, status: report.status },
        })),
      });
    }
  }, []);

  // Re-render report markers whenever the parent's problemReports prop changes (e.g. a
  // hotspot resolved via cleanup submission) — the Supabase Realtime subscription below
  // only fires on INSERT, so UPDATEs (resolutions) need this to repaint without a reload.
  useEffect(() => {
    problemReportsRef.current = problemReports;
    updateReportMarkers(problemReports?.reports ?? []);
  }, [problemReports, updateReportMarkers]);

  const updateBonusSpotMarkers = useCallback((spots: BonusSpotMapData[]) => {
    if (!map.current) return;

    bonusSpotTweensRef.current.forEach((t) => t.kill());
    bonusSpotTweensRef.current = [];
    bonusSpotMarkersRef.current.forEach((m) => m.remove());
    bonusSpotMarkersRef.current = [];
    bonusSpotCountdownRef.current = [];

    for (const spot of spots) {
      // Deliberately not the emoji-badge style used by boss_spawn/timed_event markers.
      // Bonus spots are short-lived "jackpot" spawns and need to read as unmissable at a
      // glance, so they get their own gold/glow treatment plus a live countdown.
      const el = document.createElement("div");
      el.style.cssText = "width:44px;height:52px;display:flex;flex-direction:column;align-items:center;cursor:pointer;z-index:11";

      // Radar-ping ripple behind the glow -- expands and fades on a loop so the spot
      // reads as "live"/urgent at a glance, distinct from the static emoji-badge markers.
      const rippleEl = document.createElement("div");
      rippleEl.style.cssText =
        "position:absolute;z-index:0;top:0;left:3px;width:38px;height:38px;border-radius:50%;" +
        "background:rgba(251,191,36,0.55);pointer-events:none;transform-origin:center";
      el.style.position = "relative";
      el.appendChild(rippleEl);

      const glowEl = document.createElement("div");
      glowEl.style.cssText =
        "width:38px;height:38px;min-width:38px;min-height:38px;border-radius:50%;box-sizing:border-box;" +
        "display:flex;align-items:center;justify-content:center;overflow:hidden;line-height:1;position:relative;z-index:1;" +
        "font-size:20px;background:radial-gradient(circle,#fef3c7 0%,#fbbf24 55%,#b45309 100%);" +
        "border:2px solid #fde68a;box-shadow:0 0 14px rgba(251,191,36,0.9),0 0 4px rgba(255,255,255,0.8),0 2px 6px rgba(0,0,0,0.6);" +
        "transform-origin:center";
      glowEl.textContent = "💎";
      el.appendChild(glowEl);

      const countdownEl = document.createElement("div");
      countdownEl.style.cssText =
        "margin-top:2px;padding:1px 5px;border-radius:6px;background:rgba(120,53,15,0.95);" +
        "border:1px solid #fbbf24;color:#fef3c7;font-size:10px;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap";
      countdownEl.textContent = formatBonusSpotCountdown(spot.ends_at);
      el.appendChild(countdownEl);
      bonusSpotCountdownRef.current.push({ el: countdownEl, endsAt: spot.ends_at });

      const titleSuffix = spot.title ? `${spot.title}: ` : "";
      el.title = `${titleSuffix}${spot.multiplier}x bonus spot`;

      el.addEventListener("click", (e) => {
        e.stopPropagation();
        if (!map.current) return;
        bonusSpotPopupRef.current?.remove();
        const radiusFt = Math.round(spot.radius_m * 3.28084);
        const html = `
          <div style="font-family:inherit;min-width:150px;">
            <div style="font-size:13px;font-weight:700;color:#fde68a;">💎 ${spot.title ?? "Bonus spot"}</div>
            <div style="font-size:12px;color:#e4e4e7;margin-top:2px;">${spot.multiplier}x score multiplier</div>
            <div style="font-size:11px;color:#a1a1aa;margin-top:2px;">Within ${radiusFt} ft of this point</div>
            ${spot.ends_at ? `<div style="font-size:11px;color:#a1a1aa;">Ends in ${formatBonusSpotCountdown(spot.ends_at)}</div>` : ""}
          </div>
        `;
        bonusSpotPopupRef.current = new maplibregl.Popup({
          closeButton: true,
          closeOnClick: true,
          maxWidth: "220px",
          anchor: "bottom",
          offset: 44,
        })
          .setLngLat([spot.lng, spot.lat])
          .setHTML(html)
          .addTo(map.current);
        // Other markers (partner/reward icons) set their own z-index and re-render on a
        // poll, so they can land later in the DOM than this popup and paint over it.
        bonusSpotPopupRef.current.getElement().style.zIndex = "100";
      });

      el.style.display = layerToggleRef.current.showBonusSpots ? "" : "none";

      const marker = new maplibregl.Marker({ element: el })
        .setLngLat([spot.lng, spot.lat])
        .addTo(map.current!);
      bonusSpotMarkersRef.current.push(marker);

      const entranceTween = gsap.from(glowEl, { scale: 0, duration: 0.45, ease: "back.out(1.6)" });
      const pulseTween = gsap.to(glowEl, { scale: 1.18, duration: 0.9, repeat: -1, yoyo: true, ease: "sine.inOut", delay: 0.3 });
      const rippleTween = gsap.fromTo(
        rippleEl,
        { scale: 0.6, opacity: 0.7 },
        { scale: 1.9, opacity: 0, duration: 1.6, repeat: -1, ease: "sine.out" }
      );
      bonusSpotTweensRef.current.push(entranceTween, pulseTween, rippleTween);
    }

    const radiusSource = map.current.getSource("bonus-spot-radius") as maplibregl.GeoJSONSource | undefined;
    if (radiusSource) {
      radiusSource.setData({
        type: "FeatureCollection",
        features: spots.map((spot) => ({
          type: "Feature",
          geometry: { type: "Polygon", coordinates: [circlePolygon(spot.lat, spot.lng, spot.radius_m)] },
          properties: { id: spot.id },
        })),
      });
    }

    if (bonusSpotCountdownIntervalRef.current) clearInterval(bonusSpotCountdownIntervalRef.current);
    if (spots.length > 0) {
      bonusSpotCountdownIntervalRef.current = setInterval(() => {
        bonusSpotCountdownRef.current.forEach(({ el, endsAt }) => {
          el.textContent = formatBonusSpotCountdown(endsAt);
        });
      }, 1000);
    }

    if (bonusSpotPulseFrameRef.current !== null) {
      cancelAnimationFrame(bonusSpotPulseFrameRef.current);
      bonusSpotPulseFrameRef.current = null;
    }
    if (spots.length > 0) {
      const animatePulse = () => {
        if (!map.current) return;
        const src = map.current.getSource("bonus-spot-radius");
        if (src) {
          const opacity = 0.45 + 0.35 * Math.sin(Date.now() / 450);
          map.current.setPaintProperty("bonus-spot-radius-line", "line-opacity", opacity);
        }
        bonusSpotPulseFrameRef.current = requestAnimationFrame(animatePulse);
      };
      bonusSpotPulseFrameRef.current = requestAnimationFrame(animatePulse);
    }
  }, []);

  const updateCleanupRoutesLayer = useCallback(
    (routes: CampaignCleanupRoute[], events: MapCleanupEvent[]) => {
      if (!map.current) return;
      const src = map.current.getSource("cleanup-routes") as maplibregl.GeoJSONSource | undefined;
      const bufferSrc = map.current.getSource("cleanup-routes-buffer") as maplibregl.GeoJSONSource | undefined;
      if (!src || !bufferSrc) return;
      const eventById = new Map(events.map((e) => [e.id, e]));
      src.setData({
        type: "FeatureCollection",
        features: routes.map((r) => ({
          type: "Feature",
          geometry: r.route,
          properties: {
            id: r.id,
            is_event: eventById.has(r.id),
            is_past: eventById.get(r.id)?.is_past ?? false,
            ...ownColorProps(r, eventById.get(r.id)),
          },
        })),
      });
      const startSrc = map.current.getSource("cleanup-routes-start") as maplibregl.GeoJSONSource | undefined;
      startSrc?.setData({
        type: "FeatureCollection",
        features: routes.flatMap((r) => {
          // Pulsing start ring is for group event routes only; individual routes stay plain.
          const ev = eventById.get(r.id);
          if (!ev || ev.is_past || r.planned) return [];
          const g = r.route as GeoJSON.Geometry;
          const first =
            g.type === "LineString" ? g.coordinates[0] : g.type === "MultiLineString" ? g.coordinates[0]?.[0] : undefined;
          return first
            ? [{ type: "Feature" as const, geometry: { type: "Point" as const, coordinates: first }, properties: {} }]
            : [];
        }),
      });
      // Server-computed geodesic buffer (ST_Buffer) around event-linked routes only,
      // mirroring the point event's CLEANUP_EVENT_RADIUS_METERS circle — a true offset
      // corridor rather than a fake line-width-based "zone" that broke on turns/loops.
      bufferSrc.setData({
        type: "FeatureCollection",
        features: routes
          .filter((r) => r.buffer)
          .map((r) => ({
            type: "Feature",
            geometry: r.buffer!,
            properties: { id: r.id, ...ownColorProps(r, eventById.get(r.id)) },
          })),
      });
    },
    [],
  );

  useEffect(() => {
    cleanupRoutesRef.current = cleanupRoutes ?? [];
    updateCleanupRoutesLayer(cleanupRoutesRef.current, cleanupEvents ?? []);
  }, [cleanupRoutes, cleanupEvents, updateCleanupRoutesLayer]);

  // Orange pin at the live session's starting point, distinct from the emerald head
  // marker (current position) — dropped once and left in place for the whole session.
  const liveTrackingStartMarkerRef = useRef<maplibregl.Marker | null>(null);

  const updateLiveTrackingLayer = useCallback((coords: [number, number][] | null | undefined) => {
    if (!map.current) return;
    const src = map.current.getSource("live-tracking") as maplibregl.GeoJSONSource | undefined;
    if (!src) return;
    const features: GeoJSON.Feature[] = [];
    if (coords && coords.length >= 2) {
      features.push({ type: "Feature", geometry: { type: "LineString", coordinates: coords }, properties: {} });
    }
    if (coords && coords.length >= 1) {
      features.push({ type: "Feature", geometry: { type: "Point", coordinates: coords[coords.length - 1] }, properties: {} });
    }
    src.setData({ type: "FeatureCollection", features });

    if (coords && coords.length >= 1) {
      if (!liveTrackingStartMarkerRef.current) {
        liveTrackingStartMarkerRef.current = new maplibregl.Marker({ color: "#f59e0b" }).setLngLat(coords[0]).addTo(map.current);
      }
    } else {
      liveTrackingStartMarkerRef.current?.remove();
      liveTrackingStartMarkerRef.current = null;
    }
  }, []);

  const liveTrackingCoordsRef = useRef<[number, number][] | null | undefined>(liveTrackingCoords);
  useEffect(() => {
    liveTrackingCoordsRef.current = liveTrackingCoords;
    updateLiveTrackingLayer(liveTrackingCoords);
  }, [liveTrackingCoords, updateLiveTrackingLayer]);

  // Lightweight popup for an individual/group (non-event) route marker click — a point-based
  // cleanup gets a hover tooltip, not a full page, so a route gets the equivalent: a small
  // popup card instead of navigating away to /routes/{id}.
  const showRouteTooltip = useCallback((routeId: string, at: [number, number]) => {
    if (!map.current) return;
    routePopupRef.current?.remove();

    const popup = new maplibregl.Popup({ closeButton: true, closeOnClick: false, maxWidth: "240px" })
      .setLngLat(at)
      .setHTML('<div style="font-size:12px;color:#a1a1aa;padding:2px;">Loading route…</div>')
      .addTo(map.current);
    routePopupRef.current = popup;

    getCleanupRoute(routeId)
      .then((detail) => {
        if (routePopupRef.current !== popup) return;
        const bags = (detail.metrics_small_bags ?? 0) + (detail.metrics_large_bags ?? 0);
        const submitter = detail.submitted_by.display_name ?? detail.submitted_by.username ?? "Someone";
        const photo = detail.image_urls[0];
        const html = `
          <div style="font-family:inherit;min-width:180px;">
            ${photo ? `<img src="${photo}" style="width:100%;height:96px;object-fit:cover;border-radius:6px;margin-bottom:6px;" />` : ""}
            <div style="font-size:13px;font-weight:600;color:#e4e4e7;">${submitter}'s cleanup route</div>
            ${detail.geo_unit_display_name ? `<div style="font-size:11px;color:#71717a;">${detail.geo_unit_display_name}</div>` : ""}
            ${bags > 0 ? `<div style="font-size:12px;color:#34d399;margin-top:4px;">🗑️ ${bags} bags</div>` : ""}
            <a href="/routes/${routeId}" style="display:inline-block;margin-top:6px;font-size:11px;color:#38bdf8;text-decoration:underline;">View full route ↗</a>
          </div>
        `;
        popup.setHTML(html);
      })
      .catch(() => {
        if (routePopupRef.current === popup) {
          popup.setHTML('<div style="font-size:12px;color:#f87171;padding:2px;">Couldn\'t load this route.</div>');
        }
      });
  }, []);

  // One marker per drawn route — a pre-planned group-event route reuses the existing event
  // detail modal (its id matches a cleanupEvents entry) and is anchored at the route's start,
  // since that is the meetup point (and where the event pin / directions / check-in point
  // are); an individual/group route has no meetup point, so it sits at the middle vertex and
  // shows a lightweight popup (not a full page navigation), matching a point-based
  // cleanup's hover-tooltip convention.
  const updateCleanupRouteMarkers = useCallback(
    (routes: CampaignCleanupRoute[], events: MapCleanupEvent[]) => {
      if (!map.current) return;

      cleanupRouteMarkersRef.current.forEach((m) => m.remove());
      cleanupRouteMarkersRef.current = [];
      cleanupRouteMarkerIsEventRef.current = [];
      cleanupRouteDateLabelsRef.current.forEach((m) => m.remove());
      cleanupRouteDateLabelsRef.current = [];
      routePhotoMarkersRef.current.forEach((m) => m.remove());
      routePhotoMarkersRef.current = [];
      routePhotoMarkerIsEventRef.current = [];
      routePhotoMarkerScaleElsRef.current = [];

      const eventById = new Map(events.map((e) => [e.id, e]));

      for (const r of routes) {
        const coords = r.route.coordinates;
        if (r.planned || !coords || coords.length === 0) continue;
        const event = eventById.get(r.id);
        const mid = event ? coords[0] : coords[Math.floor(coords.length / 2)];

        const wrapper = document.createElement("div");
        wrapper.style.cssText = "display:inline-flex;align-items:center;cursor:pointer;";

        const el = document.createElement("div");
        const size = 20;
        const isPast = event?.is_past ?? false;
        el.style.cssText =
          `width:${size}px;height:${size}px;border-radius:50%;overflow:hidden;flex-shrink:0;position:relative;z-index:${isPast ? 5 : 6};` +
          "display:flex;align-items:center;justify-content:center;" +
          (isPast
            ? "border:2px solid #71717a;box-shadow:0 1px 4px rgba(0,0,0,0.6);opacity:0.5;filter:grayscale(60%);background:rgba(63,63,70,0.9)"
            : event
              ? "border:2px solid #38bdf8;box-shadow:0 0 8px rgba(56,189,248,0.7),0 1px 4px rgba(0,0,0,0.6);background:rgba(12,74,110,0.9)"
              : "border:2px solid #f59e0b;box-shadow:0 0 6px rgba(245,158,11,0.6),0 1px 4px rgba(0,0,0,0.6);background:rgba(69,26,3,0.9)");

        const logoUrl = r.group_logo_url ?? event?.group_logo_url ?? null;
        if (logoUrl) {
          const img = document.createElement("img");
          img.src = logoUrl;
          img.style.cssText = "width:100%;height:100%;object-fit:cover";
          el.appendChild(img);
        } else {
          // Inline SVG "route" pictogram (two waypoints joined by a dashed line) instead of
          // an emoji glyph — emoji fonts render inconsistently (and often illegibly) at this
          // marker size across platforms, whereas the SVG is crisp everywhere.
          el.innerHTML =
            '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">' +
            '<circle cx="5" cy="6" r="2.5" fill="currentColor"/>' +
            '<circle cx="19" cy="18" r="2.5" fill="currentColor"/>' +
            '<path d="M6.5 8 Q12 12 17.5 16" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-dasharray="0.5 3.5"/>' +
            "</svg>";
          el.style.color = event ? "#7dd3fc" : "#fcd34d";
        }
        wrapper.appendChild(el);

        const cohostGroups = (event?.cohost_groups ?? []).filter((g) => g.group_logo_url);
        const overlap = Math.round(size * 0.35);
        cohostGroups.forEach((g, i) => {
          const cohostEl = document.createElement("div");
          cohostEl.style.cssText =
            `width:${size}px;height:${size}px;border-radius:50%;overflow:hidden;flex-shrink:0;` +
            `position:relative;margin-left:-${overlap}px;z-index:${5 - i};` +
            (isPast
              ? "border:2px solid #71717a;box-shadow:0 1px 4px rgba(0,0,0,0.6);opacity:0.5;filter:grayscale(60%);"
              : "border:2px solid #38bdf8;box-shadow:0 0 8px rgba(56,189,248,0.7),0 1px 4px rgba(0,0,0,0.6);") +
            "display:flex;align-items:center;justify-content:center;background:rgba(12,74,110,0.9)";
          const img = document.createElement("img");
          img.src = g.group_logo_url as string;
          img.style.cssText = "width:100%;height:100%;object-fit:cover";
          cohostEl.appendChild(img);
          wrapper.appendChild(cohostEl);
        });

        const cohostNames = (event?.cohost_groups ?? []).map((g) => g.group_name).join(", ");
        const hostLabel = event ? (cohostNames ? `${event.group_name} + ${cohostNames}` : event.group_name) : "";
        wrapper.title = event ? `${event.title}: ${hostLabel}${isPast ? " (ended)" : ""}` : "View this cleanup route";

        const routeVisible = event ? layerToggleRef.current.showGroupEvents : layerToggleRef.current.showAdhocRoutes;
        if (!routeVisible) {
          wrapper.style.display = "none";
        }

        const marker = new maplibregl.Marker({ element: wrapper }).setLngLat(mid).addTo(map.current!);
        wrapper.onclick = (e) => {
          e.stopPropagation();
          if (event) {
            setSelectedCleanupEvent(event);
          } else {
            showRouteTooltip(r.id, mid);
          }
        };
        cleanupRouteMarkersRef.current.push(marker);
        cleanupRouteMarkerIsEventRef.current.push(!!event);

        if (event && !event.is_past) {
          const dateText = formatEventDateTime(event.scheduled_start);
          if (dateText) {
            const dateLabel = createDateTimeLabelMarker(map.current!, mid, dateText, size / 2 + 4);
            if (!layerToggleRef.current.showGroupEvents) {
              dateLabel.getElement().style.display = "none";
            }
            cleanupRouteDateLabelsRef.current.push(dateLabel);
          }
        }

        for (const photo of r.route_photos ?? []) {
          const photoMarker = addPhotoMarker(
            map.current!,
            { id: r.id, latitude: photo.lat, longitude: photo.lng, photo_url: photo.url },
            (p) => setSelectedPhoto(p.contentId ? p : { url: p.url }),
            36,
            // Offset up and out of the way of the route's waypoint icon (start for events,
            // middle for ad hoc routes), which otherwise sits fully hidden underneath (and
            // unclickable) when a photo happens to have been taken at that exact node.
            [0, -30],
            routePhotoMarkerScaleElsRef,
            map.current ? getRoutePhotoMarkerScale(map.current.getZoom()) : 1,
          );
          if (!routeVisible) photoMarker.getElement().style.display = "none";
          routePhotoMarkersRef.current.push(photoMarker);
          routePhotoMarkerIsEventRef.current.push(!!event);
        }
      }
    },
    [showRouteTooltip],
  );

  useEffect(() => {
    updateCleanupRouteMarkers(cleanupRoutesRef.current, cleanupEvents ?? []);
  }, [cleanupRoutes, cleanupEvents, updateCleanupRouteMarkers]);

  const refreshHexBloom = useCallback(() => {
    const m = map.current;
    if (!m) return;
    const src = m.getSource("hex-bloom");
    if (src) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (src as any).setTiles([
        `${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/tiles/h3-bloom/${campaign.id}/{z}/{x}/{y}.mvt?v=${Date.now()}`,
      ]);
    }
  }, [campaign.id]);

  // Adds territory + contribution sources/layers. Called on initial load and after every style swap
  // (setStyle wipes all custom sources/layers; event listeners persist and reattach automatically).
  const setupCustomLayers = useCallback(async () => {
    const m = map.current;
    if (!m) return;

    // NYC neighborhoods overlay: campaign-type-independent (set up before any of the
    // isCollage/isHeatmap/isHexBloom early returns below), but only offered on the Trash
    // War campaign for now — skip the adjacency fetch/source entirely elsewhere so it's
    // a complete no-op on every other campaign. Starts hidden; toggled via LayerToggle.
    // Non-critical — swallow failures so the rest of the map still loads.
    if (campaign.slug === "trash-war") try {
      if (!nycAdjacencyRef.current) {
        const adjRes = await fetch(
          `${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/tiles/nyc-neighborhoods/adjacency`,
        );
        if (adjRes.ok) {
          nycAdjacencyRef.current = await adjRes.json();
        }
      }
      if (nycAdjacencyRef.current && !nycColorAssignmentRef.current) {
        nycColorAssignmentRef.current = computeGraphColoring(
          nycAdjacencyRef.current,
          NYC_NEIGHBORHOOD_PALETTE.length,
        );
      }

      const fillColorExpr: unknown[] = ["match", ["get", "unit_id"]];
      if (nycColorAssignmentRef.current) {
        for (const [unitId, colorIdx] of Object.entries(nycColorAssignmentRef.current)) {
          fillColorExpr.push(unitId, NYC_NEIGHBORHOOD_PALETTE[colorIdx % NYC_NEIGHBORHOOD_PALETTE.length]);
        }
      }
      fillColorExpr.push("#a1a1aa");

      m.addSource("nyc-neighborhoods", {
        type: "vector",
        tiles: [`${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/tiles/nyc-neighborhoods/{z}/{x}/{y}.mvt`],
        minzoom: 0,
        maxzoom: 14,
        promoteId: "unit_id",
      });

      m.addLayer({
        id: "nyc-neighborhoods-fill",
        type: "fill",
        source: "nyc-neighborhoods",
        "source-layer": "nyc_neighborhoods",
        layout: { visibility: nycNeighborhoodsVisibleRef.current ? "visible" : "none" },
        paint: {
          "fill-color": fillColorExpr as any, // eslint-disable-line @typescript-eslint/no-explicit-any
          "fill-opacity": 0.16,
        },
      });

      m.addLayer({
        id: "nyc-neighborhoods-border",
        type: "line",
        source: "nyc-neighborhoods",
        "source-layer": "nyc_neighborhoods",
        layout: { visibility: nycNeighborhoodsVisibleRef.current ? "visible" : "none" },
        paint: {
          // Same match expression as the fill so each neighborhood's outline reads as its
          // own color (mosaic look) rather than a flat grid line competing with the zip
          // choropleth fill underneath.
          "line-color": fillColorExpr as any, // eslint-disable-line @typescript-eslint/no-explicit-any
          "line-width": 1.5,
          "line-opacity": 0.9,
        },
      });

      // Geographic stats layer for the neighborhood level — separate from the
      // mosaic fill/border pair above (which is the admin-only overlay, gated
      // independently); this one is gated by the Geographic Stats "Neighborhood"
      // toggle and click-driven, like the zip/borough layers. Reuses the same
      // per-neighborhood mosaic coloring (fillColorExpr) so the two overlays read
      // consistently when someone has seen both.
      m.addLayer({
        id: "nyc-neighborhoods-stats-fill",
        type: "fill",
        source: "nyc-neighborhoods",
        "source-layer": "nyc_neighborhoods",
        layout: { visibility: layerToggleRef.current.showNeighborhoodStats ? "visible" : "none" },
        paint: {
          "fill-color": fillColorExpr as any, // eslint-disable-line @typescript-eslint/no-explicit-any
          "fill-opacity": [
            "case",
            ["boolean", ["feature-state", "hover"], false],
            0.4,
            0.22,
          ],
        },
      });
      m.addLayer({
        id: "nyc-neighborhoods-stats-outline",
        type: "line",
        source: "nyc-neighborhoods",
        "source-layer": "nyc_neighborhoods",
        layout: { visibility: layerToggleRef.current.showNeighborhoodStats ? "visible" : "none" },
        paint: {
          "line-color": fillColorExpr as any, // eslint-disable-line @typescript-eslint/no-explicit-any
          "line-width": 1.5,
          "line-opacity": 0.9,
        },
      });

      // Per-borough boundaries, re-enabled as the Geographic Stats "Borough" outline
      // layer (see [[project_nyc_borough_outline_deferred]]). unit_id is always one of
      // the 5 fixed borough codes, so a plain categorical match (no graph-coloring
      // needed, unlike the ~200-neighborhood mosaic above) gives each borough a
      // stable, distinct color purely as a visual reference — no ownership/leader
      // framing attached.
      const boroughFillColorExpr = [
        "match", ["get", "unit_id"],
        "1", "#22c55e", // Manhattan (green)
        "2", "#ef4444", // Bronx (red)
        "3", "#06b6d4", // Brooklyn (cyan)
        "4", "#a855f7", // Queens (purple)
        "5", "#f97316", // Staten Island (orange — Staten Island Ferry)
        "#a1a1aa",
      ];

      m.addSource("nyc-boroughs", {
        type: "vector",
        tiles: [`${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/tiles/nyc-boroughs/{z}/{x}/{y}.mvt`],
        minzoom: 0,
        maxzoom: 14,
        promoteId: "geo_unit_id",
      });

      m.addLayer({
        id: "nyc-boroughs-stats-fill",
        type: "fill",
        source: "nyc-boroughs",
        "source-layer": "nyc_boroughs",
        layout: { visibility: layerToggleRef.current.showBoroughStats ? "visible" : "none" },
        paint: {
          "fill-color": boroughFillColorExpr as any, // eslint-disable-line @typescript-eslint/no-explicit-any
          "fill-opacity": [
            "case",
            ["boolean", ["feature-state", "hover"], false],
            0.45,
            0.25,
          ],
        },
      });
      m.addLayer({
        id: "nyc-boroughs-stats-outline",
        type: "line",
        source: "nyc-boroughs",
        "source-layer": "nyc_boroughs",
        layout: { visibility: layerToggleRef.current.showBoroughStats ? "visible" : "none" },
        paint: {
          "line-color": boroughFillColorExpr as any, // eslint-disable-line @typescript-eslint/no-explicit-any
          "line-width": 2,
          "line-opacity": 0.9,
        },
      });

      // City-limits boundaries — a handful of fixed cities (currently NYC,
      // Philadelphia, Chicago, LA), keyed by Census GEOID, so a plain categorical
      // match (no graph-coloring needed) gives each a stable, distinct color.
      const cityFillColorExpr = [
        "match", ["get", "unit_id"],
        "3651000", "#22c55e", // New York (green)
        "4260000", "#f97316", // Philadelphia (orange)
        "1714000", "#06b6d4", // Chicago (cyan)
        "51445", "#a855f7", // Los Angeles Metro Area (purple)
        "#a1a1aa",
      ];

      m.addSource("cities", {
        type: "vector",
        tiles: [`${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/tiles/cities/{z}/{x}/{y}.mvt`],
        minzoom: 0,
        maxzoom: 14,
        promoteId: "unit_id",
      });

      m.addLayer({
        id: "cities-stats-fill",
        type: "fill",
        source: "cities",
        "source-layer": "cities",
        layout: { visibility: layerToggleRef.current.showCityStats ? "visible" : "none" },
        paint: {
          "fill-color": cityFillColorExpr as any, // eslint-disable-line @typescript-eslint/no-explicit-any
          "fill-opacity": [
            "case",
            ["boolean", ["feature-state", "hover"], false],
            0.45,
            0.25,
          ],
        },
      });
      m.addLayer({
        id: "cities-stats-outline",
        type: "line",
        source: "cities",
        "source-layer": "cities",
        layout: { visibility: layerToggleRef.current.showCityStats ? "visible" : "none" },
        paint: {
          "line-color": cityFillColorExpr as any, // eslint-disable-line @typescript-eslint/no-explicit-any
          "line-width": 2,
          "line-opacity": 0.9,
        },
      });

      // Philadelphia + Chicago neighborhood "stats" layers — same pastel
      // graph-coloring pattern as the NYC neighborhoods layer above, gated by
      // their own Geographic Stats toggles.
      if (!philadelphiaAdjacencyRef.current) {
        const adjRes = await fetch(
          `${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/tiles/philadelphia-neighborhoods/adjacency`,
        );
        if (adjRes.ok) {
          philadelphiaAdjacencyRef.current = await adjRes.json();
        }
      }
      if (philadelphiaAdjacencyRef.current && !philadelphiaColorAssignmentRef.current) {
        philadelphiaColorAssignmentRef.current = computeGraphColoring(
          philadelphiaAdjacencyRef.current,
          NYC_NEIGHBORHOOD_PALETTE.length,
        );
      }
      const philadelphiaFillColorExpr: unknown[] = ["match", ["get", "unit_id"]];
      if (philadelphiaColorAssignmentRef.current) {
        for (const [unitId, colorIdx] of Object.entries(philadelphiaColorAssignmentRef.current)) {
          philadelphiaFillColorExpr.push(unitId, NYC_NEIGHBORHOOD_PALETTE[colorIdx % NYC_NEIGHBORHOOD_PALETTE.length]);
        }
      }
      philadelphiaFillColorExpr.push("#a1a1aa");

      m.addSource("philadelphia-neighborhoods", {
        type: "vector",
        tiles: [`${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/tiles/philadelphia-neighborhoods/{z}/{x}/{y}.mvt`],
        minzoom: 0,
        maxzoom: 14,
        promoteId: "unit_id",
      });

      m.addLayer({
        id: "philadelphia-neighborhoods-stats-fill",
        type: "fill",
        source: "philadelphia-neighborhoods",
        "source-layer": "philadelphia_neighborhoods",
        layout: { visibility: layerToggleRef.current.showPhiladelphiaNeighborhoodStats ? "visible" : "none" },
        paint: {
          "fill-color": philadelphiaFillColorExpr as any, // eslint-disable-line @typescript-eslint/no-explicit-any
          "fill-opacity": [
            "case",
            ["boolean", ["feature-state", "hover"], false],
            0.4,
            0.22,
          ],
        },
      });
      m.addLayer({
        id: "philadelphia-neighborhoods-stats-outline",
        type: "line",
        source: "philadelphia-neighborhoods",
        "source-layer": "philadelphia_neighborhoods",
        layout: { visibility: layerToggleRef.current.showPhiladelphiaNeighborhoodStats ? "visible" : "none" },
        paint: {
          "line-color": philadelphiaFillColorExpr as any, // eslint-disable-line @typescript-eslint/no-explicit-any
          "line-width": 1.5,
          "line-opacity": 0.9,
        },
      });

      if (!chicagoAdjacencyRef.current) {
        const adjRes = await fetch(
          `${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/tiles/chicago-neighborhoods/adjacency`,
        );
        if (adjRes.ok) {
          chicagoAdjacencyRef.current = await adjRes.json();
        }
      }
      if (chicagoAdjacencyRef.current && !chicagoColorAssignmentRef.current) {
        chicagoColorAssignmentRef.current = computeGraphColoring(
          chicagoAdjacencyRef.current,
          NYC_NEIGHBORHOOD_PALETTE.length,
        );
      }
      const chicagoFillColorExpr: unknown[] = ["match", ["get", "unit_id"]];
      if (chicagoColorAssignmentRef.current) {
        for (const [unitId, colorIdx] of Object.entries(chicagoColorAssignmentRef.current)) {
          chicagoFillColorExpr.push(unitId, NYC_NEIGHBORHOOD_PALETTE[colorIdx % NYC_NEIGHBORHOOD_PALETTE.length]);
        }
      }
      chicagoFillColorExpr.push("#a1a1aa");

      m.addSource("chicago-neighborhoods", {
        type: "vector",
        tiles: [`${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/tiles/chicago-neighborhoods/{z}/{x}/{y}.mvt`],
        minzoom: 0,
        maxzoom: 14,
        promoteId: "unit_id",
      });

      m.addLayer({
        id: "chicago-neighborhoods-stats-fill",
        type: "fill",
        source: "chicago-neighborhoods",
        "source-layer": "chicago_neighborhoods",
        layout: { visibility: layerToggleRef.current.showChicagoNeighborhoodStats ? "visible" : "none" },
        paint: {
          "fill-color": chicagoFillColorExpr as any, // eslint-disable-line @typescript-eslint/no-explicit-any
          "fill-opacity": [
            "case",
            ["boolean", ["feature-state", "hover"], false],
            0.4,
            0.22,
          ],
        },
      });
      m.addLayer({
        id: "chicago-neighborhoods-stats-outline",
        type: "line",
        source: "chicago-neighborhoods",
        "source-layer": "chicago_neighborhoods",
        layout: { visibility: layerToggleRef.current.showChicagoNeighborhoodStats ? "visible" : "none" },
        paint: {
          "line-color": chicagoFillColorExpr as any, // eslint-disable-line @typescript-eslint/no-explicit-any
          "line-width": 1.5,
          "line-opacity": 0.9,
        },
      });

      if (!laAdjacencyRef.current) {
        const adjRes = await fetch(
          `${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/tiles/la-neighborhoods/adjacency`,
        );
        if (adjRes.ok) {
          laAdjacencyRef.current = await adjRes.json();
        }
      }
      if (laAdjacencyRef.current && !laColorAssignmentRef.current) {
        laColorAssignmentRef.current = computeGraphColoring(
          laAdjacencyRef.current,
          NYC_NEIGHBORHOOD_PALETTE.length,
        );
      }
      const laFillColorExpr: unknown[] = ["match", ["get", "unit_id"]];
      if (laColorAssignmentRef.current) {
        for (const [unitId, colorIdx] of Object.entries(laColorAssignmentRef.current)) {
          laFillColorExpr.push(unitId, NYC_NEIGHBORHOOD_PALETTE[colorIdx % NYC_NEIGHBORHOOD_PALETTE.length]);
        }
      }
      laFillColorExpr.push("#a1a1aa");

      m.addSource("la-neighborhoods", {
        type: "vector",
        tiles: [`${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/tiles/la-neighborhoods/{z}/{x}/{y}.mvt`],
        minzoom: 0,
        maxzoom: 14,
        promoteId: "unit_id",
      });

      m.addLayer({
        id: "la-neighborhoods-stats-fill",
        type: "fill",
        source: "la-neighborhoods",
        "source-layer": "la_neighborhoods",
        layout: { visibility: layerToggleRef.current.showLaNeighborhoodStats ? "visible" : "none" },
        paint: {
          "fill-color": laFillColorExpr as any, // eslint-disable-line @typescript-eslint/no-explicit-any
          "fill-opacity": [
            "case",
            ["boolean", ["feature-state", "hover"], false],
            0.4,
            0.22,
          ],
        },
      });
      m.addLayer({
        id: "la-neighborhoods-stats-outline",
        type: "line",
        source: "la-neighborhoods",
        "source-layer": "la_neighborhoods",
        layout: { visibility: layerToggleRef.current.showLaNeighborhoodStats ? "visible" : "none" },
        paint: {
          "line-color": laFillColorExpr as any, // eslint-disable-line @typescript-eslint/no-explicit-any
          "line-width": 1.5,
          "line-opacity": 0.9,
        },
      });
    } catch {
      // NYC/Philadelphia/Chicago/LA neighborhoods + cities overlay is non-critical — map still works without it
    }

    if (isCollage) {
      // Collage campaigns: no territory tiles — render photo markers instead
      photoMarkersRef.current.forEach((mk) => mk.remove());
      photoMarkersRef.current = [];
      try {
        const res = await fetch(
          `${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/contributions/${campaign.id}/locations`,
        );
        if (res.ok) {
          const locations = (await res.json()) as ContributionPoint[];
          for (const loc of locations) {
            const marker = addPhotoMarker(m, loc, setSelectedPhoto);
            photoMarkersRef.current.push(marker);
          }
          if (locations.length > 0) {
            const b = new maplibregl.LngLatBounds();
            for (const loc of locations) b.extend([loc.longitude, loc.latitude]);
            dataBoundsRef.current = b;
          }
        }
      } catch {
        // photo markers are non-critical
      }
      return;
    }

    if (isHeatmap) {
      // Heatmap campaigns: no territory tiles — render MapLibre heatmap from contribution points
      try {
        const res = await fetch(
          `${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/contributions/${campaign.id}/locations`,
        );
        if (res.ok) {
          const locations = (await res.json()) as ContributionPoint[];
          const features = locations.map((loc) => ({
            type: "Feature" as const,
            geometry: { type: "Point" as const, coordinates: [loc.longitude, loc.latitude] },
            properties: { value: loc.value ?? 1 },
          }));
          contributionFeaturesRef.current = features;
          if (features.length > 0) {
            const b = new maplibregl.LngLatBounds();
            for (const f of features) b.extend(f.geometry.coordinates as [number, number]);
            dataBoundsRef.current = b;
          }
          m.addSource("contribution-pts", {
            type: "geojson",
            data: { type: "FeatureCollection", features },
          });
          m.addLayer({
            id: "heatmap-layer",
            type: "heatmap",
            source: "contribution-pts",
            paint: {
              "heatmap-weight": 1,
              "heatmap-intensity": ["interpolate", ["linear"], ["zoom"], 0, 1.5, 9, 4],
              "heatmap-color": [
                "interpolate", ["linear"], ["heatmap-density"],
                0, "rgba(0,0,0,0)",
                0.08, "rgba(0,80,255,0.9)",
                0.25, "rgba(0,200,180,1)",
                0.42, "rgba(0,210,60,1)",
                0.58, "rgba(200,220,0,1)",
                0.72, "rgba(255,140,0,1)",
                0.88, "rgba(230,30,0,1)",
                1, "rgba(160,0,0,1)",
              ],
              "heatmap-radius": ["interpolate", ["linear"], ["zoom"], 0, 20, 5, 30, 9, 45],
              "heatmap-opacity": 0.9,
            },
          } as Parameters<typeof m.addLayer>[0]);
        }
      } catch {
        // heatmap layer is non-critical
      }
      return;
    }

    if (isHexBloom) {
      // Load photo markers for all submitted spot-it photos
      photoMarkersRef.current.forEach((mk) => mk.remove());
      photoMarkersRef.current = [];
      try {
        const locRes = await fetch(
          `${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/contributions/${campaign.id}/locations`,
        );
        if (locRes.ok) {
          const locations = (await locRes.json()) as ContributionPoint[];
          for (const loc of locations) {
            if (loc.photo_url) {
              const marker = addPhotoMarker(m, loc, setSelectedPhoto, 32);
              photoMarkersRef.current.push(marker);
            }
          }
        }
      } catch {
        // non-critical
      }

      // Fetch hex data to compute extent for the fit-to-extent button.
      // Prefer stage 2+ cells; fall back to all cells if none qualify.
      try {
        const res = await fetch(
          `${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/contributions/${campaign.id}/hex-bloom`,
        );
        if (res.ok) {
          const hexes = (await res.json()) as HexBloomEntry[];
          const active = hexes.filter((h) => h.bloom_stage >= 2);
          const source = active.length > 0 ? active : hexes;
          if (source.length > 0) {
            const b = new maplibregl.LngLatBounds();
            for (const hex of source) {
              for (const [lat, lng] of cellToBoundary(hex.h3_index)) {
                b.extend([lng, lat]);
              }
            }
            dataBoundsRef.current = b;
          }
        }
      } catch {
        // non-critical — fit button just won't work
      }
      m.addImage("hex-solar-panel", makeSolarPanelPattern());
      m.addSource("hex-bloom", {
        type: "vector",
        tiles: [`${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/tiles/h3-bloom/${campaign.id}/{z}/{x}/{y}.mvt`],
        minzoom: 0,
        maxzoom: 10,
      });

      // Untouched hexes (stage 0): faint fill — no contributions yet
      m.addLayer({
        id: "hex-bloom-untouched",
        type: "fill",
        source: "hex-bloom",
        "source-layer": "hexes",
        filter: ["==", ["get", "bloom_stage"], 0],
        paint: {
          "fill-color": "#0d1520",
          "fill-opacity": 0.08,
        },
      } as Parameters<typeof m.addLayer>[0]);

      // Dormant hexes (stage 1): solar panel pattern — contributions started, not yet Germinating
      m.addLayer({
        id: "hex-bloom-dormant",
        type: "fill",
        source: "hex-bloom",
        "source-layer": "hexes",
        filter: ["==", ["get", "bloom_stage"], 1],
        paint: {
          "fill-pattern": "hex-solar-panel",
          "fill-opacity": 0.45,
        },
      } as Parameters<typeof m.addLayer>[0]);

      // Active hexes (stage 2+): filled with bloom colours
      m.addLayer({
        id: "hex-bloom-fill",
        type: "fill",
        source: "hex-bloom",
        "source-layer": "hexes",
        filter: [">=", ["get", "bloom_stage"], 2],
        paint: {
          "fill-color": [
            "case",
            ["==", ["get", "bloom_stage"], 5], "#5ca84a",
            ["==", ["get", "bloom_stage"], 4], "#3d7a2e",
            ["==", ["get", "bloom_stage"], 3], "#2d5c24",
            "#1f3a18",
          ],
          "fill-opacity": [
            "case",
            ["==", ["get", "bloom_stage"], 5], 0.5,
            ["==", ["get", "bloom_stage"], 4], 0.35,
            ["==", ["get", "bloom_stage"], 3], 0.25,
            0.25,
          ],
        },
      } as Parameters<typeof m.addLayer>[0]);

      m.addLayer({
        id: "hex-bloom-border",
        type: "line",
        source: "hex-bloom",
        "source-layer": "hexes",
        paint: {
          "line-color": [
            "case",
            ["==", ["get", "bloom_stage"], 5], "#5ca84a",
            ["==", ["get", "bloom_stage"], 4], "#3d7a2e",
            ["==", ["get", "bloom_stage"], 3], "#2d5c24",
            ["==", ["get", "bloom_stage"], 2], "#1f3a18",
            ["==", ["get", "bloom_stage"], 1], "#2a3d50",
            "#1e2d3a",
          ],
          "line-width": [
            "case",
            [">=", ["get", "bloom_stage"], 2], 1.5,
            ["==", ["get", "bloom_stage"], 1], 0.8,
            0.5,
          ],
          "line-opacity": [
            "case",
            [">=", ["get", "bloom_stage"], 2], 0.9,
            ["==", ["get", "bloom_stage"], 1], 0.45,
            0.2,
          ],
        },
      } as Parameters<typeof m.addLayer>[0]);

      return;
    }

    // Territory/choropleth campaigns are US-scoped, unless they also cover UK postcode districts.
    // This is only a fallback for the fit-to-extent button (e.g. a brand-new campaign with no
    // activity yet) — below we try to replace it with the real extent of this campaign's data
    // (cleanups, routes, reports, events), since the geo-unit coverage area itself can be much
    // larger than where anything has actually happened (e.g. Trash War covers the whole US/UK).
    dataBoundsRef.current = (campaign.geo_unit?.includes("uk_postcode_district") ?? false)
      ? [[-125, 24], [2, 61]]
      : [[-125, 24], [-66, 49]];

    try {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/contributions/${campaign.id}/data-bbox`,
      );
      if (res.ok) {
        const data = (await res.json()) as {
          bboxes: Record<string, [number, number, number, number] | null>;
        };
        dataBoundsByCategoryRef.current = data.bboxes;
        const allBoxes = Object.values(data.bboxes).filter(
          (b): b is [number, number, number, number] => b != null,
        );
        if (allBoxes.length > 0) {
          const bounds = new maplibregl.LngLatBounds();
          for (const b of allBoxes) {
            bounds.extend([b[0], b[1]]);
            bounds.extend([b[2], b[3]]);
          }
          dataBoundsRef.current = bounds;
        }
      }
    } catch {
      // fit-to-extent button just falls back to the US/UK bounds above
    }

    const tileUrl = `${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/tiles/${campaign.id}/{z}/{x}/{y}.mvt`;

    m.addSource("territory", {
      type: "vector",
      tiles: [tileUrl],
      minzoom: 0,
      maxzoom: 14,
      promoteId: "geo_unit_id",
    });

    m.addLayer({
      id: "territory-fill",
      type: "fill",
      source: "territory",
      "source-layer": "territories",
      paint: {
        "fill-color": ["coalesce", ["feature-state", "color"], "#a1a1aa"],
        // Unclaimed territories (no feature-state set) get more obvious/darker as you
        // zoom in, so they don't wash out the basemap at wide zoom levels. "zoom" must
        // be the direct input to a top-level "interpolate" expression, so the hover/
        // feature-state math is pushed into the per-stop output instead of wrapping it —
        // claimed territories set an explicit "opacity" feature-state that's identical
        // at both stops, so they interpolate to a constant and stay zoom-independent.
        "fill-opacity": [
          "interpolate", ["linear"], ["zoom"],
          9, ["min", ["+", ["coalesce", ["feature-state", "opacity"], 0.14], ["coalesce", ["feature-state", "pulse_extra"], 0]], 0.95],
          15, ["min", ["+", ["coalesce", ["feature-state", "opacity"], 0.4], ["coalesce", ["feature-state", "pulse_extra"], 0]], 0.95],
        ],
      },
    });

    m.addLayer({
      id: "territory-border",
      type: "line",
      source: "territory",
      "source-layer": "territories",
      paint: {
        "line-color": [
          "case",
          ["boolean", ["feature-state", "hover"], false],
          "#ea580c",
          ["coalesce", ["feature-state", "border_color"], "#a1a1aa"],
        ],
        // "zoom" must be the direct input to a top-level "interpolate" expression, so the
        // hover/feature-state "case" logic is pushed into the per-stop output instead of
        // wrapping it — the hovered branch is identical at both stops, so it interpolates
        // to a constant and hover highlighting stays full-strength at every zoom level.
        "line-width": [
          "interpolate", ["linear"], ["zoom"],
          9, ["case",
            ["boolean", ["feature-state", "hover"], false],
            ["+", ["coalesce", ["feature-state", "border_width"], 2.0], 2.5],
            ["*", ["coalesce", ["feature-state", "border_width"], 2.0], 0.5],
          ],
          15, ["case",
            ["boolean", ["feature-state", "hover"], false],
            ["+", ["coalesce", ["feature-state", "border_width"], 2.0], 2.5],
            ["coalesce", ["feature-state", "border_width"], 2.0],
          ],
        ],
        // Fade non-hovered borders out at far-out zoom levels, where dozens of
        // overlapping borders make the basemap hard to read; sharpen back up
        // as the user zooms into individual zip codes.
        "line-opacity": [
          "interpolate", ["linear"], ["zoom"],
          9, ["case",
            ["boolean", ["feature-state", "hover"], false],
            ["coalesce", ["feature-state", "border_opacity"], 0.85],
            ["*", ["coalesce", ["feature-state", "border_opacity"], 0.85], 0.35],
          ],
          15, ["case",
            ["boolean", ["feature-state", "hover"], false],
            ["coalesce", ["feature-state", "border_opacity"], 0.85],
            ["coalesce", ["feature-state", "border_opacity"], 0.85],
          ],
        ],
      },
    });

    m.addLayer({
      id: "zip-stats-fill",
      type: "fill",
      source: "territory",
      "source-layer": "territories",
      layout: { visibility: layerToggleRef.current.showZipStats ? "visible" : "none" },
      paint: {
        // Effectively invisible — exists only to give hover/click a full-polygon hit
        // area instead of the few-pixel-wide tolerance around zip-stats-outline's line.
        "fill-color": "#38bdf8",
        "fill-opacity": 0.01,
      },
    });

    // Plain static outline — a points-earned glow/thickness encoding was tried here
    // and pulled for cost/benefit (the line-blur glow layer was expensive to render
    // across ~200 simultaneous zip borders for a minor visual upgrade); revisit later
    // with a cheaper encoding (e.g. fill-color intensity) if this gets picked back up.
    m.addLayer({
      id: "zip-stats-outline",
      type: "line",
      source: "territory",
      "source-layer": "territories",
      layout: { visibility: layerToggleRef.current.showZipStats ? "visible" : "none" },
      paint: {
        "line-color": "#38bdf8",
        "line-width": ["interpolate", ["linear"], ["zoom"], 9, 1, 13, 2.5],
        "line-opacity": ["interpolate", ["linear"], ["zoom"], 9, 0.45, 13, 1],
      },
    });

    m.addLayer({
      id: "territory-hover",
      type: "fill",
      source: "territory",
      "source-layer": "territories",
      paint: {
        "fill-color": "#fde047",
        "fill-opacity": [
          "case",
          ["boolean", ["feature-state", "hover"], false],
          0.52,
          0,
        ],
      },
    });

    m.addLayer({
      id: "territory-event-highlight",
      type: "line",
      source: "territory",
      "source-layer": "territories",
      paint: {
        "line-color": "#f97316",
        "line-width": 3,
        "line-opacity": [
          "case",
          ["any",
            ["boolean", ["feature-state", "event_highlight_hotspot"], false],
            ["boolean", ["feature-state", "event_highlight_map"], false],
          ],
          0.95,
          0,
        ],
        "line-dasharray": [2, 1.5],
      },
    });

    m.addLayer({
      id: "territory-picker-fill",
      type: "fill",
      source: "territory",
      "source-layer": "territories",
      paint: {
        "fill-color": "#f59e0b",
        "fill-opacity": [
          "case",
          ["boolean", ["feature-state", "picker_selected"], false],
          0.55,
          0,
        ],
      },
    });

    m.addLayer({
      id: "territory-picker-highlight",
      type: "line",
      source: "territory",
      "source-layer": "territories",
      paint: {
        "line-color": "#f59e0b",
        "line-width": 3,
        "line-opacity": [
          "case",
          ["boolean", ["feature-state", "picker_selected"], false],
          0.95,
          0,
        ],
      },
    });

    const addDotLayer = () => {
      m.addLayer({
        id: "contribution-dots-halo",
        type: "circle",
        source: "contribution-pts",
        filter: ["==", ["get", "is_group_event"], true],
        paint: {
          "circle-radius": 11,
          "circle-color": "#38bdf8",
          "circle-opacity": 0.55,
          "circle-stroke-width": 1.5,
          "circle-stroke-color": "#38bdf8",
          "circle-stroke-opacity": 0.9,
        },
      });
      m.addLayer({
        id: "contribution-dots",
        type: "circle",
        source: "contribution-pts",
        paint: {
          "circle-radius": 6,
          "circle-color": "#22c55e",
          "circle-opacity": 0.9,
          "circle-stroke-width": 1.5,
          "circle-stroke-color": "#fff",
          "circle-stroke-opacity": 0.7,
        },
      });
      // Invisible, larger-radius layer stacked on top purely for hit testing — MapLibre's
      // circle hit test is exact against circle-radius, and the 6px visual dot above is far
      // below a usable mobile tap target. Event listeners bind to this layer, not the visual
      // one, so taps near a dot (not just dead-on) still register.
      m.addLayer({
        id: "contribution-dots-hit",
        type: "circle",
        source: "contribution-pts",
        paint: {
          "circle-radius": 16,
          "circle-opacity": 0,
        },
      });
    };

    if (contributionFeaturesRef.current.length > 0) {
      m.addSource("contribution-pts", {
        type: "geojson",
        data: { type: "FeatureCollection", features: contributionFeaturesRef.current },
      });
      addDotLayer();
    } else {
      try {
        const res = await fetch(
          `${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/contributions/${campaign.id}/locations`,
        );
        if (res.ok) {
          const locations = (await res.json()) as ContributionPoint[];
          const features = locations.map((loc) => ({
            type: "Feature" as const,
            geometry: { type: "Point" as const, coordinates: [loc.longitude, loc.latitude] },
            properties: {
              value: loc.value ?? 1,
              submitted_at: loc.submitted_at ?? "",
              is_group_event: loc.is_group_event ?? false,
              cleanup_event_id: loc.cleanup_event_id ?? "",
              contributor_name: loc.contributor_name ?? "",
              id: loc.id,
              photo_url: loc.photo_url ?? "",
            },
          }));
          contributionFeaturesRef.current = features;
          m.addSource("contribution-pts", {
            type: "geojson",
            data: { type: "FeatureCollection", features },
          });
          addDotLayer();
        }
      } catch {
        // contribution dots are non-critical
      }
    }

    if (isChoropleth) {
      const applyColors = () => {
        initializeChoroplethColors(m);
        applyClaimsAsFeatureState(m, claimsRef.current, claimLabelsRef.current, true);
      };
      // Poll on each idle until querySourceFeatures returns features (tiles are in the
      // render buffer). Both "idle before tiles start" and "isSourceLoaded fires early
      // on metadata" cause the one-shot approaches to consume their listener with an
      // empty feature set. Polling self-removes on first success.
      const tryApplyColors = () => {
        const features = m.querySourceFeatures("territory", { sourceLayer: "territories" });
        if (features.length > 0) {
          m.off("idle", tryApplyColors as unknown as Parameters<typeof m.on>[1]);
          applyColors();
        }
      };
      m.on("idle", tryApplyColors as unknown as Parameters<typeof m.on>[1]);
      // Re-apply when user pans/zooms new tiles into view; registered once, survives style swaps
      if (!choroplethListenerRef.current) {
        choroplethListenerRef.current = true;
        m.on("moveend", () => m.once("idle", applyColors));
      }
    } else {
      applyClaimsAsFeatureState(m, claimsRef.current, claimLabelsRef.current);
    }
    applyEventAreaHighlights(m, activeEventsRef.current, eventGeoUnitIdsRef.current);
    // Re-apply when user pans/zooms new tiles into view; registered once, survives style swaps
    if (!eventHighlightListenerRef.current) {
      eventHighlightListenerRef.current = true;
      m.on("moveend", () =>
        m.once("idle", () =>
          applyEventAreaHighlights(m, activeEventsRef.current, eventGeoUnitIdsRef.current),
        ),
      );
    }
    if (!eventMarkerZoomListenerRef.current) {
      eventMarkerZoomListenerRef.current = true;
      m.on("zoom", () => {
        const scale = getEventMarkerScale(m.getZoom());
        eventMarkerScaleElsRef.current.forEach((wrapperEl) => {
          wrapperEl.style.transform = `scale(${scale})`;
        });
      });
    }
    if (!businessMarkerZoomListenerRef.current) {
      businessMarkerZoomListenerRef.current = true;
      m.on("zoom", () => {
        const scale = getBusinessMarkerScale(m.getZoom());
        businessMarkerScaleElsRef.current.forEach((wrapperEl) => {
          wrapperEl.style.transform = `scale(${scale})`;
        });
      });
    }
    if (!routePhotoMarkerZoomListenerRef.current) {
      routePhotoMarkerZoomListenerRef.current = true;
      m.on("zoom", () => {
        const scale = getRoutePhotoMarkerScale(m.getZoom());
        routePhotoMarkerScaleElsRef.current.forEach((wrapperEl) => {
          wrapperEl.style.transform = `scale(${scale})`;
        });
      });
    }
    m.addSource("report-radius", {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
    });
    m.addLayer({
      id: "report-radius-fill",
      type: "fill",
      source: "report-radius",
      paint: {
        "fill-color": ["match", ["get", "status"], ["scheduled", "in_progress"], "#a855f7", "#f97316"],
        "fill-opacity": 0.08,
      },
    });
    m.addLayer({
      id: "report-radius-line",
      type: "line",
      source: "report-radius",
      paint: {
        "line-color": ["match", ["get", "status"], ["scheduled", "in_progress"], "#9333ea", "#ea580c"],
        "line-width": 1.5,
        "line-opacity": 0.65,
      },
    });

    m.addSource("cleanup-event-radius", {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
    });
    m.addLayer({
      id: "cleanup-event-radius-fill",
      type: "fill",
      source: "cleanup-event-radius",
      paint: {
        "fill-color": "#38bdf8",
        "fill-opacity": 0.08,
      },
    });
    m.addLayer({
      id: "cleanup-event-radius-line",
      type: "line",
      source: "cleanup-event-radius",
      paint: {
        "line-color": "#38bdf8",
        "line-width": 1.5,
        "line-opacity": 0.65,
      },
    });

    m.addSource("report-points", {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
    });
    m.addLayer({
      id: "report-dots",
      type: "circle",
      source: "report-points",
      layout: {
        // Bigger piles draw on top.
        "circle-sort-key": ["match", ["get", "severity"], "low", 1, "high", 3, 2],
      },
      paint: {
        // Fill shows status, size shows severity.
        "circle-radius": [
          "match",
          ["get", "severity"],
          "low", REPORT_DOT_RADIUS.low,
          "high", REPORT_DOT_RADIUS.high,
          REPORT_DOT_RADIUS.medium,
        ],
        "circle-color": ["match", ["get", "status"], ["scheduled", "in_progress"], "#a855f7", "#f97316"],
        "circle-opacity": 0.9,
        "circle-stroke-width": 1.5,
        "circle-stroke-color": ["match", ["get", "status"], ["scheduled", "in_progress"], "#9333ea", "#ea580c"],
      },
    });
    // See contribution-dots-hit above — same enlarged invisible hit target for mobile tapping.
    m.addLayer({
      id: "report-dots-hit",
      type: "circle",
      source: "report-points",
      paint: {
        "circle-radius": 16,
        "circle-opacity": 0,
      },
    });

    m.addSource("bonus-spot-radius", {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
    });
    m.addLayer({
      id: "bonus-spot-radius-fill",
      type: "fill",
      source: "bonus-spot-radius",
      paint: {
        // Deliberately a dark amber/brown, not the lighter orange used by partner
        // radius-of-influence circles nearby -- those were blending together visually.
        "fill-color": "#78350f",
        "fill-opacity": 0.28,
      },
    });
    m.addLayer({
      id: "bonus-spot-radius-line",
      type: "line",
      source: "bonus-spot-radius",
      paint: {
        "line-color": "#f59e0b",
        "line-width": 3,
        "line-opacity": 0.95,
        "line-dasharray": [2, 1],
      },
    });

    m.addSource("route-picker", {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
    });
    m.addLayer({
      id: "route-picker-line",
      type: "line",
      source: "route-picker",
      filter: ["==", ["geometry-type"], "LineString"],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": "#f59e0b",
        "line-width": 4,
        "line-dasharray": [0.5, 1.5],
      },
    });
    m.addLayer({
      id: "route-picker-vertices",
      type: "circle",
      source: "route-picker",
      filter: ["==", ["geometry-type"], "Point"],
      paint: {
        "circle-radius": ["case", ["==", ["get", "start"], true], 10, 6],
        "circle-color": ["case", ["==", ["get", "start"], true], "#10b981", "#f59e0b"],
        "circle-stroke-width": 2,
        "circle-stroke-color": "#451a03",
      },
    });

    // In-progress Track Route session, shown live on the main map while the Log
    // Cleanup modal is closed. Emerald (not amber/cyan, both already used by
    // cleanup-routes-line above) so an active session reads as distinct from any
    // already-submitted route, with a pulsing head marker at the current position.
    m.addSource("live-tracking", {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
    });
    m.addLayer({
      id: "live-tracking-casing",
      type: "line",
      source: "live-tracking",
      filter: ["==", ["geometry-type"], "LineString"],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": "#ffffff", "line-width": 6, "line-opacity": 0.85 },
    });
    m.addLayer({
      id: "live-tracking-line",
      type: "line",
      source: "live-tracking",
      filter: ["==", ["geometry-type"], "LineString"],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": "#10b981", "line-width": 4, "line-dasharray": [0.2, 1.5] },
    });
    m.addLayer({
      id: "live-tracking-head",
      type: "circle",
      source: "live-tracking",
      filter: ["==", ["geometry-type"], "Point"],
      paint: {
        "circle-radius": 7,
        "circle-color": "#10b981",
        "circle-stroke-width": 2,
        "circle-stroke-color": "#ffffff",
      },
    });

    m.addSource("cleanup-routes", {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
      lineMetrics: true, // required by the comet's line-gradient (routeArrows.ts)
    });
    // One Point per non-past route start, for the subtle pulsing start ring.
    m.addSource("cleanup-routes-start", {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
    });
    // True geodesic buffer polygon (server-computed via ST_Buffer) around event routes'
    // check-in corridor — same fill/line styling as cleanup-event-radius-fill/-line, giving
    // route events the equivalent of a point event's proximity circle. Added before the
    // line/casing layers so the route itself stays legible on top of the buffer.
    m.addSource("cleanup-routes-buffer", {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
    });
    m.addLayer({
      id: "cleanup-routes-buffer-fill",
      type: "fill",
      source: "cleanup-routes-buffer",
      paint: { "fill-color": ["coalesce", ["get", "color"], "#38bdf8"], "fill-opacity": 0.08 },
    });
    m.addLayer({
      id: "cleanup-routes-buffer-line",
      type: "line",
      source: "cleanup-routes-buffer",
      paint: { "line-color": ["coalesce", ["get", "color"], "#38bdf8"], "line-width": 1.5, "line-opacity": 0.65 },
    });
    // Solid cyan + white casing (matches the route-picker/detail-page brand color) —
    // deliberately not pink/magenta/dashed, since several basemap styles already render
    // dashed magenta trail lines that a dashed pink route layer was getting lost against.
    m.addLayer({
      id: "cleanup-routes-casing",
      type: "line",
      source: "cleanup-routes",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": "#ffffff",
        "line-width": ["interpolate", ["linear"], ["zoom"], 10, 4, 16, 8],
        "line-opacity": ["case", ["get", "is_past"], 0.45, 0.9],
      },
    });
    m.addLayer({
      id: "cleanup-routes-line",
      type: "line",
      source: "cleanup-routes",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        // Group-event (pre-planned) routes render blue, matching the event marker
        // palette; individual/group ad-hoc routes render amber — a genuinely
        // different hue (not another blue/cyan shade) so the two categories are
        // tellable apart at a glance. A past event's route greys out, mirroring
        // the point-marker treatment for a past event (is_past never true for
        // ad-hoc, non-event routes, which don't expire). A split event's routes
        // each use their own color, matching the event page.
        "line-color": ["case", ["has", "color"], ["get", "color"], ["get", "is_past"], "#71717a", ["get", "is_event"], "#0284c7", "#f59e0b"],
        "line-width": ["interpolate", ["linear"], ["zoom"], 10, 2, 16, 5],
        "line-opacity": ["case", ["get", "is_past"], 0.55, 1],
      },
    });
    // Breathing glow, comet runner, "▶" arrows and start ring; shared with RoutePreviewMap
    // (routeArrows.ts). Past events' routes stay static.
    addRouteArrowLayers(m, {
      source: "cleanup-routes",
      prefix: "cleanup-routes",
      textColor: ["case", ["has", "color"], ["get", "arrow_color"], ["get", "is_event"], "#0c4a6e", "#78350f"],
      haloColor: "#ecfeff",
      glowColor: ["case", ["has", "color"], ["get", "glow_color"], ["get", "is_past"], "#71717a", ["get", "is_event"], "#38bdf8", "#fbbf24"],
      glowBefore: "cleanup-routes-casing",
      pastAware: true,
      opacity: ["case", ["get", "is_past"], 0.5, 1],
      startSource: "cleanup-routes-start",
    });

    applyLayerVisibility(m, layerToggleRef.current);

    updateEventMarkers(activeEventsRef.current);
    updateBusinessMarkers(partnerBusinessesRef.current);
    updateCleanupEventMarkers(cleanupEventsRef.current, cleanupRoutesRef.current);
    updateReportMarkers(problemReportsRef.current?.reports ?? []);
    updateCleanupRoutesLayer(cleanupRoutesRef.current, cleanupEventsRef.current);
    updateCleanupRouteMarkers(cleanupRoutesRef.current, cleanupEventsRef.current);
    updateBonusSpotMarkers(bonusSpotsRef.current);
    updateLiveTrackingLayer(liveTrackingCoordsRef.current);
  }, [campaign.id, isCollage, isChoropleth, isHeatmap, isHexBloom, refreshHexBloom, updateEventMarkers, updateBusinessMarkers, updateCleanupEventMarkers, updateReportMarkers, updateCleanupRoutesLayer, updateCleanupRouteMarkers, updateBonusSpotMarkers, updateLiveTrackingLayer]); // eslint-disable-line react-hooks/exhaustive-deps

  // Legend layer-visibility toggles: re-apply to the live map whenever any toggle
  // changes, and keep layerToggleRef in sync so setupCustomLayers (initial load +
  // every style swap, which wipes and re-adds all layers) can re-apply them too.
  useEffect(() => {
    layerToggleRef.current = {
      showUnclaimedTerritory,
      showGroupTerritory,
      showIndividualTerritory,
      showCleanupDots,
      showGroupEventDots,
      showReports,
      showHotspots,
      showEventRadius,
      showGroupRoutes,
      showAdhocRoutes,
      showGroupEvents,
      showMapEvents,
      showPartners,
      showBonusSpots,
      showZipStats,
      showNeighborhoodStats,
      showBoroughStats,
      showCityStats,
      showPhiladelphiaNeighborhoodStats,
      showChicagoNeighborhoodStats,
      showLaNeighborhoodStats,
    };
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(LEGEND_TOGGLE_STORAGE_KEY, JSON.stringify(layerToggleRef.current));
      } catch {
        // ignore (private-browsing / storage-full)
      }
    }
    const m = map.current;
    if (!m || !mapReadyRef.current) return;
    applyLayerVisibility(m, layerToggleRef.current);
    eventMarkersRef.current.forEach((marker, i) => {
      const isHotspot = eventMarkerIsHotspotRef.current[i];
      marker.getElement().style.display =
        (isHotspot ? !showHotspots : !showMapEvents) ? "none" : "";
    });
    businessMarkersRef.current.forEach((marker) => {
      marker.getElement().style.display = showPartners ? "" : "none";
    });
    bonusSpotMarkersRef.current.forEach((marker) => {
      marker.getElement().style.display = showBonusSpots ? "" : "none";
    });
    cleanupEventMarkersRef.current.forEach((marker) => {
      marker.getElement().style.display = showGroupEvents ? "" : "none";
    });
    cleanupEventDateLabelsRef.current.forEach((marker) => {
      marker.getElement().style.display = showGroupEvents ? "" : "none";
    });
    cleanupRouteDateLabelsRef.current.forEach((marker) => {
      marker.getElement().style.display = showGroupEvents ? "" : "none";
    });
    cleanupRouteMarkersRef.current.forEach((marker, i) => {
      const isEvent = cleanupRouteMarkerIsEventRef.current[i];
      const visible = isEvent ? showGroupEvents : showAdhocRoutes;
      marker.getElement().style.display = visible ? "" : "none";
    });
    routePhotoMarkersRef.current.forEach((marker, i) => {
      const isEvent = routePhotoMarkerIsEventRef.current[i];
      const visible = isEvent ? showGroupEvents : showAdhocRoutes;
      marker.getElement().style.display = visible ? "" : "none";
    });
  }, [
    showUnclaimedTerritory,
    showGroupTerritory,
    showIndividualTerritory,
    showCleanupDots,
    showGroupEventDots,
    showReports,
    showHotspots,
    showEventRadius,
    showGroupRoutes,
    showAdhocRoutes,
    showGroupEvents,
    showMapEvents,
    showPartners,
    showBonusSpots,
    showZipStats,
    showNeighborhoodStats,
    showBoroughStats,
    showCityStats,
    showPhiladelphiaNeighborhoodStats,
    showChicagoNeighborhoodStats,
    showLaNeighborhoodStats,
  ]);

  // Style switcher — setStyle wipes sources/layers; re-add them on style.load
  useEffect(() => {
    if (!map.current || !mapReadyRef.current) return;
    setTilesLoading(true);
    map.current.once("style.load", () => {
      setupCustomLayers();
      if (map.current) whenMapSettled(map.current, () => setTilesLoading(false));
    });
    map.current.setStyle(styleUrl(activeStyle));
  }, [activeStyle, setupCustomLayers]);

  // NYC neighborhoods overlay toggle
  useEffect(() => {
    const m = map.current;
    if (!m || !mapReadyRef.current) return;
    const visibility = nycNeighborhoodsVisible ? "visible" : "none";
    if (m.getLayer("nyc-neighborhoods-fill")) {
      m.setLayoutProperty("nyc-neighborhoods-fill", "visibility", visibility);
    }
    if (m.getLayer("nyc-neighborhoods-border")) {
      m.setLayoutProperty("nyc-neighborhoods-border", "visibility", visibility);
    }
  }, [nycNeighborhoodsVisible]);

  // Map initialization
  useEffect(() => {
    if (!mapContainer.current || map.current) return;

    const hoverDiv = document.createElement("div");
    hoverDiv.style.cssText =
      "position:fixed;display:none;pointer-events:none;z-index:9999;" +
      "background:var(--color-zinc-900);border:1px solid var(--color-zinc-700);border-radius:8px;" +
      "padding:10px 12px;color:var(--color-zinc-100);box-shadow:var(--elev-3);" +
      "min-width:130px;max-width:200px;font-family:inherit";
    document.body.appendChild(hoverDiv);
    hoverDivRef.current = hoverDiv;

    const tileUrl = `${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/tiles/${campaign.id}/{z}/{x}/{y}.mvt`;
    void tileUrl; // consumed inside setupCustomLayers

    // Matches the "sm" Tailwind breakpoint used for the rest of the mobile-specific
    // chrome in this component (see the `sm:hidden` overlays below).
    const isMobileViewport = window.innerWidth < 640;

    // Live (not snapshotted) touch-input check for hover-tooltip gating below. Unlike
    // isMobileViewport above (captured once at map-init time, fine for one-time layout
    // decisions), this is re-evaluated on every hover event because a stale width
    // snapshot can be wrong by the time a user actually taps — e.g. mobile browser
    // chrome/toolbars still settling, or a tablet/foldable wider than 640px that's still
    // touch-primary. pointer:coarse directly detects "this input is a touch tap, not a
    // mouse hover" regardless of viewport width.
    const isTouchViewport = () =>
      window.matchMedia?.("(pointer: coarse)").matches || window.innerWidth < 640;

    const initialBounds: maplibregl.LngLatBoundsLike = isHexBloom
      ? (isMobileViewport ? WORLD_BOUNDS : NORTH_AMERICA_EUROPE_BOUNDS)
      : isHeatmap
        ? WORLD_BOUNDS
        : (campaign.geo_unit?.includes("uk_postcode_district") ?? false) && isLikelyUK()
          ? UK_BOUNDS
          : CONTINENTAL_US_BOUNDS;
    // Extra bottom padding on mobile keeps the fitted bounds clear of the floating
    // stats/event chip and zoom-control overlays anchored near the bottom of the
    // screen there (see the `absolute bottom-*` overlays below). Hex Bloom campaigns
    // also float a "World Bloom" widget (plus timed-event chips) over the map's
    // top-left corner (see CampaignPageClient's `absolute top-4 left-4` overlay) —
    // extra top/left padding there keeps the world-wide starting extent (and North
    // America specifically) from being hidden behind it.
    const initialFitPadding = isMobileViewport
      ? { top: isHexBloom ? 130 : 20, bottom: 90, left: isHexBloom ? 100 : 20, right: 20 }
      : { top: 20, bottom: 20, left: 20, right: 20 };

    map.current = new maplibregl.Map({
      container: mapContainer.current,
      style: styleUrl("outdoor"),
      bounds: initialBounds,
      fitBoundsOptions: { padding: initialFitPadding },
      attributionControl: false,
    });

    // The initial `bounds` fit above runs synchronously against whatever size the
    // container reports at construction time. On mobile that's occasionally a stale/
    // pre-layout size (address-bar chrome, font-driven reflow, etc.), which locks in
    // the wrong zoom — the later ResizeObserver-driven `.resize()` call below just
    // re-renders at that same wrong zoom rather than recomputing it. Re-fitting once
    // the style/tiles have actually loaded guarantees the fit runs against the real,
    // settled container size.
    map.current.once("load", () => {
      map.current?.fitBounds(initialBounds, { padding: initialFitPadding, animate: false });
    });

    map.current.addControl(new maplibregl.NavigationControl(), "top-right");
    if (navigator.geolocation) {
      // The map's GeolocateControl is the single geolocation source for the whole app —
      // it owns the one continuous watchPosition() (trackUserLocation: true) and every
      // other consumer (cleanup/report submission, the custom location marker below)
      // reads off its 'geolocate'/'error' events instead of making their own competing
      // getCurrentPosition()/watchPosition() calls. showUserLocation is off because we
      // draw our own pulsing marker from the userLocation prop rather than the control's
      // built-in dot.
      const control = new maplibregl.GeolocateControl({
        positionOptions: { enableHighAccuracy: true },
        trackUserLocation: true,
        showUserLocation: false,
        fitBoundsOptions: { maxZoom: 14 },
      });
      geolocateControlRef.current = control;
      // trigger() toggles: calling it while already tracking (or sitting in an
      // error state) turns tracking OFF instead of refreshing. hasFixRef tracks
      // whether we're currently receiving live fixes so the exposed
      // requestLocation() (called from ContributionPanel) only calls trigger()
      // when it's actually safe to do so (control is OFF), matching what a real
      // button click would do instead of silently disabling tracking. When a fix
      // is already active we re-emit the last known position instead of just
      // returning true — callers can have their own copy of the coords cleared
      // out from under them (e.g. the pin picker resets userLocation to hide the
      // GPS marker while a manual pin is shown), and the underlying watchPosition
      // may not produce another update for a long time on a stationary device, so
      // silently no-op'ing here left them waiting for a fix that already exists.
      const hasFixRef = { current: false };
      const lastPositionRef = { current: null as { latitude: number; longitude: number } | null };
      // Tracks whether we still owe the map an initial fly-to-user-location. Set to
      // false as soon as it's used (or superseded by a real user gesture), so later
      // watchPosition updates as the user moves around don't keep re-centering on them.
      // Starts false when a focusCoords deep link is present (e.g. "Show on map" from a
      // partner business page) — otherwise the geolocate fix arriving shortly after the
      // deep-link flyTo would immediately re-center on the user's real location instead,
      // reading as an unwanted "zoom in then back out" right after the map loads.
      const autoFlyPendingRef = { current: !focusCoords };
      const restoredFocusRef = { current: false };
      // dragstart/zoomstart also fire for our own programmatic initial-bounds fitBounds
      // call above, so only count gestures that carry an originalEvent (i.e. actually
      // came from the mouse/touch/wheel) as real user interaction.
      let userInteracted = false;
      const markInteracted = (e: { originalEvent?: unknown }) => {
        if (e.originalEvent) userInteracted = true;
      };
      map.current.on("dragstart", markInteracted);
      map.current.on("zoomstart", markInteracted);
      control.on("geolocate", (e) => {
        hasFixRef.current = true;
        const pos = e as GeolocationPosition;
        lastPositionRef.current = { latitude: pos.coords.latitude, longitude: pos.coords.longitude };
        onUserLocationChangeRef.current?.(lastPositionRef.current);
        if (autoFlyPendingRef.current && !userInteracted) {
          autoFlyPendingRef.current = false;
          map.current?.flyTo({ center: [pos.coords.longitude, pos.coords.latitude], zoom: 14, duration: 1000 });
        } else if (focusCoords && !restoredFocusRef.current && !userInteracted) {
          // The control itself recenters on its first fix (started by ContributionPanel or
          // similar), which yanks a restored/deep-linked view to the user's location.
          // Put the camera back once, right after that first fix.
          restoredFocusRef.current = true;
          const m = map.current;
          setTimeout(() => {
            if (userInteracted) return;
            m?.stop();
            m?.jumpTo({ center: [focusCoords.longitude, focusCoords.latitude], zoom: focusCoords.zoom ?? 15 });
          }, 0);
        }
      });
      control.on("error", (e) => {
        hasFixRef.current = false;
        const err = e as GeolocationPositionError;
        onUserLocationErrorRef.current?.(err.code);
      });
      map.current.addControl(control, "top-right");
      const geoMap = map.current;
      geolocateLockReleasers.set(geoMap, () => {
        const c = control as unknown as { _watchState: string; _geolocateButton?: HTMLElement };
        if (c._watchState !== "ACTIVE_LOCK") return;
        c._watchState = "BACKGROUND";
        c._geolocateButton?.classList.remove("maplibregl-ctrl-geolocate-active");
        c._geolocateButton?.classList.add("maplibregl-ctrl-geolocate-background");
      });
      // trigger() toggles tracking on/off, so every caller that wants tracking
      // *started* (as opposed to explicitly re-clicked) must funnel through this
      // single startedRef-guarded helper. Without it, our own auto-locate-on-mount
      // call below and ContributionPanel's independent gps.capture()-on-mount calls
      // (which reach this control via the onGeolocateTrigger callback) can each call
      // control.trigger() once, and the second call flips tracking back OFF instead
      // of doing anything useful — silently killing geolocation before a fix ever
      // arrives.
      const startedRef = { current: false };
      const startTracking = () => {
        if (startedRef.current) return true;
        startedRef.current = true;
        return control.trigger();
      };
      onGeolocateTrigger?.(() => {
        if (hasFixRef.current) {
          if (lastPositionRef.current) onUserLocationChangeRef.current?.(lastPositionRef.current);
          return true;
        }
        return startTracking();
      });

      // Default the initial view to the user's location rather than the generic
      // continent-wide fit, once they grant permission. Skipped when a focusCoords deep
      // link is present (e.g. "Show on map" from a partner business page) — GeolocateControl
      // recenters the camera itself on its first fix (_updateCamera/fitBounds, unconditional
      // on trigger source, not just real button clicks as previously assumed here), so
      // auto-starting tracking on mount would yank the map away from the deep-linked
      // location moments after the flyToFocus finished, reading as an unwanted "zoom in
      // then back out". Tracking can still be started later via onGeolocateTrigger (e.g.
      // when the user opens ContributionPanel to log a cleanup).
      // Deferred to "load": GeolocateControl finishes its own internal setup
      // (checkGeolocationSupport(), which sets a private _setup flag) asynchronously
      // after addControl() returns, and trigger() is a no-op with a console warning
      // ("Geolocate control triggered before added to a map") if called before that
      // resolves. "load" (style + tiles fetched) reliably comes after it.
      map.current.once("load", () => {
        if (!focusCoords) startTracking();
      });
    }
    map.current.addControl(
      new FitExtentControl(() => {
        const byCategory = dataBoundsByCategoryRef.current;
        if (!byCategory) return dataBoundsRef.current;

        // Only zoom to the categories whose layers are currently toggled on. If every
        // relevant layer is off, fall back to the full data extent rather than fitting
        // to nothing.
        let categories = dataBboxCategoriesForToggles(layerToggleRef.current);
        if (categories.length === 0) categories = Object.keys(byCategory);

        const bounds = new maplibregl.LngLatBounds();
        let any = false;
        for (const category of categories) {
          const b = byCategory[category];
          if (!b) continue;
          bounds.extend([b[0], b[1]]);
          bounds.extend([b[2], b[3]]);
          any = true;
        }
        return any ? bounds : dataBoundsRef.current;
      }),
      "top-right",
    );
    map.current.addControl(
      new ZoomToRegionControl(CONTINENTAL_US_BOUNDS, US_FLAG_SVG, "Zoom to US"),
      "top-right",
    );
    map.current.addControl(
      new ZoomToRegionControl(UK_BOUNDS, UK_FLAG_SVG, "Zoom to UK"),
      "top-right",
    );
    map.current.addControl(new MultiCityZoomControl(), "top-right");
    map.current.addControl(
      // Standard bottom-right placement — the custom Layers button (see the
      // `bottom-12 right-4` overlay below) is bumped up above this control's
      // height so the two no longer overlap.
      new maplibregl.AttributionControl({ compact: true }),
      "bottom-right",
    );
    // MapLibre force-opens compact attribution on narrow containers, leaving the full
    // credit strip running under the bottom-left buttons. Start it collapsed to the (i)
    // icon; tapping the icon still toggles the full credit text.
    // Runs on first idle because the control stays "attrib-empty" (not yet compact) until
    // the basemap sources report their credits.
    // Keeps re-collapsing on every idle (MapLibre re-opens it on resize/style/source
    // changes) until the user taps the (i) icon themselves.
    let attribTouched = false;
    const collapseAttrib = () => {
      if (attribTouched) return;
      const el = map.current?.getContainer().querySelector(".maplibregl-ctrl-attrib");
      el?.removeAttribute("open");
      el?.classList.remove("maplibregl-compact-show");
    };
    map.current
      .getContainer()
      .querySelector(".maplibregl-ctrl-attrib-button")
      ?.addEventListener("click", () => {
        attribTouched = true;
        // Runs after the native <details> toggle so `open` reflects the new state.
        setTimeout(() => {
          const el = map.current?.getContainer().querySelector(".maplibregl-ctrl-attrib");
          if (!el) return;
          if (el.hasAttribute("open")) el.setAttribute("data-user-open", "");
          else el.removeAttribute("data-user-open");
        }, 0);
      });
    collapseAttrib();
    map.current.on("idle", collapseAttrib);

    const ro = new ResizeObserver(() => map.current?.resize());
    ro.observe(mapContainer.current);

    // UK_BOUNDS is a simple lng/lat box (no wraparound/dateline concerns for this
    // region), so a plain rectangle containment check against the map's current
    // center is enough to decide US vs UK labeling as the viewport moves.
    const ukBoundsBox = UK_BOUNDS as [[number, number], [number, number]];
    const updateIsUkViewport = () => {
      const c = map.current?.getCenter();
      if (!c) return;
      setIsUkViewport(
        c.lng >= ukBoundsBox[0][0] && c.lng <= ukBoundsBox[1][0] &&
        c.lat >= ukBoundsBox[0][1] && c.lat <= ukBoundsBox[1][1],
      );
    };
    updateIsUkViewport();
    map.current.on("moveend", updateIsUkViewport);

    // Continuously remember where the user last left the map, keyed by campaign slug, so
    // "back to campaign" links can pass it back as a focusCoords-style deep link
    // (?lat&lng&zoom) instead of re-fitting the default bounds. See src/lib/mapPosition.ts.
    const persistPosition = () => {
      const m = map.current;
      if (!m) return;
      const c = m.getCenter();
      saveMapPosition(campaign.slug, { lat: c.lat, lng: c.lng, zoom: m.getZoom() });
    };
    map.current.on("moveend", persistPosition);

    // Watch "idle" only once per load/style-swap rather than for the map's whole
    // lifetime — the report-radius pulse animation repaints continuously, which
    // would otherwise keep the map perpetually "busy" and the spinner stuck on.
    whenMapSettled(map.current, () => setTilesLoading(false));

    map.current.on("load", async () => {
      if (!map.current) return;
      mapReadyRef.current = true;
      await setupCustomLayers();

      // Event listeners are registered once here and persist through style swaps.
      map.current.on("mouseenter", "contribution-dots-hit", () => {
        if (map.current) map.current.getCanvas().style.cursor = "pointer";
      });
      map.current.on("mousemove", "contribution-dots-hit", (e) => {
        // Touch taps synthesize a mousemove without a matching mouseleave, so this tooltip
        // would stick open on top of whatever the tap's click handler opens (see the
        // territory-fill hover handler below for the same issue).
        if (isTouchViewport() || pinPickerActiveRef.current || !e.features?.[0]) return;
        const props = e.features[0].properties as {
          value?: number;
          submitted_at?: string;
          cleanup_event_id?: string;
          contributor_name?: string;
          photo_url?: string;
        };
        const date = props.submitted_at
          ? new Date(props.submitted_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })
          : "";
        const name = props.contributor_name || "Anonymous";
        // A group event's total gets split into one contribution row per participant, each
        // logged at the same event, so a single dot's own value is just that person's share.
        // Sum every dot sharing this cleanup_event_id (already loaded, no extra lookup) to
        // show the event's total instead of one participant's slice of it.
        const displayValue = props.cleanup_event_id
          ? contributionFeaturesRef.current.reduce((sum, f) => {
            const p = f.properties as { value?: number; cleanup_event_id?: string } | null;
            return p && p.cleanup_event_id === props.cleanup_event_id ? sum + (p.value ?? 0) : sum;
          }, 0)
          : (props.value ?? 1);
        hoverDiv.style.display = "block";
        hoverDiv.style.left = `${e.originalEvent.clientX + 14}px`;
        hoverDiv.style.top = `${e.originalEvent.clientY - 10}px`;
        hoverDiv.innerHTML =
          `<div>` +
          `<span style="font-size:13px">🗑️</span>` +
          `<span style="font-weight:600;font-size:12px;color:#f4f4f5;margin-left:6px">${displayValue} pt${displayValue !== 1 ? "s" : ""}${props.cleanup_event_id ? " total" : ""}</span>` +
          (date ? `<span style="color:#71717a;font-size:11px;margin-left:6px">${date}</span>` : "") +
          `</div>` +
          `<div style="color:#a1a1aa;font-size:11px;margin-top:2px">by ${name}</div>` +
          (props.photo_url ? `<div style="color:#71717a;font-size:10px;margin-top:4px">📷 Click for photo</div>` : "");
      });
      map.current.on("mouseleave", "contribution-dots-hit", () => {
        if (map.current) map.current.getCanvas().style.cursor = "";
        hoverDiv.style.display = "none";
      });
      // A dot for a contribution logged against a group event (halo ring) links back
      // to that event's page — plain ad-hoc/individual cleanups have nowhere to link to.
      // On touch, mousemove never fires (see the guard above), so tapping any dot needs
      // to fall back to a real tap-to-open popup instead of relying on hover at all.
      map.current.on("click", "contribution-dots-hit", (e) => {
        if (pinPickerActiveRef.current || !e.features?.[0]) return;
        const props = e.features[0].properties as {
          value?: number;
          submitted_at?: string;
          cleanup_event_id?: string;
          contributor_name?: string;
          photo_url?: string;
          id?: string;
        };
        if (!map.current) return;
        const coords = (e.features[0].geometry as GeoJSON.Point).coordinates.slice() as [number, number];
        // Desktop already gets a hover tooltip, so only open a popup there when there is more to show.
        if (!props.cleanup_event_id && !props.photo_url && !isTouchViewport()) return;
        openContributionPopup(map.current, coords, props, contributionPopupRef, setSelectedPhoto);
      });

      map.current.on("mouseenter", "report-dots-hit", () => {
        if (map.current) map.current.getCanvas().style.cursor = "pointer";
      });
      map.current.on("mousemove", "report-dots-hit", (e) => {
        // Same touch-tap issue as contribution-dots above: without this guard the tooltip
        // sticks open over the Claim This Report modal the tap's click handler opens.
        if (isTouchViewport() || pinPickerActiveRef.current || !e.features?.[0]) return;
        const props = e.features[0].properties as { severity?: string; reported_at?: string };
        const date = props.reported_at
          ? new Date(props.reported_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })
          : "";
        const severityLabel = props.severity ? props.severity.charAt(0).toUpperCase() + props.severity.slice(1) : "Unknown";
        hoverDiv.style.display = "block";
        hoverDiv.style.left = `${e.originalEvent.clientX + 14}px`;
        hoverDiv.style.top = `${e.originalEvent.clientY - 10}px`;
        hoverDiv.innerHTML =
          `<div style="font-weight:700;font-size:13px;color:#f4f4f5">🗑️ Trash report</div>` +
          `<div style="color:#f97316;font-size:11px;margin-top:4px">${severityLabel} severity</div>` +
          (date ? `<div style="color:#a1a1aa;font-size:11px;margin-top:2px">Reported ${date}</div>` : "") +
          `<div style="color:#71717a;font-size:10px;margin-top:4px">Clean up within the shaded radius to resolve it</div>`;
      });
      map.current.on("mouseleave", "report-dots-hit", () => {
        if (map.current) map.current.getCanvas().style.cursor = "";
        hoverDiv.style.display = "none";
      });
      map.current.on("click", "report-dots-hit", (e) => {
        if (pinPickerActiveRef.current || routePickerActiveRef.current || !e.features?.[0]) return;
        const props = e.features[0].properties as {
          id?: string;
          severity?: string;
          reported_at?: string;
          photo_url?: string | null;
          status?: string;
          claimed_by_user_id?: string | null;
          claim_before_deadline_at?: string | null;
          claim_after_deadline_at?: string | null;
          flag_count?: number;
          unit_type?: string | null;
          reported_by_name?: string | null;
        };
        if (!props.id) return;
        const geometry = e.features[0].geometry;
        if (geometry.type !== "Point") return;
        const [longitude, latitude] = geometry.coordinates as [number, number];
        onReportClickRef.current?.({
          id: props.id,
          geo_unit_id: null,
          severity: props.severity ?? "low",
          reported_at: props.reported_at ?? "",
          photo_url: props.photo_url ?? null,
          latitude,
          longitude,
          unit_type: props.unit_type ?? null,
          status: props.status ?? "open",
          claimed_by_user_id: props.claimed_by_user_id ?? null,
          flag_count: props.flag_count ?? 0,
          claim_before_deadline_at: props.claim_before_deadline_at ?? null,
          claim_after_deadline_at: props.claim_after_deadline_at ?? null,
          reported_by_name: props.reported_by_name ?? null,
        });
      });

      let lastHoveredId: string | number | null = null;

      map.current.on("mousemove", "territory-fill", (e) => {
        if (!map.current || !e.features?.[0] || pinPickerActiveRef.current) return;
        // territory-fill covers the whole map (see the opacity-vs-interactivity note above), so
        // its mousemove fires under report/contribution dots too and would otherwise clobber the
        // pointer cursor those layers' own handlers just set — defer to them when a dot is present.
        if (map.current.queryRenderedFeatures(e.point, { layers: ["report-dots-hit", "contribution-dots-hit"] }).length > 0) {
          return;
        }
        const hoverState = e.features[0].state as { claim_owned?: boolean; claim_is_group?: boolean };
        if (!territoryFeatureToggledOn(hoverState, layerToggleRef.current)) {
          map.current.getCanvas().style.cursor = "";
          hoverDiv.style.display = "none";
          if (lastHoveredId !== null) {
            map.current.setFeatureState(
              { source: "territory", sourceLayer: "territories", id: lastHoveredId },
              { hover: false },
            );
            lastHoveredId = null;
          }
          return;
        }
        map.current.getCanvas().style.cursor = "pointer";
        // On mobile there's no hover-out equivalent (touch never fires mouseleave), so this
        // tooltip would stay stuck open and overlap the territory-info panel opened by the
        // click handler below. Mobile has its own click-to-open info window, so skip it there.
        if (isTouchViewport()) return;
        hoverDiv.style.display = "block";
        hoverDiv.style.left = `${e.originalEvent.clientX + 14}px`;
        hoverDiv.style.top = `${e.originalEvent.clientY - 10}px`;

        const featId = e.features[0].id ?? null;
        if (featId !== lastHoveredId) {
          if (lastHoveredId !== null) {
            map.current.setFeatureState(
              { source: "territory", sourceLayer: "territories", id: lastHoveredId },
              { hover: false },
            );
          }
          if (featId !== null) {
            map.current.setFeatureState(
              { source: "territory", sourceLayer: "territories", id: featId },
              { hover: true },
            );
          }
          lastHoveredId = featId;
          const props = e.features[0].properties as { display_name?: string; unit_type?: string };
          const featureState = e.features[0].state as {
            total_value?: number;
            claimed_label?: string | null;
            claim_is_group?: boolean;
          };
          const displayName = props.display_name ?? "-";
          const featureUnitLabel = props.unit_type === "uk_postcode_district" ? "Postcode" : "ZIP";
          const totalVal = featureState.total_value ?? 0;
          if (isChoropleth) {
            const lean = US_STATE_LEAN[displayName] ?? 0;
            const isR = lean < 0;
            const party = Math.abs(lean) < 0.15 ? "Swing" : isR ? "Republican" : "Democrat";
            const pct = Math.min(Math.round((totalVal / CHOROPLETH_THRESHOLD) * 100), 100);
            hoverDiv.innerHTML =
              `<div style="font-weight:700;font-size:13px;color:#f4f4f5">${displayName}</div>` +
              `<div style="color:${isR ? "#f87171" : "#60a5fa"};font-size:11px;margin-top:4px">${party}</div>` +
              `<div style="color:#a1a1aa;font-size:11px;margin-top:2px">${totalVal.toLocaleString()} actions · ${pct}% neutralized</div>`;
          } else {
            const points = totalVal;
            const claimerHtml = featureState.claimed_label
              ? `<div style="color:${featureState.claim_is_group ? "#34d399" : "#60a5fa"};font-size:11px;margin-top:4px">` +
              `${featureState.claim_is_group ? "👥" : "👤"} ${featureState.claimed_label}</div>` +
              `<div style="color:#a1a1aa;font-size:11px;margin-top:1px">${points} point${points !== 1 ? "s" : ""}</div>`
              : `<div style="color:#52525b;font-size:11px;margin-top:4px">Unclaimed</div>`;
            hoverDiv.innerHTML =
              `<div style="font-weight:700;font-size:13px;color:#f4f4f5">${featureUnitLabel} ${displayName}</div>` + claimerHtml;
          }
        }
      });

      map.current.on("mouseleave", "territory-fill", () => {
        if (!map.current) return;
        if (lastHoveredId !== null) {
          map.current.setFeatureState(
            { source: "territory", sourceLayer: "territories", id: lastHoveredId },
            { hover: false },
          );
        }
        map.current.getCanvas().style.cursor = "";
        hoverDiv.style.display = "none";
        lastHoveredId = null;
      });

      map.current.on("click", "territory-fill", (e) => {
        if (!e.features?.[0] || routePickerActiveRef.current) return;
        const feature = e.features[0];
        const props = feature.properties as { display_name?: string; geo_unit_id?: string; unit_type?: string };
        const geoUnitId = String(feature.id ?? props.geo_unit_id ?? "");

        if (areaPickerActiveRef.current) {
          if (!map.current) return;
          if (areaPickerUnitTypeRef.current && props.unit_type !== areaPickerUnitTypeRef.current) return;
          const featureState = { source: "territory", sourceLayer: "territories", id: geoUnitId };
          if (pickedAreasRef.current.has(geoUnitId)) {
            pickedAreasRef.current.delete(geoUnitId);
            map.current.setFeatureState(featureState, { picker_selected: false });
          } else {
            pickedAreasRef.current.set(geoUnitId, {
              geoUnitId,
              displayName: props.display_name ?? geoUnitId,
              unitType: props.unit_type ?? "",
            });
            map.current.setFeatureState(featureState, { picker_selected: true });
          }
          setAreaPickerCount(pickedAreasRef.current.size);
          onAreaPickerChangeRef.current?.(Array.from(pickedAreasRef.current.values()));
          return;
        }

        if (pinPickerActiveRef.current) return;
        const clickState = feature.state as { claim_owned?: boolean; claim_is_group?: boolean };
        if (!territoryFeatureToggledOn(clickState, layerToggleRef.current)) return;
        const displayName = props.display_name ?? geoUnitId;
        const unitLabel = props.unit_type === "uk_postcode_district" ? "Postcode" : "ZIP";
        hoverDiv.style.display = "none";
        setSelectedZip({ geoUnitId, displayName, unitLabel, variant: "territory" });
        setLegendOpen(false);
      });

      for (const layerId of ["zip-stats-fill", "zip-stats-outline"]) {
        map.current.on("click", layerId, (e) => {
          if (!e.features?.[0] || routePickerActiveRef.current || pinPickerActiveRef.current || areaPickerActiveRef.current) return;
          const feature = e.features[0];
          const props = feature.properties as { display_name?: string; geo_unit_id?: string; unit_type?: string };
          const geoUnitId = String(props.geo_unit_id ?? feature.id ?? "");
          const displayName = props.display_name ?? geoUnitId;
          const unitLabel = props.unit_type === "uk_postcode_district" ? "Postcode" : "ZIP";
          hoverDiv.style.display = "none";
          setSelectedZip({ geoUnitId, displayName, unitLabel, variant: "stats" });
          setLegendOpen(false);
        });
      }

      for (const layerId of ["nyc-neighborhoods-stats-fill", "nyc-neighborhoods-stats-outline"]) {
        map.current.on("click", layerId, (e) => {
          if (!e.features?.[0] || routePickerActiveRef.current || pinPickerActiveRef.current || areaPickerActiveRef.current) return;
          const feature = e.features[0];
          const props = feature.properties as { display_name?: string; geo_unit_id?: string };
          const geoUnitId = String(props.geo_unit_id ?? feature.id ?? "");
          const displayName = props.display_name ?? geoUnitId;
          hoverDiv.style.display = "none";
          setSelectedZip({ geoUnitId, displayName, unitLabel: "Neighborhood", variant: "stats" });
          setLegendOpen(false);
        });
      }

      for (const layerId of ["nyc-boroughs-stats-fill", "nyc-boroughs-stats-outline"]) {
        map.current.on("click", layerId, (e) => {
          if (!e.features?.[0] || routePickerActiveRef.current || pinPickerActiveRef.current || areaPickerActiveRef.current) return;
          const feature = e.features[0];
          const props = feature.properties as { display_name?: string; geo_unit_id?: string };
          const geoUnitId = String(props.geo_unit_id ?? feature.id ?? "");
          const displayName = props.display_name ?? geoUnitId;
          hoverDiv.style.display = "none";
          setSelectedZip({ geoUnitId, displayName, unitLabel: "Borough", variant: "stats" });
          setLegendOpen(false);
        });
      }

      for (const layerId of ["cities-stats-fill", "cities-stats-outline"]) {
        map.current.on("click", layerId, (e) => {
          if (!e.features?.[0] || routePickerActiveRef.current || pinPickerActiveRef.current || areaPickerActiveRef.current) return;
          const feature = e.features[0];
          const props = feature.properties as { display_name?: string; geo_unit_id?: string };
          const geoUnitId = String(props.geo_unit_id ?? feature.id ?? "");
          const displayName = props.display_name ?? geoUnitId;
          hoverDiv.style.display = "none";
          setSelectedZip({ geoUnitId, displayName, unitLabel: "City", variant: "stats" });
          setLegendOpen(false);
        });
      }

      for (const layerId of ["philadelphia-neighborhoods-stats-fill", "philadelphia-neighborhoods-stats-outline"]) {
        map.current.on("click", layerId, (e) => {
          if (!e.features?.[0] || routePickerActiveRef.current || pinPickerActiveRef.current || areaPickerActiveRef.current) return;
          const feature = e.features[0];
          const props = feature.properties as { display_name?: string; geo_unit_id?: string };
          const geoUnitId = String(props.geo_unit_id ?? feature.id ?? "");
          const displayName = props.display_name ?? geoUnitId;
          hoverDiv.style.display = "none";
          setSelectedZip({ geoUnitId, displayName, unitLabel: "Neighborhood", variant: "stats" });
          setLegendOpen(false);
        });
      }

      for (const layerId of ["chicago-neighborhoods-stats-fill", "chicago-neighborhoods-stats-outline"]) {
        map.current.on("click", layerId, (e) => {
          if (!e.features?.[0] || routePickerActiveRef.current || pinPickerActiveRef.current || areaPickerActiveRef.current) return;
          const feature = e.features[0];
          const props = feature.properties as { display_name?: string; geo_unit_id?: string };
          const geoUnitId = String(props.geo_unit_id ?? feature.id ?? "");
          const displayName = props.display_name ?? geoUnitId;
          hoverDiv.style.display = "none";
          setSelectedZip({ geoUnitId, displayName, unitLabel: "Neighborhood", variant: "stats" });
          setLegendOpen(false);
        });
      }

      for (const layerId of ["la-neighborhoods-stats-fill", "la-neighborhoods-stats-outline"]) {
        map.current.on("click", layerId, (e) => {
          if (!e.features?.[0] || routePickerActiveRef.current || pinPickerActiveRef.current || areaPickerActiveRef.current) return;
          const feature = e.features[0];
          const props = feature.properties as { display_name?: string; geo_unit_id?: string };
          const geoUnitId = String(props.geo_unit_id ?? feature.id ?? "");
          const displayName = props.display_name ?? geoUnitId;
          hoverDiv.style.display = "none";
          setSelectedZip({ geoUnitId, displayName, unitLabel: "Neighborhood", variant: "stats" });
          setLegendOpen(false);
        });
      }

      // Hover tooltips + highlight for the three Geographic Stats layers: area name +
      // a quick "total points" stat pulled from the same endpoint the click-through
      // stats panel uses, cached per geo_unit_id so continuous mousemove doesn't
      // refetch, plus a feature-state hover highlight matching territory-fill's
      // pattern. On mobile there's no real hover state (only tap), so both the
      // tooltip and the highlight are skipped there — touch devices already get the
      // full stats panel on tap via the click handlers above, and a stuck highlight/
      // tooltip from a touch that never fires mouseleave would otherwise compete
      // with that panel.
      const STATS_LAYER_SOURCE: Record<string, { source: string; sourceLayer: string }> = {
        "zip-stats-fill": { source: "territory", sourceLayer: "territories" },
        "zip-stats-outline": { source: "territory", sourceLayer: "territories" },
        "nyc-neighborhoods-stats-fill": { source: "nyc-neighborhoods", sourceLayer: "nyc_neighborhoods" },
        "nyc-neighborhoods-stats-outline": { source: "nyc-neighborhoods", sourceLayer: "nyc_neighborhoods" },
        "nyc-boroughs-stats-fill": { source: "nyc-boroughs", sourceLayer: "nyc_boroughs" },
        "nyc-boroughs-stats-outline": { source: "nyc-boroughs", sourceLayer: "nyc_boroughs" },
        "cities-stats-fill": { source: "cities", sourceLayer: "cities" },
        "cities-stats-outline": { source: "cities", sourceLayer: "cities" },
        "philadelphia-neighborhoods-stats-fill": { source: "philadelphia-neighborhoods", sourceLayer: "philadelphia_neighborhoods" },
        "philadelphia-neighborhoods-stats-outline": { source: "philadelphia-neighborhoods", sourceLayer: "philadelphia_neighborhoods" },
        "chicago-neighborhoods-stats-fill": { source: "chicago-neighborhoods", sourceLayer: "chicago_neighborhoods" },
        "chicago-neighborhoods-stats-outline": { source: "chicago-neighborhoods", sourceLayer: "chicago_neighborhoods" },
        "la-neighborhoods-stats-fill": { source: "la-neighborhoods", sourceLayer: "la_neighborhoods" },
        "la-neighborhoods-stats-outline": { source: "la-neighborhoods", sourceLayer: "la_neighborhoods" },
      };
      const statsHoverIdBySourceRef = { current: new Map<string, string | number>() };
      const clearStatsHover = (source: string, sourceLayer: string) => {
        const prevId = statsHoverIdBySourceRef.current.get(source);
        if (prevId !== undefined && map.current) {
          map.current.setFeatureState({ source, sourceLayer, id: prevId }, { hover: false });
        }
        statsHoverIdBySourceRef.current.delete(source);
      };
      const statsTooltipHoverIdRef = { current: null as string | null };
      const statsTooltipNameRef = { current: "" };
      const statsPointsCacheRef = { current: new Map<string, number>() };
      const statsLoadingRef = { current: new Set<string>() };
      const renderStatsTooltip = (geoUnitId: string, displayName: string) => {
        const pts = statsPointsCacheRef.current.get(geoUnitId);
        const statLine = pts === undefined
          ? `<div style="color:#71717a;font-size:11px;margin-top:2px">Loading…</div>`
          : `<div style="color:#a1a1aa;font-size:11px;margin-top:2px">${formatPoints(pts)} pts</div>`;
        hoverDiv.innerHTML =
          `<div style="font-weight:700;font-size:12px;color:#f4f4f5">${displayName}</div>${statLine}`;
      };
      const fetchStatsQuickStat = (geoUnitId: string) => {
        if (statsPointsCacheRef.current.has(geoUnitId) || statsLoadingRef.current.has(geoUnitId)) return;
        statsLoadingRef.current.add(geoUnitId);
        fetch(`${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/geo-units/${geoUnitId}/stats?campaign_id=${campaign.id}`)
          .then((res) => (res.ok ? res.json() : null))
          .then((data) => statsPointsCacheRef.current.set(geoUnitId, data?.total_points ?? 0))
          .catch(() => statsPointsCacheRef.current.set(geoUnitId, 0))
          .finally(() => {
            statsLoadingRef.current.delete(geoUnitId);
            if (statsTooltipHoverIdRef.current === geoUnitId && hoverDiv.style.display === "block") {
              renderStatsTooltip(geoUnitId, statsTooltipNameRef.current);
            }
          });
      };
      const showStatsTooltip = (
        e: maplibregl.MapMouseEvent & { features?: maplibregl.MapGeoJSONFeature[] },
      ) => {
        if (!e.features?.[0] || pinPickerActiveRef.current || areaPickerActiveRef.current || routePickerActiveRef.current) return;
        if (map.current) map.current.getCanvas().style.cursor = "pointer";
        if (isTouchViewport()) return;
        const feature = e.features[0];
        const layerCfg = STATS_LAYER_SOURCE[feature.layer.id];
        if (layerCfg && map.current) {
          const featId = feature.id ?? null;
          const prevId = statsHoverIdBySourceRef.current.get(layerCfg.source);
          if (featId !== null && featId !== prevId) {
            if (prevId !== undefined) {
              map.current.setFeatureState({ source: layerCfg.source, sourceLayer: layerCfg.sourceLayer, id: prevId }, { hover: false });
            }
            map.current.setFeatureState({ source: layerCfg.source, sourceLayer: layerCfg.sourceLayer, id: featId }, { hover: true });
            statsHoverIdBySourceRef.current.set(layerCfg.source, featId);
          }
        }
        const props = feature.properties as { display_name?: string; geo_unit_id?: string };
        const geoUnitId = String(props.geo_unit_id ?? feature.id ?? "");
        const displayName = props.display_name ?? geoUnitId;
        statsTooltipHoverIdRef.current = geoUnitId;
        statsTooltipNameRef.current = displayName;
        hoverDiv.style.display = "block";
        hoverDiv.style.left = `${e.originalEvent.clientX + 14}px`;
        hoverDiv.style.top = `${e.originalEvent.clientY - 10}px`;
        renderStatsTooltip(geoUnitId, displayName);
        fetchStatsQuickStat(geoUnitId);
      };
      const hideStatsTooltip = () => {
        if (map.current) map.current.getCanvas().style.cursor = "";
        statsTooltipHoverIdRef.current = null;
        hoverDiv.style.display = "none";
      };
      for (const layerId of Object.keys(STATS_LAYER_SOURCE)) {
        const cfg = STATS_LAYER_SOURCE[layerId];
        map.current.on("mousemove", layerId, showStatsTooltip);
        map.current.on("mouseleave", layerId, () => {
          hideStatsTooltip();
          clearStatsHover(cfg.source, cfg.sourceLayer);
        });
      }

      // Hex bloom hover + click — shared handler for both dormant and active layers
      const showHexTooltip = (e: maplibregl.MapMouseEvent & { features?: maplibregl.MapGeoJSONFeature[] }) => {
        if (!e.features?.[0] || pinPickerActiveRef.current || areaPickerActiveRef.current) return;
        const props = e.features[0].properties as {
          bloom_stage?: number; bloom_score?: number; seed_source?: string | null;
        };
        const stage = props.bloom_stage ?? 1;
        const score = props.bloom_score ?? 0;
        const color = BLOOM_STAGE_COLORS[stage];
        const label = BLOOM_STAGE_LABELS[stage];
        hoverDiv.style.display = "block";
        hoverDiv.style.left = `${e.originalEvent.clientX + 14}px`;
        hoverDiv.style.top = `${e.originalEvent.clientY - 10}px`;
        hoverDiv.innerHTML =
          `<div style="font-weight:700;font-size:12px;color:${color}">Stage ${stage}: ${label}</div>` +
          `<div style="color:#a1a1aa;font-size:11px;margin-top:3px">${formatPoints(score)} bloom pts</div>` +
          (props.seed_source ? `<div style="color:#52525b;font-size:10px;margin-top:2px">🌍 pre-seeded</div>` : "");
      };
      const hideHexTooltip = () => {
        if (map.current) map.current.getCanvas().style.cursor = "";
        hoverDiv.style.display = "none";
      };
      const handleHexClick = (e: maplibregl.MapMouseEvent & { features?: maplibregl.MapGeoJSONFeature[] }) => {
        if (!e.features?.[0] || pinPickerActiveRef.current || areaPickerActiveRef.current || routePickerActiveRef.current) return;
        const props = e.features[0].properties as {
          geo_unit_id: string; h3_index: string; bloom_score: number; bloom_stage: number; seed_source: string | null;
        };
        setSelectedHex({
          geo_unit_id: props.geo_unit_id ?? String(e.features[0].id ?? ""),
          h3_index: props.h3_index,
          bloom_score: props.bloom_score,
          bloom_stage: props.bloom_stage,
          seed_source: props.seed_source,
        });
      };

      for (const layerId of ["hex-bloom-untouched", "hex-bloom-dormant", "hex-bloom-fill"]) {
        map.current.on("mouseenter", layerId, () => {
          if (map.current) map.current.getCanvas().style.cursor = "pointer";
        });
        map.current.on("mousemove", layerId, showHexTooltip);
        map.current.on("mouseleave", layerId, hideHexTooltip);
        map.current.on("click", layerId, handleHexClick);
      }

      // NYC neighborhoods hover tooltip — shows the neighborhood's display name. Layer
      // only renders when the admin has toggled the overlay on, so this is a no-op
      // (invisible layers return no features) the rest of the time.
      const showNycNeighborhoodTooltip = (
        e: maplibregl.MapMouseEvent & { features?: maplibregl.MapGeoJSONFeature[] },
      ) => {
        if (!e.features?.[0] || pinPickerActiveRef.current || areaPickerActiveRef.current) return;
        const props = e.features[0].properties as { display_name?: string };
        hoverDiv.style.display = "block";
        hoverDiv.style.left = `${e.originalEvent.clientX + 14}px`;
        hoverDiv.style.top = `${e.originalEvent.clientY - 10}px`;
        hoverDiv.innerHTML =
          `<div style="font-weight:700;font-size:12px;color:#f4f4f5">${props.display_name ?? "-"}</div>`;
      };
      const hideNycNeighborhoodTooltip = () => {
        if (map.current) map.current.getCanvas().style.cursor = "";
        hoverDiv.style.display = "none";
      };
      map.current.on("mouseenter", "nyc-neighborhoods-fill", () => {
        if (map.current) map.current.getCanvas().style.cursor = "pointer";
      });
      map.current.on("mousemove", "nyc-neighborhoods-fill", showNycNeighborhoodTooltip);
      map.current.on("mouseleave", "nyc-neighborhoods-fill", hideNycNeighborhoodTooltip);
      // Touch devices fire neither mousemove nor mouseleave — show the tooltip on tap
      // and auto-hide it shortly after since there's no hover-out equivalent.
      let nycTapHideTimer: ReturnType<typeof setTimeout> | undefined;
      map.current.on("click", "nyc-neighborhoods-fill", (e) => {
        if (routePickerActiveRef.current) return;
        showNycNeighborhoodTooltip(e);
        clearTimeout(nycTapHideTimer);
        nycTapHideTimer = setTimeout(hideNycNeighborhoodTooltip, 2000);
      });

      // Route picker — click-to-add-vertex. Plain map-level click (not layer-scoped) so it
      // fires regardless of what's under the cursor while drawing; the layer-specific
      // handlers above already bail out via routePickerActiveRef so they don't interfere.
      map.current.on("click", (e) => {
        if (!routePickerActiveRef.current || !map.current) return;
        const clicked: [number, number] = [e.lngLat.lng, e.lngLat.lat];
        const start = routeVerticesRef.current[0];
        const shouldSnap =
          routeVerticesRef.current.length >= 2 && distanceMeters(clicked, start) <= ROUTE_LOOP_CLOSE_METERS;
        const next = shouldSnap ? start : clicked;

        routeVerticesRef.current = [...routeVerticesRef.current, next];
        setRoutePickerVertexCount(routeVerticesRef.current.length);
        setRoutePickerJustClosedLoop(shouldSnap);
        onRoutePickerChangeRef.current?.(routeVerticesRef.current);
        redrawRoutePicker();
      });
    });

    return () => {
      if (hoverDivRef.current) {
        document.body.removeChild(hoverDivRef.current);
        hoverDivRef.current = null;
      }
      userLocationMarkerRef.current?.remove();
      userLocationMarkerRef.current = null;
      eventTweensRef.current.forEach((t) => t.kill());
      businessTweensRef.current.forEach((t) => t.kill());
      ro.disconnect();
      eventMarkersRef.current.forEach((m) => m.remove());
      businessMarkersRef.current.forEach((m) => m.remove());
      cleanupEventMarkersRef.current.forEach((m) => m.remove());
      cleanupEventDateLabelsRef.current.forEach((m) => m.remove());
      cleanupRouteMarkersRef.current.forEach((m) => m.remove());
      cleanupRouteDateLabelsRef.current.forEach((m) => m.remove());
      routePhotoMarkersRef.current.forEach((m) => m.remove());
      routePhotoMarkersRef.current = [];
      photoMarkersRef.current.forEach((m) => m.remove());
      photoMarkersRef.current = [];
      bonusSpotTweensRef.current.forEach((t) => t.kill());
      bonusSpotMarkersRef.current.forEach((m) => m.remove());
      if (bonusSpotCountdownIntervalRef.current) clearInterval(bonusSpotCountdownIntervalRef.current);
      if (bonusSpotPulseFrameRef.current !== null) cancelAnimationFrame(bonusSpotPulseFrameRef.current);
      map.current?.remove();
      map.current = null;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Sync claims via feature-state when prop changes
  useEffect(() => {
    if (map.current?.isStyleLoaded()) {
      applyClaimsAsFeatureState(map.current, claims, claimLabelsRef.current, isChoropleth);
    }
  }, [claims]);

  // Sync event-area highlight and marker pins when active events or their areas change.
  // updateEventMarkers previously only ran once from setupCustomLayers (initial load/style
  // swap), so a new event arriving later — e.g. a hotspot spawned via realtime — highlighted
  // the zip's fill but never got a flame pin. Its centroid also needs to come from the backend:
  // eventCentroids is only computed server-side at page load, and the live querySourceFeatures
  // fallback silently skips the marker if that vector tile isn't loaded at the current viewport.
  useEffect(() => {
    if (!map.current?.isStyleLoaded()) return;

    applyEventAreaHighlights(map.current, activeEvents, eventGeoUnitIds ?? {});

    const missingAreaIds = activeEvents
      .flatMap((event) => eventGeoUnitIdsRef.current[event.id] ?? (event.geo_unit_id ? [event.geo_unit_id] : []))
      .filter((id) => !eventCentroidsRef.current[id]);

    if (missingAreaIds.length === 0) {
      updateEventMarkers(activeEvents);
      return;
    }

    let cancelled = false;
    fetch(`${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/events/campaign/${campaign.id}/centroids`)
      .then((res) => (res.ok ? res.json() : []))
      .then((list: { geo_unit_id: string; lat: number; lng: number }[]) => {
        if (cancelled) return;
        eventCentroidsRef.current = {
          ...eventCentroidsRef.current,
          ...Object.fromEntries(list.map((c) => [c.geo_unit_id, { lat: c.lat, lng: c.lng }])),
        };
      })
      .catch(() => { })
      .finally(() => {
        if (!cancelled) updateEventMarkers(activeEvents);
      });

    return () => {
      cancelled = true;
    };
  }, [activeEvents, eventGeoUnitIds, updateEventMarkers, campaign.id]);

  // Focus coords: fly to a deep-linked location — either a specific point (e.g. from an
  // event page "log your cleanup" link, zoom defaults to 15) or a restored position from
  // a "back to campaign" link (zoom included explicitly). Also suppresses the geolocation
  // auto-fly-to-user-location behavior below, so a restored position isn't immediately
  // overridden by the user's current location.
  useEffect(() => {
    if (!focusCoords || !map.current) return;

    const flyToFocus = () => {
      map.current?.flyTo({
        center: [focusCoords.longitude, focusCoords.latitude],
        zoom: focusCoords.zoom ?? 15,
        duration: 700,
      });
    };

    if (mapReadyRef.current) {
      flyToFocus();
    } else {
      map.current.once("load", flyToFocus);
    }
  }, [focusCoords]);

  useEffect(() => {
    const m = map.current;
    if (!focusActivity || !m) return;
    const show = () => showActivity(m, focusActivity, contributionPopupRef, setSelectedPhoto);
    if (mapReadyRef.current) {
      show();
      return;
    }
    m.once("load", show);
    return () => {
      m.off("load", show);
    };
  }, [focusActivity]);

  // Open the card for a deep-linked group event or hotspot once its data is present.
  // Runs once per id so closing the card doesn't immediately reopen it.
  const openedFocusEventRef = useRef<string | null>(null);
  useEffect(() => {
    if (!focusEventId || openedFocusEventRef.current === focusEventId) return;
    const cleanup = (cleanupEvents ?? []).find((e) => e.id === focusEventId);
    if (cleanup) {
      openedFocusEventRef.current = focusEventId;
      setSelectedCleanupEvent(cleanup);
      return;
    }
    const campaignEvent = activeEvents.find((e) => e.id === focusEventId);
    if (campaignEvent) {
      openedFocusEventRef.current = focusEventId;
      setSelectedEvent(campaignEvent);
    }
  }, [focusEventId, cleanupEvents, activeEvents]);

  // Pin picker: add/remove draggable marker with ZIP boundary constraint
  useEffect(() => {
    pinPickerMarkerRef.current?.remove();
    pinPickerMarkerRef.current = null;
    if (hoverDivRef.current) hoverDivRef.current.style.display = "none";
    setOutOfZoneWarning(false);

    if (!pinPickerActive || !pinPickerInitialCoords || !map.current) return;

    map.current.flyTo({
      center: [pinPickerInitialCoords.longitude, pinPickerInitialCoords.latitude],
      zoom: 15,
      duration: 700,
    });

    const marker = new maplibregl.Marker({ draggable: true, color: "#22c55e" })
      .setLngLat([pinPickerInitialCoords.longitude, pinPickerInitialCoords.latitude])
      .addTo(map.current);
    pinPickerMarkerRef.current = marker;

    let lastValidLng = pinPickerInitialCoords.longitude;
    let lastValidLat = pinPickerInitialCoords.latitude;
    // undefined = fetch in progress, null = outside any zone (fail open)
    let userGeoUnitId: string | null | undefined = undefined;
    const apiBase = process.env.NEXT_PUBLIC_FASTAPI_URL;

    fetch(
      `${apiBase}/api/contributions/${campaign.id}/geo-unit-at?lat=${pinPickerInitialCoords.latitude}&lng=${pinPickerInitialCoords.longitude}`,
    )
      .then((r) => r.json())
      .then((d: { geo_unit_id: string | null }) => { userGeoUnitId = d.geo_unit_id; })
      .catch(() => { userGeoUnitId = null; });

    const placePin = (pos: { lng: number; lat: number }) => {
      if (!pinPickerConstrainedRef.current || userGeoUnitId === undefined || userGeoUnitId === null) {
        lastValidLng = pos.lng;
        lastValidLat = pos.lat;
        return;
      }
      fetch(
        `${apiBase}/api/contributions/${campaign.id}/geo-unit-at?lat=${pos.lat}&lng=${pos.lng}`,
      )
        .then((r) => r.json())
        .then((d: { geo_unit_id: string | null }) => {
          if (d.geo_unit_id !== userGeoUnitId) {
            marker.setLngLat([lastValidLng, lastValidLat]);
            setOutOfZoneWarning(true);
            if (outOfZoneTimerRef.current) clearTimeout(outOfZoneTimerRef.current);
            outOfZoneTimerRef.current = setTimeout(() => setOutOfZoneWarning(false), 2500);
          } else {
            lastValidLng = pos.lng;
            lastValidLat = pos.lat;
          }
        })
        .catch(() => {
          lastValidLng = pos.lng;
          lastValidLat = pos.lat;
        });
    };

    marker.on("dragend", () => placePin(marker.getLngLat()));
    // Tapping the map moves the pin too. Out-of-zone taps revert via placePin.
    const m = map.current;
    const onMapClick = (e: maplibregl.MapMouseEvent) => {
      marker.setLngLat(e.lngLat);
      placePin(e.lngLat);
    };
    m.on("click", onMapClick);

    // Out-of-zone pins are rejected, so show the zone boundary while picking
    // even if the user has the ZIP layer toggled off.
    const zipLayers = ["zip-stats-fill", "zip-stats-outline"];
    const forcedZip = pinPickerConstrainedRef.current && !layerToggleRef.current.showZipStats;
    if (forcedZip) {
      for (const id of zipLayers) {
        if (m.getLayer(id)) m.setLayoutProperty(id, "visibility", "visible");
      }
    }

    return () => {
      if (forcedZip && m.getStyle()) {
        for (const id of zipLayers) {
          if (m.getLayer(id) && !layerToggleRef.current.showZipStats) m.setLayoutProperty(id, "visibility", "none");
        }
      }
      m.off("click", onMapClick);
      marker.remove();
      pinPickerMarkerRef.current = null;
      if (outOfZoneTimerRef.current) clearTimeout(outOfZoneTimerRef.current);
    };
  }, [pinPickerActive, pinPickerInitialCoords, campaign.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Area picker: clear picked areas + their feature-state when picking mode turns off
  useEffect(() => {
    if (areaPickerActive) return;
    if (map.current && pickedAreasRef.current.size > 0) {
      pickedAreasRef.current.forEach((_, id) => {
        map.current!.setFeatureState(
          { source: "territory", sourceLayer: "territories", id },
          { picker_selected: false },
        );
      });
    }
    pickedAreasRef.current = new Map();
    setAreaPickerCount(0);
  }, [areaPickerActive]);

  // User location marker — auto-dropped when GPS is captured in the contribution panel
  useEffect(() => {
    userLocationRef.current = userLocation ?? null;

    userLocationMarkerRef.current?.remove();
    userLocationMarkerRef.current = null;

    if (!userLocation || !map.current || pinPickerActive) return;

    const outer = document.createElement("div");
    outer.style.cssText = "width:22px;height:22px;display:flex;align-items:center;justify-content:center;pointer-events:none";
    const ring = document.createElement("div");
    ring.style.cssText = "position:absolute;width:22px;height:22px;border-radius:50%;background:rgba(59,130,246,0.25)";
    const dot = document.createElement("div");
    dot.style.cssText = "width:12px;height:12px;border-radius:50%;background:#3b82f6;border:2px solid white;position:relative";
    outer.appendChild(ring);
    outer.appendChild(dot);

    gsap.to(ring, { scale: 1.6, opacity: 0, duration: 1.6, repeat: -1, ease: "power2.out" });

    userLocationMarkerRef.current = new maplibregl.Marker({ element: outer, anchor: "center" })
      .setLngLat([userLocation.longitude, userLocation.latitude])
      .addTo(map.current);
  }, [userLocation, pinPickerActive]); // eslint-disable-line react-hooks/exhaustive-deps

  // Append freshly-submitted contribution to the live map
  useEffect(() => {
    if (!newContribution || !map.current) return;

    if (isCollage) {
      const marker = addPhotoMarker(
        map.current,
        {
          id: "",
          latitude: newContribution.lat,
          longitude: newContribution.lng,
          photo_url: newContribution.photoUrl ?? null,
          submitted_at: new Date().toISOString(),
        },
        (photo) => setSelectedPhoto(photo.contentId ? photo : { url: photo.url }),
      );
      if (newContribution.id) marker.getElement().dataset.contributionId = newContribution.id;
      photoMarkersRef.current.push(marker);
      gsap.from(marker.getElement(), { y: -40, opacity: 0, duration: 0.5, ease: "bounce.out" });
      return;
    }

    if (isHexBloom) {
      if (map.current) {
        const el = document.createElement("div");
        el.style.cssText =
          "width:36px;height:36px;border-radius:50%;pointer-events:none;" +
          "border:2px solid rgba(92,168,74,0.95);box-sizing:border-box";
        const wave = new maplibregl.Marker({ element: el, anchor: "center" })
          .setLngLat([newContribution.lng, newContribution.lat])
          .addTo(map.current);
        gsap.to(el, {
          scale: 5,
          opacity: 0,
          duration: 1.3,
          ease: "power2.out",
          onComplete: () => wave.remove(),
        });
        if (newContribution.photoUrl) {
          const marker = addPhotoMarker(
            map.current,
            { id: "", latitude: newContribution.lat, longitude: newContribution.lng, photo_url: newContribution.photoUrl },
            (photo) => setSelectedPhoto(photo.contentId ? photo : { url: photo.url }),
            32,
          );
          if (newContribution.id) marker.getElement().dataset.contributionId = newContribution.id;
          photoMarkersRef.current.push(marker);
          gsap.from(marker.getElement(), { y: -30, opacity: 0, duration: 0.5, ease: "bounce.out" });
        }
      }
      refreshHexBloom();
      if (newContribution.photoUrl) setHexPhotoVersion((v) => v + 1);
      return;
    }

    const source = map.current.getSource("contribution-pts") as maplibregl.GeoJSONSource | undefined;
    if (!source) return;
    const feature: Feature<Point> = {
      type: "Feature",
      geometry: { type: "Point", coordinates: [newContribution.lng, newContribution.lat] },
      properties: {
        id: newContribution.id ?? undefined,
        value: newContribution.value,
        submitted_at: new Date().toISOString(),
        is_group_event: newContribution.isGroupEvent ?? false,
        photo_url: newContribution.photoUrl ?? "",
      },
    };
    contributionFeaturesRef.current = [...contributionFeaturesRef.current, feature];
    source.setData({ type: "FeatureCollection", features: contributionFeaturesRef.current });
  }, [newContribution, isCollage, isHexBloom, refreshHexBloom]); // eslint-disable-line react-hooks/exhaustive-deps

  // Remove a just-undone contribution's marker from the live map (Undo on the success screen)
  useEffect(() => {
    if (!removedContribution || !map.current) return;
    const { id } = removedContribution;

    contributionFeaturesRef.current = contributionFeaturesRef.current.filter(
      (f) => f.properties?.id !== id,
    );
    const source = map.current.getSource("contribution-pts") as maplibregl.GeoJSONSource | undefined;
    source?.setData({ type: "FeatureCollection", features: contributionFeaturesRef.current });

    photoMarkersRef.current = photoMarkersRef.current.filter((marker) => {
      if (marker.getElement().dataset.contributionId === id) {
        marker.remove();
        return false;
      }
      return true;
    });
  }, [removedContribution]);

  // Append freshly-submitted problem report to the live map immediately, without waiting on Realtime
  useEffect(() => {
    if (!newReport || !map.current) return;

    const report: ProblemReportMapData = {
      id: newReport.id,
      geo_unit_id: null,
      severity: newReport.severity,
      reported_at: new Date().toISOString(),
      photo_url: newReport.photoUrl ?? null,
      latitude: newReport.lat,
      longitude: newReport.lng,
      unit_type: null,
      status: "open",
      claimed_by_user_id: null,
      claim_before_deadline_at: null,
      claim_after_deadline_at: null,
      flag_count: 0,
      reported_by_name: null,
    };

    const nextReports = [...(problemReportsRef.current?.reports ?? []), report];
    const nextData: ProblemReports = {
      reports: nextReports,
      counts_by_geo_unit: problemReportsRef.current?.counts_by_geo_unit ?? {},
      threshold: problemReportsRef.current?.threshold ?? null,
      flag_auto_hide_threshold:
        problemReportsRef.current?.flag_auto_hide_threshold ??
        mapGameSettingsRef.current.flag_auto_hide_threshold ??
        FLAG_AUTO_HIDE_THRESHOLD_FALLBACK,
    };
    problemReportsRef.current = nextData;
    setLiveReports(nextData);
    updateReportMarkers(nextReports);
  }, [newReport, updateReportMarkers]);

  // Remove a just-undone problem report's marker from the live map (Undo on the report success screen)
  useEffect(() => {
    if (!removedReport || !map.current) return;

    const nextReports = (problemReportsRef.current?.reports ?? []).filter((r) => r.id !== removedReport.id);
    const nextData: ProblemReports = {
      reports: nextReports,
      counts_by_geo_unit: problemReportsRef.current?.counts_by_geo_unit ?? {},
      threshold: problemReportsRef.current?.threshold ?? null,
      flag_auto_hide_threshold:
        problemReportsRef.current?.flag_auto_hide_threshold ??
        mapGameSettingsRef.current.flag_auto_hide_threshold ??
        FLAG_AUTO_HIDE_THRESHOLD_FALLBACK,
    };
    problemReportsRef.current = nextData;
    setLiveReports(nextData);
    updateReportMarkers(nextReports);
  }, [removedReport, updateReportMarkers]);

  // Supabase Realtime
  useEffect(() => {
    const supabase = createClient();
    const fastapiUrl = process.env.NEXT_PUBLIC_FASTAPI_URL;

    // Refresh report markers + panel count when a new problem report is submitted
    const reportChannel = supabase
      .channel(`problem_reports:${campaign.id}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "problem_reports", filter: `campaign_id=eq.${campaign.id}` },
        async () => {
          const res = await fetch(`${fastapiUrl}/api/problem-reports/campaign/${campaign.id}`).catch(() => null);
          if (!res?.ok) return;
          const data = await res.json() as ProblemReports;
          problemReportsRef.current = data;
          setLiveReports(data);
          if (map.current) updateReportMarkers(data.reports);
        },
      )
      .subscribe();

    // Bonus spots are short-lived admin-spawned events, so unlike most map layers they
    // need to appear/disappear live rather than waiting for a page refresh. Any change
    // to this campaign's campaign_events re-fetches the (cheap) active bonus-spots list.
    const fetchBonusSpots = async () => {
      const res = await fetch(`${fastapiUrl}/api/events/campaign/${campaign.id}/bonus-spots`).catch(() => null);
      if (!res?.ok) return;
      const data = await res.json() as BonusSpotMapData[];
      bonusSpotsRef.current = data;
      if (map.current) updateBonusSpotMarkers(data);
    };
    const bonusSpotChannel = supabase
      .channel(`campaign_events:${campaign.id}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "campaign_events", filter: `campaign_id=eq.${campaign.id}` },
        fetchBonusSpots,
      )
      .subscribe();

    const channel = supabase
      .channel(`territory_claims:${campaign.id}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "territory_claims",
          filter: `campaign_id=eq.${campaign.id}`,
        },
        (payload) => {
          if (!map.current) return;
          const claim = payload.new as TerritoryClaim;
          if (!claim?.geo_unit_id) return;
          const totalValue = claim.total_value ?? 0;
          setLiveClaims((prev) => ({ ...prev, [claim.geo_unit_id as string]: claim }));
          if (isHexBloom) {
            refreshHexBloom();
            return;
          }
          if (isChoropleth) {
            const leanLookup = getChoroplethLeanLookup(map.current);
            const lean = leanLookup[claim.geo_unit_id] ?? 0;
            map.current.setFeatureState(
              { source: "territory", sourceLayer: "territories", id: claim.geo_unit_id },
              {
                color: choroplethFillColor(lean, totalValue),
                border_color: choroplethBorderColor(lean, totalValue),
                opacity: 0.55,
                border_width: 1.5,
                border_opacity: 0.9,
                total_value: totalValue,
              },
            );
          } else {
            const owned = !!(claim.claimed_by_group || claim.claimed_by_user);
            const isGroup = !!claim.claimed_by_group;
            const color = owned ? claimHeatColor(isGroup, totalValue) : "#a1a1aa";
            const label = claimLabelsRef.current[claim.geo_unit_id] ?? null;
            map.current.setFeatureState(
              { source: "territory", sourceLayer: "territories", id: claim.geo_unit_id },
              {
                color,
                border_color: claimBorderColor(owned, isGroup, totalValue),
                opacity: claimHeatOpacity(owned, totalValue),
                border_width: claimBorderWidth(owned, totalValue),
                border_opacity: claimBorderOpacity(owned, totalValue),
                total_value: totalValue,
                claimed_label: label?.name ?? null,
                claim_is_group: label?.isGroup ?? false,
                claim_owned: owned,
              },
            );
          }
          pulseClaim(map.current, claim.geo_unit_id);
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
      supabase.removeChannel(reportChannel);
      supabase.removeChannel(bonusSpotChannel);
    };
  }, [campaign.id, isChoropleth, isHexBloom, refreshHexBloom, updateReportMarkers, updateBonusSpotMarkers]); // eslint-disable-line react-hooks/exhaustive-deps

  // Fetch active bonus spots once on mount / campaign change, then keep them live via the
  // campaign_events Realtime subscription above.
  useEffect(() => {
    let cancelled = false;
    fetch(`${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/events/campaign/${campaign.id}/bonus-spots`)
      .then((res) => (res.ok ? res.json() : []))
      .then((data: BonusSpotMapData[]) => {
        if (cancelled) return;
        bonusSpotsRef.current = data;
        updateBonusSpotMarkers(data);
      })
      .catch(() => { });
    return () => {
      cancelled = true;
    };
  }, [campaign.id, updateBonusSpotMarkers]);

  const supportsZipSearch = campaign.geo_unit?.includes("zip") ?? false;
  const supportsUkPostcodeSearch = campaign.geo_unit?.includes("uk_postcode_district") ?? false;

  const goToFeature = useCallback((feature: { center: [number, number]; bbox?: number[] }) => {
    if (feature.bbox) {
      map.current?.fitBounds(
        [[feature.bbox[0], feature.bbox[1]], [feature.bbox[2], feature.bbox[3]]],
        { padding: 40, maxZoom: 17 },
      );
    } else {
      map.current?.flyTo({ center: feature.center, zoom: 16, duration: 800 });
    }
  }, []);

  // Debounced autocomplete: skip pure ZIP-shaped input, which has its own exact lookup.
  useEffect(() => {
    const query = geoSearch.trim();
    const key = process.env.NEXT_PUBLIC_MAPTILER_KEY;
    if (!suggestOpen || !key || query.length < 3 || /^\d{1,5}$/.test(query.replace(/\s+/g, ""))) {
      setSuggestions([]);
      return;
    }
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const center = map.current?.getCenter();
        const proximity = center ? `&proximity=${center.lng},${center.lat}` : "";
        const res = await fetch(
          `https://api.maptiler.com/geocoding/${encodeURIComponent(query)}.json?key=${key}&limit=5&autocomplete=true${proximity}`,
        );
        const data = res.ok ? await res.json() : null;
        if (!cancelled) setSuggestions(data?.features ?? []);
      } catch {
        if (!cancelled) setSuggestions([]);
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [geoSearch, suggestOpen]);

  const handleGeoSearch = useCallback(async (e: React.FormEvent) => {
    e.preventDefault();
    setSuggestOpen(false);
    // Collapse the keyboard and the focused bar layout once the search runs.
    (document.activeElement as HTMLElement | null)?.blur?.();
    const query = geoSearch.trim();
    if (!query) return;
    const fail = (msg: string) => {
      setGeoSearchError(msg);
      if (geoSearchErrorTimerRef.current) clearTimeout(geoSearchErrorTimerRef.current);
      geoSearchErrorTimerRef.current = setTimeout(() => setGeoSearchError(null), 3000);
    };
    // Pure 5-digit input is a ZIP and a UK postcode district is its own shape; anything
    // else is treated as a street address / place and geocoded.
    const compact = query.replace(/\s+/g, "").toUpperCase();
    const useZip = supportsZipSearch && /^\d{5}$/.test(compact);
    const useUk = !useZip && supportsUkPostcodeSearch && /^[A-Z]{1,2}\d[A-Z\d]?$/.test(compact);
    if (useZip || useUk) {
      const endpoint = useZip
        ? `/api/geo-units/zip/${compact}/centroid`
        : `/api/geo-units/uk-postcode/${compact}/centroid`;
      const res = await fetch(`${process.env.NEXT_PUBLIC_FASTAPI_URL}${endpoint}`);
      if (!res.ok) {
        fail(useZip ? "ZIP not found" : "Postcode district not found");
        return;
      }
      const data = await res.json();
      map.current?.fitBounds(
        [[data.bbox[0], data.bbox[1]], [data.bbox[2], data.bbox[3]]],
        { padding: 40, maxZoom: 14 },
      );
      return;
    }
    const key = process.env.NEXT_PUBLIC_MAPTILER_KEY;
    if (!key) {
      fail("Address search unavailable");
      return;
    }
    try {
      const center = map.current?.getCenter();
      const proximity = center ? `&proximity=${center.lng},${center.lat}` : "";
      const res = await fetch(
        `https://api.maptiler.com/geocoding/${encodeURIComponent(query)}.json?key=${key}&limit=1${proximity}`,
      );
      const data = res.ok ? await res.json() : null;
      const feature = data?.features?.[0];
      if (!feature?.center) {
        fail("Address not found");
        return;
      }
      goToFeature(feature);
    } catch {
      fail("Address not found");
    }
  }, [geoSearch, supportsZipSearch, supportsUkPostcodeSearch, goToFeature]);

  const handleConfirmPin = () => {
    const pos = pinPickerMarkerRef.current?.getLngLat();
    if (pos) onPinPlaced?.(pos.lat, pos.lng);
  };

  return (
    <div className="relative flex flex-col flex-1 min-h-[500px]">
      <div ref={mapContainer} data-map-container className="flex-1 w-full relative z-0 isolate" />

      {selectedZip && !pinPickerActive && !areaPickerActive && !routePickerActive && (
        isChoropleth ? (
          <StatePanel
            geoUnitId={selectedZip.geoUnitId}
            displayName={selectedZip.displayName}
            totalActions={(liveClaims[selectedZip.geoUnitId] ?? claimsRef.current.find((c) => c.geo_unit_id === selectedZip.geoUnitId))?.total_value ?? 0}
            onClose={() => setSelectedZip(null)}
          />
        ) : (
          <TerritoryPanel
            geoUnitId={selectedZip.geoUnitId}
            displayName={selectedZip.displayName}
            unitLabel={selectedZip.unitLabel}
            variant={selectedZip.variant ?? "territory"}
            campaignId={campaign.id}
            claim={selectedZip.variant === "stats" ? null : liveClaims[selectedZip.geoUnitId] ?? claimsRef.current.find((c) => c.geo_unit_id === selectedZip.geoUnitId) ?? null}
            claimLabel={selectedZip.variant === "stats" ? null : claimLabelsRef.current[selectedZip.geoUnitId] ?? null}
            reportCount={selectedZip.variant === "stats" ? 0 : liveReports?.counts_by_geo_unit[selectedZip.geoUnitId] ?? 0}
            reportThreshold={selectedZip.variant === "stats" ? null : liveReports?.threshold ?? null}
            reportPhotos={selectedZip.variant === "stats" ? [] : (liveReports?.reports ?? []).filter(r => r.geo_unit_id === selectedZip.geoUnitId && r.photo_url).map(r => r.photo_url!)}
            onClose={() => setSelectedZip(null)}
            onPhotoSelect={setSelectedPhoto}
            onShowActivity={(activity) => {
              if (!map.current) return;
              setShowCleanupDots(true);
              // On phones the area panel covers the map, so get it out of the way.
              if (window.matchMedia("(max-width: 639px)").matches) setSelectedZip(null);
              showActivity(map.current, activity, contributionPopupRef, setSelectedPhoto);
            }}
          />
        )
      )}

      {selectedHex && !pinPickerActive && !areaPickerActive && !routePickerActive && (
        <HexPanel entry={selectedHex} campaignId={campaign.id} onClose={() => setSelectedHex(null)} onPhotoSelect={setSelectedPhoto} refreshKey={hexPhotoVersion} />
      )}

      {areaPickerActive && (
        <>
          <div className="absolute top-14 sm:top-[calc(var(--map-top,0px)+0.75rem)] left-1/2 -translate-x-1/2 z-30 w-max max-w-[calc(100%-1.5rem)] px-5 py-2.5 rounded-3xl text-sm font-semibold text-center shadow-elevation-3 backdrop-blur-md border border-emerald-400/40 bg-zinc-900/95 text-zinc-100">
            Click areas on the map to include them in this event.
          </div>
          <div className="absolute bottom-[calc(var(--bottom-nav-h,0px)+5rem)] left-1/2 -translate-x-1/2 z-30 flex items-center gap-1.5 p-1.5 rounded-full bg-zinc-950/95 backdrop-blur-md border border-zinc-700/60 shadow-elevation-3">
            <button
              onClick={onAreaPickerCancel}
              className="min-h-11 px-5 bg-zinc-800 hover:bg-zinc-700 border border-white/20 text-zinc-100 text-sm font-semibold rounded-full transition-[background-color,transform] duration-150 active:scale-[0.96] touch-manipulation"
            >
              Cancel
            </button>
            <button
              onClick={onAreaPickerConfirm}
              disabled={areaPickerCount === 0}
              className="min-h-11 pl-4 pr-5 inline-flex items-center gap-1.5 bg-emerald-500 hover:bg-emerald-400 border border-emerald-300/60 disabled:opacity-40 text-white text-sm font-bold rounded-full whitespace-nowrap transition-[background-color,transform] duration-150 active:scale-[0.96] touch-manipulation"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
              Confirm ({areaPickerCount})
            </button>
          </div>
        </>
      )}

      {pinPickerActive && (
        <>
          <div className={`absolute top-14 sm:top-[calc(var(--map-top,0px)+0.75rem)] left-1/2 -translate-x-1/2 z-30 w-max max-w-[calc(100%-1.5rem)] whitespace-pre-line px-5 py-2.5 rounded-3xl text-center text-sm font-semibold shadow-elevation-3 backdrop-blur-md border transition-colors duration-200 ${outOfZoneWarning
            ? "leading-snug bg-red-950/95 text-red-200 border-red-400/50"
            : "bg-zinc-900/95 text-zinc-100 border-emerald-400/40"
            }`}>
            {outOfZoneWarning
              ? (
                <>
                  Pin must stay within your {pinPickerUnitLabel === "ZIP" ? "ZIP code" : "postcode"}
                  <br />
                  or attach a photo to place it anywhere
                </>
              )
              : pinPickerLabel ?? "Tap the map or drag the pin\nto your exact cleanup location"}
          </div>
          <div className="absolute bottom-[calc(var(--bottom-nav-h,0px)+5rem)] left-1/2 -translate-x-1/2 z-30 flex items-center gap-1.5 p-1.5 rounded-full bg-zinc-950/95 backdrop-blur-md border border-zinc-700/60 shadow-elevation-3">
            <button
              onClick={onPinCancelled}
              className="min-h-11 px-5 bg-zinc-800 hover:bg-zinc-700 border border-white/20 text-zinc-100 text-sm font-semibold rounded-full transition-[background-color,transform] duration-150 active:scale-[0.96] touch-manipulation"
            >
              Cancel
            </button>
            <button
              onClick={handleConfirmPin}
              className="min-h-11 pl-4 pr-5 inline-flex items-center gap-1.5 bg-emerald-500 hover:bg-emerald-400 border border-emerald-300/60 text-white text-sm font-bold rounded-full whitespace-nowrap transition-[background-color,transform] duration-150 active:scale-[0.96] touch-manipulation"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
              Confirm location
            </button>
          </div>
        </>
      )}

      {routePickerActive && (
        <>
          <div className="absolute top-14 sm:top-[calc(var(--map-top,0px)+0.75rem)] left-1/2 -translate-x-1/2 z-30 w-max max-w-[calc(100%-1.5rem)] px-5 py-2.5 rounded-3xl text-sm font-semibold text-center shadow-elevation-3 backdrop-blur-md border border-emerald-400/40 bg-zinc-900/95 text-zinc-100 flex items-center gap-2">
            <span>
              {routePickerJustClosedLoop
                ? "Route closed. Click Undo to reopen"
                : routePickerVertexCount === 0
                  ? "Tap the map to place the meetup point (start)"
                  : `Keep clicking to draw the route (${routePickerVertexCount} node${routePickerVertexCount === 1 ? "" : "s"})`}
            </span>
          </div>
          <div className="absolute bottom-[calc(var(--bottom-nav-h,0px)+5rem)] left-3 right-3 sm:left-1/2 sm:right-auto sm:w-[26rem] sm:-translate-x-1/2 z-30 flex flex-col gap-2 p-2.5 rounded-3xl bg-zinc-950/95 backdrop-blur-md shadow-elevation-3 border border-zinc-700/60">
            <div className="flex gap-2">
              <button
                onClick={handleUndoRouteVertex}
                disabled={routePickerVertexCount === 0}
                className="min-h-12 flex-1 px-4 bg-zinc-800 hover:bg-zinc-700 border border-white/15 disabled:opacity-40 text-zinc-100 text-sm font-semibold rounded-full transition-[background-color,transform] duration-150 active:scale-[0.96] touch-manipulation"
              >
                Undo
              </button>
              <button
                onClick={handleClearRouteVertices}
                disabled={routePickerVertexCount === 0}
                className="min-h-12 flex-1 px-4 bg-zinc-800 hover:bg-zinc-700 border border-white/15 disabled:opacity-40 text-zinc-100 text-sm font-semibold rounded-full transition-[background-color,transform] duration-150 active:scale-[0.96] touch-manipulation"
              >
                Clear
              </button>
              <button
                onClick={onRoutePickerCancel}
                className="min-h-12 flex-1 px-4 bg-zinc-800 hover:bg-zinc-700 border border-white/15 disabled:opacity-40 text-zinc-100 text-sm font-semibold rounded-full transition-[background-color,transform] duration-150 active:scale-[0.96] touch-manipulation"
              >
                Cancel
              </button>
            </div>
            <button
              onClick={onRoutePickerFinish}
              disabled={routePickerVertexCount < 2}
              className="w-full min-h-12 px-6 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-white text-sm font-bold rounded-full transition-[background-color,transform] duration-150 active:scale-[0.96] touch-manipulation"
            >
              Finish route
            </button>
          </div>
        </>
      )}

      {!pinPickerActive && !areaPickerActive && !routePickerActive && !(campaign.geo_unit?.includes("h3_hex") ?? false) && (
        <div className={`absolute ${eventsExpanded ? "z-30" : "z-10"} focus-within:z-30 left-3 right-3 sm:right-auto sm:w-auto sm:max-w-[calc(100%-4.5rem)] sm:flex-row sm:flex-wrap top-3 sm:top-[calc(var(--map-top,0px)+0.75rem)] flex flex-col gap-2 items-start pointer-events-none [&>*]:pointer-events-auto`}>
          <div className="relative z-20 h-11 w-full sm:w-[32rem] pl-[3.25rem] pr-[9.25rem] focus-within:pr-0">
            {(
              <form
                onSubmit={handleGeoSearch}
                className={`flex w-full items-center h-11 pl-4 pr-1 rounded-full bg-zinc-950/90 backdrop-blur-md shadow-elevation-3 ${geoSearchError ? "ring-1 ring-red-500/70" : ""}`}
              >
                <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true" className="shrink-0 text-zinc-500">
                  <circle cx="7" cy="7" r="4.75" stroke="currentColor" strokeWidth="1.6" />
                  <path d="M10.6 10.6 14 14" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                </svg>
                <input
                  type="text"
                  aria-label="Search"
                  placeholder="Search"
                  value={geoSearch}
                  onChange={(e) => {
                    setGeoSearch(e.target.value);
                    setSuggestOpen(true);
                  }}
                  onFocus={() => setSuggestOpen(true)}
                  onBlur={() => setTimeout(() => setSuggestOpen(false), 150)}
                  className="min-w-0 flex-1 bg-transparent px-2.5 text-sm text-zinc-100 placeholder-zinc-500 focus:outline-none"
                />
                {geoSearch && (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={(ev) => {
                      setGeoSearch("");
                      setSuggestions([]);
                      setGeoSearchError(null);
                      (ev.currentTarget.form?.querySelector("input") as HTMLInputElement | null)?.focus();
                    }}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-zinc-400 hover:text-zinc-200 active:bg-zinc-800 touch-manipulation"
                  >
                    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                      <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                    </svg>
                  </button>
                )}
                <button
                  type="submit"
                  disabled={!geoSearch}
                  onMouseDown={(e) => e.preventDefault()}
                  className="h-9 px-4 rounded-full bg-emerald-400 text-emerald-950 text-xs font-bold transition-[opacity,transform] duration-150 active:scale-[0.95] disabled:opacity-0 disabled:pointer-events-none touch-manipulation"
                >
                  Go
                </button>
              </form>
            )}
            {suggestOpen && suggestions.length > 0 && (
              <ul className="absolute left-[3.25rem] right-0 top-12 overflow-hidden rounded-2xl bg-zinc-950/95 backdrop-blur-md shadow-elevation-4 ring-1 ring-inset ring-white/5 py-1">
                {suggestions.map((f) => (
                  <li key={f.id}>
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        setGeoSearch(f.place_name);
                        setSuggestOpen(false);
                        setSuggestions([]);
                        goToFeature(f);
                      }}
                      className="w-full min-h-11 px-4 py-2 text-left text-sm text-zinc-200 hover:bg-zinc-800 active:bg-zinc-800 truncate touch-manipulation"
                    >
                      {f.place_name}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {geoSearchError && <p className="sm:basis-full text-xs text-red-300 px-3 py-1 rounded-full bg-zinc-950/90 backdrop-blur-md">{geoSearchError}</p>}
          {(statsChip || eventsChip || activeEvents.length > 0) && (
            <div ref={chipRowRef} className="flex w-full min-w-0 max-w-full flex-nowrap items-center gap-1.5 sm:gap-2 sm:w-auto data-measuring:*:shrink-0">
              {statsChip}
              {activeEvents.length > 0 && (
                <button
                  data-fit
                  onClick={() => setEventsExpanded((e) => !e)}
                  aria-expanded={eventsExpanded}
                  className={`group inline-flex shrink-0 items-center gap-2 h-12 sm:h-14 px-2 data-expanded:pl-3 rounded-2xl ${eventsExpanded ? "bg-zinc-800 border-orange-500" : "bg-zinc-950/90 hover:bg-zinc-800 border-zinc-700"} border backdrop-blur-md shadow-elevation-3 text-zinc-100 transition-[background-color,transform] duration-150 active:scale-[0.97] touch-manipulation`}
                >
                  <span className="relative hidden group-data-expanded:flex h-2.5 w-2.5 shrink-0" aria-hidden="true"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-orange-400/60 motion-reduce:hidden" /><span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-orange-500" /></span>
                  <span className="flex flex-col items-center group-data-expanded:items-start leading-none">
                    <span className="flex items-center gap-1.5 text-[15px] sm:text-xl font-black tracking-tight text-zinc-50">
                      {activeEvents.length}
                      <svg className={`w-2.5 h-2.5 text-orange-400 transition-transform duration-200 group-data-expanded:hidden ${eventsExpanded ? "rotate-180" : ""}`} viewBox="0 0 12 12" fill="none" aria-hidden="true">
                        <path d="M2 4l4 4 4-4" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </span>
                    <span className="mt-1 text-[8px] sm:text-[10px] font-bold uppercase tracking-[0.08em] sm:tracking-[0.14em] text-orange-400">hotspot{activeEvents.length > 1 ? "s" : ""}</span>
                  </span>
                  <span className={`hidden group-data-expanded:grid place-items-center w-6 h-6 sm:w-7 sm:h-7 shrink-0 rounded-full transition-colors ${eventsExpanded ? "bg-orange-500 text-orange-950" : "bg-zinc-800 text-orange-400"}`} aria-hidden="true">
                    <svg className={`w-3 h-3 transition-transform duration-200 ${eventsExpanded ? "rotate-180" : ""}`} viewBox="0 0 12 12" fill="none">
                      <path d="M2 4l4 4 4-4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </span>
                </button>
              )}
              {eventsChip}
            </div>
          )}
          {activeEvents.length > 0 && eventsExpanded && (
            <div className="flex w-full flex-col gap-2 max-h-[40dvh] overflow-y-auto overscroll-contain pr-14 sm:basis-full sm:max-w-[32rem] sm:pr-0">
              {activeEvents.map((event) => {
                const primaryId = eventGeoUnitIdsRef.current[event.id]?.[0] ?? event.geo_unit_id ?? "";
                const centroid = eventCentroidsRef.current[primaryId];
                return (
                  <div
                    key={event.id}
                    onClick={() => {
                      if (centroid && map.current) {
                        map.current.flyTo({ center: [centroid.lng, centroid.lat], zoom: 13, duration: 800 });
                        setEventsExpanded(false);
                      }
                    }}
                    className={`relative flex shrink-0 items-center gap-3 p-3.5 bg-zinc-900 border border-zinc-800 rounded-2xl transition-[background-color,transform] duration-150${centroid ? " cursor-pointer hover:bg-zinc-800 active:scale-[0.97] touch-manipulation" : ""}`}
                  >
                    <span aria-hidden="true" className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-orange-500/15 text-base">🔥</span>
                    <div className="flex min-w-0 flex-1 items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-zinc-50 text-base font-extrabold leading-tight">{event.title}</p>
                        {event.description && (
                          <p className="text-zinc-400 text-xs mt-0.5">{event.description}</p>
                        )}
                      </div>
                      {centroid && (
                        <span className="shrink-0 rounded-full bg-orange-500 px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-widest text-orange-950">Fly to</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {tilesLoading && (
        <div className="absolute top-[calc(var(--map-top,0px)+4rem)] sm:top-[calc(var(--map-top,0px)+0.75rem)] left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 h-8 px-3 bg-zinc-950/90 border border-white/15 rounded-full shadow-elevation-2 backdrop-blur-md">
          <div className="w-3 h-3 rounded-full border-2 border-zinc-600 border-t-zinc-300 animate-spin" />
          <span className="text-zinc-300 text-xs font-medium">Loading map…</span>
        </div>
      )}

      {!pinPickerActive && !areaPickerActive && !routePickerActive && !isCollage && (
        // Single anchored menu on the right: replaces two independently-stacked
        // controls (a full-width Geo Stats bar + a separate Legend button) that used
        // to overlap each other and the left-side ContributionPanel controls on
        // narrow viewports. Collapsed, this is one small button; expanded, it's a
        // fixed-width panel that grows upward, matching common map-app "Layers" menus.
        <div className={`absolute bottom-[calc(var(--bottom-nav-h,0px)+3.5rem)] sm:bottom-12 flex flex-col items-end gap-2 text-xs w-[min(88vw,18rem)] ${legendOpen ? "right-14 z-40" : "right-4 z-10"}`}>
          <button
            onClick={() => setLegendOpen((v) => !v)}
            className="relative flex items-center gap-2 h-11 pl-3.5 pr-4 bg-zinc-950/90 rounded-full backdrop-blur-md shadow-elevation-3 text-sm font-semibold text-zinc-100 transition-[background-color,transform] duration-150 hover:bg-zinc-800/90 active:scale-[0.96] touch-manipulation"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m12 3 9 5-9 5-9-5 9-5Z" />
              <path d="m3 13 9 5 9-5" />
            </svg>
            <span>Layers</span>
            {!legendOpen && (showZipStats || showAnyNeighborhoodStats || showBoroughStats || showCityStats) && (
              // At-a-glance indicator of which Geographic Stats layer is active without
              // having to open the panel — one letter is enough since these are
              // mutually exclusive (single-select), so at most one can ever be lit.
              <span
                title={`${showZipStats ? (isUkViewport ? "Postcodes" : "Zip codes")
                    : showAnyNeighborhoodStats ? "Neighborhood"
                      : showBoroughStats ? "Borough"
                        : "City"
                  } stats layer is on`}
                className="absolute -top-0.5 -right-0.5 flex items-center justify-center w-4 h-4 rounded-full bg-emerald-500 text-emerald-950 text-[9px] font-bold leading-none shadow"
              >
                {showZipStats ? "Z" : showAnyNeighborhoodStats ? "N" : showBoroughStats ? "B" : "C"}
              </span>
            )}
          </button>
          {legendOpen && (
            <div className="w-full max-h-[60vh] overflow-y-auto overscroll-contain flex flex-col gap-0.5 p-2 pt-0 bg-zinc-900/95 ring-1 ring-inset ring-white/5 rounded-[20px] backdrop-blur-md shadow-elevation-4">
              <div className="sticky top-0 z-10 -mx-2 mb-1 flex items-center justify-between bg-zinc-900 px-4 pt-2.5 pb-2 border-b border-zinc-800">
                <span className="text-sm font-semibold text-zinc-100">Layers</span>
                <button
                  type="button"
                  onClick={() => setLegendOpen(false)}
                  aria-label="Close layers"
                  className="grid place-items-center w-9 h-9 -mr-2 rounded-full bg-zinc-800 text-zinc-300 hover:text-zinc-100 hover:bg-zinc-700 active:scale-[0.92] transition-[background-color,color,transform] duration-150 touch-manipulation"
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" aria-hidden="true">
                    <path d="M6 6l12 12M18 6 6 18" />
                  </svg>
                </button>
              </div>
              {onStyleChange && (
                // Mobile only: on wider screens the basemap toggle stays in ContributionPanel's bottom-left stack
                <div className="sm:hidden px-2 pb-1.5">
                  <p className="px-1 pt-1 pb-1 text-[10px] font-semibold uppercase tracking-widest text-zinc-500">Map style</p>
                  <div className="flex gap-1.5">
                    {MAP_STYLES.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => { onStyleChange(s.id); setLegendOpen(false); }}
                        aria-pressed={activeStyle === s.id}
                        className={`flex-1 min-h-9 rounded-full px-3 text-xs font-semibold ring-1 ring-inset transition-[background-color,color,box-shadow,transform] duration-150 active:scale-[0.95] touch-manipulation ${activeStyle === s.id ? "bg-zinc-600 text-zinc-100 ring-emerald-400/70" : "bg-zinc-800 text-zinc-400 ring-white/15 hover:text-zinc-200 hover:ring-white/30"}`}
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {!isChoropleth && !isHeatmap && !isHexBloom && (
                <>
                  <div className="flex items-center justify-between gap-2 pr-2">
                    <p className="px-3 pt-1 pb-0.5 text-[10px] font-semibold uppercase tracking-widest text-zinc-500">Geographic stats</p>
                    <InlineTip title="Geographic stats">
                      <p>Shade the map by how much has been cleaned in each area. Pick one area type at a time.</p>
                      <p>Tap an area on the map to see its totals. Tap the same button again to turn the shading off.</p>
                    </InlineTip>
                  </div>
                  {zipStatsHint && (
                    <p role="status" className="mx-2 mb-1.5 rounded-2xl bg-emerald-400 px-3 py-2 text-xs font-bold text-emerald-950">
                      {showZipStats
                        ? `${isUkViewport ? "Postcodes" : "Zip codes"} is on. Close this and tap an area to see its totals.`
                        : `Tap ${isUkViewport ? "Postcodes" : "Zip codes"} below to see how each area is doing.`}
                    </p>
                  )}
                  {(() => {
                    const geoToggle = (
                      id: string,
                      label: string,
                      checked: boolean,
                      set: (show: boolean) => void,
                    ) => (
                      <label
                        key={id}
                        className={`flex items-center gap-1 rounded-xl min-h-10 px-1.5 cursor-pointer select-none border transition-[background-color,border-color,transform] duration-150 active:scale-[0.97] touch-manipulation ${checked ? "bg-emerald-400/10 border-emerald-400/50" : "bg-zinc-800/60 border-white/15 hover:border-white/30"}`}
                      >
                        <input
                          type="checkbox"
                          role="switch"
                          checked={checked}
                          onChange={(e) => {
                            set(e.target.checked);
                            if (e.target.checked) setLegendOpen(false);
                          }}
                          className="peer sr-only"
                        />
                        <span className={`flex-1 min-w-0 text-[11px] font-medium truncate ${checked ? "text-zinc-100" : "text-zinc-400"} ${zipStatsHint && id === "zip" ? "rounded-md px-1 -mx-1 outline outline-2 outline-offset-2 outline-emerald-400" : ""}`}>{label}</span>
                        <span aria-hidden="true" className={`relative w-7 h-4 shrink-0 rounded-full transition-colors duration-150 ${checked ? "bg-emerald-400" : "bg-zinc-700"}`}>
                          <span className={`absolute top-0.5 left-0.5 w-3 h-3 rounded-full bg-white shadow transition-transform duration-150 ${checked ? "translate-x-3" : ""}`} />
                        </span>
                      </label>
                    );
                    return (
                      <>
                        <div className="grid grid-cols-2 gap-2 px-2">
                          {geoToggle("zip", isUkViewport ? "Postcodes" : "Zip codes", showZipStats, setShowZipStats)}
                          {campaign.slug === "trash-war" && geoToggle("borough", "Boroughs", showBoroughStats, setShowBoroughStats)}
                        </div>
                        {campaign.slug === "trash-war" && (
                          <div className="mx-2 mb-1.5 mt-2 p-1 rounded-2xl bg-sky-500/10 ring-1 ring-inset ring-sky-400/25">
                            <div className="px-1.5 pt-0.5 pb-1.5 flex flex-wrap gap-1">
                              {["NYC", "PHL", "CHI", "LA"].map((b) => (
                                <span key={b} className="px-2 py-0.5 rounded-full bg-sky-400/20 text-[11px] font-bold tracking-wide text-sky-200">{b}</span>
                              ))}
                            </div>
                            <div className="grid grid-cols-[1.45fr_1fr] gap-2">
                              {geoToggle("neighborhood", "Neighborhoods", showAnyNeighborhoodStats, setShowAnyNeighborhoodStats)}
                              {geoToggle("city", "Cities", showCityStats, setShowCityStats)}
                            </div>
                          </div>
                        )}
                      </>
                    );
                  })()}
                  <div className="my-1 mx-2 border-t border-zinc-800" />
                </>
              )}
              {(isChoropleth ? (
                <>
                  <div className="flex items-center gap-2.5 min-h-9 px-3 text-[13px]">
                    <span className="w-3 h-3 rounded-sm bg-blue-600/80" />
                    <span className="text-zinc-300">Democrat lean</span>
                  </div>
                  <div className="flex items-center gap-2.5 min-h-9 px-3 text-[13px]">
                    <span className="w-3 h-3 rounded-sm bg-red-600/80" />
                    <span className="text-zinc-300">Republican lean</span>
                  </div>
                  <div className="flex items-center gap-2.5 min-h-9 px-3 text-[13px]">
                    <span className="w-3 h-3 rounded-sm bg-zinc-500/80" />
                    <span className="text-zinc-300">Neutralized</span>
                  </div>
                </>
              ) : isHeatmap ? (
                <>
                  <div className="flex items-center gap-2.5 min-h-9 px-3 text-[13px]">
                    <span className="w-3 h-2 rounded-sm" style={{ background: "linear-gradient(to right, rgba(255,200,0,0.5), rgba(255,80,0,0.8), rgba(150,0,30,1))" }} />
                    <span className="text-zinc-300">Unfollow density</span>
                  </div>
                  <div className="flex items-center gap-2.5 min-h-9 px-3 text-[13px]">
                    <span className="text-zinc-500">Low → High</span>
                  </div>
                </>
              ) : isHexBloom ? (
                <>
                  {BLOOM_STAGE_LABELS.slice(1).map((label, i) => (
                    <div key={i + 1} className="flex items-center gap-2.5 min-h-9 px-3 text-[13px]">
                      <span className="w-3 h-3 rounded-sm" style={{ background: BLOOM_STAGE_COLORS[i + 1] }} />
                      <span className="text-zinc-300">S{i + 1} {label}</span>
                    </div>
                  ))}
                </>
              ) : (
                <>
                  <div className="flex items-center gap-1.5 px-2 pt-1 pb-1">
                    <button
                      onClick={() => {
                        setShowCleanupDots(true);
                        setShowGroupEventDots(true);
                        setShowGroupEvents(true);
                        setShowMapEvents(true);
                        setShowHotspots(true);
                        setShowBonusSpots(true);
                        setShowEventRadius(true);
                        setShowGroupRoutes(true);
                        setShowAdhocRoutes(true);
                        setShowReports(true);
                        setShowPartners(true);
                        setShowSponsored(true);
                      }}
                      className="flex-1 min-h-9 rounded-full bg-zinc-800 text-zinc-300 hover:text-zinc-100 hover:bg-zinc-700 active:scale-[0.96] transition-[background-color,color,transform] duration-150 text-xs font-semibold touch-manipulation"
                    >
                      All on
                    </button>
                    <button
                      onClick={() => {
                        setShowCleanupDots(false);
                        setShowGroupEventDots(false);
                        setShowGroupEvents(false);
                        setShowMapEvents(false);
                        setShowHotspots(false);
                        setShowBonusSpots(false);
                        setShowEventRadius(false);
                        setShowGroupRoutes(false);
                        setShowAdhocRoutes(false);
                        setShowReports(false);
                        setShowPartners(false);
                        setShowSponsored(false);
                        setShowGroupTerritory(false);
                        setShowIndividualTerritory(false);
                        setShowUnclaimedTerritory(false);
                        clearStatsToggles();
                      }}
                      className="flex-1 min-h-9 rounded-full bg-zinc-800 text-zinc-300 hover:text-zinc-100 hover:bg-zinc-700 active:scale-[0.96] transition-[background-color,color,transform] duration-150 text-xs font-semibold touch-manipulation"
                    >
                      All off
                    </button>
                  </div>
                  {checklistAvailable && (
                    <LegendToggle checked={!checklistHidden} onChange={(show) => setChecklistHidden(!show)}>
                      <span aria-hidden="true" className="w-1.5 h-3 mx-[3px] rounded-full bg-emerald-400 flex-shrink-0" />
                      <span className="text-zinc-300">Getting started checklist</span>
                    </LegendToggle>
                  )}
                  <p className="px-3 pt-1 pb-0.5 text-[10px] font-semibold uppercase tracking-widest text-zinc-500">On the map</p>
                  <LegendToggle checked={showCleanupDots} onChange={setShowCleanupDots}>
                    <span className="w-3 h-3 rounded-full bg-emerald-500/90" />
                    <span className="text-zinc-300">Cleanup logged</span>
                  </LegendToggle>
                  <LegendToggle checked={showGroupEventDots} onChange={setShowGroupEventDots}>
                    <span className="relative w-4 h-4 flex items-center justify-center flex-shrink-0">
                      <span className="absolute inset-0 rounded-full border-2 border-sky-400" />
                      <span className="w-2 h-2 rounded-full bg-emerald-500/90" />
                    </span>
                    <span className="text-zinc-300">Group event cleanup</span>
                  </LegendToggle>
                  <LegendToggle checked={showGroupEvents} onChange={setShowGroupEvents}>
                    <span className="w-3 h-3 rounded-full border-2 border-sky-400 bg-sky-900 flex-shrink-0" />
                    <span className="text-zinc-300">Group event</span>
                  </LegendToggle>
                  <LegendToggle checked={showMapEvents} onChange={setShowMapEvents}>
                    <span className="w-3 h-3 flex items-center justify-center flex-shrink-0">
                      <span className="text-sm leading-none">✨</span>
                    </span>
                    <span className="text-zinc-300">Map event</span>
                  </LegendToggle>
                  <LegendToggle checked={showHotspots} onChange={setShowHotspots}>
                    <span className="w-3 h-3 flex items-center justify-center flex-shrink-0">
                      <span className="text-sm leading-none">🔥</span>
                    </span>
                    <span className="text-zinc-300">Hotspot</span>
                  </LegendToggle>
                  <LegendToggle checked={showBonusSpots} onChange={setShowBonusSpots}>
                    <span className="w-3 h-3 flex items-center justify-center flex-shrink-0">
                      <span className="text-sm leading-none">💎</span>
                    </span>
                    <span className="text-zinc-300">Bonus spot</span>
                  </LegendToggle>
                  {sponsoredLayer.available && (
                    <LegendToggle checked={showSponsored} onChange={setShowSponsored}>
                      <span className="flex items-center gap-1 flex-shrink-0">
                        <span className="w-3 h-3 rounded-sm border border-dashed border-emerald-400 bg-emerald-400/10 flex-shrink-0" />
                        <span className="w-3 h-3 rounded-sm border border-dashed border-amber-300 bg-amber-300/20 flex-shrink-0" />
                      </span>
                      <span className="text-zinc-300 leading-tight">
                        Sponsored areas{showSponsored && sponsoredLayer.count > 0 ? ` (${sponsoredLayer.count})` : ""}
                        <br />
                        <span className="text-[11px] text-zinc-500">(yellow = yours, purple ✦ = Plus only)</span>
                      </span>
                    </LegendToggle>
                  )}
                  {jobsLayer.available && (
                    <LegendToggle checked={showJobs} onChange={setShowJobs}>
                      <span className="flex items-center gap-1 flex-shrink-0">
                        <span className="rounded-full bg-sky-400 px-1.5 py-px text-[9px] font-black leading-none text-sky-950">$</span>
                        <span className="rounded-full bg-amber-300 px-1.5 py-px text-[9px] font-black leading-none text-amber-950">$</span>
                      </span>
                      <span className="text-zinc-300 leading-tight">
                        Neighbor jobs{showJobs && jobsLayer.count > 0 ? ` (${jobsLayer.count})` : ""}
                        <br />
                        <span className="text-[11px] text-zinc-500">(yellow = yours)</span>
                      </span>
                    </LegendToggle>
                  )}
                  <LegendToggle checked={showEventRadius} onChange={setShowEventRadius}>
                    <span className="w-3 h-3 rounded-full border border-sky-400 bg-sky-400/10 flex-shrink-0" />
                    <span className="text-zinc-300">Event check-in radius</span>
                  </LegendToggle>
                  <LegendToggle checked={showGroupRoutes} onChange={setShowGroupRoutes}>
                    <span className="w-3 h-0.5 rounded-full bg-[#0284c7] flex-shrink-0" />
                    <span className="text-zinc-300">Group event route</span>
                  </LegendToggle>
                  <LegendToggle checked={showAdhocRoutes} onChange={setShowAdhocRoutes}>
                    <span className="w-3 h-0.5 rounded-full bg-[#f59e0b] flex-shrink-0" />
                    <span className="text-zinc-300">Ad-hoc route</span>
                  </LegendToggle>
                  <LegendToggle checked={showReports} onChange={setShowReports}>
                    <span className="flex items-center gap-1 flex-shrink-0">
                      <span className="w-2.5 h-2.5 rounded-full bg-orange-500 border border-orange-600 flex-shrink-0" />
                      <span className="w-2.5 h-2.5 rounded-full bg-purple-500 border border-purple-600 flex-shrink-0" />
                    </span>
                    <span className="text-zinc-300 leading-tight">
                      Report (open · claimed)
                      <span className="mt-1 flex items-center gap-2.5 text-[11px] text-zinc-500">
                        {(["low", "medium", "high"] as const).map((severity) => (
                          <span key={severity} className="flex items-center gap-1 capitalize">
                            <span
                              className="rounded-full bg-orange-500 flex-shrink-0"
                              style={{ width: REPORT_DOT_RADIUS[severity] * 2, height: REPORT_DOT_RADIUS[severity] * 2 }}
                            />
                            {severity}
                          </span>
                        ))}
                      </span>
                    </span>
                  </LegendToggle>
                  <LegendToggle checked={showPartners} onChange={setShowPartners}>
                    <span className="flex items-center gap-0.5 flex-shrink-0">
                      <span
                        className="w-3 h-3 rounded-full flex items-center justify-center flex-shrink-0"
                        style={{ border: "1.5px solid #22c55e", background: "rgba(20,83,45,0.9)" }}
                      >
                        <span className="text-[9px] leading-none">🏪</span>
                      </span>
                      <span
                        className="w-3 h-3 rounded-full flex items-center justify-center flex-shrink-0"
                        style={{ border: "1.5px solid #fbbf24", background: "rgba(120,53,15,0.9)" }}
                      >
                        <span className="text-[9px] leading-none">🎁</span>
                      </span>
                    </span>
                    <span className="text-zinc-300 leading-tight">
                      Partner business
                      <br />
                      (🎁 = active offer)
                    </span>
                  </LegendToggle>
                  {/* De-emphasized (smaller, muted) rather than removed — claiming
                  still works when turned on, but we no longer want to visually encourage
                  it now that the non-competitive Geographic Stats layers exist above. */}
                  <div className="my-1.5 mx-2 border-t border-zinc-800" />
                  <div className="flex items-center justify-between gap-2 pr-2">
                    <p className="px-3 pt-1 pb-0.5 text-[10px] font-semibold uppercase tracking-widest text-zinc-500">Leaders</p>
                    <InlineTip title="Zip code leaders">
                      <p>Colors each zip code by who leads there. Green areas are led by a group, blue by an individual, and outlined areas have no leader yet.</p>
                      <p>Use the toggles under it to show or hide each kind. This is separate from Geographic stats above.</p>
                    </InlineTip>
                  </div>
                  <LegendToggle
                    checked={showGroupTerritory && showIndividualTerritory && showUnclaimedTerritory}
                    onChange={(show) => {
                      setShowGroupTerritory(show);
                      setShowIndividualTerritory(show);
                      setShowUnclaimedTerritory(show);
                    }}
                  >
                    <span className="w-2.5 h-2.5 rounded-sm bg-zinc-500/50" />
                    <span className="text-zinc-300">Zip code leaders</span>
                  </LegendToggle>
                  <p className="px-3 pb-1 text-[11px] leading-snug text-zinc-500">
                    Colors each zip code by who leads there.
                  </p>
                  <LegendToggle checked={showGroupTerritory} onChange={setShowGroupTerritory} indent>
                    <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500/50" />
                    <span className="text-zinc-300">Group leads</span>
                  </LegendToggle>
                  <LegendToggle checked={showIndividualTerritory} onChange={setShowIndividualTerritory} indent>
                    <span className="w-2.5 h-2.5 rounded-sm bg-blue-500/50" />
                    <span className="text-zinc-300">Individual leads</span>
                  </LegendToggle>
                  <LegendToggle checked={showUnclaimedTerritory} onChange={setShowUnclaimedTerritory} indent>
                    <span className="w-2.5 h-2.5 rounded-sm border border-[#a1a1aa]/60 bg-transparent" />
                    <span className="text-zinc-300">No leader yet</span>
                  </LegendToggle>
                </>
              ))}
            </div>
          )}
        </div>
      )}

      {selectedPhoto && (
        <BodyPortal>
          <div
            className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
            onClick={() => setSelectedPhoto(null)}
          >
            <div className="flex flex-col items-center gap-3 max-w-2xl w-full" onClick={(e) => e.stopPropagation()}>
              <div className="relative w-full">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={selectedPhoto.url}
                  alt="Contribution photo"
                  className="w-full max-h-[74vh] object-contain rounded-xl shadow-2xl"
                />
                <IconButton
                  onClick={() => setSelectedPhoto(null)}
                  className="absolute top-3 right-3 bg-black/60 text-white hover:bg-black/80 active:bg-black/80 active:scale-[0.92] transition-[background-color,transform] duration-150 touch-manipulation text-lg leading-none"
                  aria-label="Close"
                >
                  ×
                </IconButton>
                {selectedPhoto.gallery && selectedPhoto.gallery.length > 1 && selectedPhoto.galleryIndex != null && (
                  <>
                    <IconButton
                      onClick={() => {
                        const gallery = selectedPhoto.gallery!;
                        const i = (selectedPhoto.galleryIndex! - 1 + gallery.length) % gallery.length;
                        setSelectedPhoto({
                          url: gallery[i].url,
                          contentType: "cleanup_log_photo",
                          contentId: gallery[i].contentId,
                          gallery,
                          galleryIndex: i,
                        });
                      }}
                      className="absolute left-2 top-1/2 -translate-y-1/2 text-zinc-100 hover:text-white active:text-white text-2xl leading-none bg-black/50 hover:bg-black/70 active:bg-black/70 active:scale-[0.92] transition-[background-color,color,transform] duration-150"
                      aria-label="Previous photo"
                    >
                      &#8249;
                    </IconButton>
                    <IconButton
                      onClick={() => {
                        const gallery = selectedPhoto.gallery!;
                        const i = (selectedPhoto.galleryIndex! + 1) % gallery.length;
                        setSelectedPhoto({
                          url: gallery[i].url,
                          contentType: "cleanup_log_photo",
                          contentId: gallery[i].contentId,
                          gallery,
                          galleryIndex: i,
                        });
                      }}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-100 hover:text-white active:text-white text-2xl leading-none bg-black/50 hover:bg-black/70 active:bg-black/70 active:scale-[0.92] transition-[background-color,color,transform] duration-150"
                      aria-label="Next photo"
                    >
                      &#8250;
                    </IconButton>
                    <div className="absolute bottom-2 left-1/2 -translate-x-1/2 text-zinc-300 text-xs tabular-nums bg-black/50 px-2 py-0.5 rounded-full">
                      {selectedPhoto.galleryIndex + 1} / {selectedPhoto.gallery.length}
                    </div>
                  </>
                )}
              </div>
              {selectedPhoto.contentType && selectedPhoto.contentId && (
                <ReportPhotoButton
                  contentType={selectedPhoto.contentType}
                  contentId={selectedPhoto.contentId}
                  photoUrl={selectedPhoto.url}
                  userId={userId ?? null}
                  onHidden={() => setSelectedPhoto(null)}
                />
              )}
            </div>
          </div>
        </BodyPortal>
      )}

      {selectedBusiness && (
        <BodyPortal>
          <div
            className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
            onClick={() => setSelectedBusiness(null)}
          >
            <div
              className="relative max-w-sm w-full bg-zinc-900 border border-zinc-700/50 rounded-[20px] p-5 pr-14 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <IconButton
                onClick={() => setSelectedBusiness(null)}
                className="absolute top-3 right-3 bg-black/40 text-white hover:bg-black/60 active:bg-black/60 active:scale-[0.92] transition-[background-color,transform] duration-150 touch-manipulation text-lg leading-none"
                aria-label="Close"
              >
                ×
              </IconButton>
              <div className="flex items-center gap-3 mb-3">
                {selectedBusiness.business.logo_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={selectedBusiness.business.logo_url}
                    alt={selectedBusiness.business.name}
                    className="w-12 h-12 rounded-full object-cover border border-zinc-700/50"
                  />
                ) : (
                  <div className="w-12 h-12 rounded-full bg-emerald-900/60 border border-emerald-700/50 flex items-center justify-center text-xl">
                    🏪
                  </div>
                )}
                <div className="min-w-0">
                  <h3 className="text-lg font-semibold text-white flex items-center gap-1.5 flex-wrap">
                    {selectedBusiness.business.name}
                    {selectedBusiness.business.adults_only && <AdultsOnlyBadge />}
                  </h3>
                  {selectedBusiness.location.label && (
                    <p className="text-xs text-zinc-500">{selectedBusiness.location.label}</p>
                  )}
                </div>
              </div>
              {selectedBusiness.business.adults_only && (
                <p className="text-xs text-red-400 mb-3">
                  🔞 This business can only serve customers who are 21 or older. Please bring valid ID.
                </p>
              )}
              {selectedBusiness.business.description && (
                <p className="text-sm text-zinc-300 mb-3">{selectedBusiness.business.description}</p>
              )}
              {selectedBusiness.location.affordableOfferTitle ? (
                <div className="mb-3 px-3 py-2 rounded-lg bg-amber-900/40 border border-amber-500/70 shadow-[0_0_10px_rgba(251,191,36,0.35)] flex items-center gap-2">
                  <span className="text-base leading-none animate-pulse">🎁</span>
                  <p className="text-sm text-amber-100">
                    <span className="font-semibold">You have enough points!</span> Redeem {selectedBusiness.location.affordableOfferTitle} now.
                  </p>
                </div>
              ) : selectedBusiness.location.activeOfferTitle && (
                <div className="mb-3 px-3 py-2 rounded-lg bg-amber-900/30 border border-amber-700/50 flex items-center gap-2">
                  <span className="text-base leading-none">🎁</span>
                  <p className="text-sm text-amber-200">
                    <span className="font-semibold">Active offer:</span> {selectedBusiness.location.activeOfferTitle}
                  </p>
                </div>
              )}
              <div className="flex flex-wrap items-center gap-2">
                {selectedBusiness.business.website_url && (
                  <a
                    href={selectedBusiness.business.website_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 min-h-11 px-4 rounded-full bg-zinc-800 text-sm font-semibold text-zinc-200 transition-[background-color,transform] duration-150 hover:bg-zinc-700 active:bg-zinc-700 active:scale-[0.97] touch-manipulation"
                  >
                    <span aria-hidden="true">🌐</span>
                    Website
                  </a>
                )}
                {selectedBusiness.location.google_maps_url && (
                  <a
                    href={selectedBusiness.location.google_maps_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 min-h-11 px-4 rounded-full bg-zinc-800 text-sm font-semibold text-zinc-200 transition-[background-color,transform] duration-150 hover:bg-zinc-700 active:bg-zinc-700 active:scale-[0.97] touch-manipulation"
                  >
                    <span aria-hidden="true">📍</span>
                    Google Maps
                  </a>
                )}
                <a
                  href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${selectedBusiness.location.lat},${selectedBusiness.location.lng}`)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 min-h-11 px-4 rounded-full bg-zinc-800 text-sm font-semibold text-zinc-200 transition-[background-color,transform] duration-150 hover:bg-zinc-700 active:bg-zinc-700 active:scale-[0.97] touch-manipulation"
                >
                  <span aria-hidden="true">🧭</span>
                  Directions
                </a>
              </div>
              <Link
                href={`/partners/${selectedBusiness.business.slug}`}
                className="mt-4 flex items-center justify-center gap-1.5 w-full min-h-12 px-4 rounded-full bg-zinc-100 hover:bg-white active:bg-white active:scale-[0.97] text-zinc-900 text-sm font-bold transition-[background-color,transform] duration-150 touch-manipulation"
              >
                View offer & redeem
                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                </svg>
              </Link>
            </div>
          </div>
        </BodyPortal>
      )}

      {selectedCleanupEvent && (
        <BodyPortal>
          <div
            className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
            onClick={() => setSelectedCleanupEvent(null)}
          >
            <div
              className="relative max-w-sm w-full bg-zinc-900 border border-zinc-700/50 rounded-xl p-5 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <IconButton
                onClick={() => setSelectedCleanupEvent(null)}
                className="absolute top-3 right-3 bg-black/40 text-white hover:bg-black/60 active:bg-black/60 active:scale-[0.92] transition-[background-color,transform] duration-150 touch-manipulation text-lg leading-none"
                aria-label="Close"
              >
                <span className="-translate-y-[2px]">×</span>
              </IconButton>
              <div className="flex items-center gap-3 mb-3">
                {(selectedCleanupEvent.group_logo_url || selectedCleanupEvent.cohost_groups?.some((g) => g.group_logo_url)) && (
                  <div className="flex items-center -space-x-2 shrink-0">
                    {selectedCleanupEvent.group_logo_url && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={selectedCleanupEvent.group_logo_url}
                        alt={selectedCleanupEvent.group_name}
                        className="w-12 h-12 rounded-full object-cover border border-zinc-700/50 relative shrink-0"
                      />
                    )}
                    {selectedCleanupEvent.cohost_groups?.map((g) => (
                      g.group_logo_url && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          key={g.group_id}
                          src={g.group_logo_url}
                          alt={g.group_name}
                          className="w-12 h-12 rounded-full object-cover border border-zinc-700/50 relative shrink-0"
                        />
                      )
                    ))}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <h3 className="text-lg font-semibold text-white">{selectedCleanupEvent.title}</h3>
                  </div>
                  <Link
                    href={`/groups/${selectedCleanupEvent.group_slug}`}
                    className="text-xs text-sky-400 hover:text-sky-300 active:text-sky-300 transition-colors duration-150"
                  >
                    {selectedCleanupEvent.group_name}
                  </Link>
                  {selectedCleanupEvent.cohost_groups && selectedCleanupEvent.cohost_groups.length > 0 && (
                    <p className="text-xs text-zinc-400 mt-0.5">
                      in partnership with{" "}
                      {selectedCleanupEvent.cohost_groups.map((g, i) => (
                        <span key={g.group_id}>
                          {i > 0 && ", "}
                          <Link href={`/groups/${g.group_slug}`} className="text-sky-400 hover:text-sky-300 active:text-sky-300 transition-colors duration-150">
                            {g.group_name}
                          </Link>
                        </span>
                      ))}
                    </p>
                  )}
                </div>
              </div>
              {selectedCleanupEvent.is_past && (
                <p className="text-sm text-zinc-400 mb-1.5 flex items-center gap-1.5">
                  <span>🕓</span> This event has ended. Check-in is closed.
                </p>
              )}
              {selectedCleanupEvent.scheduled_start && (
                <p className="text-sm text-zinc-300 mb-1.5">
                  {new Date(selectedCleanupEvent.scheduled_start).toLocaleString(undefined, {
                    weekday: "short",
                    month: "short",
                    day: "numeric",
                    hour: "numeric",
                    minute: "2-digit",
                  })}
                  {selectedCleanupEvent.scheduled_end &&
                    ` – ${new Date(selectedCleanupEvent.scheduled_end).toLocaleString(undefined, {
                      hour: "numeric",
                      minute: "2-digit",
                    })}`}
                </p>
              )}
              {selectedCleanupEvent.description && (
                <p className="text-sm text-zinc-300 mb-3">{selectedCleanupEvent.description}</p>
              )}
              {!!(
                (selectedCleanupEvent.total_small_bags ?? 0) + (selectedCleanupEvent.total_large_bags ?? 0)
              ) && (
                  <p className="text-sm text-emerald-400 mb-3 flex items-center gap-1.5">
                    <span>🗑️</span>
                    {(selectedCleanupEvent.total_small_bags ?? 0) + (selectedCleanupEvent.total_large_bags ?? 0)} bags logged so far
                  </p>
                )}
              <Link
                href={`/cleanup-events/${selectedCleanupEvent.id}`}
                className={`mt-3 flex items-center justify-center gap-1.5 w-full px-3 py-2 rounded-lg text-sm font-semibold shadow-sm transition-colors ${selectedCleanupEvent.is_past
                  ? "bg-zinc-700 hover:bg-zinc-600 active:bg-zinc-600 active:scale-[0.97] text-zinc-200"
                  : "bg-sky-500 hover:bg-sky-400 active:bg-sky-400 active:scale-[0.97] text-sky-950"
                  }`}
              >
                {selectedCleanupEvent.is_past ? "View Details" : "View & RSVP"}
                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                </svg>
              </Link>
            </div>
          </div>
        </BodyPortal>
      )}

      {selectedEvent && (() => {
        const isTimedEvent = selectedEvent.event_type === "timed_event";
        const isHotspot = selectedEvent.event_type === "boss_spawn";
        const badgeEmoji = isTimedEvent ? "✨" : (isHotspot ? "🔥" : "⚡");
        const areaCount = eventGeoUnitIds?.[selectedEvent.id]?.length ?? (selectedEvent.geo_unit_id ? 1 : 0);
        const config = selectedEvent.effect_config;
        const multiplier =
          config && typeof config === "object" && !Array.isArray(config) && "multiplier" in config
            ? (config as { multiplier?: number }).multiplier
            : undefined;
        const cardBorderCls = "border-zinc-800";
        const badgeImgBorderCls = isTimedEvent ? "border-amber-700/50" : "border-red-700/50";
        const badgeBgCls = isTimedEvent ? "bg-amber-950/60 border-amber-700/50" : "bg-red-950/60 border-red-700/50";
        const infoTextCls = isTimedEvent ? "text-amber-300" : "text-orange-300";
        return (
          <BodyPortal>
            <div
              className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
              onClick={() => setSelectedEvent(null)}
            >
              <div
                className={`relative overflow-hidden max-w-sm w-full bg-zinc-900 border ${cardBorderCls} rounded-[20px] p-5 pt-6 shadow-elevation-4`}
                onClick={(e) => e.stopPropagation()}
              >
                <span aria-hidden="true" className={`absolute inset-x-0 top-0 h-1.5 ${isTimedEvent ? "bg-amber-400" : "bg-orange-500"}`} />
                <IconButton
                  onClick={() => setSelectedEvent(null)}
                  className="absolute top-3 right-3 bg-black/40 text-white hover:bg-black/60 active:bg-black/60 active:scale-[0.92] transition-[background-color,transform] duration-150 touch-manipulation text-lg leading-none"
                  aria-label="Close"
                >
                  ×
                </IconButton>
                <div className="flex items-center gap-3 mb-3">
                  {selectedEvent.image_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={selectedEvent.image_url}
                      alt={selectedEvent.title}
                      className={`w-12 h-12 rounded-full object-cover border ${badgeImgBorderCls}`}
                    />
                  ) : (
                    <div className={`w-12 h-12 rounded-full border flex items-center justify-center text-xl ${badgeBgCls}`}>
                      {badgeEmoji}
                    </div>
                  )}
                  <h3 className="text-lg font-semibold text-white pr-10">{selectedEvent.title}</h3>
                </div>
                {selectedEvent.description && (
                  <p className="text-sm text-zinc-300 mb-3">{selectedEvent.description}</p>
                )}
                <div className="flex flex-wrap gap-2 text-xs font-bold">
                  {typeof multiplier === "number" && (
                    <span className={`rounded-full border px-3 py-1.5 ${isTimedEvent ? "border-amber-400/40 bg-amber-400/10" : "border-orange-400/40 bg-orange-400/10"} ${infoTextCls}`}>{badgeEmoji} {multiplier}× score</span>
                  )}
                  <span className="rounded-full border border-zinc-700 bg-zinc-800/60 px-3 py-1.5 text-zinc-200">
                    {selectedEvent.ends_at
                      ? `Ends ${new Date(selectedEvent.ends_at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`
                      : "No end date"}
                  </span>
                  {areaCount > 0 && (
                    <span className="rounded-full border border-zinc-700 bg-zinc-800/60 px-3 py-1.5 text-zinc-200">{areaCount} area{areaCount > 1 ? "s" : ""}</span>
                  )}
                </div>
              </div>
            </div>
          </BodyPortal>
        );
      })()}
    </div>
  );
}
