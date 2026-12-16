// Admin CRM: types, API calls and list filtering. The backend (app/api/routes/crm.py) is admin only.
import { createClient } from "@/lib/supabase/client";

const API = `${process.env.NEXT_PUBLIC_FASTAPI_URL ?? "http://localhost:8000"}/api/crm`;

export async function crmFetch<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const { data } = await createClient().auth.getSession();
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${data.session?.access_token}`,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    const detail = (await res.json().catch(() => null))?.detail;
    const message = typeof detail === "string" ? detail : detail?.[0]?.msg;
    throw new Error(message ?? `Request failed (${res.status}).`);
  }
  return res.json();
}

export interface Person {
  id: string;
  user_id: string | null;
  contact_id: string | null;
  name: string | null;
  username: string | null;
  email: string | null;
  avatar_url: string | null;
  points: number;
  spendable_points: number;
  contribution_count: number;
  contribution_value: number;
  joined_at: string;
  last_active_at: string | null;
  home_area: string | null;
  interests: string[];
  usage_reasons: string[];
  group_ids: string[];
  campaign_ids: string[];
  organization: string | null;
  contact_type: string | null;
  tags: string[];
}

export interface Named {
  id: string;
  name: string;
}

export interface PeopleResponse {
  people: Person[];
  groups: Named[];
  campaigns: Named[];
}

export interface Task {
  id: string;
  title: string;
  due_date: string | null;
  done_at: string | null;
  person_id?: string;
  person_name?: string;
}

export const PIPELINES = [
  { value: "funding", label: "Funding" },
  { value: "sponsor", label: "Sponsors" },
  { value: "partner", label: "Partners" },
] as const;
export type PipelineKey = (typeof PIPELINES)[number]["value"];

export const STAGES = [
  { value: "lead", label: "Lead" },
  { value: "contacted", label: "Contacted" },
  { value: "meeting", label: "Meeting" },
  { value: "committed", label: "Committed" },
  { value: "declined", label: "Declined" },
] as const;
export type StageKey = (typeof STAGES)[number]["value"];

export interface Deal {
  id: string;
  pipeline: PipelineKey;
  stage: StageKey;
  title: string;
  amount_cents: number | null;
  next_step: string | null;
  person_id?: string;
  person_name?: string;
  organization?: string | null;
}

export interface PersonDetail {
  person: Person;
  groups: { id: string; name: string; slug: string; role: string; joined_at: string }[];
  contributions: { campaign: string; type: string; count: number; total: number }[];
  plus: { status: string; current_period_end: string | null } | null;
  timeline: { at: string; kind: string; label: string }[];
  notes: { id: string; body: string; created_at: string }[];
  tasks: Task[];
  deals: Deal[];
}

export const CONTACT_TYPES = [
  { value: "funder", label: "Funder" },
  { value: "sponsor", label: "Sponsor" },
  { value: "partner", label: "Partner" },
  { value: "press", label: "Press" },
  { value: "government", label: "Government" },
  { value: "volunteer", label: "Volunteer" },
  { value: "other", label: "Other" },
];

export interface Filters {
  search: string;
  who: "all" | "users" | "outside";
  group: string;
  campaign: string;
  tag: string;
  type: string;
  interest: string;
  reason: string;
  homeArea: string;
  minContributions: string;
  minPoints: string;
  joinedAfter: string;
  joinedBefore: string;
  activeWithin: string;
  inactiveFor: string;
  sort: "joined" | "name" | "active" | "points" | "contributions";
}

export const DEFAULT_FILTERS: Filters = {
  search: "",
  who: "all",
  group: "",
  campaign: "",
  tag: "",
  type: "",
  interest: "",
  reason: "",
  homeArea: "",
  minContributions: "",
  minPoints: "",
  joinedAfter: "",
  joinedBefore: "",
  activeWithin: "",
  inactiveFor: "",
  sort: "joined",
};

const DAY_MS = 86_400_000;

export function filterPeople(people: Person[], f: Filters): Person[] {
  const search = f.search.trim().toLowerCase();
  const area = f.homeArea.trim().toLowerCase();
  const now = Date.now();
  const idleDays = (p: Person) => (p.last_active_at ? (now - Date.parse(p.last_active_at)) / DAY_MS : Infinity);

  const matches = people.filter((p) => {
    if (search && ![p.name, p.username, p.email, p.organization].some((v) => v?.toLowerCase().includes(search))) return false;
    if (f.who === "users" && !p.user_id) return false;
    if (f.who === "outside" && p.user_id) return false;
    if (f.group && !p.group_ids.includes(f.group)) return false;
    if (f.campaign && !p.campaign_ids.includes(f.campaign)) return false;
    if (f.tag && !p.tags.includes(f.tag)) return false;
    if (f.type && p.contact_type !== f.type) return false;
    if (f.interest && !p.interests.includes(f.interest)) return false;
    if (f.reason && !p.usage_reasons.includes(f.reason)) return false;
    if (area && !p.home_area?.toLowerCase().includes(area)) return false;
    if (f.minContributions && p.contribution_count < Number(f.minContributions)) return false;
    if (f.minPoints && p.points < Number(f.minPoints)) return false;
    if (f.joinedAfter && p.joined_at.slice(0, 10) < f.joinedAfter) return false;
    if (f.joinedBefore && p.joined_at.slice(0, 10) > f.joinedBefore) return false;
    if (f.activeWithin && !(idleDays(p) <= Number(f.activeWithin))) return false;
    // "Gone quiet" is about app users; outside contacts have no activity to measure.
    if (f.inactiveFor && !(p.user_id && idleDays(p) >= Number(f.inactiveFor))) return false;
    return true;
  });

  const time = (v: string | null) => (v ? Date.parse(v) : 0);
  const compare: Record<Filters["sort"], (a: Person, b: Person) => number> = {
    joined: (a, b) => time(b.joined_at) - time(a.joined_at),
    name: (a, b) => (a.name ?? "").localeCompare(b.name ?? ""),
    active: (a, b) => time(b.last_active_at) - time(a.last_active_at),
    points: (a, b) => b.points - a.points,
    contributions: (a, b) => b.contribution_count - a.contribution_count,
  };
  return matches.sort(compare[f.sort]);
}

export function toCsv(people: Person[], groups: Named[]): string {
  const groupName = new Map(groups.map((g) => [g.id, g.name]));
  // Names are user-written: quote every cell and defuse anything a spreadsheet would run as a formula.
  const cell = (v: unknown) => {
    const s = String(v ?? "");
    return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replaceAll('"', '""')}"`;
  };
  const header = ["Name", "Username", "Email", "Organization", "Type", "Tags", "Groups", "Contributions", "Points", "Joined", "Last active"];
  const rows = people.map((p) => [
    p.name,
    p.username,
    p.email,
    p.organization,
    p.contact_type,
    p.tags.join("; "),
    p.group_ids.map((id) => groupName.get(id)).join("; "),
    p.contribution_count,
    p.points,
    p.joined_at.slice(0, 10),
    p.last_active_at?.slice(0, 10),
  ]);
  return [header, ...rows].map((r) => r.map(cell).join(",")).join("\r\n");
}

/** A timestamp or a YYYY-MM-DD date, shown in the viewer's locale. */
export function shortDate(value: string | null): string {
  if (!value) return "Never";
  const date = new Date(value.length === 10 ? `${value}T00:00:00` : value);
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export const money = (cents: number) => `$${(cents / 100).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
