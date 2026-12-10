"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { CalendarDays, ChevronRight } from "lucide-react";
import { useRouter } from "@/lib/useProgressRouter";
import FlowSheet, { FlowFooter } from "@/components/ui/FlowSheet";
import RankBadge from "@/components/ui/RankBadge";
import { ChoiceChips } from "@/components/ui/fields";
import EventStatusBadge from "@/components/team-events/EventStatusBadge";
import type { MapCleanupEvent } from "@/components/map/CampaignMap";
import { computeRanks } from "@/lib/ranking";
import { resolveTeamColor } from "@/lib/teamColors";
import { getTeamEventStats, teamEventPhase, type TeamEventDetail, type TeamEventTeamStats } from "@/lib/teamEvents";
import { cn } from "@/lib/cn";

const DAY_MS = 86_400_000;
/** The map chip swaps "Live now" for a countdown this close to the end. */
const COUNTDOWN_DAYS = 7;

type Kind = "team" | "group";

/** `total` counts every live or soon-starting team event on this campaign; only `event` is shown. */
export type FeaturedTeamEvent = { event: TeamEventDetail; teamId: string | null; total: number };

function timeLabel(event: TeamEventDetail, upcoming: boolean): string {
  const target = upcoming ? event.starts_at : event.ends_at;
  if (!target) return "Live now";
  const days = Math.max(1, Math.ceil((new Date(target).getTime() - Date.now()) / DAY_MS));
  if (upcoming) return days === 1 ? "Starts soon" : `In ${days} days`;
  return days === 1 ? "Last day" : `${days} days left`;
}

const endsSoon = (event: TeamEventDetail) =>
  !!event.ends_at && new Date(event.ends_at).getTime() - Date.now() <= COUNTDOWN_DAYS * DAY_MS;

const formatStart = (start: string | null) =>
  start
    ? new Date(start).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
    : "Date TBD";

const isUnderway = (e: MapCleanupEvent) =>
  e.status === "in_progress" || (!!e.scheduled_start && new Date(e.scheduled_start).getTime() <= Date.now());

/**
 * Map chip in the stats and hotspots row for this campaign's team event and upcoming group
 * events. Opens a card that starts on the team event when there is one.
 */
