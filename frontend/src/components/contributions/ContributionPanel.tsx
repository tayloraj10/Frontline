"use client";

import InlineTip from "@/components/walkthrough/InlineTip";
import GuideNote, { GUIDE_OUTLINE } from "@/components/onboarding/GuideNote";
import PermissionHelp from "@/components/PermissionHelp";
import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import dynamic from "next/dynamic";
import { AnimatePresence, motion } from "framer-motion";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRouter } from "@/lib/useProgressRouter";
import { hasRouteTrackingCapability, isNativePlatform } from "@/lib/capacitor";
import { createClient } from "@/lib/supabase/client";
import { useGameSettings, SettingValue } from "@/lib/gameSettings";
import { refreshUserPoints } from "@/lib/userPoints";
import { formatPoints } from "@/lib/formatPoints";
import { uploadToR2 } from "@/lib/uploadToR2";
import { analyzeCleanupPhotos, analyzeTrashReportPhoto, uploadedUrl, usePhotoAutofill } from "@/lib/photoAutofill";
import { createCleanupEvent, updateCleanupEvent } from "@/lib/cleanupEvents";
import { EventTimeFormWarnings } from "@/components/cleanups/EventTimeWarning";
import { getIntersectingGeoUnits, type IntersectingGeoUnit, type RouteLineString, type RoutePhoto } from "@/lib/cleanupRoutes";
import { PhotoCaptureInput } from "@/components/contributions/photoCapture";
import { useRouteTracking, type CapturedRoutePhoto, type RouteTrackingSession } from "@/lib/useRouteTracking";
import AddressAutocomplete from "@/app/admin/AddressAutocomplete";
import NearbyPartnersPanel from "@/components/cleanups/NearbyPartnersPanel";
import { useNearbyPartners } from "@/lib/nearbyPartners";
import CohostGroupPicker from "@/components/cleanups/CohostGroupPicker";
import SponsoredAreaPicker, { useSponsoredAreas } from "@/components/cleanups/SponsoredAreaPicker";
import Lightbox from "@/components/Lightbox";
import ExpandableMiniMap from "@/components/map/ExpandableMiniMap";
import IconButton from "@/components/ui/IconButton";
import ConfirmModal from "@/components/ui/ConfirmModal";
import { GuidedStepper, StepperNav, ViewModeToggle, type GuidedStep } from "@/components/ui/GuidedStepper";
import FlowSheet, { FlowFooter, FlowHidden } from "@/components/ui/FlowSheet";
import { ChoiceChips } from "@/components/ui/fields";
import PhotoReadButton from "@/components/contributions/PhotoReadButton";

const MiniMapPreview = dynamic(() => import("@/components/map/MiniMapPreview"), {
  ssr: false,
  loading: () => <div className="w-full h-[100px] rounded-lg bg-zinc-800 animate-pulse" />,
});

const RoutePreviewMap = dynamic(() => import("@/components/map/RoutePreviewMap"), {
  ssr: false,
  loading: () => <div className="w-full h-[140px] rounded-lg bg-zinc-800 animate-pulse" />,
});

