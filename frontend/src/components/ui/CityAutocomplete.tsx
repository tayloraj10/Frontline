"use client";

import { useEffect, useRef, useState } from "react";

const MAPTILER_KEY = process.env.NEXT_PUBLIC_MAPTILER_KEY;
const CITY_TYPES = "municipality,joint_municipality,subregion,locality,region";

interface GeoFeature {
  text?: string;
  place_type?: string[];
  context?: { id?: string; text?: string }[];
}

/** "City, State" with no country. A bare name with no comma is a state or region itself. */
function featureLabel(f: GeoFeature): string {
  const name = (f.text ?? "").replace(/^(City|Town|Village|Borough) of /i, "");
  if (!name) return "";
  if (f.place_type?.includes("region")) return name;
  const region = f.context?.find((c) => c.id?.startsWith("region."))?.text;
  return region ? `${name}, ${region}` : name;
}

const inputCls =
  "w-full min-h-11 px-3 py-2.5 rounded-xl bg-zinc-800 border border-zinc-700 text-sm text-zinc-100 placeholder-zinc-600 focus:outline-none focus:border-zinc-500 transition-colors shadow-elevation-1";

interface Props {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  maxLength?: number;
}

/**
 * City-level place search (never street addresses). Picking a suggestion fills in the place name,
 * but the field stays free text so it still works without a geocoder key or a match.
 */
export default function CityAutocomplete({ id, value, onChange, placeholder, maxLength = 60 }: Props) {
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const skipNextFetchRef = useRef(false);
  const userEditedRef = useRef(false);

  useEffect(() => {
    if (skipNextFetchRef.current) {
      skipNextFetchRef.current = false;
      return;
    }
    // Only search once the user types, not when the saved value loads in.
    if (!userEditedRef.current) return;
    if (!MAPTILER_KEY || value.trim().length < 2) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(
          `https://api.maptiler.com/geocoding/${encodeURIComponent(value.trim().replace(/\s+city$/i, ""))}.json?key=${MAPTILER_KEY}&autocomplete=true&limit=5&types=${CITY_TYPES}`,
          { signal: controller.signal },
        );
        if (!res.ok) return;
        const data = await res.json();
        const labels: string[] = [
          ...new Set<string>(
            (data.features ?? []).map((f: GeoFeature) => featureLabel(f)).filter((l: string) => l && l.length <= maxLength),
          ),
        ];
        setSuggestions(labels);
        setOpen(labels.length > 0);
      } catch {
        // Aborted or offline: they can still type it in.
      }
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [value, maxLength]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, []);

  // Too-short input hides any stale suggestions instead of clearing state inside the effect.
  const shown = value.trim().length >= 2 ? suggestions : [];

  return (
    <div ref={containerRef} className="relative">
      <input
        id={id}
        type="text"
        value={value}
        maxLength={maxLength}
        onChange={(e) => {
          userEditedRef.current = true;
          onChange(e.target.value);
        }}
        onFocus={() => shown.length > 0 && setOpen(true)}
        placeholder={placeholder}
        autoComplete="off"
        className={inputCls}
      />
      {open && shown.length > 0 && (
        <ul className="absolute z-10 mt-1 w-full max-h-60 overflow-y-auto overscroll-contain rounded-lg border border-zinc-700 bg-zinc-900 shadow-elevation-3">
          {shown.map((label) => (
            <li key={label}>
              <button
                type="button"
                onClick={() => {
                  skipNextFetchRef.current = true;
                  onChange(label);
                  setSuggestions([]);
                  setOpen(false);
                }}
                className="min-h-11 w-full px-3 py-2 text-left text-sm text-zinc-200 transition-[background-color,transform] duration-150 hover:bg-zinc-800 active:scale-[0.98] active:bg-zinc-700 touch-manipulation"
              >
                {label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
