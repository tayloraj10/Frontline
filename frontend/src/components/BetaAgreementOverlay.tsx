"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import AgreementAccept from "@/components/marketplace/AgreementAccept";
import { acceptBetaAgreement } from "@/app/beta-agreement/actions";

/** Full-screen block over the money pages. */
export default function BetaAgreementOverlay({
  agreement,
}: {
  agreement: { version: number; title: string; body: string };
}) {
  const router = useRouter();
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={agreement.title}
      className="fixed inset-0 z-[90] overflow-y-auto bg-zinc-950/95 backdrop-blur-sm"
    >
      <div className="mx-auto flex min-h-full max-w-lg flex-col justify-center gap-4 px-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))] pt-[calc(1.5rem+env(safe-area-inset-top))]">
        <p className="text-sm text-zinc-400">
          You have been invited to the payments beta. Sign this agreement to use Earn, Fund and Impact.
        </p>
        <AgreementAccept
          kind="beta"
          agreement={agreement}
          submit={async (body) => {
            const { error } = await acceptBetaAgreement(body);
            if (error) throw new Error(error);
          }}
          onAccepted={() => router.refresh()}
        />
        <Link href="/" className="self-center py-2 text-sm text-zinc-400 underline underline-offset-4">
          Not now
        </Link>
      </div>
    </div>
  );
}
