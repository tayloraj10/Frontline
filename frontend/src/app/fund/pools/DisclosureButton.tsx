"use client";

import type { ReactNode } from "react";

/** The one look for every show/hide toggle on the pool screens: bordered, full width, with a chevron. */
export default function DisclosureButton({
  open,
  onClick,
  children,
  className = "",
}: {
  open: boolean;
  onClick: () => void;
  children: ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={open}
      className={`flex min-h-11 w-full items-center justify-between gap-3 rounded-xl border border-zinc-700 bg-zinc-800 px-4 text-left text-sm font-bold text-zinc-100 hover:bg-zinc-700 touch-manipulation ${className}`}
    >
      <span>{children}</span>
      <span aria-hidden="true" className={`text-zinc-400 transition-transform ${open ? "rotate-180" : ""}`}>
        ▾
      </span>
    </button>
  );
}
