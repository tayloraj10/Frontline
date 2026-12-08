import type { ReactNode } from "react";
import BetaAgreementGate from "@/components/BetaAgreementGate";
import MarketplaceNav from "@/components/marketplace/MarketplaceNav";
import StripeTestBanner from "@/components/billing/StripeTestBanner";
import MoneySupport from "@/components/ui/MoneySupport";
import { PageShell } from "@/components/ui/PageShell";
import { viewMarketplace } from "@/lib/marketplace.server";

export const metadata = { title: "Fund and hire - Frontline" };

/** Everything under /fund is gated (payments gate plus marketplace_enabled). It is the Fund tab of Rewards. */
export default async function MarketplaceLayout({ children }: { children: ReactNode }) {
  await viewMarketplace();
  return (
    <PageShell width="wide">
      <StripeTestBanner />
      <MarketplaceNav />
      {children}
      <MoneySupport />
      <BetaAgreementGate />
    </PageShell>
  );
}
