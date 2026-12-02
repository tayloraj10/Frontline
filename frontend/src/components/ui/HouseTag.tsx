"use client";

import { useEffect, useId, useRef, useState } from "react";
import { BadgeCheck } from "lucide-react";

/**
 * "Frontline funded" pill for jobs, sponsorships and pools paid from the Frontline balance.
 * Tap or hover for a short explanation (a native title does nothing on a phone). It often sits
 * inside a linked card, so taps are kept from triggering the card's navigation.
 */
export default function HouseTag({ show, cents }: { show?: boolean | null; cents?: number | null }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  const tipId = useId();

  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  if (!show) return null;
  const amount = cents
    ? ` ${(cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 })}`
    : "";

  return (
    <span
      ref={ref}
      className="relative inline-flex"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        aria-describedby={open ? tipId : undefined}
        aria-expanded={open}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOpen((o) => !o);
        }}
        className="inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-violet-500/25 to-fuchsia-500/25 px-2 py-0.5 text-xs font-semibold text-fuchsia-200 ring-1 ring-inset ring-fuchsia-400/40 shadow-[0_0_10px_-2px] shadow-fuchsia-500/40 transition hover:from-violet-500/35 hover:to-fuchsia-500/35 focus:outline-none focus-visible:ring-2 focus-visible:ring-fuchsia-300"
      >
        <BadgeCheck className="h-3.5 w-3.5 text-fuchsia-300" aria-hidden />
        Frontline funded{amount}
      </button>
      {open && (
        <span
          id={tipId}
          role="tooltip"
          className="absolute left-0 top-full z-30 mt-1.5 w-60 rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-left text-xs leading-snug shadow-xl"
        >
          <span className="block font-semibold text-zinc-100">Funded by the Frontline team</span>
          <span className="mt-0.5 block font-normal text-zinc-400">
            Frontline puts its own money behind cleanups to help more of them happen
            {cents ? `, ${amount.trim()} into this one so far` : ""}.
          </span>
        </span>
      )}
    </span>
  );
}
