import { createClient } from "@/lib/supabase/client";

export type ContactPrefs = {
  /** Whether they have ever been asked about marketing emails. */
  asked: boolean;
  marketing_emails: boolean;
  phone: string | null;
  /** Whether they have already seen the phone and markets step. */
  contact_prompted: boolean;
  market_ids: string[];
  markets: { id: string; name: string }[];
};

export type ContactPrefsUpdate = {
  source: "popup" | "signup" | "settings";
  marketing_emails?: boolean;
  phone?: string;
  market_ids?: string[];
  prompted?: boolean;
};

const URL = `${process.env.NEXT_PUBLIC_FASTAPI_URL ?? "http://localhost:8000"}/api/contact-prefs`;

async function request(body?: ContactPrefsUpdate): Promise<ContactPrefs> {
  const { data } = await createClient().auth.getSession();
  const res = await fetch(URL, {
    method: body ? "PUT" : "GET",
    headers: {
      Authorization: `Bearer ${data.session?.access_token ?? ""}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  if (!res.ok) {
    const detail = (await res.json().catch(() => null))?.detail;
    throw Object.assign(new Error(typeof detail === "string" ? detail : "Something went wrong. Please try again."), {
      status: res.status,
    });
  }
  return res.json();
}

export const getContactPrefs = () => request();
export const saveContactPrefs = (body: ContactPrefsUpdate) => request(body);
