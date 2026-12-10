"use client";

import { useEffect, useRef, useState } from "react";
import { Camera } from "lucide-react";
import Link from "next/link";
import { Select } from "@/components/ui/fields";
import ConfirmModal from "@/components/ui/ConfirmModal";
import { useRouter } from "@/lib/useProgressRouter";
import {
  patchTeamEvent,
  addTeamEventOrganizer,
  removeTeamEventOrganizer,
  updateTeamEventTeam,
  addTeamEventTeam,
  uploadTeamEventLogo,
  uploadTeamEventImage,
  type TeamEventDetail,
  type TeamEventOrganizer,
  type TeamEventStatus,
  type TeamEventSubmissionMode,
} from "@/lib/teamEvents";
import { resolveTeamColor } from "@/lib/teamColors";
import TeamEditorRow from "../../TeamEditorRow";
import GenerateTeamsPanel from "../../GenerateTeamsPanel";
import TeamDeleteDialog from "../../TeamDeleteDialog";
import {
  draftFromTeam,
  extractErrorMessage,
  hasDuplicateNames,
  newTeamDraft,
  teamsFromAreas,
  type TeamDraft,
} from "../../teamDrafts";

type UserSearchResult = { id: string; username: string | null; email: string };

const inputCls = "min-h-11 bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-zinc-100 text-sm focus:outline-none focus:border-emerald-600 transition-colors duration-150";
const dateInputCls = `${inputCls} [&::-webkit-calendar-picker-indicator]:invert [&::-webkit-calendar-picker-indicator]:opacity-70`;
const labelCls = "block text-sm font-medium text-zinc-400 mb-1.5";
const cardCls = "rounded-2xl border border-zinc-800/40 bg-zinc-900/60 shadow-elevation-1 p-5 space-y-4";
const sectionTitleCls = "text-xs font-bold text-zinc-500 uppercase tracking-wider";

function toLocalDateTimeInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const STATUSES: TeamEventStatus[] = ["draft", "active", "completed", "cancelled"];

const STATUS_BADGE: Record<TeamEventStatus, string> = {
  active: "bg-emerald-900/60 text-emerald-400 border-emerald-800",
  draft: "bg-zinc-800 text-zinc-400 border-zinc-700",
  completed: "bg-zinc-800 text-zinc-400 border-zinc-700",
  cancelled: "bg-red-900/60 text-red-400 border-red-800",
};

type Details = {
  title: string;
  description: string;
  startsAt: string;
  endsAt: string;
  submissionMode: TeamEventSubmissionMode;
  requiresPhoto: boolean;
  imageUrl: string | null;
};

/** What the server would be sent for a team, to tell whether it changed. */
const teamKey = (t: TeamDraft) =>
  JSON.stringify([t.name.trim(), t.color, t.logoUrl, t.areas.map((a) => a.geoUnitId)]);

