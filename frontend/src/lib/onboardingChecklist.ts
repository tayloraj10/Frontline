"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { createClient } from "@/lib/supabase/client";

export type ChecklistAction = "log" | "report" | "claim" | "route" | "zips";

export type ChecklistItem = {
  key: string;
  tier: number;
  title: string;
  hint: string;
  href: string;
  /** Partial progress such as "1 of 3", for tasks that count up. */
  progress: string | null;
  action: ChecklistAction | null;
  walkthrough_step: number;
  status: "done" | "todo" | "unavailable";
  unavailable_reason: string | null;
};

export type Checklist = {
  items: ChecklistItem[];
  done_count: number;
  total_count: number;
  complete: boolean;
  next_key: string | null;
};

async function request(): Promise<Checklist | null> {
  const { data } = await createClient().auth.getSession();
  const token = data.session?.access_token;
  if (!token) return null;
  const res = await fetch(`${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/campaigns/trash-war/onboarding-checklist`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  return res.ok ? res.json() : null;
}

/**
 * The signed-in user's checklist. Stays null while loading, signed out or on error, so every
 * surface simply renders nothing. Change `refreshKey` to reload after the user does something.
 */
export function useOnboardingChecklist(refreshKey = "") {
  const [checklist, setChecklist] = useState<Checklist | null>(null);

  const refresh = useCallback(() => {
    request()
      .then((next) => next && setChecklist(next))
      .catch(() => {});
  }, []);

  useEffect(() => {
    refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refresh, refreshKey]);

  return { checklist, refresh };
}

// Shared by the map rail and the Layers menu: whether the user hid the rail (remembered on this
// device) and whether there is a rail to toggle at all.
const HIDDEN_KEY = "frontline_checklist_hidden";
const listeners = new Set<() => void>();
let railAvailable = false;
let railHidden: boolean | null = null;

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

function readHidden() {
  if (railHidden === null) {
    try {
      railHidden = window.localStorage.getItem(HIDDEN_KEY) === "1";
    } catch {
      railHidden = false;
    }
  }
  return railHidden;
}

export function setChecklistHidden(hidden: boolean) {
  railHidden = hidden;
  try {
    window.localStorage.setItem(HIDDEN_KEY, hidden ? "1" : "0");
  } catch {}
  listeners.forEach((l) => l());
}

export function setChecklistRailAvailable(available: boolean) {
  railAvailable = available;
  listeners.forEach((l) => l());
}

export function useChecklistHidden() {
  return useSyncExternalStore(subscribe, readHidden, () => false);
}

export function useChecklistRailAvailable() {
  return useSyncExternalStore(subscribe, () => railAvailable, () => false);
}
