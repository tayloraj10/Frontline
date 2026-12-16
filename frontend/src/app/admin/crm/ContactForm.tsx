"use client";

import { useState } from "react";
import Button from "@/components/ui/Button";
import { Field, Select, TextInput } from "@/components/ui/fields";
import { CONTACT_TYPES, type Person } from "@/lib/crm";

export interface ContactValues {
  name: string | null;
  email: string | null;
  organization: string | null;
  contact_type: string | null;
  tags: string[];
}

/** Add an outside contact, or edit a person. An app user's name and email come from their account. */
export default function ContactForm({
  person,
  busy,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  person?: Person;
  busy: boolean;
  submitLabel: string;
  onSubmit: (values: ContactValues) => void;
  onCancel: () => void;
}) {
  const appUser = !!person?.user_id;
  const [name, setName] = useState(person?.name ?? "");
  const [email, setEmail] = useState(person?.email ?? "");
  const [organization, setOrganization] = useState(person?.organization ?? "");
  const [type, setType] = useState(person?.contact_type ?? "");
  const [tags, setTags] = useState(person?.tags.join(", ") ?? "");

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit({
          name: appUser ? null : name,
          email: appUser ? null : email,
          organization,
          contact_type: type || null,
          tags: tags.split(",").map((t) => t.trim()).filter(Boolean),
        });
      }}
    >
      {!appUser && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name">
            <TextInput value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Email">
            <TextInput type="email" value={email} maxLength={254} onChange={(e) => setEmail(e.target.value)} />
          </Field>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Organization" optional>
          <TextInput value={organization} maxLength={120} onChange={(e) => setOrganization(e.target.value)} />
        </Field>
        <Field label="Type" optional>
          <Select value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">None</option>
            {CONTACT_TYPES.map((t) => (
              <option key={t.value} value={t.value}>{t.label}</option>
            ))}
          </Select>
        </Field>
      </div>
      <Field label="Tags" optional hint="Separate with commas.">
        <TextInput value={tags} onChange={(e) => setTags(e.target.value)} />
      </Field>
      <div className="flex gap-2">
        <Button type="submit" loading={busy} disabled={!appUser && !name.trim() && !email.trim()}>{submitLabel}</Button>
        <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}
