"use client";

import { useEffect, useState } from "react";
import Button from "@/components/ui/Button";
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

  if (!prefs) return <p className="text-sm text-zinc-500">{error ?? "Loading…"}</p>;

  return (
    <div className="space-y-4">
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
      <Button variant="secondary" onClick={handleSave} loading={saving}>
        {saved ? "Saved ✓" : "Save"}
      </Button>
    </div>
  );
}
