"use client";

import { useEffect, useState } from "react";
import {
  LAST_SEEN_KEY,
  formatReleaseDate,
  latestRelease,
  releaseNotes,
} from "@/lib/releaseNotes";

export default function WhatsNewList() {
  const [lastSeen, setLastSeen] = useState<string | null>(null);

  useEffect(() => {
    // Read the previous value first so the "New" labels still show on this visit,
    // then mark the latest release as seen for the dropdown dot.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage is only readable after mount
    setLastSeen(localStorage.getItem(LAST_SEEN_KEY));
    if (latestRelease) localStorage.setItem(LAST_SEEN_KEY, latestRelease.version);
  }, []);

  const seenIndex = lastSeen
    ? releaseNotes.releases.findIndex((r) => r.version === lastSeen)
    : -1;

  return (
    <ol className="flex flex-col gap-4">
      {releaseNotes.releases.map((release, i) => {
        const isNew = seenIndex === -1 ? false : i < seenIndex;
        const isLatest = i === 0;
        return (
          <li
            key={release.version}
            className={`rounded-[20px] border p-5 sm:p-6 flex flex-col gap-3 ${
              isLatest
                ? "bg-emerald-500/5 border-emerald-500/30"
                : "bg-zinc-900 border-zinc-800"
            }`}
          >
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h2 className="font-display text-lg font-extrabold text-zinc-100">
                {release.title ?? `Version ${release.version}`}
              </h2>
              {isNew && (
                <span className="px-2 py-0.5 rounded-full bg-emerald-400 text-emerald-950 text-[10px] font-bold uppercase tracking-wide">
                  New
                </span>
              )}
            </div>
            <div className="text-xs text-zinc-500">
              {release.title ? `v${release.version} · ` : ""}
              {formatReleaseDate(release.date)}
            </div>
            <ul className="flex flex-col gap-2 text-sm text-zinc-300 leading-relaxed">
              {release.items.map((item) => (
                <li key={item} className="flex gap-2">
                  <span className="mt-2 w-1.5 h-1.5 rounded-full bg-emerald-400/70 shrink-0" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </li>
        );
      })}
    </ol>
  );
}
