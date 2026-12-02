import maplibregl from "maplibre-gl";
import { createPortal } from "react-dom";

/**
 * Close button for an expanded (full-screen) map. Portaled to <body> so a parent stacking context
 * or the sticky app header can never cover it, and offset by the safe-area inset for notched phones.
 */
export function ExpandedCloseButton({ onClose }: { onClose: () => void }) {
  if (typeof document === "undefined") return null;
  return createPortal(
    <button
      type="button"
      onClick={onClose}
      aria-label="Close expanded map"
      title="Close expanded map"
      style={{ top: "calc(max(env(safe-area-inset-top, 0px), var(--top-header-h, 0px)) + 1.5rem)" }}
      className={`${mapIconBtn} fixed left-6 z-[100] shadow-elevation-3`}
    >
      <ExpandIcon open />
    </button>,
    document.body,
  );
}

/** Round-rect map button used by every sponsorship map, so the controls look identical. */
export const mapIconBtn =
  "flex h-10 w-10 items-center justify-center rounded-md bg-black/60 text-white transition-[background-color,transform] duration-150 hover:bg-black/80 active:scale-[0.92] disabled:opacity-40 touch-manipulation";

export const ExpandIcon = ({ open }: { open: boolean }) => (
  <svg
    width={18}
    height={18}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={2}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden
  >
    {open ? <path d="M6 6l12 12M18 6 6 18" /> : <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />}
  </svg>
);

/** The standard "find me" control, identical on every sponsorship map. */
export const newGeolocateControl = () =>
  new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: false });
