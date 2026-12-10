"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { getTeamEventStats, type TeamEventTeamStats } from "@/lib/teamEvents";
import { resolveTeamColor } from "@/lib/teamColors";
import { formatPoints } from "@/lib/formatPoints";
import { computeRanks } from "@/lib/ranking";
import TeamAvatar from "@/components/team-events/TeamAvatar";
import Avatar from "@/components/ui/Avatar";
import PlusFlair from "@/components/billing/PlusFlair";

const PREVIEW_COUNT = 5;

type Row = {
  key: string;
  label: string;
  detail?: string;
  value: number;
  avatarUrl: string | null;
  username?: string | null;
  href?: string;
  isPlus?: boolean;
};

function ContributorList({ title, rows }: { title: string; rows: Row[] }) {
  const [expanded, setExpanded] = useState(false);
  if (rows.length === 0) return null;
  const sorted = [...rows].sort((a, b) => b.value - a.value);
  const shown = expanded ? sorted : sorted.slice(0, PREVIEW_COUNT);

  return (
    <div className="space-y-2">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
        {title} ({rows.length})
      </p>
      {shown.map((row) => {
        const avatar = <Avatar avatarUrl={row.avatarUrl} name={row.label} username={row.username} size="sm" />;
        return (
          <div key={row.key} className="flex items-center gap-2.5 text-sm text-zinc-300">
            {row.href ? <Link href={row.href}>{avatar}</Link> : avatar}
            <span className="min-w-0 flex-1 truncate">
              {row.label}
              <PlusFlair isPlus={row.isPlus} />
              {row.detail && <span className="text-zinc-600"> {row.detail}</span>}
            </span>
            <span className="shrink-0 tabular-nums text-zinc-400">{formatPoints(row.value)} pts</span>
          </div>
        );
      })}
      {rows.length > PREVIEW_COUNT && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="min-h-11 text-sm font-semibold text-emerald-400 hover:text-emerald-300 touch-manipulation"
        >
          {expanded ? "Show less" : `Show all ${rows.length}`}
        </button>
      )}
    </div>
  );
}

export default function StatsClient({
  teamEventId,
  initialStats,
  logos,
}: {
  teamEventId: string;
  initialStats: TeamEventTeamStats[];
  /** Team logo URLs by team id; the stats payload does not carry them. */
  logos: Record<string, string | null>;
}) {
  const [stats, setStats] = useState(initialStats);
  const [openTeamId, setOpenTeamId] = useState<string | null>(null);

  useEffect(() => {
    const interval = setInterval(() => {
      getTeamEventStats(teamEventId).then(setStats).catch(() => {});
    }, 20000);
    return () => clearInterval(interval);
  }, [teamEventId]);

  if (stats.length === 0) {
    return <p className="text-sm text-zinc-500">No teams yet.</p>;
  }

  const sorted = [...stats].sort((a, b) => b.total_value - a.total_value);
  const ranks = computeRanks(sorted, (t) => t.total_value);
  const leaderValue = sorted[0].total_value;

  return (
    <ol className="space-y-1.5">
      {sorted.map((team, i) => {
        const color = resolveTeamColor(team.color);
        const scored = leaderValue > 0;
        const open = openTeamId === team.team_id;
        const empty = team.groups.length === 0 && team.individuals.length === 0;
        const behind = leaderValue - team.total_value;
        return (
          <li key={team.team_id} className="overflow-hidden rounded-[20px] bg-zinc-900 ring-1 ring-inset ring-zinc-800/40">
            <button
              type="button"
              onClick={() => setOpenTeamId(open ? null : team.team_id)}
              aria-expanded={open}
              className="flex w-full items-center gap-3 px-3 py-3 text-left touch-manipulation"
              style={{ background: `linear-gradient(135deg, ${color}40, ${color}0d 70%)` }}
            >
              <span
                className={`w-6 shrink-0 text-center font-display text-xl font-extrabold tabular-nums ${
                  scored && ranks[i] === 1 ? "text-amber-300" : "text-zinc-500"
                }`}
              >
                {scored ? ranks[i] : "-"}
              </span>
              <TeamAvatar name={team.name} color={team.color} logoUrl={logos[team.team_id]} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-display text-base font-extrabold tracking-tight text-zinc-50">{team.name}</span>
                <span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-zinc-950/60">
                  <span
                    className="block h-full rounded-full transition-[width] duration-500"
                    style={{ width: `${scored ? (team.total_value / leaderValue) * 100 : 0}%`, backgroundColor: color }}
                  />
                </span>
                <span className="mt-1 block truncate text-[11px] text-zinc-400">
                  {team.submission_count} {team.submission_count === 1 ? "submission" : "submissions"}
                  {scored && behind > 0 && ` · ${formatPoints(behind)} behind`}
                </span>
              </span>
              <span className="min-w-12 shrink-0 text-right">
                <span className="block font-display text-3xl font-extrabold leading-none tabular-nums text-zinc-50">
                  {formatPoints(team.total_value)}
                </span>
                <span className="mt-1 block text-[11px] font-semibold uppercase tracking-wider text-zinc-400">pts</span>
              </span>
              <ChevronDown className={`h-4 w-4 shrink-0 text-zinc-500 transition-transform duration-150 ${open ? "rotate-180" : ""}`} />
            </button>

            {open && (
              <div className="space-y-4 px-4 py-3">
                <ContributorList
                  title="Groups"
                  rows={team.groups.map((g) => ({
                    key: g.group_id,
                    label: g.group_name,
                    detail: `(${g.member_count} ${g.member_count === 1 ? "member" : "members"})`,
                    value: g.total_value,
                    avatarUrl: g.logo_url,
                    href: `/groups/${g.slug}`,
                  }))}
                />
                <ContributorList
                  title="Individuals"
                  rows={team.individuals.map((p) => ({
                    key: p.user_id,
                    label: p.display_name || p.username || "Unknown",
                    value: p.total_value,
                    avatarUrl: p.avatar_url,
                    username: p.username,
                    isPlus: p.is_plus,
                  }))}
                />
                {empty && <p className="text-xs text-zinc-600">No participants yet.</p>}
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}
