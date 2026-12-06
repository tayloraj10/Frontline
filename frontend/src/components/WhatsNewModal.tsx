"use client";

import { useEffect } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { X } from "lucide-react";
import { formatReleaseDate, latestRelease } from "@/lib/releaseNotes";

/** Bottom sheet on phones, centered card on larger screens. Shows only the latest release. */
export default function WhatsNewModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open || !latestRelease) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/70 backdrop-blur-sm sm:items-center sm:px-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="What's new"
    >
      <div
        className="relative flex max-h-[85dvh] w-full flex-col overflow-hidden rounded-t-3xl border border-zinc-700/60 bg-zinc-900 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl sm:max-w-md sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 px-5 pt-4">
          <div className="flex flex-col gap-0.5">
            <span className="text-[10px] font-bold uppercase tracking-wide text-emerald-400">What&apos;s new</span>
            <h2 className="font-display text-lg font-extrabold text-zinc-100 leading-snug">
              {latestRelease.title ?? `Version ${latestRelease.version}`}
            </h2>
            <span className="text-xs text-zinc-500">
              v{latestRelease.version} · {formatReleaseDate(latestRelease.date)}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
        <ul className="flex flex-col gap-2 overflow-y-auto px-5 py-4 text-sm text-zinc-300 leading-relaxed">
          {latestRelease.items.map((item) => (
            <li key={item} className="flex gap-2">
              <span className="mt-2 w-1.5 h-1.5 rounded-full bg-emerald-400/70 shrink-0" />
              <span>{item}</span>
            </li>
          ))}
        </ul>
        <div className="px-5">
          <Link
            href="/whats-new"
            onClick={onClose}
            className="inline-flex w-full items-center justify-center min-h-12 px-6 bg-zinc-800 text-zinc-100 hover:bg-zinc-700 active:scale-[0.97] font-semibold rounded-2xl transition-[background-color,transform] duration-150 touch-manipulation"
          >
            See full history
          </Link>
        </div>
      </div>
    </div>,
    document.body,
  );
}
