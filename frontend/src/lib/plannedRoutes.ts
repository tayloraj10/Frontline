// Organizer-planned routes for a split cleanup event ("Route A", "Route B").
// Not to be confused with the GPS routes attendees track while cleaning.
import { createClient } from "@/lib/supabase/client";
import type { RouteLineString } from "@/lib/cleanupRoutes";

export interface PlannedRouteLeader {
  user_id: string;
  username: string | null;
  display_name: string | null;
  avatar_url: string | null;
}

export interface PlannedRoute {
  id: string;
  name: string;
  color: string;
  capacity: number | null;
  route: RouteLineString;
  buffer: GeoJSON.Polygon;
  assigned_count: number;
  leader: PlannedRouteLeader | null;
}

export type RouteAssignmentMode = "self" | "auto";

// Mirrors COLORS in backend/app/services/planned_routes.py, which rejects anything else.
export const ROUTE_COLORS = [
  { value: "#2563eb", label: "Blue" },
  { value: "#ea580c", label: "Orange" },
  { value: "#16a34a", label: "Green" },
  { value: "#9333ea", label: "Purple" },
  { value: "#dc2626", label: "Red" },
  { value: "#0891b2", label: "Teal" },
  { value: "#ca8a04", label: "Gold" },
  { value: "#db2777", label: "Pink" },
  { value: "#4f46e5", label: "Indigo" },
  { value: "#65a30d", label: "Lime" },
  { value: "#92400e", label: "Brown" },
  { value: "#475569", label: "Slate" },
];

async function authed<T>(path: string, method: string, body?: unknown): Promise<T> {
  const { data } = await createClient().auth.getSession();
  const res = await fetch(`${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/cleanup-events/${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${data.session?.access_token}`,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json() as Promise<T>;
}

export function plannedRouteErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error) {
    try {
      const detail = JSON.parse(err.message)?.detail;
      if (typeof detail === "string") return detail;
    } catch {
      // not a JSON error body
    }
  }
  return fallback;
}

export function createPlannedRoute(
  cleanupId: string,
  body: { route: RouteLineString; name?: string; capacity?: number | null; color?: string },
) {
  return authed<{ id: string }>(`${cleanupId}/planned-routes`, "POST", body);
}

export function updatePlannedRoute(
  cleanupId: string,
  routeId: string,
  body: {
    route?: RouteLineString;
    name?: string;
    capacity?: number | null;
    leader_user_id?: string | null;
    color?: string;
  },
) {
  return authed<{ id: string }>(`${cleanupId}/planned-routes/${routeId}`, "PATCH", body);
}

export function deletePlannedRoute(cleanupId: string, routeId: string) {
  return authed<{ deleted: boolean }>(`${cleanupId}/planned-routes/${routeId}`, "DELETE");
}

export function moveMeetupPoint(cleanupId: string, latitude: number, longitude: number) {
  return authed<{ latitude: number; longitude: number }>(`${cleanupId}/planned-routes-meetup`, "PUT", {
    latitude,
    longitude,
  });
}

export function setRouteAssignmentMode(cleanupId: string, mode: RouteAssignmentMode) {
  return authed<{ mode: RouteAssignmentMode }>(`${cleanupId}/route-assignment-mode`, "PUT", { mode });
}

export function setMyPlannedRoute(cleanupId: string, plannedRouteId: string | null) {
  return authed<{ needs_route: boolean }>(`${cleanupId}/my-planned-route`, "PUT", {
    planned_route_id: plannedRouteId,
  });
}

export function joinFriendsRoute(cleanupId: string, friendUserId: string) {
  return authed<{ needs_route: boolean }>(`${cleanupId}/my-planned-route/friend`, "PUT", {
    friend_user_id: friendUserId,
  });
}

export function assignPlannedRoute(
  cleanupId: string,
  userIds: string[],
  plannedRouteId: string | null,
  locked = true,
) {
  return authed<{ moved: number }>(`${cleanupId}/route-assignments`, "PUT", {
    user_ids: userIds,
    planned_route_id: plannedRouteId,
    locked,
  });
}

export function autoAssignPlannedRoutes(
  cleanupId: string,
  options: { rebalance?: boolean; checkedInOnly?: boolean } = {},
) {
  return authed<{ placed: number; unassigned: number }>(`${cleanupId}/route-assignments/auto`, "POST", {
    rebalance: options.rebalance ?? false,
    checked_in_only: options.checkedInOnly ?? false,
  });
}
