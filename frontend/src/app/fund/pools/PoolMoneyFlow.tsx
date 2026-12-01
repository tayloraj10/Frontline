import { ChevronDown, Info } from "lucide-react";

/**
 * Tap-to-open "How does the money work?" explainer for pools. Same pattern as ServiceFeeInfo:
 * a small info link that opens a short bullet list.
 */
export default function PoolMoneyFlow({ className = "", label = "How does the money work?" }: { className?: string; label?: string }) {
  return (
    <details className={`group text-xs text-zinc-500 ${className}`}>
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-sm font-semibold text-emerald-300 underline decoration-emerald-300/40 underline-offset-4 hover:text-emerald-200 touch-manipulation [&::-webkit-details-marker]:hidden">
        <Info className="h-4 w-4 shrink-0" aria-hidden="true" />
        {label}
        <ChevronDown className="h-4 w-4 shrink-0 transition-transform group-open:rotate-180" aria-hidden="true" />
      </summary>
      <ul className="mt-1 list-disc space-y-1.5 pl-4 text-zinc-400">
        <li>Your money is held by Frontline until the goal is met. Nothing is paid out before then.</li>
        <li>If the goal is reached early, the pool closes to new contributions right away. The money goes to the plan the pool creator picked and is paid out once the work is verified.</li>
        <li>If the deadline passes short of the goal, the pool creator has 14 days to go ahead with what was raised, extend the deadline, or cancel and refund everyone. If they do nothing, everyone is refunded automatically.</li>
        <li>Refunds go back to your original payment method, service fee included. The pool creator can also cancel any time before work begins.</li>
        <li>If a group declines or ignores a hand-off for 7 days, it goes back to the pool creator. A vote with no votes refunds everyone. Unspent jobs budget is returned when it closes.</li>
      </ul>
    </details>
  );
}
