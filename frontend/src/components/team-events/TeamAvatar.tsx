import { resolveTeamColor } from "@/lib/teamColors";

/** A team's logo, or its initial on the team color when it has none. */
export default function TeamAvatar({ name, color, logoUrl }: { name: string; color: string | null; logoUrl?: string | null }) {
  const hex = resolveTeamColor(color);
  if (logoUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={logoUrl} alt="" className="h-11 w-11 shrink-0 rounded-full object-cover" style={{ boxShadow: `0 0 0 2px ${hex}` }} />
    );
  }
  return (
    <span
      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full font-display text-lg font-extrabold text-zinc-950"
      style={{ backgroundColor: hex }}
    >
      {name.replace(/^the /i, "")[0]?.toUpperCase()}
    </span>
  );
}
