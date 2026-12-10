"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import {
  canReviewTeamEvent,
  deleteTeamEventSubmission,
  listTeamEventSubmissions,
  patchTeamEventSubmission,
  type TeamEventReviewStatus,
  type TeamEventSubmission,
  type TeamEventTeam,
} from "@/lib/teamEvents";
import BodyPortal from "@/components/ui/BodyPortal";
import { TeamAreasProvider } from "@/components/map/TeamAreas";
import Avatar from "@/components/ui/Avatar";

const Lightbox = dynamic(() => import("@/components/Lightbox"), { ssr: false });

const MiniMapPreview = dynamic(() => import("@/components/map/MiniMapPreview"), {
  ssr: false,
  loading: () => <div className="w-full h-[280px] rounded-lg bg-zinc-800 animate-pulse" />,
});

const RoutePreviewMap = dynamic(() => import("@/components/map/RoutePreviewMap"), {
  ssr: false,
  loading: () => <div className="w-full h-[280px] rounded-lg bg-zinc-800 animate-pulse" />,
});

function extractErrorMessage(err: unknown, fallback: string): string {
  if (!(err instanceof Error)) return fallback;
  try {
    const parsed = JSON.parse(err.message);
    if (parsed && typeof parsed.detail === "string") return parsed.detail;
  } catch {
    // not JSON
  }
  return err.message || fallback;
}

const inputCls = "bg-zinc-950 border border-zinc-800 rounded-lg px-2 py-1.5 text-zinc-100 text-sm";

const MAP_STYLES = [
  { id: "outdoor", label: "Terrain", icon: "⛰️" },
  { id: "streets", label: "Streets", icon: "🗺️" },
  { id: "hybrid", label: "Satellite", icon: "🛰️" },
];

type StatusFilter = TeamEventReviewStatus | "all";

const FILTERS: { value: StatusFilter; label: string }[] = [
  { value: "pending", label: "To review" },
  { value: "approved", label: "Reviewed" },
  { value: "flagged", label: "Flagged" },
  { value: "all", label: "All" },
];

const STATUS_BADGE: Record<TeamEventReviewStatus, { label: string; cls: string }> = {
  pending: { label: "To review", cls: "bg-amber-400/10 text-amber-300" },
  approved: { label: "Reviewed", cls: "bg-emerald-400/10 text-emerald-300" },
  flagged: { label: "Flagged, not counted", cls: "bg-red-400/10 text-red-300" },
};

const actionCls =
  "inline-flex flex-1 items-center justify-center gap-1.5 min-h-11 px-4 rounded-full text-sm font-semibold active:scale-[0.97] transition-[background-color,transform] duration-150 touch-manipulation disabled:opacity-50";

type EditableFields = { value: number | null; small_bags: number | null; large_bags: number | null; pounds: number | null };

