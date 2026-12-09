import { Info } from "lucide-react";

/**
 * Tap-to-open "What is the service fee?" explainer, shown wherever we charge the service fee
 * (sponsorships, Add money, pool contributions, Hire jobs).
 */
export default function ServiceFeeInfo({ className = "" }: { className?: string }) {
  return (
    <details className={`group text-xs text-zinc-500 ${className}`}>
      <summary className="flex cursor-pointer list-none items-center gap-1 py-1 text-zinc-400 hover:text-zinc-200 [&::-webkit-details-marker]:hidden">
        <Info className="h-3.5 w-3.5" aria-hidden="true" />
        What is the service fee?
      </summary>
      <ul className="mt-1 list-disc space-y-1 pl-4">
        <li>It keeps Frontline running: payment processing, paying people out to their banks, checking work before money moves, and support if something goes wrong.</li>
        <li>It is added on top, so it never comes out of what cleaners or groups receive.</li>
        <li>If you get a refund, the matching share of the fee comes back to you too.</li>
      </ul>
    </details>
  );
}
