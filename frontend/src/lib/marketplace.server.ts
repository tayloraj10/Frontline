import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getPaymentsGate } from "@/lib/gameSettings.server";
import { rewardsVisible } from "@/lib/paymentsVisibility";
import { staffPassesGate } from "@/lib/adminRoles";

/**
 * Marketplace visibility follows the rest of payments v2: the payments gate (admin preview or
 * payments_enabled) AND the marketplace_enabled game setting, which applies to admins too.
 */
export async function getMarketplaceAccess() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    // Logged-out visitors may browse once payments are live for everyone and the marketplace is on.
    const [gate, { data: setting }] = await Promise.all([
      getPaymentsGate(),
      supabase.schema("public").from("game_settings").select("value").eq("key", "marketplace_enabled").maybeSingle(),
    ]);
    return { user: null, isAdmin: false, allowed: gate.preview && gate.enabled && setting?.value === 1 };
  }

  const [{ data: profile }, gate, { data: setting }] = await Promise.all([
    supabase.schema("public").from("profiles").select("is_admin, rewards_beta").eq("id", user.id).single(),
    getPaymentsGate(),
    supabase.schema("public").from("game_settings").select("value").eq("key", "marketplace_enabled").maybeSingle(),
  ]);
  const isAdmin = !!profile?.is_admin;
  const staff = await staffPassesGate(gate, user.id, isAdmin);
  const allowed = rewardsVisible(gate, staff, !!profile?.rewards_beta) && setting?.value === 1;
  return { user, isAdmin, allowed };
}

/** For server-rendered marketplace pages: redirect away unless the viewer may see the marketplace. */
export async function requireMarketplace() {
  const access = await getMarketplaceAccess();
  if (!access.user) redirect("/login");
  if (!access.allowed) redirect("/");
  return { user: access.user, isAdmin: access.isAdmin };
}

/** Like requireMarketplace but lets logged-out visitors through (user is null) for browse-only pages. */
export async function viewMarketplace() {
  const access = await getMarketplaceAccess();
  if (!access.allowed) redirect(access.user ? "/" : "/login");
  return { user: access.user, isAdmin: access.isAdmin };
}

export class MarketplaceApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

/**
 * Server-side call to the FastAPI marketplace routes as the signed-in user. FastAPI verifies the
 * forwarded Supabase access token itself, so the first two arguments are no longer sent anywhere;
 * they stay so existing callers keep working.
 */
export async function mkFetch<T>(
  _userId: string,
  _isAdmin: boolean,
  path: string,
  init: { method?: string; body?: unknown; clientIp?: string | null } = {},
): Promise<T> {
  const supabase = await createClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();
  const isRead = (init.method ?? "GET") === "GET";
  if (!session && !isRead) throw new MarketplaceApiError("Not authenticated", 401);
  const res = await fetch(`${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/marketplace${path}`, {
    method: init.method ?? "GET",
    headers: {
      "Content-Type": "application/json",
      ...(session ? { Authorization: `Bearer ${session.access_token}` } : {}),
      // The caller's address, for signature records. This request comes from the Next server, not their device.
      ...(init.clientIp ? { "x-client-ip": init.clientIp } : {}),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    cache: "no-store",
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const detail = data && typeof data.detail === "string" ? data.detail : "Something went wrong.";
    throw new MarketplaceApiError(detail, res.status);
  }
  return data as T;
}

export function marketplaceError(err: unknown) {
  if (err instanceof MarketplaceApiError) return NextResponse.json({ detail: err.message }, { status: err.status });
  return NextResponse.json({ detail: "Something went wrong." }, { status: 500 });
}