// Google's universal directions link opens the native Maps app when one is installed
// (iOS and Android both), falling back to Google Maps in a browser otherwise. In the
// Capacitor wrapper, route it through the system browser instead of the in-app WebView
// so the OS gets a chance to hand it off to a real navigation app.
async function openDirections(lat: number, lng: number) {
  const url = `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
  if (isNativePlatform()) {
    const { Browser } = await import("@capacitor/browser");
    await Browser.open({ url });
    return;
  }
  window.open(url, "_blank");
}

const TrackRouteScreen = dynamic(() => import("@/components/contributions/TrackRouteScreen"), {
  ssr: false,
  loading: () => <div className="w-full h-[70vh] min-h-[420px] rounded-lg bg-zinc-800 animate-pulse" />,
});

function formatElapsedShort(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

function formatDistanceShort(meters: number): string {
  const miles = meters / 1609.34;
  return miles >= 0.1 ? `${miles.toFixed(2)} mi` : `${Math.round(meters)} m`;
}

interface Coords {
  latitude: number;
  longitude: number;
}

// Matches the hex bloom wave duration in CampaignMap.tsx (1.3s) plus a short buffer,
// so the success modal doesn't cover the map before the animation finishes.
const BLOOM_ANIMATION_MS = 1500;

function cleanupValue(smallBags: number, largeBags: number, smallBagValue: number, largeBagValue: number): number {
  return smallBags * smallBagValue + largeBags * largeBagValue;
}

function extractErrorMessage(err: unknown, fallback: string): string {
  if (!(err instanceof Error)) return fallback;
  try {
    const parsed = JSON.parse(err.message);
    if (parsed && typeof parsed.detail === "string") return parsed.detail;
    if (Array.isArray(parsed?.detail) && typeof parsed.detail[0]?.msg === "string") {
      return parsed.detail[0].msg.replace(/^Value error,\s*/, "");
    }
  } catch {
    // not JSON, fall through to generic fallback
  }
  return fallback;
}

const MAP_STYLES = [
  { id: "outdoor", label: "Terrain" },
  { id: "streets", label: "Streets" },
  { id: "hybrid", label: "Satellite" },
] as const;

const CONTRIBUTION_LOCATION_NOUN: Record<string, string> = {
  cleanup: "cleanup",
  photo: "photo",
  registration: "registration",
  advocacy: "action",
  civic_action: "civic action",
  unfollow: "unfollow",
  solarpunk_action: "action",
};

const PANEL_BUTTON: Record<string, { icon: string; label: string }> = {
  cleanup: { icon: "🗑️", label: "Log Cleanup" },
  photo: { icon: "📷", label: "Submit Photo" },
  registration: { icon: "🗳️", label: "Register" },
  advocacy: { icon: "✊", label: "Take Action" },
  civic_action: { icon: "🗽", label: "Log Civic Action" },
  unfollow: { icon: "🧠", label: "Log Unfollow" },
  solarpunk_action: { icon: "🌿", label: "Log Action" },
  solarpunk_photo: { icon: "📸", label: "Spot It" },
};

const MODAL_CONFIG: Record<string, {
  title: string;
  successClaimed: string;
  successUnclaimed: string;
}> = {
  cleanup: {
    title: "Log Cleanup",
    successClaimed: "Cleanup logged!",
    successUnclaimed: "Cleanup logged!",
  },
  photo: {
    title: "Submit Photo",
    successClaimed: "Photo on the map!",
    successUnclaimed: "Photo submitted!",
  },
  registration: {
    title: "Register",
    successClaimed: "Registration logged!",
    successUnclaimed: "Registration logged!",
  },
  advocacy: {
    title: "Take Action",
    successClaimed: "Action logged!",
    successUnclaimed: "Action logged!",
  },
  civic_action: {
    title: "Log Civic Action",
    successClaimed: "Action logged! State progress updated.",
    successUnclaimed: "Action logged!",
  },
  unfollow: {
    title: "Log Unfollow",
    successClaimed: "Unfollow logged! You're on the map.",
    successUnclaimed: "Unfollow logged!",
  },
  solarpunk_action: {
    title: "Log Solarpunk Action",
    successClaimed: "Action logged! Your hex is blooming 🌱",
    successUnclaimed: "Action logged! 🌱",
  },
  solarpunk_photo: {
    title: "Spot It",
    successClaimed: "Photo added to the bloom map! 🌿",
    successUnclaimed: "Photo logged! 🌿",
  },
};

const CIVIC_ACTIONS: { key: string; icon: string; label: string }[] = [
  { key: "register_independent", icon: "🗳️", label: "Register as Independent" },
  { key: "town_hall", icon: "🏛️", label: "Attend a Town Hall" },
  { key: "contact_representative", icon: "📬", label: "Contact Your Rep" },
  { key: "volunteer", icon: "🤝", label: "Volunteer for Civic Org" },
  { key: "visit_landmark", icon: "🗽", label: "Visit a Landmark" },
  { key: "attend_protest", icon: "✊", label: "Attend a Protest" },
  { key: "read_founding_document", icon: "📜", label: "Read a Founding Document" },
];

const SOLARPUNK_ACTIONS: {
  category: string;
  icon: string;
  actions: ({ key: string; label: string; points: number } | { key: string; label: string; link: string })[];
}[] = [
    {
      category: "Energy", icon: "⚡",
      actions: [
        { key: "unplug_electronics", label: "Unplugged unused electronics/chargers when not in use", points: 5 },
        { key: "solar_charger", label: "Used a solar charger for your devices", points: 8 },
        { key: "led_lighting", label: "Switched all lighting to LEDs", points: 10 },
        { key: "energy_audit", label: "Completed a home energy audit", points: 14 },
        { key: "weatherize", label: "Weatherstripped, air-sealed, or upgraded insulation", points: 22 },
        { key: "green_energy", label: "Switched to a green energy tariff/provider", points: 26 },
        { key: "solar_panels", label: "Installed solar panels, or joined a community solar subscription", points: 55 },
      ],
    },
    {
      category: "Food", icon: "🌱",
      actions: [
        { key: "foraged", label: "Foraged or wildcrafted food", points: 6 },
        { key: "plant_based_week", label: "Ate plant-based meals for a full week", points: 10 },
        { key: "saved_seeds", label: "Saved seeds for next season's planting", points: 12 },
        { key: "composted", label: "Started a compost bin", points: 15 },
        { key: "grow_food", label: "Grew your own fruits, vegetables, or herbs for a season", points: 22 },
        { key: "csa_coop", label: "Joined a CSA or food co-op", points: 28 },
        { key: "community_garden", label: "Started or joined a community garden", points: 38 },
      ],
    },
    {
      category: "Transport", icon: "🚲",
      actions: [
        { key: "walk_bike_trip", label: "Walked or biked instead of driving for a trip", points: 5 },
        { key: "carpool", label: "Carpooled or rideshared instead of driving alone", points: 8 },
        { key: "transit_day", label: "Used public transit instead of driving for a day", points: 12 },
        { key: "bike_commute_week", label: "Biked or walked as your commute for a week", points: 18 },
        { key: "car_free_week", label: "Went car-free for a week", points: 26 },
        { key: "transit_month", label: "Used public transit as your primary commute for a month", points: 34 },
        { key: "ev_switch", label: "Replaced a car with an e-bike or EV for regular use", points: 50 },
      ],
    },
    {
      category: "Community", icon: "🤝",
      actions: [
        { key: "help_neighbor", label: "Helped a neighbor with a tangible task (yard work, errands, repairs, childcare)", points: 5 },
        { key: "tool_library", label: "Used or donated to a tool library", points: 8 },
        { key: "repair_cafe", label: "Attended a repair café", points: 12 },
        { key: "mutual_aid", label: "Participated in a mutual aid network (gave or received support)", points: 16 },
        { key: "skill_share", label: "Hosted a skill share", points: 22 },
        { key: "organize_repair_drive", label: "Organized a repair café or mutual aid drive", points: 32 },
        { key: "cooperative", label: "Joined or helped start a cooperative", points: 45 },
      ],
    },
    {
      category: "Nature", icon: "🌳",
      actions: [
        { key: "trash_war_link", label: "Picked up litter or ran a cleanup? Log it in Trash War for credit", link: "/campaigns/trash-war?ref=solarpunk" },
        { key: "bird_house", label: "Built or hung a bird, bee, or bat house", points: 8 },
        { key: "plant_natives", label: "Planted native plants or trees (yard, container, or public space)", points: 16 },
        { key: "remove_invasives", label: "Removed invasive plant species from a natural area", points: 20 },
        { key: "rewild_lawn", label: "Left part of a lawn unmowed or rewilded it with native plants", points: 24 },
        { key: "rain_barrel", label: "Installed a rain barrel or greywater system", points: 34 },
        { key: "habitat_restoration", label: "Led a habitat, wetland, or trail restoration project", points: 45 },
      ],
    },
    {
      category: "Consumption", icon: "♻️",
      actions: [
        { key: "reusable", label: "Brought your own bag, cup, or container instead of using disposable ones", points: 5 },
        { key: "repair_item", label: "Repaired something instead of replacing it", points: 8 },
        { key: "secondhand", label: "Bought something secondhand instead of new", points: 10 },
        { key: "plastic_free_week", label: "Went a full week avoiding single-use plastic and packaging", points: 16 },
        { key: "clothing_swap", label: "Organized or attended a clothing/goods swap", points: 20 },
        { key: "zero_waste_month", label: "Went a full month without single-use plastic or disposable packaging (groceries, takeout, shopping)", points: 28 },
        { key: "zero_waste_initiative", label: "Organized a community-wide zero-waste or repair initiative", points: 38 },
      ],
    },
    {
      category: "Advocacy", icon: "✊",
      actions: [
        { key: "petition", label: "Signed or shared a petition or campaign", points: 5 },
        { key: "contact_official", label: "Contacted an elected official", points: 10 },
        { key: "wrote_article", label: "Wrote about solarpunk values (post, letter, article)", points: 12 },
        { key: "attend_council", label: "Attended a city council or town hall meeting", points: 16 },
        { key: "taught_class", label: "Taught a sustainability workshop or class", points: 24 },
        { key: "organized_event", label: "Organized a community sustainability event (workshop series, fundraiser, tree-planting day)", points: 34 },
        { key: "sustained_campaign", label: "Helped lead a sustained local advocacy campaign or initiative (months-long organizing effort)", points: 48 },
      ],
    },
  ];

interface ContributionPanelProps {
  campaignId: string;
  campaignContributionType: string;
  userId: string | null;
  userGroups?: { id: string; name: string; image_url?: string | null; isAdmin?: boolean }[];
  // Site-wide admin flag (profiles.is_admin) — distinct from the per-group isAdmin above.
  isSiteAdmin?: boolean;
  onEnterPinPicker: (coords: Coords, constrained?: boolean, pinPickerLabel?: string) => void;
  pinPickerActive: boolean;
  placedPinCoords: Coords | null;
  onEnterRoutePicker?: (startCoords?: Coords) => void;
  routePickerActive?: boolean;
  placedRouteVertices?: [number, number][] | null;
  onContributionSubmitted?: (lat: number | null, lng: number | null, value: number, photoUrl?: string, resolvedReportId?: string, newRoute?: { id: string; route: RouteLineString }, isGroupEvent?: boolean, contributionId?: string) => void;
  onContributionRemoved?: (contributionId: string) => void;
  onReportSubmitted?: (lat: number, lng: number, severity: string, photoUrl?: string, reportId?: string) => void;
  onReportRemoved?: (reportId: string) => void;
  onRouteAdded?: (route: { id: string; route: RouteLineString }) => void;
  userLocation?: Coords | null;
  locationError?: number | null;
  requestLocation?: () => boolean;
  activeMapStyle?: string;
  onStyleChange?: (id: string) => void;
  /** Trash War only: restyled pill action buttons. */
  modernActions?: boolean;
  pendingCleanupEventId?: string | null;
  onPendingCleanupEventConsumed?: () => void;
  /** Onboarding checklist "Go": outline the control to tap next, with a short note. */
  pendingAction?: "log" | "report" | "route" | null;
  onPendingActionConsumed?: () => void;
  // Set alongside pendingCleanupEventId when the caller (e.g. a group event's "Track my
  // route" button) wants the contribute modal to open directly in Track mode instead of
  // the default Point mode.
  forceTrackMode?: boolean;
  onForceTrackModeConsumed?: () => void;
  nearbyCleanupEvent?: {
    id: string;
    title: string;
    group_id: string;
    cohost_groups?: { group_id: string; group_name: string; group_slug: string; group_logo_url: string | null }[];
    logging_mode?: "organizer_total" | "individual";
  } | null;
  activeTeamEvent?: {
    id: string;
    title: string;
    submission_mode: "automatic" | "manual_opt_in";
    requires_photo: boolean;
    teamId: string | null;
  } | null;
  clickedReport?: ClickedReport | null;
  onClickedReportConsumed?: () => void;
  onClaimReportUpdated?: (reportId: string, patch: Partial<ClickedReport>) => void;
  onClaimReportResolved?: (reportId: string) => void;
  myActiveClaimReport?: ClickedReport | null;
  // Reports the in-progress Track Route session's live coords up to the parent so
  // the main map can render them while this panel's own modal is closed. Null once
  // tracking isn't active (idle, or the reviewing phase, which has its own map).
  onLiveRouteChange?: (coords: [number, number][] | null) => void;
}

// Trimmed shape of ProblemReportMapData needed by the claim flow — avoids importing the
// full CampaignPageClient type (and its unrelated fields) into this file.
interface ClickedReport {
  id: string;
  severity: string;
  reported_at: string;
  photo_url?: string | null;
  latitude: number;
  longitude: number;
  status: string;
  claimed_by_user_id: string | null;
  claim_before_deadline_at: string | null;
  claim_after_deadline_at: string | null;
  flag_count: number;
  unit_type: string | null;
  reported_by_name: string | null;
}

const METERS_TO_FEET = 3.28084;
const CLAIM_RADIUS_EARTH_METERS = 6371000;

function formatHotspotDistance(distanceM: number, unitType: string | null): string {
  return unitType === "uk_postcode_district"
    ? `${Math.round(distanceM)}m`
    : `${Math.round(distanceM * METERS_TO_FEET)}ft`;
}

function claimDistanceMeters(a: Coords, lat: number, lng: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat - a.latitude);
  const dLng = toRad(lng - a.longitude);
  const lat1 = toRad(a.latitude);
  const lat2 = toRad(lat);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * CLAIM_RADIUS_EARTH_METERS * Math.asin(Math.sqrt(h));
}

function claimRadiusMeters(unitType: string | null, ukMeters: number, usMeters: number): number {
  return unitType === "uk_postcode_district" ? ukMeters : usMeters;
}

// ─── GPS hook ────────────────────────────────────────────────────────────────

function useGPS(
  requestLocation: (() => boolean) | undefined,
  liveCoords: Coords | null | undefined,
  liveErrorCode: number | null | undefined,
) {
  // The map's GeolocateControl (CampaignMap) is the single geolocation source for the
  // whole app — it owns the one continuous watchPosition(). Rather than mirroring its
  // liveCoords/liveErrorCode into local state via effects (which fights React's
  // set-state-in-effect rule and adds a render of lag), status/coords/errorCode are
  // derived directly from the live props each render; `loading` and `manualErrorCode`
  // are the only local state, and both are set exclusively from event handlers
  // (capture/reset) or the timeout callback, never from an effect body.
  const [loading, setLoading] = useState(false);
  const [manualErrorCode, setManualErrorCode] = useState<number | null>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimer = () => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
  };
  useEffect(() => clearTimer, []);

  const coords = liveCoords ?? null;
  const errorCode = liveErrorCode ?? manualErrorCode;
  const status: "idle" | "loading" | "success" | "error" = liveCoords
    ? "success"
    : liveErrorCode != null || manualErrorCode !== null
      ? "error"
      : loading
        ? "loading"
        : "idle";

  const capture = () => {
    if (status === "loading" || liveCoords) return;
    if (typeof navigator !== "undefined" && !navigator.geolocation) {
      setManualErrorCode(0);
      return;
    }
    setManualErrorCode(null);
    setLoading(true);
    clearTimer();

    // requestLocation() can return false transiently — CampaignMap (and its
    // GeolocateControl) loads via next/dynamic and may not have registered its
    // trigger yet when this panel mounts. Retry briefly instead of immediately
    // reporting an error for what's usually just a mount race.
    const attempt = (retriesLeft: number) => {
      if (requestLocation?.()) {
        timeoutRef.current = setTimeout(() => {
          setLoading(false);
          setManualErrorCode(3);
        }, 12000);
        return;
      }
      if (retriesLeft <= 0) {
        setLoading(false);
        setManualErrorCode(4);
        return;
      }
      timeoutRef.current = setTimeout(() => attempt(retriesLeft - 1), 250);
    };
    attempt(16);
  };

  const reset = () => {
    clearTimer();
    setLoading(false);
    setManualErrorCode(null);
  };

  return { coords, status, errorCode, capture, reset };
}


// ─── GPS status indicator ─────────────────────────────────────────────────────

const GPS_ERROR_MSG: Record<number, string> = {
  0: "Location requires HTTPS. Use localhost or deploy with SSL",
  1: "Location blocked. Allow it in your browser/OS settings",
  2: "Location signal unavailable",
  3: "Location timed out",
  4: "Map is still loading. Try again in a moment",
};

function GpsIndicator({
  status,
  coords,
  errorCode,
  onRetry,
}: {
  status: "idle" | "loading" | "success" | "error";
  coords: Coords | null;
  errorCode: number | null;
  onRetry: () => void;
}) {
  if (status === "loading") {
    return (
      <div className="flex items-center gap-2 text-zinc-400 text-sm">
        <span className="w-2 h-2 rounded-full bg-yellow-500 animate-pulse" />
        Capturing location…
      </div>
    );
  }
  if (status === "success" && coords) {
    return (
      <div className="flex items-center gap-2 text-sm">
        <span className="w-2 h-2 rounded-full bg-emerald-500" />
        <span className="text-emerald-400">
          {coords.latitude.toFixed(5)}, {coords.longitude.toFixed(5)}
        </span>
      </div>
    );
  }
  if (status === "error") {
    const msg = (errorCode !== null && GPS_ERROR_MSG[errorCode]) || "Location unavailable";
    return (
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2 text-sm">
          <span className="w-2 h-2 rounded-full bg-red-500 shrink-0" />
          <span className="text-red-400">{msg}</span>
        </div>
        {errorCode === 1 && <PermissionHelp kind="location" />}
        <button onClick={onRetry} className="self-start inline-flex items-center justify-center min-h-11 px-4 rounded-full bg-zinc-800 hover:bg-zinc-700 text-sm font-semibold text-zinc-200 active:scale-[0.97] transition-[background-color,transform] duration-150">
          Try again
        </button>
      </div>
    );
  }
  return null;
}

// ─── Contribute modal ─────────────────────────────────────────────────────────

function ContributeModal({
  campaignId,
  campaignContributionType,
  userId,
  userGroups,
  gps,
  overrideCoords,
  onEnterPinPicker,
  onEnterRoutePicker,
  routeOverride,
  onClose,
  onContributionSubmitted,
  onContributionRemoved,
  activeMapStyle,
  nearbyEvent,
  activeTeamEvent,
  claimedReportId,
  prefillPhotoUrls,
  isSiteAdmin,
  routeTracking,
  forceTrackMode,
  onForceTrackModeConsumed,
  guideRoute,
  onRouteGuideDone,
}: {
  campaignId: string;
  campaignContributionType: string;
  userId: string | null;
  userGroups: { id: string; name: string; image_url?: string | null }[];
  gps: ReturnType<typeof useGPS>;
  overrideCoords: Coords | null;
  onEnterPinPicker: (hasPhoto?: boolean) => void;
  onEnterRoutePicker: () => void;
  routeOverride: RouteLineString | null;
  onClose: () => void;
  onContributionSubmitted?: (lat: number | null, lng: number | null, value: number, photoUrl?: string, resolvedReportId?: string, newRoute?: { id: string; route: RouteLineString }, isGroupEvent?: boolean, contributionId?: string) => void;
  onContributionRemoved?: (contributionId: string) => void;
  activeMapStyle?: string;
  nearbyEvent?: {
    id: string;
    title: string;
    group_id: string;
    cohost_groups?: { group_id: string; group_name: string; group_slug: string; group_logo_url: string | null }[];
    logging_mode?: "organizer_total" | "individual";
  } | null;
  // The campaign's active Team Event, if any — set regardless of whether the viewer has
  // joined a team; teamId is only non-null once they have (see activeTeamEvent below).
  activeTeamEvent?: {
    id: string;
    title: string;
    submission_mode: "automatic" | "manual_opt_in";
    requires_photo: boolean;
    teamId: string | null;
  } | null;
  // Set when arriving from the claim-a-report challenge flow: the report is already
  // resolved server-side by that point, so the proximity nearby-hotspot checkbox below
  // doesn't apply — this is a different report, already claimed and completed.
  claimedReportId?: string | null;
  // Before/after photos already captured (and uploaded to R2) during the claim challenge —
  // prefilled here so the user isn't asked to retake/reselect photos they just took.
  prefillPhotoUrls?: string[];
  isSiteAdmin?: boolean;
  // Owned by the outer, always-mounted ContributionPanel so a live tracking session
  // survives this modal being closed/reopened (navigating back to the main map, an
  // accidental dismiss, or the resume chip re-entering Track mode mid-session).
  routeTracking: RouteTrackingSession;
  // Set alongside nearbyEvent when the caller (e.g. a group event's "Track my route"
  // button) wants this modal to open directly in Track mode rather than defaulting to
  // Point.
  forceTrackMode?: boolean;
  onForceTrackModeConsumed?: () => void;
  // Outlines the Route tab (onboarding checklist "log a route cleanup").
  guideRoute?: boolean;
  onRouteGuideDone?: () => void;
}) {
  const pathname = usePathname();
  const isCleanup = campaignContributionType === "cleanup";
  const isPhoto = campaignContributionType === "photo";
  const isCivicAction = campaignContributionType === "civic_action";
  const isUnfollow = campaignContributionType === "unfollow";
  const needsLocation = isCleanup || isPhoto || isUnfollow;
  const showPhoto = isCleanup || isPhoto || isCivicAction;

  const config = MODAL_CONFIG[campaignContributionType] ?? MODAL_CONFIG.cleanup;

  const { values: gameSettings, loading: settingsLoading } = useGameSettings([
    "small_bag_value",
    "large_bag_value",
    "claim_challenge_multiplier",
    "trash_war_solarpunk_credit",
    "pound_value",
    "vision_autofill_enabled",
    "vision_autofill_public",
  ] as const);
  const bagValuesReady = gameSettings.small_bag_value !== undefined && gameSettings.large_bag_value !== undefined;

  const [fromSolarpunk] = useState(() => {
    if (typeof window === "undefined") return false;
    return new URLSearchParams(window.location.search).get("ref") === "solarpunk";
  });

  const [smallBags, setSmallBags] = useState("1");
  const [largeBags, setLargeBags] = useState("0");
  const smallBagsNum = Number(smallBags) || 0;
  const largeBagsNum = Number(largeBags) || 0;
  const [pounds, setPounds] = useState("");
  const [pointsBasis, setPointsBasis] = useState<"bags" | "granular_bags" | "pounds" | "countable_item">("bags");
  const [bagTypeCounts, setBagTypeCounts] = useState<Record<string, number>>({});
  const [countableItemKey, setCountableItemKey] = useState<string | null>(null);
  const [countableItemCount, setCountableItemCount] = useState("");
  const [pointsBasisOptions, setPointsBasisOptions] = useState<{
    bag_types: { key: string; label: string; size_class: "small" | "large"; point_value: number }[];
    countable_item_types: { key: string; label: string; unit_count: number; points_per_unit: number }[];
  } | null>(null);
  const [notes, setNotes] = useState("");
  const [selectedAction, setSelectedAction] = useState<string | null>(null);
  const [photos, setPhotos] = useState<File[]>([]);
  const [existingPhotoUrls, setExistingPhotoUrls] = useState<string[]>(() => prefillPhotoUrls ?? []);
  // Set when the person edits bag fields, so a late photo count never overwrites their typing.
  const bagsEditedRef = useRef(false);
  const [bagsAutofilled, setBagsAutofilled] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  // Jumps straight into the Track screen on mount when reopened via the "resume tracking"
  // chip (ContributeModal remounts fresh each time mode goes back to "contribute", so this
  // needs to read routeTracking.active at that moment rather than always defaulting to "point").
  const [contributeMode, setContributeMode] = useState<"point" | "route" | "track">(
    routeTracking.active || forceTrackMode ? "track" : "point",
  );
  const [route, setRoute] = useState<RouteLineString | null>(null);
  const [intersectingUnits, setIntersectingUnits] = useState<IntersectingGeoUnit[]>([]);
  const [selectedRouteGeoUnitId, setSelectedRouteGeoUnitId] = useState<string | null>(null);
  const [loadingIntersecting, setLoadingIntersecting] = useState(false);
  const [pendingRoutePhotos, setPendingRoutePhotos] = useState<CapturedRoutePhoto[]>([]);

  // A freshly finished route arrives via routeOverride (set by the parent once the map's
  // route-picker reports "Finish route") — look up which zips it crosses so the user can
  // pick exactly one to credit, mirroring the nearby-hotspot lookup pattern below.
  useEffect(() => {
    if (!routeOverride) return;
    setRoute(routeOverride);
    setSelectedRouteGeoUnitId(null);
    setLoadingIntersecting(true);
    getIntersectingGeoUnits({ campaignId, route: routeOverride })
      .then((units) => {
        setIntersectingUnits(units);
        if (units.length === 1) setSelectedRouteGeoUnitId(units[0].geo_unit_id);
      })
      .catch(() => setIntersectingUnits([]))
      .finally(() => setLoadingIntersecting(false));
  }, [routeOverride, campaignId]);

  // TrackRouteScreen (Track mode) hands off a confirmed, possibly node-edited path directly
  // here, bypassing routeOverride/routePickerActive entirely, since track capture uses its
  // own standalone map instance rather than CampaignMap's lifted route-picker state.
  const hydrateTrackRoute = useCallback(
    (coordinates: [number, number][], photos: CapturedRoutePhoto[]) => {
      const trackedRoute: RouteLineString = { type: "LineString", coordinates };
      setRoute(trackedRoute);
      setPendingRoutePhotos(photos);
      setSelectedRouteGeoUnitId(null);
      setLoadingIntersecting(true);
      getIntersectingGeoUnits({ campaignId, route: trackedRoute })
        .then((units) => {
          setIntersectingUnits(units);
          if (units.length === 1) setSelectedRouteGeoUnitId(units[0].geo_unit_id);
        })
        .catch(() => setIntersectingUnits([]))
        .finally(() => setLoadingIntersecting(false));
    },
    [campaignId],
  );

  const handleTrackRouteConfirmed = (coordinates: [number, number][], photos: CapturedRoutePhoto[]) => {
    hydrateTrackRoute(coordinates, photos);
  };

  // Mirrors the Track tab's own onClick (below) for callers that need the modal to open
  // straight into Track mode, e.g. a group event's "Track my route" button.
  useEffect(() => {
    if (!forceTrackMode) return;
    setContributeMode("track");
    if (routeTracking.phase === "idle") routeTracking.openTracker();
    onForceTrackModeConsumed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [forceTrackMode]);

  // routeTracking.confirm() deliberately no longer resets itself (see the comment on confirm
  // in useRouteTracking.ts) specifically so this can happen: ContributeModal remounts fresh
  // whenever mode goes back to "contribute" (see the comment on contributeMode above), which
  // wipes the local route/pendingRoutePhotos state below even though the user already
  // confirmed a tracked route. Since routeTracking lives above ContributeModal and survives
  // that remount, rehydrate from it here rather than silently submitting without the route's
  // photos (or losing the route entirely). Runs once per mount, only when there's a
  // confirmed-but-not-yet-submitted session waiting.
  useEffect(() => {
    if (routeTracking.phase !== "confirmed" || route) return;
    hydrateTrackRoute(routeTracking.reviewCoords, routeTracking.routePhotos);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(() => {
    if (typeof window !== "undefined") {
      const stored = localStorage.getItem("frontline:contrib:group");
      if (stored === "__individual__") return null;
      if (stored && userGroups.some((g) => g.id === stored)) return stored;
    }
    return userGroups.length === 1 ? userGroups[0].id : null;
  });
  const [viewMode, setViewMode] = useState<"guided" | "full">(() => {
    if (typeof window === "undefined") return "guided";
    return localStorage.getItem("frontline:contribute-cleanup-view-mode") === "full" ? "full" : "guided";
  });
  const changeViewMode = (mode: "guided" | "full") => {
    setViewMode(mode);
    localStorage.setItem("frontline:contribute-cleanup-view-mode", mode);
  };
  // Also resume-aware, for the same reason as contributeMode above: jumps straight to
  // the "How & Where" step (which holds the Track tab/screen) when reopened mid-session.
  const [guidedStep, setGuidedStep] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<"success" | "outside" | null>(null);
  const [teamEventExcludedReason, setTeamEventExcludedReason] = useState<string | null>(null);
  const [hotspotCleared, setHotspotCleared] = useState(false);
  const [submittedContributionId, setSubmittedContributionId] = useState<string | null>(null);
  const [firstCleanupBonusPoints, setFirstCleanupBonusPoints] = useState<number | null>(null);
  const [firstCleanupBonusPreview, setFirstCleanupBonusPreview] = useState<number | null>(null);
  const [undoing, setUndoing] = useState(false);
  const [undone, setUndone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nearbyReport, setNearbyReport] = useState<{ id: string; distance_m: number; unit_type: string | null } | null>(null);
  const [resolveHotspot, setResolveHotspot] = useState(true);
  const [photoPreviews, setPhotoPreviews] = useState<string[]>([]);
  const [activeMultiplier, setActiveMultiplier] = useState<{ multiplier: number; title: string; kind: "bonus_spot" | "event" } | null>(null);
  const [teamAreaCheck, setTeamAreaCheck] = useState<{ has_boundary: boolean; inside: boolean } | null>(null);
  const [appliedMultiplier, setAppliedMultiplier] = useState<{ multiplier: number; title: string } | null>(null);
  const [valueFlash, setValueFlash] = useState(false);
  const [celebrate, setCelebrate] = useState(false);
  // Mirrors the nearbyReport claim checkbox below, but for proximity-detected events: the
  // user is opted in by default (matches how being physically at an event implies intent
  // to contribute to it) and can uncheck to log a separate, unrelated cleanup instead.
  const [useNearbyEvent, setUseNearbyEvent] = useState(true);
  useEffect(() => setUseNearbyEvent(true), [nearbyEvent?.id]);

  // A proximity-detected nearby event the user has opted into via the checkbox below.
  const effectiveEventId = useNearbyEvent ? nearbyEvent?.id ?? null : null;
  const isEventMode = isCleanup && Boolean(effectiveEventId);

  // Team Event: only relevant once the viewer has actually joined a team for it (teamId set).
  // Both "automatic" and "manual_opt_in" mode mirror the nearby-event checkbox: pre-checked
  // (opt-in by default) so a joined participant's cleanups count toward their team without
  // extra effort, but always uncheckable to log an unrelated cleanup instead — users should
  // never be locked into an event they happen to be a member of.
  const joinedTeamEvent = isCleanup && activeTeamEvent?.teamId ? activeTeamEvent : null;
  const [useTeamEvent, setUseTeamEvent] = useState(true);
  const [confirmLeaveForTeamEvent, setConfirmLeaveForTeamEvent] = useState(false);
  const router = useRouter();
  useEffect(() => setUseTeamEvent(true), [joinedTeamEvent?.id]);
  const effectiveTeamEventId = joinedTeamEvent && useTeamEvent ? joinedTeamEvent.id : null;
  const isTeamEventMode = Boolean(effectiveTeamEventId);

  // When logging toward a co-hosted event, default the credit-group pill to whichever
  // host group the user belongs to, preferring the primary host over a co-host —
  // mirrors the backend's _group_for_credit preference order used for organizer-logged
  // contributions. Only fires if the user actually belongs to a host group; otherwise
  // leaves whatever default (localStorage / single-group) was already selected.
  useEffect(() => {
    if (!isEventMode || !nearbyEvent) return;
    const hostGroupIds = [nearbyEvent.group_id, ...(nearbyEvent.cohost_groups?.map((g) => g.group_id) ?? [])];
    const preferredGroupId = hostGroupIds.find((id) => userGroups.some((g) => g.id === id));
    if (preferredGroupId) setSelectedGroupId(preferredGroupId);
  }, [isEventMode, nearbyEvent, userGroups]);

  const isRouteMode = isCleanup && (contributeMode === "route" || contributeMode === "track");

  // Tracked routes against a team-log (organizer_total) event are purely a fun,
  // decorative comparison — they never contribute to the team's official total,
  // so they skip bag/pound metrics entirely rather than being blocked outright.
  const isDecorativeTeamTrack =
    isRouteMode && contributeMode === "track" && !!nearbyEvent && useNearbyEvent && nearbyEvent.logging_mode === "organizer_total";

  // Route mode's multiplier comes from whichever zip the user has chosen to credit, using
  // the per-zip active_multiplier data returned alongside the intersecting-zips lookup —
  // never from submitCoords, which in route mode reflects a stale GPS/pin location that may
  // be nowhere near the drawn route.
  const selectedRouteMultiplier = isRouteMode
    ? intersectingUnits.find((u) => u.geo_unit_id === selectedRouteGeoUnitId)?.active_multiplier ?? null
    : null;

  // Scoring never applies a hotspot bonus to an event-linked contribution — only the
  // display banner below uses raw activeMultiplier so it can still show it informationally.
  // Route mode ignores the point-based activeMultiplier entirely (stale GPS/pin location)
  // in favor of selectedRouteMultiplier, computed above from the chosen zip.
  const effectiveMultiplier =
    effectiveEventId || effectiveTeamEventId ? null : isRouteMode ? selectedRouteMultiplier : activeMultiplier;

  const submitCoords = overrideCoords ?? gps.coords;
  const granularBagsValue = pointsBasisOptions
    ? pointsBasisOptions.bag_types.reduce((sum, bt) => sum + (bagTypeCounts[bt.key] ?? 0) * bt.point_value, 0)
    : 0;
  const countableItemNum = Number(countableItemCount) || 0;
  const selectedCountableItem = pointsBasisOptions?.countable_item_types.find((i) => i.key === countableItemKey) ?? null;
  const countableItemValue = selectedCountableItem
    ? Math.floor(countableItemNum / selectedCountableItem.unit_count) * selectedCountableItem.points_per_unit
    : 0;
  const poundsValue = (Number(pounds) || 0) * (gameSettings.pound_value ?? 0.5);
  const baseValue = isCleanup && bagValuesReady
    ? pointsBasis === "granular_bags"
      ? granularBagsValue
      : pointsBasis === "countable_item"
        ? countableItemValue
        : pointsBasis === "pounds"
          ? poundsValue
          : cleanupValue(smallBagsNum, largeBagsNum, gameSettings.small_bag_value!, gameSettings.large_bag_value!)
    : 0;
  // Mirrors record_contribution: the claim-challenge bonus and an active hotspot
  // multiplier don't stack — take whichever is larger, not their product.
  const challengeMultiplier = isCleanup && claimedReportId ? gameSettings.claim_challenge_multiplier ?? 1 : 1;
  const combinedMultiplier = Math.max(effectiveMultiplier?.multiplier ?? 1, challengeMultiplier);
  const finalValue = baseValue * combinedMultiplier;
  const displayValue = finalValue + (firstCleanupBonusPreview ?? 0);

  // Flash the territory-value number whenever a hotspot bonus kicks it up, so the
  // extra points are legible as an event, not just a bigger static number.
  const prevFinalValueRef = useRef(finalValue);
  useEffect(() => {
    if (effectiveMultiplier && prevFinalValueRef.current !== finalValue) {
      setValueFlash(true);
      const t = setTimeout(() => setValueFlash(false), 400);
      prevFinalValueRef.current = finalValue;
      return () => clearTimeout(t);
    }
    prevFinalValueRef.current = finalValue;
  }, [finalValue, effectiveMultiplier]);

  // Offer to claim a nearby reported hotspot as cleaned up, without assuming it — the
  // user decides whether this cleanup is for that report or just a separate one.
  // Point-mode only — route mode has no single GPS/pin location to key this off of, and
  // is handled instead by the per-zip active_multiplier data on intersectingUnits below.
  useEffect(() => {
    if (!isCleanup || isRouteMode || !submitCoords || claimedReportId) {
      setNearbyReport(null);
      return;
    }
    const controller = new AbortController();
    fetch(
      `${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/contributions/nearby-hotspot?campaign_id=${campaignId}&lat=${submitCoords.latitude}&lng=${submitCoords.longitude}`,
      { signal: controller.signal },
    )
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => setNearbyReport(data?.nearby_report ?? null))
      .catch(() => { });
    return () => controller.abort();
  }, [isCleanup, isRouteMode, campaignId, submitCoords?.latitude, submitCoords?.longitude, claimedReportId]);

  // Advertise the new-user first-cleanup bonus (migration 097) up front, so it reads as an
  // incentive rather than a surprise buried in the success screen. Fetched once per mount;
  // this is a preview only, the authoritative eligibility check happens again server-side
  // at submit time.
  useEffect(() => {
    if (!isCleanup || !userId) {
      setFirstCleanupBonusPreview(null);
      return;
    }
    const controller = new AbortController();
    fetch(
      `${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/contributions/first-action-bonus-eligibility?user_id=${userId}`,
      { signal: controller.signal },
    )
      .then((res) => (res.ok ? res.json() : null))
      .then((data) =>
        setFirstCleanupBonusPreview(data?.first_cleanup_bonus_eligible ? data.first_cleanup_bonus_value : null),
      )
      .catch(() => { });
    return () => controller.abort();
  }, [isCleanup, userId]);

  // Check whether the submit location is inside an active boss-spawn hotspot, so the
  // dialog can show the same score multiplier that /contributions/submit will apply.
  // Fetched regardless of event linkage so a hotspot can still be surfaced informationally
  // alongside an event banner; scoring itself still zeroes this out via effectiveMultiplier
  // below (group cleanup events never carry a bonus multiplier, mirroring
  // apply_multiplier=cleanup_event_id is None server-side). Point-mode only — see isRouteMode
  // note above; route mode's multiplier comes from the selected zip's active_multiplier.
  useEffect(() => {
    if (!isCleanup || isRouteMode || !submitCoords) {
      setActiveMultiplier(null);
      return;
    }
    const controller = new AbortController();
    fetch(
      `${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/events/campaign/${campaignId}/active-multiplier?lat=${submitCoords.latitude}&lng=${submitCoords.longitude}`,
      { signal: controller.signal },
    )
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => setActiveMultiplier(data?.active ? { multiplier: data.multiplier, title: data.title, kind: data.kind } : null))
      .catch(() => { });
    return () => controller.abort();
  }, [isCleanup, isRouteMode, campaignId, submitCoords?.latitude, submitCoords?.longitude]);

  // Warn before submit if the chosen location falls outside the joined team's assigned
  // geofence — mirrors the server's soft-exclude check in contributions.submit_contribution,
  // so the user finds out before submitting instead of after (via team_event_excluded_reason).
  // Point mode checks the single pin/GPS location; route mode requires every point of the
  // drawn/tracked route to fall inside the geofence for the route to count.
  useEffect(() => {
    if (!isCleanup || !joinedTeamEvent?.teamId) {
      setTeamAreaCheck(null);
      return;
    }
    if (isRouteMode) {
      if (!route || route.coordinates.length === 0) {
        setTeamAreaCheck(null);
        return;
      }
      const controller = new AbortController();
      fetch(`${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/team-events/${joinedTeamEvent.id}/check-area-route`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({ team_id: joinedTeamEvent.teamId, points: route.coordinates }),
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => setTeamAreaCheck(data ?? null))
        .catch(() => { });
      return () => controller.abort();
    }
    if (!submitCoords) {
      setTeamAreaCheck(null);
      return;
    }
    const controller = new AbortController();
    fetch(
      `${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/team-events/${joinedTeamEvent.id}/check-area?team_id=${joinedTeamEvent.teamId}&lat=${submitCoords.latitude}&lng=${submitCoords.longitude}`,
      { signal: controller.signal },
    )
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => setTeamAreaCheck(data ?? null))
      .catch(() => { });
    return () => controller.abort();
  }, [isCleanup, isRouteMode, route, submitCoords?.latitude, submitCoords?.longitude, joinedTeamEvent?.id, joinedTeamEvent?.teamId]);

  useEffect(() => {
    setResolveHotspot(true);
  }, [nearbyReport?.id]);

  useEffect(() => {
    const urls = photos.map((p) => URL.createObjectURL(p));
    setPhotoPreviews(urls);
    return () => urls.forEach((u) => URL.revokeObjectURL(u));
  }, [photos]);

  // Site admins get it first; vision_autofill_public opens it to everyone.
  const autofillOn = gameSettings.vision_autofill_enabled === 1 && isCleanup && Boolean(userId)
    && (gameSettings.vision_autofill_public === 1 || Boolean(isSiteAdmin));
  const autofill = usePhotoAutofill(photos, analyzeCleanupPhotos, (result) => {
    if (bagsEditedRef.current || result.small_bags + result.large_bags === 0) return;
    setSmallBags(String(result.small_bags));
    setLargeBags(String(result.large_bags));
    setBagsAutofilled(true);
  }, autofillOn);
  const countBagsFromPhotos = () => {
    bagsEditedRef.current = false;
    autofill.run();
  };
  const removePhoto = (index: number) => {
    setPhotos((prev) => prev.filter((_, i) => i !== index));
    if (photos.length === 1 && bagsAutofilled && !bagsEditedRef.current) {
      setSmallBags("1");
      setLargeBags("0");
      setBagsAutofilled(false);
    }
  };
  const autofillBagCount = autofill.result ? autofill.result.small_bags + autofill.result.large_bags : 0;
  const autofillStatus = !autofill.result
      ? null
      : autofillBagCount === 0
        ? "We couldn't count any bags in that photo, so enter them yourself."
        : `Your photo shows ${autofill.result.small_bags} small and ${autofill.result.large_bags} large ${autofillBagCount === 1 ? "bag" : "bags"}.${bagsAutofilled ? " We filled those in." : ""} This may not be accurate, so please check the counts. ${autofill.result.unclear ? "Some bags were hard to see. " : ""}${autofill.result.note}`;

  // Fetched once for the basis picker below — active bag types + countable item types.
  useEffect(() => {
    if (!isCleanup) return;
    fetch(`${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/contributions/points-basis-options`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => setPointsBasisOptions(data))
      .catch(() => { });
  }, [isCleanup]);

  useEffect(() => {
    if (countableItemKey || !pointsBasisOptions?.countable_item_types.length) return;
    setCountableItemKey(pointsBasisOptions.countable_item_types[0].key);
  }, [pointsBasisOptions, countableItemKey]);

  const canSubmit = (() => {
    if (submitting) return false;
    if (isCleanup && !bagValuesReady) return false;
    if (isRouteMode) {
      if (!route || !selectedRouteGeoUnitId) return false;
    } else if ((isCleanup || isPhoto) && !submitCoords) return false;
    if (isCleanup && !isDecorativeTeamTrack && (smallBagsNum < 0 || largeBagsNum < 0 || Number(pounds || 0) < 0)) return false;
    if (isCleanup && !isDecorativeTeamTrack && pointsBasis === "bags" && smallBagsNum + largeBagsNum <= 0) return false;
    const hasPhoto = photos.length > 0 || existingPhotoUrls.length > 0;
    if (isCleanup && !isDecorativeTeamTrack && pointsBasis !== "bags" && !hasPhoto) return false;
    if (isCleanup && !isDecorativeTeamTrack && pointsBasis === "granular_bags" && granularBagsValue <= 0) return false;
    if (isCleanup && !isDecorativeTeamTrack && pointsBasis === "pounds" && !(Number(pounds || 0) > 0)) return false;
    if (isCleanup && !isDecorativeTeamTrack && pointsBasis === "countable_item" && (!countableItemKey || countableItemNum <= 0)) return false;
    if (isPhoto && photos.length === 0) return false;
    if (isCivicAction && !selectedAction) return false;
    if (isUnfollow && !notes.trim()) return false;
    if (isCleanup && !isDecorativeTeamTrack && nearbyEvent && useNearbyEvent && nearbyEvent.logging_mode === "organizer_total") return false;
    if (isTeamEventMode && joinedTeamEvent?.requires_photo && photos.length === 0 && existingPhotoUrls.length === 0) return false;
    return true;
  })();

  const handleSubmit = async () => {
    if (!canSubmit || !userId) return;
    setSubmitting(true);
    setError(null);
    setUndone(false);
    setSubmittedContributionId(null);
    // Capture whether a hotspot bonus was active right now, before the async submit
    // resolves, so the success screen's celebration matches what was actually scored.
    setAppliedMultiplier(isCleanup ? effectiveMultiplier : null);

    try {
      const newlyUploadedUrls = photos.length > 0 ? await Promise.all(photos.map((p) => uploadedUrl(p))) : [];
      const photoUrls = [...existingPhotoUrls, ...newlyUploadedUrls];

      // Dev-sample route photos are already-hosted URLs (kind "uploaded"); real
      // in-tracking captures are still bare Files (kind "captured") until now.
      const uploadedRoutePhotos =
        pendingRoutePhotos.length > 0
          ? await Promise.all(
            pendingRoutePhotos.map(async (p) =>
              p.kind === "uploaded"
                ? { url: p.url, lat: p.lat, lng: p.lng }
                : { url: await uploadToR2(p.file), lat: p.lat, lng: p.lng },
            ),
          )
          : [];

      // canSubmit already requires bagValuesReady for cleanups, so these are guaranteed
      // defined by the time handleSubmit can run. The server recomputes the authoritative
      // value from points_basis regardless of what's sent here.
      const value = isCleanup ? (isDecorativeTeamTrack ? 0 : baseValue) : 1;
      const computedNotes = isCivicAction ? selectedAction : (notes.trim() || null);

      const body: Record<string, unknown> = {
        campaign_id: campaignId,
        user_id: userId,
        group_id: selectedGroupId,
        contribution_type: campaignContributionType,
        value,
        photo_url: photoUrls[0] ?? null,
        notes: computedNotes,
      };

      if (isCleanup) {
        if (!isDecorativeTeamTrack) {
          body.points_basis = pointsBasis;
          if (pointsBasis === "granular_bags") {
            body.bag_type_counts = bagTypeCounts;
          } else if (pointsBasis === "countable_item") {
            body.countable_item_key = countableItemKey;
            body.countable_item_count = countableItemNum;
          } else {
            body.small_bags = smallBagsNum;
            body.large_bags = largeBagsNum;
          }
          if (pounds.trim()) body.pounds = Number(pounds);
        }
        if (photoUrls.length > 1) body.photo_urls = photoUrls;
        if (nearbyReport && resolveHotspot) body.resolve_report_id = nearbyReport.id;
        if (claimedReportId) body.claimed_report_id = claimedReportId;
        if (fromSolarpunk) body.from_solarpunk_redirect = true;
      }

      if (effectiveTeamEventId) body.team_event_id = effectiveTeamEventId;

      if (isRouteMode && route && selectedRouteGeoUnitId) {
        body.route = route;
        body.route_geo_unit_id = selectedRouteGeoUnitId;
        if (uploadedRoutePhotos.length > 0) body.route_photos = uploadedRoutePhotos satisfies RoutePhoto[];
      } else if (submitCoords) {
        body.latitude = submitCoords.latitude;
        body.longitude = submitCoords.longitude;
      }

      if (effectiveEventId) body.cleanup_event_id = effectiveEventId;

      const res = await fetch(
        `${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/contributions/submit`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      if (!res.ok) throw new Error(await res.text());
      const data = (await res.json()) as {
        claimed_territory: boolean;
        hotspot_cleared?: boolean;
        cleanup_id?: string;
        contribution_id?: string;
        team_event_excluded_reason?: string | null;
        first_cleanup_bonus_points?: number | null;
      };

      onContributionSubmitted?.(
        submitCoords?.latitude ?? null,
        submitCoords?.longitude ?? null,
        value,
        photoUrls[0] ?? undefined,
        data.hotspot_cleared && nearbyReport ? nearbyReport.id : undefined,
        isRouteMode && route && data.cleanup_id ? { id: data.cleanup_id, route } : undefined,
        Boolean(effectiveEventId),
        data.contribution_id,
      );
      // The confirmed track-route session (kept alive since confirm() specifically to survive
      // a ContributeModal remount) is only fully done with once the submission succeeds.
      if (contributeMode === "track") routeTracking.reset();
      setHotspotCleared(Boolean(data.hotspot_cleared));
      setSubmittedContributionId(data.contribution_id ?? null);
      setTeamEventExcludedReason(data.team_event_excluded_reason ?? null);
      setFirstCleanupBonusPoints(data.first_cleanup_bonus_points ?? null);
      setResult((isPhoto || data.claimed_territory) ? "success" : "outside");
      // Re-read the authoritative balance (rather than computing the delta client-side,
      // which would need to duplicate the trigger's multiplier/hotspot/event-mode logic)
      // so the header badge updates instantly instead of waiting for a page refresh.
      refreshUserPoints(userId);
    } catch {
      setError("Submission failed. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  useEffect(() => {
    if (result === "success" && appliedMultiplier) {
      const t = setTimeout(() => setCelebrate(true), 50);
      return () => clearTimeout(t);
    }
    setCelebrate(false);
  }, [result, appliedMultiplier]);

  const handleUndo = async () => {
    if (!submittedContributionId || !userId) return;
    setUndoing(true);
    try {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/contributions/${submittedContributionId}?user_id=${userId}`,
        { method: "DELETE" },
      );
      if (!res.ok) throw new Error();
      setUndone(true);
      onContributionRemoved?.(submittedContributionId);
      refreshUserPoints(userId);
    } catch {
      setError("Couldn't undo. Please delete it from your activity list instead.");
    } finally {
      setUndoing(false);
    }
  };

  if (result) {
    return (
      <ModalShell onClose={onClose}>
        <div className="flex flex-col items-center gap-3 py-4">
          <span className="text-4xl">
            {result === "success"
              ? isPhoto ? "🌿" : isCivicAction ? "🗽" : isUnfollow ? "🧠" : "🎉"
              : "✅"}
          </span>
          <p className="text-zinc-100 font-semibold text-center">
            {result === "success" ? config.successClaimed : config.successUnclaimed}
          </p>
          {teamEventExcludedReason === "outside_team_area" && (
            <p className="text-sm text-amber-400/90 text-center max-w-xs">
              This one landed outside your team&apos;s assigned area, so it was logged normally but won&apos;t count toward the event.
            </p>
          )}
          {isCleanup && claimedReportId && (
            <p className={`text-sm font-semibold text-center ${challengeMultiplier >= (appliedMultiplier?.multiplier ?? 1) ? "text-violet-300" : "text-violet-500/50 line-through"}`}>
              🎯 Challenge bonus: <SettingValue value={gameSettings.claim_challenge_multiplier} loading={settingsLoading} />× score
              {challengeMultiplier >= (appliedMultiplier?.multiplier ?? 1) ? " applied!" : " (not applied, hotspot bonus was bigger)"}
            </p>
          )}
          {isCleanup && appliedMultiplier && (
            <p
              className={`text-sm font-semibold text-center transition-all duration-500 ${appliedMultiplier.multiplier > challengeMultiplier
                ? `text-orange-300 ${celebrate ? "opacity-100 scale-100" : "opacity-0 scale-75"}`
                : "text-orange-500/50 line-through"
                }`}
            >
              <span className="inline-block animate-bounce">🔥</span>{" "}
              +{appliedMultiplier.multiplier}× hotspot bonus
              {appliedMultiplier.multiplier > challengeMultiplier ? " applied!" : claimedReportId ? " (not applied, challenge bonus was bigger)" : " applied!"}
            </p>
          )}
          {isCleanup && hotspotCleared && (
            <p className="text-sm text-orange-400 font-semibold text-center">🔥 Hotspot cleared!</p>
          )}
          {isCleanup && isEventMode && (
            <p className="text-sm text-sky-400 font-semibold text-center">📅 Counted toward the event</p>
          )}
          {isCleanup && isTeamEventMode && (
            <p className="text-sm text-emerald-400 font-semibold text-center">🏁 Counted toward {joinedTeamEvent?.title}</p>
          )}
          {isCleanup && firstCleanupBonusPoints ? (
            <p className="text-sm text-emerald-400 font-semibold text-center">
              🎉 First cleanup bonus! +{firstCleanupBonusPoints} pts
            </p>
          ) : null}
          {isCleanup && fromSolarpunk && (
            <>
              <p className="text-xs text-lime-400 text-center">+<SettingValue value={gameSettings.trash_war_solarpunk_credit} loading={settingsLoading} /> Solarpunk bloom points earned 🌱</p>
              <Link
                href="/campaigns/solarpunk"
                className="mt-1 text-sm text-lime-400 hover:text-lime-300 active:text-lime-300 transition-colors duration-150 font-medium"
              >
                🌱 Check out Solarpunk →
              </Link>
            </>
          )}
          {error && <p className="text-red-400 text-xs text-center">{error}</p>}
          <button onClick={onClose} className="mt-3 w-full min-h-12 rounded-full bg-zinc-100 hover:bg-white text-zinc-900 text-sm font-bold active:scale-[0.97] transition-[background-color,transform] duration-150 touch-manipulation">
            Done
          </button>
          {undone ? (
            <p className="mt-2 text-sm text-zinc-400 font-medium text-center">Undone. This contribution was deleted.</p>
          ) : submittedContributionId ? (
            <UndoButton
              onConfirm={handleUndo}
              busy={undoing}
              label="Submitted by mistake? Undo"
              busyLabel="Undoing…"
              confirmLabel="Yes, undo"
            />
          ) : null}
        </div>
      </ModalShell>
    );
  }

  const cleanupSteps: GuidedStep[] = [
    { key: "where", label: "How & Where" },
    { key: "photo", label: "Photo & Notes" },
    { key: "group", label: "Group & Bags" },
  ];

  const heroSection = (
    <>
      {isCleanup && claimedReportId && (
        <div className="flex flex-col gap-1.5 px-3 py-2 rounded-lg border border-violet-800/60 bg-violet-950/30 text-xs text-violet-300">
          <div className="flex items-center gap-2">
            <span className="text-base shrink-0">🎯</span>
            <span>Challenge complete: {effectiveMultiplier ? "two bonuses are eligible" : "this cleanup earns a score bonus"}:</span>
          </div>
          <div className="flex flex-col gap-1 pl-6">
            <span className={challengeMultiplier >= (effectiveMultiplier?.multiplier ?? 1) ? "font-bold text-violet-200" : "text-violet-400/60 line-through"}>
              {gameSettings.claim_challenge_multiplier ?? challengeMultiplier}× challenge bonus
              {challengeMultiplier >= (effectiveMultiplier?.multiplier ?? 1) && " (applied)"}
            </span>
            {effectiveMultiplier && (
              <span className={effectiveMultiplier.multiplier > challengeMultiplier ? "font-bold text-orange-300" : "text-orange-400/50 line-through"}>
                {effectiveMultiplier.multiplier}× hotspot bonus
                {effectiveMultiplier.multiplier > challengeMultiplier && " (applied)"}
              </span>
            )}
          </div>
          {effectiveMultiplier && (
            <span className="pl-6 text-violet-400/70">Only the larger bonus applies. They don&apos;t stack.</span>
          )}
        </div>
      )}
    </>
  );

  const modeAndLocationSection = (
    <>
      {isCleanup && nearbyEvent && nearbyEvent.logging_mode === "organizer_total" ? (
          contributeMode === "track" ? (
            <label className="flex items-start gap-2 min-h-11 px-3 py-2 rounded-lg border border-violet-700/60 bg-violet-950/30 text-xs text-violet-300 cursor-pointer">
              <input
                type="checkbox"
                checked={useNearbyEvent}
                onChange={(e) => setUseNearbyEvent(e.target.checked)}
                className="mt-0.5 shrink-0"
              />
              <span>
                🛰️ You&apos;re at the event{" "}
                <span className="font-semibold text-violet-200">{nearbyEvent.title}</span>. Your tracked route is just
                for fun, it won&apos;t count toward the team&apos;s total or need any bags/pounds.
                <span className="block text-violet-400/70 mt-0.5">
                  Uncheck this to log a separate, unrelated route instead.
                </span>
              </span>
            </label>
          ) : (
          <label className="flex items-start gap-2 min-h-11 px-3 py-2 rounded-lg border border-amber-700/60 bg-amber-950/30 text-xs text-amber-300 cursor-pointer">
            <input
              type="checkbox"
              checked={useNearbyEvent}
              onChange={(e) => setUseNearbyEvent(e.target.checked)}
              className="mt-0.5 shrink-0"
            />
            <span>
              ⚠️ You&apos;re at the event{" "}
              <span className="font-semibold text-amber-200">{nearbyEvent.title}</span>. The organizer logs one team
              total for everyone at the end. Self-logging here won&apos;t count toward it.
              <span className="block text-amber-400/70 mt-0.5">
                Uncheck this to log a separate, unrelated cleanup instead. Submitting is disabled while this stays checked.
              </span>
            </span>
          </label>
          )
        ) : isCleanup && nearbyEvent && (
          <label className="flex items-start gap-2 min-h-11 px-3 py-2 rounded-lg border border-sky-800/60 bg-sky-950/30 text-xs text-sky-300 cursor-pointer">
            <input
              type="checkbox"
              checked={useNearbyEvent}
              onChange={(e) => setUseNearbyEvent(e.target.checked)}
              className="mt-0.5 shrink-0"
            />
            <span>
              📍 You&apos;re in range of the event{" "}
              <span className="font-semibold text-sky-200">{nearbyEvent.title}</span>. Count this toward it?
              <span className="block text-sky-400/70 mt-0.5">No bonus multiplier applies to event cleanups. Uncheck to log separately.</span>
            </span>
          </label>
        )}

      {isCleanup && activeTeamEvent && !activeTeamEvent.teamId && (
        <button
          type="button"
          onClick={() => (photos.length > 0 ? setConfirmLeaveForTeamEvent(true) : router.push(`/team-events/${activeTeamEvent.id}`))}
          className="flex min-h-11 w-full items-center gap-2 rounded-2xl bg-zinc-800/50 px-3.5 py-2.5 text-left text-xs text-zinc-400 ring-1 ring-inset ring-zinc-700/50 transition-transform active:scale-[0.98] touch-manipulation"
        >
          <span className="min-w-0 flex-1">
            🏁 <span className="font-semibold text-zinc-100">{activeTeamEvent.title}</span> is on.{" "}
            <span className="font-semibold text-emerald-400">Join a team</span> to make this count.
          </span>
        </button>
      )}
      {activeTeamEvent && (
        <ConfirmModal
          open={confirmLeaveForTeamEvent}
          title="Leave this log?"
          message="Joining a team opens the event page. What you've filled in here will be lost."
          confirmLabel="Leave"
          cancelLabel="Stay"
          onConfirm={() => router.push(`/team-events/${activeTeamEvent.id}`)}
          onCancel={() => setConfirmLeaveForTeamEvent(false)}
        />
      )}

      {joinedTeamEvent && (
        <label
          className={`flex min-h-14 cursor-pointer items-center gap-3 rounded-2xl px-3.5 py-3 ring-1 ring-inset transition-colors touch-manipulation ${
            useTeamEvent ? "bg-emerald-400/10 ring-emerald-400/40" : "bg-zinc-800/50 ring-zinc-700/50"
          }`}
        >
          <span className="min-w-0 flex-1">
            <span className={`block text-[11px] font-bold uppercase tracking-wider ${useTeamEvent ? "text-emerald-400" : "text-zinc-500"}`}>
              🏁 Count toward team event
            </span>
            <span className="block text-sm font-semibold text-zinc-100 break-words">{joinedTeamEvent.title}</span>
            <span className="mt-0.5 block text-xs text-zinc-400">
              {joinedTeamEvent.submission_mode === "automatic"
                ? "Counts for your team automatically. Switch off to log separately."
                : "No bonus multiplier applies to team-event cleanups."}
              {joinedTeamEvent.requires_photo && " A photo is required for this event."}
            </span>
          </span>
          <input type="checkbox" checked={useTeamEvent} onChange={(e) => setUseTeamEvent(e.target.checked)} className="peer sr-only" />
          <span
            aria-hidden
            className={`relative h-7 w-12 shrink-0 rounded-full transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-emerald-300 ${
              useTeamEvent ? "bg-emerald-500" : "bg-zinc-700"
            }`}
          >
            <span
              className={`absolute left-1 top-1 h-5 w-5 rounded-full bg-white transition-transform ${useTeamEvent ? "translate-x-5" : ""}`}
            />
          </span>
        </label>
      )}

      {effectiveTeamEventId && teamAreaCheck?.has_boundary && !teamAreaCheck.inside && (
        <div className="flex items-start gap-2 px-3 py-2 rounded-lg border border-amber-800/60 bg-amber-950/30 text-xs text-amber-300">
          <span className="text-base shrink-0">⚠️</span>
          <span>
            This location is outside <span className="font-semibold text-amber-200">{joinedTeamEvent?.title}</span>&apos;s assigned area.
            It&apos;ll still save as a cleanup, but won&apos;t count toward the event or your team.
          </span>
        </div>
      )}

      {isCleanup && activeMultiplier && (
        effectiveEventId || effectiveTeamEventId ? (
          <div className="flex items-center gap-2 px-3 py-2 rounded-lg border border-orange-800/60 bg-orange-950/30 text-xs text-orange-300">
            <span className="text-base shrink-0">🔥</span>
            <span>
              A <span className="font-bold text-orange-200">{activeMultiplier.multiplier}×</span> hotspot is also active here, but event cleanups don&apos;t earn a bonus multiplier.
            </span>
          </div>
        ) : activeMultiplier.kind === "bonus_spot" ? (
          <div className="flex items-center gap-2 px-3 py-2 rounded-lg border border-amber-500/60 bg-amber-950/30 text-xs text-amber-200">
            <span className="text-base shrink-0">💎</span>
            <span>
              BONUS SPOT: cleanups here earn a{" "}
              <span className="font-bold text-amber-100">{activeMultiplier.multiplier}×</span> score multiplier.
            </span>
          </div>
        ) : (
          <div className="flex items-center gap-2 px-3 py-2 rounded-lg border border-orange-800/60 bg-orange-950/30 text-xs text-orange-300">
            <span className="text-base shrink-0">🔥</span>
            <span>
              Hotspot active. Cleanups here earn a{" "}
              <span className="font-bold text-orange-200">{activeMultiplier.multiplier}×</span> score multiplier.
            </span>
          </div>
        )
      )}

      {/* Point / Route toggle — cleanup only */}
      {isCleanup && (
        <div>
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <p className="text-xs text-zinc-500">How are you logging this?</p>
            <InlineTip title="Point, route or track">
              <p><span className="font-semibold text-zinc-200">Point:</span> one spot. Use your location or place a pin on the map.</p>
              <p><span className="font-semibold text-zinc-200">Route:</span> draw the stretch you cleaned on the map.</p>
              <p><span className="font-semibold text-zinc-200">Track (beta):</span> record your route with GPS while you clean.</p>
            </InlineTip>
          </div>
          <div className={`flex items-center ${guideRoute ? "gap-2" : "gap-1"} p-1 bg-zinc-800/60 border border-zinc-700 rounded-lg w-fit`}>
            <button
              type="button"
              onClick={() => setContributeMode("point")}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${contributeMode === "point"
                ? "bg-zinc-600 text-zinc-100"
                : "text-zinc-500 hover:text-zinc-200 active:text-zinc-200"
                }`}
            >
              📍 Point
            </button>
            <button
              type="button"
              onClick={() => { setContributeMode("route"); onRouteGuideDone?.(); }}
              className={`${guideRoute ? GUIDE_OUTLINE : ""} flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${contributeMode === "route"
                ? "bg-zinc-600 text-zinc-100"
                : "text-zinc-500 hover:text-zinc-200 active:text-zinc-200"
                }`}
            >
              🛤️ Route
            </button>
            {(hasRouteTrackingCapability() || process.env.NODE_ENV !== "production") && (
              <button
                type="button"
                onClick={() => {
                  onRouteGuideDone?.();
                  setContributeMode("track");
                  if (routeTracking.phase === "idle") routeTracking.openTracker();
                }}
                className={`${guideRoute ? GUIDE_OUTLINE : ""} flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${contributeMode === "track"
                  ? "bg-zinc-600 text-zinc-100"
                  : "text-zinc-500 hover:text-zinc-200 active:text-zinc-200"
                  }`}
              >
                🛰️ Track
                <span className="px-1 py-0.5 rounded text-[9px] font-bold tracking-wide bg-violet-950/60 border border-violet-700/60 text-violet-300">
                  BETA
                </span>
              </button>
            )}
          </div>
          {guideRoute && (
            <div className="mt-2">
              <GuideNote>
                {hasRouteTrackingCapability() || process.env.NODE_ENV !== "production"
                  ? "Pick Route to draw the stretch you cleaned, or Track to record it with GPS as you go."
                  : "Tap Route, then draw the stretch you cleaned."}
              </GuideNote>
            </div>
          )}
        </div>
      )}

      {/* Location section */}
      {needsLocation && !isRouteMode && (
        <div>
          <p className="text-xs text-zinc-500 mb-1.5">
            {isUnfollow ? "Your location (optional, helps build the global heatmap)" : "Your location"}
          </p>
          <GpsIndicator
            status={gps.status}
            coords={gps.coords}
            errorCode={gps.errorCode}
            onRetry={gps.capture}
          />
          {overrideCoords && (
            <div className="mt-1.5 flex items-center gap-1.5 text-xs text-emerald-400">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
              Adjusted: {overrideCoords.latitude.toFixed(5)}, {overrideCoords.longitude.toFixed(5)}
            </div>
          )}
          {isCleanup && gps.status === "success" && gps.coords && (
            <div className="mt-2 flex items-center gap-2 px-3 py-1 rounded-lg border border-amber-800/60 bg-amber-950/30 text-[10px] text-amber-300">
              {photos.length > 0 || existingPhotoUrls.length > 0
                ? "Photo attached, the pin can go anywhere on the map."
                : "Without a photo the pin must stay in your ZIP code. The blue outline on the map is the boundary."}
            </div>
          )}
          {submitCoords && (
            <div className="mt-2">
              <ExpandableMiniMap
                lat={submitCoords.latitude}
                lng={submitCoords.longitude}
                styleId={activeMapStyle}
                you={gps.coords}
                onMovePin={
                  gps.status === "success" && gps.coords
                    ? () => onEnterPinPicker(photos.length > 0 || existingPhotoUrls.length > 0)
                    : undefined
                }
                zoneCampaignId={isCleanup && photos.length === 0 && existingPhotoUrls.length === 0 ? campaignId : undefined}
              />
            </div>
          )}
          {gps.status === "success" && gps.coords && (
            <button
              type="button"
              onClick={() => onEnterPinPicker(photos.length > 0 || existingPhotoUrls.length > 0)}
              className="mt-2 flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border border-emerald-400/50 bg-emerald-400/10 px-4 text-sm font-bold text-emerald-300 hover:bg-emerald-400/20 active:scale-[0.98] transition-[background-color,transform] duration-150 touch-manipulation"
            >
              📍 {overrideCoords ? "Move the pin again" : "Wrong spot? Move the pin"}
            </button>
          )}
        </div>
      )}

      {isRouteMode && (
        <div className={!route && contributeMode === "track" ? "-mt-2" : undefined}>
          {!route && contributeMode === "track" ? (
            <TrackRouteScreen
              session={routeTracking}
              currentCoords={gps.coords ? [gps.coords.longitude, gps.coords.latitude] : null}
              onConfirm={handleTrackRouteConfirmed}
              onCancel={() => setContributeMode("point")}
            />
          ) : !route ? (
            <button
              type="button"
              onClick={onEnterRoutePicker}
              className="w-full min-h-12 inline-flex items-center justify-center gap-2 rounded-full bg-emerald-500 hover:bg-emerald-400 text-white text-sm font-bold active:scale-[0.97] transition-[background-color,transform] duration-150 touch-manipulation"
            >
              🛤️ Draw route on map
            </button>
          ) : (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="text-xs text-emerald-400 flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                  Route drawn ({route.coordinates.length} node{route.coordinates.length === 1 ? "" : "s"})
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setRoute(null);
                    if (contributeMode !== "track") onEnterRoutePicker();
                  }}
                  className="inline-flex items-center justify-center min-h-11 px-4 rounded-full bg-zinc-800 hover:bg-zinc-700 text-sm font-semibold text-zinc-200 active:scale-[0.97] transition-[background-color,transform] duration-150"
                >
                  Redraw
                </button>
              </div>
              <RoutePreviewMap coordinates={route.coordinates} heightClassName="h-[140px]" interactive />
              {loadingIntersecting ? (
                <p className="text-xs text-zinc-500">Finding zips along your route…</p>
              ) : intersectingUnits.length === 0 ? (
                <p className="text-xs text-orange-400">This route doesn&apos;t cross any known zips. Try drawing within the campaign area.</p>
              ) : (
                <div>
                  <p className="text-xs text-zinc-500 mb-1.5">Credit which zip?</p>
                  <div className="flex flex-wrap gap-1.5">
                    {intersectingUnits.map((u) => (
                      <button
                        key={u.geo_unit_id}
                        type="button"
                        onClick={() => setSelectedRouteGeoUnitId(u.geo_unit_id)}
                        title={u.active_multiplier ? `${u.active_multiplier.title} · ${u.active_multiplier.multiplier}x` : undefined}
                        className={`px-2.5 py-1 rounded-full text-xs font-medium border transition-colors flex items-center gap-1 ${selectedRouteGeoUnitId === u.geo_unit_id
                          ? "bg-emerald-900/60 border-emerald-600 text-emerald-300"
                          : "bg-transparent border-zinc-700 text-zinc-500 hover:border-zinc-500 active:border-zinc-500 active:scale-[0.95]"
                          }`}
                      >
                        {u.display_name}
                        {u.active_multiplier && (
                          <span className="text-amber-400">🔥{u.active_multiplier.multiplier}x</span>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {isCleanup && nearbyReport && (
        <label className="flex items-start gap-2 min-h-11 px-3 py-2 rounded-lg border border-orange-800/60 bg-orange-950/30 text-xs text-orange-300 cursor-pointer">
          <input
            type="checkbox"
            checked={resolveHotspot}
            onChange={(e) => setResolveHotspot(e.target.checked)}
            className="mt-0.5 shrink-0"
          />
          <span>
            🔥 There&apos;s a trash report ~{formatHotspotDistance(nearbyReport.distance_m, nearbyReport.unit_type)} away. Mark it as cleaned up?
            <span className="block text-orange-400/70 mt-0.5">Uncheck if this is a separate cleanup.</span>
          </span>
        </label>
      )}

      {/* Cross-credit notice — only shown when arriving via the Solarpunk campaign's link */}
      {isCleanup && fromSolarpunk && (
        <div className="flex items-center gap-2 px-3 py-2 rounded-lg border border-lime-800/60 bg-lime-950/30 text-xs text-lime-300">
          <span className="text-base shrink-0">🌱</span>
          <span>
            This also earns your{" "}
            <Link href="/campaigns/solarpunk" className="underline font-semibold hover:text-lime-200 active:text-lime-200 transition-colors duration-150">
              Solarpunk
            </Link>{" "}
            hex +8 bloom points.
          </span>
        </div>
      )}
    </>
  );

  const groupAndBagsSection = (
    <>
      {/* Group selection */}
      {userGroups.length > 0 && (
        <div>
          <label className="block text-xs text-zinc-500 mb-1.5">Contributing as</label>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => { setSelectedGroupId(null); localStorage.setItem("frontline:contrib:group", "__individual__"); }}
              className={`px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${selectedGroupId === null
                ? "bg-zinc-700 border-zinc-500 text-zinc-100"
                : "bg-transparent border-zinc-700 text-zinc-500 hover:border-zinc-500 active:border-zinc-500 active:scale-[0.95]"
                }`}
            >
              Individual
            </button>
            {userGroups.map((g) => (
              <button
                key={g.id}
                type="button"
                onClick={() => { setSelectedGroupId(g.id); localStorage.setItem("frontline:contrib:group", g.id); }}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${selectedGroupId === g.id
                  ? "bg-emerald-900/60 border-emerald-600 text-emerald-300"
                  : "bg-transparent border-zinc-700 text-zinc-500 hover:border-zinc-500 active:border-zinc-500 active:scale-[0.95]"
                  }`}
              >
                {g.image_url ? (
                  <img src={g.image_url} alt="" className="w-3.5 h-3.5 rounded-full object-cover shrink-0" />
                ) : (
                  <span className="w-3.5 h-3.5 rounded-full bg-zinc-700 text-[7px] flex items-center justify-center font-bold shrink-0">
                    {g.name[0].toUpperCase()}
                  </span>
                )}
                {g.name}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Bags count (cleanup only, skipped for decorative team-log route tracking) */}
      {isCleanup && isDecorativeTeamTrack && (
        <div className="flex items-center gap-2 px-3 py-2 rounded-lg border border-violet-800/60 bg-violet-950/30 text-xs text-violet-300">
          <span aria-hidden="true">🛰️</span>
          Just the route, no bag/pound metrics needed for this one.
        </div>
      )}
      {isCleanup && !isDecorativeTeamTrack && (
        <div>
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <label className="block text-xs text-zinc-500">How do you want to log this?</label>
            <InlineTip title="How to log">
              <p><span className="font-semibold text-zinc-200">Small/Large bags:</span> count the bags you filled. Fastest option.</p>
              <p><span className="font-semibold text-zinc-200">Bag type breakdown:</span> count each kind of bag separately.</p>
              <p><span className="font-semibold text-zinc-200">Pounds:</span> enter the weight of your haul.</p>
              <p><span className="font-semibold text-zinc-200">{pointsBasisOptions?.countable_item_types[0]?.label ?? "Countable item"}:</span> count small items like these one by one instead of bagging them.</p>
              <p>Every option except small/large bags needs a photo.</p>
            </InlineTip>
          </div>
          <div className="grid grid-cols-2 gap-2 mb-3">
            {(
              [
                { key: "bags", label: "Small/Large bags" },
                { key: "granular_bags", label: "Bag type breakdown" },
                { key: "pounds", label: "Pounds" },
                { key: "countable_item", label: pointsBasisOptions?.countable_item_types[0]?.label ?? "Countable item" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => { bagsEditedRef.current = true; setPointsBasis(opt.key); }}
                className={`px-3 py-2 rounded-lg border text-left text-xs font-medium transition-colors ${pointsBasis === opt.key
                  ? "bg-blue-900/60 border-blue-500 text-blue-200"
                  : "bg-zinc-800/60 border-zinc-700 text-zinc-400 hover:border-zinc-500 hover:text-zinc-300 active:border-zinc-500 active:text-zinc-300 active:scale-[0.97]"
                  }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          {autofillOn && pointsBasis === "bags" && (
            <div className="mb-3 flex flex-col gap-1.5">
              {photos.length === 0 ? (
                <p className="text-xs text-zinc-500">Add a photo to count your bags from it.</p>
              ) : (
                <PhotoReadButton
                  label="Count bags from my photo"
                  reading={autofill.reading}
                  done={Boolean(autofill.result)}
                  error={autofill.error}
                  usage={autofill.usage}
                  onClick={countBagsFromPhotos}
                />
              )}
              {autofillStatus && <p className="text-xs text-sky-300" role="status">{autofillStatus}</p>}
            </div>
          )}
          {pointsBasis !== "bags" && photos.length === 0 && existingPhotoUrls.length === 0 && (
            <p className="mb-3 flex items-center gap-2 rounded-2xl bg-amber-500/15 ring-1 ring-amber-500/40 px-4 py-2.5 text-sm font-bold text-amber-300">📷 A photo is required for this log type</p>
          )}

          {pointsBasis === "bags" && (
            <div className="grid grid-cols-2 gap-x-4 gap-y-0">
              <label className="text-[11px] text-zinc-600">Small bags</label>
              <label className="text-[11px] text-zinc-600">Large bags</label>
              <p className="text-[11px] text-zinc-700 mb-1">(about a grocery bag)</p>
              <p className="text-[11px] text-zinc-700 mb-1">(about a kitchen trash bag)</p>
              <input
                type="number"
                min={0}
                value={smallBags}
                onChange={(e) => { bagsEditedRef.current = true; setSmallBags(e.target.value.replace(/^0+(?=\d)/, "")); }}
                className="w-full min-h-11 bg-zinc-800 border border-zinc-700 rounded-lg px-3 py-2.5 text-zinc-100 text-sm focus:outline-none focus:border-zinc-500"
              />
              <input
                type="number"
                min={0}
                value={largeBags}
                onChange={(e) => { bagsEditedRef.current = true; setLargeBags(e.target.value.replace(/^0+(?=\d)/, "")); }}
                className="w-full min-h-11 bg-zinc-800 border border-zinc-700 rounded-lg px-3 py-2.5 text-zinc-100 text-sm focus:outline-none focus:border-zinc-500"
              />
            </div>
          )}

          {pointsBasis === "granular_bags" && (
            <div className="space-y-2">
              {pointsBasisOptions?.bag_types.map((bt) => {
                const isContractor = bt.key === "contractor_40_80gal";
                const rowClasses = isContractor
                  ? "border-violet-600/70 bg-violet-900/30"
                  : bt.size_class === "large"
                    ? "border-sky-500/70 bg-sky-900/30"
                    : "border-emerald-500/70 bg-emerald-900/30";
                const dotClasses = isContractor ? "bg-violet-300" : bt.size_class === "large" ? "bg-sky-400" : "bg-emerald-400";
                const pointClasses = isContractor ? "text-violet-300" : bt.size_class === "large" ? "text-sky-300" : "text-emerald-300";
                return (
                  <div
                    key={bt.key}
                    className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 ${rowClasses}`}
                  >
                    <span className="flex items-center gap-2 text-xs text-zinc-400">
                      <span className={`h-2 w-2 shrink-0 rounded-full ${dotClasses}`} aria-hidden="true" />
                      {bt.label}{" "}
                      <span className="text-zinc-600">
                        ({isContractor ? "contractor" : bt.size_class},{" "}
                        <span className={`font-semibold ${pointClasses}`}>{formatPoints(bt.point_value)}pt</span>)
                      </span>
                    </span>
                    <input
                      type="number"
                      min={0}
                      value={bagTypeCounts[bt.key] ?? ""}
                      onChange={(e) => {
                        bagsEditedRef.current = true;
                        setBagTypeCounts((prev) => ({ ...prev, [bt.key]: Number(e.target.value.replace(/^0+(?=\d)/, "")) || 0 }));
                      }}
                      placeholder="0"
                      className="w-16 min-h-11 bg-zinc-800 border border-zinc-700 rounded-lg px-3 py-2.5 text-zinc-100 text-sm text-right focus:outline-none focus:border-zinc-500 placeholder:text-zinc-600 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                    />
                  </div>
                );
              })}
            </div>
          )}

          {pointsBasis === "countable_item" && (
            <div>
              {pointsBasisOptions && pointsBasisOptions.countable_item_types.length > 1 && (
                <select
                  value={countableItemKey ?? ""}
                  onChange={(e) => setCountableItemKey(e.target.value)}
                  className="w-full min-h-11 mb-2 bg-zinc-800 border border-zinc-700 rounded-lg px-3 py-2.5 text-zinc-100 text-sm focus:outline-none focus:border-zinc-500"
                >
                  {pointsBasisOptions.countable_item_types.map((item) => (
                    <option key={item.key} value={item.key}>{item.label}</option>
                  ))}
                </select>
              )}
              <label className="block text-[11px] text-zinc-600 mb-1">
                {selectedCountableItem?.label ?? "Count"}
              </label>
              <input
                type="number"
                min={0}
                value={countableItemCount}
                onChange={(e) => setCountableItemCount(e.target.value.replace(/^0+(?=\d)/, ""))}
                placeholder="e.g. 40"
                className="w-full min-h-11 bg-zinc-800 border border-zinc-700 rounded-lg px-3 py-2.5 text-zinc-100 text-sm focus:outline-none focus:border-zinc-500 placeholder:text-zinc-600"
              />
              {selectedCountableItem && (
                <p className="mt-1 text-[11px] text-zinc-600">
                  {selectedCountableItem.points_per_unit}pt per {selectedCountableItem.unit_count}
                </p>
              )}
            </div>
          )}

          {(() => {
            const poundsInput = pointsBasis !== "countable_item" && (
              <div className="mt-3" key="pounds-input">
                <label className={`block text-[11px] mb-1 ${(isEventMode && !pounds.trim()) || pointsBasis === "pounds" ? "text-amber-400" : "text-zinc-600"}`}>
                  Pounds cleaned up {pointsBasis === "pounds" ? "(required)" : "(optional)"}
                  {isEventMode && !pounds.trim() && pointsBasis !== "pounds" ? ", helps the event's total!" : ""}
                </label>
                <input
                  type="number"
                  min={0}
                  step="0.1"
                  value={pounds}
                  onChange={(e) => setPounds(e.target.value)}
                  placeholder="e.g. 25"
                  className={`w-full min-h-11 bg-zinc-800 border rounded-lg px-3 py-2.5 text-zinc-100 text-sm focus:outline-none focus:border-zinc-500 placeholder:text-zinc-600 ${(isEventMode && !pounds.trim()) || pointsBasis === "pounds" ? "border-amber-600/60" : "border-zinc-700"
                    }`}
                />
              </div>
            );
            const pointsPreview = pointsBasis === "bags" ? (
              <p className="mt-3 flex flex-wrap items-center gap-x-2 rounded-2xl bg-emerald-500/10 ring-1 ring-emerald-500/30 px-4 py-3 text-sm font-semibold text-zinc-300" key="points-preview">
                You'll earn{" "}
                {!bagValuesReady ? (
                  <SettingValue value={undefined} loading={settingsLoading} />
                ) : (
                  <>
                    {(combinedMultiplier > 1 || firstCleanupBonusPreview) && (
                      <span className="line-through text-zinc-600 mr-1.5">{formatPoints(baseValue)}</span>
                    )}
                    <span
                      className={`text-2xl font-extrabold inline-block transition-transform duration-300 ${combinedMultiplier > 1 ? "text-orange-400" : "text-emerald-400"
                        } ${valueFlash ? "scale-125" : "scale-100"}`}
                    >
                      {formatPoints(displayValue)}
                    </span>
                    <span>{displayValue === 1 ? "point" : "points"}</span>
                    {combinedMultiplier > 1 ? (
                      <span className="ml-1 text-orange-400/80">
                        ({combinedMultiplier}× {challengeMultiplier >= (effectiveMultiplier?.multiplier ?? 1) ? "challenge" : effectiveMultiplier && "kind" in effectiveMultiplier && effectiveMultiplier.kind === "bonus_spot" ? "bonus spot" : "hotspot"} multiplier applied)
                      </span>
                    ) : (
                      <span className="ml-1 text-zinc-600">(large bags count {gameSettings.large_bag_value!}x)</span>
                    )}
                  </>
                )}
              </p>
            ) : (
              <p className="mt-3 flex flex-wrap items-center gap-x-2 rounded-2xl bg-emerald-500/10 ring-1 ring-emerald-500/30 px-4 py-3 text-sm font-semibold text-zinc-300" key="points-preview">
                You'll earn{" "}
                <span className="text-2xl font-extrabold text-emerald-400">{formatPoints(displayValue)}</span>
                <span>{displayValue === 1 ? "point" : "points"}</span>
              </p>
            );
            const bonusNote = firstCleanupBonusPreview ? (
              <p className="mt-1 text-xs text-emerald-400 font-semibold" key="bonus-note">
                🎉 Includes a +{firstCleanupBonusPreview} pt first cleanup bonus
              </p>
            ) : null;
            // Pounds is the scoring input itself for the pounds basis, so it belongs above
            // its own preview; for every other basis the preview reflects an input shown
            // earlier (bag grid / breakdown), with pounds only a supplementary field below it.
            return pointsBasis === "pounds" ? (
              <>
                {poundsInput}
                {pointsPreview}
                {bonusNote}
              </>
            ) : (
              <>
                {pointsPreview}
                {bonusNote}
                {poundsInput}
              </>
            );
          })()}
        </div>
      )}
    </>
  );

  const civicActionSelector = (
    <>
      {/* Civic action selector */}
      {isCivicAction && (
        <div>
          <label className="block text-xs text-zinc-500 mb-2">Select your action (required)</label>
          <div className="grid grid-cols-2 gap-2">
            {CIVIC_ACTIONS.map((a) => (
              <button
                key={a.key}
                type="button"
                onClick={() => setSelectedAction(a.key)}
                className={`flex items-center gap-2 px-3 py-2.5 rounded-lg border text-left text-xs font-medium transition-colors ${selectedAction === a.key
                  ? "bg-blue-900/60 border-blue-500 text-blue-200"
                  : "bg-zinc-800/60 border-zinc-700 text-zinc-400 hover:border-zinc-500 hover:text-zinc-300 active:border-zinc-500 active:text-zinc-300 active:scale-[0.97]"
                  }`}
              >
                <span className="text-base shrink-0">{a.icon}</span>
                <span className="leading-tight">{a.label}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  );

  const unfollowField = (
    <>
      {/* Account handle — unfollow only (required) */}
      {isUnfollow && (
        <div>
          <label className="block text-xs text-zinc-500 mb-1.5">Account you unfollowed (required)</label>
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="@handle or account name"
            className="w-full min-h-11 bg-zinc-800 border border-zinc-700 rounded-lg px-3 py-2.5 text-zinc-100 text-sm focus:outline-none focus:border-zinc-500 placeholder:text-zinc-600"
          />
        </div>
      )}
    </>
  );

  const photoAndNotesSection = (
    <>
      {/* Photo */}
      {showPhoto && (
        <div>
          <label className={`block text-xs mb-1.5 ${isEventMode && photos.length === 0 && existingPhotoUrls.length === 0 ? "text-amber-400" : "text-zinc-500"}`}>
            {isCleanup ? "Photos" : "Photo"} {isPhoto || (isTeamEventMode && joinedTeamEvent?.requires_photo) ? "(required)" : "(optional)"}
            {isEventMode && photos.length === 0 && existingPhotoUrls.length === 0 ? ", helps the event's gallery!" : ""}
          </label>
          <PhotoCaptureInput
            multiple={isCleanup}
            onFilesSelected={(files) =>
              setPhotos((prev) => (isCleanup ? [...prev, ...files] : files))
            }
          />
          {autofillOn && !isDecorativeTeamTrack && (
            <p className="mt-1.5 text-xs text-zinc-500">
              Get all your bags in one shot and we can count them for you on the next step.
            </p>
          )}
          {(existingPhotoUrls.length > 0 || photoPreviews.length > 0) && (
            <div className="mt-2 flex flex-wrap justify-center gap-2">
              {existingPhotoUrls.map((url, i) => (
                <div key={url} className="relative w-28 h-28 rounded-lg overflow-hidden border border-zinc-700 shrink-0 group">
                  <img
                    src={url}
                    alt=""
                    className="w-full h-full object-cover cursor-zoom-in"
                    onClick={() => setLightboxIndex(i)}
                  />
                  <span className="pointer-events-none absolute bottom-1 right-1 text-[10px] text-white/80 bg-black/60 rounded px-1.5 py-0.5 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                    🔍
                  </span>
                  <IconButton
                    onClick={() => setExistingPhotoUrls((prev) => prev.filter((_, idx) => idx !== i))}
                    size="sm"
                    className="absolute top-1 right-1 bg-black/70 text-white text-xs leading-none rounded-lg! w-6! h-6!"
                    aria-label="Remove photo"
                  >
                    ×
                  </IconButton>
                </div>
              ))}
              {photoPreviews.map((url, i) => (
                <div key={url} className="relative w-28 h-28 rounded-lg overflow-hidden border border-zinc-700 shrink-0 group">
                  <img
                    src={url}
                    alt=""
                    className="w-full h-full object-cover cursor-zoom-in"
                    onClick={() => setLightboxIndex(existingPhotoUrls.length + i)}
                  />
                  <span className="pointer-events-none absolute bottom-1 right-1 text-[10px] text-white/80 bg-black/60 rounded px-1.5 py-0.5 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                    🔍
                  </span>
                  <IconButton
                    onClick={() => removePhoto(i)}
                    size="sm"
                    className="absolute top-1 right-1 bg-black/70 text-white text-xs leading-none rounded-lg! w-6! h-6!"
                    aria-label="Remove photo"
                  >
                    ×
                  </IconButton>
                </div>
              ))}
            </div>
          )}
          {lightboxIndex !== null && (
            <Lightbox
              images={[...existingPhotoUrls, ...photoPreviews]}
              index={lightboxIndex}
              onClose={() => setLightboxIndex(null)}
              onNavigate={setLightboxIndex}
            />
          )}
        </div>
      )}

      {/* Notes / Caption — not shown for civic_action or unfollow (notes field used internally) */}
      {!isCivicAction && !isUnfollow && (
        <div>
          <label className="block text-xs text-zinc-500 mb-1.5">
            {isPhoto ? "Caption" : "Notes"} (optional)
          </label>
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={2}
            placeholder={
              isCleanup
                ? "e.g. Found a mattress near the park entrance"
                : isPhoto
                  ? "Add a caption…"
                  : campaignContributionType === "registration"
                    ? "e.g. Registered at county clerk office"
                    : "e.g. Attended city council meeting"
            }
            className="w-full min-h-11 bg-zinc-800 border border-zinc-700 rounded-lg px-3 py-2.5 text-zinc-100 text-sm resize-none focus:outline-none focus:border-zinc-500 placeholder:text-zinc-600"
          />
        </div>
      )}
    </>
  );

  const guidedStepSections = [modeAndLocationSection, photoAndNotesSection, groupAndBagsSection];

  const stepped = isCleanup;
  const lastStep = !stepped || guidedStep === cleanupSteps.length - 1;
  const footer = lastStep ? (
    <FlowFooter
      onBack={stepped && guidedStep > 0 ? () => setGuidedStep((n) => Math.max(0, n - 1)) : onClose}
      backLabel={stepped && guidedStep > 0 ? "Back" : "Cancel"}
      primaryLabel={userId ? (submitting ? "Submitting..." : "Submit") : "Sign in to submit"}
      onPrimary={userId ? handleSubmit : undefined}
      primaryDisabled={userId ? !canSubmit : false}
      primaryHref={userId ? undefined : `/login?next=${pathname}`}
    />
  ) : (
    <FlowFooter
      onBack={guidedStep > 0 ? () => setGuidedStep((n) => Math.max(0, n - 1)) : onClose}
      backLabel={guidedStep > 0 ? "Back" : "Cancel"}
      primaryLabel="Next"
      onPrimary={() => setGuidedStep((n) => Math.min(cleanupSteps.length - 1, n + 1))}
    />
  );

  return (
    <ModalShell
      title={config.title}
      onClose={onClose}
      glow={isEventMode ? "blue" : isCleanup && Boolean(activeMultiplier) ? "orange" : false}
      steps={stepped ? cleanupSteps : undefined}
      stepIndex={guidedStep}
      footer={footer}
    >
      <div className="flex flex-col gap-4">
        {heroSection}
        {unfollowField}

        {stepped ? (
          guidedStepSections[guidedStep]
        ) : (
          <>
            {modeAndLocationSection}
            {groupAndBagsSection}
            {civicActionSelector}
            {photoAndNotesSection}
          </>
        )}

        {error && <p className="text-red-400 text-xs">{error}</p>}
      </div>
    </ModalShell>
  );
}

// ─── Report modal ─────────────────────────────────────────────────────────────

function ReportModal({
  campaignId,
  userId,
  gps,
  overrideCoords,
  onEnterPinPicker,
  onClose,
  activeMapStyle,
  onReportSubmitted,
  onReportRemoved,
  isSiteAdmin,
}: {
  campaignId: string;
  userId: string | null;
  isSiteAdmin?: boolean;
  gps: ReturnType<typeof useGPS>;
  overrideCoords: Coords | null;
  onEnterPinPicker: () => void;
  onClose: () => void;
  activeMapStyle?: string;
  onReportSubmitted?: (lat: number, lng: number, severity: string, photoUrl?: string, reportId?: string) => void;
  onReportRemoved?: (reportId: string) => void;
}) {
  const pathname = usePathname();
  const [photo, setPhoto] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [severity, setSeverity] = useState<"low" | "medium" | "high">("medium");
  // Photo auto-fill never overwrites a severity the person picked.
  const severityPickedRef = useRef(false);
  const [step, setStep] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const [hotspotTriggered, setHotspotTriggered] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submittedReportId, setSubmittedReportId] = useState<string | null>(null);
  const [undoing, setUndoing] = useState(false);
  const [undone, setUndone] = useState(false);
  const { values: gameSettings, loading: settingsLoading } = useGameSettings(["trash_report_value", "vision_autofill_enabled", "vision_autofill_public"] as const);
  const autofillPhotos = useMemo(() => (photo ? [photo] : []), [photo]);
  const autofillOn = gameSettings.vision_autofill_enabled === 1 && Boolean(userId)
    && (gameSettings.vision_autofill_public === 1 || Boolean(isSiteAdmin));
  const autofill = usePhotoAutofill(autofillPhotos, analyzeTrashReportPhoto, (result) => {
    if (result.severity && !severityPickedRef.current) setSeverity(result.severity);
  }, autofillOn);
  const suggestSeverity = () => {
    severityPickedRef.current = false;
    autofill.run();
  };
  const choosePhoto = (file: File | null) => {
    setPhoto(file);
    if (!severityPickedRef.current) setSeverity("medium");
  };

  useEffect(() => { if (gps.status === "idle") gps.capture(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!photo) {
      setPhotoPreview(null);
      return;
    }
    const url = URL.createObjectURL(photo);
    setPhotoPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  const submitCoords = overrideCoords ?? gps.coords;

  const handleSubmit = async () => {
    if (!submitCoords || !photo || !userId) return;
    setSubmitting(true);
    setError(null);
    try {
      const photoUrl = await uploadedUrl(photo);

      const res = await fetch(
        `${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/problem-reports`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            campaign_id: campaignId,
            submitted_by_user_id: userId,
            photo_url: photoUrl,
            latitude: submitCoords.latitude,
            longitude: submitCoords.longitude,
            severity,
          }),
        },
      );
      if (!res.ok) throw new Error(await res.text());
      const result = await res.json();
      setSubmittedReportId(result.report_id ?? null);
      onReportSubmitted?.(submitCoords.latitude, submitCoords.longitude, severity, photoUrl, result.report_id);
      setHotspotTriggered(!!result.hotspot_triggered);
      setDone(true);
      refreshUserPoints(userId);
    } catch {
      setError("Report failed. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleUndo = async () => {
    if (!submittedReportId || !userId) return;
    setUndoing(true);
    try {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/problem-reports/${submittedReportId}?user_id=${userId}`,
        { method: "DELETE" },
      );
      if (!res.ok) throw new Error(await res.text());
      setUndone(true);
      onReportRemoved?.(submittedReportId);
    } catch {
      setError("Couldn't undo. You can delete it from the report itself instead.");
    } finally {
      setUndoing(false);
    }
  };

  if (done) {
    return (
      <ModalShell onClose={onClose}>
        <div className="flex flex-col items-center gap-3 py-4">
          <span className="text-4xl">{hotspotTriggered ? "🔥" : "📍"}</span>
          <p className="text-zinc-100 font-semibold text-center">Report submitted</p>
          <p className="text-sm text-zinc-400 text-center max-w-xs">
            {hotspotTriggered
              ? "Your report just turned this area into a hotspot. Anyone who cleans it up now earns bonus points."
              : "Thanks for flagging it. When several reports pile up in one area it becomes a hotspot, and cleaning it up earns bonus points."}
          </p>
          {error && <p className="text-red-400 text-xs text-center">{error}</p>}
          <button onClick={onClose} className="mt-3 w-full min-h-12 rounded-full bg-zinc-100 hover:bg-white text-zinc-900 text-sm font-bold active:scale-[0.97] transition-[background-color,transform] duration-150 touch-manipulation">
            Done
          </button>
          {undone ? (
            <p className="mt-2 text-sm text-zinc-400 font-medium text-center">Undone. This report was deleted.</p>
          ) : submittedReportId ? (
            <UndoButton
              onConfirm={handleUndo}
              busy={undoing}
              label="Reported by mistake? Undo"
              busyLabel="Undoing…"
              confirmLabel="Yes, undo"
            />
          ) : null}
        </div>
      </ModalShell>
    );
  }

  const lastStep = step === REPORT_STEPS.length - 1;
  const stepHint =
    step === 0 && !photo ? "Add a photo to continue" : step === 1 && !submitCoords ? "Waiting for your location" : null;
  const footer = lastStep ? (
    <FlowFooter
      onBack={() => setStep((n) => n - 1)}
      primaryLabel={userId ? (submitting ? "Submitting..." : "Submit report") : "Sign in to report"}
      onPrimary={userId ? handleSubmit : undefined}
      primaryDisabled={userId ? !submitCoords || !photo || submitting : false}
      primaryHref={userId ? undefined : `/login?next=${pathname}`}
    />
  ) : (
    <FlowFooter
      onBack={step > 0 ? () => setStep((n) => n - 1) : onClose}
      backLabel={step > 0 ? "Back" : "Cancel"}
      primaryLabel="Next"
      onPrimary={() => setStep((n) => n + 1)}
      primaryDisabled={!!stepHint}
      hint={stepHint}
    />
  );

  return (
    <ModalShell title="Report Trash" onClose={onClose} steps={REPORT_STEPS} stepIndex={step} footer={footer}>
      <div className="flex flex-col gap-4">
        {step === 0 && (
          <>
            <p className="text-sm text-zinc-400">A clear photo helps cleaners find and verify the spot.</p>
            <PhotoCaptureInput multiple={false} onFilesSelected={(files) => choosePhoto(files[0] ?? null)} />
            {photoPreview && (
              <div className="relative w-full h-40 rounded-2xl overflow-hidden ring-1 ring-white/10">
                <img src={photoPreview} alt="" className="w-full h-full object-cover" />
                <IconButton
                  onClick={() => choosePhoto(null)}
                  size="sm"
                  className="absolute top-2 right-2 bg-black/70 text-white text-xs leading-none rounded-full! w-8! h-8!"
                  aria-label="Remove photo"
                >
                  ×
                </IconButton>
              </div>
            )}
          </>
        )}

        {step === 1 && (
          <>
            <GpsIndicator status={gps.status} coords={gps.coords} errorCode={gps.errorCode} onRetry={gps.capture} />
            {overrideCoords && (
              <div className="flex items-center gap-1.5 text-xs text-emerald-400">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                Pinned: {overrideCoords.latitude.toFixed(5)}, {overrideCoords.longitude.toFixed(5)}
              </div>
            )}
            {submitCoords && <MiniMapPreview lat={submitCoords.latitude} lng={submitCoords.longitude} styleId={activeMapStyle} />}
            {gps.status === "success" && gps.coords && (
              <button
                type="button"
                onClick={onEnterPinPicker}
                className="self-start min-h-11 px-4 rounded-full bg-zinc-800 hover:bg-zinc-700 text-sm font-semibold text-zinc-200 active:scale-[0.97] transition-[background-color,transform] duration-150 touch-manipulation"
              >
                {overrideCoords ? "Move pin on map" : "Trash is somewhere else? Place pin"}
              </button>
            )}
          </>
        )}

        {step === 2 && (
          <>
            <ChoiceChips
              value={severity}
              onChange={(value) => { severityPickedRef.current = true; setSeverity(value); }}
              options={[
                { value: "low", label: "Low", activeClass: "bg-emerald-500 text-white", idleClass: "bg-emerald-950/50 text-emerald-300 hover:bg-emerald-900/60" },
                { value: "medium", label: "Medium", activeClass: "bg-amber-500 text-white", idleClass: "bg-amber-950/50 text-amber-300 hover:bg-amber-900/60" },
                { value: "high", label: "High", activeClass: "bg-red-500 text-white", idleClass: "bg-red-950/50 text-red-300 hover:bg-red-900/60" },
              ]}
            />
            <p className="text-sm text-zinc-400">{SEVERITY_DESCRIPTIONS[severity]}</p>
            {autofillOn && photo && (
              <PhotoReadButton
                label="Suggest from my photo"
                reading={autofill.reading}
                done={Boolean(autofill.result)}
                error={autofill.error}
                usage={autofill.usage}
                onClick={suggestSeverity}
              />
            )}
            {autofill.result && !autofill.result.trash_visible && (
              <p className="text-xs text-amber-300" role="status">We couldn&apos;t spot trash in this photo. Check it&apos;s the right one.</p>
            )}
            {autofill.result?.severity && (
              <p className="text-xs text-sky-300" role="status">
                Your photo suggests {severityMeta(autofill.result.severity).label.toLowerCase()}. This may not be accurate, so please check it.
              </p>
            )}
            <p className="text-xs text-zinc-500">
              You earn{" "}
              {gameSettings.trash_report_value === undefined ? (
                <SettingValue value={undefined} loading={settingsLoading} />
              ) : (
                <span className="text-base font-bold text-emerald-400">{formatPoints(gameSettings.trash_report_value)}</span>
              )}{" "}
              {gameSettings.trash_report_value === 1 ? "point" : "points"} for reporting.
            </p>
            {error && <p className="text-red-400 text-xs">{error}</p>}
          </>
        )}
      </div>
    </ModalShell>
  );
}

const REPORT_STEPS: GuidedStep[] = [
  { key: "photo", label: "Snap the trash" },
  { key: "where", label: "Where is it?" },
  { key: "severity", label: "How bad is it?" },
];

// ─── Claim-a-report challenge mode ────────────────────────────────────────────

function claimAfterWindowMinutes(severity: string, windows: Record<string, number>): number {
  return windows[severity] ?? windows.medium;
}

// Shown under the severity picker on report creation. Pick the tier that matches how
// long the clean-up will actually take, since that's the window a claimant gets to
// submit an after photo (windows come from the claim_after_window_minutes_* settings).
const SEVERITY_DESCRIPTIONS: Record<"low" | "medium" | "high", string> = {
  low: "A few scattered items, a quick grab-and-go.",
  medium: "A noticeable pile or small dump site.",
  high: "A large dump, bulky items, or hazardous material.",
};
function severityDescription(severity: string, afterWindow: number): string {
  const base = SEVERITY_DESCRIPTIONS[severity as "low" | "medium" | "high"] ?? SEVERITY_DESCRIPTIONS.medium;
  return `${base} ${afterWindow} min to clean up once claimed.`;
}

const SEVERITY_META: Record<string, { label: string; icon: string; classes: string }> = {
  low: { label: "Low severity", icon: "🟢", classes: "border-emerald-800/60 bg-emerald-950/30 text-emerald-300" },
  medium: { label: "Medium severity", icon: "🟠", classes: "border-amber-800/60 bg-amber-950/30 text-amber-300" },
  high: { label: "High severity", icon: "🔴", classes: "border-red-800/60 bg-red-950/30 text-red-300" },
};
function severityMeta(severity: string) {
  return SEVERITY_META[severity] ?? SEVERITY_META.medium;
}

// Live mm:ss countdown to a deadline timestamp — ticks locally rather than re-fetching,
// since the backend uses a check-on-read expiry pattern (no push/websocket for this).
function useCountdownLabel(deadline: string | null): { label: string; expired: boolean } {
  // now starts null so the server render and the pre-hydration client render agree exactly;
  // the real clock is only read after mount, avoiding a hydration mismatch on the live seconds.
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    if (!deadline) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [deadline]);
  if (!deadline || now === null) return { label: "", expired: false };
  const diffMs = new Date(deadline).getTime() - now;
  if (diffMs <= 0) return { label: "0:00", expired: true };
  const totalSec = Math.floor(diffMs / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return { label: `${m}:${s.toString().padStart(2, "0")}`, expired: false };
}

function ClaimReportModal({
  report,
  userId,
  gps,
  onClose,
  activeMapStyle,
  onClaimUpdated,
  onClaimResolved,
  onStartChallengeContribution,
  myActiveClaimReport,
  onViewActiveClaim,
}: {
  report: ClickedReport;
  userId: string | null;
  gps: ReturnType<typeof useGPS>;
  onClose: () => void;
  activeMapStyle?: string;
  onClaimUpdated: (reportId: string, patch: Partial<ClickedReport>) => void;
  onClaimResolved: (reportId: string) => void;
  onStartChallengeContribution: (reportId: string, coords: Coords, photoUrls: string[]) => void;
  myActiveClaimReport?: ClickedReport | null;
  onViewActiveClaim?: () => void;
}) {
  const pathname = usePathname();
  const [localReport, setLocalReport] = useState(report);
  useEffect(() => setLocalReport(report), [report]);

  const { values: gameSettings, loading: settingsLoading } = useGameSettings([
    "claim_proximity_meters_uk",
    "claim_proximity_meters_us",
    "claim_before_window_minutes",
    "claim_after_window_minutes_low",
    "claim_after_window_minutes_medium",
    "claim_after_window_minutes_high",
    "claim_challenge_multiplier",
    "flag_auto_hide_threshold",
  ] as const);
  const proximityReady = gameSettings.claim_proximity_meters_uk !== undefined && gameSettings.claim_proximity_meters_us !== undefined;
  // Gates the unclaimed "open" offer screen below — every one of these numbers is part of
  // the deal the user is agreeing to (windows, radius, bonus), so don't show that screen
  // with any of them missing or defaulted.
  const claimSettingsReady =
    proximityReady &&
    gameSettings.claim_before_window_minutes !== undefined &&
    gameSettings.claim_after_window_minutes_low !== undefined &&
    gameSettings.claim_after_window_minutes_medium !== undefined &&
    gameSettings.claim_after_window_minutes_high !== undefined &&
    gameSettings.claim_challenge_multiplier !== undefined &&
    gameSettings.flag_auto_hide_threshold !== undefined;
  const afterWindowMinutesBySeverity = {
    low: gameSettings.claim_after_window_minutes_low,
    medium: gameSettings.claim_after_window_minutes_medium,
    high: gameSettings.claim_after_window_minutes_high,
  } as Record<"low" | "medium" | "high", number>;

  useEffect(() => { if (gps.status === "idle") gps.capture(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [photo, setPhoto] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [flagState, setFlagState] = useState<"idle" | "confirming" | "submitting" | "done">("idle");
  const [flagError, setFlagError] = useState<string | null>(null);
  const [beforePhotoUrl, setBeforePhotoUrl] = useState<string | null>(null);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [reportPhotoLightboxOpen, setReportPhotoLightboxOpen] = useState(false);

  useEffect(() => {
    if (!photo) {
      setPhotoPreview(null);
      return;
    }
    const url = URL.createObjectURL(photo);
    setPhotoPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    fetch(`${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/problem-reports/${localReport.id}/flag-status?user_id=${userId}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { flagged: boolean } | null) => {
        if (!cancelled && data?.flagged) setFlagState("done");
      })
      .catch(() => { });
    return () => {
      cancelled = true;
    };
  }, [userId, localReport.id]);

  const isMine = !!userId && localReport.claimed_by_user_id === userId;
  const beforeCountdown = useCountdownLabel(isMine ? localReport.claim_before_deadline_at : null);
  const afterCountdown = useCountdownLabel(isMine ? localReport.claim_after_deadline_at : null);
  const blockedByOtherClaim = !!myActiveClaimReport && myActiveClaimReport.id !== localReport.id;

  // Mirrors the backend's ST_DWithin check in _assert_within_claim_radius — gating the
  // photo upload client-side too so users don't waste an upload on a submission the
  // server will reject anyway.
  const radiusMeters = proximityReady
    ? claimRadiusMeters(localReport.unit_type, gameSettings.claim_proximity_meters_uk!, gameSettings.claim_proximity_meters_us!)
    : null;
  const distanceToReport = gps.coords ? claimDistanceMeters(gps.coords, localReport.latitude, localReport.longitude) : null;
  const withinClaimRadius = radiusMeters !== null && distanceToReport !== null && distanceToReport <= radiusMeters;

  // The backend only reverts an expired claim to "open" when it's touched by a later
  // request (check-on-read, not a cron job) — so if the user just sits on this modal
  // past the deadline, reflect that locally right away rather than waiting for the next
  // network round trip. This also clears them out of the "one active claim" slot so they
  // can immediately claim something else.
  useEffect(() => {
    if (!isMine) return;
    if (beforeCountdown.expired || afterCountdown.expired) {
      const patch: Partial<ClickedReport> = {
        status: "open",
        claimed_by_user_id: null,
        claim_before_deadline_at: null,
        claim_after_deadline_at: null,
      };
      setLocalReport((r) => ({ ...r, ...patch }));
      onClaimUpdated(localReport.id, patch);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [beforeCountdown.expired, afterCountdown.expired, isMine]);

  const handleClaim = async () => {
    if (!userId) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/problem-reports/${localReport.id}/claim`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ user_id: userId }),
        },
      );
      if (!res.ok) {
        let detail: string | null = null;
        try {
          detail = ((await res.json()) as { detail?: string })?.detail ?? null;
        } catch {
          // response body wasn't JSON — fall through to the generic messages below
        }
        if (res.status === 429) throw new Error(detail ?? "You must wait before reclaiming this report.");
        if (res.status === 409) throw new Error(detail ?? "This report was just claimed by someone else.");
        throw new Error("Failed to claim report.");
      }
      const data = (await res.json()) as { claim_before_deadline_at: string };
      const patch: Partial<ClickedReport> = {
        status: "scheduled",
        claimed_by_user_id: userId,
        claim_before_deadline_at: data.claim_before_deadline_at,
      };
      setLocalReport((r) => ({ ...r, ...patch }));
      onClaimUpdated(localReport.id, patch);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to claim report.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleBeforePhoto = async () => {
    if (!userId || !photo) return;
    if (!gps.coords) {
      setError("We need your location to confirm you're at the report. Enable location and try again.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const photoUrl = await uploadToR2(photo);
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/problem-reports/${localReport.id}/claim/before-photo`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            user_id: userId,
            photo_url: photoUrl,
            latitude: gps.coords.latitude,
            longitude: gps.coords.longitude,
          }),
        },
      );
      if (!res.ok) {
        if (res.status === 403) throw new Error("You need to be at the report's location to submit this photo.");
        throw new Error("Claim is not active or has expired.");
      }
      const data = (await res.json()) as { claim_after_deadline_at: string };
      const patch: Partial<ClickedReport> = {
        status: "in_progress",
        claim_before_deadline_at: null,
        claim_after_deadline_at: data.claim_after_deadline_at,
      };
      setLocalReport((r) => ({ ...r, ...patch }));
      onClaimUpdated(localReport.id, patch);
      setBeforePhotoUrl(photoUrl);
      setPhoto(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to submit photo.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleAfterPhoto = async () => {
    if (!userId || !photo) return;
    if (!gps.coords) {
      setError("We need your location to confirm you're at the report. Enable location and try again.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const photoUrl = await uploadToR2(photo);
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/problem-reports/${localReport.id}/claim/after-photo`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            user_id: userId,
            photo_url: photoUrl,
            latitude: gps.coords.latitude,
            longitude: gps.coords.longitude,
          }),
        },
      );
      if (!res.ok) {
        if (res.status === 403) throw new Error("You need to be at the report's location to submit this photo.");
        throw new Error("Claim is not active or has expired.");
      }
      onClaimResolved(localReport.id);
      onStartChallengeContribution(
        localReport.id,
        { latitude: localReport.latitude, longitude: localReport.longitude },
        [beforePhotoUrl, photoUrl].filter((url): url is string => !!url),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to submit photo.");
      setSubmitting(false);
    }
  };

  // Voluntary back-out — frees the report for someone else instead of letting the timer
  // run out. Reuses onClaimUpdated's "revert to open" patch shape, same as auto-expiry.
  const handleRelease = async () => {
    if (!userId) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/problem-reports/${localReport.id}/claim/release`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ user_id: userId }),
        },
      );
      if (!res.ok) throw new Error("Failed to release this claim.");
      const patch: Partial<ClickedReport> = {
        status: "open",
        claimed_by_user_id: null,
        claim_before_deadline_at: null,
        claim_after_deadline_at: null,
      };
      onClaimUpdated(localReport.id, patch);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to release this claim.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleFlag = async () => {
    if (!userId) return;
    setFlagState("submitting");
    setFlagError(null);
    try {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/problem-reports/${localReport.id}/flag`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ user_id: userId }),
        },
      );
      if (!res.ok) throw new Error("Failed to flag this report.");
      const data = (await res.json()) as { flag_count: number; auto_hidden: boolean };
      if (data.auto_hidden) {
        onClaimResolved(localReport.id);
        onClose();
        return;
      }
      const patch: Partial<ClickedReport> = { flag_count: data.flag_count };
      setLocalReport((r) => ({ ...r, ...patch }));
      onClaimUpdated(localReport.id, patch);
      setFlagState("done");
    } catch (e) {
      setFlagError(e instanceof Error ? e.message : "Failed to flag this report.");
      setFlagState("idle");
    }
  };

  const handleUnflag = async () => {
    if (!userId) return;
    setFlagState("submitting");
    setFlagError(null);
    try {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/problem-reports/${localReport.id}/flag?user_id=${userId}`,
        { method: "DELETE" },
      );
      if (!res.ok) throw new Error("Failed to undo the flag.");
      const data = (await res.json()) as { flag_count: number };
      const patch: Partial<ClickedReport> = { flag_count: data.flag_count };
      setLocalReport((r) => ({ ...r, ...patch }));
      onClaimUpdated(localReport.id, patch);
      setFlagState("idle");
    } catch (e) {
      setFlagError(e instanceof Error ? e.message : "Failed to undo the flag.");
      setFlagState("done");
    }
  };

  const severity = severityMeta(localReport.severity);
  const severityBadge = (
    <div className={`self-start flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-semibold capitalize ${severity.classes}`}>
      <span>{severity.icon}</span>
      <span>{severity.label}</span>
    </div>
  );
  const reportMetaLine = (
    <p className="text-xs text-zinc-500">
      Reported {new Date(localReport.reported_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
      {localReport.reported_by_name ? ` by ${localReport.reported_by_name}` : ""}
    </p>
  );
  const reportHeader = (
    <div className="flex flex-col gap-2">
      {severityBadge}
      {reportMetaLine}
    </div>
  );
  const reportPhotoBlock = localReport.photo_url ? (
    <div
      className="relative w-full h-40 rounded-lg overflow-hidden border border-zinc-700 shrink-0 group cursor-zoom-in"
      onClick={() => setReportPhotoLightboxOpen(true)}
    >
      <img src={localReport.photo_url} alt="Reported trash" className="w-full h-full object-cover" />
      <span className="pointer-events-none absolute bottom-1 right-1 text-[10px] text-white/80 bg-black/60 rounded px-1.5 py-0.5 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
        🔍 Enlarge
      </span>
    </div>
  ) : null;
  const reportPhotoLightbox = reportPhotoLightboxOpen && localReport.photo_url && (
    <Lightbox
      images={[localReport.photo_url]}
      index={0}
      onClose={() => setReportPhotoLightboxOpen(false)}
      onNavigate={() => { }}
    />
  );

  const flagControl = !userId ? null : (
    <div className="pt-1 text-center">
      {flagState === "confirming" ? (
        <div className="flex flex-col items-center gap-1.5">
          <p className="text-xs text-zinc-400">Flag this report as inaccurate or inappropriate?</p>
          <div className="flex items-center gap-3">
            <button
              onClick={handleFlag}
              className="inline-flex items-center justify-center min-h-11 px-4 rounded-full bg-red-600 hover:bg-red-500 text-sm font-bold text-white active:scale-[0.97] transition-[background-color,transform] duration-150"
            >
              Yes, flag it
            </button>
            <button
              onClick={() => setFlagState("idle")}
              className="inline-flex items-center justify-center min-h-11 px-4 rounded-full bg-zinc-800 hover:bg-zinc-700 text-sm font-semibold text-zinc-200 active:scale-[0.97] transition-[background-color,transform] duration-150"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : flagState === "done" ? (
        <div className="flex flex-col items-center gap-1">
          <p className="text-xs text-zinc-500">Thanks, this report has been flagged for review.</p>
          <button
            onClick={handleUnflag}
            className="inline-flex items-center justify-center min-h-11 px-4 rounded-full bg-zinc-800 hover:bg-zinc-700 text-sm font-semibold text-zinc-200 active:scale-[0.97] transition-[background-color,transform] duration-150"
          >
            Undo
          </button>
        </div>
      ) : (
        <button
          onClick={() => setFlagState("confirming")}
          disabled={flagState === "submitting"}
          className="disabled:opacity-40 inline-flex items-center justify-center min-h-11 px-4 rounded-full bg-zinc-800 hover:bg-zinc-700 text-sm font-semibold text-red-300 active:scale-[0.97] transition-[background-color,transform] duration-150"
          title={
            gameSettings.flag_auto_hide_threshold !== undefined
              ? `Flag this if it's fake, inaccurate, or has an inappropriate photo. If ${gameSettings.flag_auto_hide_threshold} people flag it, it's automatically removed from the map.`
              : undefined
          }
        >
          {flagState === "submitting" ? "Flagging…" : "🚩 Report this (inaccurate or inappropriate)"}
        </button>
      )}
      {localReport.flag_count > 0 && (
        <p
          className="text-xs text-zinc-600 mt-1"
          title={
            gameSettings.flag_auto_hide_threshold !== undefined
              ? `Flag this if it's fake, inaccurate, or has an inappropriate photo. If ${gameSettings.flag_auto_hide_threshold} people flag it, it's automatically removed from the map.`
              : undefined
          }
        >
          {localReport.flag_count} of <SettingValue value={gameSettings.flag_auto_hide_threshold} loading={settingsLoading} /> flags needed to remove this report
        </p>
      )}
      {flagError && <p className="text-red-400 text-xs mt-1">{flagError}</p>}
    </div>
  );

  if (!userId) {
    return (
      <ModalShell title="Claim This Report" badge="Beta" onClose={onClose}>
        <div className="flex flex-col items-center gap-3 py-4">
          <span className="text-4xl">🎯</span>
          <p className="text-zinc-100 text-sm text-center">Sign in to claim this report and earn a <SettingValue value={gameSettings.claim_challenge_multiplier} loading={settingsLoading} />× challenge bonus.</p>
          <Link
            href={`/login?next=${pathname}`}
            className="w-full py-2 rounded-lg bg-violet-600 hover:bg-violet-500 active:bg-violet-500 active:scale-[0.97] text-white text-sm font-semibold text-center transition-[background-color,transform] duration-150 touch-manipulation"
          >
            Sign in
          </Link>
        </div>
      </ModalShell>
    );
  }

  // Claimed by someone else — read-only info state. claimed_by_user_id is left in place after a
  // claim is released or expires (so the reclaim cooldown can key off it), so this must also check
  // status is still actively claimed — otherwise a report that reverted to "open" weeks ago would
  // permanently show as claimed to everyone but the original claimant.
  if (localReport.claimed_by_user_id && !isMine && (localReport.status === "scheduled" || localReport.status === "in_progress")) {
    return (
      <ModalShell title="Report Claimed" badge="Beta" onClose={onClose} footerId={localReport.id}>
        <div className="flex flex-col items-center gap-3 py-4">
          <div className="flex flex-col items-center gap-2">
            {severityBadge}
            {reportMetaLine}
          </div>
          {reportPhotoBlock}
          <span className="text-4xl">🔒</span>
          <p className="text-zinc-100 text-sm text-center">
            Someone else is already working this report. If they don&apos;t finish in time, it&apos;ll reopen for anyone to claim.
          </p>
          <button onClick={onClose} className="mt-1 inline-flex items-center justify-center min-h-11 px-4 rounded-full bg-zinc-800 hover:bg-zinc-700 text-sm font-semibold text-zinc-200 active:scale-[0.97] transition-[background-color,transform] duration-150">
            Close
          </button>
          {flagControl}
        </div>
        {reportPhotoLightbox}
      </ModalShell>
    );
  }

  // Unclaimed, but the user already has a different claim in progress — challenge mode is
  // one-at-a-time, so point them at their existing claim instead of offering a new one.
  if (localReport.status === "open" && blockedByOtherClaim) {
    return (
      <ModalShell title="Claim This Report" badge="Beta" onClose={onClose}>
        <div className="flex flex-col items-center gap-3 py-4">
          <span className="text-4xl">⛔</span>
          <p className="text-zinc-100 text-sm text-center">
            You already have an active claim in progress. Finish it, or let its timer run out, before claiming another report.
          </p>
          <button
            onClick={onViewActiveClaim}
            className="w-full py-2 rounded-lg bg-violet-600 hover:bg-violet-500 active:bg-violet-500 active:scale-[0.97] text-white text-sm font-semibold transition-[background-color,transform] duration-150 touch-manipulation"
          >
            View my active claim
          </button>
          <button onClick={onClose} className="inline-flex items-center justify-center min-h-11 px-4 rounded-full bg-zinc-800 hover:bg-zinc-700 text-sm font-semibold text-zinc-200 active:scale-[0.97] transition-[background-color,transform] duration-150">
            Close
          </button>
        </div>
      </ModalShell>
    );
  }

  // Unclaimed — offer the claim action. Every number on this screen (windows, radius,
  // bonus) is part of the deal the user is agreeing to, so don't offer the claim at all
  // until they're all loaded — a stale/default number here could talk someone into a
  // time-boxed challenge on terms that don't match what the server will actually enforce.
  if (localReport.status === "open" && !claimSettingsReady) {
    return (
      <ModalShell title="Claim This Report" badge="Beta" onClose={onClose}>
        <div className="flex flex-col items-center gap-3 py-8">
          <span className="w-6 h-6 border-2 border-zinc-600 border-t-violet-500 rounded-full animate-spin" />
          <p className="text-xs text-zinc-500">
            {settingsLoading ? "Loading challenge settings…" : "Couldn't load challenge settings. Try again."}
          </p>
        </div>
      </ModalShell>
    );
  }
  if (localReport.status === "open") {
    const afterWindow = claimAfterWindowMinutes(localReport.severity, afterWindowMinutesBySeverity);
    return (
      <ModalShell title="Claim This Report" badge="Beta" onClose={onClose} compact footerId={localReport.id}>
        <div className="flex flex-col gap-3">
          {severityBadge}
          <p className="-mt-1 text-xs text-zinc-500">{severityDescription(localReport.severity, afterWindow)}</p>
          <p className="text-[11px] text-zinc-600">
            Reported {new Date(localReport.reported_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
            {localReport.reported_by_name ? ` by ${localReport.reported_by_name}` : ""}
          </p>
          {reportPhotoBlock}
          <div className="flex items-center gap-2 px-3 py-2 rounded-lg border border-violet-800/60 bg-violet-950/30 text-xs text-violet-300">
            <span className="text-base shrink-0">🎯</span>
            <span>
              Claim it to start the challenge: arrive with a before photo, then clean it up for an after photo.
              Complete both in time for a <span className="font-bold text-violet-200">{gameSettings.claim_challenge_multiplier!}×</span> score bonus.
            </span>
          </div>
          <div className="flex flex-col gap-1.5 px-3 py-2 rounded-lg border border-zinc-700 bg-zinc-900/60 text-xs text-zinc-300">
            <div className="flex items-center gap-2">
              <span className="shrink-0">⏱️</span>
              <span>
                Arrive & submit before photo: <span className="font-semibold text-zinc-100">{gameSettings.claim_before_window_minutes!} min</span>
              </span>
            </div>
            <div className="flex items-center gap-2">
              <span className="shrink-0">🧹</span>
              <span>
                Clean up & submit after photo: <span className="font-semibold text-zinc-100">{afterWindow} min</span>
              </span>
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <MiniMapPreview lat={localReport.latitude} lng={localReport.longitude} styleId={activeMapStyle} interactive />
            <button
              onClick={() => openDirections(localReport.latitude, localReport.longitude)}
              className="self-start flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-violet-800/60 bg-violet-950/30 text-xs font-medium text-violet-300 hover:border-violet-600 hover:text-violet-200 active:border-violet-600 active:text-violet-200 active:scale-[0.97] transition-[background-color,border-color,color,transform] duration-150 touch-manipulation"
            >
              🗺️ Get Directions
            </button>
          </div>
          {error && <p className="text-red-400 text-xs">{error}</p>}
          <div className="flex gap-2">
            <button
              onClick={onClose}
              className="flex-1 py-2 rounded-lg border border-zinc-700 text-zinc-400 text-sm hover:bg-zinc-800 active:bg-zinc-800 active:scale-[0.97] transition-[background-color,transform] duration-150 touch-manipulation"
            >
              Cancel
            </button>
            <button
              onClick={handleClaim}
              disabled={submitting}
              className="flex-1 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 active:bg-violet-500 active:scale-[0.97] disabled:active:scale-100 disabled:opacity-40 disabled:cursor-not-allowed text-white text-sm font-semibold transition-[background-color,transform] duration-150 touch-manipulation"
            >
              {submitting ? "Claiming…" : "🎯 Claim"}
            </button>
          </div>
          {flagControl}
        </div>
        {reportPhotoLightbox}
      </ModalShell>
    );
  }

  // Claimed by me, awaiting before-photo.
  if (localReport.status === "scheduled") {
    return (
      <ModalShell title="Get There & Snap a Before Photo" badge="Beta" onClose={onClose} compact footerId={localReport.id}>
        <div className="flex flex-col gap-3">
          {reportHeader}
          {reportPhotoBlock}
          <div className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-xs ${beforeCountdown.expired
            ? "border-red-800/60 bg-red-950/30 text-red-300"
            : "border-violet-800/60 bg-violet-950/30 text-violet-300"
            }`}>
            <span className="text-base shrink-0">⏱️</span>
            <span>
              {beforeCountdown.expired
                ? "Time's up, this claim has expired. Close and reclaim if it's still available."
                : <>Time left to arrive: <span className="font-bold">{beforeCountdown.label}</span></>}
            </span>
          </div>
          <div className="flex flex-col gap-2">
            <MiniMapPreview lat={localReport.latitude} lng={localReport.longitude} styleId={activeMapStyle} interactive />
            <button
              onClick={() => openDirections(localReport.latitude, localReport.longitude)}
              className="self-start flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-violet-800/60 bg-violet-950/30 text-xs font-medium text-violet-300 hover:border-violet-600 hover:text-violet-200 active:border-violet-600 active:text-violet-200 active:scale-[0.97] transition-[background-color,border-color,color,transform] duration-150 touch-manipulation"
            >
              🗺️ Get Directions
            </button>
          </div>
          {!withinClaimRadius && (
            <div className="flex items-center gap-2 px-3 py-2 rounded-lg border border-amber-800/60 bg-amber-950/30 text-xs text-amber-300">
              <span className="text-base shrink-0">📍</span>
              <span>
                {radiusMeters === null
                  ? "Loading claim settings…"
                  : distanceToReport === null
                    ? "Waiting for your location to confirm you're at the report…"
                    : <>You&apos;re ~{formatHotspotDistance(distanceToReport, localReport.unit_type)} away. Get within {formatHotspotDistance(radiusMeters, localReport.unit_type)} to submit a photo.</>}
              </span>
            </div>
          )}
          <div>
            <label className="block text-xs text-zinc-500 mb-1.5">Before photo (required)</label>
            {withinClaimRadius ? (
              <>
                <PhotoCaptureInput multiple={false} onFilesSelected={(files) => setPhoto(files[0] ?? null)} />
                {photoPreview && (
                  <div className="mt-2 flex justify-center">
                    <div className="relative w-40 h-40 rounded-lg overflow-hidden border border-zinc-700 shrink-0 group">
                      <img
                        src={photoPreview}
                        alt=""
                        className="w-full h-full object-cover cursor-zoom-in"
                        onClick={() => setLightboxOpen(true)}
                      />
                      <span className="pointer-events-none absolute bottom-1 right-1 text-[10px] text-white/80 bg-black/60 rounded px-1.5 py-0.5 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                        🔍 Enlarge
                      </span>
                      <IconButton
                        onClick={() => setPhoto(null)}
                        size="sm"
                        className="absolute top-1 right-1 bg-black/70 text-white text-xs leading-none rounded-lg! w-6! h-6!"
                        aria-label="Remove photo"
                      >
                        ×
                      </IconButton>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="rounded-lg border border-dashed border-zinc-700 px-3 py-4 text-center text-xs text-zinc-500">
                Get closer to the report location to enable the camera.
              </div>
            )}
          </div>
          {error && <p className="text-red-400 text-xs">{error}</p>}
          <div className="flex gap-2 pt-1">
            <button
              onClick={onClose}
              className="flex-1 py-2 rounded-lg border border-zinc-700 text-zinc-400 text-sm hover:bg-zinc-800 active:bg-zinc-800 active:scale-[0.97] transition-[background-color,transform] duration-150 touch-manipulation"
            >
              Cancel
            </button>
            <button
              onClick={handleBeforePhoto}
              disabled={!photo || submitting || beforeCountdown.expired || !withinClaimRadius}
              className="flex-1 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 active:bg-violet-500 active:scale-[0.97] disabled:active:scale-100 disabled:opacity-40 disabled:cursor-not-allowed text-white text-sm font-semibold transition-[background-color,transform] duration-150 touch-manipulation"
            >
              {submitting ? "Submitting…" : "Submit before photo"}
            </button>
          </div>
          <button
            onClick={handleRelease}
            disabled={submitting}
            className="disabled:opacity-40 inline-flex items-center justify-center min-h-11 px-4 rounded-full bg-zinc-800 hover:bg-zinc-700 text-sm font-semibold text-zinc-200 active:scale-[0.97] transition-[background-color,transform] duration-150"
          >
            Back out of this claim
          </button>
          {flagControl}
        </div>
        {lightboxOpen && photoPreview && (
          <Lightbox images={[photoPreview]} index={0} onClose={() => setLightboxOpen(false)} onNavigate={() => { }} />
        )}
        {reportPhotoLightbox}
      </ModalShell>
    );
  }

  // Claimed by me, before-photo submitted, awaiting after-photo.
  return (
    <ModalShell title="Clean It Up & Snap an After Photo" badge="Beta" onClose={onClose} compact footerId={localReport.id}>
      <div className="flex flex-col gap-4">
        {reportHeader}
        {reportPhotoBlock}
        <div className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-xs ${afterCountdown.expired
          ? "border-red-800/60 bg-red-950/30 text-red-300"
          : "border-violet-800/60 bg-violet-950/30 text-violet-300"
          }`}>
          <span className="text-base shrink-0">⏱️</span>
          <span>
            {afterCountdown.expired
              ? "Time's up. This claim has expired. Close and reclaim if it's still available."
              : <>Time left to finish: <span className="font-bold">{afterCountdown.label}</span></>}
          </span>
        </div>
        <MiniMapPreview lat={localReport.latitude} lng={localReport.longitude} styleId={activeMapStyle} interactive />
        {!withinClaimRadius && (
          <div className="flex items-center gap-2 px-3 py-2 rounded-lg border border-amber-800/60 bg-amber-950/30 text-xs text-amber-300">
            <span className="text-base shrink-0">📍</span>
            <span>
              {radiusMeters === null
                ? "Loading claim settings…"
                : distanceToReport === null
                  ? "Waiting for your location to confirm you're at the report…"
                  : <>You&apos;re ~{formatHotspotDistance(distanceToReport, localReport.unit_type)} away. Get within {formatHotspotDistance(radiusMeters, localReport.unit_type)} to submit a photo.</>}
            </span>
          </div>
        )}
        <div>
          <label className="block text-xs text-zinc-500 mb-1.5">After photo (required)</label>
          {withinClaimRadius ? (
            <>
              <PhotoCaptureInput multiple={false} onFilesSelected={(files) => setPhoto(files[0] ?? null)} />
              {photoPreview && (
                <div className="mt-2 flex justify-center">
                  <div className="relative w-40 h-40 rounded-lg overflow-hidden border border-zinc-700 shrink-0 group">
                    <img
                      src={photoPreview}
                      alt=""
                      className="w-full h-full object-cover cursor-zoom-in"
                      onClick={() => setLightboxOpen(true)}
                    />
                    <span className="pointer-events-none absolute bottom-1 right-1 text-[10px] text-white/80 bg-black/60 rounded px-1.5 py-0.5 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                      🔍 Enlarge
                    </span>
                    <IconButton
                      onClick={() => setPhoto(null)}
                      size="sm"
                      className="absolute top-1 right-1 bg-black/70 text-white text-xs leading-none rounded-lg! w-6! h-6!"
                      aria-label="Remove photo"
                    >
                      ×
                    </IconButton>
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="rounded-lg border border-dashed border-zinc-700 px-3 py-4 text-center text-xs text-zinc-500">
              Get closer to the report location to enable the camera.
            </div>
          )}
        </div>
        {error && <p className="text-red-400 text-xs">{error}</p>}
        <div className="flex gap-2 pt-1">
          <button
            onClick={onClose}
            className="flex-1 py-2 rounded-lg border border-zinc-700 text-zinc-400 text-sm hover:bg-zinc-800 active:bg-zinc-800 active:scale-[0.97] transition-[background-color,transform] duration-150 touch-manipulation"
          >
            Cancel
          </button>
          <button
            onClick={handleAfterPhoto}
            disabled={!photo || submitting || afterCountdown.expired || !withinClaimRadius}
            className="flex-1 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 active:bg-violet-500 active:scale-[0.97] disabled:active:scale-100 disabled:opacity-40 disabled:cursor-not-allowed text-white text-sm font-semibold transition-[background-color,transform] duration-150 touch-manipulation leading-tight"
          >
            {submitting ? (
              "Submitting…"
            ) : (
              <span className="flex flex-col items-center">
                <span>Submit after photo</span>
                <span className="text-[11px] font-normal opacity-90">
                  (<SettingValue value={gameSettings.claim_challenge_multiplier} loading={settingsLoading} />× bonus)
                </span>
              </span>
            )}
          </button>
        </div>
        <button
          onClick={handleRelease}
          disabled={submitting}
          className="disabled:opacity-40 inline-flex items-center justify-center min-h-11 px-4 rounded-full bg-zinc-800 hover:bg-zinc-700 text-sm font-semibold text-zinc-200 active:scale-[0.97] transition-[background-color,transform] duration-150"
        >
          Back out of this claim
        </button>
        {flagControl}
      </div>
      {lightboxOpen && photoPreview && (
        <Lightbox images={[photoPreview]} index={0} onClose={() => setLightboxOpen(false)} onNavigate={() => { }} />
      )}
      {reportPhotoLightbox}
    </ModalShell>
  );
}

// Persistent running timer for the user's one active claim, visible on the map even while
// the claim modal itself is closed — tapping it reopens the modal to submit the next photo.
function ActiveClaimBadge({
  claim,
  onClick,
  onExpired,
}: {
  claim: ClickedReport;
  onClick: () => void;
  onExpired: (reportId: string) => void;
}) {
  const isScheduled = claim.status === "scheduled";
  const countdown = useCountdownLabel(isScheduled ? claim.claim_before_deadline_at : claim.claim_after_deadline_at);

  useEffect(() => {
    if (countdown.expired) onExpired(claim.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [countdown.expired]);

  return (
    <button
      onClick={onClick}
      className={`absolute top-[5.5rem] sm:top-[calc(var(--map-top,0px)+1rem)] left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 px-3 py-1.5 rounded-full border text-xs font-medium backdrop-blur-sm shadow-elevation-3 transition-[background-color,transform] duration-150 active:scale-[0.96] touch-manipulation ${countdown.expired
        ? "border-red-800/60 bg-red-950/80 text-red-300 hover:bg-red-900/80 active:bg-red-900/80 active:scale-[0.97]"
        : "border-violet-800/60 bg-violet-950/80 text-violet-200 hover:bg-violet-900/80 active:bg-violet-900/80 active:scale-[0.97]"
        }`}
    >
      <span className="text-sm">🎯</span>
      <span>
        {countdown.expired ? (
          "Claim expired. Tap to view"
        ) : isScheduled ? (
          <>Arrive by <span className="font-bold tabular-nums">{countdown.label}</span></>
        ) : (
          <>Clean up by <span className="font-bold tabular-nums">{countdown.label}</span></>
        )}
      </span>
    </button>
  );
}

// ─── Host cleanup event modal ─────────────────────────────────────────────────

function HostEventModal({
  campaignId,
  userId,
  adminGroups,
  gps,
  overrideCoords,
  onEnterPinPicker,
  onEnterRoutePicker,
  routeOverride,
  onClose,
  activeMapStyle,
  onRouteAdded,
}: {
  campaignId: string;
  userId: string;
  adminGroups: { id: string; name: string; image_url?: string | null }[];
  gps: ReturnType<typeof useGPS>;
  overrideCoords: Coords | null;
  onEnterPinPicker: (coords: Coords) => void;
  onEnterRoutePicker: (startCoords?: Coords) => void;
  routeOverride: RouteLineString | null;
  onClose: () => void;
  activeMapStyle?: string;
  onRouteAdded?: (route: { id: string; route: RouteLineString }) => void;
}) {
  const router = useRouter();
  const [groupId, setGroupId] = useState(adminGroups[0]?.id ?? "");
  const [cohostGroupIds, setCohostGroupIds] = useState<string[]>([]);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [meetupDetails, setMeetupDetails] = useState("");
  const [scheduledStart, setScheduledStart] = useState("");
  const [scheduledEnd, setScheduledEnd] = useState("");
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ id: string; join_code: string } | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const [addressValue, setAddressValue] = useState("");
  const [addressCity, setAddressCity] = useState("");
  const [addressState, setAddressState] = useState("");
  const [addressPostalCode, setAddressPostalCode] = useState("");
  const [addressCountry, setAddressCountry] = useState("");
  const [addressCoords, setAddressCoords] = useState<Coords | null>(null);
  const [maxAttendees, setMaxAttendees] = useState("");
  const [externalLink, setExternalLink] = useState("");
  const [route, setRoute] = useState<RouteLineString | null>(null);
  const [loggingMode, setLoggingMode] = useState<"organizer_total" | "individual">("organizer_total");
  const [sponsorshipId, setSponsorshipId] = useState<string | null>(null);
  const [locationKind, setLocationKind] = useState<"spot" | "route">("spot");
  const [showAddressDetails, setShowAddressDetails] = useState(false);
  const [viewMode, setViewMode] = useState<"guided" | "full">(() => {
    if (typeof window === "undefined") return "guided";
    return localStorage.getItem("frontline:host-event-view-mode") === "full" ? "full" : "guided";
  });
  const changeViewMode = (mode: "guided" | "full") => {
    setViewMode(mode);
    localStorage.setItem("frontline:host-event-view-mode", mode);
  };
  const [guidedStep, setGuidedStep] = useState(0);

  // A freshly finished route arrives via routeOverride once the map's route picker reports
  // "Finish route" — this is a purely decorative/pre-planning route for the event listing
  // (e.g. for groups to screenshot and post to social media ahead of time), so unlike
  // ContributeModal's route mode there's no zip-crediting step: the event's location pin
  // still determines geo_unit_id.
  useEffect(() => {
    if (!routeOverride) return;
    setRoute(routeOverride);
    setLocationKind("route");
  }, [routeOverride]);

  useEffect(() => { if (gps.status === "idle") gps.capture(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!imageFile) {
      setImagePreview(null);
      return;
    }
    const url = URL.createObjectURL(imageFile);
    setImagePreview(url);
    return () => URL.revokeObjectURL(url);
  }, [imageFile]);

  // With a route drawn, the location field is hidden (see `{!route && ...}` below) and the
  // route's own first node is the meeting point -- falling back to overrideCoords/addressCoords/
  // gps.coords here would silently use a stale or unrelated location (e.g. wherever the
  // organizer's GPS was standing), disconnected from the route they actually drew.
  const routeStart = route?.coordinates?.[0] ?? null;
  const submitCoords = routeStart
    ? { latitude: routeStart[1], longitude: routeStart[0] }
    : overrideCoords ?? addressCoords ?? gps.coords;
  const { partners: nearbyPartners } = useNearbyPartners(
    submitCoords?.latitude ?? null,
    submitCoords?.longitude ?? null,
    undefined,
    undefined,
    route?.coordinates
  );
  const hasNearbyPartners = nearbyPartners.length > 0;
  const sponsoredAreas = useSponsoredAreas({
    value: sponsorshipId,
    onChange: setSponsorshipId,
    groupId,
    lat: submitCoords?.latitude ?? null,
    lng: submitCoords?.longitude ?? null,
  });
  const hasSponsoredAreas = sponsoredAreas.length > 0;
  const [selectedOfferIds, setSelectedOfferIds] = useState<string[]>([]);
  const toggleOfferId = (offerId: string) => {
    setSelectedOfferIds((prev) => (prev.includes(offerId) ? prev.filter((id) => id !== offerId) : [...prev, offerId]));
  };
  const hostEventSteps: GuidedStep[] = [
    { key: "basics", label: "Basics" },
    { key: "schedule", label: "Schedule & Logging" },
    { key: "logistics", label: "Logistics" },
    { key: "location", label: "Location" },
    ...(hasSponsoredAreas ? [{ key: "sponsored", label: "Sponsored area" }] : []),
    ...(hasNearbyPartners ? [{ key: "partners", label: "Nearby Partners" }] : []),
    { key: "photo", label: "Cover photo" },
  ];
  const endBeforeStart = !!scheduledEnd && !!scheduledStart && new Date(scheduledEnd) <= new Date(scheduledStart);
  const canSubmit = !!groupId && !!title.trim() && !!scheduledStart && !!submitCoords && !endBeforeStart;

  // Per-step "Continue" gating for the guided flow — jumping directly to a step via the
  // step-pills is never blocked, only advancing past a step with Continue is.
  const hostEventStepBlockedReason: (string | null)[] = [
    !title.trim() ? "Add a title to continue" : null,
    !scheduledStart ? "Pick a start date to continue" : endBeforeStart ? "End time must be after the start to continue" : null,
    null,
    !submitCoords ? "Set a location to continue" : locationKind === "route" && !route ? "Draw your route to continue" : null,
    ...(hasSponsoredAreas ? [null] : []),
    ...(hasNearbyPartners ? [null] : []),
    null,
  ];
  const activeGuidedStep = Math.min(guidedStep, hostEventSteps.length - 1);

  const handleSubmit = async () => {
    if (!canSubmit || !submitCoords) return;
    if (endBeforeStart) {
      setError("End time can't be before the start time. Pick a later time.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const result = await createCleanupEvent({
        campaignId,
        groupId,
        organizerUserId: userId,
        title,
        description,
        imageFile,
        scheduledStart: new Date(scheduledStart).toISOString(),
        scheduledEnd: scheduledEnd ? new Date(scheduledEnd).toISOString() : null,
        latitude: submitCoords.latitude,
        longitude: submitCoords.longitude,
        addressLine1: !route && addressValue.trim() ? addressValue.trim() : null,
        meetupDetails: meetupDetails.trim() || null,
        city: !route && addressCity.trim() ? addressCity.trim() : null,
        state: !route && addressState.trim() ? addressState.trim() : null,
        postalCode: !route && addressPostalCode.trim() ? addressPostalCode.trim() : null,
        country: !route && addressCountry.trim() ? addressCountry.trim() : null,
        maxAttendees: maxAttendees.trim() ? Number(maxAttendees) : null,
        externalLink: externalLink.trim() || null,
        route,
        cohostGroupIds,
        loggingMode,
        sponsorshipId,
      });
      if (selectedOfferIds.length > 0) {
        const supabase = createClient();
        const allOffers = nearbyPartners.flatMap((p) => p.eventOffers);
        await supabase
          .schema("public")
          .from("cleanup_event_offers")
          .insert(selectedOfferIds.map((offer_id) => ({
            cleanup_id: result.id,
            offer_id,
            added_by: userId,
            max_redemptions: allOffers.find((o) => o.id === offer_id)?.event_redemption_limit ?? null,
          })));
        const fastapiUrl = process.env.NEXT_PUBLIC_FASTAPI_URL;
        for (const offer_id of selectedOfferIds) {
          fetch(`${fastapiUrl}/api/partners/offers/${offer_id}/events/${result.id}/notify-attachment`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ organizer_user_id: userId }),
          }).catch(() => { });
        }
      }
      setCreated(result);
      if (route) onRouteAdded?.({ id: result.id, route });
      router.refresh();
    } catch (err) {
      setError(extractErrorMessage(err, "Couldn't create the event. Please try again."));
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelJustCreated = async () => {
    if (!created) return;
    setCancelling(true);
    setError(null);
    try {
      await updateCleanupEvent({ cleanupId: created.id, organizerUserId: userId, status: "cancelled" });
      setCancelled(true);
      router.refresh();
    } catch {
      setError("Couldn't cancel. You can cancel it from the event page instead.");
    } finally {
      setCancelling(false);
    }
  };

  if (created) {
    return (
      <ModalShell onClose={onClose}>
        <div className="flex flex-col items-center gap-3 py-4">
          <span className="text-4xl">📅</span>
          <p className="text-zinc-100 font-semibold text-center">
            {cancelled ? "Event cancelled" : "Event created!"}
          </p>
          {!cancelled && (
            <p className="text-zinc-500 text-xs text-center">
              Join code <span className="font-mono text-zinc-300">{created.join_code}</span>. Share it so attendees can check in without GPS.
            </p>
          )}
          {error && <p className="text-red-400 text-xs text-center">{error}</p>}
          <div className="flex gap-2 w-full mt-1">
            <Link
              href={`/cleanup-events/${created.id}`}
              className="flex-1 inline-flex items-center justify-center min-h-12 rounded-full bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-sm font-bold active:scale-[0.97] transition-[background-color,transform] duration-150 touch-manipulation"
            >
              View event
            </Link>
            <button
              onClick={onClose}
              className="flex-1 min-h-12 rounded-full bg-zinc-100 hover:bg-white text-zinc-900 text-sm font-bold active:scale-[0.97] transition-[background-color,transform] duration-150 touch-manipulation"
            >
              Done
            </button>
          </div>
          {!cancelled && (
            <UndoButton
              onConfirm={handleCancelJustCreated}
              busy={cancelling}
              label="Created by mistake? Cancel event"
              busyLabel="Cancelling…"
              confirmLabel="Yes, cancel event"
            />
          )}
        </div>
      </ModalShell>
    );
  }

  const basicsSection = (
    <>
      {adminGroups.length > 1 ? (
        <div>
          <label className="block text-xs text-zinc-500 mb-1.5">Hosting group</label>
          <select
            value={groupId}
            onChange={(e) => {
              setGroupId(e.target.value);
              setCohostGroupIds((prev) => prev.filter((id) => id !== e.target.value));
            }}
            className="w-full min-h-11 px-3 py-2.5 rounded-lg bg-zinc-800 border border-zinc-700 text-zinc-200 text-sm"
          >
            {adminGroups.map((g) => (
              <option key={g.id} value={g.id}>{g.name}</option>
            ))}
          </select>
        </div>
      ) : (
        adminGroups[0] && (
          <div className="flex items-center gap-2.5 px-1">
            <div className="w-8 h-8 shrink-0 rounded-full bg-zinc-800 border border-zinc-700 overflow-hidden flex items-center justify-center">
              {adminGroups[0].image_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={adminGroups[0].image_url} alt="" className="w-full h-full object-cover" />
              ) : (
                <span className="text-xs font-bold text-zinc-400">{(adminGroups[0].name || "?")[0].toUpperCase()}</span>
              )}
            </div>
            <div className="min-w-0">
              <p className="text-[11px] text-zinc-500 leading-tight">Hosting as</p>
              <p className="text-sm text-zinc-200 font-medium truncate leading-tight">{adminGroups[0].name}</p>
            </div>
          </div>
        )
      )}

      {groupId && (
        <CohostGroupPicker
          primaryGroupId={groupId}
          value={cohostGroupIds}
          onChange={setCohostGroupIds}
        />
      )}

      <div>
        <label className="block text-xs text-zinc-500 mb-1.5">Title</label>
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Saturday shoreline cleanup"
          className="w-full min-h-11 px-3 py-2.5 rounded-lg bg-zinc-800 border border-zinc-700 text-zinc-200 text-sm placeholder:text-zinc-600"
        />
      </div>

      <div>
        <label className="block text-xs text-zinc-500 mb-1.5">Description</label>
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          rows={2}
          className="w-full min-h-11 px-3 py-2.5 rounded-lg bg-zinc-800 border border-zinc-700 text-zinc-200 text-sm placeholder:text-zinc-600 resize-none"
        />
      </div>

      <div>
        <label className="block text-xs text-zinc-500 mb-1.5">Meetup details (optional)</label>
        <textarea
          value={meetupDetails}
          onChange={(e) => setMeetupDetails(e.target.value)}
          rows={2}
          maxLength={140}
          placeholder="e.g. By the bagel shop on the corner, look for the green shirts"
          className="w-full min-h-11 px-3 py-2.5 rounded-lg bg-zinc-800 border border-zinc-700 text-zinc-200 text-sm placeholder:text-zinc-600 resize-none"
        />
      </div>
    </>
  );

  const scheduleSection = (
    <>
      <div className="min-w-0">
        <label className="block text-xs text-zinc-500 mb-1.5">Starts</label>
        <input
          type="datetime-local"
          value={scheduledStart}
          onChange={(e) => setScheduledStart(e.target.value)}
          className="block w-full min-w-0 max-w-[75%] min-h-11 px-3 py-2.5 rounded-lg bg-zinc-800 border border-zinc-700 text-zinc-200 text-sm"
        />
        <p className="mt-1 text-[11px] text-zinc-600">Tap outside the calendar to confirm your selection.</p>
      </div>
      <div className="min-w-0">
        <label className="block text-xs text-zinc-500 mb-1.5">Ends (optional)</label>
        <input
          type="datetime-local"
          value={scheduledEnd}
          min={scheduledStart || undefined}
          onChange={(e) => setScheduledEnd(e.target.value)}
          aria-invalid={endBeforeStart}
          className="block w-full min-w-0 max-w-[75%] min-h-11 px-3 py-2.5 rounded-lg bg-zinc-800 border border-zinc-700 text-zinc-200 text-sm"
        />
        {!scheduledEnd && (
          <p className="mt-1 text-[11px] text-zinc-600">If left blank, check-in stays open until 2 hours after the start time.</p>
        )}
        {endBeforeStart && (
          <p className="mt-1 text-[11px] text-red-400">
            That end time is before the start time ({new Date(scheduledStart).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}). Pick an end time after the start.
          </p>
        )}
      </div>

      <EventTimeFormWarnings start={scheduledStart} end={scheduledEnd} flagPast flagOddMinutes />

      <div>
        <div className="flex items-center justify-between gap-2 mb-1.5">
          <label className="block text-xs text-zinc-500">How should cleanups get logged?</label>
          <InlineTip title="Logging mode">
            <p><span className="font-semibold text-zinc-200">Organizer logs team total:</span> you enter the combined haul once. Points are split across eligible attendees.</p>
            <p><span className="font-semibold text-zinc-200">Attendees log themselves:</span> each person logs from the map near the event.</p>
            <p>Re-entering a team total wipes the earlier split and re-splits the full new total.</p>
          </InlineTip>
        </div>
        <select
          value={loggingMode}
          onChange={(e) => setLoggingMode(e.target.value as "organizer_total" | "individual")}
          className="w-full min-h-11 px-3 py-2.5 rounded-lg bg-zinc-800 border border-zinc-700 text-zinc-200 text-sm"
        >
          <option value="organizer_total">Organizer logs team total (recommended)</option>
          <option value="individual">Attendees self-log individually</option>
        </select>
        <p className="mt-1 text-xs text-zinc-400">
          {loggingMode === "organizer_total"
            ? "You enter the combined haul once everyone's done; points get split across attendees."
            : "Attendees self-log from the map near the event; no team total needed."}
        </p>
      </div>
    </>
  );

  const logisticsSection = (
    <>
      <div>
        <label className="block text-xs text-zinc-500 mb-1.5">RSVP limit (optional)</label>
        <input
          type="number"
          min={1}
          value={maxAttendees}
          onChange={(e) => setMaxAttendees(e.target.value.replace(/^0+(?=\d)/, ""))}
          placeholder="No limit"
          className="w-full min-w-0 min-h-11 px-3 py-2.5 rounded-lg bg-zinc-800 border border-zinc-700 text-zinc-200 text-sm placeholder:text-zinc-600"
        />
      </div>

      <div>
        <label className="block text-xs text-zinc-500 mb-1.5">Event link (optional)</label>
        <input
          type="url"
          value={externalLink}
          onChange={(e) => setExternalLink(e.target.value)}
          placeholder="https://... (site, waiver form, sign-up sheet)"
          className="w-full min-w-0 min-h-11 px-3 py-2.5 rounded-lg bg-zinc-800 border border-zinc-700 text-zinc-200 text-sm placeholder:text-zinc-600"
        />
      </div>
    </>
  );

  const useMyLocation = () => {
    if (gps.coords) setAddressCoords(gps.coords);
    else gps.capture();
  };

  const fullAddress = [addressValue, addressCity, [addressState, addressPostalCode].filter(Boolean).join(" "), addressCountry].filter(Boolean).join(", ");
  const areaCoords = overrideCoords ?? addressCoords ?? gps.coords ?? undefined;

  const locationSection = (
    <>
      <div className="grid grid-cols-2 gap-1 rounded-full bg-zinc-800 p-1" role="tablist" aria-label="Event location type">
        {([
          { kind: "spot", label: "📍 One spot" },
          { kind: "route", label: "🛤️ A route" },
        ] as const).map((opt) => (
          <button
            key={opt.kind}
            type="button"
            role="tab"
            aria-selected={locationKind === opt.kind}
            onClick={() => {
              setLocationKind(opt.kind);
              if (opt.kind === "spot") setRoute(null);
            }}
            className={`min-h-12 rounded-full px-3 text-sm font-bold transition-[background-color,color] duration-150 touch-manipulation ${locationKind === opt.kind ? "bg-zinc-100 text-zinc-900" : "text-zinc-400 hover:text-zinc-200"}`}
          >
            {opt.label}
          </button>
        ))}
      </div>
      <div className="flex items-start justify-between gap-2 -mt-1">
        <p className="min-w-0 flex-1 text-xs text-zinc-400">
          {locationKind === "route"
            ? "Jump to the area first, then draw the route on the map. Your first point (green dot) is the meetup spot and where \"Get directions\" goes, not the searched address."
            : "Search for an address, or move the pin on the map."}
        </p>
        <InlineTip title="Spot or route">
          <p><span className="font-semibold text-zinc-200">One spot:</span> everyone meets at a single address or pin.</p>
          <p><span className="font-semibold text-zinc-200">A route:</span> you draw a stretch of street or trail to clean along. The first point you draw (the green dot) is where people meet and where &quot;Get directions&quot; goes. Anyone along the route can check in.</p>
        </InlineTip>
      </div>

      {!route && (
        <div className="space-y-2">
          <label className="block text-sm font-semibold text-zinc-200">{locationKind === "route" ? "Where is the route?" : "Find the spot"}</label>
          <AddressAutocomplete
            value={addressValue}
            onChange={setAddressValue}
            onSelect={(s) => {
              setAddressValue(s.addressLine1);
              setAddressCity(s.city);
              setAddressState(s.state);
              setAddressPostalCode(s.postalCode);
              setAddressCountry(s.country);
              setAddressCoords({ latitude: s.lat, longitude: s.lng });
            }}
            placeholder={locationKind === "route" ? "Search a street, park, or neighborhood..." : "Search for an address..."}
          />
          {!overrideCoords && (
            <button
              type="button"
              onClick={useMyLocation}
              className="inline-flex items-center justify-center min-h-11 px-4 rounded-full bg-zinc-800 hover:bg-zinc-700 text-sm font-semibold text-zinc-200 active:scale-[0.97] transition-[background-color,transform] duration-150 touch-manipulation"
            >
              📍 Use my location
            </button>
          )}
          {!overrideCoords && !addressCoords && (
            <GpsIndicator status={gps.status} coords={gps.coords} errorCode={gps.errorCode} onRetry={gps.capture} />
          )}
        </div>
      )}

      {locationKind === "route" ? (
        route ? (
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="text-xs text-emerald-400 flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                Route drawn ({route.coordinates.length} node{route.coordinates.length === 1 ? "" : "s"})
              </span>
              <button
                type="button"
                onClick={() => onEnterRoutePicker(areaCoords ? { latitude: areaCoords.latitude, longitude: areaCoords.longitude } : undefined)}
                className="inline-flex items-center justify-center min-h-11 px-4 rounded-full bg-zinc-800 hover:bg-zinc-700 text-sm font-semibold text-zinc-200 active:scale-[0.97] transition-[background-color,transform] duration-150"
              >
                Redraw
              </button>
            </div>
            <RoutePreviewMap coordinates={route.coordinates} heightClassName="h-[200px]" interactive />
          </div>
        ) : (
          <>
            {areaCoords && (
              <MiniMapPreview key="route-area" lat={areaCoords.latitude} lng={areaCoords.longitude} styleId={activeMapStyle} heightClassName="h-[180px]" />
            )}
            <button
              type="button"
              onClick={() => onEnterRoutePicker(areaCoords ? { latitude: areaCoords.latitude, longitude: areaCoords.longitude } : undefined)}
              className="w-full min-h-12 inline-flex items-center justify-center gap-2 rounded-full bg-emerald-500 hover:bg-emerald-400 text-white text-sm font-bold active:scale-[0.97] transition-[background-color,transform] duration-150 touch-manipulation"
            >
              🛤️ Draw route here
            </button>
          </>
        )
      ) : (
        <>
          {submitCoords && (
            <MiniMapPreview key="spot-pin" lat={submitCoords.latitude} lng={submitCoords.longitude} styleId={activeMapStyle} interactive heightClassName="h-[200px]" />
          )}
          {submitCoords && (
            <button
              type="button"
              onClick={() => onEnterPinPicker(submitCoords)}
              className="self-start inline-flex items-center min-h-11 px-4 rounded-full bg-zinc-800 hover:bg-zinc-700 text-sm font-semibold text-zinc-200 active:scale-[0.97] transition-[background-color,transform] duration-150 touch-manipulation"
            >
              {overrideCoords ? "Reposition pin on map" : "Move pin on map"}
            </button>
          )}
          {fullAddress && (
            <div className="rounded-2xl bg-zinc-800/60 px-4 py-3">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">Address shown on the event</p>
              <p className="mt-0.5 text-sm text-zinc-100">{fullAddress}</p>
              <button
                type="button"
                onClick={() => setShowAddressDetails((v) => !v)}
                className="mt-1 inline-flex items-center min-h-11 text-sm font-semibold text-zinc-300 hover:text-zinc-100"
              >
                {showAddressDetails ? "Hide details" : "Edit details"}
              </button>
            </div>
          )}
          {(showAddressDetails || !fullAddress) && (
            <div className="grid grid-cols-2 gap-x-3 gap-y-4">
              <div className="col-span-2">
                <label className="block text-xs text-zinc-500 mb-1.5">Street address</label>
                <input
                  value={addressValue}
                  onChange={(e) => { setShowAddressDetails(true); setAddressValue(e.target.value); }}
                  className="w-full min-w-0 min-h-11 px-3 py-2.5 rounded-lg bg-zinc-800 border border-zinc-700 text-zinc-200 text-sm"
                />
              </div>
              {([
                ["City", addressCity, setAddressCity],
                ["State", addressState, setAddressState],
                ["Postal code", addressPostalCode, setAddressPostalCode],
                ["Country", addressCountry, setAddressCountry],
              ] as const).map(([label, value, set]) => (
                <div key={label}>
                  <label className="block text-xs text-zinc-500 mb-1.5">{label}</label>
                  <input
                    value={value}
                    onChange={(e) => { setShowAddressDetails(true); set(e.target.value); }}
                    className="w-full min-w-0 min-h-11 px-3 py-2.5 rounded-lg bg-zinc-800 border border-zinc-700 text-zinc-200 text-sm"
                  />
                </div>
              ))}
            </div>
          )}
        </>
      )}
      {locationKind === "route" && (
        <p className="rounded-2xl bg-zinc-800/60 px-4 py-3 text-xs text-zinc-300">
          Need more than one route? Draw one here, then add the others from the event page after you create it.
        </p>
      )}
    </>
  );

  const sponsoredSection = (
    <SponsoredAreaPicker areas={sponsoredAreas} value={sponsorshipId} onChange={setSponsorshipId} groupId={groupId} />
  );

  const partnersSection = (
    <NearbyPartnersPanel
      partners={nearbyPartners}
      selectedOfferIds={selectedOfferIds}
      onToggleOffer={toggleOfferId}
      maxAttendees={maxAttendees}
      onSetMaxAttendees={setMaxAttendees}
    />
  );

  const photoSection = (
    <>
      <div>
        <label className="block text-xs text-zinc-500 mb-1.5">Cover photo (optional)</label>
        <p className="text-[11px] text-zinc-600 mb-1.5">Shown at the top of the event page. This is not a photo from the cleanup itself.</p>
        <input
          type="file"
          accept="image/*"
          onChange={(e) => setImageFile(e.target.files?.[0] ?? null)}
          className="w-full text-sm text-zinc-400 file:mr-3 file:py-1.5 file:px-3 file:rounded file:border-0 file:bg-zinc-700 file:text-zinc-200 file:text-xs hover:file:bg-zinc-600 active:file:bg-zinc-600 transition-colors duration-150"
        />
        {imagePreview && (
          <div className="mt-2 flex flex-wrap gap-2">
            <div className="relative w-14 h-14 rounded-lg overflow-hidden border border-zinc-700 shrink-0">
              <img src={imagePreview} alt="" className="w-full h-full object-cover" />
              <IconButton
                onClick={() => setImageFile(null)}
                size="sm"
                className="absolute top-1 right-1 bg-black/70 text-white text-[10px] leading-none rounded-lg! w-6! h-6!"
                aria-label="Remove photo"
              >
                ×
              </IconButton>
            </div>
          </div>
        )}
      </div>
    </>
  );

  const hostEventStepSections = [
    basicsSection,
    scheduleSection,
    logisticsSection,
    locationSection,
    ...(hasSponsoredAreas ? [sponsoredSection] : []),
    ...(hasNearbyPartners ? [partnersSection] : []),
    photoSection,
  ];

  const lastHostStep = activeGuidedStep === hostEventSteps.length - 1;
  const hostBlocked = hostEventStepBlockedReason[activeGuidedStep];
  const hostFooter = lastHostStep ? (
    <FlowFooter
      onBack={activeGuidedStep > 0 ? () => setGuidedStep((s) => Math.max(0, s - 1)) : onClose}
      backLabel={activeGuidedStep > 0 ? "Back" : "Cancel"}
      primaryLabel={submitting ? "Creating..." : "Create event"}
      onPrimary={handleSubmit}
      primaryDisabled={!canSubmit || submitting}
    />
  ) : (
    <FlowFooter
      onBack={activeGuidedStep > 0 ? () => setGuidedStep((s) => Math.max(0, s - 1)) : onClose}
      backLabel={activeGuidedStep > 0 ? "Back" : "Cancel"}
      primaryLabel="Next"
      onPrimary={() => setGuidedStep((s) => Math.min(hostEventSteps.length - 1, s + 1))}
      primaryDisabled={!!hostBlocked}
      hint={hostBlocked}
    />
  );

  return (
    <ModalShell title="Host Cleanup Event" onClose={onClose} steps={hostEventSteps} stepIndex={activeGuidedStep} footer={hostFooter}>
      <div className="flex flex-col gap-4">
        {hostEventStepSections[activeGuidedStep]}
        {error && <p className="text-red-400 text-xs">{error}</p>}
      </div>
    </ModalShell>
  );
}

// ─── Solarpunk action modal ───────────────────────────────────────────────────

function SolarpunkActionModal({
  campaignId,
  userId,
  userGroups,
  gps,
  overrideCoords,
  onEnterPinPicker,
  onClose,
  onContributionSubmitted,
  activeMapStyle,
}: {
  campaignId: string;
  userId: string | null;
  userGroups: { id: string; name: string; image_url?: string | null }[];
  gps: ReturnType<typeof useGPS>;
  overrideCoords: Coords | null;
  onEnterPinPicker: () => void;
  onClose: () => void;
  onContributionSubmitted?: (lat: number | null, lng: number | null, value: number, photoUrl?: string) => void;
  activeMapStyle?: string;
}) {
  const pathname = usePathname();
  const [selectedCategoryIdx, setSelectedCategoryIdx] = useState<number | null>(null);
  const [selectedAction, setSelectedAction] = useState<{ key: string; label: string; points: number } | null>(null);
  const [photo, setPhoto] = useState<File | null>(null);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(() => {
    if (typeof window !== "undefined") {
      const stored = localStorage.getItem("frontline:contrib:group");
      if (stored === "__individual__") return null;
      if (stored && userGroups.some((g) => g.id === stored)) return stored;
    }
    return userGroups.length === 1 ? userGroups[0].id : null;
  });
  const [submitting, setSubmitting] = useState(false);
  const [animating, setAnimating] = useState(false);
  const [result, setResult] = useState<"success" | "outside" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const submitCoords = overrideCoords ?? gps.coords;
  const canSubmit = !submitting && !!selectedAction && !!submitCoords;

  const handleSubmit = async () => {
    if (!canSubmit || !selectedAction || !userId) return;
    setSubmitting(true);
    setError(null);
    try {
      let photoUrl: string | null = null;
      if (photo) photoUrl = await uploadToR2(photo);

      const res = await fetch(
        `${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/contributions/submit`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            campaign_id: campaignId,
            user_id: userId,
            group_id: selectedGroupId,
            contribution_type: "solarpunk_action",
            value: selectedAction.points,
            photo_url: photoUrl,
            notes: selectedAction.key,
            latitude: submitCoords!.latitude,
            longitude: submitCoords!.longitude,
          }),
        },
      );
      if (!res.ok) throw new Error(await res.text());
      const data = (await res.json()) as { claimed_territory: boolean };
      onContributionSubmitted?.(submitCoords!.latitude, submitCoords!.longitude, selectedAction.points, photoUrl ?? undefined);
      setAnimating(true);
      setTimeout(() => {
        setAnimating(false);
        setResult(data.claimed_territory ? "success" : "outside");
      }, BLOOM_ANIMATION_MS);
    } catch {
      setError("Submission failed. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  if (animating) return null;

  if (result) {
    return (
      <ModalShell onClose={onClose}>
        <div className="flex flex-col items-center gap-3 py-4">
          <span className="text-4xl">🌱</span>
          <p className="text-zinc-100 font-semibold text-center">
            {result === "success"
              ? `+${selectedAction?.points ?? 0} bloom points! Your hex is growing.`
              : "Action logged! 🌱"}
          </p>
          <button onClick={onClose} className="mt-2 inline-flex items-center justify-center min-h-11 px-4 rounded-full bg-zinc-800 hover:bg-zinc-700 text-sm font-semibold text-zinc-200 active:scale-[0.97] transition-[background-color,transform] duration-150">Close</button>
        </div>
      </ModalShell>
    );
  }

  const activeCat = selectedCategoryIdx !== null ? SOLARPUNK_ACTIONS[selectedCategoryIdx] : null;

  return (
    <ModalShell title="Log Solarpunk Action" onClose={onClose}>
      <div className="flex flex-col gap-4">

        {/* Location */}
        <div>
          <p className="text-xs text-zinc-500 mb-1.5">Your location (required)</p>
          <GpsIndicator status={gps.status} coords={gps.coords} errorCode={gps.errorCode} onRetry={gps.capture} />
          {overrideCoords && (
            <div className="mt-1.5 flex items-center gap-1.5 text-xs text-emerald-400">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
              Pinned: {overrideCoords.latitude.toFixed(5)}, {overrideCoords.longitude.toFixed(5)}
            </div>
          )}
          {gps.status === "success" && gps.coords && (
            <button onClick={onEnterPinPicker} className="mt-2 self-start inline-flex items-center min-h-11 px-4 rounded-full bg-zinc-800 hover:bg-zinc-700 text-sm font-semibold text-zinc-200 active:scale-[0.97] transition-[background-color,transform] duration-150 touch-manipulation">
              {overrideCoords ? "Reposition on map" : "Place pin on map"}
            </button>
          )}
        </div>

        {submitCoords && (
          <MiniMapPreview lat={submitCoords.latitude} lng={submitCoords.longitude} styleId={activeMapStyle} />
        )}

        {/* Category picker */}
        <div>
          <label className="block text-xs text-zinc-500 mb-2">Category</label>
          <div className="grid grid-cols-4 gap-1.5">
            {SOLARPUNK_ACTIONS.map((cat, i) => (
              <button
                key={cat.category}
                type="button"
                onClick={() => { setSelectedCategoryIdx(i); setSelectedAction(null); }}
                className={`flex flex-col items-center gap-0.5 py-2 px-1 rounded-lg border text-xs font-medium transition-colors ${selectedCategoryIdx === i
                  ? "bg-lime-900/60 border-lime-600 text-lime-300"
                  : "bg-zinc-800/60 border-zinc-700 text-zinc-500 hover:border-zinc-500 hover:text-zinc-300 active:border-zinc-500 active:text-zinc-300 active:scale-[0.97]"
                  }`}
              >
                <span className="text-base">{cat.icon}</span>
                <span className="leading-tight text-center">{cat.category}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Action picker */}
        {activeCat && (
          <div>
            <label className="block text-xs text-zinc-500 mb-2">Action</label>
            <div className="flex flex-col gap-1.5">
              {activeCat.actions.map((a) =>
                "link" in a ? (
                  <Link
                    key={a.key}
                    href={a.link}
                    className="flex items-center gap-2 px-3 py-2.5 rounded-lg border-2 border-emerald-600 bg-emerald-950/50 text-xs font-semibold text-left text-emerald-300 hover:bg-emerald-900/60 hover:border-emerald-500 active:bg-emerald-900/60 active:border-emerald-500 active:scale-[0.97] transition-[background-color,border-color,transform] duration-150 touch-manipulation"
                  >
                    <span className="text-base shrink-0">🗑️</span>
                    <span className="flex-1">{a.label}</span>
                    <span className="shrink-0 text-emerald-400">→</span>
                  </Link>
                ) : (
                  <button
                    key={a.key}
                    type="button"
                    onClick={() => setSelectedAction(a)}
                    className={`flex items-center justify-between min-h-11 px-3 py-2 rounded-lg border text-xs font-medium transition-colors text-left ${selectedAction?.key === a.key
                      ? "bg-lime-900/60 border-lime-600 text-lime-200"
                      : "bg-zinc-800/60 border-zinc-700 text-zinc-400 hover:border-zinc-500 hover:text-zinc-200 active:border-zinc-500 active:text-zinc-200 active:scale-[0.97]"
                      }`}
                  >
                    <span>{a.label}</span>
                    <span className={`ml-2 shrink-0 font-bold ${selectedAction?.key === a.key ? "text-lime-400" : "text-zinc-600"}`}>
                      +{a.points}pts
                    </span>
                  </button>
                )
              )}
            </div>
          </div>
        )}

        {/* Group */}
        {userGroups.length > 0 && (
          <div>
            <label className="block text-xs text-zinc-500 mb-1.5">Contributing as</label>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => { setSelectedGroupId(null); localStorage.setItem("frontline:contrib:group", "__individual__"); }}
                className={`px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${selectedGroupId === null ? "bg-zinc-700 border-zinc-500 text-zinc-100" : "bg-transparent border-zinc-700 text-zinc-500 hover:border-zinc-500 active:border-zinc-500 active:scale-[0.95]"}`}
              >Individual</button>
              {userGroups.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => { setSelectedGroupId(g.id); localStorage.setItem("frontline:contrib:group", g.id); }}
                  className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${selectedGroupId === g.id ? "bg-lime-900/60 border-lime-600 text-lime-300" : "bg-transparent border-zinc-700 text-zinc-500 hover:border-zinc-500 active:border-zinc-500 active:scale-[0.95]"}`}
                >
                  {g.image_url ? (
                    <img src={g.image_url} alt="" className="w-3.5 h-3.5 rounded-full object-cover shrink-0" />
                  ) : (
                    <span className="w-3.5 h-3.5 rounded-full bg-zinc-700 text-[7px] flex items-center justify-center font-bold shrink-0">
                      {g.name[0].toUpperCase()}
                    </span>
                  )}
                  {g.name}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Optional photo */}
        <div>
          <label className="block text-xs text-zinc-500 mb-1.5">Photo (optional)</label>
          <input
            type="file"
            accept="image/*"
            onChange={(e) => setPhoto(e.target.files?.[0] ?? null)}
            className="w-full text-sm text-zinc-400 file:mr-3 file:py-1.5 file:px-3 file:rounded file:border-0 file:bg-zinc-700 file:text-zinc-200 file:text-xs hover:file:bg-zinc-600 active:file:bg-zinc-600 transition-colors duration-150"
          />
        </div>

        {error && <p className="text-red-400 text-xs">{error}</p>}

        <div className="flex gap-2 pt-1">
          <button onClick={onClose} className="flex-1 py-2 rounded-lg border border-zinc-700 text-zinc-400 text-sm hover:bg-zinc-800 active:bg-zinc-800 active:scale-[0.97] transition-[background-color,transform] duration-150 touch-manipulation">
            Cancel
          </button>
          {userId ? (
            <button
              onClick={handleSubmit}
              disabled={!canSubmit}
              className="flex-1 py-2 rounded-lg bg-lime-700 hover:bg-lime-600 active:bg-lime-600 active:scale-[0.97] disabled:active:scale-100 disabled:opacity-40 disabled:cursor-not-allowed text-white text-sm font-semibold transition-[background-color,transform] duration-150 touch-manipulation"
            >
              {submitting ? "Submitting…" : selectedAction ? `Submit (+${selectedAction.points} pts)` : "Submit"}
            </button>
          ) : (
            <Link
              href={`/login?next=${pathname}`}
              className="flex-1 py-2 rounded-lg bg-lime-700 hover:bg-lime-600 active:bg-lime-600 active:scale-[0.97] text-white text-sm font-semibold text-center transition-[background-color,transform] duration-150 touch-manipulation"
            >
              {selectedAction ? `Sign in to log (+${selectedAction.points} pts)` : "Sign in to log"}
            </Link>
          )}
        </div>
      </div>
    </ModalShell>
  );
}

// ─── Solarpunk photo modal ────────────────────────────────────────────────────

function SolarpunkPhotoModal({
  campaignId,
  userId,
  userGroups,
  gps,
  overrideCoords,
  onEnterPinPicker,
  onClose,
  onContributionSubmitted,
  activeMapStyle,
}: {
  campaignId: string;
  userId: string | null;
  userGroups: { id: string; name: string; image_url?: string | null }[];
  gps: ReturnType<typeof useGPS>;
  overrideCoords: Coords | null;
  onEnterPinPicker: () => void;
  onClose: () => void;
  onContributionSubmitted?: (lat: number | null, lng: number | null, value: number, photoUrl?: string) => void;
  activeMapStyle?: string;
}) {
  const pathname = usePathname();
  const [photo, setPhoto] = useState<File | null>(null);
  const [notes, setNotes] = useState("");
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(() => {
    if (typeof window !== "undefined") {
      const stored = localStorage.getItem("frontline:contrib:group");
      if (stored === "__individual__") return null;
      if (stored && userGroups.some((g) => g.id === stored)) return stored;
    }
    return userGroups.length === 1 ? userGroups[0].id : null;
  });
  const [submitting, setSubmitting] = useState(false);
  const [animating, setAnimating] = useState(false);
  const [result, setResult] = useState<"success" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const submitCoords = overrideCoords ?? gps.coords;
  const canSubmit = !submitting && !!photo && !!submitCoords;

  const handleSubmit = async () => {
    if (!canSubmit || !photo || !userId) return;
    setSubmitting(true);
    setError(null);
    try {
      const photoUrl = await uploadToR2(photo);
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/contributions/submit`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            campaign_id: campaignId,
            user_id: userId,
            group_id: selectedGroupId,
            contribution_type: "solarpunk_photo",
            value: 2,
            photo_url: photoUrl,
            notes: notes.trim() || null,
            latitude: submitCoords!.latitude,
            longitude: submitCoords!.longitude,
          }),
        },
      );
      if (!res.ok) throw new Error(await res.text());
      onContributionSubmitted?.(submitCoords!.latitude, submitCoords!.longitude, 2, photoUrl);
      setAnimating(true);
      setTimeout(() => {
        setAnimating(false);
        setResult("success");
      }, BLOOM_ANIMATION_MS);
    } catch {
      setError("Submission failed. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  if (animating) return null;

  if (result) {
    return (
      <ModalShell onClose={onClose}>
        <div className="flex flex-col items-center gap-3 py-4">
          <span className="text-4xl">🌿</span>
          <p className="text-zinc-100 font-semibold text-center">Photo added to the bloom map!</p>
          <button onClick={onClose} className="mt-2 inline-flex items-center justify-center min-h-11 px-4 rounded-full bg-zinc-800 hover:bg-zinc-700 text-sm font-semibold text-zinc-200 active:scale-[0.97] transition-[background-color,transform] duration-150">Close</button>
        </div>
      </ModalShell>
    );
  }

  return (
    <ModalShell title="Spot It: Photograph the Future" onClose={onClose}>
      <div className="flex flex-col gap-4">

        {/* Location */}
        <div>
          <p className="text-xs text-zinc-500 mb-1.5">Your location (required)</p>
          <GpsIndicator status={gps.status} coords={gps.coords} errorCode={gps.errorCode} onRetry={gps.capture} />
          {overrideCoords && (
            <div className="mt-1.5 flex items-center gap-1.5 text-xs text-emerald-400">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
              Pinned: {overrideCoords.latitude.toFixed(5)}, {overrideCoords.longitude.toFixed(5)}
            </div>
          )}
          {gps.status === "success" && gps.coords && (
            <button onClick={onEnterPinPicker} className="mt-2 self-start inline-flex items-center min-h-11 px-4 rounded-full bg-zinc-800 hover:bg-zinc-700 text-sm font-semibold text-zinc-200 active:scale-[0.97] transition-[background-color,transform] duration-150 touch-manipulation">
              {overrideCoords ? "Reposition on map" : "Place pin on map"}
            </button>
          )}
        </div>

        {submitCoords && (
          <MiniMapPreview lat={submitCoords.latitude} lng={submitCoords.longitude} styleId={activeMapStyle} />
        )}

        {/* Photo */}
        <div>
          <label className="block text-xs text-zinc-500 mb-1.5">Photo (required): something solarpunk you spotted</label>
          <input
            type="file"
            accept="image/*"
            onChange={(e) => setPhoto(e.target.files?.[0] ?? null)}
            className="w-full text-sm text-zinc-400 file:mr-3 file:py-1.5 file:px-3 file:rounded file:border-0 file:bg-zinc-700 file:text-zinc-200 file:text-xs hover:file:bg-zinc-600 active:file:bg-zinc-600 transition-colors duration-150"
          />
        </div>

        {/* Caption */}
        <div>
          <label className="block text-xs text-zinc-500 mb-1.5">Caption (optional)</label>
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={2}
            placeholder="Describe what makes this solarpunk…"
            className="w-full min-h-11 bg-zinc-800 border border-zinc-700 rounded-lg px-3 py-2.5 text-zinc-100 text-sm resize-none focus:outline-none focus:border-zinc-500 placeholder:text-zinc-600"
          />
        </div>

        {/* Group */}
        {userGroups.length > 0 && (
          <div>
            <label className="block text-xs text-zinc-500 mb-1.5">Contributing as</label>
            <div className="flex flex-wrap gap-1.5">
              <button type="button" onClick={() => { setSelectedGroupId(null); localStorage.setItem("frontline:contrib:group", "__individual__"); }}
                className={`px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${selectedGroupId === null ? "bg-zinc-700 border-zinc-500 text-zinc-100" : "bg-transparent border-zinc-700 text-zinc-500 hover:border-zinc-500 active:border-zinc-500 active:scale-[0.95]"}`}>
                Individual
              </button>
              {userGroups.map((g) => (
                <button key={g.id} type="button" onClick={() => { setSelectedGroupId(g.id); localStorage.setItem("frontline:contrib:group", g.id); }}
                  className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${selectedGroupId === g.id ? "bg-lime-900/60 border-lime-600 text-lime-300" : "bg-transparent border-zinc-700 text-zinc-500 hover:border-zinc-500 active:border-zinc-500 active:scale-[0.95]"}`}>
                  {g.image_url ? (
                    <img src={g.image_url} alt="" className="w-3.5 h-3.5 rounded-full object-cover shrink-0" />
                  ) : (
                    <span className="w-3.5 h-3.5 rounded-full bg-zinc-700 text-[7px] flex items-center justify-center font-bold shrink-0">
                      {g.name[0].toUpperCase()}
                    </span>
                  )}
                  {g.name}
                </button>
              ))}
            </div>
          </div>
        )}

        {error && <p className="text-red-400 text-xs">{error}</p>}

        <div className="flex gap-2 pt-1">
          <button onClick={onClose} className="flex-1 py-2 rounded-lg border border-zinc-700 text-zinc-400 text-sm hover:bg-zinc-800 active:bg-zinc-800 active:scale-[0.97] transition-[background-color,transform] duration-150 touch-manipulation">
            Cancel
          </button>
          {userId ? (
            <button
              onClick={handleSubmit}
              disabled={!canSubmit}
              className="flex-1 py-2 rounded-lg bg-lime-700 hover:bg-lime-600 active:bg-lime-600 active:scale-[0.97] disabled:active:scale-100 disabled:opacity-40 disabled:cursor-not-allowed text-white text-sm font-semibold transition-[background-color,transform] duration-150 touch-manipulation"
            >
              {submitting ? "Uploading…" : "Submit (+2 pts)"}
            </button>
          ) : (
            <Link
              href={`/login?next=${pathname}`}
              className="flex-1 py-2 rounded-lg bg-lime-700 hover:bg-lime-600 active:bg-lime-600 active:scale-[0.97] text-white text-sm font-semibold text-center transition-[background-color,transform] duration-150 touch-manipulation"
            >
              Sign in to submit (+2 pts)
            </Link>
          )}
        </div>
      </div>
    </ModalShell>
  );
}

// ─── All actions overview modal ──────────────────────────────────────────────

function AllActionsModal({
  onClose,
  onLogAction,
}: {
  onClose: () => void;
  onLogAction: () => void;
}) {
  return (
    <ModalShell title="All Solarpunk Actions" onClose={onClose}>
      <div className="flex flex-col gap-5">
        {SOLARPUNK_ACTIONS.map((cat) => (
          <div key={cat.category}>
            <div className="flex items-center gap-1.5 mb-2">
              <span className="text-base">{cat.icon}</span>
              <span className="text-xs font-semibold text-zinc-300">{cat.category}</span>
            </div>
            <div className="flex flex-col gap-1">
              {cat.actions.map((a) =>
                "link" in a ? (
                  <Link
                    key={a.key}
                    href={a.link}
                    onClick={onClose}
                    className="flex items-center gap-2 min-h-11 px-3 py-2 rounded-lg border-2 border-emerald-600 bg-emerald-950/50 text-xs font-semibold text-left text-emerald-300 hover:bg-emerald-900/60 hover:border-emerald-500 active:bg-emerald-900/60 active:border-emerald-500 active:scale-[0.97] transition-[background-color,border-color,transform] duration-150 touch-manipulation"
                  >
                    <span className="text-base shrink-0">🗑️</span>
                    <span className="flex-1">{a.label}</span>
                    <span className="shrink-0 text-emerald-400">→</span>
                  </Link>
                ) : (
                  <div
                    key={a.key}
                    className="flex items-center justify-between px-3 py-1.5 rounded-lg bg-zinc-800/40 text-xs text-zinc-400"
                  >
                    <span>{a.label}</span>
                    <span className="ml-2 shrink-0 font-bold text-zinc-500">+{a.points}pts</span>
                  </div>
                )
              )}
            </div>
          </div>
        ))}

        <button
          onClick={onLogAction}
          className="py-2 rounded-lg bg-lime-700 hover:bg-lime-600 active:bg-lime-600 active:scale-[0.97] text-white text-sm font-semibold transition-[background-color,transform] duration-150 touch-manipulation"
        >
          Log an Action
        </button>
      </div>
    </ModalShell>
  );
}

// ─── Modal shell ──────────────────────────────────────────────────────────────

function UndoButton({
  onConfirm,
  busy,
  label,
  busyLabel,
  confirmLabel,
}: {
  onConfirm: () => void;
  busy: boolean;
  label: string;
  busyLabel: string;
  confirmLabel: string;
}) {
  const [asking, setAsking] = useState(false);
  if (busy) {
    return <p className="mt-8 text-sm text-zinc-400 font-medium text-center">{busyLabel}</p>;
  }
  if (!asking) {
    return (
      <button
        type="button"
        onClick={() => setAsking(true)}
        className="mt-8 w-full min-h-12 rounded-full bg-zinc-800 hover:bg-zinc-700 text-sm font-bold text-zinc-300 active:scale-[0.97] transition-[background-color,transform] duration-150 touch-manipulation"
      >
        {label}
      </button>
    );
  }
  return (
    <div className="mt-8 w-full flex flex-col gap-2">
      <p className="text-sm text-zinc-300 text-center">Are you sure? This can&apos;t be brought back.</p>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setAsking(false)}
          className="flex-1 min-h-12 rounded-full bg-zinc-800 hover:bg-zinc-700 text-sm font-bold text-zinc-200 active:scale-[0.97] transition-[background-color,transform] duration-150 touch-manipulation"
        >
          Keep it
        </button>
        <button
          type="button"
          onClick={onConfirm}
          className="flex-1 min-h-12 rounded-full bg-red-600 hover:bg-red-500 text-sm font-bold text-white active:scale-[0.97] transition-[background-color,transform] duration-150 touch-manipulation"
        >
          {confirmLabel}
        </button>
      </div>
    </div>
  );
}

function ModalShell({
  title,
  badge,
  onClose,
  children,
  glow,
  footerId,
  steps,
  stepIndex,
  footer,
}: {
  title?: string;
  badge?: string;
  onClose: () => void;
  children: React.ReactNode;
  glow?: "orange" | "blue" | false;
  /** Kept for call-site compatibility; the new sheet spacing is uniform. */
  compact?: boolean;
  footerId?: string;
  steps?: GuidedStep[];
  stepIndex?: number;
  footer?: React.ReactNode;
}) {
  return (
    <FlowSheet title={title} badge={badge} onClose={onClose} glow={glow} footerId={footerId} steps={steps} stepIndex={stepIndex} footer={footer}>
      {children}
    </FlowSheet>
  );
}

// ─── Main panel ───────────────────────────────────────────────────────────────

export default function ContributionPanel({
  campaignId,
  campaignContributionType,
  userId,
  userGroups = [],
  isSiteAdmin,
  onEnterPinPicker,
  pinPickerActive,
  placedPinCoords,
  onEnterRoutePicker,
  routePickerActive,
  placedRouteVertices,
  onContributionSubmitted,
  onContributionRemoved,
  onReportSubmitted,
  onReportRemoved,
  onRouteAdded,
  userLocation,
  locationError,
  requestLocation,
  activeMapStyle,
  onStyleChange,
  modernActions = false,
  pendingCleanupEventId,
  onPendingCleanupEventConsumed,
  pendingAction,
  onPendingActionConsumed,
  forceTrackMode,
  onForceTrackModeConsumed,
  nearbyCleanupEvent,
  activeTeamEvent,
  clickedReport,
  onClickedReportConsumed,
  onClaimReportUpdated,
  onClaimReportResolved,
  myActiveClaimReport,
  onLiveRouteChange,
}: ContributionPanelProps) {
  const isSolarpunk = campaignContributionType === "solarpunk_action";

  const router = useRouter();
  const gps = useGPS(requestLocation, userLocation, locationError);
  // Owned here, not inside ContributeModal, so a live Track Route session survives the
  // user backing out of the Log Cleanup flow (ContributeModal unmounts whenever `mode`
  // changes away from "contribute" — this component doesn't).
  const routeTracking = useRouteTracking(campaignId);
  // Surface live coords to the parent while actively tracking, so the main map can
  // draw them with this panel's modal closed. Not during "reviewing" — that phase has
  // its own dedicated RouteNodeEditor map instance, matching the resume pill's own
  // phase !== "reviewing" distinction for its pulsing dot.
  useEffect(() => {
    onLiveRouteChange?.(routeTracking.phase === "tracking" ? routeTracking.coords : null);
  }, [routeTracking.phase, routeTracking.coords, onLiveRouteChange]);
  const [mode, setMode] = useState<"contribute" | "report" | "solarpunk_photo" | "all_actions" | "host_event" | "claim" | null>(null);
  const [contributeOverrideCoords, setContributeOverrideCoords] = useState<Coords | null>(null);
  const [solarpunkPhotoOverrideCoords, setSolarpunkPhotoOverrideCoords] = useState<Coords | null>(null);
  const [reportOverrideCoords, setReportOverrideCoords] = useState<Coords | null>(null);
  const [hostEventOverrideCoords, setHostEventOverrideCoords] = useState<Coords | null>(null);
  const [logHostExpanded, setLogHostExpanded] = useState(false);
  const [contributeRouteOverride, setContributeRouteOverride] = useState<RouteLineString | null>(null);
  const [hostEventRouteOverride, setHostEventRouteOverride] = useState<RouteLineString | null>(null);
  const [activeClaimReport, setActiveClaimReport] = useState<ClickedReport | null>(null);
  const [claimedReportIdForContribute, setClaimedReportIdForContribute] = useState<string | null>(null);
  const [claimedPhotoUrlsForContribute, setClaimedPhotoUrlsForContribute] = useState<string[]>([]);
  const prevPinPickerActiveRef = useRef(false);
  const prevRoutePickerActiveRef = useRef(false);

  // If a claim challenge's Log Cleanup step gets canceled/dismissed, the report was already
  // marked resolved server-side by the after-photo step (before the cleanup contribution is
  // actually logged), so it drops off the open-reports list with no way back in. Poll for it
  // here so we can offer to resume finishing the log.
  const [pendingChallengeCompletion, setPendingChallengeCompletion] = useState<{
    id: string;
    latitude: number;
    longitude: number;
    photo_urls: string[];
    unit_type: string | null;
  } | null>(null);
  const refreshPendingChallengeCompletion = useCallback(() => {
    if (!userId) {
      setPendingChallengeCompletion(null);
      return;
    }
    fetch(
      `${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/problem-reports/campaign/${campaignId}/pending-challenge-completion?user_id=${userId}`,
    )
      .then((res) => (res.ok ? res.json() : null))
      .then(setPendingChallengeCompletion)
      .catch(() => { });
  }, [campaignId, userId]);
  useEffect(() => { refreshPendingChallengeCompletion(); }, [refreshPendingChallengeCompletion]);

  // A pin click on the map hands us a report; jump straight into the claim modal.
  useEffect(() => {
    if (!clickedReport) return;
    setActiveClaimReport(clickedReport);
    setMode("claim");
    onClickedReportConsumed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clickedReport]);

  // Geofence auto-prompt shortcut: the parent tells us the user tapped the banner's "Log
  // here" action. Jump straight into the contribute modal — since the user is still within
  // range, nearbyCleanupEvent below drives the same pre-checked "count this toward the
  // event" banner they'd get from opening Log Cleanup manually, just without the extra tap.
  // (Not a forced/locked link to the event — the user can still uncheck it in the modal.)
  useEffect(() => {
    if (!pendingCleanupEventId) return;
    setMode("contribute");
    setContributeOverrideCoords(null);
    gps.capture();
    onPendingCleanupEventConsumed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingCleanupEventId]);

  // The modal stays mounted (just visually hidden) while pinPickerActive is true, so its
  // local state (photos, bag counts, notes…) survives the pin-drag round trip — it used to
  // be unmounted via setMode(null) here, which wiped that state on every reposition.
  useEffect(() => {
    // No placed coords means the picker was cancelled, so keep whatever pin was already set.
    if (prevPinPickerActiveRef.current && !pinPickerActive && placedPinCoords) {
      if (mode === "report") {
        setReportOverrideCoords(placedPinCoords);
      } else if (mode === "contribute") {
        setContributeOverrideCoords(placedPinCoords);
      } else if (mode === "solarpunk_photo") {
        setSolarpunkPhotoOverrideCoords(placedPinCoords);
      } else if (mode === "host_event") {
        setHostEventOverrideCoords(placedPinCoords);
      }
    }
    prevPinPickerActiveRef.current = pinPickerActive;
  }, [pinPickerActive, placedPinCoords, mode]);

  // Same transition-capture pattern as the pin picker above, but for a finished route: once
  // routePickerActive flips true → false, the parent's placedRouteVertices holds the final
  // polyline, which we wrap into a RouteLineString for ContributeModal to look up zips for.
  useEffect(() => {
    if (prevRoutePickerActiveRef.current && !routePickerActive) {
      if (mode === "contribute" && placedRouteVertices && placedRouteVertices.length >= 2) {
        setContributeRouteOverride({ type: "LineString", coordinates: placedRouteVertices });
      } else if (mode === "host_event" && placedRouteVertices && placedRouteVertices.length >= 2) {
        setHostEventRouteOverride({ type: "LineString", coordinates: placedRouteVertices });
      }
    }
    prevRoutePickerActiveRef.current = !!routePickerActive;
  }, [routePickerActive, placedRouteVertices, mode]);

  const openContribute = () => {
    // The route guide carries on into the modal, where it points at the Route tab.
    if (pendingAction === "log") onPendingActionConsumed?.();
    setMode("contribute");
    setContributeOverrideCoords(null);
    gps.capture();
  };

  const handleEnterPinPickerForContribute = (hasPhoto = false) => {
    const coords = contributeOverrideCoords ?? gps.coords;
    if (!coords) return;
    const noun = CONTRIBUTION_LOCATION_NOUN[campaignContributionType] ?? "cleanup";
    // A submitted photo stands in for the zip-boundary check as proof of location, so
    // attaching one first lets the pin roam freely instead of snapping back to the zip
    // the user's GPS started in.
    onEnterPinPicker(coords, !isSolarpunk && !hasPhoto, `Tap the map or drag the pin\nto your exact ${noun} location`);
  };

  const handleEnterPinPickerForSolarpunkPhoto = () => {
    const coords = solarpunkPhotoOverrideCoords ?? gps.coords;
    if (!coords) return;
    onEnterPinPicker(coords, false, "Tap the map or drag the pin\nto where you spotted it");
  };

  const handleEnterPinPickerForReport = () => {
    const coords = reportOverrideCoords ?? gps.coords;
    if (!coords) return;
    onEnterPinPicker(coords, false, "Tap the map or drag the pin\nto the trash location");
  };

  const handleEnterPinPickerForHostEvent = (coords: Coords) => {
    onEnterPinPicker(coords, false, "Tap the map or drag the pin\nto the event location");
  };

  const handleEnterRoutePickerForContribute = () => {
    onEnterRoutePicker?.();
  };

  const handleEnterRoutePickerForHostEvent = (startCoords?: Coords) => {
    onEnterRoutePicker?.(startCoords);
  };

  const showReport = campaignContributionType === "cleanup";
  const adminGroups = userGroups.filter((g) => g.isAdmin);
  const showHostEvent = showReport && adminGroups.length > 0;
  const btn = PANEL_BUTTON[campaignContributionType] ?? PANEL_BUTTON.cleanup;

  return (
    <>
      {routeTracking.active && mode !== "contribute" && (
        <button
          onClick={() => {
            if (routeTracking.cleanupEventId) {
              router.push(`/cleanup-events/${routeTracking.cleanupEventId}`);
            } else {
              setMode("contribute");
            }
          }}
          className="absolute top-24 sm:top-10 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2.5 pl-2.5 pr-4 py-2 rounded-full border border-sky-500/40 bg-sky-600 shadow-elevation-3 backdrop-blur-md transition-[background-color,transform] duration-150 hover:bg-sky-500 active:scale-[0.96] touch-manipulation"
        >
          <span className="relative flex items-center justify-center w-7 h-7 rounded-full bg-white/15">
            <span className="text-sm leading-none">🛰️</span>
            {routeTracking.phase !== "reviewing" && (
              <span className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-red-500 animate-pulse" />
            )}
          </span>
          <span className="flex flex-col items-start leading-tight">
            <span className="flex items-center gap-1 text-xs font-semibold text-white">
              {routeTracking.phase === "reviewing" ? "Review your route" : "Tracking your route"}
              <span className="px-1 py-0.5 rounded text-[9px] font-bold tracking-wide bg-violet-950/60 border border-violet-700/60 text-violet-300">
                BETA
              </span>
            </span>
            <span className="text-[11px] text-sky-100 tabular-nums">
              {formatElapsedShort(routeTracking.elapsedMs)} · {formatDistanceShort(routeTracking.distance)} ·{" "}
              {routeTracking.cleanupEventId ? "tap to finish on event page" : "tap to review"}
            </span>
          </span>
        </button>
      )}
      {pendingChallengeCompletion && mode !== "contribute" && (
        <button
          onClick={() => {
            setClaimedReportIdForContribute(pendingChallengeCompletion.id);
            setClaimedPhotoUrlsForContribute(pendingChallengeCompletion.photo_urls);
            setContributeOverrideCoords({
              latitude: pendingChallengeCompletion.latitude,
              longitude: pendingChallengeCompletion.longitude,
            });
            setMode("contribute");
            gps.capture();
          }}
          className="absolute top-[5.5rem] sm:top-[calc(var(--map-top,0px)+1rem)] left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 px-3 py-1.5 rounded-full border border-amber-800/60 bg-amber-950/80 text-amber-200 text-xs font-medium backdrop-blur-sm shadow-glow-amber transition-[background-color,transform] duration-150 hover:bg-amber-900/80 active:scale-[0.96] touch-manipulation"
        >
          <span className="text-sm">🎯</span>
          <span>Finish logging your hotspot cleanup to earn points</span>
        </button>
      )}
      {myActiveClaimReport && mode !== "claim" && (
        <ActiveClaimBadge
          claim={myActiveClaimReport}
          onClick={() => { setActiveClaimReport(myActiveClaimReport); setMode("claim"); }}
          onExpired={(reportId) =>
            onClaimReportUpdated?.(reportId, {
              status: "open",
              claimed_by_user_id: null,
              claim_before_deadline_at: null,
              claim_after_deadline_at: null,
            })
          }
        />
      )}
      {!pinPickerActive && (
        <div className="absolute bottom-[calc(var(--bottom-nav-h,0px)+1rem)] left-4 z-10 flex flex-col gap-3 sm:gap-2 items-start">
          {(pendingAction === "log" || pendingAction === "route") && !logHostExpanded && (
            <button type="button" onClick={onPendingActionConsumed} className="text-left touch-manipulation">
              <GuideNote>
                {showHostEvent && <span className="sm:hidden">Tap +, then Log. </span>}
                <span className={showHostEvent ? "hidden sm:inline" : ""}>Tap {btn.label} to start. </span>
                {pendingAction === "route" ? (hasRouteTrackingCapability() || process.env.NODE_ENV !== "production" ? "Then pick Route or Track. " : "Then pick Route. ") : ""}✕
              </GuideNote>
            </button>
          )}
          {/* Mobile: condense Log/Host into one FAB that expands sub-options in an arc */}
          <div className="flex items-center gap-2 sm:hidden">
            {showHostEvent ? (
              <div className="flex items-center gap-2">
                <div className="relative w-14 h-14">
                  <motion.button
                    onClick={() => setLogHostExpanded((v) => !v)}
                    aria-label={logHostExpanded ? "Close menu" : "Log Cleanup or Host Event"}
                    whileTap={{ scale: 0.9 }}
                    animate={{ rotate: logHostExpanded ? 45 : 0 }}
                    transition={{ type: "spring", stiffness: 500, damping: 30 }}
                    className={`absolute top-0 left-0 flex items-center justify-center w-14 h-14 rounded-full transition-colors duration-150 text-2xl backdrop-blur-sm shadow-elevation-3 touch-manipulation ${modernActions ? "bg-green-600 hover:bg-green-500 active:bg-green-500 border-2 border-green-500 text-white" : "bg-zinc-900/90 hover:bg-zinc-800 active:bg-zinc-800 border border-zinc-700"} ${pendingAction === "log" || pendingAction === "route" ? GUIDE_OUTLINE : ""}`}
                  >
                    {modernActions ? <svg className="w-6 h-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg> : logHostExpanded ? "+" : btn.icon}
                  </motion.button>
                  <AnimatePresence>
                    {logHostExpanded && (
                      <>
                        <motion.button
                          key="log"
                          onClick={() => { openContribute(); setLogHostExpanded(false); }}
                          title={btn.label}
                          aria-label={btn.label}
                          initial={{ opacity: 0, x: 0, y: 0, scale: 0.4 }}
                          animate={{ opacity: 1, x: 10, y: -78, scale: 1 }}
                          exit={{ opacity: 0, x: 0, y: 0, scale: 0.4 }}
                          transition={{ type: "spring", stiffness: 420, damping: 30 }}
                          whileTap={{ scale: 0.9 }}
                          className={`absolute top-0 left-0 flex flex-col items-center justify-center gap-0.5 w-12 h-12 rounded-full ${modernActions ? "bg-green-600 hover:bg-green-500 active:bg-green-500 border-2 border-green-500" : "bg-zinc-900/95 hover:bg-zinc-800 active:bg-zinc-800 border border-zinc-700"} transition-colors duration-150 backdrop-blur-sm shadow-elevation-3 touch-manipulation ${pendingAction === "log" || pendingAction === "route" ? GUIDE_OUTLINE : ""}`}
                        >
                          {modernActions && campaignContributionType === "cleanup" ? (
                            <svg className="w-5 h-5 text-white" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <path d="M6 8h12l-1 12H7L6 8ZM9 8V6a3 3 0 0 1 6 0v2M9.5 14l2 2 3-3.5" />
                            </svg>
                          ) : (
                            <span className="text-base leading-none">{btn.icon}</span>
                          )}
                          <span className={`leading-none ${modernActions ? "text-white text-[9px] font-extrabold" : "text-zinc-300 text-[8px]"}`}>Log</span>
                        </motion.button>
                        <motion.button
                          key="event"
                          onClick={() => { setMode("host_event"); setHostEventOverrideCoords(null); gps.capture(); setLogHostExpanded(false); }}
                          title="Host Event"
                          aria-label="Host Event"
                          initial={{ opacity: 0, x: 0, y: 0, scale: 0.4 }}
                          animate={{ opacity: 1, x: 64, y: -46, scale: 1 }}
                          exit={{ opacity: 0, x: 0, y: 0, scale: 0.4 }}
                          transition={{ type: "spring", stiffness: 420, damping: 30, delay: 0.03 }}
                          whileTap={{ scale: 0.9 }}
                          className={`absolute top-0 left-0 flex flex-col items-center justify-center gap-0.5 w-12 h-12 rounded-full ${modernActions ? "bg-sky-500 hover:bg-sky-400 active:bg-sky-400 border-2 border-sky-600 text-white" : "bg-zinc-900/95 hover:bg-zinc-800 active:bg-zinc-800 border border-sky-800/60"} transition-colors duration-150 backdrop-blur-sm shadow-elevation-3 touch-manipulation`}
                        >
                          {modernActions ? (
                            <svg className="w-5 h-5 text-white" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <rect x="3" y="4" width="18" height="18" rx="2" />
                              <path d="M16 2v4M8 2v4M3 10h18" />
                            </svg>
                          ) : (
                            <span className="text-base leading-none">📅</span>
                          )}
                          <span className={`leading-none ${modernActions ? "text-white text-[9px] font-extrabold" : "text-sky-300 text-[8px]"}`}>Event</span>
                        </motion.button>
                      </>
                    )}
                  </AnimatePresence>
                </div>
                <span className={`text-sm font-medium backdrop-blur-sm shadow-elevation-2 ${modernActions ? "px-3 py-1.5 rounded-full border-2 border-green-500 bg-green-600 text-white font-bold" : "text-zinc-300 bg-zinc-900/90 border border-zinc-700 px-2 py-1 rounded-lg"}`}>
                  Cleanup
                </span>
              </div>
            ) : (
              <button
                onClick={openContribute}
                className={(modernActions
                  ? "flex items-center gap-2 h-12 pl-4 pr-5 rounded-full bg-green-600 hover:bg-green-500 border-2 border-green-500 text-white text-sm shadow-elevation-3 font-bold transition-[background-color,transform] duration-150 active:scale-[0.96] touch-manipulation"
                  : "flex items-center gap-2 px-4 py-2 bg-zinc-900/90 hover:bg-zinc-800 border border-zinc-700 rounded-lg text-zinc-200 text-sm font-medium backdrop-blur-sm transition-[background-color,transform] duration-150 active:scale-[0.96] shadow-elevation-3 touch-manipulation") + (pendingAction === "log" || pendingAction === "route" ? ` ${GUIDE_OUTLINE}` : "")}
              >
                {modernActions && campaignContributionType === "cleanup" ? <><svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 8h12l-1 12H7L6 8ZM9 8V6a3 3 0 0 1 6 0v2M9.5 14l2 2 3-3.5" /></svg> {btn.label}</> : <>{btn.icon} {btn.label}</>}
              </button>
            )}
            {isSolarpunk && (
              <button
                onClick={() => setMode("all_actions")}
                title="View all actions"
                aria-label="View all Solarpunk actions"
                className="flex items-center justify-center w-9 h-9 bg-zinc-900/90 hover:bg-zinc-800 border border-zinc-700 rounded-lg text-zinc-300 text-sm font-bold backdrop-blur-sm transition-[background-color,transform] duration-150 active:scale-[0.93] shadow-elevation-3 touch-manipulation"
              >
                ℹ️
              </button>
            )}
          </div>
          {/* Desktop: no collision with the legend, so keep them side by side */}
          <div className="hidden sm:flex items-center gap-2">
            <button
              onClick={openContribute}
              className={(modernActions
                ? "flex items-center gap-2 h-12 pl-4 pr-5 rounded-full bg-green-600 hover:bg-green-500 border-2 border-green-500 text-white text-sm shadow-elevation-3 font-bold transition-[background-color,transform] duration-150 active:scale-[0.96] touch-manipulation"
                : "flex items-center gap-2 px-4 py-2 bg-zinc-900/90 hover:bg-zinc-800 border border-zinc-700 rounded-lg text-zinc-200 text-sm font-medium backdrop-blur-sm transition-[background-color,transform] duration-150 active:scale-[0.97] shadow-elevation-3 touch-manipulation") + (pendingAction === "log" || pendingAction === "route" ? ` ${GUIDE_OUTLINE}` : "")}
            >
              {modernActions && campaignContributionType === "cleanup" ? <><svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 8h12l-1 12H7L6 8ZM9 8V6a3 3 0 0 1 6 0v2M9.5 14l2 2 3-3.5" /></svg> {btn.label}</> : <>{btn.icon} {btn.label}</>}
            </button>
            {showHostEvent && (
              <button
                onClick={() => { setMode("host_event"); setHostEventOverrideCoords(null); gps.capture(); }}
                className={modernActions
                  ? "flex items-center gap-2 h-11 px-4 rounded-full bg-sky-500 hover:bg-sky-400 border-2 border-sky-600 text-white text-sm shadow-elevation-3 font-bold transition-[background-color,transform] duration-150 active:scale-[0.96] touch-manipulation"
                  : "flex items-center gap-2 px-4 py-2 bg-zinc-900/90 hover:bg-zinc-800 border border-sky-800/60 rounded-lg text-sky-300 text-sm font-medium backdrop-blur-sm transition-[background-color,transform] duration-150 active:scale-[0.97] shadow-elevation-3 touch-manipulation"}
              >
                {modernActions ? <><svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18M12 14v4M10 16h4" /></svg> Host Event</> : <>📅 Host Event</>}
              </button>
            )}
            {isSolarpunk && (
              <button
                onClick={() => setMode("all_actions")}
                title="View all actions"
                aria-label="View all Solarpunk actions"
                className="flex items-center justify-center w-9 h-9 bg-zinc-900/90 hover:bg-zinc-800 border border-zinc-700 rounded-lg text-zinc-300 text-sm font-bold backdrop-blur-sm transition-[background-color,transform] duration-150 active:scale-[0.93] shadow-elevation-3 touch-manipulation"
              >
                ℹ️
              </button>
            )}
          </div>
          {isSolarpunk && (
            <button
              onClick={() => { setMode("solarpunk_photo"); setSolarpunkPhotoOverrideCoords(null); gps.capture(); }}
              className="flex items-center gap-2 px-4 py-2 bg-zinc-900/90 hover:bg-zinc-800 border border-lime-800/60 rounded-lg text-lime-300 text-sm font-medium backdrop-blur-sm transition-[background-color,transform] duration-150 active:scale-[0.97] shadow-elevation-3 touch-manipulation"
            >
              📸 Spot It
            </button>
          )}
          {pendingAction === "report" && (
            <button type="button" onClick={onPendingActionConsumed} className="text-left touch-manipulation">
              <GuideNote>Tap Report Trash to flag a spot. ✕</GuideNote>
            </button>
          )}
          {showReport && (
            <button
              onClick={() => {
                if (pendingAction === "report") onPendingActionConsumed?.();
                setMode("report");
                setReportOverrideCoords(null);
                gps.capture();
              }}
              className={(modernActions
                ? "flex items-center gap-2 h-11 px-4 rounded-full bg-orange-600 hover:bg-orange-500 border-2 border-orange-400 text-white text-sm shadow-elevation-3 font-bold transition-[background-color,transform] duration-150 active:scale-[0.96] touch-manipulation"
                : "flex items-center gap-2 px-4 py-2 bg-zinc-900/90 hover:bg-zinc-800 border border-zinc-700 rounded-lg text-zinc-200 text-sm font-medium backdrop-blur-sm transition-[background-color,transform] duration-150 active:scale-[0.97] shadow-elevation-3 touch-manipulation") + (pendingAction === "report" ? ` ${GUIDE_OUTLINE}` : "")}
            >
              {modernActions ? <><svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m10.3 3.9-8.2 14.2A2 2 0 0 0 3.8 21h16.4a2 2 0 0 0 1.7-2.9L13.7 3.9a2 2 0 0 0-3.4 0Z" /><path d="M12 9v4M12 17h.01" /></svg> Report Trash</> : <>⚠️ Report Trash</>}
            </button>
          )}
          {onStyleChange && (
            // Mobile gets this toggle inside the Layers panel (CampaignMap) so it doesn't crowd the action buttons or cover the map attribution
            <div className="self-start hidden sm:flex flex-wrap gap-2">
              <div className={`flex gap-0.5 p-1 bg-zinc-900/90 backdrop-blur-sm shadow-elevation-3 ${modernActions ? "rounded-full border border-white/15" : "border border-zinc-700/60 rounded-lg"}`}>
                {MAP_STYLES.map((s) => (
                  <button
                    key={s.id}
                    onClick={() => onStyleChange(s.id)}
                    className={`px-2.5 py-1 text-xs font-medium transition-[background-color,color,transform] duration-150 active:scale-[0.95] touch-manipulation ${modernActions ? "rounded-full min-h-8 px-3 ring-1 ring-inset" : "rounded-md"} ${activeMapStyle === s.id
                      ? `bg-zinc-600 text-zinc-100 ${modernActions ? "ring-emerald-400/70" : ""}`
                      : `text-zinc-500 hover:text-zinc-200 hover:bg-zinc-800 active:text-zinc-200 active:bg-zinc-800 active:scale-[0.95] ${modernActions ? "ring-transparent hover:ring-white/20" : ""}`}`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {mode === "contribute" && (
        <FlowHidden hidden={pinPickerActive || routePickerActive}>
          {isSolarpunk ? (
            <SolarpunkActionModal
              campaignId={campaignId}
              userId={userId}
              userGroups={userGroups}
              gps={gps}
              overrideCoords={contributeOverrideCoords}
              onEnterPinPicker={handleEnterPinPickerForContribute}
              onClose={() => { setMode(null); setContributeOverrideCoords(null); }}
              onContributionSubmitted={onContributionSubmitted}
              activeMapStyle={activeMapStyle}
            />
          ) : (
            <ContributeModal
              campaignId={campaignId}
              campaignContributionType={campaignContributionType}
              userId={userId}
              userGroups={userGroups}
              isSiteAdmin={isSiteAdmin}
              gps={gps}
              overrideCoords={contributeOverrideCoords}
              onEnterPinPicker={handleEnterPinPickerForContribute}
              onEnterRoutePicker={handleEnterRoutePickerForContribute}
              routeOverride={contributeRouteOverride}
              onClose={() => {
                setMode(null);
                if (pendingAction === "route") onPendingActionConsumed?.();
                setContributeOverrideCoords(null);
                setContributeRouteOverride(null);
                setClaimedReportIdForContribute(null);
                setClaimedPhotoUrlsForContribute([]);
                refreshPendingChallengeCompletion();
              }}
              onContributionSubmitted={onContributionSubmitted}
              onContributionRemoved={onContributionRemoved}
              activeMapStyle={activeMapStyle}
              nearbyEvent={nearbyCleanupEvent ?? null}
              activeTeamEvent={activeTeamEvent ?? null}
              claimedReportId={claimedReportIdForContribute}
              prefillPhotoUrls={claimedPhotoUrlsForContribute}
              routeTracking={routeTracking}
              forceTrackMode={forceTrackMode}
              onForceTrackModeConsumed={onForceTrackModeConsumed}
              guideRoute={pendingAction === "route"}
              onRouteGuideDone={onPendingActionConsumed}
            />
          )}
        </FlowHidden>
      )}
      {mode === "claim" && activeClaimReport && (
        <FlowHidden hidden={pinPickerActive}>
          <ClaimReportModal
            report={activeClaimReport}
            userId={userId}
            activeMapStyle={activeMapStyle}
            gps={gps}
            onClose={() => { setMode(null); setActiveClaimReport(null); }}
            onClaimUpdated={(reportId, patch) => {
              setActiveClaimReport((r) => (r && r.id === reportId ? { ...r, ...patch } : r));
              onClaimReportUpdated?.(reportId, patch);
            }}
            onClaimResolved={(reportId) => onClaimReportResolved?.(reportId)}
            onStartChallengeContribution={(reportId, coords, photoUrls) => {
              setClaimedReportIdForContribute(reportId);
              setClaimedPhotoUrlsForContribute(photoUrls);
              setContributeOverrideCoords(coords);
              setActiveClaimReport(null);
              setMode("contribute");
              gps.capture();
            }}
            myActiveClaimReport={myActiveClaimReport}
            onViewActiveClaim={() => myActiveClaimReport && setActiveClaimReport(myActiveClaimReport)}
          />
        </FlowHidden>
      )}
      {mode === "all_actions" && !pinPickerActive && (
        <AllActionsModal
          onClose={() => setMode(null)}
          onLogAction={() => { setMode("contribute"); setContributeOverrideCoords(null); gps.capture(); }}
        />
      )}
      {mode === "solarpunk_photo" && (
        <FlowHidden hidden={pinPickerActive}>
          <SolarpunkPhotoModal
            campaignId={campaignId}
            userId={userId}
            userGroups={userGroups}
            gps={gps}
            overrideCoords={solarpunkPhotoOverrideCoords}
            onEnterPinPicker={handleEnterPinPickerForSolarpunkPhoto}
            onClose={() => { setMode(null); setSolarpunkPhotoOverrideCoords(null); }}
            onContributionSubmitted={onContributionSubmitted}
            activeMapStyle={activeMapStyle}
          />
        </FlowHidden>
      )}
      {mode === "report" && (
        <FlowHidden hidden={pinPickerActive}>
          <ReportModal
            campaignId={campaignId}
            userId={userId}
            gps={gps}
            overrideCoords={reportOverrideCoords}
            onEnterPinPicker={handleEnterPinPickerForReport}
            onClose={() => { setMode(null); setReportOverrideCoords(null); }}
            activeMapStyle={activeMapStyle}
            onReportSubmitted={onReportSubmitted}
            onReportRemoved={onReportRemoved}
            isSiteAdmin={isSiteAdmin}
          />
        </FlowHidden>
      )}
      {mode === "host_event" && userId && (
        <FlowHidden hidden={pinPickerActive || routePickerActive}>
          <HostEventModal
            campaignId={campaignId}
            userId={userId}
            adminGroups={adminGroups}
            gps={gps}
            overrideCoords={hostEventOverrideCoords}
            onEnterPinPicker={handleEnterPinPickerForHostEvent}
            onEnterRoutePicker={handleEnterRoutePickerForHostEvent}
            routeOverride={hostEventRouteOverride}
            onClose={() => { setMode(null); setHostEventOverrideCoords(null); setHostEventRouteOverride(null); }}
            activeMapStyle={activeMapStyle}
            onRouteAdded={onRouteAdded}
          />
        </FlowHidden>
      )}
    </>
  );
}
