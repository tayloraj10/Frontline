"use client";

import { useRef, useState } from "react";
import { Select } from "@/components/ui/fields";
import { useRouter } from "@/lib/useProgressRouter";
import { createTeamEvent, uploadTeamEventLogo, uploadTeamEventImage, type TeamEventSubmissionMode } from "@/lib/teamEvents";
import TeamEditorRow from "../TeamEditorRow";
import GenerateTeamsPanel from "../GenerateTeamsPanel";
import {
  extractErrorMessage,
  hasDuplicateNames,
  isBlankDraft,
  newTeamDraft,
  teamsFromAreas,
  type TeamDraft,
} from "../teamDrafts";

const inputCls = "w-full min-h-11 bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2.5 text-zinc-100 text-sm focus:outline-none focus:border-emerald-600 transition-colors duration-150";
const dateInputCls = `${inputCls} [&::-webkit-calendar-picker-indicator]:invert [&::-webkit-calendar-picker-indicator]:opacity-70`;
const labelCls = "block text-sm font-medium text-zinc-400 mb-1.5";
const cardCls = "rounded-2xl border border-zinc-800/40 bg-zinc-900/60 shadow-elevation-1 p-5 space-y-4";

function slugify(title: string): string {
  return title
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export default function NewTeamEventForm({
  requestingUserId,
  campaigns,
  onCreated,
}: {
  requestingUserId: string;
  campaigns: { id: string; slug: string; title: string }[];
  /** When provided, called with the new event's id instead of navigating to its edit page. */
  onCreated?: (id: string) => void;
}) {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [description, setDescription] = useState("");
  const [campaignId, setCampaignId] = useState(
    campaigns.find((c) => c.slug === "trash-war")?.id ?? campaigns[0]?.id ?? ""
  );
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [submissionMode, setSubmissionMode] = useState<TeamEventSubmissionMode>("automatic");
  const [requiresPhoto, setRequiresPhoto] = useState(true);
  const [teams, setTeams] = useState<TeamDraft[]>(() => {
    const first = newTeamDraft([]);
    return [first, newTeamDraft([first])];
  });
  // Only one map is open at a time: each one is a WebGL context.
  const [openMap, setOpenMap] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);

  const updateTeam = (key: string, fields: Partial<TeamDraft>) =>
    setTeams((prev) => prev.map((t) => (t.key === key ? { ...t, ...fields } : t)));
  const defaultUnitType = teams.flatMap((t) => t.areas).find((a) => a.unitType)?.unitType;
  const allAreaIds = teams.flatMap((t) => t.areas.map((a) => a.geoUnitId));

  const canSubmit = title.trim() && slug.trim() && startsAt && teams.filter((t) => t.name.trim()).length >= 2;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit || loading) return;
    const namedTeams = teams.filter((t) => t.name.trim());
    if (teams.some((t) => !t.name.trim() && !isBlankDraft(t))) {
      setError("Every team with a logo or areas needs a name");
      return;
    }
    if (hasDuplicateNames(namedTeams)) {
      setError("Team names must be unique");
      return;
    }
    if (endsAt && new Date(endsAt) <= new Date(startsAt)) {
      setError("The end must be after the start");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const teamsWithLogos = await Promise.all(
        namedTeams.map(async (t) => ({
          name: t.name,
          color: t.color,
          logoUrl: t.logoFile ? await uploadTeamEventLogo(t.logoFile) : null,
          geoUnitIds: t.areas.map((a) => a.geoUnitId),
        }))
      );
      const imageUrl = imageFile ? await uploadTeamEventImage(imageFile) : null;
      const created = await createTeamEvent({
        requestingUserId,
        campaignId: campaignId || null,
        slug: slug.trim(),
        title,
        description,
        startsAt: new Date(startsAt).toISOString(),
        endsAt: endsAt ? new Date(endsAt).toISOString() : null,
        submissionMode,
        requiresPhoto,
        imageUrl,
        teams: teamsWithLogos,
      });
      if (onCreated) {
        onCreated(created.id);
      } else {
        router.push(`/admin/team-events/${created.id}/edit`);
      }
    } catch (err) {
      setError(extractErrorMessage(err, "Failed to create event"));
    } finally {
      setLoading(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      {error && (
        <p className="text-sm text-red-400 rounded-lg border border-red-900/60 bg-red-950/40 px-3 py-2">{error}</p>
      )}

      <div className={cardCls}>
        <div>
          <label className={labelCls}>Title</label>
          <input
            className={inputCls}
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              if (!slugEdited) setSlug(slugify(e.target.value));
            }}
          />
        </div>

        <div>
          <label className={labelCls}>Slug</label>
          <input
            className={inputCls}
            value={slug}
            onChange={(e) => {
              setSlug(e.target.value);
              setSlugEdited(true);
            }}
          />
        </div>

        <div>
          <label className={labelCls}>Description</label>
          <textarea
            className={inputCls}
            rows={3}
            placeholder="What's this competition about?"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>

        <div>
          <label className={labelCls}>Cover image (optional)</label>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => imageInputRef.current?.click()}
              className="relative w-20 h-14 rounded-lg overflow-hidden bg-zinc-800 border-2 border-zinc-700 shrink-0 hover:border-zinc-500 transition-colors duration-150 active:scale-[0.97] touch-manipulation group"
            >
              {imagePreview ? (
                <img src={imagePreview} alt="Cover" className="w-full h-full object-cover" />
              ) : (
                <span className="flex items-center justify-center w-full h-full text-[10px] font-medium text-zinc-500">
                  Upload
                </span>
              )}
              <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                <svg className="w-4 h-4 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" />
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 13a3 3 0 11-6 0 3 3 0 016 0z" />
                </svg>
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
            {imagePreview && (
              <button
                type="button"
                onClick={() => {
                  setImageFile(null);
                  setImagePreview(null);
                }}
                className="text-sm font-medium text-zinc-500 hover:text-zinc-300 transition-colors duration-150"
              >
                Remove
              </button>
            )}
          </div>
        </div>

        <div>
          <label className={labelCls}>Campaign</label>
          <Select bare className={inputCls} value={campaignId} onChange={(e) => setCampaignId(e.target.value)}>
            {campaigns.map((c) => (
              <option key={c.id} value={c.id}>{c.title}</option>
            ))}
          </Select>
        </div>
      </div>

      <div className={cardCls}>
        <h2 className="text-xs font-bold text-zinc-500 uppercase tracking-wider">Schedule</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className={labelCls}>Starts</label>
            <input type="datetime-local" className={dateInputCls} value={startsAt} onChange={(e) => setStartsAt(e.target.value)} />
          </div>
          <div>
            <label className={labelCls}>Ends (optional)</label>
            <input type="datetime-local" className={dateInputCls} value={endsAt} onChange={(e) => setEndsAt(e.target.value)} />
          </div>
        </div>
      </div>

      <div className={cardCls}>
        <h2 className="text-xs font-bold text-zinc-500 uppercase tracking-wider">Submissions</h2>
        <div>
          <label className={labelCls}>How submissions get attributed</label>
          <Select bare
            className={inputCls}
           
            value={submissionMode}
            onChange={(e) => setSubmissionMode(e.target.value as TeamEventSubmissionMode)}
          >
            <option value="automatic">Automatic: any active-event cleanup by a participant counts</option>
            <option value="manual_opt_in">Manual opt-in: participant checks a box on the submission</option>
          </Select>
        </div>
        <label className="flex items-center gap-2.5 text-sm text-zinc-300">
          <input
            type="checkbox"
            className="w-4 h-4 accent-emerald-600"
            checked={requiresPhoto}
            onChange={(e) => setRequiresPhoto(e.target.checked)}
          />
          Require a photo with every submission
        </label>
      </div>

      <div className={cardCls}>
        <h2 className="text-xs font-bold text-zinc-500 uppercase tracking-wider">Teams</h2>
        <div className="space-y-3">
          {teams.map((t, i) => (
            <TeamEditorRow
              key={t.key}
              team={t}
              placeholder={`Team ${i + 1} name`}
              onChange={(fields) => updateTeam(t.key, fields)}
              onDelete={() => setTeams((prev) => prev.filter((p) => p.key !== t.key))}
              deleteDisabled={teams.length <= 2}
              areasOpen={openMap === t.key}
              onToggleAreas={() => {
                setGenerating(false);
                setOpenMap(openMap === t.key ? null : t.key);
              }}
              defaultUnitType={defaultUnitType}
              nearbyAreaIds={allAreaIds}
            />
          ))}
        </div>
        {generating ? (
          <GenerateTeamsPanel
            defaultUnitType={defaultUnitType}
            onGenerate={(areas) =>
              setTeams((prev) => {
                // The untouched starter rows make way for the generated teams.
                const kept = prev.filter((t) => !isBlankDraft(t));
                const next = [...kept, ...teamsFromAreas(areas, kept)];
                while (next.length < 2) next.push(newTeamDraft(next));
                return next;
              })
            }
            onClose={() => setGenerating(false)}
          />
        ) : (
          <div className="flex flex-wrap gap-x-4">
            <button
              type="button"
              onClick={() => setTeams((prev) => [...prev, newTeamDraft(prev)])}
              className="min-h-9 text-sm font-medium text-emerald-400 hover:text-emerald-300 transition-colors duration-150 touch-manipulation"
            >
              + Add another team
            </button>
            <button
              type="button"
              onClick={() => {
                setOpenMap(null);
                setGenerating(true);
              }}
              className="min-h-9 text-sm font-medium text-emerald-400 hover:text-emerald-300 transition-colors duration-150 touch-manipulation"
            >
              Generate teams from areas
            </button>
          </div>
        )}
      </div>

      <button
        type="submit"
        disabled={!canSubmit || loading}
        className="w-full min-h-11 bg-emerald-400 hover:bg-emerald-300 text-emerald-950 rounded-xl text-sm font-semibold shadow-elevation-2 transition-[background-color,transform] duration-150 active:scale-[0.98] disabled:opacity-40 disabled:active:scale-100 touch-manipulation"
      >
        {loading ? "Creating..." : "Create event"}
      </button>
    </form>
  );
}
