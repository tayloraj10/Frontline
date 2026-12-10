"use client";

import { LARGE_BAG_DEFINITION, minLargeBags } from "@/lib/sponsoredBags";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  getCleanupEvent,
  rsvpToCleanupEvent,
  checkInToCleanupEvent,
  getFirstCheckinBonusEligibility,
  organizerCheckInAttendee,
  logForAttendee,
  logTeamTotal,
  getTeamTotalLogs,
  updateCleanupEvent,
  promoteOrganizer,
  demoteOrganizer,
  addEventPhotos,
  uploadEventPhoto,
  getNearbyReports,
  previewAttendeeReminder,
  sendAttendeeReminder,
  type CleanupEventDetailData,
  type TeamTotalLogEntry,
  type NearbyReport,
  type CleanupEventOffer,
  type CleanupEventOfferLocation,
} from "@/lib/cleanupEvents";
import { distanceToRouteMeters, type RouteLineString } from "@/lib/cleanupRoutes";
import GroupEventTrackRoute from "@/components/cleanups/GroupEventTrackRoute";
import EventRoutesSection from "@/components/cleanups/EventRoutesSection";
import { searchUsers, type UserSearchResult } from "@/lib/users";
import dynamic from "next/dynamic";
import MapPlaceholder from "@/components/map/MapPlaceholder";
// MapLibre is large; load it after first paint. Placeholders match the map heights so nothing shifts.
const PlannedRoutesMap = dynamic(() => import("@/components/map/PlannedRoutesMap"), {
  ssr: false,
  loading: () => <div className="h-[280px] rounded-[20px] bg-zinc-900 animate-pulse" />,
});
const RoutePreviewMap = dynamic(() => import("@/components/map/RoutePreviewMap"), {
  ssr: false,
  loading: () => <MapPlaceholder heightClassName="h-[220px]" />,
});
const NearbyReportsMap = dynamic(() => import("@/components/map/NearbyReportsMap"), {
  ssr: false,
  loading: () => <MapPlaceholder heightClassName="h-[180px]" />,
});
const Lightbox = dynamic(() => import("@/components/Lightbox"), { ssr: false });
import ReportPhotoButton from "@/components/ReportPhotoButton";
import Avatar from "@/components/ui/Avatar";
import ConfirmModal from "@/components/ui/ConfirmModal";
import { useGameSettings, SettingValue } from "@/lib/gameSettings";
import { refreshUserPoints } from "@/lib/userPoints";
import { getEventPhase, getOrganizerFlags, type EventPhase } from "@/lib/organizerFlags";
import ShareButton from "@/components/ShareButton";
import PermissionHelp from "@/components/PermissionHelp";
import FlowGuide from "@/components/walkthrough/FlowGuide";
import type { RedemptionProof } from "@/app/partners/RedemptionConfirmationModal";
const RedemptionConfirmationModal = dynamic(() => import("@/app/partners/RedemptionConfirmationModal"), { ssr: false });
import { hasRouteTrackingCapability } from "@/lib/capacitor";
import BodyPortal from "@/components/ui/BodyPortal";
const EventFlyerModal = dynamic(() => import("@/components/cleanups/EventFlyerModal"), { ssr: false });
import PlusFlair from "@/components/billing/PlusFlair";
import { EventTimeBanner } from "@/components/cleanups/EventTimeWarning";
import { describeRule } from "@/app/earn/SponsoredSites";
import Spinner from "@/components/ui/Spinner";
import { PlannedRoutesOrganizer, PlannedRoutesPicker } from "@/components/cleanups/PlannedRoutes";
import type { PlannedRoute } from "@/lib/plannedRoutes";
import { Select } from "@/components/ui/fields";

const inputCls =
  "w-full min-h-11 bg-zinc-900 border border-zinc-700 rounded-xl px-3 py-2.5 text-zinc-100 text-sm focus:outline-none focus:border-zinc-500";

const EditGlyph = () => (
  <svg width="17" height="17" viewBox="0 0 16 16" fill="none" aria-hidden="true" className="shrink-0">
    <path
      d="M11.5 1.5 14.5 4.5 5 14H2v-3L11.5 1.5Z"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

const CancelGlyph = () => (
  <svg width="17" height="17" viewBox="0 0 16 16" fill="none" aria-hidden="true" className="shrink-0">
    <circle cx="8" cy="8" r="6.5" stroke="currentColor" strokeWidth="1.4" />
    <path d="M5.5 5.5l5 5M10.5 5.5l-5 5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
  </svg>
);

function extractErrorMessage(err: unknown, fallback: string): string {
  if (!(err instanceof Error)) return fallback;
  try {
    const parsed = JSON.parse(err.message);
    if (parsed && typeof parsed.detail === "string") return parsed.detail;
    if (Array.isArray(parsed?.detail) && typeof parsed.detail[0]?.msg === "string") {
      return parsed.detail[0].msg.replace(/^Value error,\s*/, "");
    }
  } catch {
    // not JSON, fall through to raw message
  }
  return err.message || fallback;
}

function formatSchedule(start: string | null, end: string | null): string {
  if (!start) return "Time TBD";
  const startDate = new Date(start);
  let text = startDate.toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  if (end) {
    text += ` – ${new Date(end).toLocaleString(undefined, { hour: "numeric", minute: "2-digit" })}`;
  }
  return text;
}

function formatCheckInWindow(start: string | null, end: string | null): string | null {
  if (!start || !end) return null;
  const opts: Intl.DateTimeFormatOptions = { hour: "numeric", minute: "2-digit" };
  const startDate = new Date(start);
  const endDate = new Date(end);
  const sameDay = startDate.toDateString() === endDate.toDateString();
  if (sameDay) {
    return `${startDate.toLocaleTimeString(undefined, opts)} – ${endDate.toLocaleTimeString(undefined, opts)}`;
  }
  return `${startDate.toLocaleString(undefined, { month: "short", day: "numeric", ...opts })} – ${endDate.toLocaleString(undefined, { month: "short", day: "numeric", ...opts })}`;
}

function formatFeetAndMeters(meters: number): string {
  const feet = Math.round(meters * 3.28084);
  return `${feet.toLocaleString()}ft (${Math.round(meters).toLocaleString()}m)`;
}

function formatApproxFeetAndMeters(meters: number): string {
  const feet = Math.round((meters * 3.28084) / 50) * 50;
  return `~${feet.toLocaleString()}ft (${Math.round(meters).toLocaleString()}m)`;
}

function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

const usdText = (cents: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: cents % 100 === 0 ? 0 : 2 }).format(
    cents / 100,
  );

