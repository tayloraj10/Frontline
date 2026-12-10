import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getTeamEvent } from "@/lib/teamEvents";
import { PageShell } from "@/components/ui/PageShell";
import BackButton from "@/components/ui/BackButton";
import TeamEventPageClient from "./TeamEventPageClient";

interface Props {
  params: Promise<{ id: string }>;
}

export default async function TeamEventPage({ params }: Props) {
  const { id } = await params;
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const event = await getTeamEvent(id).catch(() => null);
  if (!event) notFound();

  let viewerTeamId: string | null = null;
  let viewerRepresentingGroupId: string | null = null;
  let isSiteAdmin = false;
  if (user) {
    const { data: profile } = await supabase.schema("public").from("profiles").select("is_admin").eq("id", user.id).single();
    isSiteAdmin = profile?.is_admin ?? false;
    const { data: participant } = await supabase
      .from("team_event_participants")
      .select("team_id, representing_group_id")
      .eq("team_event_id", id)
      .eq("user_id", user.id)
      .maybeSingle();
    viewerTeamId = participant?.team_id ?? null;
    viewerRepresentingGroupId = participant?.representing_group_id ?? null;
  }

  return (
    <PageShell width="narrow">
      <div className="mb-2">
        <BackButton href="/team-events" label="Team events" />
      </div>
      <TeamEventPageClient
        initialEvent={event}
        userId={user?.id ?? null}
        initialViewerTeamId={viewerTeamId}
        initialViewerRepresentingGroupId={viewerRepresentingGroupId}
        isSiteAdmin={isSiteAdmin}
      />
    </PageShell>
  );
}
