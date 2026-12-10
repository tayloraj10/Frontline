"use client";

import { useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { PlannedRoute } from "@/lib/plannedRoutes";
import { FullScreenMap, MapExpandButton } from "./FullScreenMap";
import { cn } from "@/lib/cn";
import { boxAround, placeLabels } from "./labelPlacement";
import { addRouteArrowLayers } from "./routeArrows";
import {
  circlePolygon,
  MapStyleSwitcher,
  styleUrl,
  ZoneToggle,
  type MapStyleId,
} from "./eventMapControls";

interface Props {
  routes: PlannedRoute[];
  meetup: { lat: number; lng: number };
  highlightId?: string | null;
  heightClassName?: string;
  /** Makes the meetup pin movable: drag it or tap the map. */
  onMeetupChange?: (lat: number, lng: number) => void;
  /** Check-in also works this close to the meetup point; drawn with the route zones. */
  meetupRadiusMeters?: number;
}

type RouteMarker = { routeId: string; element: HTMLElement; marker: maplibregl.Marker };
/** `highlightId` is the viewer's route; `soloId` is set when only that route is shown. */
type View = { highlightId: string | null; soloId: string | null; showZones: boolean };
/** Choices that carry over between the inline and full screen maps. */
type Controls = {
  onlyMine: boolean;
  onToggleOnlyMine: () => void;
  mapStyle: MapStyleId;
  onStyleChange: (id: MapStyleId) => void;
  showZones: boolean;
  onToggleZones: () => void;
};

// Map of a split event's planned routes, styled like RoutePreviewMap in each route's color.
// The map is built once, so the parent remounts it (via `key`) when routes or the pin change.
export default function PlannedRoutesMap(props: Props) {
  const [onlyMine, setOnlyMine] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [mapStyle, setMapStyle] = useState<MapStyleId>("outdoor");
  // Several overlapping zones bury the routes, so they start hidden once there is more than one.
  const [showZones, setShowZones] = useState(props.routes.length < 2);
  const controls: Controls = {
    onlyMine,
    onToggleOnlyMine: () => setOnlyMine((v) => !v),
    mapStyle,
    onStyleChange: setMapStyle,
    showZones,
    onToggleZones: () => setShowZones((v) => !v),
  };

  return (
    <>
      <RoutesMapView
        {...props}
        {...controls}
        onToggleExpand={props.onMeetupChange ? undefined : () => setExpanded(true)}
      />
      {expanded && (
        <FullScreenMap onClose={() => setExpanded(false)}>
          <RoutesMapView
            {...props}
            heightClassName="h-full"
            expanded
            {...controls}
            onToggleExpand={() => setExpanded(false)}
          />
        </FullScreenMap>
      )}
    </>
  );
}

function RoutesMapView({
  routes,
  meetup,
  highlightId,
  heightClassName = "h-[280px]",
  onMeetupChange,
  meetupRadiusMeters,
  onlyMine,
  onToggleOnlyMine,
  mapStyle,
  onStyleChange,
  showZones,
  onToggleZones,
  onToggleExpand,
  expanded = false,
}: Props & Controls & { onToggleExpand?: () => void; expanded?: boolean }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const viewRef = useRef<View>({ highlightId: null, soloId: null, showZones });
  const reframeRef = useRef<() => void>(() => {});
  const myRoute = routes.find((r) => r.id === highlightId) ?? null;
  const soloId = onlyMine ? (myRoute?.id ?? null) : null;
  const markersRef = useRef<RouteMarker[]>([]);
  const onMeetupChangeRef = useRef(onMeetupChange);
  const appliedStyleRef = useRef(mapStyle);
  const addLayersRef = useRef<() => void>(() => {});

  useEffect(() => {
    onMeetupChangeRef.current = onMeetupChange;
  }, [onMeetupChange]);

  // Declared before the map effect so the first value is in place when the map loads.
  useEffect(() => {
    const soloChanged = viewRef.current.soloId !== soloId;
    viewRef.current = { highlightId: highlightId ?? null, soloId, showZones };
    if (!mapRef.current) return;
    applyView(mapRef.current, routes, markersRef.current, viewRef.current);
    if (soloChanged) reframeRef.current();
  }, [highlightId, soloId, showZones, routes]);

  useEffect(() => {
    if (!containerRef.current) return;
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: styleUrl(appliedStyleRef.current),
      center: [meetup.lng, meetup.lat],
      zoom: 14,
      attributionControl: false,
    });
    mapRef.current = map;
    map.addControl(new maplibregl.NavigationControl(), "top-right");
    const editable = !!onMeetupChangeRef.current;
    // Toggles the viewer's own location. Left off the meetup editor, where taps move the pin.
    if (!editable) {
      // Tracking makes it a toggle: it follows the viewer until tapped off.
      map.addControl(
        new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: true }),
        "top-right",
      );
    }

    // Start dot, end dot and name label for each route.
    const labels: maplibregl.Marker[] = [];
    const add = (routeId: string, element: HTMLElement, at: [number, number]) => {
      const marker = new maplibregl.Marker({ element }).setLngLat(at).addTo(map);
      return { routeId, element, marker };
    };
    markersRef.current = routes.flatMap((r) => {
      const coords = r.route.coordinates as [number, number][];
      return [
        add(r.id, dot(14, r.color, "#ffffff"), coords[0]),
        add(r.id, dot(10, "#ffffff", r.color), coords[coords.length - 1]),
      ];
    });
    for (const r of routes) {
      const label = add(r.id, nameLabel(r.name, r.color), r.route.coordinates[0] as [number, number]);
      labels.push(label.marker);
      markersRef.current.push(label);
    }

    const pin = new maplibregl.Marker({ color: "#ef4444", draggable: editable })
      .setLngLat([meetup.lng, meetup.lat])
      .addTo(map);
    pin.getElement().style.zIndex = "2";
    if (routes.length > 1) pin.getElement().appendChild(meetupLabel());

    const shown = () => {
      const { soloId } = viewRef.current;
      return soloId ? routes.filter((r) => r.id === soloId) : routes;
    };

    // Re-run whenever the view changes: what overlaps depends on the zoom.
    const arrangeLabels = () => {
      const project = (c: [number, number]) => map.project(c);
      const tip = map.project(pin.getLngLat());
      const { clientWidth: width, clientHeight: height } = map.getContainer();
      const blocked = [
        { left: tip.x - 32, top: tip.y - 40, right: tip.x + 32, bottom: tip.y + 24 }, // pin and its label
        { left: width - 44, top: 0, right: width, bottom: editable ? 106 : 144 }, // zoom and location buttons
        { left: 0, top: 0, right: 56, bottom: onToggleExpand ? 134 : 84 }, // expand button and basemaps
        { left: 0, top: height - 44, right: 100, bottom: height }, // zone button
        ...(myRoute && routes.length > 1 ? [{ left: width - 150, top: height - 56, right: width, bottom: height }] : []),
        ...shown().flatMap((r) => {
          const coords = r.route.coordinates as [number, number][];
          return [coords[0], coords[coords.length - 1]].map((c) => boxAround(project(c), 20, 20));
        }),
      ];
      const visible = shown();
      const shownLabels = visible.map((r) => labels[routes.indexOf(r)]);
      const centers = placeLabels(
        visible.map((r) => (r.route.coordinates as [number, number][]).map(project)),
        shownLabels.map((m) => ({ width: m.getElement().offsetWidth, height: m.getElement().offsetHeight })),
        blocked,
        { width, height },
      );
      shownLabels.forEach((m, i) => m.setLngLat(map.unproject([centers[i].x, centers[i].y])));
    };
    if (editable) {
      pin.on("dragend", () => {
        const { lat, lng } = pin.getLngLat();
        onMeetupChangeRef.current?.(lat, lng);
        arrangeLabels();
      });
      map.on("click", (e) => {
        pin.setLngLat(e.lngLat);
        arrangeLabels();
        onMeetupChangeRef.current?.(e.lngLat.lat, e.lngLat.lng);
      });
    }

    // The meetup point plus whichever routes are showing.
    const fit = () => {
      const bounds = new maplibregl.LngLatBounds([meetup.lng, meetup.lat], [meetup.lng, meetup.lat]);
      for (const r of shown()) {
        for (const c of r.route.coordinates) bounds.extend(c as [number, number]);
      }
      map.fitBounds(bounds, { padding: 40, maxZoom: 16, duration: 0 });
    };
    reframeRef.current = () => {
      fit();
      arrangeLabels();
    };
    fit();
    arrangeLabels();
    map.on("moveend", arrangeLabels);

    addLayersRef.current = () => {
      // Every zone first, so no zone washes over another route's line.
      if (meetupRadiusMeters) addMeetupZone(map, meetup, meetupRadiusMeters);
      routes.forEach((r, i) => addZone(map, r, `planned-${i}`));
      routes.forEach((r, i) => addRoute(map, r, `planned-${i}`));
      applyView(map, routes, markersRef.current, viewRef.current);
    };
    map.on("load", () => addLayersRef.current());

    const observer = new ResizeObserver(() => {
      map.resize();
      fit();
    });
    observer.observe(containerRef.current);

    return () => {
      observer.disconnect();
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // setStyle wipes sources and layers, so they are added again once the new style is in.
  useEffect(() => {
    const m = mapRef.current;
    if (!m || appliedStyleRef.current === mapStyle) return;
    appliedStyleRef.current = mapStyle;
    m.once("style.load", () => addLayersRef.current());
    m.setStyle(styleUrl(mapStyle), { diff: false });
  }, [mapStyle]);

  return (
    <div className={cn("relative w-full", heightClassName)}>
      <div ref={containerRef} className="w-full h-full rounded-lg overflow-hidden border border-zinc-700/50" />
      <div className="absolute left-2 top-2 z-10 flex flex-col items-start gap-2">
        {onToggleExpand && (
          <MapExpandButton expanded={expanded} onClick={onToggleExpand} />
        )}
        <MapStyleSwitcher active={mapStyle} onChange={onStyleChange} />
      </div>
      <ZoneToggle shown={showZones} onToggle={onToggleZones} />
      {myRoute && routes.length > 1 && (
        <button
          type="button"
          onClick={onToggleOnlyMine}
          aria-pressed={onlyMine}
          className={`absolute bottom-2 right-2 z-10 min-h-10 rounded-full px-4 text-xs font-bold shadow-lg touch-manipulation ${
            onlyMine ? "bg-zinc-100 text-zinc-900" : "bg-black/70 text-white"
          }`}
        >
          {onlyMine ? "Show all routes" : "My route only"}
        </button>
      )}
    </div>
  );
}

