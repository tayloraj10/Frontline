"use client";

import { useState } from "react";
import { Trash2 } from "lucide-react";
import Button from "@/components/ui/Button";
import { Note, TextArea } from "@/components/ui/fields";
import { usd } from "@/lib/sponsorshipPools";
import { SPONSORED_CHANGED_EVENT } from "@/components/map/useSponsoredMapLayer";

interface CancelPreview {
  blocker: string | null;
  funded_cents: number;
  spent_cents: number;
  pending_cents: number;
  pending_count: number;
  live_claims: number;
  refundable_cents: number;
  refund_to_sponsor_cents: number;
  topup_count: number;
  refund_to_others_cents: number;
  winds_down: boolean;
}

function detailOf(data: unknown, fallback: string): string {
  const d = (data as { detail?: unknown })?.detail;
  return typeof d === "string" ? d : fallback;
}

/**
 * "Remove sponsorship" for the sponsor (or a payments admin). Opens inline with a preview of what has been
 * paid out and what goes back, then cancels. Live claims and pending reviews finish first; the leftover is
 * refunded to the sponsor and anyone who added money, fee included.
 */
export default function RemoveSponsorshipButton({
  id,
  label,
  admin = false,
  onDone,
  className = "",
}: {
  id: string;
  label: string;
  /** Payments admin view: wording is about "the sponsor", and a reason can be recorded. */
  admin?: boolean;
  onDone?: (status: string) => void;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<CancelPreview | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [result, setResult] = useState<string | null>(null);

  const start = async () => {
    setOpen(true);
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/sponsored/${id}/cancel-preview`, { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(detailOf(data, "Could not load the refund preview"));
      setPreview(data as CancelPreview);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load the refund preview");
    } finally {
      setLoading(false);
    }
  };

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/sponsored/${id}/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: reason.trim() || null }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(detailOf(data, "Could not remove this sponsorship"));
      const status = (data as { status?: string }).status ?? "closing";
      setResult(
        status === "closing"
          ? "Removed from the map. Cleanups already underway can finish, then the rest is refunded automatically."
          : "Removed. The refund is on its way and usually shows on the card in 5 to 10 days.",
      );
      window.dispatchEvent(new Event(SPONSORED_CHANGED_EVENT));
      onDone?.(status);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove this sponsorship");
    } finally {
      setBusy(false);
    }
  };

  if (result) {
    return (
      <div className={className}>
        <Note tone="good">{result}</Note>
      </div>
    );
  }

  if (!open) {
    return (
      <div className={className}>
        <Button variant="destructive" className="w-full" onClick={start}>
          <Trash2 className="h-4 w-4" aria-hidden="true" />
          {admin ? "Cancel and refund" : "Remove sponsorship"}
        </Button>
      </div>
    );
  }

  const p = preview;
  const you = admin ? "Refund to the sponsor" : "Refund to you";
  return (
    <div className={`space-y-3 rounded-2xl bg-zinc-900 p-3 ring-1 ring-inset ring-red-500/20 ${className}`}>
      <p className="text-sm font-semibold text-zinc-100">Remove {label}?</p>
      {loading && <p className="text-sm text-zinc-500">Working out the refund...</p>}
      {p && p.blocker && <Note tone="warn">{p.blocker}</Note>}
      {p && !p.blocker && (
        <>
          <dl className="space-y-1.5 text-sm">
            <div className="flex justify-between gap-3">
              <dt className="text-zinc-400">Already paid to cleaners</dt>
              <dd className="font-semibold text-zinc-200">{usd(p.spent_cents)}</dd>
            </div>
            {p.pending_cents > 0 && (
              <div className="flex justify-between gap-3">
                <dt className="text-zinc-400">Waiting on review</dt>
                <dd className="font-semibold text-zinc-200">{usd(p.pending_cents)}</dd>
              </div>
            )}
            <div className="flex justify-between gap-3">
              <dt className="text-zinc-400">{you}</dt>
              <dd className="font-semibold text-emerald-300">{usd(p.refund_to_sponsor_cents)}</dd>
            </div>
            {p.topup_count > 0 && (
              <div className="flex justify-between gap-3">
                <dt className="text-zinc-400">
                  Refund to {p.topup_count} {p.topup_count === 1 ? "other" : "others"}
                </dt>
                <dd className="font-semibold text-zinc-200">{usd(p.refund_to_others_cents)}</dd>
              </div>
            )}
          </dl>
          <p className="text-xs text-zinc-500">Refunds include the matching share of the service fee.</p>
          {p.topup_count > 0 && (
            <Note>
              {p.topup_count} {p.topup_count === 1 ? "person" : "people"} added money here. They get their share of
              what is left back too.
            </Note>
          )}
          {p.winds_down && (
            <Note>
              {p.live_claims > 0
                ? `${p.live_claims} ${p.live_claims === 1 ? "cleanup is" : "cleanups are"} underway. `
                : ""}
              It leaves the map now and takes no new claims. Work already underway can finish and get paid, then
              the rest is refunded automatically. The amounts above can go down if that work is approved.
            </Note>
          )}
          {admin && (
            <TextArea
              rows={2}
              maxLength={500}
              placeholder="Reason (optional, shown to the sponsor)"
              aria-label="Reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          )}
        </>
      )}
      {error && <Note tone="warn">{error}</Note>}
      <div className="flex gap-2">
        {p && !p.blocker && (
          <Button variant="destructive" className="flex-1" loading={busy} onClick={confirm}>
            {p.winds_down ? "Remove and refund the rest" : `Remove and refund ${usd(p.refundable_cents)}`}
          </Button>
        )}
        <Button variant="ghost" className={p && !p.blocker ? "" : "flex-1"} onClick={() => setOpen(false)}>
          Keep it
        </Button>
      </div>
    </div>
  );
}