export default function CleanupEventDetail({
  initialEvent,
  userId,
  showSponsored = false,
}: {
  initialEvent: CleanupEventDetailData;
  userId: string | null;
  isSiteAdmin?: boolean;
  showSponsored?: boolean;
}) {
  const [event, setEvent] = useState(initialEvent);
  const [rsvpLoading, setRsvpLoading] = useState(false);
  const [rsvpPending, setRsvpPending] = useState<"going" | "maybe" | "cancelled" | null>(null);
  const [checkInLoading, setCheckInLoading] = useState(false);
  const [joinCodeInput, setJoinCodeInput] = useState("");
  const [showJoinCodeField, setShowJoinCodeField] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [locationDenied, setLocationDenied] = useState(false);
  const [distanceMeters, setDistanceMeters] = useState<number | null>(null);
  const [locationStatus, setLocationStatus] = useState<"checking" | "resolved" | "unavailable">("checking");
  const [cancelLoading, setCancelLoading] = useState(false);
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [headerLightboxOpen, setHeaderLightboxOpen] = useState(false);
  const [checkInPointsAwarded, setCheckInPointsAwarded] = useState<number | null>(null);
  const [firstCheckinBonus, setFirstCheckinBonus] = useState(false);
  const [firstCheckinBonusPreview, setFirstCheckinBonusPreview] = useState<number | null>(null);
  const [recentCheckinPoints, setRecentCheckinPoints] = useState<Record<string, number>>({});
  const [previewAsAttendee, setPreviewAsAttendee] = useState(false);
  const [viewMode, setViewMode] = useState<"guided" | "full">(() => {
    if (typeof window === "undefined") return "guided";
    const stored = window.localStorage.getItem("cleanup-event-view-mode");
    return stored === "full" ? "full" : "guided";
  });
  // Which lifecycle tab the organizer picked; null follows the event's actual phase.
  const [phaseTab, setPhaseTab] = useState<EventPhase | null>(null);
  const [phaseNow, setPhaseNow] = useState(() => Date.now());
  const [eligibleReports, setEligibleReports] = useState<number | null>(null);
  const [organizerMenuOpen, setOrganizerMenuOpen] = useState(false);
  const [flyerOpen, setFlyerOpen] = useState(false);
  const [attendeeFilter, setAttendeeFilter] = useState<"all" | "not_checked_in">("all");
  const [rsvpTab, setRsvpTab] = useState<"going" | "maybe" | "cancelled">("going");
  // Check-in list filter for split events: "all", "none" (unassigned) or a planned route id.
  const [routeFilter, setRouteFilter] = useState("all");
  const [moreRowId, setMoreRowId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<number | null>(null);
  const changeViewMode = (mode: "guided" | "full") => {
    setViewMode(mode);
    if (typeof window !== "undefined") {
      window.localStorage.setItem("cleanup-event-view-mode", mode);
    }
  };
  const { values: eventSettingValues } = useGameSettings(["cleanup_event_checkin_value", "email_attendee_reminder_enabled"]);
  const checkinPointValue = eventSettingValues.cleanup_event_checkin_value;
  const totalCheckinPointValue =
    checkinPointValue !== undefined ? checkinPointValue + (firstCheckinBonusPreview ?? 0) : undefined;
  const attendeeReminderEnabled = eventSettingValues.email_attendee_reminder_enabled === 1;

  const viewerCheckedInInitial = !!initialEvent.viewer_rsvp?.checked_in_at;

  // Ticks every 15s so the check-in window gate (below) re-evaluates as the window
  // opens/closes, without requiring the user to interact with anything.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!userId || viewerCheckedInInitial) return;
    const id = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(id);
  }, [userId, viewerCheckedInInitial]);

  // Passively check proximity so attendees can see at a glance whether they're in
  // range, without requiring the "Check in with my location" button click first.
  useEffect(() => {
    if (!userId || viewerCheckedInInitial) return;
    if (!navigator.geolocation) {
      setLocationStatus("unavailable");
      return;
    }
    // Route events: the check-in zone is the whole route buffer (matches the server's
    // ST_DWithin against the route), so measure to the closest point on the route.
    const routeCoords = event.route?.coordinates ?? null;
    // Split events accept a check-in at the meetup point or on any planned route.
    const plannedCoords = (event.planned_routes ?? []).map((r) => r.route.coordinates);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude } = pos.coords;
        const pinDistance = haversineMeters(latitude, longitude, event.lat, event.lng);
        setDistanceMeters(
          plannedCoords.length > 0
            ? Math.min(pinDistance, ...plannedCoords.map((c) => distanceToRouteMeters(latitude, longitude, c)))
            : routeCoords && routeCoords.length >= 2
              ? distanceToRouteMeters(latitude, longitude, routeCoords)
              : pinDistance,
        );
        setLocationStatus("resolved");
      },
      () => {
        // Permission denied or unavailable — this is a passive hint, not a required
        // action (the check-in button still works on click), but still say so.
        setLocationStatus("unavailable");
      },
      // A fresh high-accuracy fix: the default coarse/cached one can be hundreds of
      // meters off in dense areas, which reads as "too far" to people on site.
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 10000 }
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, viewerCheckedInInitial]);

  // Advertise the new-user first-check-in bonus (migration 097) before the user checks in,
  // rather than only revealing it after. Preview only; the authoritative check happens
  // again server-side in checkInToCleanupEvent.
  useEffect(() => {
    if (!userId || viewerCheckedInInitial) {
      setFirstCheckinBonusPreview(null);
      return;
    }
    let cancelled = false;
    getFirstCheckinBonusEligibility(userId)
      .then(({ eligible, extraValue }) => {
        if (!cancelled) setFirstCheckinBonusPreview(eligible ? extraValue : null);
      })
      .catch(() => { });
    return () => {
      cancelled = true;
    };
  }, [userId, viewerCheckedInInitial]);

  const refresh = async () => {
    const fresh = await getCleanupEvent(event.id, userId);
    setEvent(fresh);
    setLastRefreshedAt(Date.now());
  };

  const handleRsvp = async (status: "going" | "maybe" | "cancelled") => {
    if (!userId) return;
    setRsvpLoading(true);
    setError(null);
    try {
      await rsvpToCleanupEvent({ cleanupId: event.id, userId, status });
      await refresh();
    } catch (err) {
      setError(extractErrorMessage(err, "Failed to RSVP"));
    } finally {
      setRsvpLoading(false);
    }
  };

  const handleCheckInWithLocation = () => {
    if (!userId) return;
    setError(null);
    setLocationDenied(false);
    setCheckInLoading(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const result = await checkInToCleanupEvent({
            cleanupId: event.id,
            userId,
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
          });
          if (result.points_awarded > 0) {
            setCheckInPointsAwarded(result.points_awarded);
            setFirstCheckinBonus(result.first_checkin_bonus);
            refreshUserPoints(userId);
          }
          await refresh();
        } catch (err) {
          setError(extractErrorMessage(err, "Failed to check in"));
        } finally {
          setCheckInLoading(false);
        }
      },
      (geoErr) => {
        setLocationDenied(geoErr.code === 1);
        setError("Couldn't get your location. Try the join code instead.");
        setCheckInLoading(false);
      },
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 15000 }
    );
  };

  const handleCheckInWithCode = async () => {
    if (!userId || !joinCodeInput.trim()) return;
    setError(null);
    setCheckInLoading(true);
    try {
      const result = await checkInToCleanupEvent({ cleanupId: event.id, userId, joinCode: joinCodeInput.trim() });
      if (result.points_awarded > 0) {
        setCheckInPointsAwarded(result.points_awarded);
        setFirstCheckinBonus(result.first_checkin_bonus);
        refreshUserPoints(userId);
      }
      await refresh();
      setJoinCodeInput("");
    } catch (err) {
      setError(extractErrorMessage(err, "Failed to check in"));
    } finally {
      setCheckInLoading(false);
    }
  };

  const handleCancelEvent = async () => {
    if (!userId) return;
    setConfirmingCancel(false);
    setCancelLoading(true);
    setError(null);
    try {
      await updateCleanupEvent({ cleanupId: event.id, organizerUserId: userId, status: "cancelled" });
      await refresh();
    } catch (err) {
      setError(extractErrorMessage(err, "Failed to cancel event"));
    } finally {
      setCancelLoading(false);
    }
  };

  const viewerStatus = event.viewer_rsvp?.status ?? null;
  const viewerCheckedIn = !!event.viewer_rsvp?.checked_in_at;

  // Mirrors the server's check-in gate (window + proximity, see check_in_to_cleanup_event
  // in backend/app/api/routes/cleanup_events.py) so the button only shows green when a
  // click would actually succeed, and explains why when it wouldn't.
  const checkInWindowStart = event.check_in_window_start ? new Date(event.check_in_window_start).getTime() : null;
  const checkInWindowEnd = event.check_in_window_end ? new Date(event.check_in_window_end).getTime() : null;
  const beforeCheckInWindow = checkInWindowStart !== null && now < checkInWindowStart;
  const afterCheckInWindow = checkInWindowEnd !== null && now > checkInWindowEnd;
  const withinCheckInWindow = !beforeCheckInWindow && !afterCheckInWindow;
  const withinCheckInRange =
    locationStatus === "resolved" && distanceMeters !== null && distanceMeters <= event.check_in_radius_meters;
  const canCheckInWithLocation = withinCheckInWindow && withinCheckInRange;
  const checkInBlockedReason = beforeCheckInWindow
    ? `Check-in opens at ${formatCheckInWindow(event.check_in_window_start, event.check_in_window_end)?.split("–")[0].trim() ?? "the event start"}`
    : afterCheckInWindow
    ? "The check-in window has closed"
    : locationStatus === "checking"
    ? "Checking your location…"
    : locationStatus === "unavailable"
    ? "Enable location to check in"
    : !withinCheckInRange
    ? "Move closer to the event to check in"
    : null;

  const goingCount = event.going_count;
  const spotsLeft = event.max_attendees !== null ? event.max_attendees - goingCount : null;
  const blockGoing = event.is_full && viewerStatus !== "going";
  const isCancelled = event.status === "cancelled";
  const effectiveIsOrganizer = event.is_organizer && !previewAsAttendee;

  // Organizer lifecycle: the phase follows the clock, re-evaluated every 30s.
  const organizerLive = event.is_organizer && !isCancelled;
  const livePhase = getEventPhase(event, phaseNow);
  useEffect(() => {
    if (!organizerLive) return;
    const id = setInterval(() => setPhaseNow(Date.now()), 30000);
    return () => clearInterval(id);
  }, [organizerLive]);

  // Open trash reports near the event, for the "can be cleared" flag. The log form still
  // runs its own fetch for the checkbox list; this one only needs the count.
  useEffect(() => {
    if (!organizerLive || !userId || event.logging_mode !== "organizer_total") return;
    let cancelled = false;
    getNearbyReports({ cleanupId: event.id, organizerUserId: userId })
      .then(({ reports }) => {
        if (!cancelled) setEligibleReports(reports.length);
      })
      .catch(() => { });
    return () => {
      cancelled = true;
    };
  }, [organizerLive, userId, event.id, event.logging_mode, event.reports_cleared_count]);

  // While the event is live, poll for new check-ins so organizers don't have to tap Refresh.
  const refreshRef = useRef(refresh);
  useEffect(() => {
    refreshRef.current = refresh;
  });
  useEffect(() => {
    if (!organizerLive || livePhase !== "during") return;
    const id = setInterval(() => {
      if (document.visibilityState === "visible") void refreshRef.current().catch(() => { });
    }, 45000);
    return () => clearInterval(id);
  }, [organizerLive, livePhase]);

  // Routes can be assigned while the page sits open, so reload when someone comes back to it.
  const isSplit = !!event.planned_routes?.length;
  useEffect(() => {
    if (!isSplit) return;
    const onVisible = () => {
      if (document.visibilityState === "visible") void refreshRef.current().catch(() => { });
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [isSplit]);

  return (
    <div className="space-y-6">
      {event.image_url && (
        <button
          type="button"
          onClick={() => setHeaderLightboxOpen(true)}
          className="block w-full aspect-video rounded-xl overflow-hidden bg-zinc-800 border border-zinc-700 cursor-zoom-in"
          aria-label={`View ${event.title} photo`}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={event.image_url} alt={event.title} fetchPriority="high" decoding="async" className="w-full h-full object-contain" />
        </button>
      )}
      {headerLightboxOpen && event.image_url && (
        <Lightbox
          images={[event.image_url]}
          index={0}
          onClose={() => setHeaderLightboxOpen(false)}
          onNavigate={() => {}}
        />
      )}

      {event.planned_routes?.length ? (
        <PlannedRoutesMap
          key={JSON.stringify([
            event.lat,
            event.lng,
            event.planned_routes.map((r) => [r.id, r.name, r.color, r.route.coordinates]),
          ])}
          routes={event.planned_routes}
          meetup={{ lat: event.lat, lng: event.lng }}
          highlightId={event.rsvps.find((r) => r.user_id === userId)?.planned_route_id ?? null}
          meetupRadiusMeters={event.check_in_radius_meters}
        />
      ) : event.route ? (
        <RoutePreviewMap
          coordinates={event.route.coordinates}
          bufferCoordinates={event.route_buffer?.coordinates as [number, number][][] | undefined}
          groupLogoUrl={event.group_logo_url}
          cohostLogoUrls={event.cohost_groups.map((g) => g.group_logo_url)}
          enlargeable
          interactive
          isEvent
        />
      ) : (
        <RoutePreviewMap
          point={[event.lng, event.lat]}
          pointRadiusMeters={event.check_in_radius_meters}
          groupLogoUrl={event.group_logo_url}
          cohostLogoUrls={event.cohost_groups.map((g) => g.group_logo_url)}
          enlargeable
          interactive
          isEvent
        />
      )}
      <div className="space-y-3 -mt-2">
      {(() => {
        const fullAddress = [
          event.address_line1,
          [event.city, event.state].filter(Boolean).join(", "),
          event.postal_code,
          event.country,
        ].filter(Boolean).join(", ");
        return fullAddress ? (
          <p className="text-sm text-zinc-400 flex items-center gap-1.5">
            <span aria-hidden="true">📍</span>
            {fullAddress}
          </p>
        ) : null;
      })()}
      {event.meetup_details && (
        <p className="text-sm text-zinc-300 flex items-start gap-1.5">
          <span aria-hidden="true">🧭</span>
          <span>{event.meetup_details}</span>
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <a
          href={`https://www.google.com/maps/dir/?api=1&destination=${event.lat},${event.lng}`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 min-h-11 px-4 rounded-full bg-zinc-800 text-sm font-semibold text-zinc-200 transition-[background-color,transform] duration-150 hover:bg-zinc-700 active:bg-zinc-700 active:scale-[0.97] touch-manipulation"
        >
          <span aria-hidden="true">🧭</span>
          Get directions
        </a>
        <Link
          href={`/campaigns/${event.campaign_slug}?lat=${event.lat}&lng=${event.lng}`}
          className="inline-flex items-center gap-1.5 min-h-11 px-4 rounded-full bg-zinc-800 text-sm font-semibold text-zinc-200 transition-[background-color,transform] duration-150 hover:bg-zinc-700 active:bg-zinc-700 active:scale-[0.97] touch-manipulation"
        >
          <span aria-hidden="true">📍</span>
          Show on map
        </Link>
      </div>
      </div>

      <div>
        <div className="flex items-center gap-2 mb-1.5 flex-wrap">
          {(event.group_logo_url || event.cohost_groups.some((g) => g.group_logo_url)) && (
            <div className="flex items-center -space-x-2">
              {event.group_logo_url && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={event.group_logo_url}
                  alt={event.group_name}
                  className="w-9 h-9 rounded-full object-cover border border-zinc-700/50 relative"
                />
              )}
              {event.cohost_groups.map((g) => (
                g.group_logo_url && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    key={g.group_id}
                    src={g.group_logo_url}
                    alt={g.group_name}
                    className="w-9 h-9 rounded-full object-cover border border-zinc-700/50 relative"
                  />
                )
              ))}
            </div>
          )}
          <Link href={`/groups/${event.group_slug}`} className="text-sm font-semibold text-zinc-100 hover:text-white active:text-white transition-colors duration-150">
            {event.group_name}
          </Link>
          {event.cohost_groups.length > 0 && (
            <span className="text-sm text-zinc-400">
              in partnership with{" "}
              {event.cohost_groups.map((g, i) => (
                <span key={g.group_id}>
                  {i > 0 && ", "}
                  <Link href={`/groups/${g.group_slug}`} className="font-semibold text-zinc-100 hover:text-white active:text-white transition-colors duration-150">
                    {g.group_name}
                  </Link>
                </span>
              ))}
            </span>
          )}
        </div>
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <h1 className="font-display font-extrabold text-2xl  text-zinc-100 leading-tight break-words">{event.title}</h1>
          </div>
          <div className="flex items-center gap-2 shrink-0 sm:pt-1">
            <ShareButton variant="icon" filled content={{ title: event.title, text: `Join ${event.group_name}'s cleanup event.` }} />
            {!effectiveIsOrganizer && <FlowGuide id="attendee" autoOpen variant="icon" size="md" filled label="How does this work?" />}
            {effectiveIsOrganizer && <FlowGuide id="event-organizer" autoOpen variant="icon" size="md" filled label="How do I run this event?" />}
            {effectiveIsOrganizer && (
              <>
                {!isCancelled && (
                  <button
                    type="button"
                    onClick={() => setFlyerOpen(true)}
                    title="Event flyer"
                    aria-label="Event flyer"
                    className="w-11 h-11 flex items-center justify-center rounded-full border border-fuchsia-500/30 bg-fuchsia-500/15 text-fuchsia-300 hover:text-fuchsia-200 hover:bg-fuchsia-500/25 hover:border-fuchsia-500/50 active:text-fuchsia-200 active:bg-fuchsia-500/25 active:scale-[0.9] transition-[background-color,color,transform] duration-150 shrink-0 touch-manipulation"
                  >
                    <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <rect x="3" y="3" width="18" height="18" rx="3" />
                      <circle cx="9" cy="9" r="1.5" />
                      <path d="m21 15-5-5L5 21" />
                    </svg>
                  </button>
                )}
                <Link
                  href={`/groups/${event.group_slug}/events/${event.id}/edit`}
                  title="Edit"
                  className="w-11 h-11 flex items-center justify-center rounded-full border border-amber-500/30 bg-amber-500/15 text-amber-300 hover:text-amber-200 hover:bg-amber-500/25 hover:border-amber-500/50 active:text-amber-200 active:bg-amber-500/25 active:scale-[0.9] transition-[background-color,color,transform] duration-150 shrink-0 touch-manipulation"
                >
                  <EditGlyph />
                </Link>
                {!isCancelled && (
                  <button
                    onClick={() => setConfirmingCancel(true)}
                    disabled={cancelLoading}
                    title={cancelLoading ? "Cancelling…" : "Cancel event"}
                    className="w-11 h-11 flex items-center justify-center rounded-full border border-red-500/30 bg-red-500/15 text-red-400 hover:text-red-300 hover:bg-red-500/25 hover:border-red-500/50 active:text-red-300 active:bg-red-500/25 active:border-red-500/50 active:scale-[0.9] transition-[background-color,border-color,color,transform] duration-150 shrink-0 touch-manipulation disabled:opacity-40 disabled:active:text-red-400"
                  >
                    {cancelLoading ? (
                      <div className="w-4 h-4 border-2 border-red-400/60 border-t-red-200 rounded-full animate-spin" />
                    ) : (
                      <CancelGlyph />
                    )}
                  </button>
                )}
              </>
            )}
          </div>
        </div>
        {flyerOpen && effectiveIsOrganizer && <EventFlyerModal event={event} onClose={() => setFlyerOpen(false)} />}
        {isCancelled && (
          <p className="mt-1.5 inline-flex items-center gap-1.5 rounded-full bg-red-950/30 px-2.5 py-1 text-xs font-semibold text-red-400">
            Cancelled
          </p>
        )}
        <p className="mt-1.5 text-sm text-zinc-400">{formatSchedule(event.scheduled_start, event.scheduled_end)}</p>
        {formatCheckInWindow(event.check_in_window_start, event.check_in_window_end) && (
          <p className="mt-0.5 text-xs text-zinc-500">
            Check-in window: {formatCheckInWindow(event.check_in_window_start, event.check_in_window_end)}
          </p>
        )}
        {effectiveIsOrganizer && !isCancelled && livePhase !== "after" && (
          <EventTimeBanner
            eventId={event.id}
            start={event.scheduled_start}
            end={event.scheduled_end}
            editHref={`/groups/${event.group_slug}/events/${event.id}/edit`}
          />
        )}
        <div className="mt-2">
          {event.logging_mode === "organizer_total" ? (
            <span
              title="The organizer logs one combined total for everyone at the end."
              className="inline-flex items-center gap-1 text-xs text-amber-300 bg-amber-950/40 rounded-full px-2 py-0.5 cursor-help"
            >
              👥 Team log
            </span>
          ) : (
            <span
              title="Attendees log their own cleanup individually from the map."
              className="inline-flex items-center gap-1 text-xs text-emerald-300 bg-emerald-950/40 rounded-full px-2 py-0.5 cursor-help"
            >
              🙋 Self-log
            </span>
          )}
        </div>
        {showSponsored && event.sponsored && (
          <div className="mt-3 rounded-2xl bg-emerald-500/10 ring-1 ring-inset ring-emerald-500/30 px-4 py-3.5">
            <div className="flex items-center gap-2">
              <span className="text-xl" aria-hidden="true">💚</span>
              <p className="text-sm font-black text-emerald-300 uppercase tracking-wide">Sponsored cleanup</p>
            </div>
            <p className="mt-2 text-sm text-zinc-100">
              {event.sponsored.area_name ? (
                <>
                  A sponsor funded cleanups in <span className="font-semibold">{event.sponsored.area_name}</span>.{" "}
                </>
              ) : (
                "A sponsor funded this cleanup. "
              )}
              {event.group_name} can earn {describeRule(event.sponsored.payout_rule)}, as long as the event collects at least{" "}
              {minLargeBags(event.sponsored.payout_rule)} large bag{minLargeBags(event.sponsored.payout_rule) === 1 ? "" : "s"}.{" "}
              <span className="text-xs text-zinc-400">{LARGE_BAG_DEFINITION}</span>
            </p>
            {event.sponsored.message && (
              <p className="mt-1 text-xs italic text-zinc-400">&quot;{event.sponsored.message}&quot;</p>
            )}
            <p className="mt-2 text-xs font-medium text-emerald-300/90">
              {event.sponsored.paid_cents > 0
                ? `${usdText(event.sponsored.paid_cents)} paid out to the group.`
                : event.sponsored.has_allocation
                  ? `${usdText(event.sponsored.pending_cents)} earned, waiting on review and payout.`
                  : "Reserved for the group. Paid after the event is logged and an admin approves."}
            </p>
          </div>
        )}
        {!isCancelled && event.event_offers.length > 0 && (
          <div className="mt-3 rounded-2xl bg-amber-500/10 ring-1 ring-inset ring-amber-500/30 px-4 py-3.5">
            <div className="flex items-center gap-2">
              <span className="text-xl" aria-hidden="true">🎁</span>
              <p className="text-sm font-black text-amber-300 uppercase tracking-wide">
                Free reward
              </p>
            </div>
            <ul className="mt-2 space-y-1.5">
              {event.event_offers.map((offer) => (
                <li key={offer.id} className="text-sm text-zinc-100">
                  <span className="font-semibold text-amber-100">{offer.title}</span> at{" "}
                  <a href={`/partners/${offer.business_slug}`} className="text-emerald-400 hover:underline">
                    {offer.business_name}
                  </a>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs font-medium text-amber-400/90">
              No points needed -- just check in during the event to redeem.
            </p>
          </div>
        )}
        {!viewerCheckedInInitial && userId && (
          <div className="mt-2">
            {locationStatus === "checking" && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-zinc-800/60 px-2.5 py-1 text-xs font-medium text-zinc-400">
                📍 Checking your distance to the event…
              </span>
            )}
            {locationStatus === "resolved" && distanceMeters !== null && (
              distanceMeters <= event.check_in_radius_meters ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-900/30 px-2.5 py-1 text-xs font-semibold text-emerald-400">
                  🟢 You&apos;re in check-in range
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-900/20 px-2.5 py-1 text-xs font-semibold text-amber-400">
                  🟠 {formatFeetAndMeters(distanceMeters)} away -- outside the {formatApproxFeetAndMeters(event.check_in_radius_meters)} check-in range
                </span>
              )
            )}
            {locationStatus === "unavailable" && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-zinc-800/60 px-2.5 py-1 text-xs font-medium text-zinc-500">
                📍 Enable location to see if you&apos;re in check-in range
              </span>
            )}
          </div>
        )}
        {(event.total_small_bags + event.total_large_bags > 0 ||
          event.total_pounds > 0 ||
          event.reports_cleared_count > 0) && (
          <div className="mt-3 rounded-2xl bg-zinc-900 px-4 py-3.5">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500 mb-3">
              Logged so far
            </p>
            <div className="flex items-center gap-5 flex-wrap">
              {event.total_small_bags > 0 && (
                <div className="flex items-center gap-2.5">
                  <span
                    aria-hidden="true"
                    className="flex items-center justify-center w-9 h-9 rounded-full bg-emerald-500/15 text-lg shrink-0"
                  >
                    🛍️
                  </span>
                  <div>
                    <p className="text-2xl font-black text-zinc-100 leading-none">{event.total_small_bags}</p>
                    <p className="mt-0.5 text-xs text-zinc-500">small bag{event.total_small_bags === 1 ? "" : "s"}</p>
                  </div>
                </div>
              )}
              {event.total_large_bags > 0 && (
                <div className="flex items-center gap-2.5">
                  <span
                    aria-hidden="true"
                    className="flex items-center justify-center w-9 h-9 rounded-full bg-emerald-500/15 text-lg shrink-0"
                  >
                    🗑️
                  </span>
                  <div>
                    <p className="text-2xl font-black text-zinc-100 leading-none">{event.total_large_bags}</p>
                    <p className="mt-0.5 text-xs text-zinc-500">large bag{event.total_large_bags === 1 ? "" : "s"}</p>
                  </div>
                </div>
              )}
              {event.total_pounds > 0 && (
                <div className="flex items-center gap-2.5">
                  <span
                    aria-hidden="true"
                    className="flex items-center justify-center w-9 h-9 rounded-full bg-emerald-500/15 text-lg shrink-0"
                  >
                    ⚖️
                  </span>
                  <div>
                    <p className="text-2xl font-black text-zinc-100 leading-none">
                      {event.total_pounds.toLocaleString()}
                    </p>
                    <p className="mt-0.5 text-xs text-zinc-500">lbs</p>
                  </div>
                </div>
              )}
            </div>
            {event.reports_cleared_count > 0 && (
              <p className="mt-3 text-xs font-semibold text-orange-400">
                🧹 Cleared {event.reports_cleared_count} trash report{event.reports_cleared_count === 1 ? "" : "s"}{" "}
                (+{event.report_clear_bonus_value} pts)
              </p>
            )}
            {event.volume_bonus_tiers > 0 && event.volume_bonus_applied && (
              <p className="mt-3 text-xs font-semibold text-amber-400">
                🎉 Volume bonus:{" "}
                <span className="line-through text-zinc-500 font-normal">
                  {event.team_total_base_value.toLocaleString()} pts
                </span>{" "}
                →{" "}
                {(event.team_total_base_value * event.volume_bonus_multiplier).toLocaleString(undefined, {
                  maximumFractionDigits: 2,
                })}{" "}
                pts (+{Math.round((event.volume_bonus_multiplier - 1) * 100)}%)
              </p>
            )}
          </div>
        )}
        {event.description && <p className="mt-3 text-sm text-zinc-300 leading-relaxed">{event.description}</p>}
        {event.external_link && (() => {
          let host = "";
          try {
            host = new URL(event.external_link).hostname.replace(/^www\./, "");
          } catch {}
          return (
            <a
              href={event.external_link}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-3 inline-flex max-w-full min-h-11 items-center gap-3 rounded-2xl bg-zinc-800/60 px-3.5 py-2.5 ring-1 ring-inset ring-white/5 transition-[background-color,transform] duration-150 hover:bg-zinc-800 active:scale-[0.98] active:bg-zinc-800 touch-manipulation"
            >
              <span className="min-w-0">
                <span className="block text-[11px] font-semibold uppercase tracking-wider text-zinc-500">Event link</span>
                <span className="block truncate text-sm font-semibold text-zinc-100">{host || event.external_link}</span>
              </span>
              <span aria-hidden className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-zinc-700/60 text-zinc-200">↗</span>
            </a>
          );
        })()}
      </div>

      {event.is_organizer && !isCancelled && (
        <div className="relative flex items-center justify-between gap-3 rounded-full bg-zinc-900 pl-4 pr-1.5 py-1.5">
          <span className="text-xs font-semibold text-zinc-400 truncate">
            {previewAsAttendee
              ? "Previewing what attendees see"
              : `Organizer view: ${viewMode === "guided" ? "Guided" : "Everything"}`}
          </span>
          {previewAsAttendee ? (
            <button
              type="button"
              onClick={() => setPreviewAsAttendee(false)}
              className="min-h-9 px-4 rounded-full text-xs font-semibold bg-zinc-100 text-zinc-900 hover:bg-white active:bg-white transition-colors touch-manipulation shrink-0"
            >
              Exit preview
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setOrganizerMenuOpen((v) => !v)}
              aria-expanded={organizerMenuOpen}
              className="min-h-9 px-4 rounded-full text-xs font-semibold bg-zinc-800 text-zinc-200 hover:bg-zinc-700 active:bg-zinc-700 transition-colors touch-manipulation shrink-0"
            >
              Change view
            </button>
          )}
          {organizerMenuOpen && (
            <>
              <button
                type="button"
                aria-label="Close menu"
                onClick={() => setOrganizerMenuOpen(false)}
                className="fixed inset-0 z-30 cursor-default"
              />
              <div className="absolute right-0 top-full mt-2 z-40 w-72 max-w-full rounded-3xl bg-zinc-900 border border-zinc-700/60 shadow-elevation-3 p-1.5">
                {([
                  { key: "guided", title: "Guided", desc: "Flags and one phase at a time" },
                  { key: "full", title: "Everything", desc: "All sections on one page" },
                ] as const).map((o) => (
                  <button
                    key={o.key}
                    type="button"
                    onClick={() => {
                      changeViewMode(o.key);
                      setOrganizerMenuOpen(false);
                    }}
                    className="w-full text-left rounded-2xl px-4 py-2.5 hover:bg-zinc-800 active:bg-zinc-800 touch-manipulation"
                  >
                    <span className="flex items-center justify-between text-sm font-semibold text-zinc-100">
                      {o.title}
                      {viewMode === o.key && <span className="text-emerald-400 text-xs">Current</span>}
                    </span>
                    <span className="block text-xs text-zinc-500">{o.desc}</span>
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    setPreviewAsAttendee(true);
                    setOrganizerMenuOpen(false);
                  }}
                  className="w-full text-left rounded-2xl px-4 py-2.5 hover:bg-zinc-800 active:bg-zinc-800 touch-manipulation"
                >
                  <span className="block text-sm font-semibold text-zinc-100">Preview as attendee</span>
                  <span className="block text-xs text-zinc-500">See this page the way attendees do</span>
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {error && <p className="text-red-400 text-xs">{error}</p>}
      {locationDenied && <PermissionHelp kind="location" alternative="You can also check in with the join code from the organizer." />}

      {(() => {
        // Guided organizers are obviously going, so drop the RSVP buttons and keep just
        // check-in, logging and route tracking. Still shown if their RSVP is not "going".
        const hideOwnRsvp = effectiveIsOrganizer && viewMode === "guided" && viewerStatus === "going";
        const checkinSection = isCancelled ? null : !userId ? (
          <Link
            href={`/login?next=/cleanup-events/${event.id}`}
            className="block text-center min-h-12 leading-[3rem] px-5 bg-zinc-100 hover:bg-white active:bg-white active:scale-[0.97] text-zinc-900 text-sm font-bold rounded-full transition-[background-color,transform] duration-150 touch-manipulation"
          >
            Log in to RSVP
          </Link>
        ) : (
          <div id="organizer-checkin" className="rounded-[20px] bg-zinc-900 p-4 space-y-3 scroll-mt-20">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                {hideOwnRsvp ? (
                  <span className="text-sm font-semibold text-zinc-300">Your check-in</span>
                ) : (
                <span className="text-sm font-semibold text-zinc-300">
                  {goingCount} going
                  {event.max_attendees !== null && (
                    <span className="text-zinc-500 font-normal">
                      {" "}
                      / {event.max_attendees} · {event.is_full ? "Event full" : `${spotsLeft} spot${spotsLeft === 1 ? "" : "s"} left`}
                    </span>
                  )}
                </span>
                )}
                {viewerCheckedIn && (
                  <span className="shrink-0 whitespace-nowrap rounded-full bg-emerald-900/30 px-2.5 py-1 text-xs font-semibold text-emerald-400">
                    ✓ Checked in
                  </span>
                )}
              </div>
              {viewerCheckedIn && (event.viewer_rsvp?.checkin_points ?? checkInPointsAwarded ?? 0) > 0 && (
                <p className="text-xs text-emerald-400/80">
                  You earned {event.viewer_rsvp?.checkin_points ?? checkInPointsAwarded} points
                  {firstCheckinBonus && " (first check-in bonus!)"}
                </p>
              )}
            </div>
            {!hideOwnRsvp && (
            <div className="flex items-center gap-2">
              {(["going", "maybe", "cancelled"] as const).map((status) => {
                const activeClasses = "bg-zinc-100 text-zinc-900";
                return (
                  <button
                    key={status}
                    disabled={rsvpLoading || (status === "going" && blockGoing)}
                    onClick={() => {
                      setRsvpPending(status);
                      void handleRsvp(status).finally(() => setRsvpPending(null));
                    }}
                    title={status === "going" && blockGoing ? "This event is full" : undefined}
                    className={`flex flex-1 items-center justify-center gap-1.5 min-h-11 px-3 text-sm font-semibold rounded-full transition-[background-color,color,transform] duration-150 active:scale-[0.96] touch-manipulation disabled:opacity-50 ${
                      viewerStatus === status
                        ? activeClasses
                        : "bg-zinc-800 text-zinc-300 hover:bg-zinc-700 active:bg-zinc-700"
                    }`}
                  >
                    {rsvpPending === status && <Spinner className="h-3.5 w-3.5" />}
                    {status === "going" ? "Going" : status === "maybe" ? "Maybe" : "Can't go"}
                  </button>
                );
              })}
            </div>
            )}

            {!viewerCheckedIn && (
              <div className="pt-2 border-t border-zinc-800 space-y-2">
                <p className="text-xs text-emerald-400/80 font-medium">
                  🏅 Earn <SettingValue value={totalCheckinPointValue} loading={totalCheckinPointValue === undefined} /> points for checking in
                  {firstCheckinBonusPreview ? " (first check-in bonus: doubled!)" : ""}
                </p>
                <button
                  onClick={handleCheckInWithLocation}
                  disabled={checkInLoading || !canCheckInWithLocation}
                  title={checkInBlockedReason ?? undefined}
                  className="w-full min-h-12 px-5 text-sm font-bold bg-zinc-100 hover:bg-white active:bg-white active:scale-[0.97] disabled:active:scale-100 disabled:opacity-40 text-zinc-900 rounded-full transition-[background-color,transform] duration-150 touch-manipulation"
                >
                  {checkInLoading && <Spinner className="mr-2 inline-block" />}
                  {checkInLoading ? "Checking in…" : "Check in with my location"}
                </button>
                {!checkInLoading && checkInBlockedReason && (
                  <p className="text-xs text-zinc-500">{checkInBlockedReason}</p>
                )}
                {showJoinCodeField ? (
                  <div className="flex items-center gap-2">
                    <input
                      className={inputCls}
                      placeholder="Join code"
                      value={joinCodeInput}
                      onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase())}
                      maxLength={6}
                    />
                    <button
                      onClick={handleCheckInWithCode}
                      disabled={checkInLoading || !joinCodeInput.trim()}
                      className="min-h-12 px-5 text-sm font-bold bg-zinc-100 hover:bg-white active:bg-white active:scale-[0.97] disabled:active:scale-100 disabled:opacity-40 text-zinc-900 rounded-full transition-[background-color,transform] duration-150 touch-manipulation shrink-0"
                    >
                      Submit
                    </button>
                  </div>
                ) : (
                  <button
                    onClick={() => setShowJoinCodeField(true)}
                    className="w-full inline-flex items-center justify-center min-h-11 px-4 rounded-full bg-zinc-800 hover:bg-zinc-700 text-sm font-semibold text-zinc-200 active:scale-[0.97] transition-[background-color,transform] duration-150"
                  >
                    Have a join code instead?
                  </button>
                )}
              </div>
            )}

            {event.logging_mode === "organizer_total" ? (
              <p className="text-sm text-zinc-400">The organizer will log the event totals for everyone.</p>
            ) : (
              <Link
                href={`/campaigns/${event.campaign_slug}?lat=${event.lat}&lng=${event.lng}`}
                className="flex items-center justify-center gap-1.5 min-h-12 px-5 text-sm font-bold bg-zinc-100 hover:bg-white active:bg-white active:scale-[0.97] text-zinc-900 rounded-full transition-[background-color,transform] duration-150 touch-manipulation"
              >
                <span aria-hidden="true">📍</span>
                Log your cleanup on the map
              </Link>
            )}
            {userId &&
              event.logging_mode === "organizer_total" &&
              (hasRouteTrackingCapability() || process.env.NODE_ENV !== "production") && (
                <GroupEventTrackRoute
                  event={event}
                  userId={userId}
                  onSubmitted={() => void refresh()}
                  disabled={!viewerCheckedIn}
                  disabledReason={!viewerCheckedIn ? "Check in to this event to track your route" : undefined}
                />
              )}
            {event.logging_mode !== "organizer_total" &&
              (hasRouteTrackingCapability() || process.env.NODE_ENV !== "production") &&
              (viewerCheckedIn ? (
                <div>
                <Link
                  href={`/campaigns/${event.campaign_slug}?track_event=${event.id}`}
                  className="flex items-center justify-center gap-1.5 min-h-12 px-5 text-sm font-bold bg-zinc-800 hover:bg-zinc-700 active:bg-zinc-700 active:scale-[0.97] text-zinc-200 rounded-full transition-[background-color,transform] duration-150 touch-manipulation"
                >
                  <span aria-hidden="true">🛰️</span>
                  Track my route
                  <span className="px-1 py-0.5 rounded text-[9px] font-bold tracking-wide bg-violet-950/60 border border-violet-700/60 text-violet-300">
                    BETA
                  </span>
                </Link>
                <p className="mt-1.5 text-xs text-zinc-500 text-center">
                  Records your GPS path, even with your phone locked (needs &quot;Always&quot; location). Everyone&apos;s routes show on this page afterward.
                </p>
                </div>
              ) : (
                <div>
                  <div
                    title="Check in to this event to track your route"
                    className="flex items-center justify-center gap-1.5 min-h-12 px-5 text-sm font-bold bg-zinc-800/50 text-zinc-500 rounded-full cursor-not-allowed touch-manipulation"
                  >
                    <span aria-hidden="true">🔒</span>
                    Track my route
                    <span className="px-1 py-0.5 rounded text-[9px] font-bold tracking-wide bg-violet-950/40 border border-violet-800/40 text-violet-500">
                      BETA
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs text-zinc-500 text-center">
                    Check in to this event to track your route
                  </p>
                </div>
              ))}
          </div>
        );

        const checkedInCount = event.rsvps.filter((r) => r.checked_in_at).length;
        const checkinSummarySection = effectiveIsOrganizer && !isCancelled && (
          <div className="rounded-[20px] bg-zinc-900 px-4 py-3 space-y-2">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-3 text-sm flex-wrap">
                <span className="font-semibold text-zinc-200">{goingCount} <span className="font-normal text-zinc-500">RSVP&apos;d yes</span></span>
                <span className="text-zinc-700">·</span>
                <span className="font-semibold text-emerald-400">{checkedInCount} <span className="font-normal text-zinc-500">checked in</span></span>
              </div>
              <button
                type="button"
                disabled={refreshing}
                onClick={async () => {
                  setRefreshing(true);
                  try {
                    await refresh();
                  } finally {
                    setRefreshing(false);
                  }
                }}
                className="min-h-10 px-5 text-sm font-bold rounded-full bg-zinc-100 text-zinc-900 hover:bg-white active:bg-white active:scale-[0.97] disabled:opacity-60 transition-[background-color,transform] duration-150 touch-manipulation shrink-0"
              >
                {refreshing ? "Refreshing…" : "Refresh"}
              </button>
            </div>
            <p className="text-xs text-zinc-500">
              This page does not update on its own. Tap Refresh to see new check-ins.{" "}
              {lastRefreshedAt
                ? `Last refreshed ${new Date(lastRefreshedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.`
                : "Showing data from when you opened the page."}
            </p>
          </div>
        );

        // Not-checked-in people first, so the people who still need attention are on top.
        const rosterSorted = [...event.rsvps].sort((a, b) => {
          const rank = (r: (typeof event.rsvps)[number]) => (r.status === "cancelled" ? 3 : r.checked_in_at ? 2 : r.status === "going" ? 0 : 1);
          return rank(a) - rank(b);
        });
        const plannedRoutes = event.planned_routes ?? [];
        const myPlannedRouteId = event.rsvps.find((r) => r.user_id === userId)?.planned_route_id ?? null;
        // Falls back to "all" if the filtered route was deleted.
        const activeRouteFilter =
          routeFilter === "none" || plannedRoutes.some((p) => p.id === routeFilter) ? routeFilter : "all";
        const plannedPickerSection = plannedRoutes.length > 0 && (
          <PlannedRoutesPicker
            cleanupId={event.id}
            routes={plannedRoutes}
            mode={event.route_assignment_mode ?? "self"}
            myRouteId={myPlannedRouteId}
            canPick={!!userId && (viewerStatus === "going" || viewerCheckedIn)}
            checkedIn={viewerCheckedIn}
            isCancelled={isCancelled}
            friends={event.rsvps.filter((r) => r.user_id !== userId && r.checked_in_at && r.planned_route_id)}
            rsvps={event.rsvps}
            onChanged={refresh}
          />
        );
        const plannedOrganizerSection = effectiveIsOrganizer && !isCancelled && (
          <PlannedRoutesOrganizer
            cleanupId={event.id}
            routes={plannedRoutes}
            mode={event.route_assignment_mode ?? "self"}
            rsvps={event.rsvps}
            meetup={{ lat: event.lat, lng: event.lng }}
            singleRoute={event.route?.coordinates ?? null}
            onChanged={refresh}
          />
        );

        const checkinRosterSection = effectiveIsOrganizer && !isCancelled && event.rsvps.length > 0 && (
          <div id="organizer-roster" className="rounded-[20px] bg-zinc-900 overflow-hidden scroll-mt-20">
            <div className="px-4 py-2.5 bg-zinc-900/40 flex items-center justify-between gap-3">
              <span className="text-sm font-semibold text-zinc-300">
                Check-in list <span className="text-zinc-500 font-normal">({event.rsvps.length})</span>
              </span>
              {plannedRoutes.length > 0 && (
                <div className="w-40 shrink-0">
                  <Select
                    aria-label="Filter by route"
                    value={activeRouteFilter}
                    onChange={(e) => setRouteFilter(e.target.value)}
                  >
                    <option value="all">All routes</option>
                    {plannedRoutes.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                    <option value="none">Unassigned</option>
                  </Select>
                </div>
              )}
            </div>
            <ul className="divide-y divide-zinc-800/60 max-h-72 overflow-y-auto">
              {rosterSorted
                .filter(
                  (r) =>
                    activeRouteFilter === "all" || (r.planned_route_id ?? "none") === activeRouteFilter,
                )
                .map((r) => (
                <li key={r.user_id} className="px-4 py-2 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <Avatar
                      avatarUrl={r.avatar_url}
                      name={r.display_name ?? r.username ?? "?"}
                      username={r.username}
                      size="xs"
                    />
                    <span className="text-sm text-zinc-200 truncate">{r.display_name ?? r.username ?? "Unknown"}</span>
                    <PlusFlair isPlus={r.is_plus} className="shrink-0" />
                    <PlannedRouteBadge route={plannedRoutes.find((p) => p.id === r.planned_route_id)} />
                    {r.status !== "going" && (
                      <span className="text-[10px] font-semibold text-zinc-400 bg-zinc-700/60 rounded px-1.5 py-0.5 shrink-0">
                        {r.status === "cancelled" ? "Can't go" : "Maybe"}
                      </span>
                    )}
                  </div>
                  {r.checked_in_at ? (
                    <span className="text-xs text-emerald-400 whitespace-nowrap shrink-0">✓ checked in</span>
                  ) : (
                    <OrganizerCheckInButton
                      cleanupId={event.id}
                      organizerUserId={userId!}
                      attendeeUserId={r.user_id}
                      onCheckedIn={async (pointsAwarded) => {
                        if (pointsAwarded > 0) {
                          setRecentCheckinPoints((prev) => ({ ...prev, [r.user_id]: pointsAwarded }));
                          if (r.user_id === userId) refreshUserPoints(userId);
                        }
                        await refresh();
                      }}
                      onError={(msg) => setError(extractErrorMessage(new Error(msg), "Failed to check in attendee"))}
                    />
                  )}
                </li>
              ))}
            </ul>
          </div>
        );

        const joinCodeSection = effectiveIsOrganizer && event.join_code && (
          <div className="border border-amber-700/40 bg-amber-900/10 rounded-xl p-4">
            <p className="text-xs text-amber-400/80 mb-1">Organizer join code</p>
            <p className="text-2xl font-black tracking-widest text-amber-300">{event.join_code}</p>
            <p className="mt-1 text-xs text-zinc-500">Share this with attendees who can&apos;t check in by location.</p>
          </div>
        );

        const manageEventOffersSection = effectiveIsOrganizer && !isCancelled && event.event_offers.length > 0 && (
          <div className="rounded-[20px] bg-zinc-900 overflow-hidden">
            <div className="px-4 py-2.5 bg-zinc-900/40">
              <span className="text-sm font-semibold text-zinc-300">Attached event offers</span>
              <p className="text-xs text-zinc-500 mt-0.5">
                Attendees who check in to this event can redeem these offers. Removing one here only detaches it
                from this event, it stops new redemptions but doesn&apos;t delete the offer itself or undo past redemptions.
              </p>
            </div>
            <ul className="p-3 space-y-2">
              {event.event_offers.map((offer) => (
                <li key={offer.id} className="flex items-center justify-between gap-3 text-sm">
                  <span className="text-zinc-200">
                    {offer.title} <span className="text-zinc-500">at {offer.business_name}</span>
                    {offer.redeemed_count > 0 && (
                      <span className="text-xs text-zinc-500"> (redeemed {offer.redeemed_count}x)</span>
                    )}
                  </span>
                  <RemoveEventOfferButton cleanupId={event.id} offerId={offer.id} organizerUserId={userId!} onRemoved={refresh} />
                </li>
              ))}
            </ul>
          </div>
        );

        const logSection = effectiveIsOrganizer && !isCancelled && event.logging_mode === "organizer_total" && (
          <div id="organizer-log" className="scroll-mt-20">
            <LogTeamTotalForm
              cleanupId={event.id}
              organizerUserId={userId!}
              rsvps={event.rsvps}
              eventLat={event.lat}
              eventLng={event.lng}
              eventRoute={event.route}
              plannedRoutes={event.planned_routes}
              persistedReportsClearedCount={event.reports_cleared_count}
              onLogged={refresh}
            />
          </div>
        );

        const manageMode = effectiveIsOrganizer && !isCancelled;
        const visibleRsvps =
          manageMode && attendeeFilter === "not_checked_in" ? event.rsvps.filter((r) => !r.checked_in_at) : event.rsvps;
        const attendeesSection = (
          <div id="organizer-attendees" className="rounded-[20px] bg-zinc-900 overflow-hidden scroll-mt-20">
            <div className="px-4 pt-3 pb-3 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <span className="text-sm font-semibold text-zinc-300">
                  Attendees <span className="text-zinc-500 font-normal">({event.rsvps.length})</span>
                </span>
                {manageMode && (
                  <button
                    type="button"
                    disabled={refreshing}
                    onClick={async () => {
                      setRefreshing(true);
                      try {
                        await refresh();
                      } finally {
                        setRefreshing(false);
                      }
                    }}
                    className="min-h-9 px-4 text-xs font-semibold rounded-full bg-zinc-800 text-zinc-300 hover:bg-zinc-700 active:bg-zinc-700 disabled:opacity-60 touch-manipulation"
                  >
                    {refreshing ? "Refreshing…" : "Refresh"}
                  </button>
                )}
              </div>
              {manageMode && (
                <div className="flex items-center gap-2 flex-wrap">
                  <AddAttendeeControl
                    cleanupId={event.id}
                    existingUserIds={event.rsvps.map((r) => r.user_id)}
                    onAdded={refresh}
                  />
                  {attendeeReminderEnabled && <SendAttendeeReminderButton cleanupId={event.id} organizerUserId={userId!} />}
                </div>
              )}
              {manageMode && event.rsvps.length > 0 && (
                <div className="inline-flex items-center rounded-full bg-zinc-800 p-0.5 text-xs font-semibold">
                  {([
                    { key: "all", label: `All (${event.rsvps.length})` },
                    { key: "not_checked_in", label: `Not checked in (${event.rsvps.filter((r) => !r.checked_in_at).length})` },
                  ] as const).map((f) => (
                    <button
                      key={f.key}
                      type="button"
                      onClick={() => setAttendeeFilter(f.key)}
                      className={`min-h-9 px-4 rounded-full touch-manipulation transition-colors ${
                        attendeeFilter === f.key ? "bg-zinc-100 text-zinc-900" : "text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {event.rsvps.length === 0 ? (
              <div className="px-4 py-6 text-center text-zinc-600 text-sm">No RSVPs yet.</div>
            ) : visibleRsvps.length === 0 ? (
              <div className="px-4 py-6 text-center text-zinc-500 text-sm">Everyone is checked in.</div>
            ) : (
              <ul className="space-y-2 px-3 pb-3">
                {visibleRsvps.map((r) => {
                  const name = r.display_name ?? r.username ?? "Unknown";
                  const bags = r.small_bags + r.large_bags;
                  const hasContribution = bags > 0 || r.pounds > 0 || r.points > 0;
                  const checkinPts = r.checkin_points || recentCheckinPoints[r.user_id] || 0;
                  return (
                    <li key={r.user_id} className="rounded-2xl bg-zinc-800/50 p-3 space-y-2.5">
                      <div className="flex items-center gap-3">
                        <Avatar avatarUrl={r.avatar_url} name={name} username={r.username} size="sm" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {r.username ? (
                              <Link href={`/users/${encodeURIComponent(r.username)}`} className="text-sm font-semibold text-zinc-100 break-words hover:text-white active:text-white transition-colors duration-150">
                                {name}
                              </Link>
                            ) : (
                              <span className="text-sm font-semibold text-zinc-100 break-words">{name}</span>
                            )}
                            <PlusFlair isPlus={r.is_plus} className="shrink-0" />
                            {r.is_organizer && (
                              <span className="text-[10px] font-semibold text-emerald-400 bg-emerald-400/10 rounded px-1.5 py-0.5 shrink-0">
                                ★ Organizer
                              </span>
                            )}
                            {r.is_late && (
                              <span className="text-[10px] font-semibold text-amber-400 bg-amber-400/10 rounded px-1.5 py-0.5 shrink-0">
                                Late
                              </span>
                            )}
                            {r.status !== "going" && (
                              <span className="text-[10px] font-semibold text-zinc-400 bg-zinc-700/60 rounded px-1.5 py-0.5 shrink-0">
                                {r.status === "cancelled" ? "Can't go" : r.status === "maybe" ? "Maybe" : r.status}
                              </span>
                            )}
                          </div>
                          <p className={`mt-0.5 text-xs ${r.checked_in_at ? "text-emerald-400" : "text-zinc-500"}`}>
                            {r.checked_in_at ? `✓ Checked in${checkinPts ? ` · +${checkinPts} pts` : ""}` : "Not checked in"}
                          </p>
                        </div>
                      </div>

                      {hasContribution && (
                        <div className="flex items-center gap-x-3 gap-y-1 flex-wrap text-xs text-emerald-400">
                          {bags > 0 && (
                            <span title={`${r.small_bags} small bag${r.small_bags === 1 ? "" : "s"}, ${r.large_bags} large bag${r.large_bags === 1 ? "" : "s"}`}>
                              🗑️ {bags} bag{bags === 1 ? "" : "s"}
                            </span>
                          )}
                          {r.pounds > 0 && <span>⚖️ {r.pounds.toLocaleString()} lbs</span>}
                          {r.team_total_points > 0 && (
                            <span title="Their share of an organizer's team-total log">
                              +{r.team_total_points.toLocaleString()} pts{bags === 0 && r.pounds === 0 ? " (team total)" : ""}
                            </span>
                          )}
                          {r.checkin_points > 0 && r.team_total_points > 0 && (
                            <span className="font-semibold text-yellow-400">= {r.points.toLocaleString()} pts total</span>
                          )}
                        </div>
                      )}

                      {manageMode && (
                        <div className="flex items-center gap-2 flex-wrap">
                          {!r.checked_in_at && (
                            <OrganizerCheckInButton
                              cleanupId={event.id}
                              organizerUserId={userId!}
                              attendeeUserId={r.user_id}
                              onCheckedIn={async (pointsAwarded) => {
                                if (pointsAwarded > 0) {
                                  setRecentCheckinPoints((prev) => ({ ...prev, [r.user_id]: pointsAwarded }));
                                  if (r.user_id === userId) refreshUserPoints(userId);
                                }
                                await refresh();
                              }}
                              onError={(msg) => setError(extractErrorMessage(new Error(msg), "Failed to check in attendee"))}
                            />
                          )}
                          <OrganizerLogButton
                            cleanupId={event.id}
                            organizerUserId={userId!}
                            attendeeUserId={r.user_id}
                            attendeeName={name}
                            onLogged={refresh}
                          />
                          {r.user_id !== userId && (
                            <button
                              type="button"
                              onClick={() => setMoreRowId((cur) => (cur === r.user_id ? null : r.user_id))}
                              aria-expanded={moreRowId === r.user_id}
                              className="inline-flex items-center justify-center min-h-11 px-4 text-sm font-semibold text-zinc-400 hover:text-zinc-200 touch-manipulation"
                            >
                              {moreRowId === r.user_id ? "Less" : "More"}
                            </button>
                          )}
                        </div>
                      )}
                      {manageMode && r.user_id !== userId && moreRowId === r.user_id && (
                        <OrganizerRoleButton
                          cleanupId={event.id}
                          organizerUserId={userId!}
                          targetUserId={r.user_id}
                          isOrganizer={r.is_organizer}
                          onChanged={refresh}
                          onError={(msg) => setError(extractErrorMessage(new Error(msg), "Failed to update organizer"))}
                        />
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        );

        const eventOffersSection = userId && viewerCheckedIn && event.event_offers.length > 0 && (
          <div className="rounded-[20px] bg-zinc-900 overflow-hidden">
            <div className="px-4 py-2.5 bg-zinc-900/40">
              <span className="text-sm font-semibold text-zinc-300">Redeem event offers</span>
              <p className="text-xs text-zinc-500 mt-0.5">
                Free perks from local businesses for attending this event, no points needed. You have until 4 hours after the event ends to redeem.
              </p>
              {!event.event_offer_redemption_open && (
                <p className="text-xs text-zinc-600 mt-0.5">The redemption window for this event has closed.</p>
              )}
            </div>
            <div className="p-3 space-y-2">
              {event.event_offers.map((offer) => (
                <EventOfferRedemptionCard
                  key={offer.id}
                  offer={offer}
                  cleanupId={event.id}
                  userId={userId}
                  redemptionOpen={event.event_offer_redemption_open}
                  eventLat={event.lat}
                  eventLng={event.lng}
                />
              ))}
            </div>
          </div>
        );

        const photosSection = (event.photos.length > 0 || (userId && !isCancelled)) && (
          <div id="organizer-photos" className="rounded-[20px] bg-zinc-900 overflow-hidden scroll-mt-20">
            <div className="px-4 py-2.5 bg-zinc-900/40 flex items-center justify-between gap-3">
              <span className="text-sm font-semibold text-zinc-300">
                Photos <span className="text-zinc-500 font-normal">({event.photos.length})</span>
              </span>
              {userId && !isCancelled && (
                <AddEventPhotoButton cleanupId={event.id} userId={userId} onAdded={refresh} />
              )}
            </div>
            {event.photos.length > 0 && (
              <div className="p-3 grid grid-cols-3 sm:grid-cols-4 gap-2">
                {event.photos.map((photo, i) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    key={`${photo.url}-${i}`}
                    src={photo.url}
                    alt=""
                    onClick={() => setLightboxIndex(i)}
                    className="w-full aspect-square object-cover rounded-lg cursor-pointer bg-zinc-800 border border-zinc-800 hover:border-zinc-600 active:border-zinc-600 active:scale-[0.97] transition-[border-color,transform] duration-150 touch-manipulation shadow-elevation-1"
                  />
                ))}
              </div>
            )}
          </div>
        );

        const routesLinkSection = event.attendee_route_count > 0 && (
          <div id="organizer-routes" className="scroll-mt-20">
            <EventRoutesSection cleanupId={event.id} routeCount={event.attendee_route_count} />
          </div>
        );

        if (effectiveIsOrganizer && !isCancelled && viewMode === "guided") {
          const activePhase: EventPhase = phaseTab ?? livePhase;
          const allFlags = getOrganizerFlags(event, {
            eligibleReports,
            canTrackRoutes: hasRouteTrackingCapability() || process.env.NODE_ENV !== "production",
          });
          const phaseFlags = allFlags.filter((f) => f.phase === activePhase);          const phases: { key: EventPhase; label: string }[] = [
            { key: "before", label: "Before" },
            { key: "during", label: "During" },
            { key: "after", label: "After" },
          ];
          const scrollToTarget = (id: string) => {
            const el = document.getElementById(id);
            if (!el) return;
            // Sections inside a collapsed <details> have to be opened before they can be seen.
            const details = el.closest("details");
            if (details) details.open = true;
            requestAnimationFrame(() => el.scrollIntoView({ behavior: "smooth", block: "start" }));
          };
          const goPhase = (p: EventPhase) => {
            setPhaseTab(p === livePhase ? null : p);
            requestAnimationFrame(() => {
              document.getElementById("organizer-phases")?.scrollIntoView({ behavior: "smooth", block: "start" });
            });
          };
          const phaseHint: Record<EventPhase, string> = {
            before: "Get ready: see who is coming and share the join code.",
            during: "Check people in as they arrive and take photos as you clean.",
            after: "Wrap up: log totals, clear trash reports, add photos and review routes.",
          };
          const phaseTitle: Record<EventPhase, string> = {
            before: "Before the event",
            during: "During the event",
            after: "After the event",
          };
          const phaseStep = phases.findIndex((p) => p.key === activePhase) + 1;

          const goingRsvps = event.rsvps.filter((r) => r.status === "going");
          const maybeRsvps = event.rsvps.filter((r) => r.status === "maybe");
          const cantGoRsvps = event.rsvps.filter((r) => r.status === "cancelled");
          const rsvpTabs = [
            { key: "going", label: "Going", people: goingRsvps },
            { key: "maybe", label: "Maybe", people: maybeRsvps },
            { key: "cancelled", label: "Can't go", people: cantGoRsvps },
          ] as const;
          const shownRsvps = rsvpTabs.find((t) => t.key === rsvpTab)!.people;
          const rsvpListSection = (
            <div id="organizer-rsvps" className="rounded-[20px] bg-zinc-900 overflow-hidden scroll-mt-20">
              <div className="px-4 pt-3 pb-2 flex items-center justify-between gap-3 flex-wrap">
                <span className="text-sm font-semibold text-zinc-300">
                  RSVPs{" "}
                  {event.max_attendees !== null && (
                    <span className="text-zinc-500 font-normal">
                      {goingRsvps.length} of {event.max_attendees} spots filled
                    </span>
                  )}
                </span>
                <AddAttendeeControl
                  cleanupId={event.id}
                  existingUserIds={event.rsvps.map((r) => r.user_id)}
                  onAdded={refresh}
                />
              </div>
              <div className="mx-4 mb-2 inline-flex items-center rounded-full bg-zinc-800 p-0.5 text-xs font-semibold">
                {rsvpTabs.map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => setRsvpTab(t.key)}
                    aria-pressed={rsvpTab === t.key}
                    className={`min-h-9 px-4 rounded-full touch-manipulation transition-colors ${
                      rsvpTab === t.key ? "bg-zinc-100 text-zinc-900" : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    {t.label} ({t.people.length})
                  </button>
                ))}
              </div>
              {shownRsvps.length === 0 ? (
                <div className="px-4 pb-5 pt-2 text-center text-zinc-500 text-sm">
                  {event.rsvps.length === 0 ? "No RSVPs yet. Share the event to get people out." : "Nobody here."}
                </div>
              ) : (
                <ul className="divide-y divide-zinc-800/60 max-h-72 overflow-y-auto">
                  {shownRsvps.map((r) => (
                    <li key={r.user_id} className="px-4 py-2 flex items-center gap-2">
                      <Avatar avatarUrl={r.avatar_url} name={r.display_name ?? r.username ?? "?"} username={r.username} size="xs" />
                      <span className="text-sm text-zinc-200 truncate">{r.display_name ?? r.username ?? "Unknown"}</span>
                      <PlusFlair isPlus={r.is_plus} className="shrink-0" />
                      {r.is_organizer && (
                        <span className="text-[10px] font-semibold text-emerald-400 bg-emerald-400/10 rounded px-1.5 py-0.5 shrink-0">★ Organizer</span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );

          const reminderCard = attendeeReminderEnabled && (
            <div className="flex items-center justify-between gap-3 rounded-[20px] bg-zinc-900 px-4 py-2.5">
              <span className="text-xs text-zinc-400">Email everyone who RSVP&apos;d</span>
              <SendAttendeeReminderButton cleanupId={event.id} organizerUserId={userId!} />
            </div>
          );

          const phaseContent: Record<EventPhase, React.ReactNode> = {
            before: (
              <>
                {rsvpListSection}
                {plannedOrganizerSection}
                {reminderCard}
                {joinCodeSection}
                {eventOffersSection}
                {manageEventOffersSection}
              </>
            ),
            during: (
              <>
                {checkinSummarySection}
                {checkinRosterSection}
                {plannedOrganizerSection}
                {joinCodeSection}
                {checkinSection}
                {plannedPickerSection}
                {photosSection}
                <button
                  type="button"
                  onClick={() => goPhase("after")}
                  className="w-full min-h-12 px-5 rounded-full bg-zinc-800 hover:bg-zinc-700 active:bg-zinc-700 active:scale-[0.97] text-sm font-bold text-zinc-200 transition-[background-color,transform] duration-150 touch-manipulation"
                >
                  Done cleaning? Wrap up the event
                </button>
              </>
            ),
            after: (
              <>
                {logSection}
                {photosSection}
                {routesLinkSection}
                {eventOffersSection}
                <details className="rounded-[20px] bg-zinc-900 group">
                  <summary className="cursor-pointer list-none px-4 min-h-12 flex items-center justify-between text-sm font-semibold text-zinc-300 touch-manipulation">
                    Attendee data and organizers
                    <span className="text-xs text-zinc-500 font-normal group-open:hidden">Show</span>
                    <span className="text-xs text-zinc-500 font-normal hidden group-open:inline">Hide</span>
                  </summary>
                  <div className="p-2 space-y-4">
                    {attendeesSection}
                    {manageEventOffersSection}
                  </div>
                </details>
              </>
            ),
          };

          return (
            <div className="space-y-4">
              <div id="organizer-phases" className="rounded-[20px] bg-zinc-900 p-3 scroll-mt-20 space-y-2">
                <div className="text-center pt-1">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                    Step {phaseStep} of {phases.length}
                  </p>
                  <h3 className="text-lg font-bold text-zinc-100 leading-tight">{phaseTitle[activePhase]}</h3>
                </div>
                <div className="flex items-center gap-1 rounded-full bg-zinc-800 p-1" role="tablist" aria-label="Event phase">
                  {phases.map((p) => {
                    // Only high-priority tasks count toward the badge; nice-to-haves don't.
                    const count = p.key === livePhase ? allFlags.filter((f) => f.phase === p.key && f.severity === "action").length : 0;
                    return (
                      <button
                        key={p.key}
                        type="button"
                        role="tab"
                        aria-selected={activePhase === p.key}
                        onClick={() => goPhase(p.key)}
                        className={`flex-1 min-h-11 inline-flex items-center justify-center gap-1.5 rounded-full text-sm font-bold touch-manipulation transition-colors ${
                          activePhase === p.key ? "bg-zinc-100 text-zinc-900" : "text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        {p.label}
                        {p.key === livePhase && (
                          <span
                            aria-label="Current phase"
                            className={`h-1.5 w-1.5 rounded-full ${activePhase === p.key ? "bg-emerald-600" : "bg-emerald-400"}`}
                          />
                        )}
                        {count > 0 && (
                          <span
                            className="min-w-5 h-5 px-1 rounded-full text-[11px] font-bold inline-flex items-center justify-center bg-amber-500 text-zinc-900"
                          >
                            {count}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
                <p className="text-xs text-zinc-400 text-center">
                  {activePhase !== livePhase
                    ? `Viewing ${activePhase}. This event is currently ${livePhase === "during" ? "happening" : livePhase === "before" ? "upcoming" : "over"}.`
                    : phaseHint[activePhase]}
                </p>
              </div>

              {phaseFlags.length > 0 ? (
                <ul className="space-y-2" aria-label="Needs your attention">
                  {phaseFlags.map((f) => (
                    <li
                      key={f.id}
                      className={`flex items-center justify-between gap-3 rounded-2xl px-4 py-3 ${
                        f.severity === "action" ? "bg-amber-500/10 border border-amber-500/30" : "bg-zinc-900"
                      }`}
                    >
                      <span className={`text-sm ${f.severity === "action" ? "text-amber-200" : "text-zinc-300"}`}>
                        {f.message}
                      </span>
                      <button
                        type="button"
                        onClick={() => scrollToTarget(f.targetId)}
                        className="shrink-0 min-h-10 px-4 text-xs font-bold rounded-full bg-zinc-100 text-zinc-900 hover:bg-white active:bg-white active:scale-[0.97] transition-[background-color,transform] duration-150 touch-manipulation"
                      >
                        {f.actionLabel}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="rounded-2xl bg-emerald-500/10 px-4 py-3 text-sm text-emerald-300">
                  Nothing needs your attention right now.
                </p>
              )}

              {phaseContent[activePhase]}
            </div>
          );
        }

        return (
          <>
            {checkinSection}
            {plannedPickerSection}
            {plannedOrganizerSection}
            {checkinSummarySection}
            {joinCodeSection}
            {eventOffersSection}
            {manageEventOffersSection}
            {logSection}
            {attendeesSection}
            {photosSection}
            {routesLinkSection}
          </>
        );
      })()}

      {lightboxIndex !== null && (
        <Lightbox
          images={event.photos.map((p) => p.url)}
          index={lightboxIndex}
          onClose={() => setLightboxIndex(null)}
          onNavigate={setLightboxIndex}
          renderActions={(_url, i) => {
            const photo = event.photos[i];
            if (!photo || !userId) return null;
            return (
              <ReportPhotoButton
                contentType={photo.content_type}
                contentId={photo.content_id}
                photoUrl={photo.url}
                userId={userId}
                onHidden={() => {
                  setLightboxIndex(null);
                  refresh();
                }}
              />
            );
          }}
        />
      )}
      <ConfirmModal
        open={confirmingCancel}
        title="Cancel event?"
        message={`Cancel "${event.title}"? Attendees will see this event as cancelled.`}
        confirmLabel="Cancel event"
        cancelLabel="Keep event"
        onConfirm={handleCancelEvent}
        onCancel={() => setConfirmingCancel(false)}
      />
    </div>
  );
}

function AddEventPhotoButton({
  cleanupId,
  userId,
  onAdded,
}: {
  cleanupId: string;
  userId: string;
  onAdded: () => Promise<void>;
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setLoading(true);
    setError(null);
    try {
      const url = await uploadEventPhoto(file);
      await addEventPhotos({ cleanupId, userId, photoUrls: [url] });
      await onAdded();
    } catch (err) {
      setError(extractErrorMessage(err, "Failed to add photo"));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex items-center gap-2">
      {error && <span className="text-xs text-red-400">{error}</span>}
      <label className="text-xs font-medium text-zinc-300 bg-zinc-800 hover:bg-zinc-700 active:bg-zinc-700 active:scale-[0.97] border border-zinc-700 rounded-xl px-3 py-1.5 cursor-pointer transition-[background-color,transform] duration-150 touch-manipulation">
        {loading ? "Uploading..." : "Add a photo"}
        <input
          type="file"
          accept="image/*"
          className="hidden"
          disabled={loading}
          onChange={(e) => {
            void handleFile(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </label>
    </div>
  );
}

function AddAttendeeControl({
  cleanupId,
  existingUserIds,
  onAdded,
}: {
  cleanupId: string;
  existingUserIds: string[];
  onAdded: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<UserSearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [adding, setAdding] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || query.trim().length < 2) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const found = await searchUsers(query.trim());
        if (!cancelled) setResults(found.filter((u) => !existingUserIds.includes(u.id)));
      } catch (err) {
        if (!cancelled) setError(extractErrorMessage(err, "Failed to search users"));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, query, existingUserIds]);

  const visibleResults = query.trim().length < 2 ? [] : results;

  const select = async (u: UserSearchResult) => {
    setAdding(u.id);
    try {
      await rsvpToCleanupEvent({ cleanupId, userId: u.id, status: "going" });
      await onAdded();
      setOpen(false);
      setQuery("");
      setResults([]);
    } catch (err) {
      setError(extractErrorMessage(err, "Failed to add attendee"));
    } finally {
      setAdding(null);
    }
  };

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="shrink-0 inline-flex items-center justify-center min-h-11 px-4 rounded-full bg-zinc-800 hover:bg-zinc-700 text-sm font-semibold text-zinc-200 active:scale-[0.97] transition-[background-color,transform] duration-150"
      >
        + Add attendee
      </button>
    );
  }

  return (
    <div className="relative w-full sm:w-auto">
      <input
        type="text"
        autoFocus
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        placeholder="Username"
        aria-label="Search by username"
        className="bg-zinc-900 border border-zinc-700 rounded-xl px-3 min-h-11 text-base sm:text-sm text-zinc-100 focus:outline-none focus:border-zinc-500 w-full sm:w-56"
      />
      {(loading || visibleResults.length > 0 || error) && (
        <div className="absolute right-0 top-full mt-1 w-full sm:w-56 bg-zinc-900 border border-zinc-700 rounded-xl divide-y divide-zinc-800 max-h-48 overflow-y-auto z-10 shadow-lg">
          {loading && <p className="px-3 py-2 text-xs text-zinc-600">Searching…</p>}
          {error && <p className="px-3 py-2 text-xs text-red-400">{error}</p>}
          {!loading &&
            visibleResults.map((u) => (
              <button
                key={u.id}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => select(u)}
                disabled={adding === u.id}
                className="w-full text-left px-3 py-2 text-sm text-zinc-300 hover:bg-zinc-800 active:bg-zinc-800 disabled:opacity-50 disabled:active:bg-transparent transition-colors duration-150"
              >
                {u.display_name ?? u.username ?? "Unknown"}
                {u.username && u.display_name && (
                  <span className="text-zinc-600 text-xs"> @{u.username}</span>
                )}
              </button>
            ))}
        </div>
      )}
    </div>
  );
}

function nearestCleanupOfferLocationId(
  locations: CleanupEventOfferLocation[],
  eventLat: number,
  eventLng: number
): string | null {
  if (locations.length === 0) return null;
  let nearest = locations[0];
  let nearestDistance = haversineMeters(eventLat, eventLng, nearest.lat, nearest.lng);
  for (const l of locations.slice(1)) {
    const distance = haversineMeters(eventLat, eventLng, l.lat, l.lng);
    if (distance < nearestDistance) {
      nearest = l;
      nearestDistance = distance;
    }
  }
  return nearest.id;
}

function EventOfferRedemptionCard({
  offer,
  cleanupId,
  userId,
  redemptionOpen,
  eventLat,
  eventLng,
}: {
  offer: CleanupEventOffer;
  cleanupId: string;
  userId: string;
  redemptionOpen: boolean;
  eventLat: number;
  eventLng: number;
}) {
  const fastapiUrl = process.env.NEXT_PUBLIC_FASTAPI_URL;
  const [loading, setLoading] = useState(true);
  const [redeeming, setRedeeming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [proof, setProof] = useState<RedemptionProof | null>(null);
  const [showModal, setShowModal] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${fastapiUrl}/api/partners/offers/${offer.id}/redemptions/me?user_id=${userId}`);
        const data = await res.json();
        if (!cancelled && res.ok && Array.isArray(data) && data.length > 0) {
          const r = data[0];
          setProof({
            redemptionId: r.id,
            businessName: offer.business_name,
            offerTitle: offer.title,
            code: r.code ?? null,
            pointsSpent: r.points_spent ?? 0,
            redeemedAt: r.redeemed_at ?? null,
            usedAt: r.used_at ?? null,
          });
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offer.id, userId]);

  const handleRedeem = async () => {
    setRedeeming(true);
    setError(null);
    try {
      const locationId = offer.location_id ?? nearestCleanupOfferLocationId(offer.locations, eventLat, eventLng);
      const res = await fetch(`${fastapiUrl}/api/partners/offers/${offer.id}/redeem`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ user_id: userId, cleanup_id: cleanupId, location_id: locationId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail ?? "Failed to redeem offer");
      setProof({
        redemptionId: data.id,
        businessName: offer.business_name,
        offerTitle: offer.title,
        code: data.code ?? null,
        pointsSpent: data.points_spent ?? 0,
        redeemedAt: new Date().toISOString(),
        usedAt: null,
      });
      setShowModal(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to redeem offer");
    } finally {
      setRedeeming(false);
    }
  };

  return (
    <div className="border border-zinc-800 rounded-lg p-3 flex items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="text-sm font-semibold text-zinc-100 truncate">{offer.title}</p>
        <a
          href={`/partners/${offer.business_slug}`}
          className="text-xs text-emerald-400 hover:underline"
        >
          {offer.business_name}
        </a>
        {offer.description && <p className="text-xs text-zinc-500 mt-0.5 line-clamp-2">{offer.description}</p>}
        {offer.max_redemptions !== null && (
          <p className="text-[11px] text-zinc-600 mt-0.5">
            {Math.max(offer.max_redemptions - offer.redeemed_count, 0)} of {offer.max_redemptions} left
          </p>
        )}
        {error && <p className="text-xs text-red-400 mt-1">{error}</p>}
      </div>
      <div className="shrink-0">
        {loading ? null : proof ? (
          <button
            onClick={() => setShowModal(true)}
            className="px-3 py-1.5 text-xs font-medium rounded-xl border border-zinc-700 text-zinc-300 hover:border-zinc-500 active:scale-[0.97] transition-[border-color,transform] duration-150 touch-manipulation"
          >
            View code
          </button>
        ) : !redemptionOpen ? (
          <span className="text-xs text-zinc-600">Window closed</span>
        ) : offer.max_redemptions !== null && offer.redeemed_count >= offer.max_redemptions ? (
          <span className="text-xs text-zinc-600">Fully claimed</span>
        ) : (
          <button
            onClick={handleRedeem}
            disabled={redeeming}
            className="px-3 py-1.5 text-xs font-bold rounded-full bg-zinc-100 hover:bg-white text-zinc-900 disabled:opacity-50 active:scale-[0.97] transition-[background-color,transform] duration-150 touch-manipulation"
          >
            {redeeming ? "Redeeming…" : "Redeem"}
          </button>
        )}
      </div>
      {showModal && proof && (
        <RedemptionConfirmationModal
          proof={proof}
          onClose={() => setShowModal(false)}
          onMarkedUsed={(redemptionId, usedAt) =>
            setProof((prev) => (prev && prev.redemptionId === redemptionId ? { ...prev, usedAt } : prev))
          }
        />
      )}
    </div>
  );
}

function OrganizerCheckInButton({
  cleanupId,
  organizerUserId,
  attendeeUserId,
  onCheckedIn,
  onError,
}: {
  cleanupId: string;
  organizerUserId: string;
  attendeeUserId: string;
  onCheckedIn: (pointsAwarded: number) => Promise<void>;
  onError: (message: string) => void;
}) {
  const [loading, setLoading] = useState(false);

  const submit = async () => {
    setLoading(true);
    try {
      const result = await organizerCheckInAttendee({ cleanupId, organizerUserId, attendeeUserId });
      await onCheckedIn(result.points_awarded);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to check in attendee");
    } finally {
      setLoading(false);
    }
  };

  return (
    <button
      onClick={submit}
      disabled={loading}
      className="shrink-0 disabled:opacity-50 inline-flex items-center justify-center min-h-11 px-4 rounded-full bg-zinc-800 hover:bg-zinc-700 text-sm font-semibold text-zinc-200 active:scale-[0.97] transition-[background-color,transform] duration-150"
    >
      {loading ? "Checking in…" : "Check in"}
    </button>
  );
}

function OrganizerLogButton({
  cleanupId,
  organizerUserId,
  attendeeUserId,
  attendeeName,
  onLogged,
}: {
  cleanupId: string;
  organizerUserId: string;
  attendeeUserId: string;
  attendeeName: string;
  onLogged: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [smallBags, setSmallBags] = useState("");
  const [largeBags, setLargeBags] = useState("");
  const [pounds, setPounds] = useState("");
  const [scoringMethod, setScoringMethod] = useState<"bags" | "pounds">("bags");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { values: pointValues, loading: pointValuesLoading } = useGameSettings([
    "small_bag_value",
    "large_bag_value",
    "pound_value",
  ] as const);
  const bagValuesReady = pointValues.small_bag_value !== undefined && pointValues.large_bag_value !== undefined;
  const poundValueReady = pointValues.pound_value !== undefined;
  const bagPoints = bagValuesReady
    ? (Number(smallBags) || 0) * pointValues.small_bag_value! + (Number(largeBags) || 0) * pointValues.large_bag_value!
    : 0;
  const poundPoints = poundValueReady ? (Number(pounds) || 0) * pointValues.pound_value! : 0;
  const hasNegative = (Number(smallBags) || 0) < 0 || (Number(largeBags) || 0) < 0 || (Number(pounds) || 0) < 0;
  const bagsEntered = (Number(smallBags) || 0) + (Number(largeBags) || 0) > 0;
  const poundsEntered = (Number(pounds) || 0) > 0;
  // A value sitting in the field for the *unselected* method scores 0 — this catches the
  // organizer who typed pounds without noticing "By bags" was still highlighted.
  const scoringMismatch =
    (scoringMethod === "bags" && !bagsEntered && poundsEntered) ||
    (scoringMethod === "pounds" && !poundsEntered && bagsEntered);

  const submit = async () => {
    const small = Number(smallBags) || 0;
    const large = Number(largeBags) || 0;
    const lbs = Number(pounds) || 0;
    if (hasNegative || small + large + lbs <= 0) return;
    if (scoringMismatch) {
      setError(
        `You entered ${poundsEntered ? "pounds" : "bags"} but "By ${scoringMethod}" is selected. Switch it or this haul will score 0 points.`
      );
      return;
    }
    setLoading(true);
    setError(null);
    try {
      await logForAttendee({
        cleanupId,
        organizerUserId,
        attendeeUserId,
        smallBags: small || undefined,
        largeBags: large || undefined,
        pounds: lbs || undefined,
        scoringMethod,
      });
      await onLogged();
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to log contribution");
    } finally {
      setLoading(false);
    }
  };

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="shrink-0 inline-flex items-center justify-center min-h-11 px-4 rounded-full bg-zinc-800 hover:bg-zinc-700 text-sm font-semibold text-zinc-200 active:scale-[0.97] transition-[background-color,transform] duration-150"
      >
        Log for them
      </button>
    );
  }

  return (
    <BodyPortal>
      <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4" onClick={() => setOpen(false)}>
        <div
          className="relative max-w-xs w-full bg-zinc-900 border border-zinc-700/50 rounded-xl p-5 shadow-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          <h4 className="text-sm font-semibold text-zinc-100 mb-3">Log contribution for {attendeeName}</h4>
          <div className="grid grid-cols-3 gap-x-3 gap-y-0 mb-3">
            <label className="text-[11px] text-zinc-600">Small bags</label>
            <label className="text-[11px] text-zinc-600">Large bags</label>
            <label className="text-[11px] text-zinc-600">Pounds</label>
            <p className="text-[11px] text-zinc-700 mb-1">(grocery bag)</p>
            <p className="text-[11px] text-zinc-700 mb-1">(kitchen trash bag)</p>
            <p className="text-[11px] text-zinc-700 mb-1">(if weighed)</p>
            <input
              type="number"
              min={0}
              value={smallBags}
              onChange={(e) => {
                const v = e.target.value.replace(/^0+(?=\d)/, "");
                setSmallBags(v);
                if ((Number(v) || 0) > 0 && !poundsEntered) setScoringMethod("bags");
              }}
              className={`${inputCls} ${scoringMethod === "pounds" && poundsEntered ? "opacity-50" : ""}`}
            />
            <input
              type="number"
              min={0}
              value={largeBags}
              onChange={(e) => {
                const v = e.target.value.replace(/^0+(?=\d)/, "");
                setLargeBags(v);
                if ((Number(v) || 0) > 0 && !poundsEntered) setScoringMethod("bags");
              }}
              className={`${inputCls} ${scoringMethod === "pounds" && poundsEntered ? "opacity-50" : ""}`}
            />
            <input
              type="number"
              min={0}
              value={pounds}
              onChange={(e) => {
                const v = e.target.value.replace(/^0+(?=\d)/, "");
                setPounds(v);
                if ((Number(v) || 0) > 0 && !bagsEntered) setScoringMethod("pounds");
              }}
              className={`${inputCls} ${scoringMethod === "bags" && bagsEntered ? "opacity-50" : ""}`}
            />
          </div>
          {scoringMismatch && (
            <p className="text-[11px] font-semibold text-amber-400 bg-amber-500/10 rounded-lg px-2.5 py-2 mb-3">
              ⚠️ You entered {poundsEntered ? "pounds" : "bags"}, but &quot;By {scoringMethod}&quot; is
              selected below. This will score 0 points unless you switch it.
            </p>
          )}
          <div className="rounded-[20px] bg-zinc-900 p-3 space-y-2 mb-3 shadow-elevation-1">
            <p className="text-[11px] text-zinc-600">
              Bags and pounds are two ways of estimating the same haul. Pick which one determines points.
              Both are still saved for the event&apos;s record.
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={() => setScoringMethod("bags")}
                className={`text-left rounded-lg border px-2.5 py-2 transition-colors ${
                  scoringMethod === "bags"
                    ? "border-emerald-600 bg-emerald-900/20"
                    : "border-zinc-800 hover:border-zinc-600 active:border-zinc-600 active:scale-[0.97]"
                }`}
              >
                <p className="text-xs font-semibold text-zinc-200">By bags</p>
                <p className="text-[10px] text-zinc-500">
                  {smallBags || 0}×<SettingValue value={pointValues.small_bag_value} loading={pointValuesLoading} /> + {largeBags || 0}×<SettingValue value={pointValues.large_bag_value} loading={pointValuesLoading} />
                </p>
                <p className="text-sm font-bold text-emerald-400 mt-0.5">
                  {bagValuesReady ? `${bagPoints.toLocaleString()} pts` : "- pts"}
                </p>
              </button>
              <button
                onClick={() => setScoringMethod("pounds")}
                className={`text-left rounded-lg border px-2.5 py-2 transition-colors ${
                  scoringMethod === "pounds"
                    ? "border-emerald-600 bg-emerald-900/20"
                    : "border-zinc-800 hover:border-zinc-600 active:border-zinc-600 active:scale-[0.97]"
                }`}
              >
                <p className="text-xs font-semibold text-zinc-200">By pounds</p>
                <p className="text-[10px] text-zinc-500">
                  {pounds || 0}×<SettingValue value={pointValues.pound_value} loading={pointValuesLoading} />
                </p>
                <p className="text-sm font-bold text-emerald-400 mt-0.5">
                  {poundValueReady ? `${poundPoints.toLocaleString()} pts` : "- pts"}
                </p>
              </button>
            </div>
          </div>
          {error && <p className="text-red-400 text-xs mb-2">{error}</p>}
          <div className="flex items-center gap-2">
            <button
              onClick={submit}
              disabled={loading || hasNegative || scoringMismatch}
              className="flex-1 px-3 py-2 text-sm font-medium bg-zinc-100 hover:bg-white active:bg-white active:scale-[0.97] disabled:active:scale-100 disabled:opacity-40 text-zinc-900 rounded-full transition-[background-color,transform] duration-150 touch-manipulation"
            >
              {loading ? "Logging…" : "Log contribution"}
            </button>
            <button
              onClick={() => setOpen(false)}
              className="inline-flex items-center justify-center min-h-11 px-4 rounded-full bg-zinc-800 hover:bg-zinc-700 text-sm font-semibold text-zinc-200 active:scale-[0.97] transition-[background-color,transform] duration-150"
            >
              Cancel
            </button>
          </div>
        </div>
      </div>
    </BodyPortal>
  );
}

function RemoveEventOfferButton({
  cleanupId,
  offerId,
  organizerUserId,
  onRemoved,
}: {
  cleanupId: string;
  offerId: string;
  organizerUserId: string;
  onRemoved: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fastapiUrl = process.env.NEXT_PUBLIC_FASTAPI_URL;

  const handleRemove = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `${fastapiUrl}/api/partners/offers/${offerId}/events/${cleanupId}?organizer_user_id=${organizerUserId}`,
        { method: "DELETE" }
      );
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.detail || "Failed to remove offer");
      }
      setConfirming(false);
      onRemoved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove offer");
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <button
        onClick={() => setConfirming(true)}
        className="shrink-0 inline-flex items-center justify-center min-h-11 px-4 rounded-full bg-zinc-800 hover:bg-zinc-700 text-sm font-semibold text-red-300 active:scale-[0.97] transition-[background-color,transform] duration-150"
      >
        Remove
      </button>
      <ConfirmModal
        open={confirming}
        title="Remove this offer?"
        message="Attendees will no longer be able to redeem this offer for this event. This doesn't affect the offer itself, just this event's attachment."
        confirmLabel={loading ? "Removing…" : "Remove"}
        cancelLabel="Keep"
        onConfirm={handleRemove}
        onCancel={() => setConfirming(false)}
      />
      {error && <p className="text-red-400 text-xs mt-1">{error}</p>}
    </>
  );
}

/**
 * Email preview that starts zoomed out to fit its container, so there is no horizontal
 * scrolling. The +/- buttons zoom in from there (scrolling is then expected).
 */
function EmailPreviewFrame({ subject, html }: { subject: string; html: string }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(1);
  const [mult, setMult] = useState(1);

  useEffect(() => {
    const box = boxRef.current;
    const measure = measureRef.current;
    if (!box || !measure) return;
    const recompute = () => {
      const natural = measure.scrollWidth;
      const available = box.clientWidth - 24; // box padding
      if (natural > 0 && available > 0) setFit(Math.min(1, available / natural));
    };
    recompute();
    const ro = new ResizeObserver(recompute);
    ro.observe(box);
    return () => ro.disconnect();
  }, [html]);

  const steps = [1, 1.5, 2, 3];
  const idx = steps.indexOf(mult);
  const btn =
    "min-h-9 min-w-9 px-3 rounded-full bg-zinc-800 hover:bg-zinc-700 active:bg-zinc-700 text-sm font-semibold text-zinc-200 disabled:opacity-40 touch-manipulation";

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-end gap-1.5">
        <span className="text-xs text-zinc-500 mr-1">{Math.round(fit * mult * 100)}%</span>
        <button type="button" aria-label="Zoom out" className={btn} disabled={idx <= 0} onClick={() => setMult(steps[idx - 1])}>
          −
        </button>
        <button type="button" aria-label="Zoom in" className={btn} disabled={idx >= steps.length - 1} onClick={() => setMult(steps[idx + 1])}>
          +
        </button>
      </div>
      <div
        ref={boxRef}
        className="relative rounded-lg border border-zinc-800 bg-white text-black p-3 max-h-80 overflow-y-auto text-sm"
        style={{ overflowX: mult > 1 ? "auto" : "hidden" }}
      >
        {/* Off-screen copy used only to learn the email's natural width. */}
        <div
          ref={measureRef}
          aria-hidden="true"
          className="absolute left-0 top-0 invisible pointer-events-none"
          style={{ width: "max-content" }}
          dangerouslySetInnerHTML={{ __html: html }}
        />
        <div style={{ zoom: fit * mult }}>
          <p className="font-semibold mb-2">{subject}</p>
          <div dangerouslySetInnerHTML={{ __html: html }} />
        </div>
      </div>
    </div>
  );
}

function SendAttendeeReminderButton({
  cleanupId,
  organizerUserId,
}: {
  cleanupId: string;
  organizerUserId: string;
}) {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [preview, setPreview] = useState<{ subject: string; html: string; recipient_count: number } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ sent: boolean; recipient_count: number; reason?: string } | null>(null);

  const close = () => {
    setOpen(false);
    setPreview(null);
    setMessage("");
    setError(null);
    setResult(null);
  };

  const loadPreview = async () => {
    setLoading(true);
    setError(null);
    try {
      const p = await previewAttendeeReminder({ cleanupId, organizerUserId, message: message.trim() || undefined });
      setPreview(p);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to build preview");
    } finally {
      setLoading(false);
    }
  };

  const send = async () => {
    setLoading(true);
    setError(null);
    try {
      const r = await sendAttendeeReminder({ cleanupId, organizerUserId, message: message.trim() || undefined });
      setResult(r);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send reminder");
    } finally {
      setLoading(false);
    }
  };

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="shrink-0 inline-flex items-center justify-center min-h-11 px-4 rounded-full bg-zinc-800 hover:bg-zinc-700 text-sm font-semibold text-zinc-200 active:scale-[0.97] transition-[background-color,transform] duration-150"
      >
        Send reminder
      </button>
    );
  }

  return (
    <BodyPortal>
      <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4" onClick={close}>
        <div
          className="relative max-w-md w-full bg-zinc-900 border border-zinc-700/50 rounded-xl p-5 shadow-2xl space-y-3"
          onClick={(e) => e.stopPropagation()}
        >
          <h4 className="text-sm font-semibold text-zinc-100">Send reminder to attendees</h4>

          {result ? (
            <>
              {result.sent ? (
                <p className="text-sm text-emerald-400">Sent to {result.recipient_count} attendee{result.recipient_count === 1 ? "" : "s"}.</p>
              ) : (
                <p className="text-sm text-amber-400">Not sent{result.reason ? `: ${result.reason}` : "."}</p>
              )}
              <button
                onClick={close}
                className="w-full inline-flex items-center justify-center min-h-11 px-4 rounded-full bg-zinc-800 hover:bg-zinc-700 text-sm font-semibold text-zinc-200 active:scale-[0.97] transition-[background-color,transform] duration-150"
              >
                Close
              </button>
            </>
          ) : preview ? (
            <>
              <p className="text-xs text-zinc-500">
                Preview: will send to {preview.recipient_count} attendee{preview.recipient_count === 1 ? "" : "s"} marked &ldquo;going&rdquo;.
              </p>
              <EmailPreviewFrame subject={preview.subject} html={preview.html} />
              {error && <p className="text-red-400 text-xs">{error}</p>}
              <div className="flex items-center gap-2">
                <button
                  onClick={send}
                  disabled={loading || preview.recipient_count === 0}
                  className="flex-1 px-3 py-2 text-sm font-medium bg-zinc-100 hover:bg-white active:bg-white active:scale-[0.97] disabled:active:scale-100 disabled:opacity-40 text-zinc-900 rounded-full transition-[background-color,transform] duration-150 touch-manipulation"
                >
                  {loading ? "Sending…" : "Send"}
                </button>
                <button
                  onClick={() => setPreview(null)}
                  className="inline-flex items-center justify-center min-h-11 px-4 rounded-full bg-zinc-800 hover:bg-zinc-700 text-sm font-semibold text-zinc-200 active:scale-[0.97] transition-[background-color,transform] duration-150"
                >
                  Back
                </button>
              </div>
            </>
          ) : (
            <>
              <textarea
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Optional custom note to include (e.g. meeting spot, what to bring)…"
                maxLength={2000}
                rows={4}
                className="w-full bg-zinc-950 border border-zinc-700 rounded-xl px-3 py-2 text-sm text-zinc-100 focus:outline-none focus:border-zinc-500"
              />
              {error && <p className="text-red-400 text-xs">{error}</p>}
              <div className="flex items-center gap-2">
                <button
                  onClick={loadPreview}
                  disabled={loading}
                  className="flex-1 px-3 py-2 text-sm font-medium bg-zinc-100 hover:bg-white active:bg-white active:scale-[0.97] disabled:active:scale-100 disabled:opacity-40 text-zinc-900 rounded-full transition-[background-color,transform] duration-150 touch-manipulation"
                >
                  {loading ? "Loading…" : "Preview"}
                </button>
                <button
                  onClick={close}
                  className="inline-flex items-center justify-center min-h-11 px-4 rounded-full bg-zinc-800 hover:bg-zinc-700 text-sm font-semibold text-zinc-200 active:scale-[0.97] transition-[background-color,transform] duration-150"
                >
                  Cancel
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </BodyPortal>
  );
}

// Mirrors backend/app/services/contribution_scoring.py — keep these in sync.

// Points are awarded in whole/half increments server-side — mirror that here so the
// preview matches what actually gets recorded.
function roundHalf(n: number): number {
  return Math.round(n * 2) / 2;
}

function LogTeamTotalForm({
  cleanupId,
  organizerUserId,
  rsvps,
  eventLat,
  eventLng,
  eventRoute,
  plannedRoutes,
  persistedReportsClearedCount,
  onLogged,
}: {
  cleanupId: string;
  organizerUserId: string;
  rsvps: CleanupEventDetailData["rsvps"];
  eventLat: number;
  eventLng: number;
  eventRoute: RouteLineString | null;
  plannedRoutes?: PlannedRoute[];
  persistedReportsClearedCount: number;
  onLogged: () => Promise<void>;
}) {
  const [smallBags, setSmallBags] = useState("");
  const [largeBags, setLargeBags] = useState("");
  const [pounds, setPounds] = useState("");
  const [pool, setPool] = useState<"checked_in" | "going">("checked_in");
  const [alsoCheckIn, setAlsoCheckIn] = useState(false);
  const [scoringMethod, setScoringMethod] = useState<"bags" | "pounds">("bags");
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [overrideListOpen, setOverrideListOpen] = useState(false);
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const [applyAllValue, setApplyAllValue] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [logs, setLogs] = useState<TeamTotalLogEntry[]>([]);
  const [logsOpen, setLogsOpen] = useState(false);
  const [warningOpen, setWarningOpen] = useState(false);
  const [emptyPoolOpen, setEmptyPoolOpen] = useState(false);
  const [nearbyReports, setNearbyReports] = useState<NearbyReport[]>([]);
  const [clearNearbyReports, setClearNearbyReports] = useState(false);

  const loadLogs = async () => {
    try {
      setLogs(await getTeamTotalLogs(cleanupId));
    } catch {
      // Non-critical — history is a nice-to-have, don't block the form on it.
    }
  };

  const loadNearbyReports = async () => {
    try {
      const { reports } = await getNearbyReports({ cleanupId, organizerUserId });
      setNearbyReports(reports);
    } catch {
      // Non-critical — preview only, don't block the form on it.
    }
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch-on-mount, no external system to subscribe to instead
    loadLogs();
    loadNearbyReports();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cleanupId]);

  // Excludes only attendees credited via self-log or "log for them" — those are never
  // touched by log-team-total. Attendees currently credited via a prior team-total log stay
  // eligible here, since submitting again wipes and re-splits their credit from scratch.
  const candidates = rsvps.filter(
    (r) => r.status === "going" && (pool === "going" || r.checked_in_at) && !r.has_individual_contribution
  );

  const { values: pointValues, loading: pointValuesLoading } = useGameSettings([
    "small_bag_value",
    "large_bag_value",
    "pound_value",
    "cleanup_event_checkin_value",
    "cleanup_event_volume_bonus_tier_points",
    "cleanup_event_volume_bonus_per_tier",
    "cleanup_event_volume_bonus_max_multiplier",
    "cleanup_event_report_clear_bonus_points",
  ] as const);
  const bagValuesReady = pointValues.small_bag_value !== undefined && pointValues.large_bag_value !== undefined;
  const poundValueReady = pointValues.pound_value !== undefined;
  const bagPoints = bagValuesReady
    ? (Number(smallBags) || 0) * pointValues.small_bag_value! + (Number(largeBags) || 0) * pointValues.large_bag_value!
    : 0;
  const poundPoints = poundValueReady ? (Number(pounds) || 0) * pointValues.pound_value! : 0;
  const totalPoints = scoringMethod === "pounds" ? poundPoints : bagPoints;
  const reportClearBonusPerReport = pointValues.cleanup_event_report_clear_bonus_points ?? 0;
  // The backend recomputes the report-clear bonus from every report this event has ever
  // closed (resolved_by_cleanup_id), not just reports closed in this submission — so a
  // relog keeps counting reports cleared on a prior submission even if the checkbox isn't
  // checked again this time. Mirror that here: persisted count always counts, plus
  // whatever's newly about to be closed if the checkbox is checked.
  const reportsCountedThisSubmit = persistedReportsClearedCount + (clearNearbyReports ? nearbyReports.length : 0);
  const reportClearBonusTotal = reportsCountedThisSubmit * reportClearBonusPerReport;
  // Report-clear bonus is folded into the base before the volume-bonus multiplier below,
  // mirroring the backend's log_team_total ordering — a big report haul can itself help
  // unlock a tier, and the bonus gets multiplied along with the rest of the total.
  const baseWithReportBonus = totalPoints + reportClearBonusTotal;
  const tierPoints = pointValues.cleanup_event_volume_bonus_tier_points ?? 50;
  const perTierBonus = pointValues.cleanup_event_volume_bonus_per_tier ?? 0.1;
  const maxMultiplier = pointValues.cleanup_event_volume_bonus_max_multiplier ?? 2;
  const volumeBonusTiers = tierPoints > 0 ? Math.floor(baseWithReportBonus / tierPoints) : 0;
  const volumeBonusMultiplier = Math.min(1 + volumeBonusTiers * perTierBonus, maxMultiplier);
  const grandTotalPoints = baseWithReportBonus * volumeBonusMultiplier;
  const perAttendee = candidates.length > 0 ? roundHalf(grandTotalPoints / candidates.length) : 0;
  const tierUnits = [
    poundValueReady ? `${(tierPoints / pointValues.pound_value!).toLocaleString()} lbs` : null,
    bagValuesReady ? `${(tierPoints / pointValues.small_bag_value!).toLocaleString()} small bags` : null,
    bagValuesReady
      ? `${Math.round(tierPoints / pointValues.large_bag_value!).toLocaleString()} large bags`
      : null,
  ]
    .filter(Boolean)
    .join(" / ");
  const volumeBonusTip = `Volume bonus: every ${tierPoints} points' worth logged as a team total${
    tierUnits ? ` (${tierUnits})` : ""
  } adds +${Math.round(perTierBonus * 100)}% more points to the total, up to ${maxMultiplier}x.`;
  const hasNegative =
    (Number(smallBags) || 0) < 0 ||
    (Number(largeBags) || 0) < 0 ||
    (Number(pounds) || 0) < 0 ||
    Object.values(overrides).some((v) => v.trim() !== "" && (Number(v) || 0) < 0);
  const bagsEntered = (Number(smallBags) || 0) + (Number(largeBags) || 0) > 0;
  const poundsEntered = (Number(pounds) || 0) > 0;
  // A value sitting in the field for the *unselected* method scores 0 — this catches the
  // organizer who typed pounds without noticing "By bags" was still highlighted.
  const scoringMismatch =
    (scoringMethod === "bags" && !bagsEntered && poundsEntered) ||
    (scoringMethod === "pounds" && !poundsEntered && bagsEntered);

  const applyToAll = () => {
    if (applyAllValue.trim() === "") return;
    setOverrides(Object.fromEntries(candidates.map((r) => [r.user_id, applyAllValue])));
  };

  const clearAll = () => {
    setOverrides({});
    setApplyAllValue("");
  };

  const submit = async () => {
    const small = Number(smallBags) || 0;
    const large = Number(largeBags) || 0;
    const lbs = Number(pounds) || 0;
    if (hasNegative || small + large + lbs <= 0) return;
    if (scoringMismatch) {
      setError(
        `You entered ${poundsEntered ? "pounds" : "bags"} but "By ${scoringMethod}" is selected. Switch it or this haul will score 0 points.`
      );
      return;
    }
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const overridesPayload: Record<string, number> = {};
      for (const [userId, val] of Object.entries(overrides)) {
        const num = Number(val);
        if (val.trim() !== "" && !Number.isNaN(num)) overridesPayload[userId] = num;
      }
      const res = await logTeamTotal({
        cleanupId,
        organizerUserId,
        smallBags: small || undefined,
        largeBags: large || undefined,
        pounds: lbs || undefined,
        attendeePool: pool,
        scoringMethod,
        overrides: Object.keys(overridesPayload).length ? overridesPayload : undefined,
        alsoCheckIn: pool === "going" && alsoCheckIn,
        clearNearbyReports,
      });
      await onLogged();
      await loadLogs();
      await loadNearbyReports();
      refreshUserPoints(organizerUserId);
      setSmallBags("");
      setLargeBags("");
      setPounds("");
      setOverrides({});
      setClearNearbyReports(false);
      const checkinNote = res.newly_checked_in_count
        ? ` ${res.newly_checked_in_count} newly checked in and awarded check-in points.`
        : "";
      const bonusNote = res.volume_bonus_tiers
        ? ` Volume bonus: +${Math.round((res.volume_bonus_multiplier - 1) * 100)}% (${res.volume_bonus_tiers} tier${res.volume_bonus_tiers === 1 ? "" : "s"}) applied to the total!`
        : "";
      const reportsNote = res.reports_newly_cleared_count
        ? ` Cleared ${res.reports_newly_cleared_count} nearby trash report${res.reports_newly_cleared_count === 1 ? "" : "s"} (${res.reports_cleared_count} total for this event, +${res.report_clear_bonus_value} pts).`
        : res.reports_cleared_count
        ? ` ${res.reports_cleared_count} previously-cleared report${res.reports_cleared_count === 1 ? "" : "s"} still counted (+${res.report_clear_bonus_value} pts).`
        : "";
      setResult(
        `Credited ${res.credited_count} attendee${res.credited_count === 1 ? "" : "s"}.${checkinNote}${bonusNote}${reportsNote}`
      );
    } catch (err) {
      setError(extractErrorMessage(err, "Failed to log team total"));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="rounded-[20px] bg-zinc-900 p-4 space-y-3">
      <div>
        <p className="text-sm font-semibold text-zinc-300">Log team total</p>
        <p className="text-xs text-zinc-500 mt-0.5">
          Enter the whole event&apos;s haul and split credit equally across eligible attendees.
        </p>
      </div>
      <button
        onClick={() => setWarningOpen((v) => !v)}
        className="w-full text-left text-[11px] text-amber-400/90 bg-amber-500/10 rounded-lg px-2.5 py-2 hover:bg-amber-500/15 active:bg-amber-500/15 active:scale-[0.98] transition-[background-color,transform] duration-150 touch-manipulation"
      >
        {warningOpen ? (
          <>
            Enter the event&apos;s <span className="font-semibold">full</span> total each time, not just
            what&apos;s new. Submitting wipes any credit from a previous team-total submission and
            re-splits the full new total across everyone currently eligible (see the log history below
            for a record of past totals). Attendees credited another way, whether their own self-logged
            contribution or an organizer&apos;s &quot;Log for them&quot;, are untouched and stay
            excluded from the split.{" "}
            <span className="underline">Show less</span>
          </>
        ) : (
          <>
            Re-running this wipes and re-splits the full total. Enter the whole event total, not just
            what&apos;s new.{" "}
            <span className="underline">Read more</span>
          </>
        )}
      </button>
      <p className="text-xs font-semibold text-amber-400 bg-amber-500/10 rounded-lg px-2.5 py-2">
        🎉 {volumeBonusTip}
      </p>
      <div className="grid grid-cols-3 gap-2">
        <div>
          <label className="text-[11px] text-zinc-600">Small bags</label>
          <input
            type="number"
            min={0}
            value={smallBags}
            onChange={(e) => {
              const v = e.target.value.replace(/^0+(?=\d)/, "");
              setSmallBags(v);
              if ((Number(v) || 0) > 0 && !poundsEntered) setScoringMethod("bags");
            }}
            className={`${inputCls} ${scoringMethod === "pounds" && poundsEntered ? "opacity-50" : ""}`}
          />
        </div>
        <div>
          <label className="text-[11px] text-zinc-600">Large bags</label>
          <input
            type="number"
            min={0}
            value={largeBags}
            onChange={(e) => {
              const v = e.target.value.replace(/^0+(?=\d)/, "");
              setLargeBags(v);
              if ((Number(v) || 0) > 0 && !poundsEntered) setScoringMethod("bags");
            }}
            className={`${inputCls} ${scoringMethod === "pounds" && poundsEntered ? "opacity-50" : ""}`}
          />
        </div>
        <div>
          <label className="text-[11px] text-zinc-600">Pounds</label>
          <input
            type="number"
            min={0}
            value={pounds}
            onChange={(e) => {
              const v = e.target.value.replace(/^0+(?=\d)/, "");
              setPounds(v);
              if ((Number(v) || 0) > 0 && !bagsEntered) setScoringMethod("pounds");
            }}
            className={`${inputCls} ${scoringMethod === "bags" && bagsEntered ? "opacity-50" : ""}`}
          />
        </div>
      </div>
      {scoringMismatch && (
        <p className="text-[11px] font-semibold text-amber-400 bg-amber-500/10 rounded-lg px-2.5 py-2">
          ⚠️ You entered {poundsEntered ? "pounds" : "bags"}, but &quot;By {scoringMethod}&quot; is selected
          below. This will score 0 points unless you switch it.
        </p>
      )}
      <div className="flex items-center gap-2">
        <span className="text-[11px] text-zinc-600">Split among</span>
        {(["checked_in", "going"] as const).map((p) => (
          <button
            key={p}
            onClick={() => {
              setPool(p);
              if (p !== "going") setAlsoCheckIn(false);
            }}
            className={`px-2.5 py-1 text-xs font-medium rounded-lg border transition-colors ${
              pool === p
                ? "bg-emerald-700 border-emerald-700 text-white"
                : "border-zinc-700 text-zinc-400 hover:text-zinc-200 hover:border-zinc-500 active:text-zinc-200 active:border-zinc-500 active:scale-[0.97]"
            }`}
          >
            {p === "checked_in" ? "Checked in" : "Everyone going"}
          </button>
        ))}
      </div>

      {pool === "going" && (
        <label className="flex items-start gap-2 text-[11px] text-zinc-500 pl-0.5">
          <input
            type="checkbox"
            checked={alsoCheckIn}
            onChange={(e) => setAlsoCheckIn(e.target.checked)}
            className="mt-0.5 accent-emerald-600"
          />
          <span>
            Also check in anyone in this pool who isn&apos;t already checked in, and award them{" "}
            <SettingValue value={pointValues.cleanup_event_checkin_value} loading={pointValuesLoading} />
            {" "}check-in points. Leave unchecked to only credit the team total. RSVPs aren&apos;t verified attendance.
          </span>
        </label>
      )}

      {(nearbyReports.length > 0 || persistedReportsClearedCount > 0) && (
        <div className="rounded-[20px] bg-zinc-900 p-3 space-y-2 shadow-elevation-1">
          {persistedReportsClearedCount > 0 && (
            <p className="text-[11px] text-zinc-500">
              🧹 {persistedReportsClearedCount} report{persistedReportsClearedCount === 1 ? "" : "s"} already
              cleared for this event. That bonus is kept and re-counted on every relog, checkbox or not.
            </p>
          )}
          {nearbyReports.length > 0 && (
            <>
              <p className="text-xs font-semibold text-zinc-300">
                {nearbyReports.length} nearby trash report{nearbyReports.length === 1 ? "" : "s"}
              </p>
              <NearbyReportsMap
                eventLat={eventLat}
                eventLng={eventLng}
                eventRoute={eventRoute}
                plannedRoutes={plannedRoutes}
                reports={nearbyReports}
              />
              <button
                type="button"
                onClick={() => setClearNearbyReports((v) => !v)}
                aria-pressed={clearNearbyReports}
                className={`w-full text-left rounded-lg border px-3 py-2.5 transition-colors ${
                  clearNearbyReports
                    ? "border-orange-500 bg-orange-900/20"
                    : "border-zinc-700 hover:border-zinc-500 active:border-zinc-500 active:scale-[0.99]"
                }`}
              >
                <div className="flex items-center gap-3">
                  <span
                    aria-hidden="true"
                    className={`shrink-0 w-6 h-6 rounded-md border-2 flex items-center justify-center text-sm font-bold transition-colors ${
                      clearNearbyReports
                        ? "bg-orange-500 border-orange-500 text-orange-950"
                        : "border-zinc-600 text-transparent"
                    }`}
                  >
                    ✓
                  </span>
                  <div>
                    <p className="text-sm font-semibold text-zinc-200">
                      🧹 Also clear all {nearbyReports.length} nearby trash report{nearbyReports.length === 1 ? "" : "s"}
                    </p>
                    <p className="mt-0.5 text-xs text-zinc-400">
                      Marks them cleaned up and awards{" "}
                      <SettingValue
                        value={pointValues.cleanup_event_report_clear_bonus_points}
                        loading={pointValuesLoading}
                      />
                      {" "}pts each on top of the team total
                      {!pointValuesLoading && (
                        <span className="font-semibold text-orange-400">
                          {" "}(+{(nearbyReports.length * reportClearBonusPerReport).toLocaleString()} pts total)
                        </span>
                      )}
                      .
                    </p>
                  </div>
                </div>
              </button>
            </>
          )}
        </div>
      )}

      <div className="rounded-[20px] bg-zinc-900 p-3 space-y-2 shadow-elevation-1">
        <p className="text-[11px] text-zinc-600">
          Bags and pounds are two ways of estimating the same haul. Pick which one determines points for
          this submission. Both are still saved for the event&apos;s record.
        </p>
        <div className="grid grid-cols-2 gap-2">
          <button
            onClick={() => setScoringMethod("bags")}
            className={`text-left rounded-lg border px-2.5 py-2 transition-colors ${
              scoringMethod === "bags"
                ? "border-emerald-600 bg-emerald-900/20"
                : "border-zinc-800 hover:border-zinc-600 active:border-zinc-600 active:scale-[0.97]"
            }`}
          >
            <p className="text-xs font-semibold text-zinc-200">By bags</p>
            <p className="text-[10px] text-zinc-500">
              {smallBags || 0}×<SettingValue value={pointValues.small_bag_value} loading={pointValuesLoading} /> + {largeBags || 0}×<SettingValue value={pointValues.large_bag_value} loading={pointValuesLoading} />
            </p>
            <p className="text-sm font-bold text-emerald-400 mt-0.5">
              {bagValuesReady ? `${bagPoints.toLocaleString()} pts` : "- pts"}
            </p>
          </button>
          <button
            onClick={() => setScoringMethod("pounds")}
            className={`text-left rounded-lg border px-2.5 py-2 transition-colors ${
              scoringMethod === "pounds"
                ? "border-emerald-600 bg-emerald-900/20"
                : "border-zinc-800 hover:border-zinc-600 active:border-zinc-600 active:scale-[0.97]"
            }`}
          >
            <p className="text-xs font-semibold text-zinc-200">By pounds</p>
            <p className="text-[10px] text-zinc-500">
              {pounds || 0}×<SettingValue value={pointValues.pound_value} loading={pointValuesLoading} />
            </p>
            <p className="text-sm font-bold text-emerald-400 mt-0.5">
              {poundValueReady ? `${poundPoints.toLocaleString()} pts` : "- pts"}
            </p>
          </button>
        </div>
        <p className="text-xs text-zinc-400">
          Total:{" "}
          <span className="font-semibold text-zinc-100">
            {(scoringMethod === "pounds" ? poundValueReady : bagValuesReady)
              ? `${(volumeBonusTiers > 0 || reportClearBonusTotal > 0 ? grandTotalPoints : totalPoints).toLocaleString()} pts`
              : "- pts"}
          </span>
          {candidates.length > 0 && (scoringMethod === "pounds" ? poundValueReady : bagValuesReady) && (
            <>
              {" "}
              · ~<span className="font-semibold text-zinc-100">{perAttendee.toLocaleString(undefined, { maximumFractionDigits: 1 })} pts</span> each across {candidates.length} attendee{candidates.length === 1 ? "" : "s"}
            </>
          )}
        </p>
        {reportClearBonusTotal > 0 && (
          <p className="text-[11px] font-semibold text-amber-400">
            🧹 Report clear bonus: +{reportClearBonusTotal.toLocaleString()} pts ({reportsCountedThisSubmit} report
            {reportsCountedThisSubmit === 1 ? "" : "s"} × {reportClearBonusPerReport} pts, including{" "}
            {persistedReportsClearedCount} already cleared), {totalPoints.toLocaleString()} pts base
            → {baseWithReportBonus.toLocaleString()} pts, before the volume bonus below
          </p>
        )}
        {baseWithReportBonus > 0 &&
          (scoringMethod === "pounds" ? poundValueReady : bagValuesReady) &&
          (volumeBonusTiers > 0 ? (
            <p className="text-[11px] font-semibold text-amber-400">
              🎉 Volume bonus: +{Math.round((volumeBonusMultiplier - 1) * 100)}% ({volumeBonusTiers} tier
              {volumeBonusTiers === 1 ? "" : "s"}), {baseWithReportBonus.toLocaleString()} pts →{" "}
              {grandTotalPoints.toLocaleString()} pts
            </p>
          ) : (
            <p className="text-[11px] text-zinc-500">
              {Math.max(0, tierPoints - baseWithReportBonus).toLocaleString()} more points&apos; worth to unlock a
              volume bonus
            </p>
          ))}
        {candidates.length === 0 && (
          <button
            onClick={() => setEmptyPoolOpen((v) => !v)}
            className="w-full text-left text-xs text-amber-400/90"
          >
            {emptyPoolOpen ? (
              <>
                No eligible attendees in the {pool === "checked_in" ? "checked-in" : "everyone going"} pool:
                everyone in it already has a contribution for this event. Submitting won&apos;t credit
                anyone. <span className="underline">Show less</span>
              </>
            ) : (
              <>
                No eligible attendees right now. <span className="underline">Read more</span>
              </>
            )}
          </button>
        )}
      </div>

      <div>
        <button
          onClick={() => setLogsOpen((v) => !v)}
          className="inline-flex items-center justify-center min-h-11 px-4 rounded-full bg-zinc-800 hover:bg-zinc-700 text-sm font-semibold text-zinc-200 active:scale-[0.97] transition-[background-color,transform] duration-150"
        >
          {logsOpen ? "Hide" : "Show"} log history{logs.length > 0 ? ` (${logs.length})` : ""}
        </button>
        {logsOpen &&
          (logs.length === 0 ? (
            <p className="text-xs text-zinc-600 mt-1.5">No team totals logged yet.</p>
          ) : (
            <div className="mt-1.5 space-y-1.5">
              {logs.map((log, i) => {
                const isCurrent = i === 0;
                return (
                  <div
                    key={log.id}
                    className={`flex items-center justify-between gap-2 text-xs border rounded-lg px-2.5 py-1.5 ${
                      isCurrent ? "border-zinc-800" : "border-zinc-900 opacity-60"
                    }`}
                  >
                    <div>
                      <div className="mb-0.5">
                        {isCurrent ? (
                          <span className="text-emerald-400 font-medium">Current</span>
                        ) : (
                          <span className="text-zinc-600">Overridden, no longer credited</span>
                        )}
                      </div>
                      <span className={isCurrent ? "text-zinc-300" : "text-zinc-500 line-through"}>
                        {log.small_bags ?? 0} small, {log.large_bags ?? 0} large
                        {log.pounds ? `, ${log.pounds} lbs` : ""}
                      </span>
                      <span className="text-zinc-600"> · </span>
                      <span className="text-zinc-500">
                        by {log.scoring_method === "pounds" ? "pounds" : "bags"}
                      </span>
                      <span className="text-zinc-600"> · </span>
                      <span className={isCurrent ? "text-emerald-400" : "text-zinc-500"}>
                        {log.total_value.toLocaleString()} pts
                      </span>
                      <span className="text-zinc-600"> · </span>
                      <span className="text-zinc-500">
                        credited {log.credited_count} attendee{log.credited_count === 1 ? "" : "s"}
                      </span>
                    </div>
                    <div className="text-zinc-600 text-right shrink-0">
                      <div>{log.organizer_name}</div>
                      <div>{new Date(log.created_at).toLocaleString()}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
      </div>

      <button
        onClick={() => setAdvancedOpen((v) => !v)}
        className="inline-flex items-center justify-center min-h-11 px-4 rounded-full bg-zinc-800 hover:bg-zinc-700 text-sm font-semibold text-zinc-200 active:scale-[0.97] transition-[background-color,transform] duration-150"
      >
        {advancedOpen ? "Hide advanced options" : "Advanced options"}
      </button>
      {advancedOpen && (
        <div className="border-t border-zinc-800 pt-2 space-y-2">
          <p className="text-[11px] text-zinc-600">
            Override individual point values instead of an equal split. Leave blank for an equal share.
          </p>
          <div className="flex items-center gap-2">
            <input
              type="number"
              min={0}
              placeholder={`e.g. ${perAttendee}`}
              value={applyAllValue}
              onChange={(e) => setApplyAllValue(e.target.value)}
              className="w-24 bg-zinc-900 border border-zinc-700 rounded-xl px-2 py-1 text-zinc-100 text-xs focus:outline-none focus:border-zinc-500"
            />
            <button
              onClick={applyToAll}
              disabled={applyAllValue.trim() === ""}
              className="disabled:opacity-40 inline-flex items-center justify-center min-h-11 px-4 rounded-full bg-zinc-800 hover:bg-zinc-700 text-sm font-semibold text-emerald-300 active:scale-[0.97] transition-[background-color,transform] duration-150"
            >
              Apply to all
            </button>
            <button onClick={clearAll} className="inline-flex items-center justify-center min-h-11 px-4 rounded-full bg-zinc-800 hover:bg-zinc-700 text-sm font-semibold text-zinc-200 active:scale-[0.97] transition-[background-color,transform] duration-150">
              Clear (use auto split)
            </button>
          </div>

          <button
            onClick={() => setOverrideListOpen((v) => !v)}
            className="inline-flex items-center justify-center min-h-11 px-4 rounded-full bg-zinc-800 hover:bg-zinc-700 text-sm font-semibold text-zinc-200 active:scale-[0.97] transition-[background-color,transform] duration-150"
          >
            {overrideListOpen
              ? "Hide individual values"
              : `Show individual values (${candidates.length} attendee${candidates.length === 1 ? "" : "s"})`}
          </button>

          {overrideListOpen &&
            (candidates.length === 0 ? (
              <p className="text-xs text-zinc-600">No eligible attendees for the selected pool.</p>
            ) : (
              <div className="space-y-1.5">
                {candidates.map((r) => (
                  <div key={r.user_id} className="flex items-center justify-between gap-2">
                    <span className="text-xs text-zinc-400">
                      {r.display_name ?? r.username ?? "Unknown"}
                    </span>
                    <input
                      type="number"
                      min={0}
                      placeholder={String(perAttendee)}
                      value={overrides[r.user_id] ?? ""}
                      onChange={(e) => setOverrides((prev) => ({ ...prev, [r.user_id]: e.target.value }))}
                      className="w-20 bg-zinc-900 border border-zinc-700 rounded-xl px-2 py-1 text-zinc-100 text-xs focus:outline-none focus:border-zinc-500"
                    />
                  </div>
                ))}
              </div>
            ))}
        </div>
      )}

      {error && <p className="text-red-400 text-xs">{error}</p>}
      {result && <p className="text-emerald-400 text-xs">{result}</p>}

      <button
        onClick={submit}
        disabled={loading || hasNegative || candidates.length === 0 || scoringMismatch}
        className="w-full mt-3 px-3 py-2 text-sm font-medium bg-zinc-100 hover:bg-white active:bg-white active:scale-[0.97] disabled:active:scale-100 disabled:opacity-40 text-zinc-900 rounded-full transition-[background-color,transform] duration-150 touch-manipulation"
      >
        {loading
          ? "Logging…"
          : candidates.length === 0
          ? "No eligible attendees"
          : scoringMismatch
          ? "Fix scoring method above"
          : "Log team total"}
      </button>
    </div>
  );
}

function OrganizerRoleButton({
  cleanupId,
  organizerUserId,
  targetUserId,
  isOrganizer,
  onChanged,
  onError,
}: {
  cleanupId: string;
  organizerUserId: string;
  targetUserId: string;
  isOrganizer: boolean;
  onChanged: () => Promise<void>;
  onError: (message: string) => void;
}) {
  const [loading, setLoading] = useState(false);

  const toggle = async () => {
    setLoading(true);
    try {
      if (isOrganizer) {
        await demoteOrganizer({ cleanupId, organizerUserId, targetUserId });
      } else {
        await promoteOrganizer({ cleanupId, organizerUserId, targetUserId });
      }
      await onChanged();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to update organizer");
    } finally {
      setLoading(false);
    }
  };

  return (
    <button
      onClick={toggle}
      disabled={loading}
      className="shrink-0 disabled:opacity-40 inline-flex items-center justify-center min-h-11 px-4 rounded-full bg-zinc-800 hover:bg-zinc-700 text-sm font-semibold text-zinc-200 active:scale-[0.97] transition-[background-color,transform] duration-150"
    >
      {loading ? "…" : isOrganizer ? "Remove organizer" : "Make organizer"}
    </button>
  );
}

function PlannedRouteBadge({ route }: { route: PlannedRoute | undefined }) {
  if (!route) return null;
  return (
    <span className="flex items-center gap-1 text-[10px] font-semibold text-zinc-300 bg-zinc-800 rounded px-1.5 py-0.5 shrink-0 max-w-24">
      <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: route.color }} aria-hidden />
      <span className="truncate">{route.name}</span>
    </span>
  );
}
