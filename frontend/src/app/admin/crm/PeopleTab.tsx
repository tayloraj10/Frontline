"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import Avatar from "@/components/ui/Avatar";
import Badge from "@/components/ui/Badge";
import Button from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import ConfirmModal from "@/components/ui/ConfirmModal";
import { Field, Select, TextInput } from "@/components/ui/fields";
import { EmptyState } from "@/components/ui/PageShell";
import Spinner from "@/components/ui/Spinner";
import {
  CONTACT_TYPES,
  DEFAULT_FILTERS,
  canEmail,
  crmFetch,
  filterPeople,
  shortDate,
  toCsv,
  type Filters,
  type Named,
  type PeopleResponse,
} from "@/lib/crm";
import { INTERESTS, USAGE_REASONS } from "@/lib/usageReasons";
import ContactForm, { type ContactValues } from "./ContactForm";
import { useCrmData } from "./useCrmData";

const PAGE_SIZE = 50;
const STORAGE_KEY = "crm.filters";

/** This tab only renders in the browser (see CrmView), so sessionStorage is always there. */
function storedFilters(): Filters {
  try {
    return { ...DEFAULT_FILTERS, ...JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "{}") };
  } catch {
    return DEFAULT_FILTERS;
  }
}

interface SavedFilter {
  id: string;
  name: string;
  filters: Partial<Filters>;
}

