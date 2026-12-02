import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { canManageMoney } from "@/lib/adminRoles";

/** Whether the signed-in user can fund things from the Frontline Stripe balance. UI hint only: the backend enforces it. */
export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ allowed: false });
  const { data: profile } = await supabase.schema("public").from("profiles").select("is_admin").eq("id", user.id).single();
  return NextResponse.json({ allowed: await canManageMoney(user.id, !!profile?.is_admin) });
}
