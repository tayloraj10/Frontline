"use client";

import { useEffect } from "react";
import BodyPortal from "@/components/ui/BodyPortal";
import { ExpandIcon, mapIconBtn } from "./sponsorMapControls";

// The one full screen map behavior for event maps, matching the earn map.

export function MapExpandButton({ expanded, onClick }: { expanded: boolean; onClick: () => void }) {
  const label = expanded ? "Close full screen map" : "Expand map";
  return (
    <button type="button" onClick={onClick} aria-label={label} title={label} className={mapIconBtn}>
      <ExpandIcon open={expanded} />
    </button>
  );
}

/** Children should be a second copy of the map at full height. */
export function FullScreenMap({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <BodyPortal>
      <div className="fixed inset-0 z-[60] bg-black/90 px-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:p-8">
        {children}
      </div>
    </BodyPortal>
  );
}
