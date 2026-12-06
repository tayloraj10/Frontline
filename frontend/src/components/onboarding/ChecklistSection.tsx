"use client";

import ProgressBar from "@/components/ui/ProgressBar";
import { useOnboardingChecklist } from "@/lib/onboardingChecklist";
import ChecklistList from "./ChecklistList";

/** Full checklist at the top of the achievements page. Collapses to a badge once complete. */
export default function ChecklistSection() {
  const { checklist } = useOnboardingChecklist();
  if (!checklist) return null;
  const { done_count: done, total_count: total, complete } = checklist;

  if (complete) {
    return (
      <p className="mb-6 inline-flex items-center gap-2 rounded-full bg-emerald-400/10 px-4 py-2 text-sm font-bold text-emerald-400">
        <span aria-hidden="true">✓</span> Getting started complete
      </p>
    );
  }

  return (
    <section className="mb-6 rounded-[20px] bg-zinc-900 p-5">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-display text-base font-extrabold tracking-tight text-zinc-100">Getting started on Trash War</h2>
        <span className="shrink-0 text-xs text-zinc-500 tabular-nums">
          {done} of {total}
        </span>
      </div>
      <ProgressBar className="my-3" value={(done / total) * 100} label="Getting started progress" />
      <ChecklistList checklist={checklist} />
    </section>
  );
}
