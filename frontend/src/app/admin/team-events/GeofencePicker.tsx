"use client";

import { useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { X } from "lucide-react";
import { Select } from "@/components/ui/fields";
import { MapStyleSwitcher, styleUrl, type MapStyleId } from "@/components/map/eventMapControls";
import { ExpandIcon, ExpandedCloseButton, mapIconBtn } from "@/components/map/sponsorMapControls";
import { getGeoUnitsBbox, getGeoUnitsByType } from "@/lib/teamEvents";
import { cn } from "@/lib/cn";

const CONTINENTAL_US_BOUNDS: maplibregl.LngLatBoundsLike = [
  [-125, 24.5],
  [-66.9, 49.5],
];

const SRC = "geofence-picker-source";
const FILL = "geofence-picker-fill";
const LINE = "geofence-picker-border";

export interface GeofenceArea {
  geoUnitId: string;
  displayName: string;
  unitType: string;
}

/** Where a zoom-limited type opens when the event has no areas to frame yet. */
const NYC_CENTER: [number, number] = [-73.95, 40.7];

export const UNIT_TYPE_OPTIONS: {
  value: string;
  label: string;
  sourceLayer: string;
  route: string;
  /** Set for types with too many shapes to draw zoomed out. */
  minZoom?: number;
  /** Picked by hand only, never offered for generating teams. */
  manualOnly?: boolean;
}[] = [
  { value: "city", label: "City", sourceLayer: "cities", route: "cities" },
  { value: "nyc_borough", label: "NYC Borough", sourceLayer: "nyc_boroughs", route: "nyc-boroughs" },
  { value: "nyc_neighborhood", label: "NYC Neighborhood", sourceLayer: "nyc_neighborhoods", route: "nyc-neighborhoods" },
  {
    value: "philadelphia_neighborhood",
    label: "Philadelphia Neighborhood",
    sourceLayer: "philadelphia_neighborhoods",
    route: "philadelphia-neighborhoods",
  },
  {
    value: "chicago_neighborhood",
    label: "Chicago Neighborhood",
    sourceLayer: "chicago_neighborhoods",
    route: "chicago-neighborhoods",
  },
  { value: "la_neighborhood", label: "LA Neighborhood", sourceLayer: "la_neighborhoods", route: "la-neighborhoods" },
  { value: "zip", label: "Zip Code", sourceLayer: "boundaries", route: "boundaries/zip", minZoom: 8, manualOnly: true },
];

const optionFor = (unitType: string) => UNIT_TYPE_OPTIONS.find((o) => o.value === unitType) ?? UNIT_TYPE_OPTIONS[0];

/**
 * Tap-to-pick area map for team events. Fully controlled: the parent owns the selection, which can
 * span area types. Opens on the selected areas, or on the extent of the area type when none are.
 */
export default function GeofencePicker({
  selected,
  onChange,
  defaultUnitType,
  onUnitTypeChange,
  nearbyAreaIds,
  hideManualOnly,
}: {
  selected: GeofenceArea[];
  onChange: (areas: GeofenceArea[]) => void;
  /** Area type to open on when nothing is selected, such as the one other teams use. */
  defaultUnitType?: string;
  onUnitTypeChange?: (unitType: string) => void;
  /** The event's other areas, used to frame a zoom-limited type. */
  nearbyAreaIds?: string[];
  hideManualOnly?: boolean;
}) {
  const [unitType, setUnitType] = useState(() => optionFor(selected[0]?.unitType || defaultUnitType || "city").value);
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [ready, setReady] = useState(false);
  const [styleVersion, setStyleVersion] = useState(0);
  const [basemap, setBasemap] = useState<MapStyleId>("outdoor");
  const [expanded, setExpanded] = useState(false);
  const appliedIds = useRef<Set<string>>(new Set());
  const [zoom, setZoom] = useState(0);
  const [zipQuery, setZipQuery] = useState("");
  const [zipError, setZipError] = useState<string | null>(null);
  const minZoom = optionFor(unitType).minZoom ?? 0;

  const live = useRef({ unitType, selected, onChange, nearbyAreaIds });
  useEffect(() => {
    live.current = { unitType, selected, onChange, nearbyAreaIds };
  });

  useEffect(() => {
    if (!containerRef.current) return;
    const m = new maplibregl.Map({
      container: containerRef.current,
      style: styleUrl("outdoor"),
      bounds: CONTINENTAL_US_BOUNDS,
      attributionControl: false,
      cooperativeGestures: true,
    });
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    m.on("style.load", () => {
      setReady(true);
      setStyleVersion((v) => v + 1);
    });
    m.on("zoom", () => setZoom(m.getZoom()));
    m.on("click", (e) => {
      if (!m.getLayer(FILL)) return;
      const f = m.queryRenderedFeatures(e.point, { layers: [FILL] })[0];
      if (!f || f.id === undefined) return;
      const id = String(f.id);
      const { selected: current, onChange: change, unitType: type } = live.current;
      if (current.some((a) => a.geoUnitId === id)) {
        change(current.filter((a) => a.geoUnitId !== id));
      } else {
        const props = f.properties as { display_name?: string };
        change([...current, { geoUnitId: id, displayName: props.display_name ?? "Area", unitType: type }]);
      }
    });
    m.on("mousemove", FILL, () => {
      m.getCanvas().style.cursor = "pointer";
    });
    m.on("mouseleave", FILL, () => {
      m.getCanvas().style.cursor = "";
    });
    mapRef.current = m;
    return () => {
      m.remove();
      mapRef.current = null;
    };
  }, []);

  // (Re)build the area layers when the type changes or a basemap switch wipes the style.
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !ready) return;
    if (m.getLayer(LINE)) m.removeLayer(LINE);
    if (m.getLayer(FILL)) m.removeLayer(FILL);
    if (m.getSource(SRC)) m.removeSource(SRC);
    appliedIds.current = new Set();
    const option = optionFor(unitType);
    m.addSource(SRC, {
      type: "vector",
      tiles: [`${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/tiles/${option.route}/{z}/{x}/{y}.mvt`],
      minzoom: 0,
      maxzoom: 14,
      promoteId: "geo_unit_id",
    });
    const isSelected: maplibregl.ExpressionSpecification = ["boolean", ["feature-state", "selected"], false];
    m.addLayer({
      id: FILL,
      type: "fill",
      source: SRC,
      "source-layer": option.sourceLayer,
      minzoom: option.minZoom ?? 0,
      paint: {
        "fill-color": ["case", isSelected, "#f59e0b", "#3f3f46"],
        "fill-opacity": ["case", isSelected, 0.65, 0.18],
      },
    });
    m.addLayer({
      id: LINE,
      type: "line",
      source: SRC,
      "source-layer": option.sourceLayer,
      minzoom: option.minZoom ?? 0,
      paint: {
        "line-color": ["case", isSelected, "#f59e0b", "#71717a"],
        "line-width": ["case", isSelected, 2.5, 1],
        "line-opacity": 0.9,
      },
    });
  }, [ready, styleVersion, unitType]);

  useEffect(() => {
    const m = mapRef.current;
    if (!m || !ready || !m.getSource(SRC)) return;
    const sourceLayer = optionFor(unitType).sourceLayer;
    const next = new Set(selected.map((a) => a.geoUnitId));
    for (const id of appliedIds.current) {
      if (!next.has(id)) m.setFeatureState({ source: SRC, sourceLayer, id }, { selected: false });
    }
    for (const id of next) m.setFeatureState({ source: SRC, sourceLayer, id }, { selected: true });
    appliedIds.current = next;
  }, [ready, styleVersion, unitType, selected]);

  // Frame the map when it opens and when the type changes, never on a tap.
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    const { selected: current, nearbyAreaIds: nearby = [] } = live.current;
    const floor = optionFor(unitType).minZoom;
    let ids = current.filter((a) => a.unitType === unitType).map((a) => a.geoUnitId);
    // A zoom-limited type has no useful full extent, so frame the event's areas instead.
    if (!ids.length && floor) ids = [...new Set([...current.map((a) => a.geoUnitId), ...nearby])];
    if (!ids.length && floor) {
      const m = mapRef.current;
      if (m && m.getZoom() < floor) m.jumpTo({ center: NYC_CENTER, zoom: floor + 1.5 });
      return;
    }
    const bbox = ids.length ? getGeoUnitsBbox(ids) : getGeoUnitsByType(unitType).then((r) => r.bbox);
    bbox
      .then((box) => {
        if (cancelled || !box) return;
        mapRef.current?.fitBounds(
          [
            [box[0], box[1]],
            [box[2], box[3]],
          ],
          { padding: 24, duration: 0, maxZoom: 12 },
        );
        const m = mapRef.current;
        if (floor && m && m.getZoom() < floor) m.setZoom(floor);
      })
      .catch(() => {
        // the map stays where it is
      });
    return () => {
      cancelled = true;
    };
  }, [ready, unitType]);

  useEffect(() => {
    mapRef.current?.resize();
  }, [expanded]);

  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setExpanded(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expanded]);

  const changeBasemap = (next: MapStyleId) => {
    setBasemap(next);
    mapRef.current?.setStyle(styleUrl(next), { diff: false });
  };

  const findZip = async () => {
    const zip = zipQuery.trim();
    if (!/^\d{5}$/.test(zip)) {
      setZipError("Enter a 5 digit zip code");
      return;
    }
    setZipError(null);
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/geo-units/zip/${zip}/centroid`);
      if (!res.ok) throw new Error();
      const { bbox: box } = (await res.json()) as { bbox: [number, number, number, number] };
      mapRef.current?.fitBounds(
        [
          [box[0], box[1]],
          [box[2], box[3]],
        ],
        { padding: 48, maxZoom: 13, duration: 600 },
      );
    } catch {
      setZipError(`Could not find ${zip}`);
    }
  };

  return (
    <div className="space-y-2">
      <Select
        value={unitType}
        onChange={(e) => {
          setUnitType(e.target.value);
          onUnitTypeChange?.(e.target.value);
        }}
        aria-label="Area type"
      >
        {UNIT_TYPE_OPTIONS.filter((o) => !hideManualOnly || !o.manualOnly).map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </Select>

      {unitType === "zip" && (
        <div className="flex gap-2">
          <input
            value={zipQuery}
            onChange={(e) => setZipQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              findZip();
            }}
            inputMode="numeric"
            maxLength={5}
            placeholder="Jump to a zip code"
            aria-label="Zip code"
            className="min-h-11 min-w-0 flex-1 rounded-xl border border-zinc-700/50 bg-zinc-800 px-3 text-sm text-zinc-100"
          />
          <button
            type="button"
            onClick={findZip}
            className="min-h-11 shrink-0 touch-manipulation rounded-xl border border-zinc-700/50 px-4 text-sm font-medium text-zinc-300 hover:bg-zinc-800 active:scale-[0.97]"
          >
            Find
          </button>
        </div>
      )}
      {unitType === "zip" && zipError && <p className="text-xs text-red-400">{zipError}</p>}

      <div
        className={cn(
          expanded
            ? "fixed inset-0 z-[60] bg-black/90 px-3 pt-[max(0.75rem,calc(var(--top-header-h)+0.75rem))] pb-[max(0.75rem,calc(var(--bottom-nav-h)+0.75rem))] sm:p-8"
            : "relative",
        )}
      >
        <div
          className={cn(
            "relative overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900",
            expanded ? "h-full" : "h-72 w-full sm:h-96",
          )}
        >
          <div className="absolute inset-0">
            <div ref={containerRef} className="h-full w-full" />
          </div>
          <div className="absolute left-3 top-3 z-10">
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              title="Expand map"
              aria-label="Expand map"
              className={cn(mapIconBtn, expanded && "invisible")}
            >
              <ExpandIcon open={expanded} />
            </button>
          </div>
          {expanded && <ExpandedCloseButton onClose={() => setExpanded(false)} />}
          {zoom < minZoom && (
            <div className="pointer-events-none absolute inset-x-0 top-3 z-10 flex justify-center px-14">
              <p className="rounded-full bg-zinc-900/90 px-3 py-1.5 text-xs text-zinc-200 shadow-elevation-3 backdrop-blur-sm">
                Zoom in to see these boundaries
              </p>
            </div>
          )}
          <div className="absolute bottom-3 left-3 z-10">
            <MapStyleSwitcher active={basemap} onChange={changeBasemap} />
          </div>
        </div>
      </div>

      {selected.length === 0 ? (
        <p className="text-xs text-zinc-400">Tap areas on the map to select them.</p>
      ) : (
        <ul className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto">
          {selected.map((a) => (
            <li key={a.geoUnitId}>
              <button
                type="button"
                onClick={() => onChange(selected.filter((s) => s.geoUnitId !== a.geoUnitId))}
                aria-label={`Remove ${a.displayName}`}
                className="flex min-h-8 items-center gap-1 rounded-full bg-amber-500/15 px-3 text-xs font-medium text-amber-200 touch-manipulation active:scale-[0.97]"
              >
                {a.displayName}
                <X className="h-3 w-3" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
