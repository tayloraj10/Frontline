import { cache } from "react";
import { createClient } from "@/lib/supabase/server";

export type AdminRole = "group_approver" | "business_approver" | "event_manager" | "payments_admin";

export async function getOwnAdminRoles(userId: string): Promise<AdminRole[]> {
  const res = await fetch(
    `${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/admin/roles/${userId}?requesting_user_id=${userId}`,
    { cache: "no-store" }
  );
  if (!res.ok) throw new Error(await res.text());
  const data = await res.json();
  return data.roles as AdminRole[];
}

/**
 * Does this user hold the payments_admin role? Reads their own row (RLS allows it), cached per
 * request so the layout and the page share one lookup. Fails closed.
 */
export const hasPaymentsAdminRole = cache(async (userId: string): Promise<boolean> => {
  try {
    const supabase = await createClient();
    const { data } = await supabase
      .schema("public")
      .from("admin_roles")
      .select("role")
      .eq("user_id", userId)
      .eq("role", "payments_admin")
      .maybeSingle();
    return !!data;
  } catch {
    return false;
  }
});

/** Site admins and payments admins can review payouts, release, cancel and refund sponsorships. Server only. */
export async function canManageMoney(userId: string, isSiteAdmin: boolean): Promise<boolean> {
  return isSiteAdmin || (await hasPaymentsAdminRole(userId));
}
