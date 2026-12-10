"use client";

import { useState } from "react";
import { getGeoUnitsByType } from "@/lib/teamEvents";
import { TEAM_COLORS } from "@/lib/teamColors";
import GeofencePicker, { UNIT_TYPE_OPTIONS, type GeofenceArea } from "./GeofencePicker";

/** Makes one team per picked area. Nothing is saved here: the teams go into the form. */
export default function GenerateTeamsPanel({
  defaultUnitType,
  onGenerate,
  onClose,
}: {
  defaultUnitType?: string;
  onGenerate: (areas: GeofenceArea[]) => void;
  onClose: () => void;
}) {
  const [unitType, setUnitType] = useState(() => {
    const option = UNIT_TYPE_OPTIONS.find((o) => o.value === defaultUnitType);
    return option && !option.manualOnly ? option.value : "nyc_borough";
  });
  const [areas, setAreas] = useState<GeofenceArea[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const typeLabel = UNIT_TYPE_OPTIONS.find((o) => o.value === unitType)?.label ?? "area";

  const selectAll = async () => {
    setLoading(true);
    setError(null);
    try {
      const { units } = await getGeoUnitsByType(unitType);
      setAreas((prev) => {
        const picked = new Set(prev.map((a) => a.geoUnitId));
        return [
          ...prev,
          ...units
            .filter((u) => !picked.has(u.id))
            .map((u) => ({ geoUnitId: u.id, displayName: u.display_name, unitType })),
        ];
      });
    } catch {
      setError("Could not load the areas");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-950/60 p-3">
      <p className="text-xs text-zinc-400">
        Pick areas and get one team for each, named after it. You can rename and recolor them before saving.
      </p>
      <GeofencePicker
        selected={areas}
        onChange={setAreas}
        defaultUnitType={unitType}
        hideManualOnly
        onUnitTypeChange={setUnitType}
      />
      <div className="flex flex-wrap items-center gap-x-4">
        <button
          type="button"
          onClick={selectAll}
          disabled={loading}
          className="min-h-9 touch-manipulation text-xs font-semibold text-emerald-400 hover:text-emerald-300 disabled:opacity-40"
        >
          {loading ? "Loading..." : `Select every ${typeLabel}`}
        </button>
        {areas.length > 0 && (
          <button
            type="button"
            onClick={() => setAreas([])}
            className="min-h-9 touch-manipulation text-xs font-semibold text-zinc-500 hover:text-zinc-300"
          >
            Clear selection
          </button>
        )}
      </div>
      {areas.length > TEAM_COLORS.length && (
        <p className="text-xs text-amber-400">
          That is {areas.length} teams. There are {TEAM_COLORS.length} colors, so some will repeat.
        </p>
      )}
      {error && <p className="text-sm text-red-400">{error}</p>}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={onClose}
          className="min-h-11 flex-1 touch-manipulation rounded-xl border border-zinc-800 text-sm font-medium text-zinc-400 hover:bg-zinc-900 active:scale-[0.97]"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={() => {
            onGenerate(areas);
            onClose();
          }}
          disabled={areas.length === 0}
          className="min-h-11 flex-1 touch-manipulation rounded-xl bg-emerald-400 text-sm font-semibold text-emerald-950 hover:bg-emerald-300 active:scale-[0.97] disabled:opacity-40"
        >
          {areas.length === 0 ? "Create teams" : `Create ${areas.length} team${areas.length === 1 ? "" : "s"}`}
        </button>
      </div>
    </div>
  );
}