export default function EventsChip({ teamEvent, groupEvents }: { teamEvent: FeaturedTeamEvent | null; groupEvents: MapCleanupEvent[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Kind>("team");
  const [standings, setStandings] = useState<TeamEventTeamStats[] | null>(null);
  const [failed, setFailed] = useState(false);
  const close = useCallback(() => setOpen(false), []);

  if (!teamEvent && groupEvents.length === 0) return null;

  const kind: Kind = teamEvent && (picked === "team" || groupEvents.length === 0) ? "team" : "group";
  const event = teamEvent?.event;
  const teamId = teamEvent?.teamId ?? null;
  const upcoming = event ? teamEventPhase(event) === "upcoming" : false;
  const live = event ? !upcoming : groupEvents.some(isUnderway);
  const status = event && live && endsSoon(event) ? timeLabel(event, false) : live ? "Live now" : event ? "Soon" : `${groupEvents.length} coming`;
  const label = `Events: ${event ? event.title : `${groupEvents.length} group event${groupEvents.length > 1 ? "s" : ""}`}`;

  const openCard = () => {
    setOpen(true);
    setPicked("team");
    setFailed(false);
    if (event && !upcoming) getTeamEventStats(event.id).then(setStandings).catch(() => setFailed(true));
  };

  const ranks = computeRanks(standings ?? [], (t) => t.total_value);
  const myIndex = standings?.findIndex((t) => t.team_id === teamId) ?? -1;
  const myTeamName = event?.teams.find((t) => t.id === teamId)?.name;
  const rows = upcoming
    ? (event?.teams ?? []).map((t) => ({ id: t.id, name: t.name, color: t.color, total: null }))
    : (standings ?? []).map((t) => ({ id: t.team_id, name: t.name, color: t.color, total: t.total_value }));

  return (
    <>
      <button
        type="button"
        data-fit
        onClick={openCard}
        aria-label={label}
        title={label}
        className="group relative inline-flex h-12 w-11 shrink-0 flex-col items-center justify-center rounded-2xl border border-zinc-700 bg-zinc-950/90 shadow-elevation-3 backdrop-blur-md transition-[background-color,transform] duration-150 hover:bg-zinc-800 active:scale-[0.97] touch-manipulation data-expanded:w-auto data-expanded:flex-row data-expanded:gap-2 data-expanded:px-3 sm:h-14 sm:w-14"
      >
        <CalendarDays className="h-4 w-4 shrink-0 text-orange-400 group-data-expanded:h-5 group-data-expanded:w-5" strokeWidth={2.25} aria-hidden="true" />
        <span className="mt-1 text-[8px] font-bold uppercase leading-none tracking-[0.04em] text-orange-400 group-data-expanded:hidden sm:text-[10px]">Events</span>
        <span className="hidden flex-col items-start leading-none group-data-expanded:flex">
          <span className="text-[13px] font-black tracking-tight text-zinc-50 sm:text-base">Events</span>
          <span suppressHydrationWarning className={cn("mt-1 whitespace-nowrap text-[8px] font-bold uppercase tracking-[0.08em] sm:text-[10px] sm:tracking-[0.14em]", live ? "text-emerald-300" : "text-sky-300")}>
            {status}
          </span>
        </span>
        <span className="absolute right-1 top-1 flex h-2 w-2 group-data-expanded:hidden" aria-hidden="true">
          {live && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400/60 motion-reduce:hidden" />}
          <span className={cn("relative inline-flex h-2 w-2 rounded-full", live ? "bg-emerald-400" : "bg-sky-400")} />
        </span>
      </button>

      {open && (
        <FlowSheet
          title="Events"
          onClose={close}
          footer={
            kind === "team" && event ? (
              <FlowFooter
                backLabel="All events"
                onBack={() => router.push("/team-events")}
                primaryLabel={teamId ? "View event" : "Join a team"}
                onPrimary={() => router.push(`/team-events/${event.id}`)}
              />
            ) : (
              <FlowFooter primaryLabel="Browse groups" onPrimary={() => router.push("/groups")} />
            )
          }
        >
          {teamEvent && groupEvents.length > 0 && (
            <div className="mb-4">
              <ChoiceChips<Kind>
                value={kind}
                onChange={setPicked}
                options={[
                  { value: "team", label: "Team event" },
                  { value: "group", label: `Group events (${groupEvents.length})` },
                ]}
              />
            </div>
          )}

          {kind === "team" && event ? (
            <>
              {teamEvent && teamEvent.total > 1 && (
                <p className="mb-3 rounded-2xl bg-zinc-800/50 px-3 py-2.5 text-xs text-zinc-400">
                  Showing 1 of {teamEvent.total} team events. Tap All events to see the rest.
                </p>
              )}
              <h3 className="text-base font-extrabold text-zinc-100">{event.title}</h3>
              <div className="mt-2 flex items-center gap-2">
                <EventStatusBadge status={event.status} startsAt={event.starts_at} endsAt={event.ends_at} />
                <span suppressHydrationWarning className="text-xs font-semibold text-zinc-400">{timeLabel(event, upcoming)}</span>
              </div>
              {teamId && (
                <p className="mt-3 text-sm text-zinc-300">
                  {myIndex >= 0 ? (
                    <>
                      Your team, <span className="font-bold text-zinc-100">{myTeamName}</span>, is ranked #{ranks[myIndex]} of {rows.length}.
                    </>
                  ) : (
                    <>
                      You&apos;re on <span className="font-bold text-zinc-100">{myTeamName}</span>.
                    </>
                  )}
                </p>
              )}
              {failed && <p className="mt-3 text-sm text-zinc-500">Standings couldn&apos;t load.</p>}
              {!failed && !upcoming && !standings && <p className="mt-3 text-sm text-zinc-500">Loading standings...</p>}
              <ul className="mt-3 flex flex-col gap-1.5">
                {rows.map((team, i) => (
                  <li
                    key={team.id}
                    className={cn("flex items-center gap-3 rounded-2xl px-3 py-2.5", team.id === teamId ? "bg-emerald-400/10 ring-1 ring-inset ring-emerald-400/40" : "bg-zinc-800/50")}
                  >
                    {!upcoming && <RankBadge rank={ranks[i]} />}
                    <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: resolveTeamColor(team.color) }} aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate text-sm font-semibold text-zinc-100">{team.name}</span>
                    {team.total !== null && <span className="text-sm font-bold tabular-nums text-zinc-300">{team.total.toLocaleString()}</span>}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {groupEvents.map((e) => (
                <li key={e.id}>
                  <Link
                    href={`/cleanup-events/${e.id}`}
                    className="flex items-center gap-3 rounded-2xl bg-zinc-800/50 px-3 py-2.5 transition-[background-color,transform] duration-150 hover:bg-zinc-800 active:scale-[0.98] touch-manipulation"
                  >
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-zinc-800 text-sm font-bold text-zinc-300">
                      {e.group_logo_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={e.group_logo_url} alt="" className="h-full w-full object-cover" />
                      ) : (
                        (e.group_name || "?")[0].toUpperCase()
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-zinc-100">{e.title}</span>
                      <span suppressHydrationWarning className={cn("block truncate text-xs", isUnderway(e) ? "text-emerald-300" : "text-sky-400")}>
                        {isUnderway(e) ? "Happening now" : formatStart(e.scheduled_start)}
                      </span>
                      <span className="block truncate text-xs text-zinc-500">{e.group_name}</span>
                    </span>
                    <ChevronRight className="h-4 w-4 shrink-0 text-zinc-500" aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </FlowSheet>
      )}
    </>
  );
}
