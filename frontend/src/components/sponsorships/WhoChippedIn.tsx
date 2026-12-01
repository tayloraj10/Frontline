import { Section } from "@/components/ui/PageShell";

export interface Contributor {
  name: string;
  amount_cents: number;
  is_sponsor?: boolean;
}

const usd = (c: number) => `$${(c / 100).toFixed(2)}`;

/** Everyone who put money into a site or area: the original sponsor plus anyone who used Add money. */
export default function WhoChippedIn({ contributors }: { contributors?: Contributor[] }) {
  if (!contributors || contributors.length === 0) return null;
  return (
    <Section title="Who chipped in">
      <ul className="space-y-2">
        {contributors.map((c, i) => (
          <li key={`${c.name}-${i}`} className="flex items-center justify-between gap-3 rounded-xl bg-zinc-900 px-4 py-3 text-sm">
            <span className="min-w-0 truncate font-semibold text-zinc-100">
              {c.name}
              {c.is_sponsor && <span className="ml-2 text-xs font-medium text-emerald-300">Sponsor</span>}
            </span>
            <span className="shrink-0 text-zinc-400">{usd(c.amount_cents)}</span>
          </li>
        ))}
      </ul>
    </Section>
  );
}
