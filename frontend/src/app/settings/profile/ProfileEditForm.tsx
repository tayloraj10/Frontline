"use client";

import { useState, useRef, useEffect } from "react";
import { uploadToR2 } from "@/lib/uploadToR2";
import { useRouter } from "@/lib/useProgressRouter";
import { createClient } from "@/lib/supabase/client";
import Badge from "@/components/ui/Badge";
import ProgressBar from "@/components/ui/ProgressBar";
import { INTERESTS, USAGE_REASONS } from "@/lib/usageReasons";
import CityAutocomplete from "@/components/ui/CityAutocomplete";

interface Props {
  userId: string;
  username: string;
  displayName: string | null;
  bio: string | null;
  avatarUrl: string | null;
  homeArea: string | null;
  usageReasons: string[];
  interests: string[];
}


export default function ProfileEditForm({ userId, username, displayName, bio, avatarUrl, homeArea, usageReasons, interests: initialInterests }: Props) {
  const router = useRouter();
  const [display, setDisplay] = useState(displayName ?? "");
  const [bioVal, setBioVal] = useState(bio ?? "");
  const [home, setHome] = useState(homeArea ?? "");
  const [reasons, setReasons] = useState<string[]>(usageReasons);
  const [causes, setCauses] = useState<string[]>(initialInterests);
  const [currentAvatar, setCurrentAvatar] = useState(avatarUrl);
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const handleAvatarChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAvatarFile(file);
    setAvatarPreview(URL.createObjectURL(file));
  };

  const uploadAvatar = (file: File): Promise<string> => uploadToR2(file, "profiles");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);

    try {
      let newAvatarUrl = currentAvatar;

      if (avatarFile) {
        newAvatarUrl = await uploadAvatar(avatarFile);
      }

      const supabase = createClient();
      const { error: updateError } = await supabase
        .schema("public")
        .from("profiles")
        .update({
          display_name: display.trim() || null,
          bio: bioVal.trim() || null,
          home_area: home.trim() || null,
          usage_reasons: reasons,
          interests: causes,
          avatar_url: newAvatarUrl,
        })
        .eq("id", userId);

      if (updateError) throw new Error(updateError.message);

      setCurrentAvatar(newAvatarUrl);
      setAvatarFile(null);
      setAvatarPreview(null);
      router.push(`/users/${encodeURIComponent(username)}`);
      router.refresh();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Save failed");
    } finally {
      setSaving(false);
    }
  };

  const displayAvatar = avatarPreview ?? currentAvatar;

  // Compare against what was last loaded from the server so unsaved edits can be called out.
  const snapshot = (d: string, b: string, h: string, r: string[], c: string[]) =>
    JSON.stringify([d.trim(), b.trim(), h.trim(), [...r].sort(), [...c].sort()]);
  const dirty =
    !!avatarFile ||
    snapshot(display, bioVal, home, reasons, causes) !==
      snapshot(displayName ?? "", bio ?? "", homeArea ?? "", usageReasons, initialInterests);

  useEffect(() => {
    if (!dirty || saving) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, saving]);

  // Same six fields the Fill out your profile checklist task counts. Updates as you type.
  const steps = [
    { label: "Photo", done: !!displayAvatar },
    { label: "Name", done: display.trim() !== "" },
    { label: "Bio", done: bioVal.trim() !== "" },
    { label: "Area", done: home.trim() !== "" },
    { label: "Why", done: reasons.length > 0 },
    { label: "Causes", done: causes.length > 0 },
  ];
  const pct = Math.round((steps.filter((s) => s.done).length / steps.length) * 100);

  return (
    <form onSubmit={handleSubmit} className={`space-y-5 ${dirty ? "pb-16" : ""}`}>
      {dirty && (
        <div
          role="status"
          className="fixed inset-x-3 bottom-[calc(var(--bottom-nav-h,0px)+0.75rem)] z-40 mx-auto flex max-w-md items-center justify-between gap-3 rounded-2xl bg-amber-400 px-4 py-2.5 text-amber-950 shadow-elevation-3"
        >
          <p className="min-w-0 flex-1 text-sm font-bold" role={error ? "alert" : undefined}>
            {error ? <span className="text-red-900">{error}</span> : "Unsaved changes"}
          </p>
          <button
            type="button"
            onClick={() => router.push(`/users/${encodeURIComponent(username)}`)}
            disabled={saving}
            className="min-h-9 shrink-0 rounded-xl px-3 text-sm font-bold text-amber-950 hover:bg-amber-500/60 touch-manipulation disabled:opacity-60 active:scale-[0.97]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="min-h-9 shrink-0 rounded-xl bg-white px-4 text-sm font-extrabold text-zinc-900 shadow touch-manipulation disabled:opacity-60 active:scale-[0.97]"
          >
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      )}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm font-bold text-zinc-100">Profile {pct}% complete</p>
          {pct === 100 && <Badge variant="success">Complete</Badge>}
        </div>
        <ProgressBar value={pct} label={`Profile ${pct}% complete`} />
        <ul className="flex flex-nowrap justify-between gap-x-2 text-[11px] sm:text-xs whitespace-nowrap">
          {steps.map((s) => (
            <li key={s.label} className={s.done ? "text-emerald-400" : "text-zinc-500"}>
              <span aria-hidden="true">{s.done ? "✓ " : "○ "}</span>
              {s.label}
              <span className="sr-only">{s.done ? ", done" : ", still to add"}</span>
            </li>
          ))}
        </ul>
      </div>

      {/* Avatar */}
      <div>
        <label className="block text-xs font-semibold text-zinc-400 mb-2 uppercase tracking-wider">
          Profile photo
        </label>
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="relative w-16 h-16 rounded-xl overflow-hidden bg-zinc-800 border-2 border-zinc-700 hover:border-zinc-500 transition-[border-color,transform] duration-150 active:scale-[0.95] touch-manipulation group shrink-0 shadow-elevation-1"
          >
            {displayAvatar ? (
              <img src={displayAvatar} alt="Avatar" className="w-full h-full object-cover" />
            ) : (
              <span className="flex items-center justify-center w-full h-full text-2xl font-black text-zinc-300">
                {(displayName ?? username)[0].toUpperCase()}
              </span>
            )}
            <div className="absolute inset-0 bg-black/50 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity flex items-center justify-center">
              <svg className="w-5 h-5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" />
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 13a3 3 0 11-6 0 3 3 0 016 0z" />
              </svg>
            </div>
          </button>
          <div className="text-xs text-zinc-500 space-y-0.5">
            <p>JPG, PNG or WebP</p>
            <p>Max 5 MB</p>
          </div>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="hidden"
          onChange={handleAvatarChange}
        />
      </div>

      <div>
        <label className="block text-xs font-semibold text-zinc-400 mb-1.5 uppercase tracking-wider">
          Display name
        </label>
        <input
          type="text"
          value={display}
          onChange={(e) => setDisplay(e.target.value)}
          maxLength={60}
          placeholder={username}
          className="w-full px-3 py-2.5 rounded-xl bg-zinc-800 border border-zinc-700 text-sm text-zinc-100 placeholder-zinc-600 focus:outline-none focus:border-zinc-500 transition-colors shadow-elevation-1"
        />
        <p className="mt-1 text-xs text-zinc-600">Shown on your profile and leaderboards. Defaults to your username.</p>
      </div>

      <div>
        <label className="block text-xs font-semibold text-zinc-400 mb-1.5 uppercase tracking-wider">
          Bio
        </label>
        <textarea
          value={bioVal}
          onChange={(e) => setBioVal(e.target.value)}
          rows={3}
          maxLength={200}
          placeholder="Tell the community something about yourself…"
          className="w-full px-3 py-2.5 rounded-xl bg-zinc-800 border border-zinc-700 text-sm text-zinc-100 placeholder-zinc-600 focus:outline-none focus:border-zinc-500 transition-colors resize-none shadow-elevation-1"
        />
        <p className="mt-1 text-xs text-zinc-600">{bioVal.length}/200</p>
      </div>

      <div>
        <label htmlFor="home-area" className="block text-xs font-semibold text-zinc-400 mb-1.5 uppercase tracking-wider">
          Your area <span className="normal-case tracking-normal font-normal text-zinc-600">(optional)</span>
        </label>
        <CityAutocomplete id="home-area" value={home} onChange={setHome} placeholder="Search for your city" />
        <p className="mt-1 text-xs text-zinc-600">Search for your city. Never an address. Shown on your profile page only.</p>
      </div>

      <fieldset>
        <legend className="block text-xs font-semibold text-zinc-400 mb-1.5 uppercase tracking-wider">
          Why are you here? <span className="normal-case tracking-normal font-normal text-zinc-600">(pick any that apply)</span>
        </legend>
        <ChipPicker options={USAGE_REASONS} selected={reasons} onChange={setReasons} />
        <p className="mt-1 text-xs text-zinc-600">Shown on your profile page only. We plan to use this to tailor the app later.</p>
      </fieldset>

      <fieldset>
        <legend className="block text-xs font-semibold text-zinc-400 mb-1.5 uppercase tracking-wider">
          Causes you care about <span className="normal-case tracking-normal font-normal text-zinc-600">(pick any that apply)</span>
        </legend>
        <ChipPicker options={INTERESTS} selected={causes} onChange={setCauses} />
        <p className="mt-1 text-xs text-zinc-600">Shown on your profile page only, not on leaderboards.</p>
      </fieldset>

      {error && (
        <p className="text-xs text-red-400 bg-red-900/20 border border-red-800/40 rounded-lg px-3 py-2">
          {error}
        </p>
      )}

      <div className="border-t border-zinc-800 pt-5">
      <button
        type="button"
        onClick={() => router.push(`/users/${encodeURIComponent(username)}`)}
        className="touch-manipulation inline-flex items-center justify-center min-h-11 px-4 rounded-full border border-zinc-700 text-sm font-semibold text-zinc-400 hover:border-zinc-500 hover:text-zinc-100 active:scale-[0.97] transition-[border-color,color,transform] duration-150"
      >
        {dirty ? "Discard and go back" : "Back to profile"}
      </button>
      </div>
    </form>
  );
}

function ChipPicker({
  options,
  selected,
  onChange,
}: {
  options: { key: string; label: string }[];
  selected: string[];
  onChange: (next: string[]) => void;
}) {
  return (
    <div className="grid grid-cols-2 gap-2">
      {options.map((o, i) => {
        const on = selected.includes(o.key);
        return (
          <button
            key={o.key}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? selected.filter((k) => k !== o.key) : [...selected, o.key])}
            className={`${options.length % 2 === 1 && i === options.length - 1 ? "col-span-2" : ""} min-h-11 min-w-0 rounded-2xl px-2.5 py-1.5 text-center text-[13px] leading-tight font-semibold transition-[background-color,color,transform] duration-150 active:scale-[0.97] touch-manipulation ${
              on ? "bg-emerald-400 text-emerald-950" : "bg-zinc-800 text-zinc-300 hover:bg-zinc-700"
            }`}
          >
            {on && <span aria-hidden="true">✓ </span>}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
