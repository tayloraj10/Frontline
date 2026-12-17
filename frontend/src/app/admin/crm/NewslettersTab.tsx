"use client";

import { useState } from "react";
import Badge from "@/components/ui/Badge";
import Button from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import ConfirmModal from "@/components/ui/ConfirmModal";
import { Field, Note, Select, TextArea, TextInput } from "@/components/ui/fields";
import { EmptyState } from "@/components/ui/PageShell";
import Spinner from "@/components/ui/Spinner";
import { newsletterFetch, shortDate, type Newsletter, type NewslettersResponse } from "@/lib/crm";
import { uploadToR2 } from "@/lib/uploadToR2";
import { useCrmData } from "./useCrmData";

interface Draft {
  id: string | null;
  subject: string;
  body: string;
  image_url: string | null;
  pdf_url: string | null;
  market_id: string | null;
}

const EMPTY: Draft = { id: null, subject: "", body: "", image_url: null, pdf_url: null, market_id: null };

const BADGE = { draft: "neutral", sending: "pending", sent: "success", failed: "pending" } as const;

const toDraft = (n: Newsletter, id: string | null): Draft => ({
  id,
  subject: n.subject,
  body: n.body,
  image_url: n.image_url,
  pdf_url: n.pdf_url,
  market_id: n.market_id,
});

