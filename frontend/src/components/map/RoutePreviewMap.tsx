"use client";

import { useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import { useTeamAreaLayers } from "./TeamAreas";
import "maplibre-gl/dist/maplibre-gl.css";
import IconButton from "@/components/ui/IconButton";
import BodyPortal from "@/components/ui/BodyPortal";
import { addRouteArrowLayers } from "./routeArrows";

const MAPTILER_KEY = process.env.NEXT_PUBLIC_MAPTILER_KEY;

const MAP_STYLES = [
  { id: "outdoor", label: "Terrain", icon: "⛰️" },
  { id: "streets", label: "Streets", icon: "🗺️" },
  { id: "hybrid", label: "Satellite", icon: "🛰️" },
] as const;

function styleUrl(id: string) {
  return `https://api.maptiler.com/maps/${id}/style.json?key=${MAPTILER_KEY}`;
}

const EARTH_RADIUS_METERS = 6371000;

// Approximates a real-world-meter circle as a GeoJSON polygon so it scales correctly
// with zoom (a DOM marker, by contrast, stays a fixed pixel size regardless of zoom).
// Mirrors CampaignMap.tsx's circlePolygon so a point event's zone looks identical here.
function circlePolygon(lat: number, lng: number, radiusMeters: number, steps = 48): [number, number][] {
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

function addRouteLayers(
  m: maplibregl.Map,
  coordinates: [number, number][],
  isEvent: boolean,
  bufferCoordinates?: [number, number][][],
  photos?: { url: string; lat: number; lng: number }[],
  onPhotoSelect?: (url: string) => void,
) {
  // Buffer corridor first so the route line/casing render on top of it — same fill/line
  // styling as CampaignMap's cleanup-routes-buffer, for visual parity with the main map.
  m.addSource("route-preview-buffer", {
    type: "geojson",
    data: bufferCoordinates
      ? { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: bufferCoordinates } }
      : { type: "FeatureCollection", features: [] },
  });
  m.addLayer({
    id: "route-preview-buffer-fill",
    type: "fill",
    source: "route-preview-buffer",
    paint: { "fill-color": "#38bdf8", "fill-opacity": 0.08 },
  });
  m.addLayer({
    id: "route-preview-buffer-line",
    type: "line",
    source: "route-preview-buffer",
    paint: { "line-color": "#38bdf8", "line-width": 1.5, "line-opacity": 0.65 },
  });

  m.addSource("route-preview", {
    type: "geojson",
    data: { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates } },
    lineMetrics: true, // required by the comet's line-gradient (routeArrows.ts)
  });
  m.addSource("route-preview-start", {
    type: "geojson",
    data: { type: "Feature", properties: {}, geometry: { type: "Point", coordinates: coordinates[0] } },
  });
  // Matches CampaignMap's cleanup-routes-casing/-line exactly (solid, zoom-interpolated
  // width) so a route looks the same on the main map and on this detail page.
  m.addLayer({
    id: "route-preview-casing",
    type: "line",
    source: "route-preview",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: {
      "line-color": "#ffffff",
      "line-width": ["interpolate", ["linear"], ["zoom"], 10, 4, 16, 8],
      "line-opacity": 0.9,
    },
  });
  m.addLayer({
    id: "route-preview-line",
    type: "line",
    source: "route-preview",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: {
      "line-color": isEvent ? "#0284c7" : "#f59e0b",
      "line-width": ["interpolate", ["linear"], ["zoom"], 10, 2, 16, 5],
    },
  });
  // White chevrons + animated flow pulse, same as the main map (routeArrows.ts).
  addRouteArrowLayers(m, {
    source: "route-preview",
    prefix: "route-preview",
    textColor: isEvent ? "#0c4a6e" : "#78350f",
    haloColor: isEvent ? "#ecfeff" : "#fffbeb",
    glowColor: isEvent ? "#38bdf8" : "#fbbf24",
    glowBefore: "route-preview-casing",
    startSource: "route-preview-start",
    arrowSpacing: 26, // denser than the main map: the small event-page pane needs direction readable at a glance
  });
  new maplibregl.Marker({ color: "#22c55e" }).setLngLat(coordinates[0]).addTo(m);
  new maplibregl.Marker({ color: "#ef4444" }).setLngLat(coordinates[coordinates.length - 1]).addTo(m);

  if (photos && onPhotoSelect) {
    const start = coordinates[0];
    const end = coordinates[coordinates.length - 1];
    // A photo taken right at the route's start/end otherwise lands exactly on top of the
    // green/red endpoint pin, hiding both. Nudge it up out of the way in that case.
    const isNearEndpoint = (p: { lat: number; lng: number }, c: [number, number]) =>
      Math.abs(p.lng - c[0]) < 1e-5 && Math.abs(p.lat - c[1]) < 1e-5;
    for (const photo of photos) {
      const offset: [number, number] = isNearEndpoint(photo, start) || isNearEndpoint(photo, end) ? [32, 0] : [0, 0];
      addRoutePhotoMarker(m, photo, onPhotoSelect, offset);
    }
  }
}

