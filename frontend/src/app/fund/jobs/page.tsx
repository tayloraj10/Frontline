import RewardsTabs from "@/components/RewardsTabs";
import JobsList from "@/components/marketplace/JobsList";
import { PageHeader } from "@/components/ui/PageShell";
import type { Job, MoneySummary } from "@/lib/marketplace";
import { mkFetch, requireMarketplace } from "@/lib/marketplace.server";
import { authHeader } from "@/lib/fastapiAuth";
import type { MyClaim } from "@/components/marketplace/MyClaims";
import type { MySponsorship } from "@/components/marketplace/MySponsorships";

async function mySponsorships(): Promise<MySponsorship[]> {
  try {
    const res = await fetch(`${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/sponsorships/mine`, {
      headers: { ...((await authHeader()) ?? {}) },
      cache: "no-store",
    });
    return res.ok ? ((await res.json()).sponsorships ?? []) : [];
  } catch {
    return [];
  }
}

async function claimHistory(): Promise<MyClaim[]> {
  try {
    const res = await fetch(`${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/sponsorships/claims/history`, {
      headers: { ...((await authHeader()) ?? {}) },
      cache: "no-store",
    });
    return res.ok ? ((await res.json()).claims ?? []) : [];
  } catch {
    return [];
  }
}

export default async function MyJobsPage() {
  const { user, isAdmin } = await requireMarketplace();
  const zero: MoneySummary = { paid_cents: 0, paid_jobs: 0, pending_cents: 0, pending_jobs: 0 };
  const [asCustomer, asCleaner, spent, earned, sponsored, claims] = await Promise.all([
    mkFetch<Job[]>(user.id, isAdmin, "/jobs?role=customer").catch(() => []),
    mkFetch<Job[]>(user.id, isAdmin, "/jobs?role=cleaner").catch(() => []),
    mkFetch<MoneySummary>(user.id, isAdmin, "/jobs/summary?role=customer").catch(() => zero),
    mkFetch<MoneySummary>(user.id, isAdmin, "/jobs/summary?role=cleaner").catch(() => zero),
    mySponsorships(),
    claimHistory(),
  ]);
  return (
    <>
      <PageHeader eyebrow="Marketplace" title="My activity" />
      <RewardsTabs current="hire" />
      <JobsList asCustomer={asCustomer} asCleaner={asCleaner} spent={spent} earned={earned} sponsored={sponsored} claims={claims} />
    </>
  );
}
