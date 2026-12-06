"use client";

import { useEffect, useRef } from "react";
import { motion, useMotionValue, animate as animateValue, type PanInfo } from "framer-motion";

interface BottomSheetProps {
  /** Whether the sheet is shown at all. When false, the sheet is fully hidden off-screen. */
  open: boolean;
  /** Called when the user taps the handle or drags the sheet down far enough (a dismiss request). */
  onClose?: () => void;
  /** CSS height of the sheet. Default "75dvh". */
  expandedHeight?: string;
  /** Rendered above the drag handle divider, e.g. a title. Optional. */
  header?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

const DISMISS_DISTANCE = 80;
const DISMISS_VELOCITY = 500;
const SPRING = { type: "spring", stiffness: 420, damping: 42 } as const;

/**
 * Bottom sheet with drag-to-dismiss physics via framer-motion. It is either
 * fully open or hidden: drag it down (or tap the handle) to close it.
 */
export default function BottomSheet({
  open,
  onClose,
  expandedHeight = "75dvh",
  header,
  children,
  className = "",
}: BottomSheetProps) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const y = useMotionValue(0);

  // Slides the sheet in and out when `open` changes.
  useEffect(() => {
    const el = sheetRef.current;
    if (!el) return;
    const target = open ? 0 : el.offsetHeight + 40;
    const controls = animateValue(y, target, SPRING);
    return () => controls.stop();
  }, [open, expandedHeight, y]);

  function handleDragEnd(_event: unknown, info: PanInfo) {
    if (onClose && (y.get() > DISMISS_DISTANCE || info.velocity.y > DISMISS_VELOCITY)) {
      onClose();
      return;
    }
    animateValue(y, 0, SPRING);
  }

  return (
    <motion.div
      ref={sheetRef}
      drag={open ? "y" : false}
      dragElastic={0.15}
      dragMomentum={false}
      onDragEnd={handleDragEnd}
      dragConstraints={{ top: 0, bottom: 0 }}
      style={{ y, height: expandedHeight }}
      className={`fixed inset-x-0 bottom-0 z-40 rounded-t-2xl border-t border-zinc-800 bg-zinc-900 shadow-elevation-4 pb-safe flex flex-col touch-none ${
        open ? "" : "pointer-events-none"
      } ${className}`}
      aria-hidden={!open}
    >
      <div className="shrink-0 flex flex-col items-center pt-2 pb-1 cursor-grab active:cursor-grabbing">
        <button
          type="button"
          aria-label="Close sheet"
          onClick={() => onClose?.()}
          className="w-10 h-1.5 rounded-full bg-zinc-700 active:bg-zinc-600 transition-colors"
        />
        {header && <div className="w-full px-4 pt-2">{header}</div>}
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto px-4 pb-[calc(var(--bottom-nav-h,0px)+1rem)]">{children}</div>
    </motion.div>
  );
}
