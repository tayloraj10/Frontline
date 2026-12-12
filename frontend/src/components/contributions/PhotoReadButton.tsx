"use client";

import { Camera } from "lucide-react";
import Button from "@/components/ui/Button";
import type { VisionUsage } from "@/lib/photoAutofill";

// The button that reads a photo to fill in part of a form, with what's left of today's limit.
export default function PhotoReadButton({
  label,
  reading,
  done,
  error,
  usage,
  onClick,
}: {
  label: string;
  reading: boolean;
  /** The current photos have been read, so there is nothing to tap. */
  done: boolean;
  error: string | null;
  usage: VisionUsage | null;
  onClick: () => void;
}) {
  const blocked = usage?.blocked_message ?? (usage?.remaining === 0
    ? `You've used all ${usage.limit} photo reads for today. Please fill this in yourself.`
    : null);
  return (
    <div className="flex flex-col gap-1.5 text-center">
      {!done && (
        <Button variant="accent" loading={reading} disabled={Boolean(blocked)} onClick={onClick}>
          {!reading && <Camera className="h-4 w-4 shrink-0" aria-hidden="true" />}
          {reading ? "Reading your photo…" : label}
        </Button>
      )}
      {error && error !== blocked && <p className="text-xs text-amber-300" role="status">{error}</p>}
      {blocked && !done ? (
        <p className="text-xs text-amber-300">{blocked}</p>
      ) : usage && (
        <p className="text-xs text-zinc-400">{usage.remaining} of {usage.limit} photo reads left today</p>
      )}
    </div>
  );
}
