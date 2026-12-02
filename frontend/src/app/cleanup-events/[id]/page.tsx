import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCleanupEvent } from "@/lib/cleanupEvents";
import { getPaymentsGateCached } from "@/lib/gameSettings.server";
import { paymentsVisible } from "@/lib/paymentsVisibility";
import CleanupEventDetail from "@/components/cleanups/CleanupEventDetail";
import BackToCampaignButton from "@/components/ui/BackToCampaignButton";
import SponsorshipWidget from "@/components/billing/SponsorshipWidget";
import { staffPassesGate } from "@/lib/adminRoles";

interface Props {
  params: Promise<{ id: string }>;
}

export default async function CleanupEventPage({ params }: Props) {
  const { id } = await params;
  const supabase = await createClient();
  // Independent of the user, so start it before the auth round trip rather than after.
  const gatePromise = getPaymentsGateCached();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const [event, { data: adminProfile }, paymentsGate] = await Promise.all([
    getCleanupEvent(id, user?.id ?? null).catch(() => null),
    user
      ? supabase.schema("public").from("profiles").select("is_admin").eq("id", user.id).single()
      : Promise.resolve({ data: null as { is_admin: boolean } | null }),
    gatePromise,
  ]);
  if (!event) notFound();
  const isSiteAdmin = adminProfile?.is_admin ?? false;
  const paymentsStaff = user ? await staffPassesGate(paymentsGate, user.id, isSiteAdmin) : false;

  return (
    <main className="max-w-xl lg:max-w-2xl mx-auto px-4 sm:px-6 py-10 w-full">
      <div className="mb-2">
        <BackToCampaignButton campaignSlug={event.campaign_slug} />
      </div>
      <div className="mt-6">
        <CleanupEventDetail initialEvent={event} userId={user?.id ?? null} isSiteAdmin={isSiteAdmin} showSponsored={paymentsVisible(paymentsGate, paymentsStaff)} />
      </div>
      {paymentsVisible(paymentsGate, paymentsStaff) && user && (
        <div className="mt-6">
          <SponsorshipWidget
            targetType="cleanup_event"
            targetId={event.id}
            targetLabel={event.title}
            sponsorUserId={user.id}
          />
        </div>
      )}
    </main>
  );
}
