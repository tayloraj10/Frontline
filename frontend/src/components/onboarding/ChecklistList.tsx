"use client";

import { useState } from "react";
import Link from "next/link";
import Walkthrough from "@/components/walkthrough/Walkthrough";
import { WALKTHROUGHS } from "@/walkthroughs";
import type { Checklist, ChecklistAction, ChecklistItem } from "@/lib/onboardingChecklist";

const TIER_NAMES: Record<number, string> = { 1: "Start here", 2: "Join in", 3: "Level up" };

/** One color per section, shared with the map rail chips. */
export const TIER_COLORS: Record<number, { text: string; fill: string; track: string; check: string }> = {
  1: { text: "text-emerald-400", fill: "bg-emerald-400", track: "bg-emerald-400/25", check: "bg-emerald-400 text-emerald-950" },
  2: { text: "text-sky-400", fill: "bg-sky-400", track: "bg-sky-400/25", check: "bg-sky-400 text-sky-950" },
  3: { text: "text-violet-400", fill: "bg-violet-400", track: "bg-violet-400/25", check: "bg-violet-400 text-violet-950" },
};

const linkButton =
  "inline-flex min-h-10 items-center text-xs font-semibold text-zinc-400 hover:text-zinc-100 transition-colors touch-manipulation";

interface Props {
  checklist: Checklist;
  /** Provided on the Trash War map, where some tasks open in place instead of navigating. */
  onAction?: (action: ChecklistAction) => void;
  /** Provided by hosts that render the walkthrough themselves because this list may unmount. */
  onShowHow?: (step: number) => void;
}

/** Every checklist item grouped by tier. Shared by the map sheet and the achievements page. */
export default function ChecklistList({ checklist, onAction, onShowHow }: Props) {
  const nextTier = checklist.items.find((i) => i.key === checklist.next_key)?.tier ?? 1;
  const [toggled, setToggled] = useState<Record<number, boolean>>({});
  const [howStep, setHowStep] = useState<number | null>(null);
  const tiers = [...new Set(checklist.items.map((i) => i.tier))];
  const showHow = onShowHow ?? setHowStep;

  function row(item: ChecklistItem) {
    const done = item.status === "done";
    const color = TIER_COLORS[item.tier] ?? TIER_COLORS[1];
    const muted = item.status === "unavailable";
    const inPlace = onAction && item.action;
    const goClass =
      "inline-flex min-h-10 items-center rounded-full bg-zinc-100 px-4 text-xs font-bold text-zinc-900 transition-transform active:scale-[0.97] touch-manipulation";
    return (
      <li key={item.key} className="flex items-start gap-3 py-3">
        <span
          aria-hidden="true"
          className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full text-[11px] font-bold ${
            done ? color.check : "border border-zinc-600 text-zinc-500"
          }`}
        >
          {done ? "✓" : ""}
        </span>
        <div className="min-w-0 flex-1">
          <p className={`text-sm font-semibold leading-snug ${done || muted ? "text-zinc-500" : "text-zinc-100"}`}>
            {item.title}
            <span className="sr-only">{`, ${item.status}`}</span>
          </p>
          {!done && (
            <p className="mt-0.5 text-xs text-zinc-500">
              {item.status === "unavailable" ? item.unavailable_reason : item.hint}
            </p>
          )}
          {item.progress && (
            <p className={`mt-0.5 text-xs font-bold tabular-nums ${color.text}`}>{item.progress}</p>
          )}
          {!done && (
            <div className="mt-1 flex flex-wrap items-center gap-x-4">
              {item.status === "todo" &&
                (inPlace ? (
                  <button type="button" className={goClass} onClick={() => onAction(item.action!)}>
                    Go
                  </button>
                ) : (
                  <Link href={item.href} className={goClass}>
                    Go
                  </Link>
                ))}
              <button type="button" className={linkButton} onClick={() => showHow(item.walkthrough_step)}>
                <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="mr-1.5 h-4 w-4">
                  <circle cx="12" cy="12" r="9" />
                  <path d="M12 11v5M12 8h.01" />
                </svg>
                How it works
              </button>
            </div>
          )}
        </div>
      </li>
    );
  }

  return (
    <>
      {tiers.map((tier) => {
        const items = checklist.items.filter((i) => i.tier === tier);
        const open = toggled[tier] ?? tier === nextTier;
        const doneCount = items.filter((i) => i.status === "done").length;
        return (
          <section key={tier} className="border-t border-zinc-800 first:border-t-0">
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setToggled((t) => ({ ...t, [tier]: !open }))}
              className="flex min-h-11 w-full items-center justify-between gap-3 text-left touch-manipulation"
            >
              <span className={`flex items-center gap-2 text-[11px] font-bold uppercase tracking-widest ${TIER_COLORS[tier]?.text}`}>
                <span aria-hidden="true" className={`h-2 w-2 rounded-full ${TIER_COLORS[tier]?.fill}`} />
                {TIER_NAMES[tier]}
              </span>
              <span className="text-xs text-zinc-500 tabular-nums">
                {doneCount}/{items.length} {open ? "▴" : "▾"}
              </span>
            </button>
            {open && <ul className="pb-1">{items.map(row)}</ul>}
          </section>
        );
      })}
      {howStep !== null && (
        <Walkthrough def={WALKTHROUGHS["trash-war"]} initialStep={howStep} onClose={() => setHowStep(null)} />
      )}
    </>
  );
}
