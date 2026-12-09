"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CreditCard } from "lucide-react";
import Button from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { mk } from "@/lib/marketplace";
import { startCardSetup } from "./AddCardPrompt";

export type CardStatus = { configured?: boolean; has_card: boolean; brand?: string; last4?: string };

function methodLabel(brand: string, last4?: string) {
  // Stripe reports a bank account added through Link as a card of brand "link" with a placeholder 0000.
  if (brand === "link") return "Saved with Link";
  const name = brand === "amex" ? "Amex" : brand.charAt(0).toUpperCase() + brand.slice(1);
  return `${name} ending ${last4}`;
}

/** The saved Hire payment method with Change and Remove. Hidden when there is none (AddCardPrompt covers that). */
export default function CardOnFile({ card, returnPath, className = "" }: { card: CardStatus; returnPath: string; className?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState<"change" | "remove" | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!card.has_card || !card.brand) return null;

  async function change() {
    setBusy("change");
    setError(null);
    try {
      await startCardSetup(returnPath);
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  }

  async function remove() {
    setBusy("remove");
    setError(null);
    try {
      await mk("/payments/card", { method: "DELETE" });
      setConfirming(false);
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card className={`space-y-3 ${className}`}>
      <div className="flex items-center gap-3">
        <CreditCard className="h-5 w-5 shrink-0 text-emerald-300" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold text-zinc-100">
            {methodLabel(card.brand, card.last4)}
          </p>
          <p className="text-xs text-zinc-400">Charged when a cleaner takes one of your jobs.</p>
        </div>
      </div>
      {confirming ? (
        <div className="space-y-2">
          <p className="text-sm text-zinc-300">
            Remove this payment method? Jobs already taken are not affected. Your open jobs stay hidden from cleaners until you
            add one again.
          </p>
          <div className="flex gap-2">
            <Button variant="destructive" loading={busy === "remove"} onClick={remove}>
              Remove it
            </Button>
            <Button variant="ghost" disabled={busy !== null} onClick={() => setConfirming(false)}>
              Keep it
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex gap-2">
          <Button variant="secondary" loading={busy === "change"} disabled={busy !== null} onClick={change}>
            Change
          </Button>
          <Button variant="ghost" disabled={busy !== null} onClick={() => setConfirming(true)}>
            Remove
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-300">
          {error}
        </p>
      )}
    </Card>
  );
}
