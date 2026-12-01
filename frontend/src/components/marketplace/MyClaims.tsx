"use client";

import Link from "next/link";
import Badge from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/PageShell";
import { usd } from "@/lib/marketplace";

export interface MyClaim {
  claim_id: string;
  sponsorship_id: string;
  label: string | null;
  claim_status: string;
  claimed_at: string;
  allocation_status: string | null;
  amount_cents: number | null;
  paid_out_at: string | null;
  reject_reason: string | null;
}

type Tone = "success" | "pending" | "error" | "info" | "neutral";

function statusOf(c: MyClaim): { label: string; tone: Tone } {
  if (c.allocation_status === "paid_out") return { label: "Paid", tone: "success" };
  if (c.allocation_status === "approved") return { label: "Approved", tone: "success" };
  if (c.allocation_status === "rejected") return { label: "Not approved", tone: "error" };
  if (c.allocation_status === "pending_review") return { label: "In review", tone: "pending" };
  if (c.claim_status === "claimed" || c.claim_status === "in_progress") return { label: "In progress", tone: "info" };
  if (c.claim_status === "expired") return { label: "Expired", tone: "neutral" };
  if (c.claim_status === "released") return { label: "Released", tone: "neutral" };
  return { label: "Submitted", tone: "pending" };
}

/** The earner's history of sponsored sites they claimed, with what each paid. */
export default function MyClaims({ items }: { items: MyClaim[] }) {
  if (items.length === 0) return <EmptyState title="Nothing here yet" body="Sponsored sites you claim show up here." />;
  const sum = (f: (c: MyClaim) => boolean) => items.filter(f).reduce((n, c) => n + (c.amount_cents ?? 0), 0);
  const paid = items.filter((c) => c.allocation_status === "paid_out");
  const waiting = items.filter((c) => c.allocation_status === "pending_review" || c.allocation_status === "approved");
  return (
    <>
      <div className="mb-4 grid grid-cols-2 gap-3">
        <Card className="space-y-0.5">
          <p className="text-xs text-zinc-500">Total earned</p>
          <p className="text-xl font-bold text-emerald-300">{usd(sum((c) => c.allocation_status === "paid_out"))}</p>
          <p className="text-xs text-zinc-500">
            {paid.length} paid cleanup{paid.length === 1 ? "" : "s"}
          </p>
        </Card>
        <Card className="space-y-0.5">
          <p className="text-xs text-zinc-500">Pending</p>
          <p className="text-xl font-bold text-zinc-100">
            {usd(sum((c) => c.allocation_status === "pending_review" || c.allocation_status === "approved"))}
          </p>
          <p className="text-xs text-zinc-500">
            {waiting.length} cleanup{waiting.length === 1 ? "" : "s"} waiting
          </p>
        </Card>
      </div>
      <ul className="space-y-3">
        {items.map((c) => {
          const st = statusOf(c);
          return (
            <li key={c.claim_id}>
              <Link href={`/earn/sites/${c.sponsorship_id}`}>
                <Card interactive className="space-y-2">
                  <div className="flex items-start justify-between gap-3">
                    <p className="min-w-0 font-bold text-zinc-100">{c.label ?? "Sponsored site"}</p>
                    <Badge variant={st.tone}>{st.label}</Badge>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-500">
                    <span>{new Date(c.claimed_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</span>
                    {c.amount_cents != null && <span className="ml-auto font-bold text-emerald-300">{usd(c.amount_cents)}</span>}
                  </div>
                  {c.allocation_status === "rejected" && c.reject_reason && (
                    <p className="text-xs text-zinc-500">{c.reject_reason}</p>
                  )}
                </Card>
              </Link>
            </li>
          );
        })}
      </ul>
    </>
  );
}
