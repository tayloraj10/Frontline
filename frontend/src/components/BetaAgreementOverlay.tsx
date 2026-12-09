"use client";

import { useEffect, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useRouter } from "next/navigation";
import AgreementAccept from "@/components/marketplace/AgreementAccept";
import { acceptBetaAgreement } from "@/app/beta-agreement/actions";

const noSubscribe = () => () => {};

/**
 * Full-screen block over the money pages. Portaled to <body> so the app header and tab bar cannot draw over
 * it from outside the scroll container.
 */
export default function BetaAgreementOverlay({
  agreement,
}: {
  agreement: { version: number; title: string; body: string };
}) {
  const router = useRouter();
  const mounted = useSyncExternalStore(noSubscribe, () => true, () => false);

  // Keep the page behind from scrolling (and showing its scrollbar) while the block is up.
  useEffect(() => {
    const page = document.getElementById("app-scroll-container");
    if (!page) return;
    const previous = page.style.overflow;
    page.style.overflow = "hidden";
    return () => {
      page.style.overflow = previous;
    };
  }, []);

  if (!mounted) return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={agreement.title}
      className="fixed inset-0 z-[90] flex flex-col bg-zinc-950"
    >
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex min-h-full max-w-lg flex-col gap-3 px-4 pb-3 pt-[calc(1rem+env(safe-area-inset-top))]">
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
            onAccepted={() => router.refresh()}
          />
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
