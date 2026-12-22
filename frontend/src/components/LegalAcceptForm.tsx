"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { acceptLegal } from "@/app/legal/actions";
import BackButton from "@/components/ui/BackButton";
import Spinner from "@/components/ui/Spinner";
import TermsContent from "@/components/legal/TermsContent";
import PrivacyContent from "@/components/legal/PrivacyContent";
import { MarketingEmailsCheckbox } from "@/components/contact/ContactFields";
import ContactSteps, { missingContactSteps, type ContactStep } from "@/components/contact/ContactSteps";
import { getContactPrefs, saveContactPrefs, type ContactPrefs, type ContactPrefsUpdate } from "@/lib/contactPrefs";
import { createClient } from "@/lib/supabase/client";
import { CURRENT_TERMS_VERSION, CURRENT_PRIVACY_VERSION, formatLegalVersion, LEGAL_CHANGES } from "@/lib/legal";

type DocKey = "terms" | "privacy";
type View = "list" | DocKey;

const DOC_LABEL: Record<DocKey, string> = {
  terms: "Terms of Service",
  privacy: "Privacy Policy",
};

const DOC_VERSION: Record<DocKey, string> = {
  terms: CURRENT_TERMS_VERSION,
  privacy: CURRENT_PRIVACY_VERSION,
};