// Photo marker along a route — thumbnail circle, matching CampaignMap's addPhotoMarker
// styling so a route's photos look the same here as they do on the main map.
function addRoutePhotoMarker(
  m: maplibregl.Map,
  photo: { url: string; lat: number; lng: number },
  onSelect: (url: string) => void,
  offset: [number, number] = [0, 0],
) {
  const size = 36;
  const el = document.createElement("div");
  el.style.cssText =
    `width:${size}px;height:${size}px;border-radius:50%;overflow:hidden;border:2px solid rgba(255,255,255,0.7);` +
    "box-shadow:0 2px 10px rgba(0,0,0,0.6);cursor:pointer;flex-shrink:0;background:#27272a";
  const img = document.createElement("img");
  img.src = photo.url;
  img.style.cssText = "width:100%;height:100%;object-fit:cover";
  el.appendChild(img);
  el.onclick = () => onSelect(photo.url);
  return new maplibregl.Marker({ element: el, anchor: "center", offset }).setLngLat([photo.lng, photo.lat]).addTo(m);
}

// Point-event equivalent of addRouteLayers: same buffer layer ids/styling (so the
// style-switch and buffer-toggle logic works unchanged for both modes), but a circular
// zone around a single point instead of a corridor around a route, and no route line —
// the pin itself is rendered as a DOM overlay (logo or sweep-pin badge), not a layer.
function addPointLayers(m: maplibregl.Map, point: [number, number], radiusMeters?: number) {
  m.addSource("route-preview-buffer", {
    type: "geojson",
    data: radiusMeters
      ? {
        type: "Feature",
        properties: {},
        geometry: { type: "Polygon", coordinates: [circlePolygon(point[1], point[0], radiusMeters)] },
      }
      : { type: "FeatureCollection", features: [] },
  });
  m.addLayer({
    id: "route-preview-buffer-fill",
    type: "fill",
    source: "route-preview-buffer",
    paint: { "fill-color": "#38bdf8", "fill-opacity": 0.08 },
  });
  m.addLayer({
    id: "route-preview-buffer-line",
    type: "line",
    source: "route-preview-buffer",
    paint: { "line-color": "#38bdf8", "line-width": 1.5, "line-opacity": 0.65 },
  });
}

// The logo badge is a fixed-center DOM overlay (not tied to a lnglat), so unlike a
// MapLibre layer it never shrinks on its own as the map zooms out — without this it
// stays full-size and swallows the whole (now visually smaller) route. Scale it down
// at low zoom and back up at high zoom, relative to the zoom fitBounds first settled on.
const LOGO_SCALE_MIN = 0.4;
const LOGO_SCALE_ZOOM_RANGE = 4; // zoom levels below baseline before hitting LOGO_SCALE_MIN

