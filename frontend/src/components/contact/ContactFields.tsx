"use client";

import { Field, TextInput } from "@/components/ui/fields";
import { cn } from "@/lib/cn";

const CHECK_ROW = "flex items-start gap-3 min-h-11 py-1 text-left cursor-pointer touch-manipulation";
const CHECK_BOX = "mt-0.5 h-5 w-5 shrink-0 accent-emerald-600";

export function MarketingEmailsCheckbox({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className={CHECK_ROW}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className={CHECK_BOX} />
      <span>
        <span className="block text-sm font-semibold text-zinc-200">Partnership and marketing emails</span>
        <span className="block text-xs text-zinc-500 leading-snug">
          News about new partners, events and opportunities. Turn it off any time.
        </span>
      </span>
    </label>
  );
}

export type ContactValues = { phone: string; marketIds: string[] };

export function ContactFields({
  value,
  markets,
  onChange,
  only,
}: {
  value: ContactValues;
  markets: { id: string; name: string }[];
  onChange: (v: ContactValues) => void;
  /** Show one of the two on its own, for a step that asks a single thing. */
  only?: "markets" | "phone";
}) {
  function toggleMarket(id: string) {
    const marketIds = value.marketIds.includes(id)
      ? value.marketIds.filter((m) => m !== id)
      : [...value.marketIds, id];
    onChange({ ...value, marketIds });
  }

  return (
    <div className="space-y-4 text-left">
      {only !== "phone" && markets.length > 0 && (
        <div className="space-y-2">
          <p className="flex items-baseline justify-between gap-2">
            <span className="text-sm font-semibold text-zinc-200">Cities you&apos;re interested in</span>
            <span className="text-[11px] text-zinc-500">Optional</span>
          </p>
          <p className="text-xs text-zinc-500 leading-snug">We&apos;ll use this in the future to send you news about what&apos;s happening there.</p>
          <div className="flex flex-wrap gap-2">
            {markets.map((m) => {
              const on = value.marketIds.includes(m.id);
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => toggleMarket(m.id)}
                  aria-pressed={on}
                  className={cn(
                    "min-h-11 px-4 rounded-full border text-sm font-semibold active:scale-[0.96] transition-[background-color,color,transform] duration-150 touch-manipulation",
                    on
                      ? "bg-emerald-400 border-emerald-400 text-emerald-950"
                      : "bg-transparent border-zinc-600 text-zinc-300 hover:bg-zinc-800"
                  )}
                >
                  <span aria-hidden className="mr-1.5">{on ? "✓" : "+"}</span>
                  {m.name}
                </button>
              );
            })}
          </div>
        </div>
      )}
      {only !== "markets" && (
        <>
          <Field label="Phone number" optional>
            <TextInput
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              maxLength={40}
              placeholder="(212) 555-0123"
              value={value.phone}
              onChange={(e) => onChange({ ...value, phone: e.target.value })}
            />
          </Field>
          <p className="text-xs text-zinc-400 leading-relaxed">
            We don&apos;t send texts today. If we add text notifications later, this lets you get them by text
            instead of email.
          </p>
        </>
      )}
    </div>
  );
}