function addZone(map: maplibregl.Map, r: PlannedRoute, prefix: string) {
  const source = `${prefix}-buffer`;
  map.addSource(source, { type: "geojson", data: { type: "Feature", properties: {}, geometry: r.buffer } });
  map.addLayer({ id: `${source}-fill`, type: "fill", source, paint: { "fill-color": r.color, "fill-opacity": 0.08 } });
  map.addLayer({
    id: `${source}-line`,
    type: "line",
    source,
    paint: { "line-color": r.color, "line-width": 1.5, "line-opacity": 0.65 },
  });
}

function addMeetupZone(map: maplibregl.Map, meetup: { lat: number; lng: number }, radiusMeters: number) {
  map.addSource("meetup-zone", {
    type: "geojson",
    data: {
      type: "Feature",
      properties: {},
      geometry: { type: "Polygon", coordinates: [circlePolygon(meetup.lat, meetup.lng, radiusMeters)] },
    },
  });
  map.addLayer({ id: "meetup-zone-fill", type: "fill", source: "meetup-zone", paint: { "fill-color": "#ef4444", "fill-opacity": 0.08 } });
  map.addLayer({
    id: "meetup-zone-line",
    type: "line",
    source: "meetup-zone",
    paint: { "line-color": "#ef4444", "line-width": 1.5, "line-opacity": 0.65 },
  });
}

