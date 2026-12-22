"use client";

import { useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import { useTeamAreaLayers } from "./TeamAreas";
import "maplibre-gl/dist/maplibre-gl.css";
import { FullScreenMap, MapExpandButton } from "./FullScreenMap";
import { addRouteArrowLayers } from "./routeArrows";
import {
  circlePolygon,
  DraggableLogo,
  MapStyleSwitcher,
  scaleLogo,
  styleUrl,
  ZoneToggle,
  type MapStyleId,
} from "./eventMapControls";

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
  expanded = false,
  onToggleExpand,
}: {
  expanded?: boolean;
  onToggleExpand?: () => void;
  coordinates: [number, number][];
  bufferCoordinates?: [number, number][][];
  point?: [number, number];
  pointRadiusMeters?: number;
  activeMapStyle: MapStyleId;
  onStyleChange?: (id: MapStyleId) => void;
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

  const applyBufferVisibility = (m: maplibregl.Map, visible: boolean) => {
    const vis = visible ? "visible" : "none";
    if (m.getLayer("route-preview-buffer-fill")) m.setLayoutProperty("route-preview-buffer-fill", "visibility", vis);
    if (m.getLayer("route-preview-buffer-line")) m.setLayoutProperty("route-preview-buffer-line", "visibility", vis);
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
    // Event maps get the same location toggle as a split event's map (PlannedRoutesMap).
    // Tracking makes it a toggle: it follows the viewer until tapped off.
    if (interactive && isEvent) {
      m.addControl(
        new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: true }),
        "top-right",
      );
    }

    const updateLogoScale = () => scaleLogo(logoRef.current, m, baseZoomRef);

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
          <DraggableLogo url={groupLogoUrl} offset={logoOffset} onOffsetChange={onLogoOffsetChange} logoRef={logoRef} />
        )
      )}
      <div className="absolute top-2 left-2 flex flex-col items-start gap-2">
      {onToggleExpand && <MapExpandButton expanded={expanded} onClick={onToggleExpand} />}
      {onStyleChange && (
        <MapStyleSwitcher active={activeMapStyle} onChange={onStyleChange} />
      )}
      </div>
      {onToggleBuffer && (isPointMode ? pointRadiusMeters : bufferCoordinates) && (
        <ZoneToggle shown={showBuffer} onToggle={onToggleBuffer} />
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
  styleId?: MapStyleId;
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
  const [activeMapStyle, setActiveMapStyle] = useState<MapStyleId>(styleId);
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
        onToggleExpand={enlargeable ? () => setExpanded(true) : undefined}
      />
      {expanded && (
        <FullScreenMap onClose={() => setExpanded(false)}>
          <RouteMap
            coordinates={coordinates ?? []}
            bufferCoordinates={bufferCoordinates}
            point={point}
            pointRadiusMeters={pointRadiusMeters}
            activeMapStyle={activeMapStyle}
            onStyleChange={setActiveMapStyle}
            interactive
            heightClassName="h-full"
            groupLogoUrl={groupLogoUrl}
            cohostLogoUrls={cohostLogoUrls}
            isEvent={isEvent}
            showBuffer={showBuffer}
            onToggleBuffer={() => setShowBuffer((v) => !v)}
            logoOffset={logoOffset}
            onLogoOffsetChange={setLogoOffset}
            photos={photos}
            onPhotoSelect={onPhotoSelect}
            expanded
            onToggleExpand={() => setExpanded(false)}
          />
        </FullScreenMap>
      )}
    </div>
  );
}
