"use client";

import { useEffect, useMemo, useState } from "react";
import { Info } from "lucide-react";
import { Select } from "@/components/ui/fields";
import { downloadImage, shareImage } from "@/lib/share";
import { canReviewTeamEvent, getTeamEventAdminSummary, type StatsInterval, type TeamEventAdminSummary } from "@/lib/teamEvents";
import { resolveTeamColor } from "@/lib/teamColors";
import { CARD_BG_STYLES, type CardBgStyle } from "@/lib/cardBackground";
import { renderTeamEventShareCard, type TeamEventShareCardOptions } from "@/lib/teamEventShareCard";
import BodyPortal from "@/components/ui/BodyPortal";

const INTERVALS: { value: StatsInterval; label: string }[] = [
  { value: "today", label: "Today" },
  { value: "week", label: "This week" },
  { value: "month", label: "This month" },
  { value: "all", label: "All time" },
];

const exportButtonCls =
  "touch-manipulation active:scale-[0.97] min-h-11 flex-1 text-xs font-semibold text-zinc-200 border border-zinc-800 rounded-lg px-3";

interface EventTeam {
  id: string;
  name: string;
  color: string | null;
  logo_url: string | null;
}

interface Props {
  teamEventId: string;
  eventTitle: string;
  eventLogoUrl: string | null;
  teams: EventTeam[];
  userId: string | null;
}

function proxiedImageUrl(url: string): string {
  return `/api/image-proxy?url=${encodeURIComponent(url)}`;
}

