"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Button from "@/components/ui/Button";
import { Field, Note, TextInput } from "@/components/ui/fields";
import LoginPrompt from "@/components/ui/LoginPrompt";
import { usd, type SponsorshipPool } from "@/lib/sponsorshipPools";
import ServiceFeeBreakdown, { useServiceFee } from "@/components/billing/ServiceFeeBreakdown";
import { useHouseFunding } from "@/lib/useHouseFunding";

const PRESETS = [500, 1000, 2500, 5000];

async function readError(res: Response, fallback: string) {
  const data = await res.json().catch(() => null);
  return typeof data?.detail === "string" ? data.detail : fallback;
}

/** Contribute (Stripe Checkout) and cancel for one pool. Sharing lives in the page header. */
export default function PoolActions({ pool, loggedIn = true }: { pool: SponsorshipPool; loggedIn?: boolean }) {
  const router = useRouter();
  const [cents, setCents] = useState(1000);
  const [custom, setCustom] = useState("");
  const [busy, setBusy] = useState<"pay" | "cancel" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const houseAllowed = useHouseFunding();
  const [houseFunded, setHouseFunded] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const remaining = pool.goal_cents - pool.raised_cents;
  const base = `/api/sponsorship-pools/${pool.id}`;
  const feePercent = useServiceFee();
  // The server caps a contribution at what is still needed, so the breakdown does too.
  const entered = custom ? Math.round(parseFloat(custom) * 100) || 0 : cents;
  const counted = Math.max(0, Math.min(entered, remaining));

  const pay = async () => {
    const amount = custom ? Math.round(parseFloat(custom) * 100) : cents;
    if (!amount || amount < 500) return setError("The minimum contribution is $5.");
    setBusy("pay");
    setError(null);
    try {
      const res = await fetch(`${base}/contribute`, {
        method: "POST",
        body: JSON.stringify({
          amount_cents: amount,
          house_funded: houseAllowed && houseFunded,
          success_url: `${window.location.origin}/fund/pools/${pool.id}?paid=1`,
          cancel_url: window.location.href,
        }),
      });
      if (!res.ok) throw new Error(await readError(res, "Could not start checkout."));
      window.location.assign((await res.json()).url);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start checkout.");
      setBusy(null);
    }
  };

  const cancel = async () => {
    setBusy("cancel");
    setError(null);
    const res = await fetch(`${base}/cancel`, { method: "POST" });
    if (!res.ok) setError(await readError(res, "Could not cancel the pool."));
    setBusy(null);
    setConfirmCancel(false);
    router.refresh();
  };

  if (pool.status !== "open") return null;
  if (!loggedIn) return <LoginPrompt action="chip in to this pool" />;
  return (
    <div className="space-y-4">
      {pool.my_contribution_cents ? (
        <Note tone="good">You have put in {usd(pool.my_contribution_cents)}. You can add more.</Note>
      ) : null}
      <Field label="Add to the pool" hint={`${usd(remaining)} still needed. Held by Frontline until the goal is met.`}>
        <div className="flex flex-wrap gap-2">
          {PRESETS.filter((p) => p <= remaining).map((p) => {
            const on = !custom && cents === p;
            return (
              <button
                key={p}
                type="button"
                aria-pressed={on}
                onClick={() => {
                  setCents(p);
                  setCustom("");
                }}
                className={`min-h-11 rounded-full px-4 text-sm font-bold touch-manipulation active:scale-[0.97] ${
                  on ? "bg-emerald-400 text-emerald-950" : "bg-zinc-800 text-zinc-100"
                }`}
              >
                {usd(p)}
              </button>
            );
          })}
        </div>
      </Field>
      <Field label="Or enter an amount">
        <TextInput
          inputMode="decimal"
          placeholder="Other amount in dollars"
          value={custom}
          onChange={(e) => setCustom(e.target.value.replace(/[^0-9.]/g, ""))}
        />
      </Field>
      {houseAllowed && (
        <label className="flex items-start gap-2 rounded-xl bg-violet-500/10 p-3 text-xs text-violet-100 ring-1 ring-inset ring-violet-400/20">
          <input type="checkbox" className="mt-0.5 h-4 w-4 accent-violet-400" checked={houseFunded} onChange={(e) => setHouseFunded(e.target.checked)} />
          <span>Fund from the Frontline balance. No card, no service fee. Paid from the Stripe balance.</span>
        </label>
      )}
      {!(houseAllowed && houseFunded) && (
      <ServiceFeeBreakdown
        amountCents={counted}
        feePercent={feePercent}
        label="Goes toward the goal"
        note="The service fee is added on top. If the goal is not met, you get everything back, fee included."
      />
      )}
      {error && <Note tone="warn">{error}</Note>}
      <Button className="w-full" loading={busy === "pay"} onClick={pay}>
        Chip in
      </Button>
      {pool.is_creator &&
        (confirmCancel ? (
          <div className="space-y-2">
            <Note tone="warn">Cancelling refunds everyone who has chipped in.</Note>
            <Button variant="destructive" className="w-full" loading={busy === "cancel"} onClick={cancel}>
              Yes, cancel and refund
            </Button>
            <Button variant="ghost" className="w-full" disabled={busy === "cancel"} onClick={() => setConfirmCancel(false)}>
              Keep the pool
            </Button>
          </div>
        ) : (
          <Button variant="ghost" className="w-full" onClick={() => setConfirmCancel(true)}>
            Cancel this pool
          </Button>
        ))}
    </div>
  );
}
