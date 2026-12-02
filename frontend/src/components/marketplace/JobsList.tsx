"use client";

import Link from "next/link";
import { useState } from "react";
import Badge from "@/components/ui/Badge";
import HouseTag from "@/components/ui/HouseTag";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/PageShell";
import MyClaims, { type MyClaim } from "./MyClaims";
import MySponsorships, { type MySponsorship } from "./MySponsorships";
import { CategoryChip, SizeBadge } from "./CategoryBits";
import { STATUS_LABELS, TIME_MODE_LABELS, usd, whenLabel, type Job, type MoneySummary } from "@/lib/marketplace";

export default function JobsList({
  asCustomer,
  asCleaner,
  spent,
  earned,
  sponsored = [],
  claims = [],
}: {
  asCustomer: Job[];
  asCleaner: Job[];
  spent: MoneySummary;
  earned: MoneySummary;
  sponsored?: MySponsorship[];
  claims?: MyClaim[];
}) {
  type Role = "customer" | "cleaner" | "sponsor" | "claimed";
  const tabs = (
    [
      ["customer", "Hired", asCustomer.length],
      ["cleaner", "Cleaned", asCleaner.length],
      ["sponsor", "Sponsored", sponsored.length],
      ["claimed", "Claimed", claims.length],
    ] as [Role, string, number][]
  ).filter(([, , n]) => n > 0);
  const [picked, setRole] = useState<Role | null>(null);
  const role: Role = tabs.find(([id]) => id === picked)?.[0] ?? tabs[0]?.[0] ?? "customer";
  const jobs = role === "customer" ? asCustomer : asCleaner;
  const jobsView = role === "customer" || role === "cleaner";
  const money = role === "customer" ? spent : earned;

  if (tabs.length === 0)
    return <EmptyState title="Nothing here yet" body="Post a job, sponsor a cleanup or claim a site and it shows up here." />;

  return (
    <div>
      {tabs.length > 1 && (
        <div
          className="mb-4 grid gap-1 rounded-2xl bg-zinc-900 p-1"
          style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}
        >
          {tabs.map(([id, label, n]) => (
            <button
              key={id}
              type="button"
              aria-pressed={role === id}
              onClick={() => setRole(id)}
              className={`min-h-11 rounded-xl text-xs font-bold touch-manipulation transition-colors sm:text-[13px] ${
                role === id
                  ? `bg-zinc-700 shadow-sm ${id === "customer" || id === "cleaner" ? "text-sky-300" : "text-emerald-300"}`
                  : id === "customer" || id === "cleaner"
                    ? "text-sky-400/60 hover:text-sky-300"
                    : "text-emerald-400/60 hover:text-emerald-300"
              }`}
            >
              {label} ({n})
            </button>
          ))}
        </div>
      )}

      {role === "claimed" && <MyClaims items={claims} />}
      {role === "sponsor" && <MySponsorships items={sponsored} />}
      {jobsView && (
      <div className="mb-4 grid grid-cols-2 gap-3">
        <Card className="space-y-0.5">
          <p className="text-xs text-zinc-500">{role === "customer" ? "Total spent" : "Total earned"}</p>
          <p className="text-xl font-bold text-sky-300">{usd(money.paid_cents)}</p>
          <p className="text-xs text-zinc-500">
            {money.paid_jobs} paid job{money.paid_jobs === 1 ? "" : "s"}
          </p>
        </Card>
        <Card className="space-y-0.5">
          <p className="text-xs text-zinc-500">{role === "customer" ? "On hold" : "Pending"}</p>
          <p className="text-xl font-bold text-zinc-100">{usd(money.pending_cents)}</p>
          <p className="text-xs text-zinc-500">
            {money.pending_jobs} job{money.pending_jobs === 1 ? "" : "s"} in progress
          </p>
        </Card>
      </div>

      )}
      {jobsView && (jobs.length === 0 ? (
        <EmptyState
          title="Nothing here yet"
          body={role === "customer" ? "Post a job or book a cleaner to get started." : "Jobs you take show up here."}
        />
      ) : (
        <ul className="space-y-3">
          {jobs.map((j) => {
            const s = STATUS_LABELS[j.status] ?? { label: j.status, tone: "neutral" as const };
            return (
              <li key={j.id}>
                <Link href={`/fund/jobs/${j.id}`}>
                  <Card interactive className="space-y-2">
                    <div className="flex items-start justify-between gap-3">
                      <p className="min-w-0 font-bold text-zinc-100">{j.title}</p>
                      <Badge variant={s.tone}>{s.label}</Badge>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-500">
                      <CategoryChip type={j.job_type} />
                      <SizeBadge size={j.size} />
                      <HouseTag show={j.house_funded} />
                      <span>{TIME_MODE_LABELS[j.time_mode]}</span>
                      <span>{whenLabel(j)}</span>
                      <span className="ml-auto font-bold text-sky-300">{usd(j.price_cents)}</span>
                    </div>
                    <p className="text-xs text-zinc-500">
                      {role === "customer" ? (j.cleaner_username ? `Cleaner: ${j.cleaner_username}` : j.origin === "board" ? "Waiting for a cleaner" : "Awaiting reply") : `Customer: ${j.customer_username ?? ""}`}
                    </p>
                  </Card>
                </Link>
              </li>
            );
          })}
        </ul>
      ))}
    </div>
  );
}
