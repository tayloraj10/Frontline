"use client";

import ActiveWork from "@/components/marketplace/ActiveWork";
import { useState, useEffect, useMemo, useRef } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import CampaignMapWrapper, { type ClaimLabel } from "@/components/map/CampaignMapWrapper";
import type { MapBusiness, MapCleanupEvent } from "@/components/map/CampaignMap";
import ContributionPanel from "@/components/contributions/ContributionPanel";
import CreateTimedEventButton from "@/components/events/CreateTimedEventButton";
import AdminDialog from "@/components/map/AdminDialog";
import BottomSheet from "@/components/ui/BottomSheet";
import { MapBackButton, MapOverflowMenu } from "@/components/map/MapChrome";
import { CAMPAIGN_TYPE_CONFIG } from "@/config/campaigns";
import ConfirmModal from "@/components/ui/ConfirmModal";
import MapChecklist from "@/components/onboarding/MapChecklist";
import type { ChecklistAction } from "@/lib/onboardingChecklist";
import type { SelectedArea } from "@/app/admin/EventAreaMapPicker";
import { createClient } from "@/lib/supabase/client";
import type { Database } from "@/types/database";
import { listCampaignCleanupRoutes, type CampaignCleanupRoute, type RouteLineString } from "@/lib/cleanupRoutes";
import { listTeamEvents, getTeamEvent, teamEventPhase, TEAM_EVENT_PREVIEW_DAYS, type TeamEventDetail } from "@/lib/teamEvents";
import EventsChip, { type FeaturedTeamEvent } from "@/components/map/EventsChip";
import { useGameSettings } from "@/lib/gameSettings";
import { formatPoints } from "@/lib/formatPoints";
import {
  MAP_ROW_CLASS,
  fetchActivityLocations,
  mapRowProps,
  useActivityLocations,
  type ActivityFocus,
  type ActivityLocation,
} from "@/lib/activityLocations";
import Avatar from "@/components/ui/Avatar";
import PlusFlair from "@/components/billing/PlusFlair";
import RankBadge from "@/components/ui/RankBadge";
import { computeRanks } from "@/lib/ranking";
import { cn } from "@/lib/cn";

type Campaign = Database["public"]["Tables"]["campaigns"]["Row"];
type TerritoryClaim = Database["public"]["Tables"]["territory_claims"]["Row"];
type CampaignEvent = Database["public"]["Tables"]["campaign_events"]["Row"];
type Contribution = Database["public"]["Tables"]["contributions"]["Row"];

// Admin gear button on the map is redundant for now; the dialog stays mounted.
const SHOW_ADMIN_GEAR = false;

function displayStatValue(n: number): string {
  return n.toLocaleString();
}

/** Condensed chip stat: shortens from 10,000 up so the map chip row stays on screen. */
function compactStatValue(n: number): string {
  return n < 10_000 ? displayStatValue(n) : n.toLocaleString("en-US", { notation: "compact", maximumFractionDigits: 1 });
}

function StatBarItem({
  label,
  value,
  highlight,
  hiddenOnMobile,
}: {
  label: string;
  value: string | number;
  highlight?: boolean;
  hiddenOnMobile?: boolean;
}) {
  return (
    <div className={`${hiddenOnMobile ? "hidden sm:flex" : "flex"} items-baseline gap-1 sm:gap-1.5 shrink-0`}>
      <span className={`text-sm font-bold tabular-nums ${highlight ? "text-red-400" : "text-zinc-100"}`}>
        {value}
      </span>
      <span className="text-xs text-zinc-500">{label}</span>
    </div>
  );
}

