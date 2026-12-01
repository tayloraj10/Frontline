"use client";

import { useEffect, useState } from "react";
import Badge from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { usd } from "@/lib/marketplace";

type EventEarning = {
  id: string;
  label: string;
  amount_cents: number | null;
  status: string;
  created_at: string;
  event_at: string | null;
  paid_out_at: string | null;
  reject_reason: string | null;
};
type Gift = { id: string; amount_cents: number; message: string | null; created_at: string; giver: string };
type Earnings = { events: EventEarning[]; gifts: Gift[]; received_cents: number; pending_cents: number };

const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

function statusOf(s: string): { label: string; tone: "success" | "pending" | "error" } {
  if (s === "upcoming") return { label: "Awaiting results", tone: "pending" };
  if (s === "paid_out") return { label: "Paid", tone: "success" };
  if (s === "approved") return { label: "Approved", tone: "success" };
  if (s === "rejected") return { label: "Not approved", tone: "error" };
  return { label: "In review", tone: "pending" };
}

/** Admin-only history of money the group received: sponsored event earnings and direct gifts. */
export default function GroupSponsoredEarnings({ groupId }: { groupId: string }) {
  const [d, setD] = useState<Earnings | null>(null);

  useEffect(() => {
    fetch(`/api/sponsored/groups/${groupId}/earnings`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then(setD)
      .catch(() => {});
  }, [groupId]);

  if (!d || (d.events.length === 0 && d.gifts.length === 0)) return null;
  return (
    <div className="space-y-3">
      <h2 className="font-display text-base font-extrabold tracking-tight text-zinc-100">Sponsored earnings</h2>
      <div className="grid grid-cols-2 gap-3">
        <Card className="space-y-0.5">
          <p className="text-xs text-zinc-500">Total received</p>
          <p className="text-xl font-bold text-emerald-300">{usd(d.received_cents)}</p>
          <p className="text-xs text-zinc-500">Events and gifts</p>
        </Card>
        <Card className="space-y-0.5">
          <p className="text-xs text-zinc-500">Pending</p>
          <p className="text-xl font-bold text-zinc-100">{usd(d.pending_cents)}</p>
          <p className="text-xs text-zinc-500">Waiting on review or payout</p>
        </Card>
      </div>
      {d.events.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-bold text-zinc-300">Sponsored events</h3>
          <ul className="space-y-2">
            {d.events.map((e) => {
              const st = statusOf(e.status);
              return (
                <li key={e.id}>
                  <Card className="space-y-1">
                    <div className="flex items-start justify-between gap-3">
                      <p className="min-w-0 font-bold text-zinc-100">{e.label}</p>
                      <Badge variant={st.tone}>{st.label}</Badge>
                    </div>
                    <div className="flex items-center gap-2 text-xs text-zinc-500">
                      <span>{day(e.paid_out_at ?? e.event_at ?? e.created_at)}</span>
                      {e.amount_cents != null && <span className="ml-auto font-bold text-emerald-300">{usd(e.amount_cents)}</span>}
                    </div>
                    {e.status === "rejected" && e.reject_reason && <p className="text-xs text-zinc-500">{e.reject_reason}</p>}
                  </Card>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {d.gifts.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-bold text-zinc-300">Gifts to the group</h3>
          <ul className="space-y-2">
            {d.gifts.map((g) => (
              <li key={g.id}>
                <Card className="space-y-1">
                  <div className="flex items-start justify-between gap-3">
                    <p className="min-w-0 font-bold text-zinc-100">{g.giver}</p>
                    <span className="shrink-0 font-bold text-emerald-300">{usd(g.amount_cents)}</span>
                  </div>
                  <p className="text-xs text-zinc-500">{day(g.created_at)}</p>
                  {g.message && <p className="text-sm text-zinc-400">&quot;{g.message}&quot;</p>}
                </Card>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
