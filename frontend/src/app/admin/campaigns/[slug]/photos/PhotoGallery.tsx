"use client";

import { useEffect, useMemo, useState } from "react";
import Lightbox from "@/components/Lightbox";
import Button from "@/components/ui/Button";
import Spinner from "@/components/ui/Spinner";
import { ChoiceChips, Select } from "@/components/ui/fields";

type Kind = "event_header" | "event" | "individual" | "route" | "report" | "report_before" | "report_after";

interface Photo {
  url: string;
  kind: Kind;
  scope: "group" | "individual" | null;
  taken_at: string | null;
  event_title: string | null;
  group_id: string | null;
  group_name: string | null;
  uploaded_by: string | null;
  flagged: boolean;
}

type KindFilter = "all" | "event_header" | "event" | "individual" | "route" | "report" | "before_after";
type ScopeFilter = "all" | "group" | "individual";

const KIND_LABELS: Record<Kind, string> = {
  event_header: "Event header",
  event: "Taken at event",
  individual: "Individual cleanup",
  route: "Route",
  report: "Trash report",
  report_before: "Before",
  report_after: "After",
};

const KIND_FILTERS: { value: KindFilter; label: string; kinds: Kind[] }[] = [
  { value: "all", label: "All", kinds: Object.keys(KIND_LABELS) as Kind[] },
  { value: "event", label: "Taken at event", kinds: ["event"] },
  { value: "event_header", label: "Event headers", kinds: ["event_header"] },
  { value: "individual", label: "Individual cleanups", kinds: ["individual"] },
  { value: "route", label: "Routes", kinds: ["route"] },
  { value: "report", label: "Trash reports", kinds: ["report"] },
  { value: "before_after", label: "Before and after", kinds: ["report_before", "report_after"] },
];

const PAGE_SIZE = 60;

function caption(p: Photo) {
  const date = p.taken_at ? new Date(p.taken_at).toLocaleDateString() : null;
  return [p.event_title, p.group_name, date, p.uploaded_by && `by ${p.uploaded_by}`].filter(Boolean).join(" · ");
}

export default function PhotoGallery({
  campaignId,
  viewerUserId,
  fastapiUrl,
}: {
  campaignId: string;
  viewerUserId: string;
  fastapiUrl: string;
}) {
  const [photos, setPhotos] = useState<Photo[] | null>(null);
  const [error, setError] = useState(false);
  const [kind, setKind] = useState<KindFilter>("all");
  const [scope, setScope] = useState<ScopeFilter>("all");
  const [groupId, setGroupId] = useState("");
  const [oldestFirst, setOldestFirst] = useState(false);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [openIndex, setOpenIndex] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`${fastapiUrl}/api/campaigns/${campaignId}/dashboard/photos?viewer_user_id=${viewerUserId}`)
      .then((res) => {
        if (!res.ok) throw new Error();
        return res.json();
      })
      .then((data: Photo[]) => {
        if (!cancelled) setPhotos(data);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [campaignId, viewerUserId, fastapiUrl]);

  const groups = useMemo(() => {
    const byId = new Map<string, string>();
    for (const p of photos ?? []) if (p.group_id && p.group_name) byId.set(p.group_id, p.group_name);
    return [...byId].sort((a, b) => a[1].localeCompare(b[1]));
  }, [photos]);

  // Group and who filters apply first so each type chip can show how many it would match.
  const scoped = useMemo(
    () => (photos ?? []).filter((p) => (scope === "all" || p.scope === scope) && (!groupId || p.group_id === groupId)),
    [photos, scope, groupId],
  );

  const visible = useMemo(() => {
    const kinds = KIND_FILTERS.find((f) => f.value === kind)!.kinds;
    const matches = scoped.filter((p) => kinds.includes(p.kind));
    return oldestFirst ? matches.reverse() : matches;
  }, [scoped, kind, oldestFirst]);

  const resetPaging = () => {
    setLimit(PAGE_SIZE);
    setOpenIndex(null);
  };

  if (error) return <p className="text-sm text-red-400">Could not load photos.</p>;
  if (!photos) return <Spinner />;

  return (
    <div className="flex flex-col gap-4">
      <ChoiceChips
        value={kind}
        options={KIND_FILTERS.map((f) => ({
          value: f.value,
          label: `${f.label} (${scoped.filter((p) => f.kinds.includes(p.kind)).length})`,
        }))}
        onChange={(v) => {
          setKind(v);
          resetPaging();
        }}
      />

      <div className="grid gap-3 sm:grid-cols-3">
        <Select
          aria-label="Group or individual"
          value={scope}
          onChange={(e) => {
            setScope(e.target.value as ScopeFilter);
            setGroupId("");
            resetPaging();
          }}
        >
          <option value="all">Group and individual</option>
          <option value="group">Group only</option>
          <option value="individual">Individual only</option>
        </Select>
        <Select
          aria-label="Group"
          value={groupId}
          onChange={(e) => {
            setGroupId(e.target.value);
            setScope("all");
            resetPaging();
          }}
        >
          <option value="">Any group</option>
          {groups.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </Select>
        <Select
          aria-label="Sort order"
          value={oldestFirst ? "oldest" : "newest"}
          onChange={(e) => {
            setOldestFirst(e.target.value === "oldest");
            resetPaging();
          }}
        >
          <option value="newest">Newest first</option>
          <option value="oldest">Oldest first</option>
        </Select>
      </div>

      {visible.length === 0 ? (
        <p className="text-sm text-zinc-500">No photos match these filters.</p>
      ) : (
        <ul className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
          {visible.slice(0, limit).map((p, i) => (
            <li key={p.url}>
              <button
                type="button"
                onClick={() => setOpenIndex(i)}
                className="block w-full text-left rounded-2xl overflow-hidden bg-zinc-900 active:scale-[0.98] transition-transform duration-150 touch-manipulation"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={p.url} alt={caption(p) || KIND_LABELS[p.kind]} loading="lazy" className="w-full aspect-square object-cover" />
                <span className="block px-3 py-2">
                  <span className="block text-xs font-semibold text-zinc-200">
                    {KIND_LABELS[p.kind]}
                    {p.flagged && <span className="text-amber-400"> · Flagged</span>}
                  </span>
                  <span className="block text-[11px] text-zinc-500 truncate">{caption(p)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {visible.length > limit && (
        <Button variant="secondary" onClick={() => setLimit(limit + PAGE_SIZE)}>
          Show more ({visible.length - limit} left)
        </Button>
      )}

      {openIndex !== null && (
        <Lightbox
          images={visible.map((p) => p.url)}
          index={openIndex}
          onClose={() => setOpenIndex(null)}
          onNavigate={setOpenIndex}
          renderActions={(url, i) => (
            <div className="flex flex-col items-center gap-1 text-center">
              <p className="text-xs text-zinc-400">{[KIND_LABELS[visible[i].kind], caption(visible[i])].filter(Boolean).join(" · ")}</p>
              <a href={url} target="_blank" rel="noopener noreferrer" className="text-sm font-semibold text-emerald-400 hover:text-emerald-300 py-2">
                Open original
              </a>
            </div>
          )}
        />
      )}
    </div>
  );
}