export default function NewslettersTab() {
  const { data, error, busy, run } = useCrmData<NewslettersResponse>("", newsletterFetch);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [dirty, setDirty] = useState(false);
  const [uploading, setUploading] = useState<"image_url" | "pdf_url" | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<"send" | "delete" | null>(null);

  if (!data) return error ? <p className="text-sm text-red-400">{error}</p> : <Spinner />;

  const audience = data.audiences.find((a) => a.market_id === (draft?.market_id ?? null)) ?? data.audiences[0];
  const blocked = data.missing_config.length > 0 || data.pending > 0;

  const open = (next: Draft | null) => {
    setDraft(next);
    setDirty(!!next && !next.id);
    setStatus(null);
    setUploadError(null);
  };
  const change = (patch: Partial<Draft>) => {
    setDraft((d) => d && { ...d, ...patch });
    setDirty(true);
    setStatus(null);
  };

  const upload = async (field: "image_url" | "pdf_url", file: File | undefined) => {
    if (!file) return;
    setUploading(field);
    setUploadError(null);
    try {
      change({ [field]: await uploadToR2(file, "newsletters") });
    } catch (e) {
      setUploadError(e instanceof Error ? e.message : "Upload failed.");
    } finally {
      setUploading(null);
    }
  };

  /** Saves the form if it changed, so a test or a send always uses what is on screen. */
  const save = async (current: Draft) => {
    if (current.id && !dirty) return current.id;
    const { id, ...body } = current;
    const saved = await newsletterFetch<Newsletter>(id ? `/${id}` : "", id ? "PUT" : "POST", body);
    setDraft(toDraft(saved, saved.id));
    setDirty(false);
    return saved.id;
  };

  const saveDraft = () =>
    run(async () => {
      await save(draft!);
      setStatus("Draft saved.");
    });

  const sendTest = () =>
    run(async () => {
      const id = await save(draft!);
      const { sent_to } = await newsletterFetch<{ sent_to: string }>(`/${id}/test`, "POST");
      setStatus(`Test sent to ${sent_to}.`);
    });

  const send = async () => {
    setConfirm(null);
    await run(async () => {
      const id = await save(draft!);
      await newsletterFetch(`/${id}/send`, "POST");
      open(null);
      setStatus("Newsletter sent.");
    });
  };

  const sync = () =>
    run(async () => {
      let pending = data.pending;
      let failed = 0;
      while (pending > 0) {
        const result = await newsletterFetch<{ synced: number; failed: number; pending: number }>("/sync", "POST");
        pending = result.pending;
        failed = result.failed;
        setStatus(`Syncing contacts, ${pending} left.`);
        if (result.synced === 0) break;
      }
      setStatus(pending ? `${pending} contacts still not synced (${failed} failed). Try again in a minute.` : "All contacts synced.");
    });

  const remove = async () => {
    setConfirm(null);
    await run(async () => {
      if (draft?.id) await newsletterFetch(`/${draft.id}`, "DELETE");
      open(null);
    });
  };

  const hasContent = !!draft && !!draft.subject.trim() && (!!draft.body.trim() || !!draft.image_url);

  const fileField = (field: "image_url" | "pdf_url", label: string, accept: string, hint: string) => (
    <Field label={label} hint={hint} optional>
      {draft?.[field] ? (
        <div className="flex items-center gap-2">
          <a href={draft[field]} target="_blank" rel="noreferrer" className="mr-auto text-sm font-semibold text-emerald-400">
            View file
          </a>
          <Button variant="ghost" onClick={() => change({ [field]: null })}>Remove</Button>
        </div>
      ) : (
        <TextInput type="file" accept={accept} disabled={!!uploading} onChange={(e) => upload(field, e.target.files?.[0])} />
      )}
      {uploading === field && <span className="text-xs text-zinc-500">Uploading...</span>}
    </Field>
  );

  return (
    <div className="flex flex-col gap-3">
      {!!data.missing_config.length && (
        <Note tone="warn">Sending is not set up yet. Missing on the server: {data.missing_config.join(", ")}.</Note>
      )}
      {data.pending > 0 && (
        <Note tone="warn">
          <p className="mb-2">
            {data.pending} {data.pending === 1 ? "contact has" : "contacts have"} changes that are not in Resend yet. Sync before sending.
          </p>
          <Button variant="secondary" loading={busy} disabled={data.missing_config.includes("RESEND_MARKETING_API_KEY")} onClick={sync}>
            Sync contacts
          </Button>
        </Note>
      )}
      {error && <p className="text-sm text-red-400">{error}</p>}
      {status && <p role="status" className="text-sm text-zinc-300">{status}</p>}

      {!draft && <Button onClick={() => open(EMPTY)}>New newsletter</Button>}

      {draft && (
        <Card padding="md" className="flex flex-col gap-3">
          <Field label="Subject">
            <TextInput maxLength={200} value={draft.subject} onChange={(e) => change({ subject: e.target.value })} />
          </Field>
          <Field label="Message" hint="Plain text. Links you type are kept. An unsubscribe link and mailing address are added for you.">
            <TextArea rows={10} maxLength={20000} value={draft.body} onChange={(e) => change({ body: e.target.value })} />
          </Field>
          {fileField("image_url", "Image", "image/*", "A flyer or layout made elsewhere, shown in the email.")}
          {fileField("pdf_url", "PDF", "application/pdf", "Linked from the email with a button.")}
          {uploadError && <p className="text-sm text-red-400">{uploadError}</p>}
          <Field label="Send to">
            <Select value={draft.market_id ?? ""} onChange={(e) => change({ market_id: e.target.value || null })}>
              {data.audiences.map((a) => (
                <option key={a.market_id ?? ""} value={a.market_id ?? ""}>
                  {a.name} ({a.count})
                </option>
              ))}
            </Select>
          </Field>
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <Button
              loading={busy}
              disabled={!hasContent || blocked || !audience?.count || !!uploading}
              onClick={() => setConfirm("send")}
            >
              Send
            </Button>
            <Button variant="secondary" disabled={!hasContent || busy || !!uploading} onClick={sendTest}>Send test to me</Button>
            <Button variant="secondary" disabled={!draft.subject.trim() || busy || !!uploading} onClick={saveDraft}>Save draft</Button>
            <Button variant="ghost" onClick={() => open(null)}>Close</Button>
            {draft.id && <Button variant="destructive" disabled={busy} onClick={() => setConfirm("delete")}>Delete</Button>}
          </div>
        </Card>
      )}

      {!data.newsletters.length && !draft && <EmptyState title="No newsletters yet" body="Drafts and sent emails show up here." />}
      <ul className="flex flex-col gap-2">
        {data.newsletters.map((n) => (
          <li key={n.id} className="flex flex-col gap-2 rounded-2xl bg-zinc-900 px-4 py-3 sm:flex-row sm:items-center">
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-2">
                <span className="truncate text-sm font-semibold text-zinc-100">{n.subject}</span>
                <Badge variant={BADGE[n.status]}>{n.status}</Badge>
              </p>
              <p className="text-xs text-zinc-500">
                {n.status === "sent"
                  ? `Sent ${shortDate(n.sent_at)} to ${n.recipient_count} by ${n.sent_by_name ?? "an admin"}`
                  : `Edited ${shortDate(n.updated_at)}`}
                {" · "}
                {n.market_name ?? "Everyone opted in"}
              </p>
              {n.error && <p className="text-xs text-red-400">{n.error}</p>}
            </div>
            {n.status === "draft" ? (
              <Button variant="secondary" onClick={() => open(toDraft(n, n.id))}>Edit</Button>
            ) : (
              <Button variant="ghost" onClick={() => open(toDraft(n, null))}>Copy to new draft</Button>
            )}
          </li>
        ))}
      </ul>

      <ConfirmModal
        open={confirm === "send"}
        title="Send this newsletter?"
        message={`It goes to ${audience?.count ?? 0} ${audience?.count === 1 ? "person" : "people"} (${audience?.name}). This cannot be undone.`}
        confirmLabel="Send"
        destructive={false}
        onCancel={() => setConfirm(null)}
        onConfirm={send}
      />
      <ConfirmModal
        open={confirm === "delete"}
        title="Delete this draft?"
        message="This cannot be undone."
        confirmLabel="Delete"
        onCancel={() => setConfirm(null)}
        onConfirm={remove}
      />
    </div>
  );
}
