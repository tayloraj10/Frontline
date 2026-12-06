"use client";

import { useEffect, useState } from "react";
import Walkthrough from "@/components/walkthrough/Walkthrough";
import { useWalkthroughOpen } from "@/components/walkthrough/autoOpen";
import {
  setChecklistHidden,
  setChecklistRailAvailable,
  useChecklistHidden,
  useOnboardingChecklist,
  type ChecklistAction,
} from "@/lib/onboardingChecklist";
import { WALKTHROUGHS } from "@/walkthroughs";
import ChecklistList, { TIER_COLORS } from "./ChecklistList";
import GuideNote from "./GuideNote";

const PANEL_WIDTH = "w-[min(18rem,calc(100vw-3.5rem))]";

interface Props {
  onAction: (action: ChecklistAction) => void;
  /** The reports layer was just forced on, so tell the user what to tap. */
  showClaimHint: boolean;
  refreshKey: string;
}

/**
 * Trash War map surface: a slim rail on the left edge, one chip per section, that expands outwards
 * into the full list. Can be hidden and brought back from the Layers menu. Waits for any
 * walkthrough to close.
 */
export default function MapChecklist({ onAction, showClaimHint, refreshKey }: Props) {
  const { checklist, refresh } = useOnboardingChecklist(refreshKey);
  const hidden = useChecklistHidden();
  const walkthroughOpen = useWalkthroughOpen();
  const [open, setOpen] = useState(false);
  const [howStep, setHowStep] = useState<number | null>(null);
  const [hintDismissed, setHintDismissed] = useState(false);

  // Rendered outside the positioned rail so it is not trapped in the rail's stacking context.
  const walkthrough = howStep !== null && (
    <Walkthrough def={WALKTHROUGHS["trash-war"]} initialStep={howStep} onClose={() => setHowStep(null)} />
  );

  const available = !!checklist && !checklist.complete;
  useEffect(() => {
    setChecklistRailAvailable(available);
    return () => setChecklistRailAvailable(false);
  }, [available]);

  if (!checklist || checklist.complete) return walkthrough || null;

  const { done_count: done, total_count: total } = checklist;
  // One chip per section (tier), filled by how much of it is done, so the rail stays short as tasks are added.
  const countable = checklist.items.filter((i) => i.status !== "unavailable");
  const sections = [...new Set(countable.map((i) => i.tier))].map((tier) => {
    const items = countable.filter((i) => i.tier === tier);
    return { tier, filled: items.filter((i) => i.status === "done").length / items.length };
  });
  const claimTodo = checklist.items.some((i) => i.key === "claim_in_time" && i.status === "todo");

  function toggle() {
    if (!open) refresh();
    setOpen(!open);
  }

  function runAction(action: ChecklistAction) {
    setOpen(false);
    if (action === "claim") setHintDismissed(false);
    onAction(action);
  }

  return (
    <>
      {!walkthroughOpen && !hidden && (
        <div
          className={`pointer-events-none absolute left-0 top-40 flex items-start sm:top-[calc(var(--map-top,0px)+7rem)] ${
            open ? "z-40" : "z-10"
          }`}
          onKeyDown={(e) => e.key === "Escape" && setOpen(false)}
        >
          {open && (
            <div aria-hidden="true" className="pointer-events-auto fixed inset-0" onClick={() => setOpen(false)} />
          )}

          <button
            type="button"
            onClick={toggle}
            aria-expanded={open}
            aria-label={`Getting started: ${done} of ${total} done`}
            className={`pointer-events-auto relative flex w-10 flex-col items-center gap-2 bg-zinc-900/95 py-3 shadow-elevation-3 backdrop-blur-md transition-[border-radius,background-color] duration-300 hover:bg-zinc-800 touch-manipulation ${
              open ? "rounded-none" : "rounded-r-2xl"
            }`}
          >
            <span className="text-[11px] font-bold text-zinc-100 tabular-nums">
              {done}/{total}
            </span>
            <span aria-hidden="true" className="flex flex-col gap-1">
              {sections.map(({ tier, filled }) => (
                <span
                  key={tier}
                  className={`flex h-6 w-1.5 flex-col overflow-hidden rounded-full ${TIER_COLORS[tier]?.track}`}
                >
                  <span className={`w-full ${TIER_COLORS[tier]?.fill}`} style={{ height: `${filled * 100}%` }} />
                </span>
              ))}
            </span>
            <span
              aria-hidden="true"
              className={`text-lg leading-none text-zinc-400 transition-transform duration-300 ${open ? "rotate-180" : ""}`}
            >
              ›
            </span>
          </button>

          <div
            className={`relative overflow-hidden rounded-r-2xl shadow-elevation-4 transition-[width,visibility] duration-300 ease-out motion-reduce:transition-none ${
              open ? `pointer-events-auto visible ${PANEL_WIDTH}` : "invisible w-0"
            }`}
          >
            <div
              role="region"
              aria-label="Getting started checklist"
              className={`flex max-h-[min(28rem,55dvh)] flex-col border-l border-zinc-800 bg-zinc-900/95 backdrop-blur-md ${PANEL_WIDTH}`}
            >
              <div className="flex items-center justify-between pl-4 pr-1 pt-1">
                <p className="font-display text-sm font-extrabold tracking-tight text-zinc-100">Getting started</p>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="Close checklist"
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-zinc-300 transition-[background-color,color] hover:bg-zinc-800 hover:text-zinc-100 active:bg-zinc-700 touch-manipulation"
                >
                  <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.25} strokeLinecap="round" aria-hidden="true">
                    <path d="M6 6l12 12M18 6 6 18" />
                  </svg>
                </button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-2">
                <ChecklistList
                  checklist={checklist}
                  onAction={runAction}
                  onShowHow={(step) => {
                    setOpen(false);
                    setHowStep(step);
                  }}
                />
              </div>
              <div className="flex items-center justify-between gap-3 border-t border-zinc-800 px-4 py-1">
                <span className="text-[11px] text-zinc-500">Bring it back from Layers.</span>
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    setChecklistHidden(true);
                  }}
                  className="min-h-10 shrink-0 text-xs font-medium text-zinc-500 transition-colors hover:text-zinc-300 touch-manipulation"
                >
                  Hide
                </button>
              </div>
            </div>
          </div>

          {!open && showClaimHint && claimTodo && !hintDismissed && (
            <button
              type="button"
              onClick={() => setHintDismissed(true)}
              aria-label="Dismiss hint"
              className="pointer-events-auto ml-2 text-left touch-manipulation"
            >
              <GuideNote>
                <span className="flex items-center gap-2">
                  Report pins are showing. Tap one to claim it.
                  <span aria-hidden="true" className="-my-2 -mr-2 flex h-11 w-11 shrink-0 items-center justify-center text-base">
                    ✕
                  </span>
                </span>
              </GuideNote>
            </button>
          )}
        </div>
      )}
      {walkthrough}
    </>
  );
}
