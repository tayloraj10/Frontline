import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getTeamEvent, getTeamEventStats } from "@/lib/teamEvents";
import { PageHeader, PageShell, Section } from "@/components/ui/PageShell";
import BackButton from "@/components/ui/BackButton";
import StatsClient from "./StatsClient";
import EventLeaderboardSection from "./EventLeaderboardSection";
import EventGeoSection from "./EventGeoSection";
import EventStatsSection from "./EventStatsSection";
import EventShareExportSection from "./EventShareExportSection";
import EventPhotoGallery from "./EventPhotoGallery";

interface Props {
  params: Promise<{ id: string }>;
}

export default async function TeamEventStatsPage({ params }: Props) {
  const { id } = await params;
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const event = await getTeamEvent(id).catch(() => null);
  if (!event) notFound();

  const stats = await getTeamEventStats(id).catch(() => []);

  return (
    <PageShell width="narrow" className="space-y-8">
      <div>
        <div className="mb-2">
          <BackButton href={`/team-events/${id}`} label="Back to event" />
        </div>
        <PageHeader eyebrow="Stats" title={event.title} />
      </div>

      <Section title="Team scoreboard" className="mb-0">
        <StatsClient
          teamEventId={id}
          initialStats={stats}
          logos={Object.fromEntries(event.teams.map((t) => [t.id, t.logo_url]))}
        />
      </Section>

      <Section title="Event totals" className="mb-0">
        <EventStatsSection teamEventId={id} />
      </Section>

      <EventPhotoGallery
        teamEventId={id}
        teams={event.teams.map((t) => ({ id: t.id, name: t.name }))}
        userId={user?.id ?? null}
      />

      <EventLeaderboardSection teamEventId={id} />
      <EventGeoSection teamEventId={id} />

      <Section title="Share" className="mb-0">
        <EventShareExportSection
          teamEventId={id}
          eventTitle={event.title}
          eventLogoUrl={event.image_url}
          teams={event.teams.map((t) => ({ id: t.id, name: t.name, color: t.color, logo_url: t.logo_url }))}
          userId={user?.id ?? null}
        />
      </Section>
    </PageShell>
  );
}
