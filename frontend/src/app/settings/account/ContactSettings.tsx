"use client";

import { useEffect, useState } from "react";
import Button from "@/components/ui/Button";
import { cn } from "@/lib/cn";
import { ContactFields, MarketingEmailsCheckbox, type ContactValues } from "@/components/contact/ContactFields";
import { getContactPrefs, saveContactPrefs, type ContactPrefs } from "@/lib/contactPrefs";

export default function ContactSettings() {
  const [prefs, setPrefs] = useState<ContactPrefs | null>(null);
  const [emails, setEmails] = useState(false);
  const [contact, setContact] = useState<ContactValues>({ phone: "", marketIds: [] });
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function apply(p: ContactPrefs) {
    setPrefs(p);
    setEmails(p.marketing_emails);
    setContact({ phone: p.phone ?? "", marketIds: p.market_ids });
  }

  useEffect(() => {
    getContactPrefs()
      .then(apply)
      .catch(() => setError("Couldn't load your preferences. Refresh to try again."));
  }, []);

  async function handleSave() {
    setSaving(true);
    setError(null);
    try {
      apply(
        await saveContactPrefs({
          source: "settings",
          marketing_emails: emails,
          phone: contact.phone,
          market_ids: contact.marketIds,
          prompted: true,
        })
      );
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    }
    setSaving(false);
  }

  // Compared against what the server last returned, so the button only lights up when something differs.
  const dirty =
    !!prefs &&
    (emails !== prefs.marketing_emails ||
      contact.phone.trim() !== (prefs.phone ?? "") ||
      [...contact.marketIds].sort().join() !== [...prefs.market_ids].sort().join());

  if (!prefs) return <p className="text-sm text-zinc-500">{error ?? "Loading…"}</p>;

  return (
    <div
      className={cn(
        "space-y-4 rounded-2xl border p-4 transition-[border-color,box-shadow] duration-150",
        dirty
          ? "border-orange-400 shadow-[0_0_18px_rgba(251,146,60,0.35)]"
          : "border-transparent"
      )}
    >
      <MarketingEmailsCheckbox
        checked={emails}
        onChange={(v) => {
          setEmails(v);
          setSaved(false);
        }}
      />
      <ContactFields
        value={contact}
        markets={prefs.markets}
        onChange={(v) => {
          setContact(v);
          setSaved(false);
        }}
      />
      {error && <p className="text-sm text-red-400">{error}</p>}
      <div className="flex items-center gap-3">
        <Button
          variant={dirty ? "attention" : "secondary"}
          onClick={handleSave}
          loading={saving}
          disabled={!dirty && !saving}
        >
          {saving ? "Saving…" : saved && !dirty ? "Saved ✓" : "Save changes"}
        </Button>
        {dirty && !saving && <p className="text-xs font-semibold text-orange-300">Tap Save to keep your changes.</p>}
      </div>
    </div>
  );
}
