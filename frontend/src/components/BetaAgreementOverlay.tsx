"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useRouter } from "next/navigation";
import AgreementAccept from "@/components/marketplace/AgreementAccept";
import Button from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { acceptBetaAgreement, confirmAdult } from "@/app/beta-agreement/actions";

const noSubscribe = () => () => {};

function AgeConfirm({ onConfirmed }: { onConfirmed: () => void }) {
  const [adult, setAdult] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    setBusy(true);
    setError(null);
    const result = await confirmAdult().catch(() => ({ error: "Something went wrong." }));
    if (result.error) {
      setError(result.error);
      setBusy(false);
    } else onConfirmed();
  }

  return (
    <Card className="my-auto space-y-4">
      <h2 className="font-display text-lg font-extrabold text-zinc-100">Confirm your age</h2>
      <p className="text-sm text-zinc-400">You must be 18 or older to use anything that involves payments.</p>
      <label className="flex items-start gap-3 text-sm text-zinc-200">
        <input
          type="checkbox"
          className="mt-1 h-5 w-5 shrink-0 accent-emerald-400"
          checked={adult}
          onChange={(e) => setAdult(e.target.checked)}
        />
        <span>I am at least 18 years old.</span>
      </label>
      {error && <p className="text-sm text-red-400">{error}</p>}
      <Button className="w-full" disabled={!adult} loading={busy} onClick={confirm}>
        Continue
      </Button>
    </Card>
  );
}

/**
 * Full-screen block over the money pages. Portaled to <body> so the app header and tab bar cannot draw over
 * it from outside the scroll container. With no agreement it only asks the person to confirm they are 18+.
 */
export default function BetaAgreementOverlay({
  agreement,
}: {
  agreement: { version: number; title: string; body: string; updated?: boolean } | null;
}) {
  const router = useRouter();
  const mounted = useSyncExternalStore(noSubscribe, () => true, () => false);

  // Close as soon as the save succeeds. Waiting on the refresh alone can leave the block stuck on screen.
  const [done, setDone] = useState(false);
  const finish = () => {
    setDone(true);
    router.refresh();
  };

  // Keep the page behind from scrolling (and showing its scrollbar) while the block is up.
  useEffect(() => {
    if (done) return;
    const page = document.getElementById("app-scroll-container");
    if (!page) return;
    const previous = page.style.overflow;
    page.style.overflow = "hidden";
    return () => {
      page.style.overflow = previous;
    };
  }, [done]);

  if (!mounted || done) return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={agreement?.title ?? "Confirm your age"}
      className="fixed inset-0 z-[90] flex flex-col bg-zinc-950"
    >
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex min-h-full max-w-lg flex-col gap-3 px-4 pb-3 pt-[calc(1rem+env(safe-area-inset-top))]">
          {agreement ? (
            <>
              <p className="text-sm text-zinc-400">
                You have been invited to the payments beta. Sign this agreement to use Earn, Fund and Impact.
              </p>
              <AgreementAccept
                fill
                kind="beta"
                agreement={agreement}
                submit={async (body) => {
                  const { error } = await acceptBetaAgreement(body);
                  if (error) throw new Error(error);
                }}
                onAccepted={finish}
              />
            </>
          ) : (
            <AgeConfirm onConfirmed={finish} />
          )}
        </div>
      </div>
      <div className="flex shrink-0 justify-center border-t border-white/10 pb-[env(safe-area-inset-bottom)]">
        <Link href="/" className="px-6 py-3 text-sm text-zinc-300 underline underline-offset-4">
          Not now
        </Link>
      </div>
    </div>,
    document.body
  );
}