function RouteMap({
  coordinates,
  bufferCoordinates,
  point,
  pointRadiusMeters,
  activeMapStyle,
  onStyleChange,
  interactive,
  heightClassName,
  groupLogoUrl,
  cohostLogoUrls,
  isEvent,
  showBuffer,
  onToggleBuffer,
  logoOffset,
  onLogoOffsetChange,
  photos,
  onPhotoSelect,
}: {
  coordinates: [number, number][];
  bufferCoordinates?: [number, number][][];
  point?: [number, number];
  pointRadiusMeters?: number;
  activeMapStyle: (typeof MAP_STYLES)[number]["id"];
  onStyleChange?: (id: (typeof MAP_STYLES)[number]["id"]) => void;
  interactive: boolean;
  heightClassName: string;
  groupLogoUrl?: string | null;
  cohostLogoUrls?: (string | null)[];
  isEvent: boolean;
  showBuffer: boolean;
  onToggleBuffer?: () => void;
  logoOffset: { x: number; y: number };
  onLogoOffsetChange: (offset: { x: number; y: number }) => void;
  photos?: { url: string; lat: number; lng: number }[];
  onPhotoSelect?: (url: string) => void;
}) {
  const isPointMode = !!point;
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const mapReadyRef = useRef(false);
  const logoRef = useRef<HTMLDivElement>(null);
  const baseZoomRef = useRef<number | null>(null);
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);

  const applyBufferVisibility = (m: maplibregl.Map, visible: boolean) => {
    const vis = visible ? "visible" : "none";
    if (m.getLayer("route-preview-buffer-fill")) m.setLayoutProperty("route-preview-buffer-fill", "visibility", vis);
    if (m.getLayer("route-preview-buffer-line")) m.setLayoutProperty("route-preview-buffer-line", "visibility", vis);
  };

  const handleLogoPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { startX: e.clientX, startY: e.clientY, origX: logoOffset.x, origY: logoOffset.y };
  };
  const handleLogoPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    onLogoOffsetChange({
      x: dragRef.current.origX + (e.clientX - dragRef.current.startX),
      y: dragRef.current.origY + (e.clientY - dragRef.current.startY),
    });
  };
  const handleLogoPointerUp = () => {
    dragRef.current = null;
  };

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    if (!isPointMode && coordinates.length < 2) return;

    // Fixed 70px padding on a short container (e.g. the 140px-tall form preview) leaves no
    // room for the route, so fitBounds gives up and the map stays at the world view. Scale
    // the padding down to fit the container.
    const fitPadding = Math.max(
      10,
      Math.min(70, Math.floor(Math.min(containerRef.current.clientWidth, containerRef.current.clientHeight || 140) / 5)),
    );

    const m = new maplibregl.Map(
      isPointMode
        ? {
          container: containerRef.current,
          style: styleUrl(activeMapStyle),
          interactive,
          attributionControl: false,
          center: point,
          zoom: 15,
        }
        : {
          container: containerRef.current,
          style: styleUrl(activeMapStyle),
          interactive,
          attributionControl: false,
          bounds: coordinates.reduce(
            (b, c) => b.extend(c as [number, number]),
            new maplibregl.LngLatBounds(coordinates[0], coordinates[0]),
          ),
          fitBoundsOptions: { padding: fitPadding },
        },
    );
    mapRef.current = m;
    if (interactive) m.addControl(new maplibregl.NavigationControl(), "top-right");

    const updateLogoScale = () => {
      if (!logoRef.current) return;
      if (baseZoomRef.current === null) baseZoomRef.current = m.getZoom();
      const dz = m.getZoom() - baseZoomRef.current;
      const scale = dz >= 0 ? 1 : Math.max(LOGO_SCALE_MIN, 1 + dz / LOGO_SCALE_ZOOM_RANGE);
      logoRef.current.style.transform = `scale(${scale})`;
    };

    m.on("load", () => {
      if (isPointMode) {
        addPointLayers(m, point!, pointRadiusMeters);
      } else {
        addRouteLayers(m, coordinates, isEvent, bufferCoordinates, photos, onPhotoSelect);
      }
      applyBufferVisibility(m, showBuffer);
      updateLogoScale();
      mapReadyRef.current = true;
    });
    // If the container was still animating in / zero-sized at construction (e.g. inside a
    // sliding sheet), the initial fit used the wrong size. Refit once real dimensions arrive.
    let refitDone = false;
    const ro = new ResizeObserver(() => {
      if (isPointMode || refitDone || !containerRef.current) return;
      const { clientWidth, clientHeight } = containerRef.current;
      if (!clientWidth || !clientHeight) return;
      refitDone = true;
      m.resize();
      const b = coordinates.reduce(
        (acc, c) => acc.extend(c as [number, number]),
        new maplibregl.LngLatBounds(coordinates[0], coordinates[0]),
      );
      m.fitBounds(b, {
        padding: Math.max(10, Math.min(70, Math.floor(Math.min(clientWidth, clientHeight) / 5))),
        animate: false,
      });
      baseZoomRef.current = null;
    });
    ro.observe(containerRef.current);
    m.on("zoom", updateLogoScale);

    return () => {
      ro.disconnect();
      m.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useTeamAreaLayers(mapRef);

  // Style switcher — setStyle wipes sources/layers; re-add the route/point on style.load
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !mapReadyRef.current) return;
    m.once("style.load", () => {
      if (isPointMode) {
        addPointLayers(m, point!, pointRadiusMeters);
      } else {
        addRouteLayers(m, coordinates, isEvent, bufferCoordinates);
      }
      applyBufferVisibility(m, showBuffer);
    });
    m.setStyle(styleUrl(activeMapStyle));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeMapStyle]);

  // Buffer visibility toggle — flip the layout property rather than re-adding the source
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !mapReadyRef.current) return;
    applyBufferVisibility(m, showBuffer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showBuffer]);

  return (
    <div className={`relative w-full ${heightClassName}`}>
      <div ref={containerRef} className="w-full h-full rounded-lg overflow-hidden border border-zinc-700/50" />
      {isPointMode ? (
        // The map is centered exactly on the point, so a screen-centered fixed badge
        // (no drag) correctly represents the pin location — unlike the route logo below,
        // this isn't decorative placement, it IS the marker. Matches CampaignMap's own
        // cleanup-event pin styling (sky-blue glow badge, 🧹 fallback) for visual parity.
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 pointer-events-none flex items-center">
          {(() => {
            // Mirrors CampaignMap's createHostLogoStack (primary + cohost logos, overlapping
            // circles) so this detail-page pin looks identical to the main map's marker.
            const logos = [groupLogoUrl, ...(cohostLogoUrls ?? [])].filter((url): url is string => !!url);
            const hosts = logos.length > 0 ? logos : [null];
            const overlap = Math.round(9 * 0.35 * 4) / 4; // matches size*0.35 at the 36px (w-9) badge size
            return hosts.map((url, i) => (
              <div
                key={i}
                className="w-9 h-9 rounded-full border-2 border-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.7)] bg-sky-950/90 flex items-center justify-center overflow-hidden shrink-0"
                style={{ marginLeft: i > 0 ? `-${overlap}px` : 0, zIndex: hosts.length - i }}
              >
                {url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={url} alt="" className="w-full h-full object-cover" />
                ) : (
                  <span className="text-sm">🧹</span>
                )}
              </div>
            ));
          })()}
        </div>
      ) : (
        groupLogoUrl && (
          <div
            className="absolute top-1/2 left-1/2 touch-none"
            style={{
              transform: `translate(-50%, -50%) translate(${logoOffset.x}px, ${logoOffset.y}px)`,
            }}
          >
            <div
              ref={logoRef}
              onPointerDown={handleLogoPointerDown}
              onPointerMove={handleLogoPointerMove}
              onPointerUp={handleLogoPointerUp}
              className="transition-transform duration-150 ease-out cursor-grab active:cursor-grabbing"
              style={{ transformOrigin: "center" }}
            >
              <div className="w-14 h-14 rounded-full bg-zinc-900/70 backdrop-blur-[1px] shadow-xl flex items-center justify-center">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={groupLogoUrl}
                  alt=""
                  draggable={false}
                  className="w-12 h-12 rounded-full object-cover border-2 border-white shadow-lg bg-zinc-900 pointer-events-none"
                />
              </div>
            </div>
          </div>
        )
      )}
      {onStyleChange && (
        <div className="absolute top-2 left-2 flex flex-col gap-0.5 p-0.5 bg-zinc-900/90 border border-zinc-700/60 rounded-md backdrop-blur-sm shadow-lg">
          {MAP_STYLES.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => onStyleChange(s.id)}
              title={s.label}
              aria-label={s.label}
              className={`w-6 h-6 flex items-center justify-center text-xs leading-none rounded transition-[background-color,opacity,transform] duration-150 active:scale-[0.9] touch-manipulation ${activeMapStyle === s.id
                ? "bg-zinc-600"
                : "opacity-60 hover:opacity-100 hover:bg-zinc-800 active:opacity-100 active:bg-zinc-800"
                }`}
            >
              {s.icon}
            </button>
          ))}
        </div>
      )}
      {onToggleBuffer && (isPointMode ? pointRadiusMeters : bufferCoordinates) && (
        <button
          type="button"
          onClick={onToggleBuffer}
          className="absolute bottom-2 left-2 px-2 py-1 text-xs font-medium rounded-md bg-zinc-900/90 border border-zinc-700/60 backdrop-blur-sm shadow-lg text-zinc-300 hover:text-zinc-100 hover:bg-zinc-800 active:text-zinc-100 active:bg-zinc-800 active:scale-[0.96] transition-[background-color,color,transform] duration-150 touch-manipulation"
        >
          {showBuffer ? "Hide zone" : "Show zone"}
        </button>
      )}
    </div>
  );
}

