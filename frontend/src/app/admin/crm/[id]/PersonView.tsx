"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import Avatar from "@/components/ui/Avatar";
import Badge from "@/components/ui/Badge";
import Button from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import ConfirmModal from "@/components/ui/ConfirmModal";
import { TextArea, TextInput } from "@/components/ui/fields";
import { Section } from "@/components/ui/PageShell";
import Spinner from "@/components/ui/Spinner";
import StatTile from "@/components/ui/StatTile";
import { CONTACT_TYPES, PIPELINES, STAGES, crmFetch, money, shortDate, type Deal, type PersonDetail } from "@/lib/crm";
import { INTERESTS, USAGE_REASONS } from "@/lib/usageReasons";
import ContactForm from "../ContactForm";
import DealForm from "../DealForm";
import TaskRow from "../TaskRow";
import { useCrmData } from "../useCrmData";

const labelFor = (list: { key: string; label: string }[], keys: string[]) =>
  keys.map((k) => list.find((i) => i.key === k)?.label ?? k).join(", ");

export default function PersonView({ id }: { id: string }) {
  const router = useRouter();
  const { data, error, busy, run } = useCrmData<PersonDetail>(`/people/${id}`);
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState("");
  const [taskTitle, setTaskTitle] = useState("");
  const [taskDue, setTaskDue] = useState("");
  const [dealOpen, setDealOpen] = useState<Deal | "new" | null>(null);
  const [confirm, setConfirm] = useState<{ title: string; message: string; action: () => void } | null>(null);

  if (!data) return error ? <p className="text-sm text-red-400">{error}</p> : <Spinner />;

  const { person, groups, contributions, plus, timeline, notes, tasks, deals, markets } = data;
  const post = (path: string, body: unknown) => run(() => crmFetch(`/people/${id}/${path}`, "POST", body));
  const remove = (what: string, path: string) =>
    setConfirm({ title: `Delete ${what}?`, message: "This cannot be undone.", action: () => run(() => crmFetch(path, "DELETE")) });
  const type = CONTACT_TYPES.find((t) => t.value === person.contact_type)?.label;

  return (
    <div>
      <div className="mb-6 flex items-start gap-4">
        <Avatar avatarUrl={person.avatar_url} name={person.name ?? ""} size="lg" />
        <div className="min-w-0 flex-1">
          <h1 className="font-display text-2xl font-extrabold text-zinc-50 break-words">{person.name}</h1>
          <p className="break-all text-sm text-zinc-400">
            {person.email ? <a href={`mailto:${person.email}`}>{person.email}</a> : "No email"}
          </p>
          {person.username && (
            <Link href={`/profile/${person.username}`} className="text-sm font-semibold text-emerald-400">@{person.username}</Link>
          )}
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Badge variant={person.user_id ? "success" : "info"}>{person.user_id ? "App user" : "Outside contact"}</Badge>
            {type && <Badge variant="violet">{type}</Badge>}
            {plus && ["active", "trialing"].includes(plus.status) && <Badge variant="pending">Plus</Badge>}
            {person.tags.map((t) => (
              <Badge key={t} variant="neutral">{t}</Badge>
            ))}
          </div>
          {person.organization && <p className="mt-2 text-sm text-zinc-300">{person.organization}</p>}
        </div>
        <Button variant="secondary" onClick={() => setEditing((e) => !e)}>Edit</Button>
      </div>

      {error && <p className="mb-4 text-sm text-red-400">{error}</p>}
      {editing && (
        <Card padding="md" className="mb-6">
          <ContactForm
            person={person}
            busy={busy}
            submitLabel="Save"
            onCancel={() => setEditing(false)}
            onSubmit={async (values) => {
              if (await run(() => crmFetch(`/people/${id}`, "PATCH", values))) setEditing(false);
            }}
          />
        </Card>
      )}

      {person.user_id && (
        <Section title="In the app">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <StatTile value={person.contribution_count} label="Contributions" />
            <StatTile value={Math.round(person.points)} label="Points" />
            <StatTile value={shortDate(person.joined_at)} label="Joined" />
            <StatTile value={shortDate(person.last_active_at)} label="Last active" />
          </div>
          <div className="mt-3 flex flex-col gap-1 text-sm text-zinc-400">
            <p>Partnership emails: {person.marketing_opt_in ? "Opted in" : "Not opted in"}</p>
            {person.phone && <p>Phone: {person.phone}</p>}
            {!!person.market_ids.length && <p>Markets: {markets.filter((m) => person.market_ids.includes(m.id)).map((m) => m.name).join(", ")}</p>}
            {person.home_area && <p>Home area: {person.home_area}</p>}
            {!!person.interests.length && <p>Interests: {labelFor(INTERESTS, person.interests)}</p>}
            {!!person.usage_reasons.length && <p>Uses the app for: {labelFor(USAGE_REASONS, person.usage_reasons)}</p>}
            <p>
              Groups:{" "}
              {groups.length
                ? groups.map((g, i) => (
                    <span key={g.id}>
                      {i > 0 && ", "}
                      <Link href={`/groups/${g.slug}`} className="text-emerald-400">{g.name}</Link> ({g.role})
                    </span>
                  ))
                : "None"}
            </p>
            {contributions.map((c) => (
              <p key={`${c.campaign}-${c.type}`}>
                {c.campaign}: {c.total.toLocaleString()} {c.type} ({c.count} {c.count === 1 ? "entry" : "entries"})
              </p>
            ))}
          </div>
        </Section>
      )}

      <Section title="Follow-ups">
        <ul className="mb-2 flex flex-col gap-2">
          {tasks.map((t) => (
            <TaskRow
              key={t.id}
              task={t}
              busy={busy}
              onToggle={() => run(() => crmFetch(`/tasks/${t.id}`, "PATCH", { done: !t.done_at }))}
              onDelete={() => remove("follow-up", `/tasks/${t.id}`)}
            />
          ))}
        </ul>
        <form
          className="flex flex-col gap-2 sm:flex-row sm:items-center"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await post("tasks", { title: taskTitle, due_date: taskDue || null })) {
              setTaskTitle("");
              setTaskDue("");
            }
          }}
        >
          <TextInput aria-label="Follow-up" placeholder="Follow up about..." maxLength={200} value={taskTitle} onChange={(e) => setTaskTitle(e.target.value)} />
          <TextInput aria-label="Due date" type="date" className="sm:w-48" value={taskDue} onChange={(e) => setTaskDue(e.target.value)} />
          <Button type="submit" variant="secondary" disabled={!taskTitle.trim() || busy}>Add</Button>
        </form>
      </Section>

      <Section title="Notes">
        <form
          className="mb-2 flex flex-col items-start gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await post("notes", { body: note })) setNote("");
          }}
        >
          <TextArea aria-label="New note" placeholder="What did you talk about?" rows={3} maxLength={5000} value={note} onChange={(e) => setNote(e.target.value)} />
          <Button type="submit" variant="secondary" disabled={!note.trim() || busy}>Add note</Button>
        </form>
        <ul className="flex flex-col gap-2">
          {notes.map((n) => (
            <li key={n.id} className="rounded-2xl bg-zinc-900 px-4 py-3">
              <p className="whitespace-pre-wrap break-words text-sm text-zinc-200">{n.body}</p>
              <div className="flex items-center justify-between">
                <span className="text-xs text-zinc-500">{shortDate(n.created_at)}</span>
                <Button variant="ghost" onClick={() => remove("note", `/notes/${n.id}`)}>Delete</Button>
              </div>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Pipeline" action={<Button variant="secondary" onClick={() => setDealOpen("new")}>Add deal</Button>}>
        {dealOpen && (
          <Card padding="md" className="mb-2">
            <DealForm
              key={dealOpen === "new" ? "new" : dealOpen.id}
              deal={dealOpen === "new" ? undefined : dealOpen}
              busy={busy}
              onCancel={() => setDealOpen(null)}
              onSubmit={async (values) => {
                const ok =
                  dealOpen === "new"
                    ? await post("deals", values)
                    : await run(() => crmFetch(`/deals/${dealOpen.id}`, "PATCH", values));
                if (ok) setDealOpen(null);
              }}
            />
          </Card>
        )}
        {!deals.length && !dealOpen && <p className="text-sm text-zinc-500">No funding, sponsor or partner conversations yet.</p>}
        <ul className="flex flex-col gap-2">
          {deals.map((d) => (
            <li key={d.id} className="flex items-center gap-2 rounded-2xl bg-zinc-900 px-4 py-2">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-zinc-100">{d.title}</p>
                <p className="text-xs text-zinc-500">
                  {[
                    PIPELINES.find((p) => p.value === d.pipeline)?.label,
                    STAGES.find((s) => s.value === d.stage)?.label,
                    d.amount_cents != null ? money(d.amount_cents) : null,
                    d.next_step ? `Next: ${d.next_step}` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              <Button variant="ghost" onClick={() => setDealOpen(d)}>Edit</Button>
              <Button variant="ghost" onClick={() => remove("deal", `/deals/${d.id}`)}>Delete</Button>
            </li>
          ))}
        </ul>
      </Section>

      {!!timeline.length && (
        <Section title="Timeline">
          <ul className="flex flex-col gap-1.5">
            {timeline.map((t, i) => (
              <li key={i} className="flex gap-3 text-sm">
                <span className="w-24 shrink-0 text-xs text-zinc-500">{shortDate(t.at)}</span>
                <span className="min-w-0 break-words text-zinc-300">{t.label}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {person.contact_id && (
        <Button
          variant="destructive"
          onClick={() =>
            setConfirm({
              title: person.user_id ? "Clear CRM data?" : "Delete contact?",
              message: person.user_id
                ? "Removes their tags, notes, follow-ups and deals. Their account is not touched."
                : "Removes this contact with their notes, follow-ups and deals.",
              action: async () => {
                if (await run(() => crmFetch(`/people/${id}`, "DELETE"))) {
                  if (!person.user_id) router.push("/admin?tab=crm");
                }
              },
            })
          }
        >
          {person.user_id ? "Clear CRM data" : "Delete contact"}
        </Button>
      )}

      <ConfirmModal
        open={!!confirm}
        title={confirm?.title ?? ""}
        message={confirm?.message ?? ""}
        confirmLabel="Delete"
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          confirm?.action();
          setConfirm(null);
        }}
      />
    </div>
  );
}
