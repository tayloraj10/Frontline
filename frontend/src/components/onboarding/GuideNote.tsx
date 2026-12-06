import type { ReactNode } from "react";

/** The outline a checklist guide puts around a control. */
export const GUIDE_OUTLINE = "outline outline-2 outline-offset-2 outline-emerald-400";

/** The green note that goes with it. */
export default function GuideNote({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="max-w-64 rounded-2xl bg-emerald-400 px-3 py-2 text-xs font-bold text-emerald-950 shadow-elevation-3">
      {children}
    </p>
  );
}
