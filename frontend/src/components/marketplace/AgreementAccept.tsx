"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Capacitor } from "@capacitor/core";
import Button from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Field, TextInput } from "@/components/ui/fields";
import { mk } from "@/lib/marketplace";

type Agreement = { id: string; kind: string; version: number; title: string; body: string; updated?: boolean };

/**
 * Click-through agreement: read to the end, type the legal name, confirm 18+. Acceptance is stored server-side per version with a timestamp.
 */
export default function AgreementAccept({
  kind,
  onAccepted,
  agreement: provided,
  submit: submitOverride,
  fill,
}: {
  kind: "cleaner" | "customer" | "beta";
  onAccepted: () => void;
  /** Pass both to use an agreement that is not served by the marketplace API. */
  agreement?: Pick<Agreement, "version" | "title" | "body" | "updated">;
  submit?: (body: { legal_name: string; is_adult: boolean; app_version: string }) => Promise<void>;
  /** Stretch to the parent's height and let the agreement text take the leftover space. */
  fill?: boolean;
}) {
  const [fetched, setFetched] = useState<Agreement | null>(null);
  const agreement = provided ?? fetched;
  const [loadError, setLoadError] = useState<string | null>(null);
  const [readToEnd, setReadToEnd] = useState(false);
  const [agree, setAgree] = useState(false);
  const [adult, setAdult] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fullScreen, setFullScreen] = useState(false);

  useEffect(() => {
    if (provided) return;
    let live = true;
    mk<Agreement>(`/agreements/${kind}`)
      .then((a) => live && setFetched(a))
      .catch((e: Error) => live && setLoadError(e.message));
    return () => {
      live = false;
    };
  }, [kind, provided]);

  function markIfAtEnd(el: HTMLElement) {
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 8) setReadToEnd(true);
  }

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      // "ios", "android" or "web": where the signature was made.
      const signature = { legal_name: name, is_adult: adult, app_version: Capacitor.getPlatform() };
      if (submitOverride) await submitOverride(signature);
      else await mk("/agreements/accept", { method: "POST", body: { kind, ...signature } });
      onAccepted();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (loadError) return <p className="text-sm text-red-400">{loadError}</p>;
  if (!agreement) return <p className="text-sm text-zinc-500">Loading agreement...</p>;

  const ready = readToEnd && agree && name.trim().length >= 3 && adult;

  return (
    <Card className={fill ? "flex flex-1 flex-col gap-3" : "space-y-4"}>
      <h2 className="font-display text-lg font-extrabold text-zinc-100">{agreement.title}</h2>
      {agreement.updated && (
        <p className="text-sm font-semibold text-sky-300">We have updated this agreement since you last signed.</p>
      )}
      <Button variant="secondary" className="w-full" onClick={() => setFullScreen(true)}>
        Read full screen
      </Button>
      {/* The outer box owns the rounded corners; the scroller is inset so its scrollbar stays inside them. */}
      <div className={`rounded-2xl bg-zinc-950/60 ring-1 ring-inset ring-white/5 ${fill ? "relative min-h-24 flex-1" : "py-2 pr-1"}`}>
        <div
          onScroll={(e) => markIfAtEnd(e.currentTarget)}
          className={`overflow-y-auto whitespace-pre-wrap px-4 py-2 text-sm leading-relaxed text-zinc-300 [scrollbar-color:#3f3f46_transparent] [scrollbar-width:thin] ${
            fill ? "absolute bottom-2 left-0 right-1 top-2" : "max-h-[35dvh]"
          }`}
        >
          {agreement.body}
        </div>
      </div>
      {!readToEnd && <p className="text-xs text-amber-400">Scroll to the end of the agreement to enable the checkboxes.</p>}
      <label className="flex items-start gap-3 text-sm text-zinc-200">
        <input
          type="checkbox"
          className="mt-1 h-5 w-5 shrink-0 accent-emerald-400"
          checked={agree}
          disabled={!readToEnd}
          onChange={(e) => setAgree(e.target.checked)}
        />
        <span>I have read and agree to this agreement.</span>
      </label>
      <label className="flex items-start gap-3 text-sm text-zinc-200">
        <input
          type="checkbox"
          className="mt-1 h-5 w-5 shrink-0 accent-emerald-400"
          checked={adult}
          disabled={!readToEnd}
          onChange={(e) => setAdult(e.target.checked)}
        />
        <span>I am at least 18 years old.</span>
      </label>
      <Field label="Full legal name" hint="Typing your name is your signature.">
        <TextInput value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" placeholder="First Last" />
      </Field>
      {error && <p className="text-sm text-red-400">{error}</p>}
      <Button className="w-full" disabled={!ready} loading={busy} onClick={submit}>
        Accept and continue
      </Button>
      {fullScreen &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label={agreement.title}
            className="fixed inset-0 z-[100] flex flex-col bg-zinc-950 pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)]"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="mx-auto w-full max-w-2xl px-4 py-3 font-display text-base font-extrabold text-zinc-100">
              {agreement.title}
            </h2>
            <div
              ref={(el) => {
                if (el) markIfAtEnd(el);
              }}
              onScroll={(e) => markIfAtEnd(e.currentTarget)}
              className="min-h-0 flex-1 overflow-y-auto overscroll-contain border-y border-white/10"
            >
              <p className="mx-auto max-w-2xl whitespace-pre-wrap p-4 text-base leading-relaxed text-zinc-300">
                {agreement.body}
              </p>
            </div>
            <div className="mx-auto w-full max-w-2xl p-4">
              <Button className="w-full" onClick={() => setFullScreen(false)}>
                Done
              </Button>
            </div>
          </div>,
          document.body
        )}
    </Card>
  );
}
