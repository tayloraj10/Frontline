import { getPaymentsGate } from "@/lib/gameSettings.server";
import { rewardsVisible } from "@/lib/paymentsVisibility";
import RewardsTabs from "@/components/RewardsTabs";
import FlowGuide from "@/components/walkthrough/FlowGuide";
import { PageShell, PageHeader } from "@/components/ui/PageShell";
import { createClient } from "@/lib/supabase/server";
import PartnersBrowseClient, { type BrowseBusiness, type BrowseOffer } from "./PartnersBrowseClient";
import BusinessApplyPrompt from "./BusinessApplyPrompt";
import { staffPassesGate } from "@/lib/adminRoles";

export default async function PartnersPage() {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const nowIso = new Date().toISOString();

  const [{ data: businesses }, { data: offers }, { data: campaignLinks }, { data: activeCampaigns }, profileResult] = await Promise.all([
    supabase
      .schema("public")
      .from("partner_businesses")
      .select(
        "id, name, slug, description, logo_url, website_url, social_links, adults_only, partner_business_locations(id, label, address_line1, city, state, lat, lng, status)"
      )
      .eq("status", "active")
      .order("name"),
    supabase
      .schema("public")
      .from("partner_offers")
      .select("id, business_id, title, description, redemption_mode, points_cost, points_threshold, max_redemptions_per_user, starts_at, ends_at, location_id, event_eligible")
      .eq("status", "active")
      .lte("starts_at", nowIso)
      .or(`ends_at.is.null,ends_at.gt.${nowIso}`)
      .order("created_at", { ascending: false }),
    supabase.schema("public").from("campaign_partner_businesses").select("business_id, campaign_id"),
    supabase.schema("public").from("campaigns").select("id").eq("status", "active"),
    user
      ? supabase.schema("public").from("profiles").select("spendable_points, is_business_only, is_admin, rewards_beta").eq("id", user.id).single()
      : Promise.resolve({ data: null }),
  ]);

  // Payments v2 entry points live here (rewards) rather than in the main nav.
  const partnersGate = user ? await getPaymentsGate() : null;
  const showPayments =
    user && partnersGate
      ? rewardsVisible(
          partnersGate,
          await staffPassesGate(partnersGate, user.id, !!profileResult?.data?.is_admin),
          !!profileResult?.data?.rewards_beta
        )
      : false;

  const activeCampaignIds = new Set((activeCampaigns ?? []).map((c) => c.id));
  const businessIdsInActiveCampaign = new Set(
    (campaignLinks ?? []).filter((l) => activeCampaignIds.has(l.campaign_id)).map((l) => l.business_id)
  );

  const isBusinessOnly = profileResult?.data?.is_business_only ?? false;

  const offersByBusiness = new Map<string, BrowseOffer[]>();
  for (const offer of (offers ?? []) as BrowseOffer[]) {
    const list = offersByBusiness.get(offer.business_id) ?? [];
    list.push(offer);
    offersByBusiness.set(offer.business_id, list);
  }

  type RawBusinessRow = {
    id: string; name: string; slug: string; description: string | null; logo_url: string | null;
    website_url: string | null; social_links: Record<string, string> | null; adults_only: boolean;
    partner_business_locations: { id: string; label: string | null; address_line1: string | null; city: string | null; state: string | null; lat: number; lng: number; status: string }[];
  };
  const businessesWithLocations: BrowseBusiness[] = ((businesses ?? []) as unknown as RawBusinessRow[]).map((b) => ({
    id: b.id,
    name: b.name,
    slug: b.slug,
    description: b.description,
    logo_url: b.logo_url,
    website_url: b.website_url,
    social_links: b.social_links,
    adults_only: b.adults_only,
    locations: b.partner_business_locations
      .filter((l) => l.status === "active")
      .map((l) => ({ id: l.id, label: l.label, address_line1: l.address_line1, city: l.city, state: l.state, lat: l.lat, lng: l.lng })),
  }));

  const businessesWithOffers = businessesWithLocations.filter(
    (b) => (offersByBusiness.get(b.id) ?? []).length > 0 && businessIdsInActiveCampaign.has(b.id)
  );

  return (
    <PageShell width="wide">
      <PageHeader
        eyebrow="Rewards"
        title="Perks"
        subtitle="Spend the points you earn from cleanups on discounts at local businesses."
        titleAction={<FlowGuide id="rewards" autoOpen variant="link" label="How do rewards work?" />}
      />

      {showPayments && <RewardsTabs current="perks" />}

      <BusinessApplyPrompt />

      {isBusinessOnly && (
        <div className="mb-6 px-4 py-3 rounded-2xl bg-sky-950/30 text-sm text-sky-300">
          This is what other users see for your business&apos;s listing and offers. A business
          only appears here while it has at least one active offer, but it shows up on the
          map at all times regardless of offers.
        </div>
      )}

      <PartnersBrowseClient
        businesses={businessesWithOffers}
        offersByBusiness={Object.fromEntries(offersByBusiness)}
        userId={user?.id ?? null}
        userPoints={profileResult?.data?.spendable_points ?? null}
      />
    </PageShell>
  );
}
