"use client";

import { useState } from "react";
import { CreditCard } from "lucide-react";
import Button from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { mk } from "@/lib/marketplace";
import { inNativeApp } from "@/lib/nativeApp";

/** Sends the person to Stripe's hosted page to save a payment method. Adding a new one also replaces the old one. */
export async function startCardSetup(returnPath: string) {
  const { url } = await mk<{ url: string }>("/payments/card/setup", {
    method: "POST",
    body: { return_path: returnPath, from_app: inNativeApp() },
  });
  window.location.href = url;
}

/** Shown on Fund and the post job page when there is no saved payment method. Stripe hosts the entry. */
export default function AddCardPrompt({
  returnPath,
  note,
  className = "",
}: {
  returnPath: string;
  note?: string;
  className?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    setBusy(true);
    setError(null);
    try {
      await startCardSetup(returnPath);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <Card className={`space-y-3 ${className}`}>
      <div className="flex items-center gap-2">
        <CreditCard className="h-5 w-5 text-emerald-300" aria-hidden="true" />
        <p className="font-bold text-zinc-100">Add a payment method</p>
      </div>
      <p className="text-sm text-zinc-400">
        Add a card or bank account. Posting is free: you are charged only when a cleaner takes the job, and the money is
        held until you confirm the work. Cancel before the work starts for a full refund.
      </p>
      {note && <p className="text-sm text-zinc-400">{note}</p>}
      {error && (
        <p role="alert" className="text-sm text-red-300">
          {error}
        </p>
      )}
      <Button loading={busy} onClick={start}>
        Add payment method
      </Button>
    </Card>
  );
}
