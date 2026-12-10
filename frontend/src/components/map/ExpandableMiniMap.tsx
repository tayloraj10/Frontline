"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import BodyPortal from "@/components/ui/BodyPortal";
import { ExpandIcon, mapIconBtn } from "./sponsorMapControls";

const MiniMapPreview = dynamic(() => import("./MiniMapPreview"), {
  ssr: false,
  loading: () => <div className="h-full w-full animate-pulse rounded-lg bg-zinc-800" />,
});

/** A small pin preview with the same full-screen expand control as the Earn and Fund maps. */
export default function ExpandableMiniMap({
  you,
  onMovePin,
  ...props
}: {
  lat: number;
  lng: number;
  styleId?: string;
  zoneCampaignId?: string;
  /** The viewer's own position, shown on the full-screen map to compare with the pin. */
  you?: { latitude: number; longitude: number } | null;
  /** Adds a button on the full-screen map that closes it and starts moving the pin. */
  onMovePin?: () => void;
}) {
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    if (!expanded) return;
    // Capture phase, so Escape closes only the map and not the sheet behind it.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopImmediatePropagation();
      setExpanded(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [expanded]);

  return (
    <div className="relative">
      <MiniMapPreview {...props} heightClassName="h-[160px]" />
      <button
        type="button"
        onClick={() => setExpanded(true)}
        title="Expand map"
        aria-label="Expand map"
        className={`${mapIconBtn} absolute left-2 top-2 z-10`}
      >
        <ExpandIcon open={false} />
      </button>
      {expanded && (
        <BodyPortal>
          {/* Covers the header and tab bar, like the Earn and Fund maps. */}
          <div className="fixed inset-0 z-[70] bg-black/90 px-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:p-8">
            <div className="relative h-full">
              <MiniMapPreview {...props} you={you} interactive heightClassName="h-full" />
              <div className="pointer-events-none absolute inset-x-3 bottom-3 z-10 flex flex-col items-center gap-2">
                {you && (
                  <p className="flex items-center gap-3 self-start rounded-full bg-zinc-900/90 px-3 py-1.5 text-xs font-medium text-zinc-200">
                    <span className="flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-full bg-blue-500" />
                      You
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
                      Cleanup pin
                    </span>
                  </p>
                )}
                {onMovePin && (
                  <button
                    type="button"
                    onClick={() => {
                      setExpanded(false);
                      onMovePin();
                    }}
                    className="pointer-events-auto flex min-h-12 w-full max-w-sm items-center justify-center gap-2 rounded-2xl bg-emerald-500 px-4 text-sm font-bold text-zinc-950 shadow-lg hover:bg-emerald-400 active:scale-[0.98] transition-[background-color,transform] duration-150 touch-manipulation"
                  >
                    📍 Move the pin
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => setExpanded(false)}
                title="Close expanded map"
                aria-label="Close expanded map"
                className={`${mapIconBtn} absolute left-3 top-3 z-10`}
              >
                <ExpandIcon open />
              </button>
            </div>
          </div>
        </BodyPortal>
      )}
    </div>
  );
}
