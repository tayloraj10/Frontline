import Link from "next/link";
import { ChevronRight, Flag } from "lucide-react";
import { listTeamEvents, type TeamEventListItem } from "@/lib/teamEvents";
import { EmptyState, PageHeader, PageShell, Section } from "@/components/ui/PageShell";
import EventDates from "@/components/team-events/EventDates";
import EventStatusBadge from "@/components/team-events/EventStatusBadge";

export default async function TeamEventsPage() {
  const events = await listTeamEvents().catch(() => [] as TeamEventListItem[]);
  const active = events.filter((e) => e.status === "active");
  const completed = events.filter((e) => e.status === "completed");

  return (
    <PageShell width="default">
      <PageHeader
        eyebrow="Compete"
        title="Team events"
        subtitle="Join a team, log cleanups while the event is live, and climb the scoreboard together."
      />

      {active.length === 0 && completed.length === 0 && (
        <EmptyState title="No team events right now" body="Check back soon. New competitions are announced here." />
      )}

      {active.length > 0 && (
        <Section title="Happening now">
          <div className="grid gap-4 sm:grid-cols-2">
            {active.map((event) => (
              <FeaturedEventCard key={event.id} event={event} />
            ))}
          </div>
        </Section>
      )}

      {completed.length > 0 && (
        <Section title="Past events">
          <div className="grid gap-3 sm:grid-cols-2">
            {completed.map((event) => (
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
