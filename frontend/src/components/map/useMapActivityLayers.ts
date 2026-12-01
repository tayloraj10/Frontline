"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import maplibregl from "maplibre-gl";

/**
 * Trash reports, logged cleanups and cleanup events as small dots, loaded for the visible area.
 * Same kinds and colors as the business radius map (RadiusRadarMap), across every campaign.
 */

export type ActivityKind = "trash_report" | "cleanup" | "event";

export const ACTIVITY_STYLE: Record<ActivityKind, { label: string; color: string }> = {
  trash_report: { label: "Trash reports", color: "#f97316" },
  cleanup: { label: "Cleanups", color: "#22c55e" },
  event: { label: "Events", color: "#a855f7" },
};

type Point = { id: string; lat: number; lng: number; at: string | null };
type Activity = {
  trash_reports: Point[];
  cleanups: (Point & { at_event: boolean })[];
  events: (Point & { title: string | null; ended: boolean })[];
};

const SOURCE_ID = "map-activity";
export const ACTIVITY_LAYER_IDS: Record<ActivityKind, string> = {
  cleanup: "map-activity-cleanups",
  trash_report: "map-activity-reports",
  event: "map-activity-events",
};
// Drawn bottom to top, so events stay tappable above a pile of cleanup dots.
const ORDER: ActivityKind[] = ["cleanup", "trash_report", "event"];
const RADIUS: Record<ActivityKind, number> = { cleanup: 4, trash_report: 5, event: 7 };

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);

const day = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "";

function toFeatures(data: Activity): GeoJSON.FeatureCollection {
  const f = (kind: ActivityKind, p: Point, props: Record<string, unknown> = {}): GeoJSON.Feature => ({
    type: "Feature",
    properties: { kind, id: p.id, at: p.at, ...props },
    geometry: { type: "Point", coordinates: [p.lng, p.lat] },
  });
  return {
    type: "FeatureCollection",
    features: [
      ...data.cleanups.map((p) => f("cleanup", p, { at_event: p.at_event })),
      ...data.trash_reports.map((p) => f("trash_report", p)),
      ...data.events.map((p) => f("event", p, { title: p.title ?? "Cleanup event", ended: p.ended })),
    ],
  };
}

function popupHtml(props: Record<string, unknown>): string {
  const at = typeof props.at === "string" ? props.at : null;
  const muted = (s: string) => `<div style="color:#a1a1aa;">${escapeHtml(s)}</div>`;
  let body: string;
  if (props.kind === "event") {
    const title = escapeHtml(String(props.title ?? "Cleanup event"));
    const ended = props.ended === true || props.ended === "true";
    body =
      `<a href="/cleanup-events/${encodeURIComponent(String(props.id))}" style="font-weight:700;text-decoration:underline;">${title}</a>` +
      muted(`${ended ? "Ended" : "Upcoming"}${at ? ` · ${day(at)}` : ""}`);
  } else if (props.kind === "trash_report") {
    body = `<div style="font-weight:700;">Trash report</div>` + muted(at ? `Reported ${day(at)}` : "Open");
  } else {
    const atEvent = props.at_event === true || props.at_event === "true";
    body = `<div style="font-weight:700;">${atEvent ? "Cleanup at an event" : "Cleanup"}</div>` + (at ? muted(day(at)) : "");
  }
  return `<div style="font-size:12px;padding-right:28px;">${body}</div>`;
}