function addRoute(map: maplibregl.Map, r: PlannedRoute, prefix: string) {
  map.addSource(prefix, {
    type: "geojson",
    data: { type: "Feature", properties: {}, geometry: r.route },
    lineMetrics: true, // required by the comet's line-gradient (routeArrows.ts)
  });
  map.addSource(`${prefix}-start-point`, {
    type: "geojson",
    data: { type: "Feature", properties: {}, geometry: { type: "Point", coordinates: r.route.coordinates[0] } },
  });
  map.addLayer({
    id: `${prefix}-casing`,
    type: "line",
    source: prefix,
    layout: { "line-cap": "round", "line-join": "round" },
    paint: {
      "line-color": "#ffffff",
      "line-width": ["interpolate", ["linear"], ["zoom"], 10, 4, 16, 8],
      "line-opacity": 0.9,
    },
  });
  map.addLayer({
    id: `${prefix}-line`,
    type: "line",
    source: prefix,
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": r.color, "line-width": ["interpolate", ["linear"], ["zoom"], 10, 2, 16, 5] },
  });
  addRouteArrowLayers(map, {
    source: prefix,
    prefix,
    textColor: mix(r.color, "#000000", 0.55),
    haloColor: mix(r.color, "#ffffff", 0.9),
    glowColor: mix(r.color, "#ffffff", 0.25),
    glowBefore: `${prefix}-casing`,
    startSource: `${prefix}-start-point`,
    startColor: r.color,
    lightRgb: rgb(mix(r.color, "#ffffff", 0.55)).join(","),
    arrowSpacing: 26,
  });
}

