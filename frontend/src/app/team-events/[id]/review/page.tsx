import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getTeamEvent } from "@/lib/teamEvents";
import { PageHeader, PageShell } from "@/components/ui/PageShell";
import BackButton from "@/components/ui/BackButton";
import ReviewClient from "./ReviewClient";

interface Props {
  params: Promise<{ id: string }>;
}

export default async function TeamEventReviewPage({ params }: Props) {
  const { id } = await params;
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const event = await getTeamEvent(id).catch(() => null);
  if (!event) notFound();

  return (
    <PageShell width="narrow">
      <div className="mb-2">
        <BackButton href={`/team-events/${id}`} label="Back to event" />
      </div>
      <PageHeader eyebrow="Review submissions" title={event.title} />
      <ReviewClient teamEventId={id} userId={user?.id ?? null} teams={event.teams} />
    </PageShell>
  );
}