export default function EditTeamEventView({
  event,
  requestingUserId,
  isAdmin,
  onDirtyChange,
}: {
  event: TeamEventDetail;
  requestingUserId: string;
  isAdmin: boolean;
  /** Lets the parent warn before it swaps this view out with unsaved changes. */
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const router = useRouter();
  const [status, setStatus] = useState(event.status);
  const [statusSaving, setStatusSaving] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);

  const [savedDetails, setSavedDetails] = useState<Details>(() => ({
    title: event.title,
    description: event.description ?? "",
    startsAt: toLocalDateTimeInput(event.starts_at),
    endsAt: toLocalDateTimeInput(event.ends_at),
    submissionMode: event.submission_mode,
    requiresPhoto: event.requires_photo,
    imageUrl: event.image_url,
  }));
  const [details, setDetails] = useState<Details>(savedDetails);
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const setDetail = (fields: Partial<Details>) => setDetails((prev) => ({ ...prev, ...fields }));

  const [savedTeams, setSavedTeams] = useState<TeamDraft[]>(() => event.teams.map(draftFromTeam));
  const [teams, setTeams] = useState<TeamDraft[]>(savedTeams);
  // Only one map is open at a time: each one is a WebGL context.
  const [openMap, setOpenMap] = useState<string | null>(null);
  const [deletingTeam, setDeletingTeam] = useState<TeamDraft | null>(null);

  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [confirmReview, setConfirmReview] = useState(false);

  const detailsDirty = !!imageFile || JSON.stringify(details) !== JSON.stringify(savedDetails);
  const savedByKey = new Map(savedTeams.map((t) => [t.key, t]));
  const isTeamDirty = (t: TeamDraft) => {
    const saved = savedByKey.get(t.key);
    return !saved || !!t.logoFile || teamKey(t) !== teamKey(saved);
  };
  const dirty = detailsDirty || teams.some(isTeamDirty);

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const updateTeam = (key: string, fields: Partial<TeamDraft>) =>
    setTeams((prev) => prev.map((t) => (t.key === key ? { ...t, ...fields } : t)));

  const removeTeam = (key: string) => {
    setTeams((prev) => prev.filter((t) => t.key !== key));
    setSavedTeams((prev) => prev.filter((t) => t.key !== key));
  };

  const discard = () => {
    setDetails(savedDetails);
    setImageFile(null);
    setImagePreview(null);
    setTeams(savedTeams);
    setOpenMap(null);
    setSaveError(null);
  };

  const validate = (): string | null => {
    if (!details.title.trim()) return "The event needs a title";
    if (!details.startsAt) return "The event needs a start time";
    if (details.endsAt && new Date(details.endsAt) <= new Date(details.startsAt)) return "The end must be after the start";
    if (teams.some((t) => !t.name.trim())) return "Every team needs a name";
    if (hasDuplicateNames(teams)) return "Team names must be unique";
    return null;
  };

  // Saves one thing at a time and records each success, so retrying never adds a team twice.
  const handleSave = async () => {
    const invalid = validate();
    setSaveError(invalid);
    if (invalid) return;
    setSaving(true);
    let label = "details";
    try {
      if (detailsDirty) {
        const imageUrl = imageFile ? await uploadTeamEventImage(imageFile) : details.imageUrl;
        const sent = { ...details, imageUrl };
        await patchTeamEvent({
          teamEventId: event.id,
          requestingUserId,
          title: sent.title,
          description: sent.description,
          startsAt: new Date(sent.startsAt).toISOString(),
          endsAt: sent.endsAt ? new Date(sent.endsAt).toISOString() : null,
          submissionMode: sent.submissionMode,
          requiresPhoto: sent.requiresPhoto,
          imageUrl,
        });
        setSavedDetails(sent);
        setDetails(sent);
        setImageFile(null);
        setImagePreview(null);
      }

      for (const team of teams.filter(isTeamDirty)) {
        label = team.name.trim();
        const logoUrl = team.logoFile ? await uploadTeamEventLogo(team.logoFile) : team.logoUrl;
        const fields = {
          teamEventId: event.id,
          requestingUserId,
          name: team.name.trim(),
          color: team.color,
          logoUrl,
          geoUnitIds: team.areas.map((a) => a.geoUnitId),
        };
        let id = team.id;
        if (id) await updateTeamEventTeam({ ...fields, teamId: id });
        else id = (await addTeamEventTeam(fields)).id;

        const stored = { ...team, id, name: fields.name, logoUrl, logoFile: null, logoPreview: null };
        updateTeam(team.key, { id, name: fields.name, logoUrl, logoFile: null, logoPreview: null });
        setSavedTeams((prev) =>
          prev.some((t) => t.key === team.key)
            ? prev.map((t) => (t.key === team.key ? stored : t))
            : [...prev, stored]
        );
      }
    } catch (err) {
      setSaveError(`${label}: ${extractErrorMessage(err, "failed to save")}`);
    } finally {
      setSaving(false);
    }
  };

  const defaultUnitType = teams.flatMap((t) => t.areas).find((a) => a.unitType)?.unitType;
  const allAreaIds = teams.flatMap((t) => t.areas.map((a) => a.geoUnitId));
  const [generating, setGenerating] = useState(false);

  const [organizers, setOrganizers] = useState<TeamEventOrganizer[]>(event.organizers);
  const [organizerQuery, setOrganizerQuery] = useState("");
  const [organizerResults, setOrganizerResults] = useState<UserSearchResult[]>([]);
  const [organizerSearching, setOrganizerSearching] = useState(false);
  const [organizerError, setOrganizerError] = useState<string | null>(null);

  const handleStatusChange = async (next: TeamEventStatus) => {
    setStatusSaving(true);
    setStatusError(null);
    try {
      await patchTeamEvent({ teamEventId: event.id, requestingUserId, status: next });
      setStatus(next);
    } catch (err) {
      setStatusError(extractErrorMessage(err, "Failed to update status"));
    } finally {
      setStatusSaving(false);
    }
  };

  useEffect(() => {
    if (organizerQuery.trim().length < 2) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setOrganizerResults([]);
      return;
    }
    setOrganizerSearching(true);
    const timeout = setTimeout(async () => {
      try {
        const res = await fetch(`/api/admin/users/search?q=${encodeURIComponent(organizerQuery.trim())}`);
        setOrganizerSearching(false);
        if (res.ok) {
          setOrganizerError(null);
          setOrganizerResults(await res.json());
        } else {
          const body = await res.json().catch(() => null);
          setOrganizerError(body?.detail ?? "User search failed");
          setOrganizerResults([]);
        }
      } catch {
        setOrganizerSearching(false);
        setOrganizerError("User search failed");
        setOrganizerResults([]);
      }
    }, 300);
    return () => clearTimeout(timeout);
  }, [organizerQuery]);

  const handleAddOrganizer = async (user: UserSearchResult) => {
    setOrganizerError(null);
    try {
      await addTeamEventOrganizer({ teamEventId: event.id, requestingUserId, userId: user.id });
      setOrganizers((prev) => [...prev, { user_id: user.id, username: user.username, email: user.email }]);
      setOrganizerQuery("");
      setOrganizerResults([]);
    } catch (err) {
      setOrganizerError(extractErrorMessage(err, "Failed to add organizer"));
    }
  };

  const handleRemoveOrganizer = async (userId: string) => {
    setOrganizerError(null);
    try {
      await removeTeamEventOrganizer({ teamEventId: event.id, requestingUserId, userId });
      setOrganizers((prev) => prev.filter((o) => o.user_id !== userId));
    } catch (err) {
      setOrganizerError(extractErrorMessage(err, "Failed to remove organizer"));
    }
  };

  return (
    <div className={`space-y-6 ${dirty ? "pb-20" : ""}`}>
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-display font-extrabold text-2xl tracking-tight text-zinc-100">
            {savedDetails.title}
          </h1>
        </div>
        <span className={`shrink-0 text-[10px] font-bold px-2.5 py-1 rounded-full border uppercase tracking-wide ${STATUS_BADGE[status]}`}>
          {status}
        </span>
      </div>

      {isAdmin && (
        <div className={cardCls}>
          <h2 className={sectionTitleCls}>Status</h2>
          <p className="text-xs text-zinc-500 -mt-2">Changes to the status apply right away.</p>
          <div className="sm:w-56">
            <Select bare
              className={`${inputCls} w-full`}
              value={status}
              disabled={statusSaving}
              onChange={(e) => handleStatusChange(e.target.value as TeamEventStatus)}
            >
              {STATUSES.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </Select>
          </div>
          {statusError && <p className="text-sm text-red-400">{statusError}</p>}
        </div>
      )}

      {isAdmin && (
        <div className={cardCls}>
          <h2 className={sectionTitleCls}>Details</h2>
          <div>
            <label className={labelCls}>Cover image</label>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => imageInputRef.current?.click()}
                className="relative w-20 h-14 rounded-lg overflow-hidden bg-zinc-800 border-2 border-zinc-700 shrink-0 hover:border-zinc-500 transition-colors duration-150 active:scale-[0.97] touch-manipulation group"
              >
                {imagePreview || details.imageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={imagePreview ?? details.imageUrl ?? ""} alt="Cover" className="w-full h-full object-cover" />
                ) : (
                  <span className="flex items-center justify-center w-full h-full text-[10px] font-medium text-zinc-500">
                    Upload
                  </span>
                )}
                <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                  <Camera className="w-4 h-4 text-white" aria-hidden />
                </div>
              </button>
              <input
                ref={imageInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0] ?? null;
                  setImageFile(file);
                  setImagePreview(file ? URL.createObjectURL(file) : null);
                }}
              />
              {(imagePreview || details.imageUrl) && (
                <button
                  type="button"
                  onClick={() => {
                    setImageFile(null);
                    setImagePreview(null);
                    setDetail({ imageUrl: null });
                  }}
                  className="min-h-11 px-4 rounded-lg border border-zinc-800 text-sm font-medium text-zinc-400 hover:bg-zinc-900 active:bg-zinc-900 active:scale-[0.97] transition-[background-color,transform] duration-150 touch-manipulation"
                >
                  Remove
                </button>
              )}
            </div>
          </div>
          <div>
            <label className={labelCls}>Title</label>
            <input className={`${inputCls} w-full`} value={details.title} onChange={(e) => setDetail({ title: e.target.value })} />
          </div>
          <div>
            <label className={labelCls}>Description</label>
            <textarea
              className={`${inputCls} w-full`}
              rows={3}
              value={details.description}
              onChange={(e) => setDetail({ description: e.target.value })}
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>Starts</label>
              <input
                type="datetime-local"
                className={`${dateInputCls} w-full`}
                value={details.startsAt}
                onChange={(e) => setDetail({ startsAt: e.target.value })}
              />
            </div>
            <div>
              <label className={labelCls}>Ends (optional)</label>
              <input
                type="datetime-local"
                className={`${dateInputCls} w-full`}
                value={details.endsAt}
                onChange={(e) => setDetail({ endsAt: e.target.value })}
              />
            </div>
          </div>
          <div>
            <label className={labelCls}>How submissions get attributed</label>
            <Select bare
              className={`${inputCls} w-full`}
              value={details.submissionMode}
              onChange={(e) => setDetail({ submissionMode: e.target.value as TeamEventSubmissionMode })}
            >
              <option value="manual_opt_in">Manual opt-in: participant checks a box on the submission</option>
              <option value="automatic">Automatic: any active-event cleanup by a participant counts</option>
            </Select>
          </div>
          <label className="flex items-center gap-2.5 text-sm text-zinc-300">
            <input
              type="checkbox"
              className="w-4 h-4 accent-emerald-600"
              checked={details.requiresPhoto}
              onChange={(e) => setDetail({ requiresPhoto: e.target.checked })}
            />
            Require a photo with every submission
          </label>
        </div>
      )}

      <div className={cardCls}>
        <h2 className={sectionTitleCls}>Teams</h2>
        {isAdmin ? (
          <div className="space-y-3">
            {teams.map((t, i) => (
              <TeamEditorRow
                key={t.key}
                team={t}
                placeholder={`Team ${i + 1} name`}
                onChange={(fields) => updateTeam(t.key, fields)}
                onDelete={() => (t.id ? setDeletingTeam(t) : removeTeam(t.key))}
                deleteDisabled={!!t.id && savedTeams.length <= 2}
                areasOpen={openMap === t.key}
                onToggleAreas={() => {
                  setGenerating(false);
                  setOpenMap(openMap === t.key ? null : t.key);
                }}
                defaultUnitType={defaultUnitType}
                nearbyAreaIds={allAreaIds}
              />
            ))}
            {generating ? (
              <GenerateTeamsPanel
                defaultUnitType={defaultUnitType}
                onGenerate={(areas) => setTeams((prev) => [...prev, ...teamsFromAreas(areas, prev)])}
                onClose={() => setGenerating(false)}
              />
            ) : (
              <div className="flex flex-wrap gap-x-4">
                <button
                  type="button"
                  onClick={() => setTeams((prev) => [...prev, newTeamDraft(prev)])}
                  className="min-h-9 text-sm font-medium text-emerald-400 hover:text-emerald-300 touch-manipulation"
                >
                  + Add team
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOpenMap(null);
                    setGenerating(true);
                  }}
                  className="min-h-9 text-sm font-medium text-emerald-400 hover:text-emerald-300 touch-manipulation"
                >
                  Generate teams from areas
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="flex flex-wrap gap-3">
            {teams.map((t) => (
              <div
                key={t.id}
                className="flex items-center gap-2 px-3 py-2 rounded-xl bg-zinc-950/60 border border-zinc-800"
              >
                {t.logoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={t.logoUrl}
                    alt=""
                    className="w-7 h-7 rounded-full object-cover shrink-0 border border-zinc-700"
                  />
                ) : (
                  <span
                    className="w-7 h-7 rounded-full shrink-0 border border-zinc-700"
                    style={{ backgroundColor: resolveTeamColor(t.color) }}
                  />
                )}
                <span className="text-sm font-semibold text-zinc-200">{t.name}</span>
                {t.color && (
                  <span className="text-[10px] font-mono text-zinc-600">{t.color}</span>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {isAdmin && (
        <div className={cardCls}>
          <h2 className={sectionTitleCls}>Delegated organizers</h2>
          <p className="text-xs text-zinc-500 -mt-2">
            Organizers can edit this event&apos;s details, add teams, and review submissions,
            the same access as an Event Manager, but scoped to this one event only. They can&apos;t
            add or remove other organizers.
          </p>
          {organizers.length === 0 ? (
            <p className="text-xs text-zinc-600">No delegated organizers yet.</p>
          ) : (
            <ul className="space-y-1">
              {organizers.map((o) => (
                <li key={o.user_id} className="flex items-center justify-between gap-2 text-xs bg-zinc-900/60 rounded-lg px-3 py-1.5">
                  <span className="text-zinc-300">
                    {o.username ?? o.email} <span className="text-zinc-600">({o.email})</span>
                  </span>
                  <button
                    onClick={() => handleRemoveOrganizer(o.user_id)}
                    className="shrink-0 px-2.5 py-2 rounded-lg border border-red-900/50 text-red-400 hover:bg-red-950/40 active:bg-red-950/40 active:scale-[0.97] transition-[background-color,transform] duration-150 touch-manipulation"
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="relative">
            <input
              className={`${inputCls} w-full`}
              placeholder="Search by username or email..."
              value={organizerQuery}
              onChange={(e) => setOrganizerQuery(e.target.value)}
            />
            {organizerQuery.trim().length >= 2 && (
              <div className="absolute z-10 mt-1 w-full rounded-lg border border-zinc-800 bg-zinc-950 shadow-elevation-2 max-h-56 overflow-y-auto">
                {organizerSearching ? (
                  <p className="text-xs text-zinc-600 px-3 py-2">Searching...</p>
                ) : organizerResults.length === 0 ? (
                  <p className="text-xs text-zinc-600 px-3 py-2">No matching users.</p>
                ) : (
                  organizerResults.map((u) => (
                    <button
                      key={u.id}
                      onClick={() => handleAddOrganizer(u)}
                      className="w-full text-left text-sm text-zinc-200 px-3 py-2 hover:bg-zinc-800 transition-colors duration-150"
                    >
                      {u.username ?? u.email} <span className="text-zinc-600">({u.email})</span>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
          {organizerError && <p className="text-sm text-red-400">{organizerError}</p>}
        </div>
      )}

      <div className={cardCls}>
        <h2 className={sectionTitleCls}>Submissions</h2>
        <p className="text-xs text-zinc-500 -mt-2">
          Verify, correct, or delete individual submissions on the{" "}
          <Link
            href={`/team-events/${event.id}/review`}
            onClick={(e) => {
              if (!dirty) return;
              e.preventDefault();
              setConfirmReview(true);
            }}
            className="text-emerald-400 hover:underline"
          >
            review page
          </Link>.
        </p>
      </div>

      {dirty && (
        // Sits above the admin panel's own mobile tab bar.
        <div role="status" className="fixed inset-x-3 bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] sm:bottom-3 z-40 mx-auto flex max-w-md items-center justify-between gap-3 rounded-2xl bg-amber-400 px-4 py-2.5 text-amber-950 shadow-elevation-3">
          <p className="min-w-0 flex-1 text-sm font-bold" role={saveError ? "alert" : undefined}>
            {saveError ? <span className="text-red-900">{saveError}</span> : "Unsaved changes"}
          </p>
          <button
            type="button"
            onClick={discard}
            disabled={saving}
            className="min-h-9 shrink-0 rounded-xl px-3 text-sm font-bold text-amber-950 hover:bg-amber-500/60 touch-manipulation disabled:opacity-60 active:scale-[0.97]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="min-h-9 shrink-0 rounded-xl bg-white px-4 text-sm font-extrabold text-zinc-900 shadow touch-manipulation disabled:opacity-60 active:scale-[0.97]"
          >
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      )}

      {deletingTeam?.id && (
        <TeamDeleteDialog
          teamEventId={event.id}
          teamId={deletingTeam.id}
          teamName={savedByKey.get(deletingTeam.key)?.name ?? deletingTeam.name}
          requestingUserId={requestingUserId}
          canOverride={isAdmin}
          onClose={() => setDeletingTeam(null)}
          onDeleted={() => {
            removeTeam(deletingTeam.key);
            setDeletingTeam(null);
          }}
        />
      )}

      <ConfirmModal
        open={confirmReview}
        title="Discard unsaved changes?"
        message="Leaving for the review page drops the changes you have not saved."
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        onConfirm={() => router.push(`/team-events/${event.id}/review`)}
        onCancel={() => setConfirmReview(false)}
      />
    </div>
  );
}
