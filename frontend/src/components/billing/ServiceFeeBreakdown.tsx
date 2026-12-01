"use client";

import { useEffect, useState } from "react";
import { Card } from "@/components/ui/Card";
import { usd } from "@/lib/sponsorshipPools";
import ServiceFeeInfo from "./ServiceFeeInfo";

/** Same default and rounding as Hire jobs (game setting marketplace_platform_fee_percent). */
export const DEFAULT_FEE_PERCENT = 5.5;

export const serviceFeeCents = (amountCents: number, feePercent: number) =>
  Math.round((amountCents * feePercent) / 100);

/** Same default as game_settings.min_payment_cents: floor for a place or group sponsorship. */
export const DEFAULT_MIN_PAYMENT_CENTS = 1500;

/** Same default as game_settings.max_payment_cents: ceiling on any single payment. */
export const DEFAULT_MAX_PAYMENT_CENTS = 1_000_000;

interface FeeInfo {
  feePercent: number;
  minCents: number;
  maxCents: number;
}

let cached: FeeInfo | null = null;

/** Service fee percent, the sponsorship floor (min_payment_cents) and the payment ceiling (max_payment_cents),
 * fetched once per page load. */
function useFeeInfo(): FeeInfo {
  const [info, setInfo] = useState<FeeInfo>(
    cached ?? { feePercent: DEFAULT_FEE_PERCENT, minCents: DEFAULT_MIN_PAYMENT_CENTS, maxCents: DEFAULT_MAX_PAYMENT_CENTS },
  );
  useEffect(() => {
    if (cached != null) return;
    let live = true;
    fetch("/api/sponsored/fee", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (json && typeof json.fee_percent === "number") {
          const next: FeeInfo = {
            feePercent: json.fee_percent,
            minCents: typeof json.min_cents === "number" ? json.min_cents : DEFAULT_MIN_PAYMENT_CENTS,
            maxCents: typeof json.max_cents === "number" ? json.max_cents : DEFAULT_MAX_PAYMENT_CENTS,
          };
          cached = next;
          if (live) setInfo(next);
        }
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  return info;
}

/** Service fee percent added on top of sponsorships, Add money top-ups and pool contributions. */
export function useServiceFee(): number {
  return useFeeInfo().feePercent;
}

/** Minimum for a place or group sponsorship, in cents (admin setting min_payment_cents). */
export function useMinPaymentCents(): number {
  return useFeeInfo().minCents;
}

/** Ceiling on any single payment, in cents (admin setting max_payment_cents). Only shown once someone types more. */
export function useMaxPaymentCents(): number {
  return useFeeInfo().maxCents;
}

/** "The maximum is $10,000." for an amount over the ceiling. */
export function maxPaymentMessage(maxCents: number): string {
  return `The maximum is $${(maxCents / 100).toLocaleString("en-US", { maximumFractionDigits: 0 })}.`;
}

/** "Goes to cleanups / Service fee / You pay", styled like the Hire job form. */
export default function ServiceFeeBreakdown({
  amountCents,
  feePercent,
  label = "Goes to cleanups",
  note,
  className,
}: {
  amountCents: number;
  feePercent: number;
  label?: string;
  note?: string;
  className?: string;
}) {
  if (amountCents <= 0) return null;
  const fee = serviceFeeCents(amountCents, feePercent);
  return (
    <Card padding="sm" className={`space-y-1.5 text-sm ${className ?? ""}`}>
      <div className="flex justify-between text-zinc-300">
        <span>{label}</span>
        <span>{usd(amountCents)}</span>
      </div>
      <div className="flex justify-between text-zinc-400">
        <span>Service fee ({feePercent}%)</span>
        <span>{usd(fee)}</span>
      </div>
      <div className="flex justify-between border-t border-zinc-800 pt-1.5 font-bold text-zinc-100">
        <span>You pay</span>
        <span>{usd(amountCents + fee)}</span>
      </div>
      {note && <p className="pt-1 text-xs text-zinc-500">{note}</p>}
      <ServiceFeeInfo />
    </Card>
  );
}
