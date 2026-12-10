"use client";

import { useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { RouteLineString } from "@/lib/cleanupRoutes";
import type { NearbyReport } from "@/lib/cleanupEvents";
import type { PlannedRoute } from "@/lib/plannedRoutes";
import { FullScreenMap, MapExpandButton } from "./FullScreenMap";

const MAPTILER_KEY = process.env.NEXT_PUBLIC_MAPTILER_KEY;

type Props = {
  eventLat: number;
  eventLng: number;
  eventRoute: RouteLineString | null;
  plannedRoutes?: PlannedRoute[];
  reports: NearbyReport[];
};

export default function NearbyReportsMap(props: Props) {
  const [expanded, setExpanded] = useState(false);
  return (
    <>
      <ReportsMapView {...props} onToggleExpand={() => setExpanded(true)} />
      {expanded && (
        <FullScreenMap onClose={() => setExpanded(false)}>
          <ReportsMapView {...props} expanded onToggleExpand={() => setExpanded(false)} />
        </FullScreenMap>
      )}
    </>
  );
}

// Preview map (pannable only when full screen): shows the event's own location (point or route) plus a
// pin for every nearby open trash report, so an organizer can see at a glance what the
// log-team-total form's "clear nearby reports" toggle would close before submitting.
function ReportsMapView({
  eventLat,
  eventLng,
  eventRoute,
  plannedRoutes,
  reports,
  expanded = false,
  onToggleExpand,
}: Props & { expanded?: boolean; onToggleExpand: () => void }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const m = new maplibregl.Map({
      container: containerRef.current,
      style: `https://api.maptiler.com/maps/streets/style.json?key=${MAPTILER_KEY}`,
      interactive: expanded,
      attributionControl: false,
      center: [eventLng, eventLat],
      zoom: 14,
    });
    mapRef.current = m;

    m.on("load", () => {
      const bounds = new maplibregl.LngLatBounds([eventLng, eventLat], [eventLng, eventLat]);

      // A split event has several planned lines (each in its own color) and no single route.
      const lines = plannedRoutes?.length
        ? plannedRoutes.map((r) => ({ geometry: r.route, color: r.color }))
        : eventRoute
          ? [{ geometry: eventRoute, color: "#0284c7" }]
          : [];
      lines.forEach(({ geometry, color }, i) => {
        const id = `nearby-reports-route-${i}`;
        m.addSource(id, { type: "geojson", data: { type: "Feature", properties: {}, geometry } });
        m.addLayer({
          id,
          type: "line",
          source: id,
          layout: { "line-cap": "round", "line-join": "round" },
          paint: { "line-color": color, "line-width": 4 },
        });
        for (const c of geometry.coordinates) bounds.extend(c as [number, number]);
      });
      if (!eventRoute) {
        new maplibregl.Marker({ color: "#0284c7" }).setLngLat([eventLng, eventLat]).addTo(m);
      }

      // Matches CampaignMap's report-dots layer (orange fill/stroke) so a report reads the
      // same way here as it does on the main trash-war map.
      for (const r of reports) {
        const el = document.createElement("div");
        el.style.width = "12px";
        el.style.height = "12px";
        el.style.borderRadius = "50%";
        el.style.background = "#f97316";
        el.style.border = "1.5px solid #ea580c";
        el.style.boxShadow = "0 0 0 1px rgba(0,0,0,0.15)";
        new maplibregl.Marker({ element: el }).setLngLat([r.longitude, r.latitude]).addTo(m);
        bounds.extend([r.longitude, r.latitude]);
      }

      if (reports.length > 0 || lines.length > 0) {
        m.fitBounds(bounds, { padding: 40, maxZoom: 17 });
      }
    });

    return () => {
      m.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className={`relative w-full ${expanded ? "h-full" : "h-[180px]"}`}>
      <div ref={containerRef} className="w-full h-full rounded-lg overflow-hidden border border-zinc-700/50" />
      <div className="absolute top-2 left-2">
        <MapExpandButton expanded={expanded} onClick={onToggleExpand} />
      </div>
    </div>
  );
}
