"use client";

import { useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { MapStyleSwitcher, styleUrl, type MapStyleId } from "./eventMapControls";

const LOOP_CLOSE_METERS = 20;
/** A tap this close (px) to the start dot also closes the loop, however far out the map is zoomed. */
const LOOP_CLOSE_PX = 14;
/** How close (px) a press has to be to grab a point. Fingers need more room. */
const GRAB_PX_MOUSE = 10;
const GRAB_PX_TOUCH = 18;
/** Movement (px) before a press on a point counts as a drag rather than a tap. */
const DRAG_START_PX = 4;

/** Haversine distance in meters between two [lng, lat] points. */
function distanceMeters(a: [number, number], b: [number, number]): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b[1] - a[1]);
  const dLng = toRad(b[0] - a[0]);
  const lat1 = toRad(a[1]);
  const lat2 = toRad(b[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function isLoop(coords: [number, number][]): boolean {
  const first = coords[0];
  const last = coords[coords.length - 1];
  return coords.length >= 3 && first[0] === last[0] && first[1] === last[1];
}

type OtherRoute = { coordinates: [number, number][]; color: string };

function lineFeatures(lines: OtherRoute[]) {
  return {
    type: "FeatureCollection" as const,
    features: lines.map(({ coordinates, color }) => ({
      type: "Feature" as const,
      properties: { color },
      geometry: { type: "LineString" as const, coordinates },
    })),
  };
}

/** Click-to-add-vertex route drawing tool. Standalone map instance (no campaign
 * dependencies), following the same self-contained pattern as RoutePreviewMap. */
export default function RoutePicker({
  centerLat,
  centerLng,
  initialCoordinates = null,
  onChange,
  styleId = "outdoor",
  heightClassName = "h-[360px]",
  emptyHint = "Tap the map to place the meetup point (start)",
  meetup,
  color = "#f59e0b",
  otherRoutes,
}: {
  centerLat: number;
  centerLng: number;
  initialCoordinates?: [number, number][] | null;
  onChange: (coordinates: [number, number][] | null) => void;
  styleId?: MapStyleId;
  heightClassName?: string;
  emptyHint?: string;
  /** Shows the event's meetup point as a pin; tapping it adds that exact spot to the line. */
  meetup?: { lat: number; lng: number };
  /** Color of the drawn line and its points. */
  color?: string;
  /** The event's other routes, faded for reference. They can't be tapped or edited. */
  otherRoutes?: OtherRoute[];
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const coordsRef = useRef<[number, number][]>(initialCoordinates ?? []);
  const onChangeRef = useRef(onChange);
  const colorRef = useRef(color);
  const otherRoutesRef = useRef(otherRoutes ?? []);
  const [basemap, setBasemap] = useState<MapStyleId>(styleId);
  // The line as it was before each change, so Undo can take back a move as well as an added point.
  const historyRef = useRef<[number, number][][]>([]);
  const [coordCount, setCoordCount] = useState(initialCoordinates?.length ?? 0);
  const [isClosed, setIsClosed] = useState(() => isLoop(initialCoordinates ?? []));

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  const syncShape = () => {
    setCoordCount(coordsRef.current.length);
    setIsClosed(isLoop(coordsRef.current));
  };

  const redraw = () => {
    const m = mapRef.current;
    if (!m) return;
    const src = m.getSource("route-picker") as maplibregl.GeoJSONSource | undefined;
    if (!src) return;
    const coords = coordsRef.current;
    src.setData({
      type: "FeatureCollection",
      features: [
        ...(coords.length >= 2
          ? [{ type: "Feature" as const, properties: {}, geometry: { type: "LineString" as const, coordinates: coords } }]
          : []),
        ...coords.map((c, i) => ({ type: "Feature" as const, properties: { start: i === 0 }, geometry: { type: "Point" as const, coordinates: c } })),
      ],
    });
  };

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const initialCenter: [number, number] =
      coordsRef.current.length > 0 ? coordsRef.current[coordsRef.current.length - 1] : [centerLng, centerLat];

    const m = new maplibregl.Map({
      container: containerRef.current,
      style: styleUrl(styleId),
      center: initialCenter,
      zoom: 15,
      attributionControl: false,
    });
    mapRef.current = m;
    m.addControl(new maplibregl.NavigationControl(), "top-right");

    // Runs on first load and again after every basemap change, which drops custom layers.
    m.on("style.load", () => {
      if (m.getSource("route-picker")) return;
      m.addSource("route-picker-others", { type: "geojson", data: lineFeatures(otherRoutesRef.current) });
      m.addLayer({
        id: "route-picker-others-casing",
        type: "line",
        source: "route-picker-others",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#ffffff", "line-width": 5, "line-opacity": 0.6 },
      });
      m.addLayer({
        id: "route-picker-others-line",
        type: "line",
        source: "route-picker-others",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": ["get", "color"], "line-width": 3, "line-opacity": 0.5 },
      });
      m.addSource("route-picker", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      m.addLayer({
        id: "route-picker-casing",
        type: "line",
        source: "route-picker",
        filter: ["==", ["geometry-type"], "LineString"],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#ffffff", "line-width": 7, "line-opacity": 0.9 },
      });
      m.addLayer({
        id: "route-picker-line",
        type: "line",
        source: "route-picker",
        filter: ["==", ["geometry-type"], "LineString"],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": colorRef.current, "line-width": 4, "line-dasharray": [0.5, 1.5] },
      });
      m.addLayer({
        id: "route-picker-vertices",
        type: "circle",
        source: "route-picker",
        filter: ["==", ["geometry-type"], "Point"],
        paint: {
          "circle-radius": ["case", ["==", ["get", "start"], true], 10, 6],
          "circle-color": ["case", ["==", ["get", "start"], true], "#10b981", colorRef.current],
          "circle-stroke-width": 2,
          "circle-stroke-color": "#451a03",
        },
      });
      redraw();
    });

    m.on("load", () => {
      if (coordsRef.current.length >= 2) {
        const bounds = coordsRef.current.reduce(
          (b, c) => b.extend(c),
          new maplibregl.LngLatBounds(coordsRef.current[0], coordsRef.current[0]),
        );
        if (meetup) bounds.extend([meetup.lng, meetup.lat]);
        m.fitBounds(bounds, { padding: 40 });
      }
    });

    const addPoint = (clicked: [number, number]) => {
      const start = coordsRef.current[0];
      const shouldSnap =
        coordsRef.current.length >= 2 &&
        (distanceMeters(clicked, start) <= LOOP_CLOSE_METERS ||
          m.project(clicked).dist(m.project(start)) <= LOOP_CLOSE_PX);
      const next = shouldSnap ? start : clicked;

      historyRef.current.push(coordsRef.current);
      coordsRef.current = [...coordsRef.current, next];
      syncShape();
      redraw();
      onChangeRef.current(coordsRef.current.length >= 2 ? coordsRef.current : null);
    };

    m.on("click", (e) => addPoint([e.lngLat.lng, e.lngLat.lat]));

    /** The point under the press, or -1. */
    const pointAt = (at: { x: number; y: number }, radius: number) => {
      let best = -1;
      let bestDistance = radius;
      coordsRef.current.forEach((c, i) => {
        const p = m.project(c);
        const d = Math.hypot(p.x - at.x, p.y - at.y);
        if (d <= bestDistance) {
          best = i;
          bestDistance = d;
        }
      });
      return best;
    };

    let drag: { before: [number, number][]; index: number; x: number; y: number; moved: boolean } | null = null;
    // A drag that ends on the meetup pin would otherwise also count as a tap on it.
    let justDragged = false;

    const endDrag = () => {
      document.removeEventListener("mouseup", endDrag);
      document.removeEventListener("touchend", endDrag);
      document.removeEventListener("touchcancel", endDrag);
      if (drag?.moved) {
        justDragged = true;
        setTimeout(() => (justDragged = false), 0);
        historyRef.current.push(drag.before);
        onChangeRef.current(coordsRef.current.length >= 2 ? coordsRef.current : null);
      }
      drag = null;
      m.getCanvas().style.cursor = "";
    };

    const startDrag = (e: maplibregl.MapMouseEvent | maplibregl.MapTouchEvent, radius: number) => {
      const index = pointAt(e.point, radius);
      if (index < 0) return;
      e.preventDefault(); // keeps the map from panning under the point
      drag = { before: coordsRef.current, index, x: e.point.x, y: e.point.y, moved: false };
      document.addEventListener("mouseup", endDrag);
      document.addEventListener("touchend", endDrag);
      document.addEventListener("touchcancel", endDrag);
    };

    const moveDrag = (e: maplibregl.MapMouseEvent | maplibregl.MapTouchEvent) => {
      if (!drag) return;
      if (!drag.moved && Math.hypot(e.point.x - drag.x, e.point.y - drag.y) < DRAG_START_PX) return;
      drag.moved = true;
      const from = drag.before[drag.index];
      const to: [number, number] = [e.lngLat.lng, e.lngLat.lat];
      // Points stacked on the same spot (a closed loop's start and end) move together.
      coordsRef.current = drag.before.map((c) => (c[0] === from[0] && c[1] === from[1] ? to : c));
      redraw();
    };

    m.on("mousedown", (e) => {
      if (e.originalEvent.button === 0) startDrag(e, GRAB_PX_MOUSE);
    });
    m.on("touchstart", (e) => {
      if (e.points.length === 1) startDrag(e, GRAB_PX_TOUCH);
    });
    m.on("mousemove", (e) => {
      if (drag) {
        m.getCanvas().style.cursor = "grabbing";
        moveDrag(e);
      } else {
        m.getCanvas().style.cursor = pointAt(e.point, GRAB_PX_MOUSE) >= 0 ? "grab" : "";
      }
    });
    m.on("touchmove", moveDrag);

    if (meetup) {
      const marker = new maplibregl.Marker({ color: "#ef4444" }).setLngLat([meetup.lng, meetup.lat]).addTo(m);
      marker.getElement().addEventListener("click", (e) => {
        e.stopPropagation();
        if (!justDragged) addPoint([meetup.lng, meetup.lat]);
      });
    }

    return () => {
      drag = null;
      endDrag();
      m.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The map is created once, so an address picked/changed after it mounted would
  // otherwise leave the camera on the old spot. Follow the event location until the
  // user has started drawing, at which point their vertices own the viewport.
  useEffect(() => {
    const m = mapRef.current;
    if (!m || coordsRef.current.length > 0) return;
    m.jumpTo({ center: [centerLng, centerLat] });
  }, [centerLat, centerLng]);

  useEffect(() => {
    colorRef.current = color;
    const m = mapRef.current;
    if (!m?.getLayer("route-picker-line")) return;
    m.setPaintProperty("route-picker-line", "line-color", color);
    m.setPaintProperty("route-picker-vertices", "circle-color", ["case", ["==", ["get", "start"], true], "#10b981", color]);
  }, [color]);

  useEffect(() => {
    otherRoutesRef.current = otherRoutes ?? [];
    const src = mapRef.current?.getSource("route-picker-others") as maplibregl.GeoJSONSource | undefined;
    src?.setData(lineFeatures(otherRoutesRef.current));
  }, [otherRoutes]);

  const changeBasemap = (id: MapStyleId) => {
    if (id === basemap) return;
    setBasemap(id);
    mapRef.current?.setStyle(styleUrl(id), { diff: false });
  };

  const undoLast = () => {
    // Points the route was opened with have no history, so those come off the end.
    coordsRef.current = historyRef.current.pop() ?? coordsRef.current.slice(0, -1);
    syncShape();
    redraw();
    onChangeRef.current(coordsRef.current.length >= 2 ? coordsRef.current : null);
  };

  const clearAll = () => {
    historyRef.current = [];
    coordsRef.current = [];
    syncShape();
    redraw();
    onChangeRef.current(null);
  };

  return (
    <div className={`relative w-full ${heightClassName}`}>
      <div ref={containerRef} className="w-full h-full rounded-lg overflow-hidden border border-zinc-700/50" />

      <div className="absolute top-2 left-2 z-10">
        <MapStyleSwitcher active={basemap} onChange={changeBasemap} />
      </div>

      {/* At the bottom so it never covers the zoom buttons; taps pass through it to the map. */}
      <div className="absolute inset-x-3 bottom-3 z-10 flex flex-col items-center gap-2 pointer-events-none">
      <div className="w-max max-w-full px-3 py-1.5 bg-zinc-900/95 border border-zinc-700 rounded-lg text-xs text-center text-zinc-200 shadow-xl">
        {coordCount === 0
          ? emptyHint
          : isClosed
            ? "Loop closed. Undo to reopen"
            : coordCount >= 3
              ? "Tap the green start to close a loop"
              : "Tap to add points, drag to move"}
      </div>

      <div className="flex gap-2 pointer-events-auto">
        <button
          type="button"
          onClick={undoLast}
          disabled={coordCount === 0}
          className="px-3 py-2 text-xs font-medium bg-zinc-900/95 hover:bg-zinc-800 active:bg-zinc-800 active:scale-[0.96] disabled:active:scale-100 disabled:bg-zinc-900/50 disabled:text-zinc-600 border border-zinc-700 text-zinc-200 rounded-lg shadow-xl transition-[background-color,transform] duration-150 touch-manipulation"
        >
          Undo
        </button>
        <button
          type="button"
          onClick={clearAll}
          disabled={coordCount === 0}
          className="px-3 py-2 text-xs font-medium bg-zinc-900/95 hover:bg-zinc-800 active:bg-zinc-800 active:scale-[0.96] disabled:active:scale-100 disabled:bg-zinc-900/50 disabled:text-zinc-600 border border-zinc-700 text-zinc-200 rounded-lg shadow-xl transition-[background-color,transform] duration-150 touch-manipulation"
        >
          Clear
        </button>
      </div>
      </div>
    </div>
  );
}
