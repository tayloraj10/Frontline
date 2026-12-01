"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Note } from "@/components/ui/fields";

/** Shown to the creator while the first payment is still being confirmed. Re-checks every few seconds. */
export default function PendingRefresh() {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => router.refresh(), 3000);
    return () => clearInterval(t);
  }, [router]);
  return <Note tone="info">Finishing your first payment. This page updates on its own once the pool is live.</Note>;
}
