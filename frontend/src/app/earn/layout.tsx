import type { ReactNode } from "react";
import BetaAgreementGate from "@/components/BetaAgreementGate";

export default function EarnLayout({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <BetaAgreementGate />
    </>
  );
}
