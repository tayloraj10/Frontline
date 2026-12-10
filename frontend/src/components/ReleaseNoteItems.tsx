import type { Release } from "@/lib/releaseNotes";

function Bullets({ items }: { items: string[] }) {
  return (
    <ul className="flex flex-col gap-2 text-sm text-zinc-300 leading-relaxed">
      {items.map((item) => (
        <li key={item} className="flex gap-2">
          <span className="mt-2 w-1.5 h-1.5 rounded-full bg-emerald-400/70 shrink-0" />
          <span>{item}</span>
        </li>
      ))}
    </ul>
  );
}

/** Bullets of one release, under headings when the release has sections. */
export default function ReleaseNoteItems({ release }: { release: Release }) {
  if (!release.sections) return <Bullets items={release.items ?? []} />;
  return (
    <div className="flex flex-col gap-4">
      {release.sections.map((section) => (
        <section key={section.heading} className="flex flex-col gap-2">
          <h3 className="text-xs font-bold uppercase tracking-wide text-zinc-500">{section.heading}</h3>
          <Bullets items={section.items} />
        </section>
      ))}
    </div>
  );
}
