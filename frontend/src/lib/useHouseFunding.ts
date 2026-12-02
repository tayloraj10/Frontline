"use client";

import { useEffect, useState } from "react";

/** True when the signed-in user is a payments admin and so may fund from the Frontline Stripe balance. */
export function useHouseFunding(): boolean {
  const [allowed, setAllowed] = useState(false);
  useEffect(() => {
    let live = true;
    fetch("/api/house-funding")
      .then((r) => (r.ok ? r.json() : { allowed: false }))
      .then((d) => live && setAllowed(!!d.allowed))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  return allowed;
}
