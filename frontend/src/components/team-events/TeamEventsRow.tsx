import Link from "next/link";
import { ChevronRight, CalendarDays } from "lucide-react";
import EventStatusBadge from "@/components/team-events/EventStatusBadge";
import { teamEventPhase, type TeamEventListItem } from "@/lib/teamEvents";

type RowEvent = Pick<TeamEventListItem, "id" | "title" | "status" | "starts_at" | "ends_at">;

/**
 * Slim way into team events: the live event ending soonest, else the next one coming up,
 * else a quiet link to past results. Renders nothing if there has never been an event.
 */
export default function TeamEventsRow({ events }: { events: RowEvent[] }) {
  if (events.length === 0) return null;

  const time = (value: string | null) => (value ? new Date(value).getTime() : Number.MAX_SAFE_INTEGER);
  const [live] = events.filter((e) => teamEventPhase(e) === "live").sort((a, b) => time(a.ends_at) - time(b.ends_at));
  const [upcoming] = events.filter((e) => teamEventPhase(e) === "upcoming").sort((a, b) => time(a.starts_at) - time(b.starts_at));
  const featured = live ?? upcoming;

  return (
    <Link
      href={featured ? `/team-events/${featured.id}` : "/team-events"}
      className="mb-6 flex min-h-12 items-center gap-3 rounded-[20px] bg-zinc-900 px-4 py-2.5 transition-[background-color,transform] duration-150 hover:bg-zinc-800 active:scale-[0.99] touch-manipulation"
    >
      <CalendarDays className={`h-4 w-4 shrink-0 ${featured ? "text-orange-400" : "text-zinc-500"}`} strokeWidth={2.25} aria-hidden="true" />
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1.5">
        <span className={`truncate text-sm font-semibold ${featured ? "text-zinc-100" : "text-zinc-400"}`}>
          {featured ? featured.title : "Team events"}
        </span>
        {featured && <EventStatusBadge status={featured.status} startsAt={featured.starts_at} endsAt={featured.ends_at} />}
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-zinc-500" aria-hidden="true" />
    </Link>
  );
}
