"use client";

import { useRef } from "react";
import type maplibregl from "maplibre-gl";

// Controls shared by the event maps (RoutePreviewMap and PlannedRoutesMap), so a split
// event looks and behaves like a single route or point event.

const MAPTILER_KEY = process.env.NEXT_PUBLIC_MAPTILER_KEY;

export const MAP_STYLES = [
  { id: "outdoor", label: "Terrain", icon: "⛰️" },
  { id: "streets", label: "Streets", icon: "🗺️" },
  { id: "hybrid", label: "Satellite", icon: "🛰️" },
] as const;

export type MapStyleId = (typeof MAP_STYLES)[number]["id"];

export function styleUrl(id: string) {
  return `https://api.maptiler.com/maps/${id}/style.json?key=${MAPTILER_KEY}`;
}

const EARTH_RADIUS_METERS = 6371000;

// Approximates a real-world-meter circle as a GeoJSON polygon so it scales correctly
// with zoom (a DOM marker, by contrast, stays a fixed pixel size regardless of zoom).
// Mirrors CampaignMap.tsx's circlePolygon so a point event's zone looks identical here.
export function circlePolygon(lat: number, lng: number, radiusMeters: number, steps = 48): [number, number][] {
  const latRad = (lat * Math.PI) / 180;
  const coords: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const angle = (i / steps) * 2 * Math.PI;
    const dx = radiusMeters * Math.cos(angle);
    const dy = radiusMeters * Math.sin(angle);
    const dLat = (dy / EARTH_RADIUS_METERS) * (180 / Math.PI);
    const dLng = (dx / (EARTH_RADIUS_METERS * Math.cos(latRad))) * (180 / Math.PI);
    coords.push([lng + dLng, lat + dLat]);
  }
  return coords;
}

// The logo badge is a fixed-center DOM overlay (not tied to a lnglat), so unlike a
// MapLibre layer it never shrinks on its own as the map zooms out, so without this it
// stays full-size and swallows the whole (now visually smaller) route. Scale it down
// at low zoom and back up at high zoom, relative to the zoom fitBounds first settled on.
const LOGO_SCALE_MIN = 0.4;
const LOGO_SCALE_ZOOM_RANGE = 4; // zoom levels below baseline before hitting LOGO_SCALE_MIN

export function scaleLogo(el: HTMLElement | null, m: maplibregl.Map, baseZoomRef: { current: number | null }) {
  if (!el) return;
  if (baseZoomRef.current === null) baseZoomRef.current = m.getZoom();
  const dz = m.getZoom() - baseZoomRef.current;
  const scale = dz >= 0 ? 1 : Math.max(LOGO_SCALE_MIN, 1 + dz / LOGO_SCALE_ZOOM_RANGE);
  el.style.transform = `scale(${scale})`;
}

/** The host group's logo, centered over the map and draggable out of the way. */
export function DraggableLogo({
  url,
  offset,
  onOffsetChange,
  logoRef,
}: {
  url: string;
  offset: { x: number; y: number };
  onOffsetChange: (offset: { x: number; y: number }) => void;
  logoRef: React.RefObject<HTMLDivElement | null>;
}) {
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { startX: e.clientX, startY: e.clientY, origX: offset.x, origY: offset.y };
  };
  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    onOffsetChange({
      x: dragRef.current.origX + (e.clientX - dragRef.current.startX),
      y: dragRef.current.origY + (e.clientY - dragRef.current.startY),
    });
  };
  const handlePointerUp = () => {
    dragRef.current = null;
  };

  return (
    <div
      className="absolute top-1/2 left-1/2 touch-none"
      style={{ transform: `translate(-50%, -50%) translate(${offset.x}px, ${offset.y}px)` }}
    >
      <div
        ref={logoRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        className="transition-transform duration-150 ease-out cursor-grab active:cursor-grabbing"
        style={{ transformOrigin: "center" }}
      >
        <div className="w-14 h-14 rounded-full bg-zinc-900/70 backdrop-blur-[1px] shadow-xl flex items-center justify-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={url}
            alt=""
            draggable={false}
            className="w-12 h-12 rounded-full object-cover border-2 border-white shadow-lg bg-zinc-900 pointer-events-none"
          />
        </div>
      </div>
    </div>
  );
}

export function MapStyleSwitcher({ active, onChange }: { active: MapStyleId; onChange: (id: MapStyleId) => void }) {
  return (
    <div className="flex flex-col gap-0.5 p-0.5 bg-zinc-900/90 border border-zinc-700/60 rounded-md backdrop-blur-sm shadow-lg">
      {MAP_STYLES.map((s) => (
        <button
          key={s.id}
          type="button"
          onClick={() => onChange(s.id)}
          title={s.label}
          aria-label={s.label}
          className={`w-6 h-6 flex items-center justify-center text-xs leading-none rounded transition-[background-color,opacity,transform] duration-150 active:scale-[0.9] touch-manipulation ${active === s.id
            ? "bg-zinc-600"
            : "opacity-60 hover:opacity-100 hover:bg-zinc-800 active:opacity-100 active:bg-zinc-800"
            }`}
        >
          {s.icon}
        </button>
      ))}
    </div>
  );
}

export function ZoneToggle({ shown, onToggle }: { shown: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className="absolute bottom-2 left-2 px-2 py-1 text-xs font-medium rounded-md bg-zinc-900/90 border border-zinc-700/60 backdrop-blur-sm shadow-lg text-zinc-300 hover:text-zinc-100 hover:bg-zinc-800 active:text-zinc-100 active:bg-zinc-800 active:scale-[0.96] transition-[background-color,color,transform] duration-150 touch-manipulation"
    >
      {shown ? "Hide zone" : "Show zone"}
    </button>
  );
}
