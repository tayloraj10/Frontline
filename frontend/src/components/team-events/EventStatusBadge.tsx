import { Clock } from "lucide-react";
import Badge, { type BadgeVariant } from "@/components/ui/Badge";
import type { TeamEventListItem } from "@/lib/teamEvents";

const DAY_MS = 86_400_000;

type Status = { text: string; variant: BadgeVariant } | { live: true; daysLeft: number | null };

function describe(status: TeamEventListItem["status"], startsAt: string, endsAt: string | null): Status {
  if (status === "cancelled") return { text: "Cancelled", variant: "error" };
  const now = Date.now();
  const startsIn = new Date(startsAt).getTime() - now;
  const endsIn = endsAt ? new Date(endsAt).getTime() - now : null;
  if (status === "completed" || (endsIn !== null && endsIn <= 0)) return { text: "Ended", variant: "neutral" };
  if (startsIn > 0) {
    const days = Math.ceil(startsIn / DAY_MS);
    return { text: days === 1 ? "Starts within a day" : `Starts in ${days} days`, variant: "info" };
  }
  if (status === "draft") return { text: "Draft", variant: "neutral" };
  return { live: true, daysLeft: endsIn === null ? null : Math.ceil(endsIn / DAY_MS) };
}

/** Says where an event is in its life: upcoming, live with time left, or over. */
export default function EventStatusBadge({
  status,
  startsAt,
  endsAt,
}: {
  status: TeamEventListItem["status"];
  startsAt: string;
  endsAt: string | null;
}) {
  const state = describe(status, startsAt, endsAt);
  if (!("live" in state)) {
    return (
      <Badge variant={state.variant} suppressHydrationWarning>
        {state.text}
      </Badge>
    );
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-2.5">
      <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-400 px-3 py-1 text-[11px] font-extrabold uppercase tracking-widest text-emerald-950">
        <span className="relative flex h-2 w-2">
          <span className="absolute inline-flex h-full w-full rounded-full bg-emerald-950 opacity-60 motion-safe:animate-ping" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-950" />
        </span>
        Live
      </span>
      {state.daysLeft !== null && (
        <span className="inline-flex items-center gap-1 text-xs font-semibold text-zinc-300">
          <Clock className="h-3.5 w-3.5 text-zinc-500" />
          <span suppressHydrationWarning>{state.daysLeft === 1 ? "Last day" : `${state.daysLeft} days left`}</span>
        </span>
      )}
    </span>
  );
}
