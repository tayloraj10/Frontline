"use client";

import { useCallback, useEffect, useState } from "react";
import { crmFetch } from "@/lib/crm";

/** Load a CRM resource, plus `run` for mutations that reload it afterwards. */
export function useCrmData<T>(path: string, fetcher: (path: string) => Promise<T> = crmFetch) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetcher(path)
      .then((result) => {
        if (!cancelled) setData(result);
      })
      .catch((e: Error) => {
        if (!cancelled) setError(e.message);
      });
    return () => {
      cancelled = true;
    };
  }, [path, fetcher, version]);

  const run = useCallback(async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      setVersion((v) => v + 1);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  return { data, error, busy, run };
}
