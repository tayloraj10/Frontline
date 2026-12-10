import Link from "next/link";
import { ChevronRight, Flag } from "lucide-react";
import { listTeamEvents, type TeamEventListItem } from "@/lib/teamEvents";
import { EmptyState, PageHeader, PageShell, Section } from "@/components/ui/PageShell";
import EventDates from "@/components/team-events/EventDates";
import EventStatusBadge from "@/components/team-events/EventStatusBadge";

/** Groups by dates, so an event past its end moves to Past without anyone marking it completed.
 * Drafts and cancelled events are left out. */
function groupEvents(events: TeamEventListItem[]) {
  const now = Date.now();
  const start = (e: TeamEventListItem) => new Date(e.starts_at).getTime();
  const end = (e: TeamEventListItem) => (e.ends_at ? new Date(e.ends_at).getTime() : Infinity);
  const hasEnded = (e: TeamEventListItem) => e.status === "completed" || end(e) <= now;

  const open = events.filter((e) => e.status === "active" && !hasEnded(e));
  return {
    live: open.filter((e) => start(e) <= now).sort((a, b) => end(a) - end(b)),
    upcoming: open.filter((e) => start(e) > now).sort((a, b) => start(a) - start(b)),
    past: events
      .filter((e) => (e.status === "active" || e.status === "completed") && hasEnded(e))
      .sort((a, b) => (b.ends_at ?? b.starts_at).localeCompare(a.ends_at ?? a.starts_at)),
  };
}

export default async function TeamEventsPage() {
  const events = await listTeamEvents().catch(() => [] as TeamEventListItem[]);
  const { live, upcoming, past } = groupEvents(events);

  return (
    <PageShell width="default">
      <PageHeader
        eyebrow="Compete"
        title="Team events"
        subtitle="Join a team, log cleanups while the event is live, and climb the scoreboard together."
      />

      {live.length === 0 && upcoming.length === 0 && past.length === 0 && (
        <EmptyState title="No team events right now" body="Check back soon. New competitions are announced here." />
      )}

      {[
        { title: "Live now", events: live },
        { title: "Coming up", events: upcoming },
      ].map(
        (group) =>
          group.events.length > 0 && (
            <Section key={group.title} title={group.title}>
              <div className="grid gap-4 sm:grid-cols-2">
                {group.events.map((event) => (
                  <FeaturedEventCard key={event.id} event={event} />
                ))}
              </div>
            </Section>
          )
      )}

      {past.length > 0 && (
        <Section title="Past events">
          <div className="grid gap-3 sm:grid-cols-2">
            {past.map((event) => (
              <PastEventRow key={event.id} event={event} />
            ))}
          </div>
        </Section>
      )}
    </PageShell>
  );
}

const cardCls =
  "rounded-[20px] bg-zinc-900 ring-1 ring-inset ring-zinc-800/40 shadow-elevation-1 transition-[background-color,transform] duration-150 hover:bg-zinc-800/70 active:scale-[0.98] touch-manipulation";

function FeaturedEventCard({ event }: { event: TeamEventListItem }) {
  return (
    <Link href={`/team-events/${event.id}`} className={`${cardCls} block overflow-hidden`}>
      {event.image_url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={event.image_url} alt="" className="h-40 w-full object-cover" />
      ) : (
        <div className="flex h-40 w-full items-center justify-center bg-emerald-400/10">
          <Flag className="h-10 w-10 text-emerald-400" />
        </div>
      )}
      <div className="p-4">
        <EventStatusBadge status={event.status} startsAt={event.starts_at} endsAt={event.ends_at} />
        <p className="mt-2 font-display text-lg font-extrabold tracking-tight text-zinc-50 break-words">{event.title}</p>
        <p className="mt-0.5 text-sm text-zinc-400">
          <EventDates startsAt={event.starts_at} endsAt={event.ends_at} />
        </p>
      </div>
    </Link>
  );
}

function PastEventRow({ event }: { event: TeamEventListItem }) {
  return (
    <Link href={`/team-events/${event.id}`} className={`${cardCls} flex items-center gap-3 p-4`}>
      {event.image_url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={event.image_url} alt="" className="h-12 w-12 shrink-0 rounded-2xl object-cover" />
      ) : (
        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-zinc-800">
          <Flag className="h-5 w-5 text-zinc-500" />
        </div>
      )}
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-zinc-100 break-words">{event.title}</p>
        <p className="mt-0.5 text-xs text-zinc-500">
          <EventDates startsAt={event.starts_at} endsAt={event.ends_at} />
        </p>
      </div>
      <ChevronRight className="h-4 w-4 shrink-0 text-zinc-600" />
    </Link>
  );
}
