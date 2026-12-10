"use client";

import { createContext, useContext, useEffect, useState, type ReactNode, type RefObject } from "react";
import maplibregl from "maplibre-gl";
import { CircleCheck, TriangleAlert } from "lucide-react";
import { resolveTeamColor } from "@/lib/teamColors";
import type { TeamEventTeam } from "@/lib/teamEvents";

const TeamAreasContext = createContext<GeoJSON.FeatureCollection | null>(null);

/** Draws the team areas on whichever map calls this. Does nothing outside a TeamAreasProvider.
 * Call it after the effect that creates the map. */
export function useTeamAreaLayers(mapRef: RefObject<maplibregl.Map | null>) {
  const areas = useContext(TeamAreasContext);

  useEffect(() => {
    const m = mapRef.current;
    if (!m || !areas) return;
    const add = () => {
      try {
        if (!m.getSource("team-areas")) {
          // Keep the areas under a route line if one is already drawn.
          const before = m.getLayer("route-preview-buffer-fill") ? "route-preview-buffer-fill" : undefined;
          m.addSource("team-areas", { type: "geojson", data: areas });
          m.addLayer(
            {
              id: "team-areas-fill",
              type: "fill",
              source: "team-areas",
              paint: { "fill-color": ["get", "color"], "fill-opacity": ["case", ["get", "own"], 0.25, 0.1] },
            },
            before,
          );
          m.addLayer(
            {
              id: "team-areas-line",
              type: "line",
              source: "team-areas",
              paint: { "line-color": ["get", "color"], "line-width": ["case", ["get", "own"], 3, 1.5] },
            },
            before,
          );
        }
      } catch {
        // Style not ready yet: style.load or idle tries again.
      }
    };
    // style.load fires again after a basemap switch, which wipes the layers.
    m.on("style.load", add);
    m.once("idle", add);
    add();
    return () => {
      m.off("style.load", add);
      m.off("idle", add);
    };
  }, [areas, mapRef]);
}

/** Wraps a submission map: loads the team areas for it, says whether the submission is inside its
 * team's area and shows which color is which team.
 * Renders just the map when no team has areas. */
export function TeamAreasProvider({
  teamEventId,
  teams,
  teamId,
  location,
  route,
  children,
}: {
  teamEventId: string;
  teams: TeamEventTeam[];
  teamId: string | null;
  location?: { lat: number; lng: number };
  /** [lng, lat] pairs. Checked instead of location when given. */
  route?: [number, number][];
  children: ReactNode;
}) {
  const [inside, setInside] = useState<boolean | null>(null);
  const [areas, setAreas] = useState<GeoJSON.FeatureCollection | null>(null);
  const withAreas = teams.filter((t) => t.geo_unit_ids.length > 0);

  useEffect(() => {
    let cancelled = false;
    const base = process.env.NEXT_PUBLIC_FASTAPI_URL;
    Promise.all(
      withAreas.flatMap((team) =>
        team.geo_unit_ids.map(async (id) => {
          const res = await fetch(`${base}/api/geo-units/${id}/boundary`);
          if (!res.ok) throw new Error(await res.text());
          const { geometry } = (await res.json()) as { geometry: GeoJSON.Polygon | GeoJSON.MultiPolygon };
          return {
            type: "Feature" as const,
            geometry,
            properties: { color: resolveTeamColor(team.color), own: team.id === teamId },
          };
        }),
      ),
    )
      .then((features) => {
        if (cancelled || features.length === 0) return;
        setAreas({ type: "FeatureCollection", features });
      })
      // The areas are extra: the submission map still works without them.
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const team = withAreas.find((t) => t.id === teamId);

  // The same check that runs when someone submits.
  useEffect(() => {
    if (!team || (!route && !location)) return;
    const controller = new AbortController();
    const url = `${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/team-events/${teamEventId}`;
    const request = route
      ? fetch(`${url}/check-area-route`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ team_id: team.id, points: route }),
          signal: controller.signal,
        })
      : fetch(`${url}/check-area?team_id=${team.id}&lat=${location!.lat}&lng=${location!.lng}`, {
          signal: controller.signal,
        });
    request
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { has_boundary: boolean; inside: boolean } | null) => {
        if (data?.has_boundary) setInside(data.inside);
      })
      .catch(() => {});
    return () => controller.abort();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <TeamAreasContext.Provider value={areas}>
      {children}
      {team && inside !== null && (
        <p
          className={`flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium ${
            inside ? "bg-emerald-500/10 text-emerald-400" : "bg-amber-500/10 text-amber-400"
          }`}
        >
          {inside ? <CircleCheck size={16} className="shrink-0" /> : <TriangleAlert size={16} className="shrink-0" />}
          {inside
            ? `${route ? "Route is" : "Location is"} inside the ${team.name} area`
            : `${route ? "Part of the route is" : "Location is"} outside the ${team.name} area`}
        </p>
      )}
      {withAreas.length > 0 && (
        <ul className="flex flex-wrap gap-x-3 gap-y-1">
          {withAreas.map((t) => (
            <li
              key={t.id}
              className={`flex items-center gap-1.5 text-xs ${t.id === teamId ? "font-semibold text-zinc-100" : "text-zinc-500"}`}
            >
              <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: resolveTeamColor(t.color) }} />
              {t.name}
            </li>
          ))}
        </ul>
      )}
    </TeamAreasContext.Provider>
  );
}
