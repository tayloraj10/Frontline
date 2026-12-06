"use client";

import { Suspense, useEffect, useRef, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import GuideNote from "./GuideNote";

interface Props {
  /** Checklist item keys that point here, matched against `?guide=`. */
  guide: string | string[];
  note: string;
  /** Scroll to the top of the page instead of centering the target (for page-sized forms). */
  scrollTop?: boolean;
  children: ReactNode;
}

function Target({ guide, note, scrollTop, children }: Props) {
  const current = useSearchParams().get("guide");
  const active = current !== null && [guide].flat().includes(current);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!active) return;
    if (scrollTop) window.scrollTo({ top: 0, behavior: "smooth" });
    else ref.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [active, scrollTop]);

  if (!active) return children;
  return (
    <div ref={ref} className="flex flex-col gap-2">
      <GuideNote>{note}</GuideNote>
      {children && <div className="rounded-[20px] outline outline-2 outline-offset-2 outline-emerald-400">{children}</div>}
    </div>
  );
}

/** Outlines the control a checklist "Go" was pointing at, with a short note above it. */
export default function GuideTarget(props: Props) {
  return (
    <Suspense fallback={props.children}>
      <Target {...props} />
    </Suspense>
  );
}
