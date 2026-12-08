"use server";

import { headers } from "next/headers";
import { authHeader } from "@/lib/fastapiAuth";

/** Records the signed-in tester's acceptance of the payments beta agreement. */
export async function acceptBetaAgreement(body: {
  legal_name: string;
  is_adult: boolean;
  app_version: string;
}): Promise<{ error?: string }> {
  const authz = await authHeader();
  if (!authz) return { error: "Sign in again to continue." };

  // This call comes from the Next server, so pass the signer's address on for the acceptance record.
  const forwardedFor = (await headers()).get("x-forwarded-for");
  const res = await fetch(`${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/beta-agreement/accept`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...authz,
      ...(forwardedFor ? { "x-forwarded-for": forwardedFor } : {}),
    },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  if (res.ok) return {};
  const data = await res.json().catch(() => null);
  return { error: typeof data?.detail === "string" ? data.detail : "Something went wrong." };
}
