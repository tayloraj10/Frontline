"use client";

import { useState } from "react";
import { ContactFields, type ContactValues } from "./ContactFields";
import Spinner from "@/components/ui/Spinner";
import { cn } from "@/lib/cn";
import type { ContactPrefs, ContactPrefsUpdate } from "@/lib/contactPrefs";

export type ContactStep = "markets" | "phone";

/** The optional questions this person hasn't answered or been asked yet. */
export function missingContactSteps(prefs: ContactPrefs): ContactStep[] {
  if (prefs.contact_prompted) return [];
  const steps: ContactStep[] = [];
  if (prefs.markets.length > 0 && prefs.market_ids.length === 0) steps.push("markets");
  if (!prefs.phone) steps.push("phone");
  return steps;
}

const TITLE: Record<ContactStep, string> = {
  markets: "Which cities are you interested in?",
  phone: "Stay in the loop",
};

/** One optional question per screen. Skipping drops only that answer. */
export default function ContactSteps({
  prefs,
  steps,
  base,
  loading,
  error,
  onDone,
}: {
  prefs: ContactPrefs;
  steps: ContactStep[];
  base: ContactPrefsUpdate;
  loading: boolean;
  error: string | null;
  onDone: (update: ContactPrefsUpdate) => void;
}) {
  const [index, setIndex] = useState(0);
  const [contact, setContact] = useState<ContactValues>({
    phone: prefs.phone ?? "",
    marketIds: prefs.market_ids,
  });
  const step = steps[index];

  function advance(skipped: boolean) {
    let values = contact;
    if (skipped) {
      values =
        step === "markets"
          ? { ...contact, marketIds: prefs.market_ids }
          : { ...contact, phone: prefs.phone ?? "" };
      setContact(values);
    }
    if (index < steps.length - 1) {
      setIndex(index + 1);
      return;
    }
    onDone({
      ...base,
      ...(values.phone.trim() ? { phone: values.phone } : {}),
      market_ids: values.marketIds,
      prompted: true,
    });
  }

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-zinc-950/95 backdrop-blur-sm px-6 py-10">
      <div className="w-full max-w-sm max-h-full overflow-y-auto space-y-5 bg-zinc-900 rounded-[20px] p-6 shadow-elevation-4">
        <div className="space-y-2 text-center">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
            Optional{steps.length > 1 && ` · ${index + 1} of ${steps.length}`}
          </p>
          <h1 className="font-display font-extrabold text-xl text-zinc-100">{TITLE[step]}</h1>
          <p className="text-zinc-400 text-sm leading-relaxed">
            You can change this any time in account settings.
          </p>
        </div>

        <ContactFields only={step} value={contact} markets={prefs.markets} onChange={setContact} />

        {error && <p className="text-red-400 text-sm text-center">{error}</p>}

        <div className="space-y-2">
          <button
            onClick={() => advance(false)}
            disabled={loading}
            className="w-full inline-flex items-center justify-center gap-2 py-4 bg-zinc-100 hover:bg-white active:bg-white active:scale-[0.98] disabled:opacity-50 text-zinc-900 font-bold text-base rounded-full transition-[background-color,transform] duration-150 touch-manipulation"
          >
            {loading && <Spinner />}
            {loading ? "Saving…" : "Save and continue"}
          </button>
          <button
            onClick={() => advance(true)}
            disabled={loading}
            className={cn(
              "w-full bg-zinc-800 hover:bg-zinc-700 active:bg-zinc-700 active:scale-[0.98] disabled:opacity-50 text-zinc-200 rounded-full transition-[background-color,transform] duration-150 touch-manipulation",
              // The phone number matters least, so Skip gets the same size as Save.
              step === "phone" ? "py-4 font-bold text-base" : "py-3 font-semibold text-sm"
            )}
          >
            Skip
          </button>
        </div>
      </div>
    </div>
  );
}
