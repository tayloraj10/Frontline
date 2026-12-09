"use client";

import { useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { getEventTimeWarnings } from "@/lib/eventTimeChecks";

// Nothing outside React pushes changes, so there is nothing to subscribe to.
const subscribe = () => () => {};

/** Inline warnings under the date fields in the create and edit forms. */
export function EventTimeFormWarnings({
  start,
  end,
  flagPast,
  flagOddMinutes,
}: {
  start: string;
  end: string;
  flagPast: boolean;
  flagOddMinutes: boolean;
}) {
  // An end at or before the start already has its own blocking error in the forms.
  if (start && end && new Date(end) <= new Date(start)) return null;
  const warnings = getEventTimeWarnings(start, end || null, { flagPast, flagOddMinutes });
  if (warnings.length === 0) return null;
  return (
    <div role="status" className="rounded-2xl bg-amber-500/10 ring-1 ring-inset ring-amber-500/30 px-4 py-3 space-y-1">
      <p className="text-sm font-semibold text-amber-300">Double-check the time</p>
      {warnings.map((w) => (
        <p key={w} className="text-xs text-zinc-300">{w}</p>
      ))}
      <p className="text-xs text-zinc-500">If this is intentional, you can continue.</p>
    </div>
  );
}

/**
 * Dismissable organizer-only warning on the event page. Dismissal is remembered on this
 * device for the exact start/end pair, so a later time change is checked again.
 */
export function EventTimeBanner({
  eventId,
  start,
  end,
  editHref,
}: {
  eventId: string;
  start: string | null;
  end: string | null;
  editHref: string;
}) {
  const storageKey = `cleanup-time-warning:${eventId}`;
  const signature = `${start}|${end}`;
  const [dismissedSignature, setDismissedSignature] = useState<string | null>(null);

  // Empty on the server: depends on localStorage and the viewer's time zone.
  // Joined into one string so the snapshot stays equal between renders.
  const stored = useSyncExternalStore(
    subscribe,
    () =>
      window.localStorage.getItem(storageKey) === signature
        ? ""
        : getEventTimeWarnings(start, end).join("|"),
    () => "",
  );

  if (!stored || dismissedSignature === signature) return null;
  const warnings = stored.split("|");

  return (
    <div role="status" className="mt-2 rounded-2xl bg-amber-500/10 ring-1 ring-inset ring-amber-500/30 px-4 py-3.5">
      <p className="text-sm font-semibold text-amber-300">Is this event time right?</p>
      <div className="mt-1 space-y-1">
        {warnings.map((w) => (
          <p key={w} className="text-sm text-zinc-300">{w}</p>
        ))}
      </div>
      <p className="mt-1 text-xs text-zinc-500">Only organizers see this.</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Link
          href={editHref}
          className="inline-flex items-center min-h-11 px-4 rounded-full bg-zinc-100 text-sm font-bold text-zinc-900 hover:bg-white active:bg-white active:scale-[0.97] transition-[background-color,transform] duration-150 touch-manipulation"
        >
          Edit event
        </Link>
        <button
          type="button"
          onClick={() => {
            window.localStorage.setItem(storageKey, signature);
            setDismissedSignature(signature);
          }}
          className="inline-flex items-center min-h-11 px-4 rounded-full bg-zinc-800 text-sm font-semibold text-zinc-200 hover:bg-zinc-700 active:bg-zinc-700 active:scale-[0.97] transition-[background-color,transform] duration-150 touch-manipulation"
        >
          Time is correct
        </button>
      </div>
    </div>
  );
}
