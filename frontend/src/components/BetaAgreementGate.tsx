import { createClient } from "@/lib/supabase/server";
import { authHeader } from "@/lib/fastapiAuth";
import BetaAgreementOverlay from "./BetaAgreementOverlay";

type Status = { required: boolean; agreement: { version: number; title: string; body: string } | null };

/**
 * Payments beta testers (profiles.rewards_beta) sign the beta agreement before using the money pages.
 * Mounted in each money section's layout, not the root layout, so it is checked again on entering a section
 * and access granted mid-session is caught without a reload. The backend blocks their money writes either way, so a failed status check here just renders nothing.
 */
export default async function BetaAgreementGate() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const { data: profile } = await supabase
    .schema("public")
    .from("profiles")
    .select("rewards_beta")
    .eq("id", user.id)
    .single();
  if (!profile?.rewards_beta) return null;

  const authz = await authHeader();
  if (!authz) return null;
  const status: Status | null = await fetch(`${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/beta-agreement`, {
    headers: authz,
    cache: "no-store",
  })
    .then((res) => (res.ok ? res.json() : null))
    .catch(() => null);
  if (!status?.required || !status.agreement) return null;

  return <BetaAgreementOverlay agreement={status.agreement} />;
}
