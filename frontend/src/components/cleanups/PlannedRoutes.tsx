"use client";

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { ChevronDown, Info, Lock, LockOpen } from "lucide-react";
import Avatar from "@/components/ui/Avatar";
import ConfirmModal from "@/components/ui/ConfirmModal";
import { Select } from "@/components/ui/fields";
import Spinner from "@/components/ui/Spinner";
import type { CleanupEventRsvp } from "@/lib/cleanupEvents";
import {
  assignPlannedRoute,
  autoAssignPlannedRoutes,
  createPlannedRoute,
  deletePlannedRoute,
  joinFriendsRoute,
  moveMeetupPoint,
  plannedRouteErrorMessage,
  setMyPlannedRoute,
  setRouteAssignmentMode,
  updatePlannedRoute,
  ROUTE_COLORS,
  type PlannedRoute,
  type RouteAssignmentMode,
} from "@/lib/plannedRoutes";

const RoutePicker = dynamic(() => import("@/components/map/RoutePicker"), {
  ssr: false,
  loading: () => <div className="h-[360px] rounded-xl bg-zinc-800 animate-pulse" />,
});

const PlannedRoutesMap = dynamic(() => import("@/components/map/PlannedRoutesMap"), {
  ssr: false,
  loading: () => <div className="h-[360px] rounded-xl bg-zinc-800 animate-pulse" />,
});

const MAX_ROUTES = 20;

const cardClass = "rounded-[20px] bg-zinc-900 p-4 space-y-3";
const inputClass =
  "w-full min-h-11 bg-zinc-900 border border-zinc-700 rounded-xl px-3 py-2.5 text-zinc-100 text-base sm:text-sm focus:outline-none focus:border-zinc-500";
const primaryClass =
  "min-h-12 px-5 text-sm font-bold bg-zinc-100 text-zinc-900 hover:bg-white active:scale-[0.97] disabled:opacity-40 rounded-full touch-manipulation";
const secondaryClass =
  "min-h-11 px-4 rounded-full bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 text-sm font-semibold text-zinc-200 touch-manipulation";

const personName = (p: { display_name: string | null; username: string | null }) =>
  p.display_name ?? p.username ?? "Unknown";

// Runs one action at a time, then reloads the event. Reloads on failure too, since
// a refusal ("That route is full") usually means the page is out of date.
// The bottom margin keeps the buttons above the tab bar when scrolled to.
const editorClass = "space-y-3 border-t border-zinc-800 pt-3 scroll-mb-[calc(var(--bottom-nav-h,0px)+1rem)]";

function useRouteAction(onChanged: () => Promise<unknown> | void) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async (key: string, action: () => Promise<unknown>) => {
    setBusy(key);
    setError(null);
    try {
      await action();
      await onChanged();
      return true;
    } catch (err) {
      setError(plannedRouteErrorMessage(err, "Something went wrong. Please try again."));
      await onChanged();
      return false;
    } finally {
      setBusy(null);
    }
  };

  return { busy, error, run };
}

function RouteDot({ color }: { color: string }) {
  return <span className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: color }} aria-hidden />;
}

const isFull = (r: PlannedRoute) => r.capacity != null && r.assigned_count >= r.capacity;

function spotsLabel(r: PlannedRoute) {
  const people = `${r.assigned_count} ${r.assigned_count === 1 ? "person" : "people"}`;
  if (r.capacity == null) return people;
  const left = Math.max(r.capacity - r.assigned_count, 0);
  return `${people} · ${left === 0 ? "Full" : `${left} ${left === 1 ? "spot" : "spots"} left`}`;
}