function rgb(hex: string): number[] {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
}

/** `amount` of `other` blended into `color`, both #rrggbb. */
function mix(color: string, other: string, amount: number): string {
  const target = rgb(other);
  const channels = rgb(color).map((v, i) => Math.round(v + (target[i] - v) * amount));
  return `#${channels.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

function dot(size: number, fill: string, border: string): HTMLElement {
  const el = document.createElement("div");
  el.style.cssText =
    `width:${size}px;height:${size}px;border-radius:50%;background:${fill};border:3px solid ${border};` +
    "box-shadow:0 1px 4px rgba(0,0,0,0.5);pointer-events:none;box-sizing:content-box";
  return el;
}

function nameLabel(name: string, color: string): HTMLElement {
  const el = document.createElement("div");
  el.textContent = name;
  el.style.cssText =
    `background:${color};color:#fff;border:2px solid #fff;border-radius:9999px;padding:1px 8px;` +
    "font-size:12px;font-weight:700;line-height:18px;max-width:140px;overflow:hidden;white-space:nowrap;" +
    "text-overflow:ellipsis;box-shadow:0 2px 8px rgba(0,0,0,0.45);pointer-events:none;z-index:1";
  return el;
}

/** Hangs under the meetup pin, as part of it, so it follows a drag. */
function meetupLabel(): HTMLElement {
  const el = document.createElement("div");
  el.textContent = "Meetup";
  el.style.cssText =
    "position:absolute;top:100%;left:50%;transform:translateX(-50%);background:#fff;color:#b91c1c;" +
    "border:2px solid #ef4444;border-radius:9999px;padding:0 7px;font-size:11px;font-weight:700;" +
    "line-height:16px;white-space:nowrap;box-shadow:0 2px 6px rgba(0,0,0,0.35);pointer-events:none";
  return el;
}

// Dims every route except the viewer's own, or hides them when only theirs is wanted.
function applyView(
  map: maplibregl.Map,
  routes: PlannedRoute[],
  markers: RouteMarker[],
  { highlightId, soloId, showZones }: View,
) {
  const dimmed = (id: string) => !!highlightId && id !== highlightId;
  const hidden = (id: string) => !!soloId && id !== soloId;
  for (const m of markers) {
    m.marker.setOpacity(dimmed(m.routeId) ? "0.45" : "1");
    m.element.style.display = hidden(m.routeId) ? "none" : "";
  }
  for (const layer of ["meetup-zone-fill", "meetup-zone-line"]) {
    if (map.getLayer(layer)) map.setLayoutProperty(layer, "visibility", showZones ? "visible" : "none");
  }
  routes.forEach((r, i) => {
    const prefix = `planned-${i}`;
    if (!map.getLayer(`${prefix}-line`)) return;
    const off = dimmed(r.id);
    const shown = hidden(r.id) ? "none" : "visible";
    for (const layer of ["buffer-fill", "buffer-line"]) {
      map.setLayoutProperty(`${prefix}-${layer}`, "visibility", showZones ? shown : "none");
    }
    for (const layer of ["casing", "line", "arrows"]) {
      map.setLayoutProperty(`${prefix}-${layer}`, "visibility", shown);
    }
    map.setPaintProperty(`${prefix}-casing`, "line-opacity", off ? 0.35 : 0.9);
    map.setPaintProperty(`${prefix}-line`, "line-opacity", off ? 0.35 : 1);
    map.setPaintProperty(`${prefix}-arrows`, "text-opacity", off ? 0.35 : 1);
    // The animated layers set their own opacity every frame, so hide them outright.
    for (const layer of ["glow", "comet", "comet-glow", "start"]) {
      const id = `${prefix}-${layer}`;
      if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", off ? "none" : "visible");
    }
  });
}
