"use client";

import { useEffect, useState, type KeyboardEvent, type MouseEvent } from "react";

export type ActivityLocation = {
  id: string;
  kind: "contribution" | "report";
  latitude: number;
  longitude: number;
  submitted_at: string | null;
  photo_url: string | null;
  value?: number | null;
  cleanup_event_id?: string | null;
  contributor_name?: string | null;
  severity?: string | null;
};

// A request for the map to show one activity item. A new key re-runs it, so tapping the
// same card twice works. offsetX shifts the point away from a side panel.
export type ActivityFocus = ActivityLocation & { key: number; offsetX?: number };

export const ACTIVITY_FOCUS_ZOOM = 17;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHUNK = 100;

export async function fetchActivityLocations(
  contributionIds: string[],
  reportIds: string[] = [],
): Promise<ActivityLocation[]> {
  const ids = contributionIds.filter((id) => UUID_RE.test(id));
  const reports = reportIds.filter((id) => UUID_RE.test(id));
  const found: ActivityLocation[] = [];
  for (let i = 0; i < Math.max(ids.length, reports.length); i += CHUNK) {
    const params = new URLSearchParams({
      ids: ids.slice(i, i + CHUNK).join(","),
      report_ids: reports.slice(i, i + CHUNK).join(","),
    });
    const res = await fetch(`${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/contributions/activity-locations?${params}`);
    if (!res.ok) break;
    const data = (await res.json()) as { items: ActivityLocation[] };
    found.push(...data.items);
  }
  return found;
}

// Locations keyed by item id. Items with no known location are absent, so callers can use
// presence to decide whether to offer "show on map" at all.
export function useActivityLocations(
  contributionIds: (string | undefined)[],
  reportIds: string[] = [],
): Map<string, ActivityLocation> {
  const [locations, setLocations] = useState<Map<string, ActivityLocation>>(new Map());
  const contributionKey = contributionIds.filter(Boolean).join(",");
  const reportKey = reportIds.join(",");

  useEffect(() => {
    if (!contributionKey && !reportKey) return;
    let cancelled = false;
    fetchActivityLocations(contributionKey.split(","), reportKey.split(","))
      .then((items) => {
        if (!cancelled) setLocations(new Map(items.map((item) => [item.id, item])));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [contributionKey, reportKey]);

  return locations;
}

export const MAP_ROW_CLASS =
  "-mx-2 px-2 cursor-pointer hover:bg-zinc-900 active:bg-zinc-800 transition-colors duration-150 touch-manipulation";

// Makes a whole activity card open its spot on the map, without hijacking the links and
// buttons inside it.
export function mapRowProps(onShow: () => void) {
  return {
    tabIndex: 0,
    title: "Show on map",
    onClick: (e: MouseEvent<HTMLElement>) => {
      if ((e.target as HTMLElement).closest("a,button")) return;
      onShow();
    },
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
      e.preventDefault();
      onShow();
    },
  };
}
