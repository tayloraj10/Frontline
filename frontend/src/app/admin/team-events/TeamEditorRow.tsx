"use client";

import { useRef } from "react";
import { Camera, Trash2 } from "lucide-react";
import { resolveTeamColor, TEAM_COLORS } from "@/lib/teamColors";
import GeofencePicker from "./GeofencePicker";
import type { TeamDraft } from "./teamDrafts";

/** One team in the create and edit forms: logo, name, color and areas. */
export default function TeamEditorRow({
  team,
  placeholder,
  onChange,
  onDelete,
  deleteDisabled,
  areasOpen,
  onToggleAreas,
  defaultUnitType,
  nearbyAreaIds,
}: {
  team: TeamDraft;
  placeholder: string;
  onChange: (fields: Partial<TeamDraft>) => void;
  onDelete: () => void;
  /** An event needs two teams, so the last two cannot be removed. */
  deleteDisabled: boolean;
  areasOpen: boolean;
  onToggleAreas: () => void;
  defaultUnitType?: string;
  nearbyAreaIds?: string[];
}) {
  const logoInput = useRef<HTMLInputElement>(null);
  const logo = team.logoPreview ?? team.logoUrl;

  return (
    <div className="flex flex-col gap-2 border-b border-zinc-800/60 pb-3 last:border-b-0 last:pb-0">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => logoInput.current?.click()}
          aria-label="Upload team logo"
          className="group relative h-11 w-11 shrink-0 touch-manipulation overflow-hidden rounded-full border-2 border-zinc-700 bg-zinc-800 transition-colors duration-150 hover:border-zinc-500 active:scale-[0.95]"
        >
          {logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logo} alt="" className="h-full w-full object-cover" />
          ) : (
            <span
              className="flex h-full w-full items-center justify-center text-xs font-bold text-white"
              style={{ backgroundColor: resolveTeamColor(team.color) }}
            >
              {team.name ? team.name[0].toUpperCase() : "+"}
            </span>
          )}
          <span className="absolute inset-0 flex items-center justify-center bg-black/50 opacity-0 transition-opacity group-hover:opacity-100">
            <Camera className="h-4 w-4 text-white" aria-hidden />
          </span>
        </button>
        <input
          ref={logoInput}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0] ?? null;
            if (file) onChange({ logoFile: file, logoPreview: URL.createObjectURL(file) });
          }}
        />
        <input
          className="min-h-11 min-w-0 flex-1 rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 transition-colors duration-150 focus:border-emerald-600 focus:outline-none"
          placeholder={placeholder}
          aria-label="Team name"
          value={team.name}
          onChange={(e) => onChange({ name: e.target.value })}
        />
        <button
          type="button"
          onClick={onDelete}
          disabled={deleteDisabled}
          aria-label={`Delete team ${team.name}`.trim()}
          title={deleteDisabled ? "An event needs at least two teams" : "Delete team"}
          className="flex h-11 w-11 shrink-0 touch-manipulation items-center justify-center rounded-lg text-zinc-500 transition-colors duration-150 hover:bg-zinc-800 hover:text-red-400 disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-zinc-500"
        >
          <Trash2 className="h-4 w-4" aria-hidden />
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 pl-14">
        {TEAM_COLORS.map((c) => (
          <button
            key={c.value}
            type="button"
            onClick={() => onChange({ color: c.value })}
            aria-label={c.value}
            aria-pressed={team.color === c.value}
            className={`h-6 w-6 rounded-full ${c.swatch} transition-transform duration-150 ${
              team.color === c.value
                ? "scale-110 ring-2 ring-white ring-offset-2 ring-offset-zinc-900"
                : "opacity-50 hover:opacity-80"
            }`}
          />
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-x-3 pl-14">
        <span className="min-w-0 text-xs text-zinc-400">
          {team.areas.length > 0 ? `Areas: ${team.areas.map((a) => a.displayName).join(", ")}` : "No areas assigned"}
        </span>
        <button
          type="button"
          onClick={onToggleAreas}
          className="min-h-9 touch-manipulation text-xs font-semibold text-emerald-400 hover:text-emerald-300"
        >
          {areasOpen ? "Close map" : team.areas.length > 0 ? "Change" : "Assign areas"}
        </button>
        {team.areas.length > 0 && (
          <button
            type="button"
            onClick={() => onChange({ areas: [] })}
            className="min-h-9 touch-manipulation text-xs font-semibold text-zinc-500 hover:text-red-400"
          >
            Clear
          </button>
        )}
      </div>

      {areasOpen && (
        <GeofencePicker
          selected={team.areas}
          onChange={(areas) => onChange({ areas })}
          defaultUnitType={defaultUnitType}
          nearbyAreaIds={nearbyAreaIds}
        />
      )}
    </div>
  );
}
