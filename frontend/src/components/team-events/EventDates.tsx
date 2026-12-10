"use client";

import { useSyncExternalStore } from "react";

const noopSubscribe = () => () => {};

/** Most events are in NYC, so the server render assumes Eastern time until the browser takes over. */
const SERVER_TIME_ZONE = "America/New_York";

function formatRange(startsAt: string, endsAt: string | null, timeZone?: string): string {
  const start = new Date(startsAt);
  const end = endsAt ? new Date(endsAt) : null;
  const year = (d: Date) => d.toLocaleDateString("en-US", { year: "numeric", timeZone });
  const withYear = !!end && year(start) !== year(end);
  const fmt = (d: Date) =>
    d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: withYear ? "numeric" : undefined, timeZone });
  return end ? `${fmt(start)} to ${fmt(end)}` : `Starts ${fmt(start)}`;
}

/** Event date range in the viewer's own time zone, without a hydration mismatch. */
export default function EventDates({ startsAt, endsAt }: { startsAt: string; endsAt: string | null }) {
  const text = useSyncExternalStore(
    noopSubscribe,
    () => formatRange(startsAt, endsAt),
    () => formatRange(startsAt, endsAt, SERVER_TIME_ZONE)
  );
  return <>{text}</>;
}