export default function LegalAcceptForm({
  needsTerms,
  needsPrivacy,
  returning,
}: {
  needsTerms: boolean;
  needsPrivacy: boolean;
  returning: boolean;
}) {
  const router = useRouter();
  const [view, setView] = useState<View>("list");
  const [accepted, setAccepted] = useState<Record<DocKey, boolean>>({
    terms: false,
    privacy: false,
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);

  // The email choice and the optional questions come with any document update.
  const [prefs, setPrefs] = useState<ContactPrefs | null>(null);
  const [prefsLoading, setPrefsLoading] = useState(true);
  const [emails, setEmails] = useState(true);
  // The optional questions still to ask, one per screen.
  const [steps, setSteps] = useState<ContactStep[]>([]);

  useEffect(() => {
    Promise.all([getContactPrefs(), createClient().auth.getSession()])
      .then(([p, { data }]) => {
        setPrefs(p);
        // Never re-enable someone who turned it off. Before the first answer, default to on
        // unless they unchecked the box on the signup form.
        setEmails(p.asked ? p.marketing_emails : data.session?.user.user_metadata?.marketing_emails !== false);
      })
      // Preferences must never block accepting the documents.
      .catch(() => {})
      .finally(() => setPrefsLoading(false));
  }, []);

  const docs: DocKey[] = [
    ...(needsTerms ? (["terms"] as const) : []),
    ...(needsPrivacy ? (["privacy"] as const) : []),
  ];
  const allAccepted = docs.every((doc) => accepted[doc]);
  const changed = returning ? docs.filter((doc) => LEGAL_CHANGES[doc]) : [];

  async function finish(update?: ContactPrefsUpdate) {
    setLoading(true);
    setError(null);
    try {
      if (update) {
        try {
          await saveContactPrefs(update);
        } catch (err) {
          // Say so and let them retry. A rejected answer (such as a bad phone number) always stops here.
          // If a retry fails again for any other reason, don't hold them out of the app over preferences.
          const rejected = (err as { status?: number }).status === 422;
          if (rejected || !saveFailed) {
            setSaveFailed(true);
            setError(
              err instanceof Error && rejected
                ? err.message
                : "We couldn't save your email and contact choices. Tap again to retry."
            );
            setLoading(false);
            return;
          }
        }
      }
      await acceptLegal({ terms: needsTerms, privacy: needsPrivacy });
      router.refresh();
    } catch {
      setError("Something went wrong. Please try again.");
      setLoading(false);
    }
  }

  const base: ContactPrefsUpdate = { source: "popup", marketing_emails: emails };

  function handleContinue() {
    const missing = prefs ? missingContactSteps(prefs) : [];
    if (missing.length > 0) setSteps(missing);
    else finish(prefs ? base : undefined);
  }

  if (prefs && steps.length > 0) {
    return (
      <ContactSteps prefs={prefs} steps={steps} base={base} loading={loading} error={error} onDone={finish} />
    );
  }

  if (view !== "list") {
    const doc = view;

    function handleAgree() {
      setAccepted((prev) => ({ ...prev, [doc]: true }));
      setView("list");
    }

    return (
      <div className="fixed inset-0 z-[100] flex items-center justify-center bg-zinc-950/95 backdrop-blur-sm px-6 py-10">
        <div className="w-full max-w-2xl max-h-full flex flex-col bg-zinc-900 rounded-[20px] overflow-hidden shadow-elevation-4">
          <div className="flex items-center gap-3 px-6 py-4 border-b border-zinc-800 shrink-0">
            <BackButton onClick={() => setView("list")} label="Back" className="-ml-2" />
            <div>
              <h2 className="text-zinc-100 font-semibold leading-tight">{DOC_LABEL[doc]}</h2>
              <p className="text-zinc-500 text-xs">
                Last updated: {formatLegalVersion(DOC_VERSION[doc])}
              </p>
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto px-6 py-6">
            {doc === "terms" ? <TermsContent /> : <PrivacyContent />}
          </div>

          <div className="shrink-0 px-6 py-5 border-t border-zinc-800 bg-zinc-900">
            <button
              onClick={handleAgree}
              className="w-full py-4 bg-zinc-100 hover:bg-white active:bg-white active:scale-[0.98] text-zinc-900 font-bold text-base rounded-full transition-[background-color,transform] duration-150 touch-manipulation"
            >
              {accepted[doc] ? "Accepted ✓" : `I Agree to the ${DOC_LABEL[doc]}`}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-zinc-950/95 backdrop-blur-sm px-6 py-10">
      <div className="w-full max-w-sm max-h-full overflow-y-auto space-y-5 bg-zinc-900 rounded-[20px] p-6 shadow-elevation-4">
        <div className="space-y-2 text-center">
          <p className="text-3xl">📋</p>
          <h1 className="font-display font-extrabold text-xl  text-zinc-100">
            {returning ? "We\u2019ve updated our" : "Review our"} {docs.map((doc) => DOC_LABEL[doc]).join(" and ")}
          </h1>
          <p className="text-zinc-400 text-sm leading-relaxed">
            {returning
              ? "Please review and accept the following to continue using Frontline."
              : "Please review and accept the following to get started."}
          </p>
        </div>

        {changed.length > 0 && (
          <div className="rounded-lg bg-zinc-800 px-4 py-3 space-y-2">
            <p className="text-sm font-semibold text-zinc-200">What&apos;s changed</p>
            {changed.map((doc) => (
              <p key={doc} className="text-xs text-zinc-400 leading-relaxed">
                <span className="font-semibold text-zinc-300">{DOC_LABEL[doc]}: </span>
                {LEGAL_CHANGES[doc]}
              </p>
            ))}
          </div>
        )}

        <div className="space-y-2">
          {docs.map((doc) => (
            <button
              key={doc}
              onClick={() => setView(doc)}
              className={`w-full flex items-center justify-between px-4 py-3 rounded-lg text-sm font-medium border transition-[background-color,transform] duration-150 active:scale-[0.98] touch-manipulation ${
                accepted[doc]
                  ? "bg-emerald-950/40 border-emerald-800 text-emerald-300"
                  : "bg-zinc-800 hover:bg-zinc-700 active:bg-zinc-700 border-zinc-600 text-zinc-100"
              }`}
            >
              <span>{DOC_LABEL[doc]}</span>
              {accepted[doc] ? (
                <span className="text-emerald-400 text-xs font-semibold">Accepted ✓</span>
              ) : (
                <span className="text-emerald-400 text-xs font-semibold">Review →</span>
              )}
            </button>
          ))}
        </div>

        {prefs && <MarketingEmailsCheckbox checked={emails} onChange={setEmails} />}

        {error && <p className="text-red-400 text-sm text-center">{error}</p>}

        <button
          onClick={handleContinue}
          disabled={!allAccepted || loading || prefsLoading}
          className="w-full inline-flex items-center justify-center gap-2 py-4 bg-zinc-100 hover:bg-white active:bg-white active:scale-[0.98] disabled:active:scale-100 disabled:opacity-50 disabled:cursor-not-allowed text-zinc-900 font-bold text-base rounded-full transition-[background-color,transform] duration-150 touch-manipulation"
        >
          {loading && <Spinner />}
          {loading ? "Saving…" : "Continue"}
        </button>
      </div>
    </div>
  );
}
