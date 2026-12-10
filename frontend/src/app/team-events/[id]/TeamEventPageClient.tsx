"use client";

import { Select } from "@/components/ui/fields";
import FlowGuide from "@/components/walkthrough/FlowGuide";
import { useEffect, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { BarChart3, ChevronRight, ClipboardCheck, MapPin } from "lucide-react";
import Button from "@/components/ui/Button";
import { Section } from "@/components/ui/PageShell";
import EventDates from "@/components/team-events/EventDates";
import EventStatusBadge from "@/components/team-events/EventStatusBadge";
import EventDescription from "@/components/team-events/EventDescription";
import TeamAvatar from "@/components/team-events/TeamAvatar";
import { computeRanks } from "@/lib/ranking";
import { formatPoints } from "@/lib/formatPoints";
import {
  getTeamEventScoreboard,
  getMyGroupsForEvent,
  canReviewTeamEvent,
  joinTeamEvent,
  leaveTeamEvent,
  type TeamEventDetail,
  type ScoreboardEntry,
  type MyGroupForEvent,
  type CascadeMode,
} from "@/lib/teamEvents";
import { resolveTeamColor } from "@/lib/teamColors";
import TerritoryMapModal, { type TerritoryMapArea } from "@/components/geo/TerritoryMapModal";

function extractErrorMessage(err: unknown, fallback: string): string {
  if (!(err instanceof Error)) return fallback;
  try {
    const parsed = JSON.parse(err.message);
    if (parsed && typeof parsed.detail === "string") return parsed.detail;
    if (Array.isArray(parsed?.detail) && typeof parsed.detail[0]?.msg === "string") {
      return parsed.detail[0].msg.replace(/^Value error,\s*/, "");
    }
  } catch {
    // not JSON, fall through
  }
  return err.message || fallback;
}

const cardCls = "rounded-[20px] bg-zinc-900 ring-1 ring-inset ring-zinc-800/40";
const linkBtnCls = `${cardCls} flex min-h-12 flex-1 items-center justify-center gap-2 px-3 text-center text-sm font-semibold text-zinc-100 transition-[background-color,transform] duration-150 hover:bg-zinc-800/70 active:scale-[0.98] touch-manipulation`;

const Lightbox = dynamic(() => import("@/components/Lightbox"), { ssr: false });

function Choice({ selected, onSelect, children }: { selected: boolean; onSelect: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={`flex min-h-11 w-full items-center gap-3 rounded-2xl px-3 py-2 text-left text-sm transition-[background-color,transform] duration-150 active:scale-[0.98] touch-manipulation ${
        selected ? "bg-emerald-400/10 text-zinc-100 ring-1 ring-inset ring-emerald-400/50" : "bg-zinc-800/60 text-zinc-400"
      }`}
    >
      <span className={`h-4 w-4 shrink-0 rounded-full border-2 ${selected ? "border-emerald-400 bg-emerald-400" : "border-zinc-600"}`} />
      <span className="min-w-0">{children}</span>
    </button>
  );
}

export default function TeamEventPageClient({
  initialEvent,
  userId,
  initialViewerTeamId,
  initialViewerRepresentingGroupId,
  isSiteAdmin = false,
}: {
  initialEvent: TeamEventDetail;
  userId: string | null;
  initialViewerTeamId: string | null;
  initialViewerRepresentingGroupId: string | null;
  isSiteAdmin?: boolean;
}) {
  const [event, setEvent] = useState(initialEvent);
  const [viewerTeamId, setViewerTeamId] = useState(initialViewerTeamId);
  const [viewerRepresentingGroupId, setViewerRepresentingGroupId] = useState(initialViewerRepresentingGroupId);
  const [scoreboard, setScoreboard] = useState<ScoreboardEntry[] | null>(null);
  const [myGroups, setMyGroups] = useState<MyGroupForEvent[] | null>(null);
  const [canReview, setCanReview] = useState(false);
  const [joiningTeamId, setJoiningTeamId] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [joinAs, setJoinAs] = useState<"self" | string>("self");
  const [changingJoin, setChangingJoin] = useState(false);
  const [groupOptInOpen, setGroupOptInOpen] = useState<string | null>(null);
  const [groupOptInTeamId, setGroupOptInTeamId] = useState<string>("");
  const [groupOptInCascade, setGroupOptInCascade] = useState<CascadeMode>("cascade_all_members");
  const [groupOptInSaving, setGroupOptInSaving] = useState(false);
  const [territoryMapTeamId, setTerritoryMapTeamId] = useState<string | null>(null);
  const [groupLeavingId, setGroupLeavingId] = useState<string | null>(null);
  const [enlargedUrl, setEnlargedUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      getTeamEventScoreboard(event.id)
        .then((rows) => {
          if (!cancelled) setScoreboard(rows);
        })
        .catch(() => {
          // scoreboard is a nice-to-have; ignore transient failures
        });
    };
    load();
    const interval = setInterval(load, 15000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [event.id]);

  useEffect(() => {
    if (!userId) return;
    getMyGroupsForEvent({ teamEventId: event.id, userId }).then(setMyGroups).catch(() => setMyGroups([]));
    canReviewTeamEvent({ teamEventId: event.id, userId }).then(setCanReview).catch(() => setCanReview(false));
  }, [event.id, userId]);

  const refreshGroupParticipants = async () => {
    const res = await fetch(`${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/team-events/${event.id}`, { cache: "no-store" });
    if (res.ok) setEvent(await res.json());
    if (userId) getMyGroupsForEvent({ teamEventId: event.id, userId }).then(setMyGroups).catch(() => {});
  };

  const handleJoin = async (teamId: string) => {
    if (!userId) return;
    const representingGroupId = joinAs === "self" ? null : joinAs;
    setJoiningTeamId(teamId);
    setError(null);
    try {
      const result = await joinTeamEvent({
        teamEventId: event.id,
        teamId: representingGroupId ? undefined : teamId,
        requestingUserId: userId,
        userId,
        representingGroupId,
      });
      setViewerTeamId(result.team_id);
      setViewerRepresentingGroupId(representingGroupId);
      setChangingJoin(false);
    } catch (err) {
      setError(extractErrorMessage(err, "Failed to join team"));
    } finally {
      setJoiningTeamId(null);
    }
  };

  const handleLeave = async () => {
    if (!userId) return;
    setLeaving(true);
    setError(null);
    try {
      await leaveTeamEvent({ teamEventId: event.id, requestingUserId: userId });
      setViewerTeamId(null);
      setViewerRepresentingGroupId(null);
    } catch (err) {
      setError(extractErrorMessage(err, "Failed to leave event"));
    } finally {
      setLeaving(false);
    }
  };

  const handleGroupOptIn = async (groupId: string) => {
    if (!userId || !groupOptInTeamId) return;
    setGroupOptInSaving(true);
    setError(null);
    try {
      await joinTeamEvent({
        teamEventId: event.id,
        teamId: groupOptInTeamId,
        requestingUserId: userId,
        participantType: "group",
        groupId,
        cascadeMode: groupOptInCascade,
      });
      setGroupOptInOpen(null);
      await refreshGroupParticipants();
    } catch (err) {
      setError(extractErrorMessage(err, "Failed to opt group in"));
    } finally {
      setGroupOptInSaving(false);
    }
  };

  const handleGroupLeave = async (groupId: string) => {
    if (!userId) return;
    setGroupLeavingId(groupId);
    setError(null);
    try {
      await leaveTeamEvent({ teamEventId: event.id, requestingUserId: userId, groupId });
      await refreshGroupParticipants();
    } catch (err) {
      setError(extractErrorMessage(err, "Failed to withdraw group"));
    } finally {
      setGroupLeavingId(null);
    }
  };

  const isCancelled = event.status === "cancelled";
  const canJoin = userId && !isCancelled && (event.status === "draft" || event.status === "active");
  const scoreByTeam = new Map((scoreboard ?? []).map((s) => [s.team_id, s]));
  const maxValue = Math.max(1, ...(scoreboard ?? []).map((s) => s.total_value));
  const teamNameById = new Map(event.teams.map((t) => [t.id, t.name]));
  const groupParticipantByGroupId = new Map(event.group_participants.map((g) => [g.group_id, g]));
  const eligibleRepresentGroups = (myGroups ?? []).filter((g) => g.joined_team_id);
  const currentRepresentingGroup = viewerRepresentingGroupId
    ? (myGroups ?? []).find((g) => g.group_id === viewerRepresentingGroupId)
    : null;
  const showJoinFlow = canJoin && (!viewerTeamId || changingJoin);
  const viewerTeam = event.teams.find((t) => t.id === viewerTeamId);
  const totalValueFor = (teamId: string) => scoreByTeam.get(teamId)?.total_value ?? 0;
  // Stable sort: tied teams keep the order they were created in.
  const standings = [...event.teams].sort((a, b) => totalValueFor(b.id) - totalValueFor(a.id));
  const ranks = computeRanks(standings, (t) => totalValueFor(t.id));
  const hasScores = standings.some((t) => totalValueFor(t.id) > 0);
  const representGroup = eligibleRepresentGroups.find((g) => g.group_id === joinAs);

  const joinAsCard = (
    <div className={`${cardCls} space-y-2 p-4`} role="radiogroup" aria-label="Join as">
      <p className="font-display text-base font-extrabold tracking-tight text-zinc-100">Join as</p>
      <Choice selected={joinAs === "self"} onSelect={() => setJoinAs("self")}>
        Myself, no group
      </Choice>
      {eligibleRepresentGroups.map((g) => (
        <Choice key={g.group_id} selected={joinAs === g.group_id} onSelect={() => setJoinAs(g.group_id)}>
          Representing {g.group_name} ({teamNameById.get(g.joined_team_id!) ?? g.joined_team_id})
        </Choice>
      ))}
      {representGroup && (
        <Button className="w-full" onClick={() => handleJoin(representGroup.joined_team_id!)} loading={joiningTeamId !== null}>
          Join representing {representGroup.group_name}
        </Button>
      )}
      {changingJoin && joinAs === "self" && viewerTeam && (
        <>
          <Button className="w-full" onClick={() => handleJoin(viewerTeam.id)} loading={joiningTeamId !== null}>
            Join as myself on {viewerTeam.name}
          </Button>
          <p className="text-center text-xs text-zinc-500">To change teams too, tap Join on a team above.</p>
        </>
      )}
      {changingJoin && (
        <Button variant="ghost" className="w-full" onClick={() => setChangingJoin(false)}>
          Cancel
        </Button>
      )}
    </div>
  );

  return (
    <div className="space-y-6">
      <div>
        {event.image_url && (
          <button
            type="button"
            onClick={() => setEnlargedUrl(event.image_url)}
            aria-label="Enlarge event photo"
            className="mb-4 block w-full cursor-zoom-in touch-manipulation"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={event.image_url} alt="" className="h-44 w-full rounded-[20px] object-cover sm:h-60" />
          </button>
        )}
        <EventStatusBadge status={event.status} startsAt={event.starts_at} endsAt={event.ends_at} />
        <div className="mt-2 flex items-start justify-between gap-3">
          <h1 className="min-w-0 font-display text-3xl font-extrabold leading-tight tracking-tight text-zinc-50 text-balance break-words">
            {event.title}
          </h1>
          <FlowGuide
            id="team-events"
            autoOpen
            variant="icon"
            label="How does this work?"
            roles={[...(canReview ? ["reviewer"] : []), ...(isSiteAdmin ? ["admin"] : [])]}
          />
        </div>
        <p className="mt-1.5 text-sm text-zinc-400">
          <EventDates startsAt={event.starts_at} endsAt={event.ends_at} />
        </p>
      </div>

      {event.description && <EventDescription text={event.description} />}

      <div className="flex gap-2">
        {canReview ? (
          <Link href={`/team-events/${event.id}/stats`} className={linkBtnCls}>
            <BarChart3 className="h-5 w-5 shrink-0 text-emerald-400" />
            Stats and leaderboard
          </Link>
        ) : (
          <Link
            href={`/team-events/${event.id}/stats`}
            className={`${cardCls} flex flex-1 items-center gap-3 p-3 transition-[background-color,transform] duration-150 hover:bg-zinc-800/70 active:scale-[0.98] touch-manipulation`}
          >
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-emerald-400/10">
              <BarChart3 className="h-5 w-5 text-emerald-400" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-zinc-100">Stats and leaderboard</span>
              <span className="block text-xs text-zinc-400">Scores, photos and areas cleaned</span>
            </span>
            <ChevronRight className="h-5 w-5 shrink-0 text-zinc-500" />
          </Link>
        )}
        {canReview && (
          <Link href={`/team-events/${event.id}/review`} className={linkBtnCls}>
            <ClipboardCheck className="h-5 w-5 shrink-0 text-emerald-400" />
            Review submissions
          </Link>
        )}
      </div>

      {error && <p className="text-sm text-red-400">{error}</p>}

      {showJoinFlow && !viewerTeamId && eligibleRepresentGroups.length > 0 && joinAsCard}

      <Section title={hasScores ? "Standings" : "Teams"} className="mb-0">
        {!hasScores && event.status === "active" && (
          <p className="-mt-2 mb-3 text-sm text-zinc-400">No points yet. The first cleanup takes the lead.</p>
        )}
        <ul className="space-y-3">
          {standings.map((team, i) => {
            const score = scoreByTeam.get(team.id);
            const isMyTeam = viewerTeamId === team.id && !changingJoin;
            const color = resolveTeamColor(team.color);
            const pct = ((score?.total_value ?? 0) / maxValue) * 100;
            const areaLabel =
              team.geo_display_names.length === 1 && team.geo_display_names[0] === team.name
                ? "View area"
                : team.geo_display_names.join(", ");
            const submissions = score?.submission_count ?? 0;
            return (
              <li key={team.id} className={`${cardCls} p-4`} style={isMyTeam ? { boxShadow: `inset 0 0 0 2px ${color}` } : undefined}>
                <div className="flex items-center gap-3">
                  {hasScores && (
                    <span className="w-5 shrink-0 text-center font-display text-lg font-extrabold tabular-nums text-zinc-400">
                      {ranks[i]}
                    </span>
                  )}
                  {team.logo_url ? (
                    <button
                      type="button"
                      onClick={() => setEnlargedUrl(team.logo_url)}
                      aria-label={`Enlarge ${team.name}'s logo`}
                      className="shrink-0 cursor-zoom-in rounded-full touch-manipulation"
                    >
                      <TeamAvatar name={team.name} color={team.color} logoUrl={team.logo_url} />
                    </button>
                  ) : (
                    <TeamAvatar name={team.name} color={team.color} />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-zinc-100 break-words">{team.name}</p>
                    <p className="text-xs text-zinc-500">
                      {isMyTeam && <span className="font-semibold text-emerald-400">Your team · </span>}
                      {submissions} {submissions === 1 ? "submission" : "submissions"}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="font-display text-xl font-extrabold leading-tight tabular-nums text-zinc-50">
                      {formatPoints(score?.total_value ?? 0)}
                    </p>
                    <p className="text-[11px] uppercase tracking-wider text-zinc-500">pts</p>
                  </div>
                </div>
                <div className="mt-3 h-2 overflow-hidden rounded-full bg-zinc-800">
                  <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${pct}%`, backgroundColor: color }} />
                </div>
                <div className="flex items-center justify-between gap-3">
                  {team.geo_display_names.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => setTerritoryMapTeamId(team.id)}
                      aria-label={`Show ${team.name}'s area on the map`}
                      className="-mb-2 mt-1 inline-flex min-h-11 min-w-0 items-center gap-1.5 text-left text-xs font-medium text-zinc-400 hover:text-zinc-100 touch-manipulation"
                    >
                      <MapPin className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{areaLabel}</span>
                    </button>
                  ) : (
                    <span />
                  )}
                  {showJoinFlow && joinAs === "self" && (
                    <Button
                      variant="secondary"
                      className="mt-3 shrink-0"
                      onClick={() => handleJoin(team.id)}
                      disabled={joiningTeamId !== null}
                      loading={joiningTeamId === team.id}
                      aria-label={`${viewerTeamId === team.id ? "Stay on" : "Join"} ${team.name}`}
                    >
                      {viewerTeamId === team.id ? "Stay" : "Join"}
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </Section>

      {!userId && !isCancelled && (
        <Link
          href={`/login?next=/team-events/${event.id}`}
          className="flex min-h-12 items-center justify-center rounded-2xl bg-emerald-400 px-5 text-sm font-bold text-emerald-950 transition-[background-color,transform] duration-150 hover:bg-emerald-300 active:scale-[0.97] touch-manipulation"
        >
          Log in to join a team
        </Link>
      )}

      {userId && viewerTeamId && !isCancelled && !changingJoin && (
        <div className={`${cardCls} space-y-3 p-4`}>
          <div className="flex items-center gap-3">
            {viewerTeam && <TeamAvatar name={viewerTeam.name} color={viewerTeam.color} logoUrl={viewerTeam.logo_url} />}
            <p className="min-w-0 font-display text-base font-extrabold tracking-tight text-zinc-100">
              You&apos;re on {viewerTeam?.name ?? "a team"}
              {currentRepresentingGroup ? `, representing ${currentRepresentingGroup.group_name}` : ""}
            </p>
          </div>
          {event.status === "active" && (
            <p className="text-sm text-zinc-400">
              {event.submission_mode === "manual_opt_in"
                ? "Log a cleanup as usual and check the box to count it for this event."
                : "Cleanups you log while this event is live count for your team automatically."}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {canJoin && (currentRepresentingGroup || eligibleRepresentGroups.length > 0) && (
              <Button
                variant="secondary"
                onClick={() => {
                  // Preselect where they are switching to, not where they already are.
                  setJoinAs(currentRepresentingGroup ? "self" : eligibleRepresentGroups[0].group_id);
                  setChangingJoin(true);
                }}
              >
                {currentRepresentingGroup ? "Switch to myself" : "Switch to a group"}
              </Button>
            )}
            <Button variant="ghost" onClick={handleLeave} loading={leaving}>
              Leave event
            </Button>
          </div>
        </div>
      )}

      {changingJoin && joinAsCard}

      {userId && myGroups && myGroups.length > 0 && (
        <div className={`${cardCls} space-y-3 p-4`}>
          <p className="font-display text-base font-extrabold tracking-tight text-zinc-100">Your groups</p>
          {myGroups.map((g) => {
            const gp = groupParticipantByGroupId.get(g.group_id);
            return (
              <div key={g.group_id} className="text-sm space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-zinc-200">{g.group_name}</span>
                  {gp ? (
                    <span className="text-xs text-zinc-500">
                      Joined {teamNameById.get(gp.team_id) ?? gp.team_id} ·{" "}
                      {gp.cascade_mode === "cascade_all_members" ? "all members" : "opt-in"}
                    </span>
                  ) : (
                    <span className="text-xs text-zinc-600">Not in this event</span>
                  )}
                </div>
                {g.is_admin && gp && (
                  <Button variant="destructive" onClick={() => handleGroupLeave(g.group_id)} loading={groupLeavingId === g.group_id}>
                    Withdraw group
                  </Button>
                )}
                {g.is_admin && !gp && canJoin && (
                  <div>
                    {groupOptInOpen === g.group_id ? (
                      <div className="space-y-2">
                        <Select bare
                          value={groupOptInTeamId}
                          onChange={(e) => setGroupOptInTeamId(e.target.value)}
                          aria-label="Team"
                          className="min-h-11 w-full rounded-2xl border border-zinc-800 bg-zinc-950 px-3 text-sm text-zinc-100"
                        >
                          <option value="">Choose a team…</option>
                          {event.teams.map((t) => (
                            <option key={t.id} value={t.id}>{t.name}</option>
                          ))}
                        </Select>
                        <div className="space-y-2" role="radiogroup" aria-label="How members join">
                          <Choice selected={groupOptInCascade === "cascade_all_members"} onSelect={() => setGroupOptInCascade("cascade_all_members")}>
                            All members join automatically
                          </Choice>
                          <Choice selected={groupOptInCascade === "individual_opt_in"} onSelect={() => setGroupOptInCascade("individual_opt_in")}>
                            Members opt in themselves
                          </Choice>
                        </div>
                        <div className="flex gap-2">
                          <Button onClick={() => handleGroupOptIn(g.group_id)} disabled={!groupOptInTeamId} loading={groupOptInSaving}>
                            Confirm
                          </Button>
                          <Button variant="ghost" onClick={() => setGroupOptInOpen(null)}>
                            Cancel
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <Button
                        variant="secondary"
                        onClick={() => {
                          setGroupOptInOpen(g.group_id);
                          setGroupOptInTeamId("");
                          setGroupOptInCascade("cascade_all_members");
                        }}
                      >
                        Add group to event
                      </Button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {enlargedUrl && (
        <Lightbox images={[enlargedUrl]} index={0} onClose={() => setEnlargedUrl(null)} onNavigate={() => {}} upscale />
      )}

      {territoryMapTeamId &&
        (() => {
          const mapTeam = event.teams.find((t) => t.id === territoryMapTeamId);
          if (!mapTeam) return null;
          const areas: TerritoryMapArea[] = mapTeam.geo_unit_ids.map((geoUnitId, i) => ({
            geoUnitId,
            displayName: mapTeam.geo_display_names[i] ?? geoUnitId,
            color: resolveTeamColor(mapTeam.color),
          }));
          return (
            <TerritoryMapModal
              title={`${mapTeam.name}'s assigned area${areas.length > 1 ? "s" : ""}`}
              areas={areas}
              onClose={() => setTerritoryMapTeamId(null)}
            />
          );
        })()}
    </div>
  );
}
