import { TEAM_COLORS } from "@/lib/teamColors";
import type { TeamEventTeam } from "@/lib/teamEvents";
import type { GeofenceArea } from "./GeofencePicker";

/** A team as it is being edited. `id` is null until it exists on the server. */
export type TeamDraft = {
  key: string;
  id: string | null;
  name: string;
  color: string | null;
  logoUrl: string | null;
  logoFile: File | null;
  logoPreview: string | null;
  areas: GeofenceArea[];
};

let draftCount = 0;

/** The first color no team uses yet, cycling once all of them are taken. */
export function nextColor(teams: TeamDraft[]): string {
  const used = new Set(teams.map((t) => t.color));
  return (TEAM_COLORS.find((c) => !used.has(c.value)) ?? TEAM_COLORS[teams.length % TEAM_COLORS.length]).value;
}

export function newTeamDraft(teams: TeamDraft[], fields: Partial<TeamDraft> = {}): TeamDraft {
  draftCount += 1;
  return {
    key: `new-${draftCount}`,
    id: null,
    name: "",
    color: nextColor(teams),
    logoUrl: null,
    logoFile: null,
    logoPreview: null,
    areas: [],
    ...fields,
  };
}

export function draftFromTeam(team: TeamEventTeam): TeamDraft {
  return {
    key: team.id,
    id: team.id,
    name: team.name,
    color: team.color,
    logoUrl: team.logo_url,
    logoFile: null,
    logoPreview: null,
    areas: team.geo_unit_ids.map((id, i) => ({
      geoUnitId: id,
      displayName: team.geo_display_names[i] ?? "Area",
      unitType: team.geo_unit_types?.[i] ?? "",
    })),
  };
}

/** True for a team nobody has typed or picked anything into. */
export const isBlankDraft = (t: TeamDraft) => !t.id && !t.name.trim() && !t.logoFile && t.areas.length === 0;

/** One team per area, named after it. Repeated names get a number. */
export function teamsFromAreas(areas: GeofenceArea[], existing: TeamDraft[]): TeamDraft[] {
  const all = [...existing];
  const names = new Set(existing.map((t) => t.name.trim().toLowerCase()));
  for (const area of areas) {
    let name = area.displayName;
    for (let n = 2; names.has(name.toLowerCase()); n += 1) name = `${area.displayName} ${n}`;
    names.add(name.toLowerCase());
    all.push(newTeamDraft(all, { name, areas: [area] }));
  }
  return all.slice(existing.length);
}

export function hasDuplicateNames(teams: TeamDraft[]): boolean {
  const names = teams.map((t) => t.name.trim());
  return new Set(names).size !== names.length;
}

export function extractErrorMessage(err: unknown, fallback: string): string {
  if (!(err instanceof Error)) return fallback;
  try {
    const parsed = JSON.parse(err.message);
    if (typeof parsed?.detail === "string") return parsed.detail;
    if (Array.isArray(parsed?.detail) && typeof parsed.detail[0]?.msg === "string") {
      return parsed.detail[0].msg.replace(/^Value error,\s*/, "");
    }
  } catch {
    // not JSON, use the fallback
  }
  return fallback;
}
