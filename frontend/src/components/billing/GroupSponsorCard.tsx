"use client";

import { checkoutReturnUrl } from "@/lib/billingReturn";
import Link from "next/link";
import { useState } from "react";
import Button from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { ChoiceChips, Field, Note, TextArea, TextInput } from "@/components/ui/fields";
import ServiceFeeBreakdown, {
  maxPaymentMessage,
  useMaxPaymentCents,
  useMinPaymentCents,
  useServiceFee,
} from "@/components/billing/ServiceFeeBreakdown";

const PRESETS = ["15", "25", "50", "100", "custom"] as const;
type Preset = (typeof PRESETS)[number];

function extractErrorMessage(err: unknown, fallback: string): string {
  if (!(err instanceof Error)) return fallback;
  try {
    const parsed = JSON.parse(err.message);
    if (parsed && typeof parsed.detail === "string") return parsed.detail;
  } catch {
    // not JSON
  }
  return err.message || fallback;
}

/**
 * Public "Support this group" card, shown on the page of a Plus group that opted in to
 * direct sponsors. Checkout creates a group_support sponsorship; the payment goes straight
 * to the group's Stripe account, with no review step. Admins can see it in the Sponsorships list.
 */
export default function GroupSponsorCard({
  groupId,
  groupName,
  groupSlug,
  pitch,
  userId,
}: {
  groupId: string;
  groupName: string;
  groupSlug: string;
  pitch: string | null;
  userId: string | null;
}) {
  const [preset, setPreset] = useState<Preset>("25");
  const [custom, setCustom] = useState("");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dollars = preset === "custom" ? parseFloat(custom) : parseFloat(preset);
  const feePercent = useServiceFee();
  const minDollars = useMinPaymentCents() / 100;
  const maxCents = useMaxPaymentCents();
  const overMax = Number.isFinite(dollars) && Math.round(dollars * 100) > maxCents;
  const valid = Number.isFinite(dollars) && dollars >= minDollars && !overMax;
  const rangeError = overMax ? maxPaymentMessage(maxCents) : `The minimum is $${minDollars}.`;

  const support = async () => {
    if (!userId) return;
    if (!valid) {
      setError(rangeError);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/sponsorships", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sponsor_type: "user",
          sponsor_user_id: userId,
          target_type: "group",
          model: "group_support",
          target_group_id: groupId,
          amount_cents: Math.round(dollars * 100),
          message: message.trim() || null,
          success_url: checkoutReturnUrl("success"),
          cancel_url: checkoutReturnUrl("cancelled"),
        }),
      });
      if (!res.ok) throw new Error(await res.text());
      const data = await res.json();
      window.location.assign(data.url);
    } catch (err) {
      setError(extractErrorMessage(err, "Could not start checkout."));
      setLoading(false);
    }
  };

  return (
    <Card padding="lg" className="mb-6 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <h3 className="font-display text-lg font-extrabold tracking-tight text-zinc-100">Support {groupName}</h3>
        <span className="shrink-0 text-[10px] font-extrabold uppercase tracking-widest text-amber-300">✦ Plus group</span>
      </div>
      <p className="text-sm text-zinc-300">
        {pitch?.trim() ||
          `${groupName} is open to sponsors. Your gift goes to the group to fund its cleanups, supplies and events.`}
      </p>
      {!userId ? (
        <Link
          href={`/login?next=/groups/${groupSlug}`}
          className="inline-flex rounded-full bg-emerald-400 px-5 py-2.5 text-sm font-bold text-emerald-950 hover:bg-emerald-300"
        >
          Sign in to support this group
        </Link>
      ) : (
        <>
          <ChoiceChips
            value={preset}
            onChange={setPreset}
            options={PRESETS.map((p) => ({ value: p, label: p === "custom" ? "Other" : `$${p}` }))}
          />
          {preset === "custom" && (
            <Field label="Amount (USD)" error={custom && !valid ? rangeError : null}>
              <TextInput
                type="number"
                inputMode="decimal"
                min={minDollars}
                step="1"
                placeholder="40"
                value={custom}
                onChange={(e) => setCustom(e.target.value)}
              />
            </Field>
          )}
          <Field label="Message" optional hint="Shown to the group's admins and Frontline with your gift.">
            <TextArea rows={2} maxLength={280} value={message} onChange={(e) => setMessage(e.target.value)} />
          </Field>
          {valid && (
            <ServiceFeeBreakdown amountCents={Math.round(dollars * 100)} feePercent={feePercent} label={`Goes to ${groupName}`} />
          )}
          <Button className="w-full sm:w-auto" loading={loading} onClick={support}>
            {valid ? `Support with $${dollars % 1 === 0 ? dollars : dollars.toFixed(2)}` : "Support this group"}
          </Button>
          <p className="text-xs text-zinc-500">
            The service fee is added on top, so the full amount goes to {groupName}. Your payment goes straight to the
            group&apos;s account and is final.
          </p>
        </>
      )}
      {error && <Note tone="warn">{error}</Note>}
    </Card>
  );
}