export default function EventShareExportSection({ teamEventId, eventTitle, eventLogoUrl, teams, userId }: Props) {
  const [interval, setInterval] = useState<StatsInterval>("all");
  const [data, setData] = useState<TeamEventAdminSummary | null>(null);
  const [error, setError] = useState(false);
  const [selectedTeamId, setSelectedTeamId] = useState<string>(teams[0]?.id ?? "");
  const [previewOpen, setPreviewOpen] = useState(false);
  const [shareBusy, setShareBusy] = useState<"share" | "download" | null>(null);
  const [bgStyle, setBgStyle] = useState<CardBgStyle>("vertical");
  const [canManage, setCanManage] = useState(false);
  const [exportInfoOpen, setExportInfoOpen] = useState(false);

  const fastapiUrl = process.env.NEXT_PUBLIC_FASTAPI_URL;

  useEffect(() => {
    if (!userId) return;
    canReviewTeamEvent({ teamEventId, userId }).then(setCanManage).catch(() => setCanManage(false));
  }, [teamEventId, userId]);

  useEffect(() => {
    const controller = new AbortController();
    getTeamEventAdminSummary({ teamEventId, interval, signal: controller.signal })
      .then((summary) => {
        setData(summary);
        setError(false);
      })
      .catch((err) => {
        if (err?.name !== "AbortError") setError(true);
      });
    return () => controller.abort();
  }, [teamEventId, interval]);

  const selectedTeam = teams.find((t) => t.id === selectedTeamId) ?? null;
  const selectedTeamStats = data?.teams.find((t) => t.team_id === selectedTeamId) ?? null;

  const intervalLabel = INTERVALS.find((i) => i.value === interval)?.label ?? "All time";

  const cardOptions = useMemo<TeamEventShareCardOptions | null>(() => {
    if (!selectedTeam || !selectedTeamStats || !data) return null;
    const ahead = data.teams.filter((t) => t.total_value > selectedTeamStats.total_value).length;
    return {
      eventTitle,
      eventImageUrl: eventLogoUrl ? proxiedImageUrl(eventLogoUrl) : null,
      teamName: selectedTeam.name,
      teamLogoUrl: selectedTeam.logo_url ? proxiedImageUrl(selectedTeam.logo_url) : null,
      teamColor: selectedTeam.color ? resolveTeamColor(selectedTeam.color) : "#065f46",
      totalValue: selectedTeamStats.total_value,
      submissionCount: selectedTeamStats.submission_count,
      memberCount: selectedTeamStats.participant_count,
      rank: selectedTeamStats.total_value > 0 ? ahead + 1 : null,
      intervalLabel,
      bgStyle,
    };
  }, [selectedTeam, selectedTeamStats, data, eventTitle, eventLogoUrl, intervalLabel, bgStyle]);

  // The preview is the exported image itself, so the two can never drift apart.
  const [preview, setPreview] = useState<{ options: TeamEventShareCardOptions; url: string } | null>(null);

  useEffect(() => {
    if (!previewOpen || !cardOptions) return;
    let cancelled = false;
    renderTeamEventShareCard(cardOptions).then((url) => {
      if (!cancelled) setPreview({ options: cardOptions, url });
    });
    return () => {
      cancelled = true;
    };
  }, [previewOpen, cardOptions]);

  async function renderCardBlob(): Promise<Blob | null> {
    if (!cardOptions) return null;
    const dataUrl = await renderTeamEventShareCard(cardOptions);
    const res = await fetch(dataUrl);
    return res.blob();
  }

  function cardFilename(): string {
    const teamSlug = (selectedTeam?.name ?? "team").toLowerCase().replace(/[^a-z0-9]+/g, "-");
    return `${teamSlug}-${interval}.png`;
  }

  async function handleShareCard() {
    setShareBusy("share");
    try {
      const blob = await renderCardBlob();
      if (!blob) return;
      await shareImage(blob, cardFilename(), { title: `${selectedTeam?.name} · ${eventTitle}` });
    } finally {
      setShareBusy(null);
    }
  }

  async function handleDownloadCard() {
    setShareBusy("download");
    try {
      const blob = await renderCardBlob();
      if (!blob) return;
      await downloadImage(blob, cardFilename(), { title: `${selectedTeam?.name} · ${eventTitle}` });
    } finally {
      setShareBusy(null);
    }
  }

  function exportData(format: "csv" | "xlsx") {
    if (!userId) return;
    const qs = new URLSearchParams({ requesting_user_id: userId });
    window.open(`${fastapiUrl}/api/team-events/${teamEventId}/export/full.${format}?${qs}`, "_blank");
  }

  return (
    <div>
      {error && <p className="text-sm text-red-400 mb-4">Failed to load team stats.</p>}

      {data && (
        <div className="space-y-4">
          {teams.length > 0 && (
            <div className="rounded-[20px] p-4 bg-zinc-900">
              <h3 className="text-xs font-bold text-zinc-500 uppercase tracking-wider mb-3">Share a team&apos;s card</h3>
              <div className="flex gap-1.5 overflow-x-auto -mx-1 px-1 mb-3">
                {INTERVALS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    className={`touch-manipulation active:scale-[0.97] shrink-0 min-h-9 px-3 text-xs font-semibold rounded-full border transition-colors ${
                      interval === opt.value ? "border-emerald-400/60 text-emerald-400 bg-emerald-400/10" : "border-zinc-800 text-zinc-500"
                    }`}
                    onClick={() => setInterval(opt.value)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <div className="mb-3">
                <Select bare
                  value={selectedTeamId}
                  onChange={(e) => setSelectedTeamId(e.target.value)}
                  className="w-full bg-zinc-900 border border-zinc-800 rounded-lg px-3 py-2 text-sm text-zinc-200"
                >
                  {teams.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </Select>
              </div>
              <button
                type="button"
                disabled={!selectedTeamStats}
                onClick={() => setPreviewOpen(true)}
                className="touch-manipulation active:scale-[0.97] w-full text-xs font-semibold text-sky-400 border border-sky-900 rounded-lg px-3 py-2 disabled:opacity-50"
              >
                Preview card
              </button>
            </div>
          )}

          {previewOpen && selectedTeam && selectedTeamStats && (
            <BodyPortal>
              <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 px-4 py-8">
                <div className="w-full max-w-sm rounded-2xl border border-zinc-800 bg-zinc-950 p-5 shadow-elevation-3">
                  <div className="mb-4 flex items-center justify-between">
                    <span className="text-sm font-semibold text-zinc-300">Share Card</span>
                    <button
                      onClick={() => setPreviewOpen(false)}
                      className="touch-manipulation inline-flex items-center justify-center min-h-11 px-4 rounded-full bg-zinc-800 hover:bg-zinc-700 text-sm font-semibold text-zinc-200 active:scale-[0.97] transition-[background-color,transform] duration-150"
                    >
                      Close
                    </button>
                  </div>

                  <div className="mb-3 flex justify-center">
                    <Select bare
                      value={bgStyle}
                      onChange={(e) => setBgStyle(e.target.value as CardBgStyle)}
                      className="rounded-lg border border-zinc-800/40 bg-zinc-900 px-2.5 py-1.5 text-[11px] font-medium text-zinc-300 touch-manipulation"
                    >
                      {CARD_BG_STYLES.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </Select>
                  </div>

                  <div className="flex justify-center">
                    {preview && preview.options === cardOptions ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={preview.url} alt={`Share card for ${selectedTeam.name}`} className="aspect-square w-full" />
                    ) : (
                      <div className="aspect-square w-full animate-pulse rounded-[20px] bg-zinc-900" />
                    )}
                  </div>

                  <div className="mt-4 flex gap-2">
                    <button
                      onClick={handleDownloadCard}
                      disabled={shareBusy !== null}
                      className="flex-1 px-3 py-2 text-xs font-medium border border-zinc-700 text-zinc-300 rounded-xl transition-[background-color,border-color] duration-150 hover:border-zinc-500 disabled:opacity-50 touch-manipulation"
                    >
                      {shareBusy === "download" ? "Downloading…" : "Download"}
                    </button>
                    <button
                      onClick={handleShareCard}
                      disabled={shareBusy !== null}
                      className="flex-1 px-3 py-2 text-xs font-semibold bg-emerald-600 text-white rounded-lg transition-colors duration-150 hover:bg-emerald-500 disabled:opacity-50 touch-manipulation"
                    >
                      {shareBusy === "share" ? "Sharing…" : "Share"}
                    </button>
                  </div>
                </div>
              </div>
            </BodyPortal>
          )}

          {canManage && (
            <div>
              <div className="flex items-center gap-1">
                <h3 className="text-xs font-bold text-zinc-500 uppercase tracking-wider">Organizer export</h3>
                <button
                  type="button"
                  onClick={() => setExportInfoOpen((open) => !open)}
                  aria-label="What is in the export?"
                  aria-expanded={exportInfoOpen}
                  className={`inline-flex h-11 w-11 items-center justify-center touch-manipulation active:scale-95 ${
                    exportInfoOpen ? "text-sky-300" : "text-zinc-500 hover:text-zinc-200"
                  }`}
                >
                  <Info className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
              {exportInfoOpen && (
                <div className="mb-2 rounded-lg bg-zinc-900 px-3 py-2.5 text-xs text-zinc-400">
                  <p className="font-semibold text-zinc-300">Both formats include:</p>
                  <ul className="mt-1 list-disc space-y-1 pl-4">
                    <li>Teams: points, submissions and member counts</li>
                    <li>Points by contribution type</li>
                    <li>Top 10 contributors</li>
                    <li>Every participant: team, group represented and join date</li>
                    <li>Every submission: date, person, team, type, points, review status and flag reason</li>
                  </ul>
                  <p className="mt-1">Always covers the whole event. Does not include photos or locations.</p>
                </div>
              )}
              <div className="flex gap-2">
                <button type="button" onClick={() => exportData("csv")} className={exportButtonCls}>
                  Export CSV
                </button>
                <button type="button" onClick={() => exportData("xlsx")} className={exportButtonCls}>
                  Export Excel
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