export default function ReviewClient({
  teamEventId,
  userId,
  teams,
}: {
  teamEventId: string;
  userId: string | null;
  teams: TeamEventTeam[];
}) {
  const [allowed, setAllowed] = useState<boolean | null>(userId ? null : false);
  const [submissions, setSubmissions] = useState<TeamEventSubmission[] | null>(null);
  const [submissionsError, setSubmissionsError] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editFields, setEditFields] = useState<EditableFields>({ value: null, small_bags: null, large_bags: null, pounds: null });
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [mapSubmission, setMapSubmission] = useState<TeamEventSubmission | null>(null);
  const [mapStyle, setMapStyle] = useState("outdoor");
  const [filter, setFilter] = useState<StatusFilter>("pending");
  const [flaggingId, setFlaggingId] = useState<string | null>(null);
  const [flagNote, setFlagNote] = useState("");
  const [lightbox, setLightbox] = useState<{ images: string[]; index: number } | null>(null);

  useEffect(() => {
    if (!userId) return;
    canReviewTeamEvent({ teamEventId, userId }).then(setAllowed).catch(() => setAllowed(false));
  }, [teamEventId, userId]);

  useEffect(() => {
    if (!allowed || !userId) return;
    listTeamEventSubmissions({ teamEventId, requestingUserId: userId })
      .then(setSubmissions)
      .catch((err) => setSubmissionsError(extractErrorMessage(err, "Failed to load submissions")));
  }, [allowed, teamEventId, userId]);

  const teamNameById = new Map(teams.map((t) => [t.id, t.name]));

  const startEdit = (s: TeamEventSubmission) => {
    setEditingId(s.id);
    setEditFields({ value: s.value, small_bags: s.small_bags, large_bags: s.large_bags, pounds: s.pounds });
  };

  const saveEdit = async (s: TeamEventSubmission) => {
    if (!userId) return;
    setSavingId(s.id);
    setSubmissionsError(null);
    try {
      await patchTeamEventSubmission({
        teamEventId,
        contributionId: s.id,
        requestingUserId: userId,
        value: editFields.value ?? undefined,
        smallBags: editFields.small_bags ?? undefined,
        largeBags: editFields.large_bags ?? undefined,
        pounds: editFields.pounds ?? undefined,
      });
      setSubmissions((prev) => prev?.map((x) => (x.id === s.id ? { ...x, ...editFields } : x)) ?? null);
      setEditingId(null);
    } catch (err) {
      setSubmissionsError(extractErrorMessage(err, "Failed to update submission"));
    } finally {
      setSavingId(null);
    }
  };

  const handleDelete = async (s: TeamEventSubmission) => {
    if (!userId) return;
    setSavingId(s.id);
    setSubmissionsError(null);
    try {
      await deleteTeamEventSubmission({ teamEventId, contributionId: s.id, requestingUserId: userId });
      setSubmissions((prev) => prev?.filter((x) => x.id !== s.id) ?? null);
      setConfirmDeleteId(null);
    } catch (err) {
      setSubmissionsError(extractErrorMessage(err, "Failed to delete submission"));
    } finally {
      setSavingId(null);
    }
  };

  const setStatus = async (s: TeamEventSubmission, reviewStatus: TeamEventReviewStatus, note?: string) => {
    if (!userId) return;
    setSavingId(s.id);
    setSubmissionsError(null);
    try {
      await patchTeamEventSubmission({ teamEventId, contributionId: s.id, requestingUserId: userId, reviewStatus, reviewNote: note });
      const flag_note = reviewStatus === "flagged" ? note?.trim() || null : null;
      setSubmissions((prev) => prev?.map((x) => (x.id === s.id ? { ...x, review_status: reviewStatus, flag_note } : x)) ?? null);
      setFlaggingId(null);
    } catch (err) {
      setSubmissionsError(extractErrorMessage(err, "Failed to update submission"));
    } finally {
      setSavingId(null);
    }
  };

  const countFor = (value: StatusFilter) =>
    submissions?.filter((s) => value === "all" || s.review_status === value).length ?? 0;
  const visible = submissions?.filter((s) => filter === "all" || s.review_status === filter) ?? [];

  if (allowed === null) return <p className="text-sm text-zinc-500">Loading...</p>;

  if (!allowed) {
    return <p className="text-sm text-red-400">You don&apos;t have permission to review this event.</p>;
  }

  return (
    <div className="space-y-3">
      {submissionsError && <p className="text-sm text-red-400">{submissionsError}</p>}
      {submissions && submissions.length > 0 && (
        <div className="flex gap-1.5 overflow-x-auto -mx-1 px-1">
          {FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              onClick={() => setFilter(f.value)}
              className={`touch-manipulation active:scale-[0.97] shrink-0 min-h-9 px-3 text-xs font-semibold rounded-full border transition-colors ${
                filter === f.value ? "border-emerald-400/60 text-emerald-400 bg-emerald-400/10" : "border-zinc-800 text-zinc-500"
              }`}
            >
              {f.label} <span className="tabular-nums">{countFor(f.value)}</span>
            </button>
          ))}
        </div>
      )}
      {!submissions ? (
        <p className="text-sm text-zinc-500">Loading...</p>
      ) : submissions.length === 0 ? (
        <p className="text-sm text-zinc-500">No submissions yet.</p>
      ) : visible.length === 0 ? (
        <p className="text-sm text-zinc-500">{filter === "pending" ? "All caught up, nothing left to review." : "Nothing here."}</p>
      ) : (
        visible.map((s) => {
          const isEditing = editingId === s.id;
          const isSaving = savingId === s.id;
          const submitterLabel = s.display_name || s.username || "Unknown submitter";
          const images = Array.from(new Set([s.photo_url, ...(s.image_urls ?? [])].filter((u): u is string => Boolean(u))));

          return (
            <div key={s.id} className="rounded-[20px] bg-zinc-900 p-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <Avatar avatarUrl={s.avatar_url} name={submitterLabel} username={s.username} size="md" />
                  <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-zinc-100">
                    {submitterLabel}
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${STATUS_BADGE[s.review_status].cls}`}>
                      {STATUS_BADGE[s.review_status].label}
                    </span>
                  </p>
                  <p className="text-xs text-zinc-500">
                    {s.team_id ? teamNameById.get(s.team_id) ?? s.team_name ?? "No team" : "No team"}
                    {" · "}
                    {s.representing_group_name ? `Representing ${s.representing_group_name}` : "Individual participant"}
                    {" · "}
                    {s.contribution_type}
                    {" · "}
                    {new Date(s.created_at).toLocaleString()}
                  </p>
                  </div>
                </div>
                {!isEditing && (
                  <div className="flex gap-2 shrink-0">
                    <button
                      onClick={() => startEdit(s)}
                      disabled={isSaving}
                      className="px-2.5 py-1.5 rounded-xl border border-zinc-700 text-zinc-300 text-xs hover:bg-zinc-800 transition-colors duration-150"
                    >
                      Edit
                    </button>
                    <button
                      onClick={() => setConfirmDeleteId(s.id)}
                      disabled={isSaving}
                      className="px-2.5 py-1.5 rounded-lg border border-red-900/50 text-red-400 text-xs hover:bg-red-950/40 transition-colors duration-150"
                    >
                      Delete
                    </button>
                  </div>
                )}
              </div>

              {images.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {images.map((url, index) => (
                    <button
                      key={url}
                      type="button"
                      onClick={() => setLightbox({ images, index })}
                      aria-label="Enlarge photo"
                      className="overflow-hidden rounded-lg border border-zinc-800 cursor-zoom-in active:scale-[0.97] transition-transform duration-150 touch-manipulation"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={url} alt="Submission" className="w-28 h-28 object-cover" />
                    </button>
                  ))}
                </div>
              )}

              {isEditing ? (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <label className="text-xs text-zinc-500 space-y-1">
                    Value
                    <input
                      type="number"
                      className={`${inputCls} w-full`}
                      value={editFields.value ?? ""}
                      onChange={(e) => setEditFields((f) => ({ ...f, value: e.target.value === "" ? null : Number(e.target.value) }))}
                    />
                  </label>
                  <label className="text-xs text-zinc-500 space-y-1">
                    Small bags
                    <input
                      type="number"
                      className={`${inputCls} w-full`}
                      value={editFields.small_bags ?? ""}
                      onChange={(e) => setEditFields((f) => ({ ...f, small_bags: e.target.value === "" ? null : Number(e.target.value) }))}
                    />
                  </label>
                  <label className="text-xs text-zinc-500 space-y-1">
                    Large bags
                    <input
                      type="number"
                      className={`${inputCls} w-full`}
                      value={editFields.large_bags ?? ""}
                      onChange={(e) => setEditFields((f) => ({ ...f, large_bags: e.target.value === "" ? null : Number(e.target.value) }))}
                    />
                  </label>
                  <label className="text-xs text-zinc-500 space-y-1">
                    Pounds
                    <input
                      type="number"
                      className={`${inputCls} w-full`}
                      value={editFields.pounds ?? ""}
                      onChange={(e) => setEditFields((f) => ({ ...f, pounds: e.target.value === "" ? null : Number(e.target.value) }))}
                    />
                  </label>
                  <div className="col-span-2 sm:col-span-4 flex gap-2">
                    <button
                      onClick={() => saveEdit(s)}
                      disabled={isSaving}
                      className="px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-xs hover:bg-emerald-600 transition-colors duration-150"
                    >
                      Save
                    </button>
                    <button
                      onClick={() => setEditingId(null)}
                      disabled={isSaving}
                      className="px-3 py-1.5 rounded-xl border border-zinc-700 text-zinc-300 text-xs hover:bg-zinc-800 transition-colors duration-150"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-zinc-300">
                  <span>Value: <span className="text-zinc-100">{s.value ?? "-"}</span></span>
                  {s.small_bags != null && <span>Small bags: <span className="text-zinc-100">{s.small_bags}</span></span>}
                  {s.large_bags != null && <span>Large bags: <span className="text-zinc-100">{s.large_bags}</span></span>}
                  {s.pounds != null && <span>Pounds: <span className="text-zinc-100">{s.pounds}</span></span>}
                </div>
              )}

              {(s.description || s.notes) && (
                <p className="text-sm text-zinc-400">{s.description || s.notes}</p>
              )}

              {(s.route || (s.lat != null && s.lng != null)) && (
                <button
                  onClick={() => setMapSubmission(s)}
                  className="inline-flex items-center justify-center min-h-11 px-4 rounded-full bg-zinc-800 hover:bg-zinc-700 text-sm font-semibold text-emerald-300 active:scale-[0.97] transition-[background-color,transform] duration-150"
                >
                  {s.route ? "View route" : `Location: ${s.lat!.toFixed(5)}, ${s.lng!.toFixed(5)}`}
                </button>
              )}

              {s.flag_note && (
                <p className="rounded-xl bg-red-400/10 px-3 py-2 text-sm text-red-200">
                  <span className="font-semibold">Flag reason:</span> {s.flag_note}
                </p>
              )}

              {!isEditing && flaggingId === s.id ? (
                <div className="space-y-2 border-t border-zinc-800 pt-3">
                  <label className="block space-y-1 text-xs text-zinc-500">
                    Why are you flagging this? (optional, only organizers see it)
                    <textarea
                      rows={2}
                      maxLength={500}
                      autoFocus
                      value={flagNote}
                      onChange={(e) => setFlagNote(e.target.value)}
                      className={`${inputCls} w-full text-base sm:text-sm`}
                    />
                  </label>
                  <div className="flex gap-2">
                    <button
                      onClick={() => setStatus(s, "flagged", flagNote)}
                      disabled={isSaving}
                      className={`${actionCls} bg-red-700 text-white hover:bg-red-600`}
                    >
                      Flag submission
                    </button>
                    <button
                      onClick={() => setFlaggingId(null)}
                      disabled={isSaving}
                      className={`${actionCls} bg-zinc-800 text-zinc-200 hover:bg-zinc-700`}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : !isEditing && (
                <div className="flex gap-2 border-t border-zinc-800 pt-3">
                  {s.review_status === "pending" ? (
                    <>
                      <button
                        onClick={() => setStatus(s, "approved")}
                        disabled={isSaving}
                        className={`${actionCls} bg-emerald-700 text-white hover:bg-emerald-600`}
                      >
                        Mark reviewed
                      </button>
                      <button
                        onClick={() => {
                          setFlaggingId(s.id);
                          setFlagNote("");
                        }}
                        disabled={isSaving}
                        className={`${actionCls} bg-zinc-800 text-zinc-200 hover:bg-zinc-700`}
                      >
                        Flag
                      </button>
                    </>
                  ) : (
                    <button
                      onClick={() => setStatus(s, "pending")}
                      disabled={isSaving}
                      className={`${actionCls} bg-zinc-800 text-zinc-200 hover:bg-zinc-700`}
                    >
                      Move back to review
                    </button>
                  )}
                </div>
              )}

              {confirmDeleteId === s.id && (
                <div className="flex items-center gap-3 bg-red-950/30 border border-red-900/50 rounded-lg px-3 py-2">
                  <p className="text-xs text-red-300">Delete this submission permanently? This can&apos;t be undone.</p>
                  <button
                    onClick={() => handleDelete(s)}
                    disabled={isSaving}
                    className="px-2.5 py-1 rounded-lg bg-red-700 text-white text-xs hover:bg-red-600 transition-colors duration-150"
                  >
                    Confirm delete
                  </button>
                  <button
                    onClick={() => setConfirmDeleteId(null)}
                    disabled={isSaving}
                    className="px-2.5 py-1 rounded-xl border border-zinc-700 text-zinc-300 text-xs hover:bg-zinc-800 transition-colors duration-150"
                  >
                    Cancel
                  </button>
                </div>
              )}
            </div>
          );
        })
      )}

      {mapSubmission && (mapSubmission.route || (mapSubmission.lat != null && mapSubmission.lng != null)) && (
        <BodyPortal>
          <div
            className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4"
            onClick={() => setMapSubmission(null)}
          >
            <div
              className="bg-zinc-900 rounded-[20px] p-4 w-full max-w-md space-y-3"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <p className="text-sm font-medium text-zinc-100">{mapSubmission.route ? "Submission route" : "Submission location"}</p>
                <button
                  onClick={() => setMapSubmission(null)}
                  className="inline-flex items-center justify-center min-h-11 px-4 rounded-full bg-zinc-800 hover:bg-zinc-700 text-sm font-semibold text-zinc-200 active:scale-[0.97] transition-[background-color,transform] duration-150"
                >
                  Close
                </button>
              </div>
              <TeamAreasProvider
                key={mapSubmission.id}
                teamEventId={teamEventId}
                teams={teams}
                teamId={mapSubmission.team_id}
                route={mapSubmission.route?.coordinates}
                location={
                  mapSubmission.lat != null && mapSubmission.lng != null
                    ? { lat: mapSubmission.lat, lng: mapSubmission.lng }
                    : undefined
                }
              >
                {mapSubmission.route ? (
                  <RoutePreviewMap
                    coordinates={mapSubmission.route.coordinates}
                    photos={mapSubmission.route_photos}
                    heightClassName="h-[280px]"
                    interactive
                  />
                ) : (
                  <>
                    <div className="relative">
                      <MiniMapPreview
                        lat={mapSubmission.lat!}
                        lng={mapSubmission.lng!}
                        styleId={mapStyle}
                        heightClassName="h-[280px]"
                        interactive
                      />
                      <div className="absolute top-2 left-2 flex flex-col gap-0.5 p-0.5 bg-zinc-900/90 border border-zinc-700/60 rounded-md backdrop-blur-sm shadow-lg">
                        {MAP_STYLES.map((style) => (
                          <button
                            key={style.id}
                            type="button"
                            title={style.label}
                            aria-label={style.label}
                            onClick={() => setMapStyle(style.id)}
                            className={`w-6 h-6 flex items-center justify-center text-xs leading-none rounded transition-[background-color,opacity,transform] duration-150 active:scale-[0.9] touch-manipulation ${
                              mapStyle === style.id ? "bg-zinc-600" : "opacity-60 hover:opacity-100 hover:bg-zinc-800"
                            }`}
                          >
                            {style.icon}
                          </button>
                        ))}
                      </div>
                    </div>
                    <p className="text-xs text-zinc-500">
                      {mapSubmission.lat!.toFixed(5)}, {mapSubmission.lng!.toFixed(5)}
                    </p>
                  </>
                )}
              </TeamAreasProvider>
            </div>
          </div>
        </BodyPortal>
      )}

      {lightbox && (
        <Lightbox
          images={lightbox.images}
          index={lightbox.index}
          onClose={() => setLightbox(null)}
          onNavigate={(index) => setLightbox({ images: lightbox.images, index })}
        />
      )}
    </div>
  );
}