export function useMapActivityLayers(
  mapRef: RefObject<maplibregl.Map | null>,
  ready: boolean,
  show: Record<ActivityKind, boolean>,
) {
  const [data, setData] = useState<Activity | null>(null);
  const showRef = useRef(show);
  useEffect(() => {
    showRef.current = show;
  });
  const anyOn = show.trash_report || show.cleanup || show.event;

  // Load points for the visible area (with a margin), again after the map stops moving.
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !ready || !anyOn) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let ctrl: AbortController | undefined;
    const load = () => {
      const b = m.getBounds();
      const padLng = (b.getEast() - b.getWest()) * 0.25;
      const padLat = (b.getNorth() - b.getSouth()) * 0.25;
      const clamp = (v: number, lim: number) => Math.max(-lim, Math.min(lim, v));
      const q = new URLSearchParams({
        west: String(clamp(b.getWest() - padLng, 180)),
        south: String(clamp(b.getSouth() - padLat, 90)),
        east: String(clamp(b.getEast() + padLng, 180)),
        north: String(clamp(b.getNorth() + padLat, 90)),
      });
      ctrl?.abort();
      ctrl = new AbortController();
      fetch(`/api/sponsored/map-activity?${q}`, { cache: "no-store", signal: ctrl.signal })
        .then((res) => (res.ok ? res.json() : null))
        .then((json) => {
          if (json && Array.isArray(json.trash_reports)) setData(json);
        })
        .catch(() => {});
    };
    const onMove = () => {
      clearTimeout(timer);
      timer = setTimeout(load, 350);
    };
    load();
    m.on("moveend", onMove);
    return () => {
      clearTimeout(timer);
      ctrl?.abort();
      m.off("moveend", onMove);
    };
  }, [mapRef, ready, anyOn]);

  // Source and layers, put back after a basemap switch (setStyle drops them).
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !ready) return;
    const fc = data ? toFeatures(data) : { type: "FeatureCollection" as const, features: [] };
    const ensure = () => {
      if (!m.getStyle()) return;
      const src = m.getSource(SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
      if (src) src.setData(fc);
      else m.addSource(SOURCE_ID, { type: "geojson", data: fc });
      for (const kind of ORDER) {
        const id = ACTIVITY_LAYER_IDS[kind];
        if (m.getLayer(id)) continue;
        m.addLayer({
          id,
          type: "circle",
          source: SOURCE_ID,
          filter: ["==", ["get", "kind"], kind],
          layout: { visibility: showRef.current[kind] ? "visible" : "none" },
          paint: {
            "circle-radius": RADIUS[kind],
            "circle-color": ACTIVITY_STYLE[kind].color,
            "circle-opacity": kind === "cleanup" ? 0.75 : 0.9,
            "circle-stroke-width": 1.5,
            "circle-stroke-color": "#fff",
            "circle-stroke-opacity": 0.8,
          },
        });
      }
    };
    if (m.isStyleLoaded()) ensure();
    const onStyle = () => {
      if (m.isStyleLoaded() && !m.getLayer(ACTIVITY_LAYER_IDS.event)) ensure();
    };
    m.on("styledata", onStyle);
    return () => {
      m.off("styledata", onStyle);
    };
  }, [mapRef, ready, data]);

  // Toggle visibility.
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !ready) return;
    for (const kind of ORDER) {
      if (m.getLayer(ACTIVITY_LAYER_IDS[kind])) m.setLayoutProperty(ACTIVITY_LAYER_IDS[kind], "visibility", show[kind] ? "visible" : "none");
    }
  }, [mapRef, ready, show.trash_report, show.cleanup, show.event]); // eslint-disable-line react-hooks/exhaustive-deps

  // Tap a dot for a small card.
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !ready) return;
    const ids = ORDER.map((k) => ACTIVITY_LAYER_IDS[k]);
    let popup: maplibregl.Popup | null = null;
    const onClick = (e: maplibregl.MapMouseEvent) => {
      const layers = ids.filter((id) => m.getLayer(id));
      if (layers.length === 0) return;
      const hit = m.queryRenderedFeatures(e.point, { layers })[0];
      if (!hit || hit.geometry.type !== "Point") return;
      popup?.remove();
      popup = new maplibregl.Popup({ closeButton: true, maxWidth: "232px", offset: 10, className: "frontline-card-popup" })
        .setLngLat(hit.geometry.coordinates as [number, number])
        .setHTML(popupHtml(hit.properties ?? {}))
        .addTo(m);
    };
    const pointer = () => (m.getCanvas().style.cursor = "pointer");
    const unpointer = () => (m.getCanvas().style.cursor = "");
    m.on("click", onClick);
    ids.forEach((id) => {
      m.on("mouseenter", id, pointer);
      m.on("mouseleave", id, unpointer);
    });
    return () => {
      popup?.remove();
      m.off("click", onClick);
      ids.forEach((id) => {
        m.off("mouseenter", id, pointer);
        m.off("mouseleave", id, unpointer);
      });
    };
  }, [mapRef, ready]);

  return {
    counts: {
      trash_report: data?.trash_reports.length ?? 0,
      cleanup: data?.cleanups.length ?? 0,
      event: data?.events.length ?? 0,
    } as Record<ActivityKind, number>,
  };
}