export default function PeopleTab() {
  const router = useRouter();
  const { data, error, busy, run } = useCrmData<PeopleResponse>("/people");
  const saved = useCrmData<SavedFilter[]>("/filters");
  const [filters, setFilters] = useState<Filters>(storedFilters);
  const [showFilters, setShowFilters] = useState(false);
  const [adding, setAdding] = useState(false);
  const [shown, setShown] = useState(PAGE_SIZE);
  const [filterName, setFilterName] = useState("");
  const [savedId, setSavedId] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  const people = useMemo(() => filterPeople(data?.people ?? [], filters), [data, filters]);
  const tags = useMemo(() => [...new Set((data?.people ?? []).flatMap((p) => p.tags))].sort(), [data]);

  if (!data) return error ? <p className="text-sm text-red-400">{error}</p> : <Spinner />;

  const apply = (next: Filters) => {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    setFilters(next);
    setShown(PAGE_SIZE);
    setStatus(null);
  };
  const set = <K extends keyof Filters>(key: K, value: Filters[K]) => apply({ ...filters, [key]: value });
  const activeCount = (Object.keys(filters) as (keyof Filters)[]).filter(
    (k) => k !== "search" && k !== "sort" && filters[k] !== DEFAULT_FILTERS[k]
  ).length;
  const emailable = people.filter(canEmail);
  const leftOut = people.filter((p) => p.email).length - emailable.length;
  const leftOutNote = leftOut ? ` Left out ${leftOut} who did not opt in to emails.` : "";

  const logExport = (kind: "copy" | "csv", count: number) =>
    crmFetch("/exports", "POST", { kind, filters, row_count: count }).catch(() =>
      setStatus("Exported, but the export could not be logged.")
    );

  const copyEmails = async () => {
    try {
      await navigator.clipboard.writeText(emailable.map((p) => p.email).join(", "));
    } catch {
      setStatus("Could not copy. Use Download CSV instead.");
      return;
    }
    setStatus(`Copied ${emailable.length} emails.${leftOutNote}`);
    logExport("copy", emailable.length);
  };

  const downloadCsv = () => {
    const url = URL.createObjectURL(new Blob([toCsv(emailable, data.groups, data.markets)], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `crm-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    setStatus(`Downloaded ${emailable.length} people.${leftOutNote}`);
    logExport("csv", emailable.length);
  };

  const addContact = async (values: ContactValues) => {
    await run(async () => {
      const created = await crmFetch<{ id: string }>("/contacts", "POST", values);
      router.push(`/admin/crm/${created.id}`);
    });
  };

  const select = (label: string, key: keyof Filters, options: Named[]) => (
    <Field label={label}>
      <Select value={filters[key]} onChange={(e) => set(key, e.target.value)}>
        <option value="">Any</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>{o.name}</option>
        ))}
      </Select>
    </Field>
  );
  const input = (label: string, key: keyof Filters, type: "number" | "date" | "text") => (
    <Field label={label}>
      <TextInput type={type} min={type === "number" ? 0 : undefined} value={filters[key]} onChange={(e) => set(key, e.target.value)} />
    </Field>
  );
  const fromKeys = (list: { key: string; label: string }[]) => list.map((i) => ({ id: i.key, name: i.label }));

  return (
    <div className="flex flex-col gap-3">
      <TextInput
        type="search"
        aria-label="Search people"
        placeholder="Search name, username, email or organization"
        value={filters.search}
        onChange={(e) => set("search", e.target.value)}
      />
      <div className="grid gap-2 sm:grid-cols-3">
        <Select aria-label="Sort by" value={filters.sort} onChange={(e) => set("sort", e.target.value as Filters["sort"])}>
          <option value="joined">Newest first</option>
          <option value="active">Recently active</option>
          <option value="contributions">Most contributions</option>
          <option value="points">Most points</option>
          <option value="name">Name</option>
        </Select>
        <Button variant="secondary" onClick={() => setShowFilters((s) => !s)}>
          {showFilters ? "Hide filters" : activeCount ? `Filters (${activeCount})` : "Filters"}
        </Button>
        <Button variant="secondary" onClick={() => setAdding((a) => !a)}>Add contact</Button>
      </div>

      {adding && (
        <Card padding="md">
          <ContactForm busy={busy} submitLabel="Add contact" onSubmit={addContact} onCancel={() => setAdding(false)} />
        </Card>
      )}

      {showFilters && (
        <Card padding="md" className="flex flex-col gap-3">
          {!!saved.data?.length && (
            <div className="flex items-end gap-2">
              <div className="min-w-0 flex-1">
                <Field label="Saved filters">
                  <Select
                    value={savedId}
                    onChange={(e) => {
                      setSavedId(e.target.value);
                      const match = saved.data?.find((s) => s.id === e.target.value);
                      if (match) apply({ ...DEFAULT_FILTERS, ...match.filters });
                    }}
                  >
                    <option value="">Choose one</option>
                    {saved.data.map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </Select>
                </Field>
              </div>
              {savedId && <Button variant="ghost" onClick={() => setConfirmDelete(true)}>Delete</Button>}
            </div>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Who">
              <Select value={filters.who} onChange={(e) => set("who", e.target.value as Filters["who"])}>
                <option value="all">Everyone</option>
                <option value="users">App users</option>
                <option value="outside">Outside contacts</option>
              </Select>
            </Field>
            {select("Group", "group", data.groups)}
            {select("Campaign", "campaign", data.campaigns)}
            {select("Type", "type", CONTACT_TYPES.map((t) => ({ id: t.value, name: t.label })))}
            {select("Tag", "tag", tags.map((t) => ({ id: t, name: t })))}
            {select("Interest", "interest", fromKeys(INTERESTS))}
            {select("Uses the app for", "reason", fromKeys(USAGE_REASONS))}
            {input("Home area contains", "homeArea", "text")}
            {select("Market", "market", data.markets)}
            {select("Partnership emails", "optIn", [{ id: "yes", name: "Opted in" }, { id: "no", name: "Not opted in" }])}
            {input("At least this many contributions", "minContributions", "number")}
            {input("At least this many points", "minPoints", "number")}
            {input("Joined on or after", "joinedAfter", "date")}
            {input("Joined on or before", "joinedBefore", "date")}
            {input("Active in the last (days)", "activeWithin", "number")}
            {input("Quiet for at least (days)", "inactiveFor", "number")}
          </div>
          <form
            className="flex flex-col gap-2 sm:flex-row sm:items-center"
            onSubmit={async (e) => {
              e.preventDefault();
              const ok = await saved.run(() => crmFetch("/filters", "POST", { name: filterName, filters }));
              if (ok) setFilterName("");
            }}
          >
            <TextInput aria-label="Name for these filters" placeholder="Name these filters" maxLength={60} value={filterName} onChange={(e) => setFilterName(e.target.value)} />
            <Button type="submit" variant="secondary" loading={saved.busy} disabled={!filterName.trim()}>Save</Button>
            <Button type="button" variant="ghost" onClick={() => { setSavedId(""); apply(DEFAULT_FILTERS); }}>Clear all</Button>
          </form>
        </Card>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <p className="mr-auto text-sm text-zinc-400">
          {people.length} {people.length === 1 ? "person" : "people"}
        </p>
        <Button variant="secondary" disabled={!emailable.length} onClick={copyEmails}>Copy emails</Button>
        <Button variant="secondary" disabled={!emailable.length} onClick={downloadCsv}>Download CSV</Button>
      </div>
      {status && <p role="status" className="text-sm text-zinc-300">{status}</p>}
      {(error || saved.error) && <p className="text-sm text-red-400">{error || saved.error}</p>}

      {!people.length && <EmptyState title="Nobody matches" body="Try removing a filter." />}
      <ul className="flex flex-col gap-2">
        {people.slice(0, shown).map((p) => (
          <li key={p.id}>
            <Link href={`/admin/crm/${p.id}`} className="flex items-center gap-3 rounded-2xl bg-zinc-900 px-4 py-3 hover:bg-zinc-800">
              <Avatar avatarUrl={p.avatar_url} name={p.name ?? ""} size="md" />
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2">
                  <span className="truncate text-sm font-semibold text-zinc-100">{p.name}</span>
                  {!p.user_id && <Badge variant="info">Outside</Badge>}
                </p>
                <p className="truncate text-xs text-zinc-500">{[p.email, p.organization].filter(Boolean).join(" · ")}</p>
                {!!p.tags.length && <p className="truncate text-xs text-emerald-400">{p.tags.join(", ")}</p>}
              </div>
              {p.user_id && (
                <div className="shrink-0 text-right text-xs text-zinc-500">
                  <p className="text-zinc-300">{p.contribution_count} logged · {Math.round(p.points)} pts</p>
                  <p>Active {shortDate(p.last_active_at)}</p>
                </div>
              )}
            </Link>
          </li>
        ))}
      </ul>
      {people.length > shown && (
        <Button variant="ghost" onClick={() => setShown((n) => n + PAGE_SIZE)}>Show more</Button>
      )}

      <ConfirmModal
        open={confirmDelete}
        title="Delete saved filter?"
        message="The people in it are not affected."
        confirmLabel="Delete"
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => {
          setConfirmDelete(false);
          saved.run(() => crmFetch(`/filters/${savedId}`, "DELETE"));
          setSavedId("");
        }}
      />
    </div>
  );
}
