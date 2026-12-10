"use client";

import { useEffect, useRef, useState } from "react";

/** Event description that starts as the first paragraph, capped at a few lines. */
export default function EventDescription({ text }: { text: string }) {
  const [first, ...others] = text.trim().split(/\r?\n\s*\r?\n/);
  const [expanded, setExpanded] = useState(false);
  const [clipped, setClipped] = useState(false);
  const ref = useRef<HTMLParagraphElement>(null);

  // A single huge paragraph has no break to split on, so check whether the line cap cut it off.
  useEffect(() => {
    const el = ref.current;
    if (!el || expanded) return;
    const ro = new ResizeObserver(() => setClipped(el.scrollHeight > el.clientHeight + 1));
    ro.observe(el);
    return () => ro.disconnect();
  }, [expanded, text]);

  return (
    <div>
      <p
        ref={ref}
        className={`whitespace-pre-line text-sm leading-relaxed text-zinc-300 ${expanded ? "" : "line-clamp-5"}`}
      >
        {expanded ? text.trim() : first}
      </p>
      {(others.length > 0 || clipped) && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          className="min-h-9 text-sm font-semibold text-emerald-400 touch-manipulation hover:text-emerald-300"
        >
          {expanded ? "Show less" : "Read more"}
        </button>
      )}
    </div>
  );
}