export default function RoutePreviewMap({
  coordinates,
  bufferCoordinates,
  point,
  pointRadiusMeters,
  styleId = "outdoor",
  interactive = false,
  heightClassName = "h-[220px]",
  groupLogoUrl = null,
  cohostLogoUrls,
  enlargeable = false,
  isEvent = false,
  photos,
  onPhotoSelect,
}: {
  coordinates?: [number, number][];
  bufferCoordinates?: [number, number][][];
  point?: [number, number];
  pointRadiusMeters?: number;
  styleId?: (typeof MAP_STYLES)[number]["id"];
  interactive?: boolean;
  heightClassName?: string;
  groupLogoUrl?: string | null;
  cohostLogoUrls?: (string | null)[];
  enlargeable?: boolean;
  isEvent?: boolean;
  photos?: { url: string; lat: number; lng: number }[];
  onPhotoSelect?: (url: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [activeMapStyle, setActiveMapStyle] = useState<(typeof MAP_STYLES)[number]["id"]>(styleId);
  const [showBuffer, setShowBuffer] = useState(true);
  const [logoOffset, setLogoOffset] = useState({ x: 0, y: 0 });

  return (
    <div className="relative">
      <RouteMap
        coordinates={coordinates ?? []}
        bufferCoordinates={bufferCoordinates}
        point={point}
        pointRadiusMeters={pointRadiusMeters}
        activeMapStyle={activeMapStyle}
        onStyleChange={setActiveMapStyle}
        interactive={interactive}
        heightClassName={heightClassName}
        groupLogoUrl={groupLogoUrl}
        cohostLogoUrls={cohostLogoUrls}
        isEvent={isEvent}
        showBuffer={showBuffer}
        onToggleBuffer={() => setShowBuffer((v) => !v)}
        logoOffset={logoOffset}
        onLogoOffsetChange={setLogoOffset}
        photos={photos}
        onPhotoSelect={onPhotoSelect}
      />
      {enlargeable && (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          title="Enlarge for screenshot"
          className="absolute bottom-2 right-2 w-8 h-8 rounded-md bg-black/60 hover:bg-black/80 active:bg-black/80 active:scale-[0.92] text-white flex items-center justify-center text-sm transition-[background-color,transform] duration-150 touch-manipulation"
        >
          ⛶
        </button>
      )}
      {expanded && (
        <BodyPortal>
          <div className="fixed inset-0 z-[60] bg-black/90 flex flex-col items-center justify-center p-4 gap-3">
            <button
              type="button"
              onClick={() => setExpanded(false)}
              className="absolute top-4 right-4 text-white text-2xl leading-none hover:text-zinc-300 active:text-zinc-300 transition-colors duration-150"
              aria-label="Close"
            >
              ×
            </button>
            <div className="w-full max-w-2xl">
              <RouteMap
                coordinates={coordinates ?? []}
                bufferCoordinates={bufferCoordinates}
                point={point}
                pointRadiusMeters={pointRadiusMeters}
                activeMapStyle={activeMapStyle}
                onStyleChange={setActiveMapStyle}
                interactive
                heightClassName="h-[70vh]"
                groupLogoUrl={groupLogoUrl}
                cohostLogoUrls={cohostLogoUrls}
                isEvent={isEvent}
                showBuffer={showBuffer}
                onToggleBuffer={() => setShowBuffer((v) => !v)}
                logoOffset={logoOffset}
                onLogoOffsetChange={setLogoOffset}
                photos={photos}
                onPhotoSelect={onPhotoSelect}
              />
            </div>
            <p className="text-xs text-zinc-400">Screenshot this view to share on social media</p>
          </div>
        </BodyPortal>
      )}
    </div>
  );
}