/** Expandable list of the people on one route. */
function RouteRoster({
  routeId,
  rsvps,
  showLocks = false,
}: {
  routeId: string;
  rsvps: CleanupEventRsvp[];
  showLocks?: boolean;
}) {
  const [open, setOpen] = useState(false);
  // Matches who takes a spot, so the list agrees with the route's count.
  const people = rsvps
    .filter((p) => p.planned_route_id === routeId && (p.status === "going" || p.checked_in_at))
    .sort((a, b) => personName(a).localeCompare(personName(b)));
  if (people.length === 0) return null;
  return (
    <div className="border-t border-zinc-800">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex min-h-11 w-full items-center justify-between gap-2 text-xs font-semibold text-zinc-300 touch-manipulation"
      >
        Who&apos;s on this route
        <ChevronDown size={16} aria-hidden className={`text-zinc-400 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <ul className="max-h-60 space-y-2 overflow-y-auto pb-1">
          {people.map((p) => (
            <li key={p.user_id} className="flex items-center gap-2 min-w-0">
              <Avatar avatarUrl={p.avatar_url} name={personName(p)} username={p.username} size="xs" />
              <span className="min-w-0 flex-1 truncate text-sm text-zinc-200">{personName(p)}</span>
              {showLocks && p.route_locked && (
                <Lock size={14} role="img" aria-label="Locked to this route" className="shrink-0 text-zinc-400" />
              )}
              {p.checked_in_at && <span className="shrink-0 text-xs text-emerald-400">✓ checked in</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Attendee view: the list of routes, the viewer's own, and picking in "self" mode. */
export function PlannedRoutesPicker({
  cleanupId,
  routes,
  mode,
  myRouteId,
  canPick,
  checkedIn,
  isCancelled,
  friends,
  rsvps,
  onChanged,
}: {
  cleanupId: string;
  routes: PlannedRoute[];
  mode: RouteAssignmentMode;
  myRouteId: string | null;
  /** Other checked-in attendees who have a route, for "Here with a friend?". */
  friends: CleanupEventRsvp[];
  rsvps: CleanupEventRsvp[];
  /** Viewer is going or checked in, so they take a spot on a route. */
  canPick: boolean;
  checkedIn: boolean;
  isCancelled: boolean;
  onChanged: () => Promise<unknown> | void;
}) {
  const { busy, error, run } = useRouteAction(onChanged);
  const [friendId, setFriendId] = useState("");
  const [showFriend, setShowFriend] = useState(false);
  if (routes.length === 0) return null;
  // Only reloads the event, picking up moves made by the organizer.
  const reload = () => run("refresh", async () => {});

  const mine = routes.find((r) => r.id === myRouteId) ?? null;
  const allFull = routes.every(isFull);

  let message: string | null = null;
  if (mine) {
    message = `You are on ${mine.name}.`;
  } else if (!isCancelled) {
    if (allFull) {
      message = canPick
        ? "All routes are full. You can still check in and take part, and the organizer will place you."
        : "All routes are full. You can still RSVP and check in, and the organizer will place you.";
    } else if (mode === "auto") {
      message = checkedIn
        ? "You don't have a route yet. The organizer will place you."
        : "Routes are assigned automatically. You get yours when you check in. Here with friends? Have everyone check in first, then you can get on the same route.";
    } else {
      message = canPick ? "Pick your route." : "RSVP or check in to pick a route.";
    }
  }

  return (
    <div className={cardClass}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-zinc-100">Routes</h3>
        <button type="button" disabled={busy !== null} onClick={reload} className={secondaryClass}>
          {busy === "refresh" ? <Spinner /> : "Refresh"}
        </button>
      </div>
      {message && <p className="text-sm text-zinc-400">{message}</p>}
      {mode === "auto" && !isCancelled && (
        <p className="text-xs text-zinc-500">
          When the organizer says routes are assigned or changed, tap Refresh to see yours.
        </p>
      )}
      <ul className="space-y-2">
        {routes.map((r) => {
          const selected = r.id === myRouteId;
          return (
            <li
              key={r.id}
              className={`rounded-xl px-3 border ${selected ? "border-zinc-300 bg-zinc-800" : "border-zinc-800"}`}
            >
              <div className="flex items-center gap-3 py-2.5">
                <RouteDot color={r.color} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-zinc-100 truncate">{r.name}</p>
                  <p className="text-xs text-zinc-500">{spotsLabel(r)}</p>
                  {r.leader && (
                    <div className="mt-1 flex items-center gap-1.5 min-w-0">
                      <Avatar
                        avatarUrl={r.leader.avatar_url}
                        name={personName(r.leader)}
                        username={r.leader.username}
                        size="xs"
                      />
                      <span className="text-xs text-zinc-400 truncate">Led by {personName(r.leader)}</span>
                    </div>
                  )}
                </div>
                {mode === "self" && canPick && !isCancelled && (
                  <button
                    type="button"
                    disabled={busy !== null || (!selected && isFull(r))}
                    onClick={() => run(r.id, () => setMyPlannedRoute(cleanupId, selected ? null : r.id))}
                    className={`${secondaryClass} shrink-0`}
                  >
                    {busy === r.id ? <Spinner /> : selected ? "Leave" : isFull(r) ? "Full" : mine ? "Switch" : "Pick"}
                  </button>
                )}
              </div>
              <RouteRoster routeId={r.id} rsvps={rsvps} />
            </li>
          );
        })}
      </ul>
      {mode === "auto" && checkedIn && !isCancelled && routes.length > 1 && (
        <div className="space-y-2 border-t border-zinc-800 pt-3">
          <button
            type="button"
            onClick={() => setShowFriend((v) => !v)}
            aria-expanded={showFriend}
            className="flex min-h-11 w-full items-center justify-between gap-2 text-sm font-semibold text-zinc-100 touch-manipulation"
          >
            Here with a friend?
            <ChevronDown size={18} aria-hidden className={`text-zinc-400 transition-transform ${showFriend ? "rotate-180" : ""}`} />
          </button>
          {showFriend && (
            <>
              <p className="text-xs text-zinc-500">
                Have all your friends check in first. Then choose one person, and everyone else picks them here to
                join their route (up to 5 people). You will stay together if routes are rebalanced. Don&apos;t see
                them? Tap Refresh.
              </p>
              <div className="flex gap-2">
                <div className="min-w-0 flex-1">
                  <Select
                    value={friendId}
                    onChange={(e) => setFriendId(e.target.value)}
                    aria-label="Friend who has checked in"
                  >
                    <option value="">Choose a friend</option>
                    {friends.map((f) => (
                      <option key={f.user_id} value={f.user_id}>
                        {personName(f)} ({routes.find((r) => r.id === f.planned_route_id)?.name})
                      </option>
                    ))}
                  </Select>
                </div>
                <button
                  type="button"
                  disabled={busy !== null || !friends.some((f) => f.user_id === friendId)}
                  onClick={async () => {
                    if (await run("friend", () => joinFriendsRoute(cleanupId, friendId))) setFriendId("");
                  }}
                  className={`${secondaryClass} shrink-0`}
                >
                  {busy === "friend" ? <Spinner /> : "Join them"}
                </button>
              </div>
            </>
          )}
        </div>
      )}
      {error && <p className="text-sm text-red-400">{error}</p>}
    </div>
  );
}

type Editing = {
  id: string | null;
  name: string;
  capacity: string;
  coordinates: [number, number][] | null;
  color: string;
};

/** Organizer view: split an event into routes, edit them and place people. */
export function PlannedRoutesOrganizer({
  cleanupId,
  routes,
  mode,
  rsvps,
  meetup,
  singleRoute,
  onChanged,
}: {
  cleanupId: string;
  routes: PlannedRoute[];
  mode: RouteAssignmentMode;
  rsvps: CleanupEventRsvp[];
  meetup: { lat: number; lng: number };
  /** The event's one drawn line, if it has not been split yet. */
  singleRoute: [number, number][] | null;
  onChanged: () => Promise<unknown> | void;
}) {
  const { busy, error, run } = useRouteAction(onChanged);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [deleting, setDeleting] = useState<PlannedRoute | null>(null);
  const [showPeople, setShowPeople] = useState(false);
  const [showAssignHelp, setShowAssignHelp] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [meetupDraft, setMeetupDraft] = useState<{ lat: number; lng: number } | null>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const meetupRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  // Next frame, once the closed editor has left the page. "end" goes back to the buttons at the
  // bottom of the card, for the editors opened from there.
  const scrollToCard = (block: "start" | "end" = "start") =>
    requestAnimationFrame(() => cardRef.current?.scrollIntoView({ behavior: "smooth", block }));

  // The editors open below the route list, often off screen. Scroll to their bottom so Save and
  // Cancel are in view.
  const editorKey = editing ? (editing.id ?? "new") : null;
  useEffect(() => {
    if (editorKey) editorRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [editorKey]);
  const movingMeetup = meetupDraft !== null;
  useEffect(() => {
    if (movingMeetup) meetupRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [movingMeetup]);

  // The people who take a spot on a route.
  const pool = rsvps
    .filter((r) => r.status === "going" || r.checked_in_at)
    .sort((a, b) => personName(a).localeCompare(personName(b)));
  const unassigned = pool.filter((r) => !r.planned_route_id);
  const unassignedCheckedIn = unassigned.filter((r) => r.checked_in_at);
  const totalCapacity =
    routes.length > 0 && routes.every((r) => r.capacity != null)
      ? routes.reduce((sum, r) => sum + (r.capacity ?? 0), 0)
      : null;

  const hasSingleRoute = !!singleRoute;
  // Faded on the drawing map so a new line can be placed around them.
  const otherLines =
    routes.length > 0
      ? routes.filter((r) => r.id !== editing?.id).map((r) => ({ coordinates: r.route.coordinates, color: r.color }))
      : singleRoute
        ? [{ coordinates: singleRoute, color: ROUTE_COLORS[0].value }]
        : [];
  // Same pick the server makes. Splitting a single-route event gives its line the first color.
  const nextColor = () => {
    const used = new Set(routes.map((r) => r.color));
    if (routes.length === 0 && hasSingleRoute) used.add(ROUTE_COLORS[0].value);
    return (ROUTE_COLORS.find((c) => !used.has(c.value)) ?? ROUTE_COLORS[routes.length % ROUTE_COLORS.length]).value;
  };
  const startNew = () => {
    setMeetupDraft(null);
    setEditing({ id: null, name: "", capacity: "", coordinates: null, color: nextColor() });
  };
  const startEdit = (r: PlannedRoute) => {
    setMeetupDraft(null);
    setEditing({
      id: r.id,
      name: r.name,
      capacity: r.capacity?.toString() ?? "",
      coordinates: r.route.coordinates,
      color: r.color,
    });
  };

  const saveMeetup = async () => {
    if (!meetupDraft) return;
    const ok = await run("meetup", () => moveMeetupPoint(cleanupId, meetupDraft.lat, meetupDraft.lng));
    if (ok) {
      setMeetupDraft(null);
      scrollToCard("end");
    }
  };

  const capacityValue = editing?.capacity.trim() ? Number(editing.capacity) : null;
  const capacityValid = capacityValue === null || (Number.isInteger(capacityValue) && capacityValue >= 1);
  const lineValid = (editing?.coordinates?.length ?? 0) >= 2;

  const save = async () => {
    if (!editing?.coordinates || !lineValid || !capacityValid) return;
    const route = { type: "LineString" as const, coordinates: editing.coordinates };
    const name = editing.name.trim() || undefined;
    const body = { route, name, capacity: capacityValue, color: editing.color };
    const ok = await run("save", () =>
      editing.id ? updatePlannedRoute(cleanupId, editing.id, body) : createPlannedRoute(cleanupId, body),
    );
    if (ok) {
      setEditing(null);
      scrollToCard();
    }
  };

  const autoAssign = async (action: "checked-in" | "all" | "rebalance") => {
    setResult(null);
    await run(action, async () => {
      const res = await autoAssignPlannedRoutes(cleanupId, {
        rebalance: action === "rebalance",
        checkedInOnly: action === "checked-in",
      });
      setResult(
        `Placed ${res.placed}.` + (res.unassigned > 0 ? ` ${res.unassigned} still unassigned.` : ""),
      );
    });
  };

  return (
    <div id="organizer-planned-routes" ref={cardRef} className={`${cardClass} scroll-mt-20 scroll-mb-[calc(var(--bottom-nav-h,0px)+1rem)]`}>
      <h3 className="text-sm font-bold text-zinc-100">Manage routes</h3>

      {routes.length === 0 && !editing && (
        <p className="text-sm text-zinc-400">
          {hasSingleRoute
            ? "Big turnout? Add another route to split the group. Your current route becomes Route A."
            : "Big turnout? Add routes to split the group."}
        </p>
      )}

      {routes.length > 0 && (
        <>
          <div className="space-y-1.5">
            <div className="inline-flex items-center rounded-full bg-zinc-800 p-0.5 text-xs font-semibold">
              {(["self", "auto"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  disabled={busy !== null}
                  onClick={() => m !== mode && run("mode", () => setRouteAssignmentMode(cleanupId, m))}
                  className={`min-h-10 px-4 rounded-full touch-manipulation ${
                    m === mode ? "bg-zinc-100 text-zinc-900" : "text-zinc-400"
                  }`}
                >
                  {m === "self" ? "Pick your own" : "Auto assign"}
                </button>
              ))}
            </div>
            <p className="text-xs text-zinc-500">
              {mode === "self"
                ? "People choose their own route. You can still move anyone."
                : "When people check in, they go to the route with the fewest people that still has room. Only you can move them."}
            </p>
            <p className="text-xs text-amber-400">
              After you assign or move people, ask everyone to tap Refresh on this page to see their route.
            </p>
          </div>

          <p className="text-sm text-zinc-300">
            {unassigned.length === 0
              ? "Everyone going has a route."
              : `${unassigned.length} of ${pool.length} not on a route yet.`}
          </p>
          {totalCapacity !== null && totalCapacity < pool.length && (
            <p className="text-sm text-amber-400">
              Your routes hold {totalCapacity} but {pool.length} are going. Raise a limit, add a route, or assign
              people over the limit.
            </p>
          )}

          {mode === "auto" && (
            <>
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={busy !== null || unassignedCheckedIn.length === 0}
                    onClick={() => autoAssign("checked-in")}
                    className={`${secondaryClass} !px-2`}
                  >
                    {busy === "checked-in" ? <Spinner /> : `Assign checked in (${unassignedCheckedIn.length})`}
                  </button>
                  <button
                    type="button"
                    disabled={busy !== null || unassigned.length === 0}
                    onClick={() => autoAssign("all")}
                    className={`${secondaryClass} !px-2`}
                  >
                    {busy === "all" ? <Spinner /> : `Assign all going (${unassigned.length})`}
                  </button>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => autoAssign("rebalance")}
                    className={secondaryClass}
                  >
                    {busy === "rebalance" ? <Spinner /> : "Rebalance"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAssignHelp((v) => !v)}
                    aria-expanded={showAssignHelp}
                    aria-label="What these buttons do"
                    className={`flex h-11 w-11 items-center justify-center rounded-full touch-manipulation ${
                      showAssignHelp ? "text-zinc-100" : "text-zinc-500"
                    }`}
                  >
                    <Info size={18} aria-hidden />
                  </button>
                </div>
              </div>
              {showAssignHelp && (
                <p className="text-xs text-zinc-500">
                  The numbers are people without a route. All going includes those who haven&apos;t checked in yet.
                  Rebalance reshuffles everyone who was placed automatically and also assigns anyone checked in
                  without a route. A rebalance can move people to a different route, even if the numbers are already
                  even, but locked people stay on their route.
                </p>
              )}
              {result && <p className="text-sm text-zinc-300">{result}</p>}
            </>
          )}

          <ul className="space-y-2">
            {routes.map((r) => (
              <li key={r.id} className="rounded-xl border border-zinc-800 p-3 space-y-2">
                <div className="flex items-center gap-3">
                  <RouteDot color={r.color} />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-zinc-100 truncate">{r.name}</p>
                    <p className="text-xs text-zinc-500">
                      {r.capacity == null ? spotsLabel(r) : `${r.assigned_count} of ${r.capacity}`}
                    </p>
                  </div>
                  <button type="button" onClick={() => startEdit(r)} className={secondaryClass}>
                    Edit
                  </button>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => setDeleting(r)}
                    className={`${secondaryClass} !text-red-400`}
                  >
                    Delete
                  </button>
                </div>
                <label className="block">
                  <span className="text-xs text-zinc-500">Route leader (optional)</span>
                  <Select
                    value={r.leader?.user_id ?? ""}
                    disabled={busy !== null}
                    onChange={(e) =>
                      run("leader", () =>
                        updatePlannedRoute(cleanupId, r.id, { leader_user_id: e.target.value || null }),
                      )
                    }
                  >
                    <option value="">No leader</option>
                    {pool
                      .filter((p) => p.planned_route_id === r.id || p.is_organizer)
                      .map((p) => (
                        <option key={p.user_id} value={p.user_id}>
                          {personName(p)}
                          {p.is_organizer ? " (organizer)" : ""}
                        </option>
                      ))}
                  </Select>
                </label>
                <RouteRoster routeId={r.id} rsvps={rsvps} showLocks={mode === "auto"} />
              </li>
            ))}
          </ul>

          {pool.length > 0 && (
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => setShowPeople((v) => !v)}
                aria-expanded={showPeople}
                className={`${secondaryClass} w-full`}
              >
                {showPeople ? "Hide people" : `Move people (${pool.length})`}
              </button>
              {showPeople && mode === "auto" && (
                <p className="text-xs text-zinc-500">
                  Moving someone locks them to that route. To keep friends together, put them on the same route and
                  lock each of them.
                </p>
              )}
              {showPeople && (
                <ul className="space-y-1.5 max-h-80 overflow-y-auto">
                  {[...unassigned, ...pool.filter((p) => p.planned_route_id)].map((p) => (
                    <li key={p.user_id} className="flex items-center gap-2">
                      <Avatar avatarUrl={p.avatar_url} name={personName(p)} username={p.username} size="xs" />
                      <span className="text-sm text-zinc-200 truncate flex-1">{personName(p)}</span>
                      {mode === "auto" && p.planned_route_id && (
                        <button
                          type="button"
                          // A route leader stays locked, or a rebalance could take them off their route.
                          disabled={busy !== null || routes.some((r) => r.leader?.user_id === p.user_id)}
                          onClick={() =>
                            run("lock", () =>
                              assignPlannedRoute(cleanupId, [p.user_id], p.planned_route_id!, !p.route_locked),
                            )
                          }
                          aria-pressed={!!p.route_locked}
                          aria-label={`Lock ${personName(p)} to this route`}
                          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full touch-manipulation disabled:opacity-40 ${
                            p.route_locked ? "bg-zinc-100 text-zinc-900" : "bg-zinc-800 text-zinc-400"
                          }`}
                        >
                          {p.route_locked ? <Lock size={16} aria-hidden /> : <LockOpen size={16} aria-hidden />}
                        </button>
                      )}
                      <div className="w-36 sm:w-44 shrink-0">
                        <Select
                          aria-label={`Route for ${personName(p)}`}
                          value={p.planned_route_id ?? ""}
                          disabled={busy !== null}
                          onChange={(e) =>
                            run("move", () => assignPlannedRoute(cleanupId, [p.user_id], e.target.value || null))
                          }
                        >
                          <option value="">Unassigned</option>
                          {routes.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.name}
                            </option>
                          ))}
                        </Select>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </>
      )}

      {routes.length > 0 &&
        !editing &&
        (meetupDraft ? (
          <div ref={meetupRef} className={editorClass}>
            <p className="text-sm font-semibold text-zinc-100">Move meetup point</p>
            <p className="text-xs text-zinc-500">
              Tap the map or drag the red pin. The written address does not change; edit the event for that.
            </p>
            <PlannedRoutesMap
              routes={routes}
              meetup={meetup}
              onMeetupChange={(lat, lng) => setMeetupDraft({ lat, lng })}
              heightClassName="h-[360px]"
            />
            <div className="flex gap-2">
              <button type="button" disabled={busy !== null} onClick={saveMeetup} className={`${primaryClass} flex-1`}>
                {busy === "meetup" ? <Spinner /> : "Save meetup point"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMeetupDraft(null);
                  scrollToCard("end");
                }}
                className={secondaryClass}
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <button type="button" onClick={() => setMeetupDraft(meetup)} className={`${secondaryClass} w-full`}>
            Move meetup point
          </button>
        ))}

      {editing ? (
        <div ref={editorRef} className={editorClass}>
          <p className="text-sm font-semibold text-zinc-100">{editing.id ? "Edit route" : "New route"}</p>
          <input
            type="text"
            maxLength={40}
            value={editing.name}
            onChange={(e) => setEditing({ ...editing, name: e.target.value })}
            placeholder="Name (optional)"
            aria-label="Route name"
            className={inputClass}
          />
          <input
            type="number"
            inputMode="numeric"
            min={1}
            value={editing.capacity}
            onChange={(e) => setEditing({ ...editing, capacity: e.target.value })}
            placeholder="People limit (optional)"
            aria-label="People limit"
            className={inputClass}
          />
          <div className="grid grid-cols-6 w-fit gap-1" role="radiogroup" aria-label="Route color">
            {ROUTE_COLORS.map((c) => (
              <button
                key={c.value}
                type="button"
                role="radio"
                aria-checked={editing.color === c.value}
                aria-label={c.label}
                onClick={() => setEditing({ ...editing, color: c.value })}
                className="w-11 h-11 flex items-center justify-center rounded-full touch-manipulation"
              >
                <span
                  className={`w-7 h-7 rounded-full ${
                    editing.color === c.value ? "ring-2 ring-offset-2 ring-offset-zinc-900 ring-zinc-100" : ""
                  }`}
                  style={{ backgroundColor: c.value }}
                />
              </button>
            ))}
          </div>
          <RoutePicker
            color={editing.color}
            key={editing.id ?? "new"}
            centerLat={meetup.lat}
            centerLng={meetup.lng}
            initialCoordinates={editing.coordinates}
            onChange={(coordinates) => setEditing((prev) => (prev ? { ...prev, coordinates } : prev))}
            emptyHint="Tap to start. Red pin is the meetup."
            meetup={meetup}
            otherRoutes={otherLines}
          />
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy !== null || !lineValid || !capacityValid}
              onClick={save}
              className={`${primaryClass} flex-1`}
            >
              {busy === "save" ? <Spinner /> : "Save route"}
            </button>
            <button
              type="button"
              onClick={() => {
                setEditing(null);
                scrollToCard(editing.id ? "start" : "end");
              }}
              className={secondaryClass}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        routes.length < MAX_ROUTES && (
          <button type="button" onClick={startNew} className={`${secondaryClass} w-full`}>
            {routes.length === 0 && !hasSingleRoute ? "Add a route" : "Add another route"}
          </button>
        )
      )}

      {error && <p className="text-sm text-red-400">{error}</p>}

      <ConfirmModal
        open={deleting !== null}
        title={`Delete ${deleting?.name ?? "route"}?`}
        message={
          routes.length === 2
            ? "Only one route will be left, so the event goes back to a single route and the meetup point moves to its start. Route names, limits, leaders and assignments are removed."
            : "People on this route become unassigned."
        }
        confirmLabel="Delete route"
        cancelLabel="Keep it"
        onConfirm={() => {
          const target = deleting;
          setDeleting(null);
          if (!target) return;
          if (editing?.id === target.id) setEditing(null);
          void run("delete", () => deletePlannedRoute(cleanupId, target.id));
        }}
        onCancel={() => setDeleting(null)}
      />
    </div>
  );
}