export function CampaignStatBar({
  campaignId,
  campaignType,
  eventsCount,
  initialTotalBags,
  initialTractsCount,
  initialContributionCount,
  initialSmallBags,
  initialLargeBags,
  initialPounds,
  variant = "bar",
  alwaysExpanded,
  onChipClick,
}: {
  variant?: "bar" | "chip";
  /** For a chip that is not in a row sized by useFitChips. */
  alwaysExpanded?: boolean;
  onChipClick?: () => void;
  campaignId: string;
  campaignType: string | null;
  eventsCount: number;
  initialTotalBags: number;
  initialTractsCount: number;
  initialContributionCount: number;
  initialSmallBags?: number;
  initialLargeBags?: number;
  initialPounds?: number;
}) {
  const [totalBags, setTotalBags] = useState(initialTotalBags);
  const [tractsCount, setTractsCount] = useState(initialTractsCount);
  const [contributionCount, setContributionCount] = useState(initialContributionCount);
  const [smallBags, setSmallBags] = useState(initialSmallBags ?? 0);
  const [largeBags, setLargeBags] = useState(initialLargeBags ?? 0);
  const [pounds, setPounds] = useState(initialPounds ?? 0);
  const [showBagBreakdown, setShowBagBreakdown] = useState(false);

  useEffect(() => {
    const supabase = createClient();

    const refreshBagMetrics = () => {
      supabase
        .from("cleanups")
        .select("metrics_small_bags, metrics_large_bags, metrics_pounds")
        .eq("campaign_id", campaignId)
        .then(({ data }) => {
          const totals = (data ?? []).reduce(
            (acc, c: { metrics_small_bags: number | null; metrics_large_bags: number | null; metrics_pounds: number | null }) => {
              acc.small += c.metrics_small_bags ?? 0;
              acc.large += c.metrics_large_bags ?? 0;
              acc.pounds += c.metrics_pounds ?? 0;
              return acc;
            },
            { small: 0, large: 0, pounds: 0 },
          );
          setSmallBags(totals.small);
          setLargeBags(totals.large);
          setPounds(totals.pounds);
        });
    };

    const channel = supabase
      .channel(`stat-bar:${campaignId}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "contributions", filter: `campaign_id=eq.${campaignId}` },
        (payload) => {
          const contribution = payload.new as Contribution;
          setTotalBags((prev) => prev + (contribution?.value ?? 0));
          setContributionCount((prev) => prev + 1);
        },
      )
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "territory_claims", filter: `campaign_id=eq.${campaignId}` },
        () => {
          setTractsCount((prev) => prev + 1);
        },
      )
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "cleanups", filter: `campaign_id=eq.${campaignId}` },
        refreshBagMetrics,
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "cleanups", filter: `campaign_id=eq.${campaignId}` },
        refreshBagMetrics,
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [campaignId]);

  const isTerritory =
    campaignType !== "collage" && campaignType !== "choropleth" && campaignType !== "heatmap" && campaignType !== "hex_bloom";
  const totalBagCount = smallBags + largeBags;

  if (variant === "chip") {
    const stats: [number, string][] =
      campaignType === "collage" ? [[contributionCount, "photos"]]
      : campaignType === "choropleth" ? [[totalBags, "registrations"], [tractsCount, "states"]]
      : campaignType === "heatmap" ? [[contributionCount, "unfollows"]]
      : campaignType === "hex_bloom" ? [[totalBags, "bloom"], [tractsCount, "hexes"]]
      : [
          [totalBagCount, "bags"],
          ...(pounds > 0 ? [[Math.round(pounds), "lb"] as [number, string]] : []),
          [contributionCount, "cleanups"],
        ];
    const tones = [
      { dot: "bg-emerald-400", label: "text-emerald-300" },
      { dot: "bg-sky-400", label: "text-sky-300" },
      { dot: "bg-violet-400", label: "text-violet-300" },
    ];
    return (
      <button
        type="button"
        data-fit
        data-expanded={alwaysExpanded || undefined}
        onClick={onChipClick}
        aria-label="Open stats"
        className="group inline-flex min-w-0 items-stretch overflow-hidden h-12 sm:h-14 sm:shrink-0 px-1 data-expanded:pr-2 rounded-2xl bg-zinc-950/95 backdrop-blur-md shadow-elevation-3 border border-zinc-800 hover:border-zinc-600 text-zinc-100 tabular-nums transition-[border-color,transform] duration-150 active:scale-[0.97] touch-manipulation"
      >
        {stats.map(([value, label], i) => (
          <span key={label} className={`flex min-w-0 flex-col items-center justify-center px-1.5 group-data-expanded:px-2.5 sm:group-data-expanded:px-4 leading-none ${i > 0 ? "border-l border-zinc-800" : ""}`}>
            <span className="text-[15px] sm:text-xl font-black tracking-tight text-zinc-50">
              <span className="group-data-expanded:hidden">{compactStatValue(value)}</span>
              <span className="hidden group-data-expanded:inline">{displayStatValue(value)}</span>
            </span>
            <span className={`mt-1 flex max-w-full items-center gap-1 text-[8px] sm:text-[10px] font-bold uppercase tracking-[0.08em] sm:tracking-[0.14em] ${tones[i % 3].label}`}>
              <span aria-hidden="true" className={`hidden group-data-expanded:block h-1.5 w-1.5 rounded-full ${tones[i % 3].dot}`} />
              <span className="truncate">{label}</span>
            </span>
          </span>
        ))}
        <span className="hidden group-data-expanded:grid my-auto ml-1 place-items-center w-6 h-6 sm:w-7 sm:h-7 shrink-0 rounded-full bg-zinc-800 text-emerald-400 transition-colors group-hover:bg-zinc-700" aria-hidden="true">
          <svg className="w-3 h-3" viewBox="0 0 12 12" fill="none">
            <path d="M4 2l4 4-4 4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
      </button>
    );
  }

  return (
    <div className="border-b border-zinc-800/60 bg-zinc-950/60 shadow-elevation-1">
      <div className="px-3 sm:px-5 py-2 flex items-center gap-x-2.5 sm:gap-x-6 overflow-x-auto">
        {campaignType === "collage" ? (
          <StatBarItem label="Photos submitted" value={displayStatValue(contributionCount)} />
        ) : campaignType === "choropleth" ? (
          <>
            <StatBarItem label="Total registrations" value={displayStatValue(totalBags)} />
            <StatBarItem label="States active" value={tractsCount} />
            <StatBarItem label="Contributions" value={displayStatValue(contributionCount)} />
          </>
        ) : campaignType === "heatmap" ? (
          <StatBarItem label="Unfollows logged" value={displayStatValue(contributionCount)} />
        ) : campaignType === "hex_bloom" ? (
          <>
            <StatBarItem label="World Bloom Score" value={displayStatValue(totalBags)} />
            <StatBarItem label="Hexes bloomed" value={tractsCount} />
            <StatBarItem label="Actions logged" value={displayStatValue(contributionCount)} />
          </>
        ) : (
          <>
            <StatBarItem label="Zip codes cleaned" value={tractsCount} />
            <button
              type="button"
              onClick={() => setShowBagBreakdown((v) => !v)}
              className="relative flex items-baseline gap-1 sm:gap-1.5 shrink-0 rounded-lg sm:pointer-events-none active:bg-zinc-800/60 active:scale-[0.97] sm:active:bg-transparent sm:active:scale-100 transition-[background-color,transform] duration-150 before:content-[''] before:absolute before:-inset-y-2.5 before:-inset-x-1.5 sm:before:content-none"
            >
              <span className="text-sm font-bold tabular-nums text-zinc-100">{displayStatValue(totalBagCount)}</span>
              <span className="text-xs text-zinc-500 flex items-center gap-0.5">
                Total bags
                <svg
                  className={`sm:hidden w-3.5 h-3.5 text-zinc-500 transition-transform ${showBagBreakdown ? "rotate-180" : ""}`}
                  viewBox="0 0 12 12"
                  fill="none"
                >
                  <path d="M2 4l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </span>
            </button>
            <StatBarItem label="Small bags" value={displayStatValue(smallBags)} hiddenOnMobile />
            <StatBarItem label="Large bags" value={displayStatValue(largeBags)} hiddenOnMobile />
            {pounds > 0 && (
              <StatBarItem label="Pounds" value={displayStatValue(Math.round(pounds))} hiddenOnMobile />
            )}
            <StatBarItem label="Contributions" value={displayStatValue(contributionCount)} />
          </>
        )}
        {eventsCount > 0 && (
          <div className="flex items-center gap-1 shrink-0 px-2 py-0.5 rounded-full bg-red-500/15 border border-red-500/25 shadow-[0_0_10px_rgba(248,113,113,0.25)]">
            <span className="text-sm font-bold tabular-nums text-red-400">{eventsCount}</span>
            <span className="text-xs text-red-400/80">Hotspots</span>
          </div>
        )}
      </div>
      {isTerritory && showBagBreakdown && (
        <div className="px-4 pb-2 sm:hidden flex justify-center">
          <div className="flex items-center gap-x-4 max-w-full overflow-x-auto rounded-md border border-zinc-800 bg-zinc-900/70 px-3 py-1.5 shadow-elevation-2">
            <StatBarItem label="Small bags" value={displayStatValue(smallBags)} />
            <StatBarItem label="Large bags" value={displayStatValue(largeBags)} />
            {pounds > 0 && <StatBarItem label="Pounds" value={displayStatValue(Math.round(pounds))} />}
          </div>
        </div>
      )}
    </div>
  );
}

export interface ProblemReportMapData {
  id: string;
  geo_unit_id: string | null;
  severity: string;
  reported_at: string;
  photo_url: string | null;
  latitude: number;
  longitude: number;
  unit_type: string | null;
  status: string;
  claimed_by_user_id: string | null;
  claim_before_deadline_at: string | null;
  claim_after_deadline_at: string | null;
  flag_count: number;
  reported_by_name: string | null;
}

export interface ProblemReports {
  reports: ProblemReportMapData[];
  counts_by_geo_unit: Record<string, number>;
  threshold: number | null;
  flag_auto_hide_threshold: number;
}

interface Coords {
  latitude: number;
  longitude: number;
}

// Mirrors the cleanup_event_grace_minutes_before/_after and cleanup_event_proximity_meters
// game_settings rows consumed server-side in backend/app/api/routes/cleanup_events.py — the
// client-side geofence prompt uses the same thresholds as the server-side check-in validation
// so the prompt and the actual check-in window agree. These constants are fallbacks only, used
// until the live values load via useGameSettings below; the DB rows are the source of truth.
const CLEANUP_EVENT_PROXIMITY_METERS_FALLBACK = 150.0;
const CLEANUP_EVENT_GRACE_MINUTES_BEFORE_FALLBACK = 30;
const CLEANUP_EVENT_GRACE_MINUTES_AFTER_FALLBACK = 120;
const EARTH_RADIUS_METERS = 6371000;

function distanceMeters(a: Coords, b: { lat: number; lng: number }): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.latitude);
  const dLng = toRad(b.lng - a.longitude);
  const lat1 = toRad(a.latitude);
  const lat2 = toRad(b.lat);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.sqrt(h));
}

function isWithinCleanupEventWindow(
  event: MapCleanupEvent,
  now: Date,
  graceMinutesBefore: number,
  graceMinutesAfter: number,
): boolean {
  if (!event.scheduled_start) return false;
  const start = new Date(event.scheduled_start);
  const windowStart = new Date(start.getTime() - graceMinutesBefore * 60000);
  const endBase = event.scheduled_end ? new Date(event.scheduled_end) : start;
  const windowEnd = new Date(endBase.getTime() + graceMinutesAfter * 60000);
  return now >= windowStart && now <= windowEnd;
}

export interface LeaderboardEntry {
  entity_id: string;
  name: string;
  total_value: number;
  contribution_count: number;
  tracts_claimed: number;
  territory_types?: string[];
  small_bags?: number;
  large_bags?: number;
  pounds?: number;
  username?: string | null;
  avatar_url?: string | null;
  slug?: string | null;
  is_plus?: boolean;
}

export interface ActivityItem {
  id: string;
  user_id: string | null;
  actorName: string;
  actorUsername: string | null;
  actorAvatarUrl?: string | null;
  groupName: string | null;
  groupSlug: string | null;
  groupImageUrl?: string | null;
  value: number | null;
  notes: string | null;
  submitted_at: string;
  small_bags?: number | null;
  large_bags?: number | null;
  pounds?: number | null;
}

interface Props {
  campaign: Campaign;
  claims: TerritoryClaim[];
  activeEvents: CampaignEvent[];
  claimLabels: Record<string, ClaimLabel>;
  userId: string | null;
  isAdmin?: boolean;
  userDisplayName: string | null;
  userUsername: string | null;
  userGroups: { id: string; name: string; image_url?: string | null }[];
  leaderboard: { users: LeaderboardEntry[]; groups: LeaderboardEntry[]; uniqueContributors: number };
  activity: ActivityItem[];
  unit: string;
  problemReports?: ProblemReports | null;
  eventCentroids?: Record<string, { lat: number; lng: number }>;
  eventGeoUnitIds?: Record<string, string[]>;
  partnerBusinesses?: MapBusiness[];
  cleanupEvents?: MapCleanupEvent[];
  focusCoords?: { latitude: number; longitude: number; zoom?: number } | null;
  focusEventId?: string | null;
  focusActivityId?: string | null;
  focusReportId?: string | null;
  /** From ?action=, used by onboarding checklist deep links. */
  initialAction?: ChecklistAction | null;
  bagMetrics?: { small: number; large: number; pounds: number };
  contributionCount?: number;
  totalBags?: number;
  tractsCount?: number;
}

interface NewContribution {
  id?: string | null;
  lat: number;
  lng: number;
  value: number;
  photoUrl?: string;
  isGroupEvent?: boolean;
  key: number;
}

interface RemovedContribution {
  id: string;
  key: number;
}

interface NewReport {
  id: string;
  lat: number;
  lng: number;
  severity: string;
  photoUrl?: string;
  key: number;
}

interface RemovedReport {
  id: string;
  key: number;
}

function timeAgo(dateStr: string) {
  const diff = Date.now() - new Date(dateStr).getTime();
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(dateStr).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function EntityLink({
  name,
  href,
  avatarUrl,
}: {
  name: string;
  href: string | null;
  avatarUrl?: string | null;
}) {
  const inner = (
    <>
      <Avatar avatarUrl={avatarUrl} name={name || "?"} size="sm" />
      <span className="min-w-0 truncate text-sm font-bold text-zinc-100">{name}</span>
    </>
  );
  const cls = "flex min-w-0 items-center gap-2";
  return href ? (
    <Link href={href} className={`${cls} hover:text-white transition-colors duration-150`}>{inner}</Link>
  ) : (
    <div className={cls}>{inner}</div>
  );
}

function entityHref(e: LeaderboardEntry, variant: "user" | "group"): string | null {
  return variant === "user" && e.username ? `/users/${encodeURIComponent(e.username)}`
    : variant === "group" && e.slug ? `/groups/${e.slug}`
    : null;
}

function AvgPerBag({ pounds, bags }: { pounds: number; bags: number }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="text-right">
        <p className="text-[10px] font-bold uppercase tracking-widest text-zinc-500">Avg per bag</p>
        <div className="mt-1 flex items-center justify-end gap-0.5">
          <p className="text-lg font-black leading-none text-zinc-50 tabular-nums">
            ~{Math.round(pounds / bags)} <span className="text-xs font-bold text-zinc-500">lb</span>
          </p>
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-label="How is this calculated?"
            aria-expanded={open}
            title="Estimated: total reported weight divided by total bags"
            className="-my-2 -mr-2 flex h-8 w-8 items-center justify-center rounded-full text-zinc-500 hover:text-zinc-200 active:text-zinc-200 transition-colors duration-150 touch-manipulation"
          >
            <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
              <circle cx="10" cy="10" r="7.5" />
              <path d="M10 9v4.5M10 6.5v.01" strokeLinecap="round" />
            </svg>
          </button>
        </div>
      </div>
      {open && (
        <p className="mt-2 basis-full border-t border-zinc-800 pt-2 text-[11px] leading-snug text-zinc-400">
          This is an estimate, not a measurement. It is the total weight people reported divided by the number of bags logged, so individual bags will vary.
        </p>
      )}
    </>
  );
}

function LeaderboardRow({
  entry,
  rank,
  unit,
  campaignType,
  variant,
  maxValue,
}: {
  entry: LeaderboardEntry;
  rank: number;
  unit: string;
  campaignType: string;
  variant: "user" | "group";
  maxValue: number;
}) {
  const claimedLabel =
    campaignType === "territory" ? territoryClaimedLabel(entry.territory_types) :
    campaignType === "choropleth" ? "states" :
    null;
  const breakdownParts = bagBreakdownParts(entry);
  const href = entityHref(entry, variant);
  const avatarNode = (
    <Avatar avatarUrl={entry.avatar_url} name={entry.name || "?"} size="md" />
  );
  const nameCls = "block text-sm font-bold text-zinc-50 break-words";

  return (
    <li className="flex items-center gap-3 py-3">
      <RankBadge rank={rank} />
      {href ? <Link href={href} className="shrink-0">{avatarNode}</Link> : avatarNode}
      <div className="flex-1 min-w-0">
        {href ? (
          <Link href={href} className={`${nameCls} hover:text-white active:text-white transition-colors duration-150`}>
            {entry.name}
            <PlusFlair isPlus={entry.is_plus} />
          </Link>
        ) : (
          <span className={nameCls}>
            {entry.name}
            {variant === "group" && <PlusFlair isPlus={entry.is_plus} />}
          </span>
        )}
        {breakdownParts.length > 0 && (
          <p className="mt-0.5 text-[11px] text-zinc-400 tabular-nums">{breakdownParts.join(" · ")}</p>
        )}
        {claimedLabel && (
          <p className="mt-0.5 text-[11px] text-zinc-400">{entry.tracts_claimed} {claimedLabel}</p>
        )}
        {maxValue > 0 && (
          <div className="mt-2 h-1 overflow-hidden rounded-full bg-zinc-800" aria-hidden="true">
            <div
              className={`h-full rounded-full ${rank === 1 ? "bg-emerald-400" : "bg-emerald-700"}`}
              style={{ width: `${Math.max(3, Math.round((entry.total_value / maxValue) * 100))}%` }}
            />
          </div>
        )}
      </div>
      <div className="text-right shrink-0">
        <div className="text-base font-black leading-none tabular-nums text-zinc-50">
          {formatPoints(entry.total_value)}
        </div>
        <div className="mt-1 text-[10px] font-bold uppercase tracking-widest text-zinc-500">{unit}</div>
      </div>
    </li>
  );
}

function territoryClaimedLabel(territoryTypes: string[] | null | undefined): string {
  const units = new Set(territoryTypes ?? []);
  if (units.size === 1 && units.has("zip")) return "zip codes";
  if (units.size === 1 && units.has("uk_postcode_district")) return "postcodes";
  return "areas";
}

function bagBreakdownParts(entry: { small_bags?: number | null; large_bags?: number | null; pounds?: number | null }): string[] {
  const parts: string[] = [];
  if (entry.small_bags) parts.push(`${entry.small_bags.toLocaleString()} small bag${entry.small_bags !== 1 ? "s" : ""}`);
  if (entry.large_bags) parts.push(`${entry.large_bags.toLocaleString()} large bag${entry.large_bags !== 1 ? "s" : ""}`);
  if (entry.pounds) parts.push(`${Math.round(entry.pounds).toLocaleString()} lbs`);
  return parts;
}

function LeaderboardPanel({
  users,
  groups,
  unit,
  campaignType,
}: {
  users: LeaderboardEntry[];
  groups: LeaderboardEntry[];
  unit: string;
  campaignType: string;
}) {
  const [view, setView] = useState<"users" | "groups">("users");
  const tabs: { key: "users" | "groups"; label: string; count: number; on: string; badge: string }[] = [
    { key: "users", label: "Individuals", count: users.length, on: "bg-zinc-100 text-zinc-900", badge: "bg-zinc-900/10 text-zinc-900" },
    { key: "groups", label: "Groups", count: groups.length, on: "bg-zinc-100 text-zinc-900", badge: "bg-zinc-900/10 text-zinc-900" },
  ];
  const entries = view === "users" ? users : groups;
  const ranks = computeRanks(entries, (entry) => entry.total_value);
  const maxValue = entries.reduce((m, e) => Math.max(m, e.total_value), 0);
  return (
    <div className="px-4 py-3">
      <div role="tablist" aria-label="Leaderboard view" className="mb-1 grid grid-cols-2 gap-1 rounded-full border border-zinc-800 bg-zinc-950 p-1">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={view === t.key}
            onClick={() => setView(t.key)}
            className={`flex h-10 items-center justify-center gap-1.5 rounded-full text-xs font-extrabold transition-[background-color,color,transform] active:scale-[0.97] touch-manipulation ${
              view === t.key ? t.on : "text-zinc-400 hover:text-zinc-100"
            }`}
          >
            {t.label}
            <span className={`rounded-full px-1.5 text-[10px] tabular-nums ${view === t.key ? t.badge : "bg-zinc-800 text-zinc-400"}`}>{t.count}</span>
          </button>
        ))}
      </div>
      {entries.length === 0 ? (
        <div className="px-4 py-8 text-center text-xs text-zinc-400">
          {view === "users" ? "No individual contributions yet." : "No group contributions yet."}
        </div>
      ) : (
        <ul className="divide-y divide-zinc-800">
          {entries.map((entry, i) => (
            <LeaderboardRow key={entry.entity_id} entry={entry} rank={ranks[i]} unit={unit} campaignType={campaignType} variant={view === "users" ? "user" : "group"} maxValue={maxValue} />
          ))}
        </ul>
      )}
    </div>
  );
}

function daysSince(dateStr: string): number {
  return Math.max(1, Math.floor((Date.now() - new Date(dateStr).getTime()) / 86_400_000));
}

function StatsPanel({
  claims,
  leaderboard,
  campaignType,
  unit,
  eventCount,
  startsAt,
  userId,
  contributionCount,
  bagMetrics,
}: {
  claims: TerritoryClaim[];
  leaderboard: { users: LeaderboardEntry[]; groups: LeaderboardEntry[]; uniqueContributors: number };
  campaignType: string;
  unit: string;
  eventCount: number;
  startsAt: string | null;
  userId: string | null;
  contributionCount: number;
  bagMetrics: { small: number; large: number; pounds: number };
}) {
  const totalValue = claims.reduce((s, c) => s + (c.total_value ?? 0), 0);
  const claimedLabel =
    campaignType === "territory" ? "Zip codes cleaned" :
    campaignType === "choropleth" ? "States active" :
    campaignType === "hex_bloom" ? "Hexes bloomed" :
    "Areas led";
  const contributorCount = leaderboard.uniqueContributors;
  const topUser = leaderboard.users[0];
  const topGroup = leaderboard.groups[0];
  const daysRunning = startsAt ? daysSince(startsAt) : null;
  const userRank = userId ? leaderboard.users.findIndex((u) => u.entity_id === userId) + 1 : 0;
  const isTerritory =
    campaignType !== "collage" && campaignType !== "choropleth" && campaignType !== "heatmap" && campaignType !== "hex_bloom";
  const totalBagCount = bagMetrics.small + bagMetrics.large;
  const shareTotal = leaderboard.users.reduce((sum, u) => sum + u.total_value, 0);

  const stats: { label: string; value: string }[] = [
    { label: "Total contributed", value: displayUnit(totalValue, unit) },
    { label: claimedLabel, value: claims.length.toLocaleString() },
    { label: "Contributions", value: contributionCount.toLocaleString() },
    { label: "Contributors", value: contributorCount.toLocaleString() },
    { label: "Active events", value: eventCount.toLocaleString() },
  ];
  if (daysRunning !== null) {
    stats.push({ label: "Days running", value: daysRunning.toLocaleString() });
  }

  const sectionLabel = "flex items-center gap-2 text-[11px] font-bold uppercase tracking-widest";
  const section = "border-t border-zinc-800 py-3 first:border-t-0";
  const row = "flex items-start justify-between gap-3 py-2.5";

  return (
    <div className="px-4 py-1">
      {isTerritory && totalBagCount > 0 && (
        <section className={section}>
          <p className={`${sectionLabel} text-emerald-400`}>
            <span aria-hidden="true" className="h-2 w-2 rounded-full bg-emerald-400" />
            Bags collected
          </p>
          <p className="mt-2 text-4xl font-black leading-none tracking-tight text-zinc-50 tabular-nums">
            {totalBagCount.toLocaleString()}
          </p>
          <div
            className="mt-4 flex h-3 gap-1"
            role="img"
            aria-label={`${bagMetrics.small} small bags, ${bagMetrics.large} large bags`}
          >
            {bagMetrics.small > 0 && <span className="rounded-full bg-emerald-500" style={{ flexGrow: bagMetrics.small }} />}
            {bagMetrics.large > 0 && <span className="rounded-full bg-sky-400" style={{ flexGrow: bagMetrics.large }} />}
          </div>
          <div className="mt-3 grid grid-cols-2 gap-3">
            {[
              { label: "Small", value: bagMetrics.small, dot: "bg-emerald-500" },
              { label: "Large", value: bagMetrics.large, dot: "bg-sky-400" },
            ].map((b) => (
              <div key={b.label} className="rounded-lg border border-zinc-800 bg-zinc-950/60 px-3 py-2">
                <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-widest text-zinc-500">
                  <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${b.dot}`} />{b.label}
                </p>
                <p className="mt-1 flex items-baseline gap-1.5">
                  <span className="text-lg font-black leading-none text-zinc-50 tabular-nums">{b.value.toLocaleString()}</span>
                  <span className="text-[11px] text-zinc-500 tabular-nums">{Math.round((b.value / totalBagCount) * 100)}%</span>
                </p>
              </div>
            ))}
          </div>
          {bagMetrics.pounds > 0 && (
            <div className="mt-2 flex flex-wrap items-center justify-between rounded-lg border border-zinc-800 bg-zinc-950/60 px-3 py-2">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-widest text-zinc-500">Total weight</p>
                <p className="mt-1 text-lg font-black leading-none text-zinc-50 tabular-nums">
                  {Math.round(bagMetrics.pounds).toLocaleString()} <span className="text-xs font-bold text-zinc-500">lb</span>
                </p>
              </div>
              <AvgPerBag pounds={bagMetrics.pounds} bags={totalBagCount} />
            </div>
          )}
        </section>
      )}

      <section className={section}>
        <p className={`${sectionLabel} text-sky-400`}>
          <span aria-hidden="true" className="h-2 w-2 rounded-full bg-sky-400" />
          Campaign
        </p>
        <dl className="mt-1 divide-y divide-zinc-800">
          {stats.map((s) => (
            <div key={s.label} className={`${row} items-center`}>
              <dt className="text-sm text-zinc-400">
                {s.label}
              </dt>
              <dd className="text-base font-black tabular-nums text-right text-zinc-50">{s.value}</dd>
            </div>
          ))}
        </dl>
      </section>

      {(topUser || topGroup) && (
        <section className={section}>
          <p className={`${sectionLabel} text-violet-400`}>
            <span aria-hidden="true" className="h-2 w-2 rounded-full bg-violet-400" />
            Leading the way
          </p>
          <ul className="mt-1 divide-y divide-zinc-800">
            {topUser && (
              <li className={row}>
                <EntityLink name={topUser.name} href={entityHref(topUser, "user")} avatarUrl={topUser.avatar_url} />
                <div className="text-right">
                  <div className="text-sm font-black text-zinc-50 tabular-nums">{displayUnit(topUser.total_value, unit)}</div>
                  {bagBreakdownParts(topUser).map((part) => (
                    <div key={part} className="text-[11px] text-zinc-500 tabular-nums">{part}</div>
                  ))}
                </div>
              </li>
            )}
            {topGroup && (
              <li className={row}>
                <EntityLink name={topGroup.name} href={entityHref(topGroup, "group")} avatarUrl={topGroup.avatar_url} />
                <div className="text-right">
                  <div className="text-sm font-black text-zinc-50 tabular-nums">{displayUnit(topGroup.total_value, unit)}</div>
                  {bagBreakdownParts(topGroup).map((part) => (
                    <div key={part} className="text-[11px] text-zinc-500 tabular-nums">{part}</div>
                  ))}
                </div>
              </li>
            )}
          </ul>
        </section>
      )}

      {leaderboard.users.length >= 2 && shareTotal > 0 && (
        <section className={section}>
          <p className={`${sectionLabel} text-violet-400`}>
            <span aria-hidden="true" className="h-2 w-2 rounded-full bg-violet-400" />
            Top contributors
          </p>
          <ul className="mt-3 space-y-3">
            {leaderboard.users.slice(0, 5).map((u, i) => {
              const pct = Math.round((u.total_value / shareTotal) * 100);
              return (
                <li key={u.entity_id}>
                  <div className="flex items-center justify-between gap-3">
                    <EntityLink name={u.name} href={entityHref(u, "user")} avatarUrl={u.avatar_url} />
                    <span className="shrink-0 text-xs font-extrabold text-zinc-50 tabular-nums">
                      {pct}% <span className="font-medium text-zinc-500">· {formatPoints(u.total_value)}</span>
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-zinc-800" aria-hidden="true">
                    <div className={`h-full rounded-full ${i === 0 ? "bg-violet-400" : "bg-violet-700"}`} style={{ width: `${Math.max(3, pct)}%` }} />
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {userRank > 0 && (
        <section className={`${section} flex items-center justify-between`}>
          <span className={`${sectionLabel} text-violet-400`}>
            <span aria-hidden="true" className="h-2 w-2 rounded-full bg-violet-400" />
            Your rank
          </span>
          <span className="text-2xl font-black leading-none text-zinc-50 tabular-nums">#{userRank}</span>
        </section>
      )}
    </div>
  );
}

function displayUnit(value: number, unit: string): string {
  if (value === 1) return `1 ${unit.replace(/s$/, "")}`;
  return `${formatPoints(value)} ${unit.endsWith("s") ? unit : unit + "s"}`;
}

function ActivityPanel({
  items,
  unit,
  emptyMessage = "No activity yet.",
  onDelete,
  deletingId,
  locations,
  onShowActivity,
}: {
  items: ActivityItem[];
  unit: string;
  emptyMessage?: string;
  onDelete?: (id: string) => void;
  deletingId?: string | null;
  locations: Map<string, ActivityLocation>;
  onShowActivity: (activity: ActivityLocation) => void;
}) {
  if (items.length === 0) {
    return (
      <div className="px-4 py-8 text-center text-xs text-zinc-400">{emptyMessage}</div>
    );
  }
  const DAY = 86_400_000;
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const days = Array.from({ length: 7 }, (_, i) => {
    const start = startOfToday.getTime() - (6 - i) * DAY;
    const count = items.filter((it) => {
      const t = new Date(it.submitted_at).getTime();
      return t >= start && t < start + DAY;
    }).length;
    return { label: new Date(start).toLocaleDateString("en-US", { weekday: "narrow" }), count };
  });
  const weekTotal = days.reduce((sum, d) => sum + d.count, 0);
  const maxDay = Math.max(1, ...days.map((d) => d.count));
  return (
    <>
    {weekTotal > 0 && (
      <div className="mx-4 mt-2 border-b border-zinc-800 py-3">
        <div className="flex items-center justify-between">
          <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-widest text-sky-400">
            <span aria-hidden="true" className="h-2 w-2 rounded-full bg-sky-400" />
            Last 7 days
          </p>
          <p className="text-xs text-zinc-400 tabular-nums"><span className="font-extrabold text-zinc-50">{weekTotal}</span> action{weekTotal !== 1 ? "s" : ""}</p>
        </div>
        <div className="mt-3 flex h-14 items-end gap-1.5" role="img" aria-label={`${weekTotal} actions in the last 7 days`}>
          {days.map((d, i) => (
            <div key={i} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
              <div
                className={`w-full rounded-sm ${d.count > 0 ? (i === 6 ? "bg-sky-400" : "bg-sky-700") : "bg-zinc-800"}`}
                style={{ height: d.count > 0 ? `${Math.max(12, (d.count / maxDay) * 100)}%` : "3px" }}
              />
            </div>
          ))}
        </div>
        <div className="mt-1 flex gap-1.5">
          {days.map((d, i) => (
            <span key={i} className="flex-1 text-center text-[10px] font-bold text-zinc-500">{d.label}</span>
          ))}
        </div>
      </div>
    )}
    <ul className="divide-y divide-zinc-800 px-4 py-1">
      {items.map((item) => {
        const breakdownParts: string[] = [];
        if (item.small_bags) breakdownParts.push(`${item.small_bags.toLocaleString()} small bag${item.small_bags !== 1 ? "s" : ""}`);
        if (item.large_bags) breakdownParts.push(`${item.large_bags.toLocaleString()} large bag${item.large_bags !== 1 ? "s" : ""}`);
        if (item.pounds) breakdownParts.push(`${Math.round(item.pounds).toLocaleString()} lbs`);

        const spot = locations.get(item.id);

        return (
          <li
            key={item.id}
            className={`flex items-start gap-3 py-3 ${spot ? MAP_ROW_CLASS : ""}`}
            {...(spot ? mapRowProps(() => onShowActivity(spot)) : {})}
          >
            <Avatar avatarUrl={item.actorAvatarUrl} name={item.actorName || "?"} username={item.actorUsername} size="md" />
            <div className="flex-1 min-w-0">
              <div className="flex items-start justify-between gap-2">
                {item.actorUsername ? (
                  <Link
                    href={`/users/${encodeURIComponent(item.actorUsername)}`}
                    className="text-sm font-bold text-zinc-50 hover:text-white active:text-white transition-colors duration-150 break-words"
                  >
                    {item.actorName}
                  </Link>
                ) : (
                  <span className="text-sm font-bold text-zinc-50 break-words">{item.actorName}</span>
                )}
                <span className="shrink-0 text-[11px] text-zinc-500">{timeAgo(item.submitted_at)}</span>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="text-xs font-extrabold text-zinc-50 tabular-nums">
                  {displayUnit(item.value ?? 1, unit)}
                </span>
                {breakdownParts.map((part) => (
                  <span key={part} className="text-xs text-zinc-400 tabular-nums">
                    {part}
                  </span>
                ))}
                {item.groupName && item.groupSlug && (
                  <Link
                    href={`/groups/${item.groupSlug}`}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-300 hover:text-zinc-50 active:text-zinc-50 transition-colors duration-150"
                  >
                    <Avatar avatarUrl={item.groupImageUrl} name={item.groupName} size="xs" />
                    {item.groupName}
                  </Link>
                )}
              </div>
              {item.notes && (
                <p className="mt-1.5 text-xs text-zinc-400 line-clamp-2">{item.notes}</p>
              )}
            </div>
            {onDelete && (
              <button
                onClick={() => onDelete(item.id)}
                disabled={deletingId === item.id}
                aria-label="Delete contribution"
                title="Delete contribution"
                className="w-8 h-8 shrink-0 flex items-center justify-center rounded-full text-zinc-500 border border-transparent hover:text-red-400 hover:bg-red-950/30 hover:border-red-900/60 active:text-red-400 active:bg-red-950/30 active:border-red-900/60 transition-colors duration-150 disabled:opacity-40 touch-manipulation"
              >
                {deletingId === item.id ? (
                  <span className="text-[10px] text-zinc-500">…</span>
                ) : (
                  <svg className="w-3.5 h-3.5" viewBox="0 0 16 16" fill="currentColor">
                    <path d="M6.5 1h3a.5.5 0 0 1 .5.5v1H6v-1a.5.5 0 0 1 .5-.5ZM11 2.5v-1A1.5 1.5 0 0 0 9.5 0h-3A1.5 1.5 0 0 0 5 1.5v1H1.5a.5.5 0 0 0 0 1h.538l.853 10.66A2 2 0 0 0 4.885 16h6.23a2 2 0 0 0 1.994-1.84l.853-10.66h.538a.5.5 0 0 0 0-1H11Z" />
                  </svg>
                )}
              </button>
            )}
          </li>
        );
      })}
    </ul>
    </>
  );
}

type PanelKey = "leaderboard" | "activity" | "mine" | "stats";

function PanelTabs({
  openPanel,
  onSelect,
  userId,
  onClose,
}: {
  openPanel: PanelKey;
  onSelect: (panel: PanelKey) => void;
  userId: string | null;
  onClose?: () => void;
}) {
  const tabs: { key: PanelKey; label: string }[] = [
    { key: "stats", label: "Stats" },
    { key: "leaderboard", label: "Leaderboard" },
    { key: "activity", label: "Activity" },
    ...(userId ? [{ key: "mine" as const, label: "Mine" }] : []),
  ];
  return (
    <div className="flex items-center border-b border-zinc-800 shrink-0 px-2 py-2 gap-0.5">
      {tabs.map((tab) => {
        const active = openPanel === tab.key;
        const isMine = tab.key === "mine";
        return (
          <button
            key={tab.key}
            onClick={() => onSelect(tab.key)}
            className={cn(
              "relative shrink-0 h-8 px-2 text-xs font-bold rounded-full transition-colors active:scale-[0.97] duration-150 touch-manipulation",
              active ? (isMine ? "text-emerald-300" : "text-zinc-50") : "text-zinc-500 hover:text-zinc-300 active:text-zinc-300 transition-colors duration-150"
            )}
          >
            {active && (
              <motion.span
                layoutId="campaign-panel-tab"
                className={cn("absolute inset-0 rounded-full", isMine ? "bg-emerald-400/15" : "bg-zinc-800")}
                transition={{ type: "spring", stiffness: 500, damping: 40 }}
              />
            )}
            <span className="relative">{tab.label}</span>
          </button>
        );
      })}
      {onClose && (
        <button
          onClick={onClose}
          aria-label="Close panel"
          className="ml-auto w-9 h-9 rounded-full flex items-center justify-center text-zinc-100 bg-zinc-800 hover:bg-zinc-700 active:scale-90 transition-[color,background-color,transform] shrink-0 touch-manipulation"
        >
          <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>
      )}
    </div>
  );
}

function PanelContent({
  openPanel,
  leaderboard,
  campaignType,
  unit,
  activityItems,
  userId,
  userUsername,
  claims,
  eventCount,
  startsAt,
  contributionCount,
  bagMetrics,
  onDeleteContribution,
  deletingContributionId,
  activityLocations,
  onShowActivity,
}: {
  openPanel: PanelKey;
  leaderboard: { users: LeaderboardEntry[]; groups: LeaderboardEntry[]; uniqueContributors: number };
  campaignType: string;
  unit: string;
  activityItems: ActivityItem[];
  userId: string | null;
  userUsername: string | null;
  claims: TerritoryClaim[];
  eventCount: number;
  startsAt: string | null;
  contributionCount: number;
  bagMetrics: { small: number; large: number; pounds: number };
  onDeleteContribution?: (id: string) => void;
  deletingContributionId?: string | null;
  activityLocations: Map<string, ActivityLocation>;
  onShowActivity: (activity: ActivityLocation) => void;
}) {
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={openPanel}
        initial={{ opacity: 0, x: 8 }}
        animate={{ opacity: 1, x: 0 }}
        exit={{ opacity: 0, x: -8 }}
        transition={{ duration: 0.15, ease: [0.16, 1, 0.3, 1] }}
      >
        {openPanel === "leaderboard" && (
          <LeaderboardPanel users={leaderboard.users} groups={leaderboard.groups} unit={unit} campaignType={campaignType} />
        )}
        {openPanel === "activity" && (
          <ActivityPanel items={activityItems} unit={unit} locations={activityLocations} onShowActivity={onShowActivity} />
        )}
        {openPanel === "mine" && (
          <>
            {userUsername && (
              <div className="mx-4 mt-2 flex items-center justify-between gap-3 border-b border-zinc-800 py-3">
                <span className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-widest text-emerald-400">
                  <span aria-hidden="true" className="h-2 w-2 rounded-full bg-emerald-400" />
                  Your submissions
                </span>
                <Link href={`/users/${encodeURIComponent(userUsername)}`} className="inline-flex min-h-9 items-center rounded-full bg-zinc-100 px-4 text-xs font-bold text-zinc-900 active:scale-[0.97] transition-transform touch-manipulation">
                  Manage
                </Link>
              </div>
            )}
            <ActivityPanel
              items={activityItems.filter((a) => a.user_id === userId)}
              unit={unit}
              emptyMessage="You haven't contributed yet."
              onDelete={onDeleteContribution}
              deletingId={deletingContributionId}
              locations={activityLocations}
              onShowActivity={onShowActivity}
            />
          </>
        )}
        {openPanel === "stats" && (
          <StatsPanel
            claims={claims}
            leaderboard={leaderboard}
            campaignType={campaignType}
            unit={unit}
            eventCount={eventCount}
            startsAt={startsAt}
            userId={userId}
            contributionCount={contributionCount}
            bagMetrics={bagMetrics}
          />
        )}
      </motion.div>
    </AnimatePresence>
  );
}

const BLOOM_MILESTONES = [
  { threshold: 5_000,   label: "First Sparks" },
  { threshold: 15_000,  label: "Growing Network" },
  { threshold: 40_000,  label: "Grid Rising" },
  { threshold: 100_000, label: "Solarpunk World" },
] as const;

export default function CampaignPageClient({
  campaign,
  claims,
  activeEvents,
  claimLabels,
  userId,
  isAdmin,
  userDisplayName,
  userUsername,
  userGroups,
  leaderboard,
  activity,
  unit,
  problemReports,
  eventCentroids,
  eventGeoUnitIds,
  partnerBusinesses,
  cleanupEvents,
  focusCoords,
  focusEventId,
  focusActivityId,
  focusReportId,
  initialAction = null,
  bagMetrics = { small: 0, large: 0, pounds: 0 },
  contributionCount = 0,
  totalBags = 0,
  tractsCount = 0,
}: Props) {
  const [hexEventsExpanded, setHexEventsExpanded] = useState(false);
  const [pinPickerActive, setPinPickerActive] = useState(false);
  const [pinPickerInitialCoords, setPinPickerInitialCoords] = useState<Coords | null>(null);
  const [pinPickerConstrained, setPinPickerConstrained] = useState(true);
  const [pinPickerLabel, setPinPickerLabel] = useState<string | undefined>(undefined);
  const [placedPinCoords, setPlacedPinCoords] = useState<Coords | null>(null);
  const [newContribution, setNewContribution] = useState<NewContribution | null>(null);
  const [removedContribution, setRemovedContribution] = useState<RemovedContribution | null>(null);
  const [newReport, setNewReport] = useState<NewReport | null>(null);
  const [removedReport, setRemovedReport] = useState<RemovedReport | null>(null);
  const { values: cleanupEventSettings } = useGameSettings([
    "cleanup_event_proximity_meters",
    "cleanup_event_grace_minutes_before",
    "cleanup_event_grace_minutes_after",
  ] as const);
  const cleanupEventProximityMeters =
    cleanupEventSettings.cleanup_event_proximity_meters ?? CLEANUP_EVENT_PROXIMITY_METERS_FALLBACK;
  const cleanupEventGraceMinutesBefore =
    cleanupEventSettings.cleanup_event_grace_minutes_before ?? CLEANUP_EVENT_GRACE_MINUTES_BEFORE_FALLBACK;
  const cleanupEventGraceMinutesAfter =
    cleanupEventSettings.cleanup_event_grace_minutes_after ?? CLEANUP_EVENT_GRACE_MINUTES_AFTER_FALLBACK;
  const [userLocation, setUserLocation] = useState<Coords | null>(null);
  const [locationError, setLocationError] = useState<number | null>(null);
  // The map's GeolocateControl is the single geolocation source for the page (see
  // CampaignMap) — this lets ContributionPanel request a fix without making its own
  // competing geolocation call.
  const triggerGeolocateRef = useRef<(() => boolean) | null>(null);
  const [activeMapStyle, setActiveMapStyle] = useState("outdoor");
  const [nycNeighborhoodsVisible, setNycNeighborhoodsVisible] = useState(false);
  const [openPanel, setOpenPanel] = useState<"leaderboard" | "activity" | "mine" | "stats" | null>(null);
  const [activityItems, setActivityItems] = useState<ActivityItem[]>(activity);
  const activityLocations = useActivityLocations(
    openPanel === "activity" || openPanel === "mine" ? activityItems.map((a) => a.id) : [],
  );
  const [focusActivity, setFocusActivity] = useState<ActivityFocus | null>(null);

  // Deep link from a profile's activity list (?activity= or ?report=).
  useEffect(() => {
    if (!focusActivityId && !focusReportId) return;
    let cancelled = false;
    fetchActivityLocations(focusActivityId ? [focusActivityId] : [], focusReportId ? [focusReportId] : [])
      .then(([activity]) => {
        if (!cancelled && activity) setFocusActivity({ ...activity, key: Date.now() });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [focusActivityId, focusReportId]);
  const [pendingDeleteContributionId, setPendingDeleteContributionId] = useState<string | null>(null);
  const [deletingContributionId, setDeletingContributionId] = useState<string | null>(null);
  const [localProblemReports, setLocalProblemReports] = useState<ProblemReports | null | undefined>(problemReports);
  const [clickedReport, setClickedReport] = useState<ProblemReportMapData | null>(null);
  const [areaPickerActive, setAreaPickerActive] = useState(false);
  const [pickedAreas, setPickedAreas] = useState<SelectedArea[]>([]);
  const [routePickerActive, setRoutePickerActive] = useState(false);
  const [routePickerStartCoords, setRoutePickerStartCoords] = useState<{ latitude: number; longitude: number } | null>(null);
  const [liveRouteVertices, setLiveRouteVertices] = useState<[number, number][]>([]);
  // Live coords from an in-progress Track Route session, shown on the main map while
  // ContributionPanel's own Log Cleanup modal is closed.
  const [liveTrackingCoords, setLiveTrackingCoords] = useState<[number, number][] | null>(null);
  const [placedRouteVertices, setPlacedRouteVertices] = useState<[number, number][] | null>(null);
  const [showTimedEventModal, setShowTimedEventModal] = useState(false);
  const [timedEventFormKey, setTimedEventFormKey] = useState(0);
  const [activeEventsList, setActiveEventsList] = useState<CampaignEvent[]>(activeEvents);
  const [localEventGeoUnitIds, setLocalEventGeoUnitIds] = useState<Record<string, string[]>>(eventGeoUnitIds ?? {});

  // Geofence auto-prompt: surfaces a banner when the user's live GPS position is near a
  // group-hosted cleanup event during its scheduled window (+ grace), so attendees don't
  // have to remember to open the contribute modal manually. Dismissing a given event's
  // banner suppresses it for the rest of the session (userLocation keeps updating on every
  // GeolocateControl fix, so without this it would just reappear on the next tick).
  const [dismissedCleanupEventIds, setDismissedCleanupEventIds] = useState<Set<string>>(new Set());
  const [pendingCleanupEventId, setPendingCleanupEventId] = useState<string | null>(null);

  // Deep link from a group event's "Track my route" button (?track_event=<id>) — jumps
  // straight into the contribute modal's Track tab, pre-bound to that event instead of
  // relying on proximity detection. Read once on mount, same pattern as the ?ref=solarpunk
  // check in ContributionPanel.tsx.
  const [trackEventId, setTrackEventId] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    return new URLSearchParams(window.location.search).get("track_event");
  });
  const [forceTrackMode, setForceTrackMode] = useState(false);

  const checklistEnabled = campaign.slug === "trash-war" && !!userId;
  const [pendingAction, setPendingAction] = useState<"log" | "report" | "route" | null>(
    checklistEnabled && initialAction !== "claim" && initialAction !== "zips" ? initialAction : null,
  );
  const [showReportsSignal, setShowReportsSignal] = useState(checklistEnabled && initialAction === "claim" ? 1 : 0);
  const [zipStatsSignal, setZipStatsSignal] = useState(checklistEnabled && initialAction === "zips" ? 1 : 0);
  const runChecklistAction = (action: ChecklistAction) => {
    setPendingAction(action === "claim" || action === "zips" ? null : action);
    if (action === "claim") setShowReportsSignal((n) => n + 1);
    if (action === "zips") setZipStatsSignal((n) => n + 1);
  };
  useEffect(() => {
    // Drop the param so a refresh does not reopen the flow.
    const url = new URL(window.location.href);
    if (!url.searchParams.has("action")) return;
    url.searchParams.delete("action");
    window.history.replaceState(null, "", url.toString());
  }, []);
  useEffect(() => {
    if (!trackEventId) return;
    setPendingCleanupEventId(trackEventId);
    setForceTrackMode(true);
  }, [trackEventId]);
  const forcedTrackCleanupEvent = useMemo(
    () => cleanupEvents?.find((event) => event.id === trackEventId) ?? null,
    [cleanupEvents, trackEventId],
  );

  // Raw proximity check, independent of banner dismissal — this is what actually feeds the
  // "count this toward the event?" checkbox inside the log dialog, so dismissing the banner
  // must not suppress it (the banner and the log-dialog checkbox are separate concerns).
  const nearbyCleanupEventRaw = useMemo(() => {
    if (!userLocation || !cleanupEvents || cleanupEvents.length === 0) return null;
    const now = new Date();
    return (
      cleanupEvents.find(
        (event) =>
          isWithinCleanupEventWindow(event, now, cleanupEventGraceMinutesBefore, cleanupEventGraceMinutesAfter) &&
          distanceMeters(userLocation, event) <= cleanupEventProximityMeters,
      ) ?? null
    );
  }, [userLocation, cleanupEvents, cleanupEventGraceMinutesBefore, cleanupEventGraceMinutesAfter, cleanupEventProximityMeters]);

  const nearbyCleanupEvent = useMemo(() => {
    if (!nearbyCleanupEventRaw || dismissedCleanupEventIds.has(nearbyCleanupEventRaw.id)) return null;
    // Organizer-total events log as a team; don't invite attendees to self-log via this banner.
    if (nearbyCleanupEventRaw.logging_mode === "organizer_total") return null;
    return nearbyCleanupEventRaw;
  }, [nearbyCleanupEventRaw, dismissedCleanupEventIds]);

  // The campaign's team event to feature: live, or starting soon. listTeamEvents() doesn't return
  // campaign_id, so details are fetched for that (small) set to find this campaign's. Live beats
  // upcoming, then an event the viewer has joined, then whichever date comes first.
  const [teamEvent, setTeamEvent] = useState<FeaturedTeamEvent | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const previewUntil = Date.now() + TEAM_EVENT_PREVIEW_DAYS * 86_400_000;
      const events = (await listTeamEvents()).filter((e) => {
        const phase = teamEventPhase(e);
        return phase === "live" || (phase === "upcoming" && new Date(e.starts_at).getTime() <= previewUntil);
      });
      const details = await Promise.all(events.map((e) => getTeamEvent(e.id).catch(() => null)));
      const matches = details.filter((d): d is TeamEventDetail => d?.campaign_id === campaign.id);

      const joined = new Map<string, string>();
      if (userId && matches.length > 0) {
        const { data } = await createClient()
          .from("team_event_participants")
          .select("event_id:team_event_id, team_id")
          .in("team_event_id", matches.map((m) => m.id))
          .eq("user_id", userId);
        for (const row of data ?? []) joined.set(row.event_id, row.team_id);
      }

      const isLive = (e: TeamEventDetail) => teamEventPhase(e) === "live";
      const nextDate = (e: TeamEventDetail) => new Date(isLive(e) ? e.ends_at ?? "9999-12-31" : e.starts_at).getTime();
      const [featured] = matches.sort(
        (a, b) => Number(isLive(b)) - Number(isLive(a)) || Number(joined.has(b.id)) - Number(joined.has(a.id)) || nextDate(a) - nextDate(b),
      );
      if (!cancelled) setTeamEvent(featured ? { event: featured, teamId: joined.get(featured.id) ?? null, total: matches.length } : null);
    };
    load().catch(() => {
      if (!cancelled) setTeamEvent(null);
    });
    return () => { cancelled = true; };
  }, [campaign.id, userId]);

  // NYC neighborhoods mosaic overlay: too confusing layered over the zip choropleth for
  // a general audience, so there's no visible toggle for it in the normal UI. Kept
  // reachable for admins via the admin dialog (gear button) instead.
  const nycNeighborhoodsAvailable = !!isAdmin && campaign.slug === "trash-war";
  const [showAdminDialog, setShowAdminDialog] = useState(false);

  const [cleanupRoutesList, setCleanupRoutesList] = useState<CampaignCleanupRoute[]>([]);

  useEffect(() => {
    let cancelled = false;
    listCampaignCleanupRoutes(campaign.id)
      .then((routes) => { if (!cancelled) setCleanupRoutesList(routes); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [campaign.id]);

  // Hotspot events (and any other trigger-driven campaign_events) are inserted server-side
  // once a report-count/score threshold is crossed — without this subscription the map/chip
  // UI only picked up new events on the next full page load, since activeEventsList otherwise
  // only changes via the admin's own CreateTimedEventButton callback.
  useEffect(() => {
    const supabase = createClient();
    const channel = supabase
      .channel(`campaign-events:${campaign.id}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "campaign_events", filter: `campaign_id=eq.${campaign.id}` },
        (payload) => {
          const event = payload.new as CampaignEvent;
          if (event.status !== "active") return;
          setActiveEventsList((prev) => (prev.some((e) => e.id === event.id) ? prev : [event, ...prev]));
        },
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "campaign_events", filter: `campaign_id=eq.${campaign.id}` },
        (payload) => {
          const event = payload.new as CampaignEvent;
          setActiveEventsList((prev) =>
            event.status === "active"
              ? prev.some((e) => e.id === event.id)
                ? prev.map((e) => (e.id === event.id ? event : e))
                : [event, ...prev]
              : prev.filter((e) => e.id !== event.id),
          );
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [campaign.id]);

  const handleRouteAdded = (route: { id: string; route: RouteLineString }) => {
    const full: CampaignCleanupRoute = {
      id: route.id,
      route: route.route,
      route_photos: [],
      group_id: null,
      group_name: null,
      group_logo_url: null,
      buffer: null,
    };
    setCleanupRoutesList((prev) => [full, ...prev.filter((r) => r.id !== route.id)]);
  };

  const handleContributionSubmitted = (
    lat: number | null,
    lng: number | null,
    value: number,
    photoUrl?: string,
    resolvedReportId?: string,
    newRoute?: { id: string; route: RouteLineString },
    isGroupEvent?: boolean,
    contributionId?: string,
  ) => {
    if (lat !== null && lng !== null) {
      setNewContribution({ id: contributionId ?? null, lat, lng, value, photoUrl, isGroupEvent, key: Date.now() });
    }
    if (newRoute) {
      handleRouteAdded(newRoute);
    }
    if (resolvedReportId) {
      setLocalProblemReports((prev) =>
        prev ? { ...prev, reports: prev.reports.filter((r) => r.id !== resolvedReportId) } : prev,
      );
    }
    if (userId) {
      setActivityItems((prev) => [
        {
          id: contributionId ?? `optimistic-${Date.now()}`,
          user_id: userId,
          actorName: userDisplayName ?? "You",
          actorUsername: userUsername,
          groupName: null,
          groupSlug: null,
          value,
          notes: null,
          submitted_at: new Date().toISOString(),
        },
        ...prev,
      ]);
    }
  };

  const showActivityOnMap = (activity: ActivityLocation) => {
    const desktop = window.matchMedia("(min-width: 640px)").matches;
    // Phones: the sheet covers the map. Desktop: keep the panel, nudge the point clear of it.
    if (!desktop) setOpenPanel(null);
    setFocusActivity({ ...activity, key: Date.now(), offsetX: desktop ? -160 : 0 });
  };

  const handleContributionRemoved = (contributionId: string) => {
    setRemovedContribution({ id: contributionId, key: Date.now() });
    setActivityItems((prev) => prev.filter((a) => a.id !== contributionId));
  };

  const handleConfirmDeleteMyContribution = async () => {
    if (!pendingDeleteContributionId || !userId) return;
    const id = pendingDeleteContributionId;
    setPendingDeleteContributionId(null);
    setDeletingContributionId(id);
    try {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/contributions/${id}?user_id=${userId}`,
        { method: "DELETE" },
      );
      if (!res.ok) throw new Error(await res.text());
      handleContributionRemoved(id);
    } catch {
      // leave the item in place; user can retry or fall back to their profile
    } finally {
      setDeletingContributionId(null);
    }
  };

  const handleReportSubmitted = (lat: number, lng: number, severity: string, photoUrl?: string, reportId?: string) => {
    setNewReport({ id: reportId ?? `optimistic-${Date.now()}`, lat, lng, severity, photoUrl, key: Date.now() });
  };

  const handleReportRemoved = (reportId: string) => {
    setRemovedReport({ id: reportId, key: Date.now() });
  };

  // Claim-a-report challenge mode: patch a single report's claim fields in place (claimed,
  // before-photo submitted, expired) rather than removing it — it stays visible on the map
  // with a different treatment until fully resolved.
  const handleReportClaimUpdated = (reportId: string, patch: Partial<ProblemReportMapData>) => {
    setLocalProblemReports((prev) =>
      prev
        ? { ...prev, reports: prev.reports.map((r) => (r.id === reportId ? { ...r, ...patch } : r)) }
        : prev,
    );
  };

  // The after-photo step resolves the report server-side immediately (independent of
  // whether the user goes on to finish logging bags/pounds), so the pin comes off the map
  // right away — same removal as the plain in-range "resolve_report_id" flow.
  const handleReportClaimResolved = (reportId: string) => {
    setLocalProblemReports((prev) =>
      prev ? { ...prev, reports: prev.reports.filter((r) => r.id !== reportId) } : prev,
    );
  };

  // Challenge mode is one-active-claim-per-user — this is the single source of truth for
  // "which report (if any) does the current user have claimed right now", derived from the
  // same live report list the map renders, so it stays in sync with every claim/before-photo/
  // after-photo update and with the local optimistic expiry patch in ContributionPanel.
  const myActiveClaimReport = useMemo(() => {
    if (!userId || !localProblemReports) return null;
    return (
      localProblemReports.reports.find(
        (r) => r.claimed_by_user_id === userId && (r.status === "scheduled" || r.status === "in_progress"),
      ) ?? null
    );
  }, [localProblemReports, userId]);

  const handleEnterPinPicker = (coords: Coords, constrained = true, label?: string) => {
    setPlacedPinCoords(null);
    setPinPickerInitialCoords(coords);
    setPinPickerConstrained(constrained);
    setPinPickerLabel(label);
    setPinPickerActive(true);
  };

  const handlePinPlaced = (lat: number, lng: number) => {
    setPlacedPinCoords({ latitude: lat, longitude: lng });
    setPinPickerActive(false);
  };

  const handlePinCancelled = () => {
    setPlacedPinCoords(null);
    setPinPickerActive(false);
  };

  const handleEnterRoutePicker = (startCoords?: { latitude: number; longitude: number }) => {
    setRoutePickerStartCoords(startCoords ?? null);
    setPlacedRouteVertices(null);
    setLiveRouteVertices([]);
    setRoutePickerActive(true);
  };

  const handleRoutePickerFinish = () => {
    setPlacedRouteVertices(liveRouteVertices);
    setRoutePickerActive(false);
  };

  const handleRoutePickerCancel = () => {
    setPlacedRouteVertices(null);
    setRoutePickerActive(false);
  };

  const togglePanel = (panel: "leaderboard" | "activity" | "mine" | "stats") => {
    setOpenPanel((p) => (p === panel ? null : panel));
  };

  const handleRequestAreaPick = () => {
    setShowTimedEventModal(false);
    setAreaPickerActive(true);
  };

  const handleTimedEventModalOpenChange = (open: boolean) => {
    setShowTimedEventModal(open);
    if (!open) {
      setPickedAreas([]);
      setTimedEventFormKey((k) => k + 1);
    }
  };

  const handleAreaPickerConfirm = () => {
    setAreaPickerActive(false);
    setShowTimedEventModal(true);
  };

  const handleAreaPickerCancel = () => {
    setAreaPickerActive(false);
    setShowTimedEventModal(true);
  };

  const typeCfg = CAMPAIGN_TYPE_CONFIG[campaign.campaign_type];
  const isHexBloom = campaign.campaign_type === "hex_bloom";
  const showEventsChip = activeEventsList.length > 0 && !isHexBloom;
  const statsButtonActive = !openPanel && !pinPickerActive && !areaPickerActive && !routePickerActive;
  const upcomingGroupEvents = (cleanupEvents ?? []).filter((e) => !e.is_past);
  const bloomTotal = isHexBloom
    ? claims.reduce((s, c) => s + (c.total_value ?? 0), 0)
    : 0;
  const nextMilestoneIdx = BLOOM_MILESTONES.findIndex((m) => bloomTotal < m.threshold);
  const nextMilestone = nextMilestoneIdx >= 0 ? BLOOM_MILESTONES[nextMilestoneIdx] : null;
  const prevThreshold = nextMilestoneIdx > 0 ? BLOOM_MILESTONES[nextMilestoneIdx - 1].threshold : 0;
  const bloomProgressPct = nextMilestone
    ? Math.min(((bloomTotal - prevThreshold) / (nextMilestone.threshold - prevThreshold)) * 100, 100)
    : 100;

  return (
    <>
      <CampaignMapWrapper
        campaign={campaign}
        claims={claims}
        activeEvents={activeEventsList}
        claimLabels={claimLabels}
        campaignType={campaign.campaign_type ?? undefined}
        pinPickerActive={pinPickerActive}
        pinPickerInitialCoords={pinPickerInitialCoords}
        pinPickerConstrained={pinPickerConstrained}
        pinPickerLabel={pinPickerLabel}
        onPinPlaced={handlePinPlaced}
        onPinCancelled={handlePinCancelled}
        areaPickerActive={areaPickerActive}
        onAreaPickerChange={setPickedAreas}
        onAreaPickerConfirm={handleAreaPickerConfirm}
        onAreaPickerCancel={handleAreaPickerCancel}
        routePickerActive={routePickerActive}
        routePickerStartCoords={routePickerStartCoords}
        onRoutePickerChange={setLiveRouteVertices}
        onRoutePickerFinish={handleRoutePickerFinish}
        onRoutePickerCancel={handleRoutePickerCancel}
        userId={userId}
        newContribution={newContribution}
        removedContribution={removedContribution}
        newReport={newReport}
        removedReport={removedReport}
        userLocation={userLocation}
        focusCoords={focusCoords}
        focusEventId={focusEventId}
        focusActivity={focusActivity}
        forceShowReportsSignal={showReportsSignal}
        forceZipStatsSignal={zipStatsSignal}
        activeStyle={activeMapStyle}
        onStyleChange={setActiveMapStyle}
        nycNeighborhoodsVisible={nycNeighborhoodsVisible}
        problemReports={localProblemReports}
        onReportClick={setClickedReport}
        eventCentroids={eventCentroids}
        eventGeoUnitIds={localEventGeoUnitIds}
        cleanupRoutes={cleanupRoutesList}
        liveTrackingCoords={liveTrackingCoords}
        partnerBusinesses={partnerBusinesses}
        cleanupEvents={cleanupEvents}
        onUserLocationChange={(coords) => {
          setUserLocation(coords);
          if (coords) setLocationError(null);
        }}
        onUserLocationError={setLocationError}
        onGeolocateTrigger={(trigger) => { triggerGeolocateRef.current = trigger; }}
        statsChip={
          statsButtonActive ? (
            <CampaignStatBar
              variant="chip"
              onChipClick={() => togglePanel("stats")}
              campaignId={campaign.id}
              campaignType={campaign.campaign_type}
              eventsCount={activeEventsList.length}
              initialTotalBags={totalBags ?? 0}
              initialTractsCount={tractsCount ?? 0}
              initialContributionCount={contributionCount}
              initialSmallBags={bagMetrics.small}
              initialLargeBags={bagMetrics.large}
              initialPounds={bagMetrics.pounds}
            />
          ) : undefined
        }
        eventsChip={
          (teamEvent || upcomingGroupEvents.length > 0) && statsButtonActive ? (
            <EventsChip teamEvent={teamEvent} groupEvents={upcomingGroupEvents} />
          ) : undefined
        }
      />

      {/* Side panel — desktop: fixed right column. */}
      {openPanel && !pinPickerActive && !areaPickerActive && !routePickerActive && (
        <div className="hidden sm:flex absolute right-16 top-[calc(var(--map-top,0px)+4rem)] min-[57.5rem]:top-[calc(var(--map-top,0px)+0.5rem)] bottom-[6.5rem] sm:w-80 bg-zinc-950/95 backdrop-blur-md rounded-[20px] flex-col z-20 overflow-hidden shadow-elevation-4">
          <PanelTabs openPanel={openPanel} onSelect={setOpenPanel} userId={userId} onClose={() => setOpenPanel(null)} />
          <div className="flex-1 overflow-y-auto">
            <PanelContent
              openPanel={openPanel}
              leaderboard={leaderboard}
              campaignType={campaign.campaign_type ?? ""}
              unit={unit}
              activityItems={activityItems}
              userId={userId}
              userUsername={userUsername}
              claims={claims}
              eventCount={activeEventsList.length}
              startsAt={campaign.starts_at}
              contributionCount={contributionCount}
              bagMetrics={bagMetrics}
              onDeleteContribution={(id) => setPendingDeleteContributionId(id)}
              deletingContributionId={deletingContributionId}
              activityLocations={activityLocations}
              onShowActivity={showActivityOnMap}
            />
          </div>
        </div>
      )}

      {/* Side panel — mobile: draggable bottom sheet. */}
      <div className="sm:hidden">
        <BottomSheet
          open={!!openPanel && !pinPickerActive && !areaPickerActive && !routePickerActive}
          onClose={() => setOpenPanel(null)}
          expandedHeight="72dvh"
          header={
            openPanel && <PanelTabs openPanel={openPanel} onSelect={setOpenPanel} userId={userId} onClose={() => setOpenPanel(null)} />
          }
        >
          {openPanel && (
            <div className="-mx-4">
              <PanelContent
                openPanel={openPanel}
                leaderboard={leaderboard}
                campaignType={campaign.campaign_type ?? ""}
                unit={unit}
                activityItems={activityItems}
                userId={userId}
                userUsername={userUsername}
                claims={claims}
                eventCount={activeEventsList.length}
                startsAt={campaign.starts_at}
                contributionCount={contributionCount}
                bagMetrics={bagMetrics}
                onDeleteContribution={(id) => setPendingDeleteContributionId(id)}
                deletingContributionId={deletingContributionId}
                activityLocations={activityLocations}
                onShowActivity={showActivityOnMap}
              />
            </div>
          )}
        </BottomSheet>
      </div>

      <MapBackButton hidden={pinPickerActive || areaPickerActive || routePickerActive} />
      <MapOverflowMenu
        slug={campaign.slug}
        title={campaign.title}
        description={campaign.description}
        typeLabel={typeCfg?.label}
        typeIcon={typeCfg?.icon}
        hidden={pinPickerActive || areaPickerActive || routePickerActive}
      />

      {isAdmin && !pinPickerActive && (
        <>
          {/* Gear button hidden (redundant now) — flip SHOW_ADMIN_GEAR to restore. */}
          {SHOW_ADMIN_GEAR && !openPanel && (
            <button
              onClick={() => setShowAdminDialog(true)}
              title="Admin controls"
              className="absolute z-20 top-4 right-[3.25rem] sm:top-11 w-8 h-8 flex items-center justify-center text-base rounded-lg border transition-[background-color,color,transform] duration-150 backdrop-blur-sm shadow-elevation-2 bg-zinc-900/80 border-zinc-700/60 text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800 active:scale-[0.93] touch-manipulation"
            >
              ⚙️
            </button>
          )}
          <AdminDialog
            open={showAdminDialog}
            onOpenChange={setShowAdminDialog}
            onOpenTimedEvent={() => {
              setShowAdminDialog(false);
              setShowTimedEventModal(true);
            }}
            showNycToggle={nycNeighborhoodsAvailable}
            nycNeighborhoodsVisible={nycNeighborhoodsVisible}
            onNycNeighborhoodsVisibleChange={setNycNeighborhoodsVisible}
            onHideControls={() => setShowAdminDialog(false)}
          />
          <CreateTimedEventButton
            campaignId={campaign.id}
            formKey={timedEventFormKey}
            open={showTimedEventModal}
            onOpenChange={handleTimedEventModalOpenChange}
            areaPicker={{ mode: "external", areas: pickedAreas, onRequestPick: handleRequestAreaPick }}
            hideTrigger
            onCreated={(event) => {
              if (event.started_at && new Date(event.started_at).getTime() > Date.now()) return;
              setActiveEventsList((prev) => [
                {
                  id: event.id,
                  campaign_id: event.campaign_id,
                  trigger_id: null,
                  geo_unit_id: pickedAreas[0]?.geoUnitId ?? null,
                  event_type: event.event_type,
                  title: event.title,
                  description: event.description,
                  effect_config: null,
                  status: event.status as CampaignEvent["status"],
                  started_at: event.started_at,
                  ends_at: event.ends_at,
                  resolved_at: null,
                  image_url: event.image_url,
                },
                ...prev,
              ]);
              setLocalEventGeoUnitIds((prev) => ({
                ...prev,
                [event.id]: pickedAreas.map((a) => a.geoUnitId),
              }));
              setPickedAreas([]);
            }}
          />
        </>
      )}

      {campaign.slug === "trash-war" && userId && !pinPickerActive && !areaPickerActive && (
        <div className="pointer-events-none absolute left-3 top-[7.5rem] z-10 flex sm:left-[3.75rem] sm:top-[calc(var(--map-top,0px)+8rem)]">
          <ActiveWork variant="chip" className="pointer-events-auto" />
        </div>
      )}

      {checklistEnabled && !pinPickerActive && !areaPickerActive && !routePickerActive && (
        <MapChecklist
          onAction={runChecklistAction}
          showClaimHint={showReportsSignal > 0}
          refreshKey={`${newContribution?.key ?? ""}:${newReport?.key ?? ""}`}
        />
      )}

      {isHexBloom && !pinPickerActive && !areaPickerActive && (
        <div className="absolute left-[3.75rem] top-3 sm:top-[calc(var(--map-top,0px)+0.75rem)] z-10 flex flex-col gap-2">
          {activeEventsList.length > 0 && (
            <button
              onClick={() => setHexEventsExpanded((e) => !e)}
              className="self-start sm:hidden px-3 py-1.5 bg-emerald-950/90 border border-emerald-700 rounded-lg backdrop-blur-sm shadow-elevation-2 text-emerald-300 text-xs font-semibold active:scale-[0.97] transition-transform duration-150 touch-manipulation"
            >
              ⚡ {activeEventsList.length} Event{activeEventsList.length > 1 ? "s" : ""} {hexEventsExpanded ? "▲" : "▼"}
            </button>
          )}
          {activeEventsList.length > 0 && (
            <div className={`${hexEventsExpanded ? "flex" : "hidden"} sm:flex flex-col gap-2`}>
              {activeEventsList.map((event) => (
                <div
                  key={event.id}
                  className="w-56 px-3 py-2 bg-emerald-950/90 border border-emerald-700 rounded-lg backdrop-blur-sm"
                >
                  <p className="text-emerald-300 text-xs font-semibold">{event.title}</p>
                  {event.description && (
                    <p className="text-emerald-500 text-xs mt-0.5">{event.description}</p>
                  )}
                </div>
              ))}
            </div>
          )}
          <div className="flex items-start gap-2">
            <div className="w-48 px-3 py-2 bg-zinc-950/90 rounded-lg border border-zinc-800 backdrop-blur-sm shadow-elevation-2 pointer-events-none">
              <div className="flex items-baseline justify-between mb-1">
                <span className="text-[10px] text-zinc-500 uppercase tracking-wide font-medium">World Bloom</span>
                <span className="text-[10px] text-emerald-400/80 tabular-nums font-mono">
                  {formatPoints(bloomTotal)} pts
                </span>
              </div>
              <div className="h-1.5 bg-zinc-800 rounded-full overflow-hidden mb-1">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-emerald-700 to-emerald-400 transition-all duration-700"
                  style={{ width: `${bloomProgressPct}%` }}
                />
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[10px] text-emerald-400/60 font-medium">
                  {nextMilestone ? nextMilestone.label : "Max reached!"}
                </span>
                {nextMilestone && (
                  <span className="text-[10px] text-zinc-600 tabular-nums font-mono">
                    {formatPoints(nextMilestone.threshold - bloomTotal)} to go
                  </span>
                )}
              </div>
            </div>
            {statsButtonActive && (
              <div className="z-20 shrink-0">
                <CampaignStatBar
                  variant="chip"
                  alwaysExpanded
                  onChipClick={() => togglePanel("stats")}
                  campaignId={campaign.id}
                  campaignType={campaign.campaign_type}
                  eventsCount={activeEventsList.length}
                  initialTotalBags={totalBags ?? 0}
                  initialTractsCount={tractsCount ?? 0}
                  initialContributionCount={contributionCount}
                />
              </div>
            )}
          </div>
        </div>
      )}

      {!pinPickerActive && !areaPickerActive && nearbyCleanupEvent && (
        <div className="absolute top-[4.5rem] left-3 right-3 sm:top-auto sm:right-auto sm:inset-x-auto sm:bottom-24 sm:left-1/2 sm:-translate-x-1/2 z-20 sm:w-[calc(100%-2rem)] sm:max-w-sm flex flex-col gap-2">
          {nearbyCleanupEvent && (
            <motion.div
              initial={{ opacity: 0, y: -8, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              className="px-4 py-3 rounded-xl bg-sky-950/95 border border-sky-700/50 backdrop-blur-sm shadow-glow-sky flex items-center gap-3"
            >
              <div className="w-10 h-10 shrink-0 rounded-full bg-sky-900/60 border border-sky-700/50 flex items-center justify-center text-lg">
                🧹
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sky-300 text-xs font-semibold truncate">{nearbyCleanupEvent.title}</p>
                <p className="text-sky-500 text-xs">You&apos;re at this cleanup. Log your contribution</p>
              </div>
              <button
                onClick={() => setDismissedCleanupEventIds((prev) => new Set(prev).add(nearbyCleanupEvent.id))}
                className="shrink-0 touch-manipulation inline-flex items-center justify-center min-h-11 w-11 px-0 rounded-full bg-zinc-800 hover:bg-zinc-700 text-sm font-semibold text-zinc-200 active:scale-[0.97] transition-[background-color,transform] duration-150"
                aria-label="Dismiss"
              >
                ✕
              </button>
              <button
                onClick={() => setPendingCleanupEventId(nearbyCleanupEvent.id)}
                className="shrink-0 px-3 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-400 active:scale-[0.97] text-sky-950 text-xs font-semibold shadow-elevation-1 transition-[background-color,transform] duration-150 touch-manipulation"
              >
                Log here
              </button>
            </motion.div>
          )}
        </div>
      )}

      <ContributionPanel
        pendingAction={pendingAction}
        onPendingActionConsumed={() => setPendingAction(null)}
        campaignId={campaign.id}
        campaignContributionType={campaign.contribution_type}
        userId={userId}
        userGroups={userGroups}
        isSiteAdmin={isAdmin}
        onEnterPinPicker={handleEnterPinPicker}
        pinPickerActive={pinPickerActive}
        placedPinCoords={placedPinCoords}
        onEnterRoutePicker={handleEnterRoutePicker}
        routePickerActive={routePickerActive}
        placedRouteVertices={placedRouteVertices}
        onContributionSubmitted={handleContributionSubmitted}
        onContributionRemoved={handleContributionRemoved}
        onReportSubmitted={handleReportSubmitted}
        onReportRemoved={handleReportRemoved}
        onRouteAdded={handleRouteAdded}
        userLocation={userLocation}
        locationError={locationError}
        requestLocation={() => triggerGeolocateRef.current?.() ?? false}
        activeMapStyle={activeMapStyle}
        onStyleChange={setActiveMapStyle}
        modernActions={campaign.slug === "trash-war"}
        pendingCleanupEventId={pendingCleanupEventId}
        onPendingCleanupEventConsumed={() => setPendingCleanupEventId(null)}
        nearbyCleanupEvent={forcedTrackCleanupEvent ?? nearbyCleanupEventRaw}
        forceTrackMode={forceTrackMode}
        onForceTrackModeConsumed={() => {
          setForceTrackMode(false);
          setTrackEventId(null);
          if (typeof window !== "undefined") {
            const url = new URL(window.location.href);
            url.searchParams.delete("track_event");
            window.history.replaceState(null, "", url.toString());
          }
        }}
        activeTeamEvent={
          // Only a live event can take cleanups; an upcoming one is just announced on the map.
          teamEvent && teamEventPhase(teamEvent.event) === "live"
            ? {
                id: teamEvent.event.id,
                title: teamEvent.event.title,
                submission_mode: teamEvent.event.submission_mode,
                requires_photo: teamEvent.event.requires_photo,
                teamId: teamEvent.teamId,
              }
            : null
        }
        clickedReport={clickedReport}
        onClickedReportConsumed={() => setClickedReport(null)}
        onClaimReportUpdated={handleReportClaimUpdated}
        onClaimReportResolved={handleReportClaimResolved}
        myActiveClaimReport={myActiveClaimReport}
        onLiveRouteChange={setLiveTrackingCoords}
      />

      <ConfirmModal
        open={!!pendingDeleteContributionId}
        title="Delete this contribution?"
        message="This can't be undone."
        confirmLabel="Delete"
        cancelLabel="Keep it"
        onConfirm={handleConfirmDeleteMyContribution}
        onCancel={() => setPendingDeleteContributionId(null)}
      />
    </>
  );
}
