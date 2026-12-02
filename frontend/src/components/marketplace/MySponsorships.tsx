"use client";

import Link from "next/link";
import Badge from "@/components/ui/Badge";
import HouseTag from "@/components/ui/HouseTag";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/PageShell";
import { usd } from "@/lib/marketplace";

export interface MySponsorship {
  id: string;
  model: string;
  status: string;
  amount_cents: number;
  remaining_cents: number;
  refunded_cents: number;
  created_at: string;
  site_label: string | null;
  area_name: string | null;
  target_group_name: string | null;
  is_topup: boolean;
  topup_of: string | null;
  house_funded?: boolean;
}

type Tone = "success" | "pending" | "error" | "info" | "neutral";

function describe(s: MySponsorship): { title: string; kind: string; href: string | null } {
  if (s.model === "group_support") return { title: s.target_group_name ?? "A group", kind: "Gift to a group", href: null };
  if (s.model === "general") return { title: "Frontline fund", kind: "Donation", href: null };
  const place = s.model === "group_area" ? (s.area_name ?? "Sponsored area") : (s.site_label ?? "Sponsored site");
  const base = s.model === "group_area" ? "areas" : "sites";
  const href = `/earn/${base}/${s.is_topup && s.topup_of ? s.topup_of : s.id}`;
  return { title: place, kind: s.is_topup ? "Added money" : s.model === "group_area" ? "Group area" : "Site", href };
}

function statusOf(s: MySponsorship): { label: string; tone: Tone } {
  if (s.model === "group_support" && s.status === "released") return { label: "Paid to group", tone: "success" };
  switch (s.status) {
    case "funded":
      return { label: s.model === "general" ? "Received" : "Live", tone: "success" };
    case "exhausted":
      return { label: "Fully used", tone: "info" };
    case "released":
      return { label: "Closed", tone: "neutral" };
    case "closing":
      return { label: "Closing", tone: "pending" };
    case "cancelled":
    case "refunded":
      return { label: s.refunded_cents > 0 ? "Refunded" : "Cancelled", tone: "neutral" };
    default:
      return { label: s.status.replace("_", " "), tone: "neutral" };
  }
}

/** The sponsor's view of everything they paid for, with status, what is left and what came back. */
export default function MySponsorships({ items }: { items: MySponsorship[] }) {
  if (items.length === 0)
    return <EmptyState title="Nothing here yet" body="Sponsor a site, an area or a group and it shows up here." />;
  const live = items.filter((s) => (s.model === "site" || s.model === "group_area") && s.status === "funded");
  const given = items.reduce((n, s) => n + Math.max(s.amount_cents - s.refunded_cents, 0), 0);
  return (
    <>
    <div className="mb-4 grid grid-cols-2 gap-3">
      <Card className="space-y-0.5">
        <p className="text-xs text-zinc-500">Total sponsored</p>
        <p className="text-xl font-bold text-emerald-300">{usd(given)}</p>
        <p className="text-xs text-zinc-500">
          {items.length} sponsorship{items.length === 1 ? "" : "s"}
        </p>
      </Card>
      <Card className="space-y-0.5">
        <p className="text-xs text-zinc-500">Still available</p>
        <p className="text-xl font-bold text-zinc-100">{usd(live.reduce((n, s) => n + s.remaining_cents, 0))}</p>
        <p className="text-xs text-zinc-500">
          {live.length} live site{live.length === 1 ? "" : "s"} or area{live.length === 1 ? "" : "s"}
        </p>
      </Card>
    </div>
    <ul className="space-y-3">
      {items.map((s) => {
        const d = describe(s);
        const st = statusOf(s);
        const showLeft = (s.model === "site" || s.model === "group_area") && s.status === "funded";
        const card = (
          <Card interactive={!!d.href} className="space-y-2">
            <div className="flex items-start justify-between gap-3">
              <p className="min-w-0 font-bold text-zinc-100">{d.title}</p>
              <Badge variant={st.tone}>{st.label}</Badge>
            </div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-500">
              <span>{d.kind}</span>
              <span>{new Date(s.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</span>
              <HouseTag show={s.house_funded} />
              <span className="ml-auto font-bold text-emerald-300">{usd(s.amount_cents)}</span>
            </div>
            {(showLeft || s.refunded_cents > 0) && (
              <p className="text-xs text-zinc-500">
                {showLeft && `${usd(s.remaining_cents)} left`}
                {showLeft && s.refunded_cents > 0 && " · "}
                {s.refunded_cents > 0 && `${usd(s.refunded_cents)} refunded`}
              </p>
            )}
          </Card>
        );
        return <li key={s.id}>{d.href ? <Link href={d.href}>{card}</Link> : card}</li>;
      })}
    </ul>
    </>
  );
}
