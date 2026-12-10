"use client";

import { useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { formatPoints } from "@/lib/formatPoints";
import { getTeamEventGeoPoints, type TeamEventGeoEntry } from "@/lib/teamEvents";
import { resolveTeamColor } from "@/lib/teamColors";

const MAPTILER_KEY = process.env.NEXT_PUBLIC_MAPTILER_KEY;

const MAP_STYLES = [
  { id: "outdoor", label: "Terrain", icon: "⛰️" },
  { id: "streets", label: "Streets", icon: "🗺️" },
  { id: "hybrid", label: "Satellite", icon: "🛰️" },
];

function styleUrl(styleId: string) {
  return `https://api.maptiler.com/maps/${styleId}/style.json?key=${MAPTILER_KEY}`;
}

export default function EventTerritoryMap({
  teamEventId,
  entries,
  focusedId,
}: {
  teamEventId: string;
  entries: TeamEventGeoEntry[];
  focusedId: string | null;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const addLayersRef = useRef<(() => void) | null>(null);
  const [styleId, setStyleId] = useState("outdoor");
  const styleIdRef = useRef(styleId);
  const [dotCount, setDotCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!containerRef.current || entries.length === 0) return;
    let cancelled = false;
    const m = new maplibregl.Map({
      container: containerRef.current,
      style: styleUrl(styleIdRef.current),
      center: [-98, 39],
      zoom: 3,
      attributionControl: false,
    });
    mapRef.current = m;
    m.addControl(new maplibregl.NavigationControl(), "top-right");
    const popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 8 });

    m.on("load", async () => {
      try {
        const base = process.env.NEXT_PUBLIC_FASTAPI_URL;
        const [boundaries, points] = await Promise.all([
          Promise.all(
            entries.map(async (e) => {
              const res = await fetch(`${base}/api/geo-units/${e.geo_unit_id}/boundary`);
              if (!res.ok) throw new Error(await res.text());
              const data = (await res.json()) as { geometry: GeoJSON.Geometry };
              return { entry: e, geometry: data.geometry };
            })
          ),
          // The dots are extra, so the areas still draw if they fail to load.
          getTeamEventGeoPoints(teamEventId).catch(() => []),
        ]);
        if (cancelled) return;
        setDotCount(points.length);

        const teamsById = new Map(entries.map((e) => [e.team_id, e]));
        const territories = {
            type: "FeatureCollection",
            features: boundaries.map(({ entry, geometry }) => ({
              type: "Feature",
              geometry,
              properties: {
                geoUnitId: entry.geo_unit_id,
                displayName: entry.geo_display_name ?? entry.geo_unit_id,
                teamName: entry.team_name,
                totalValue: entry.total_value,
                submissionCount: entry.submission_count,
                color: resolveTeamColor(entry.team_color),
              },
            })),
          } as GeoJSON.FeatureCollection;
        const dots = {
          type: "FeatureCollection",
          features: points.map((pt) => {
            const team = pt.team_id ? teamsById.get(pt.team_id) : undefined;
            return {
              type: "Feature",
              geometry: { type: "Point", coordinates: [pt.lng, pt.lat] },
              properties: {
                teamName: team?.team_name ?? "",
                date: new Date(pt.submitted_at).toLocaleDateString(undefined, { month: "short", day: "numeric" }),
                color: resolveTeamColor(team?.team_color ?? null),
              },
            };
          }),
        } as GeoJSON.FeatureCollection;

        // setStyle drops custom layers, so this runs again after every basemap change.
        const addLayers = () => {
          if (m.getSource("event-territories")) return;
          m.addSource("event-territories", { type: "geojson", data: territories });
          m.addLayer({
            id: "territory-fill",
            type: "fill",
            source: "event-territories",
            paint: { "fill-color": ["get", "color"], "fill-opacity": 0.35 },
          });
          m.addLayer({
            id: "territory-border",
            type: "line",
            source: "event-territories",
            paint: { "line-color": ["get", "color"], "line-width": 2 },
          });
          m.addSource("event-cleanups", { type: "geojson", data: dots });
          m.addLayer({
            id: "cleanup-dots",
            type: "circle",
            source: "event-cleanups",
            paint: {
              "circle-radius": 5,
              "circle-color": ["get", "color"],
              "circle-stroke-color": "#ffffff",
              "circle-stroke-width": 1.5,
            },
          });
        };
        addLayersRef.current = addLayers;
        addLayers();

        const showDot = (e: maplibregl.MapLayerMouseEvent) => {
          const f = e.features?.[0];
          if (!f) return;
          const p = f.properties as Record<string, string>;
          const node = document.createElement("div");
          node.style.cssText = "font:12px system-ui;color:#18181b;";
          node.textContent = ["Cleanup", p.teamName, p.date].filter(Boolean).join(" · ");
          popup.setLngLat(e.lngLat).setDOMContent(node).addTo(m);
        };
        m.on("mousemove", "cleanup-dots", showDot);
        m.on("click", "cleanup-dots", showDot);
        m.on("mouseleave", "cleanup-dots", () => popup.remove());

        m.on("mousemove", "territory-fill", (e) => {
          if (m.queryRenderedFeatures(e.point, { layers: ["cleanup-dots"] }).length > 0) return;
          const f = e.features?.[0];
          if (!f) return;
          m.getCanvas().style.cursor = "pointer";
          const p = f.properties as Record<string, string | number>;
          popup
            .setLngLat(e.lngLat)
            .setHTML(
              `<div style="font:12px system-ui;color:#e4e4e7;background:#18181b;">` +
                `<div style="font-weight:600;">${p.displayName}</div>` +
                `<div style="color:#a1a1aa;">${p.teamName}</div>` +
                `<div style="margin-top:2px;">${formatPoints(Number(p.totalValue))} pts · ${p.submissionCount} logs</div>` +
                `</div>`
            )
            .addTo(m);
        });
        m.on("mouseleave", "territory-fill", () => {
          m.getCanvas().style.cursor = "";
          popup.remove();
        });

        const ids = entries.map((e) => e.geo_unit_id).join(",");
        const bboxRes = await fetch(`${base}/api/geo-units/bbox?ids=${encodeURIComponent(ids)}`);
        if (bboxRes.ok && !cancelled) {
          const { bbox } = (await bboxRes.json()) as { bbox: [number, number, number, number] };
          m.fitBounds(
            [
              [bbox[0], bbox[1]],
              [bbox[2], bbox[3]],
            ],
            { padding: 40, duration: 0 }
          );
        }
        if (!cancelled) setLoading(false);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load area boundaries");
          setLoading(false);
        }
      }
    });

    return () => {
      cancelled = true;
      popup.remove();
      m.remove();
      mapRef.current = null;
      addLayersRef.current = null;
    };
  }, [entries, teamEventId]);

  useEffect(() => {
    const m = mapRef.current;
    if (!m || styleIdRef.current === styleId) return;
    styleIdRef.current = styleId;
    m.once("style.load", () => addLayersRef.current?.());
    m.setStyle(styleUrl(styleId), { diff: false });
  }, [styleId]);

  // Zoom to the picked area, or back out to every area when nothing is picked.
  const hasFocusedRef = useRef(false);
  useEffect(() => {
    if (!focusedId && !hasFocusedRef.current) return;
    hasFocusedRef.current = true;
    const controller = new AbortController();
    const ids = focusedId ?? entries.map((e) => e.geo_unit_id).join(",");
    fetch(`${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/geo-units/bbox?ids=${encodeURIComponent(ids)}`, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) return;
        const { bbox } = (await res.json()) as { bbox: [number, number, number, number] };
        mapRef.current?.fitBounds(
          [
            [bbox[0], bbox[1]],
            [bbox[2], bbox[3]],
          ],
          { padding: 40, duration: 700 }
        );
      })
      .catch(() => {});
    return () => controller.abort();
  }, [focusedId, entries]);

  const teams = Array.from(new Map(entries.map((e) => [e.team_id, e])).values());

  return (
    <div className="space-y-2">
      <div className="relative w-full h-[280px] rounded-lg overflow-hidden border border-zinc-800">
        <div ref={containerRef} className="w-full h-full" />
        <div className="absolute top-2 left-2 flex flex-col gap-0.5 p-0.5 bg-zinc-900/90 border border-zinc-700/60 rounded-md backdrop-blur-sm shadow-lg">
          {MAP_STYLES.map((style) => (
            <button
              key={style.id}
              type="button"
              title={style.label}
              aria-label={style.label}
              onClick={() => setStyleId(style.id)}
              className={`w-6 h-6 flex items-center justify-center text-xs leading-none rounded transition-[background-color,opacity,transform] duration-150 active:scale-[0.9] touch-manipulation ${
                styleId === style.id ? "bg-zinc-600" : "opacity-60 hover:opacity-100 hover:bg-zinc-800"
              }`}
            >
              {style.icon}
            </button>
          ))}
        </div>
        {loading && !error && (
          <div className="absolute inset-0 flex items-center justify-center bg-zinc-900/80 text-sm text-zinc-400">
            Loading map...
          </div>
        )}
        {error && (
          <div className="absolute inset-0 flex items-center justify-center bg-zinc-900/80 text-sm text-red-400 px-4 text-center">
            {error}
          </div>
        )}
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        {teams.map((t) => (
          <span key={t.team_id} className="flex items-center gap-1.5 text-xs text-zinc-500">
            <span
              className="inline-block w-2.5 h-2.5 rounded-full shrink-0"
              style={{ backgroundColor: resolveTeamColor(t.team_color) }}
            />
            {t.team_name}
          </span>
        ))}
        {dotCount > 0 && (
          <span className="flex items-center gap-1.5 text-xs text-zinc-500">
            <span className="inline-block w-2.5 h-2.5 rounded-full shrink-0 border-2 border-white bg-zinc-500" />
            Cleanup logged
          </span>
        )}
      </div>
    </div>
  );
}
