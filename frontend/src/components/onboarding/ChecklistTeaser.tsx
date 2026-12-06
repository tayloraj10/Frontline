"use client";

import Link from "next/link";
import ProgressBar from "@/components/ui/ProgressBar";
import { useOnboardingChecklist } from "@/lib/onboardingChecklist";

/** Compact card on the campaigns page. Hidden once there is nothing left to do. */
export default function ChecklistTeaser() {
  const { checklist } = useOnboardingChecklist();
  if (!checklist || checklist.complete) return null;
  const { done_count: done, total_count: total } = checklist;
  const next = checklist.items.find((i) => i.key === checklist.next_key);

  return (
    <Link
      href={next?.href ?? "/achievements"}
      className="mt-4 block rounded-[20px] bg-zinc-900 p-5 transition-[background-color,transform] hover:bg-zinc-800/70 active:scale-[0.99] touch-manipulation"
    >
      <div className="flex items-baseline justify-between gap-3">
        <span className="font-display text-base font-extrabold tracking-tight text-zinc-100">Getting started on Trash War</span>
        <span className="shrink-0 text-xs text-zinc-500 tabular-nums">
          {done} of {total}
        </span>
      </div>
      <ProgressBar className="my-3" value={(done / total) * 100} label="Getting started progress" />
      {next && (
        <p className="text-sm text-zinc-400">
          Next: <span className="font-semibold text-emerald-400">{next.title} →</span>
        </p>
      )}
    </Link>
  );
}
