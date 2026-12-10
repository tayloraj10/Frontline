"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import ReportPhotoButton from "@/components/ReportPhotoButton";
import { Section } from "@/components/ui/PageShell";
import { cn } from "@/lib/cn";
import { getTeamEventPhotos, type TeamEventPhoto } from "@/lib/teamEvents";

const Lightbox = dynamic(() => import("@/components/Lightbox"), { ssr: false });

const PAGE_SIZE = 12;

export default function EventPhotoGallery({
  teamEventId,
  teams,
  userId,
}: {
  teamEventId: string;
  teams: { id: string; name: string }[];
  userId: string | null;
}) {
  const [photos, setPhotos] = useState<TeamEventPhoto[] | null>(null);
  const [teamId, setTeamId] = useState<string | null>(null);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [openIndex, setOpenIndex] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    getTeamEventPhotos(teamEventId, userId)
      .then((p) => !cancelled && setPhotos(p))
      .catch(() => !cancelled && setPhotos([]));
    return () => {
      cancelled = true;
    };
  }, [teamEventId, userId]);

  if (!photos) return null;

  const teamName = new Map(teams.map((t) => [t.id, t.name]));
  const filtered = teamId ? photos.filter((p) => p.team_id === teamId) : photos;
  const shown = filtered.slice(0, limit);

  const selectTeam = (id: string | null) => {
    setTeamId(id);
    setLimit(PAGE_SIZE);
  };

  const chip = (id: string | null, label: string) => (
    <button
      key={id ?? "all"}
      type="button"
      onClick={() => selectTeam(id)}
      aria-pressed={teamId === id}
      className={cn(
        "min-h-10 shrink-0 rounded-full px-4 text-sm font-medium touch-manipulation transition-[background-color,color,transform] duration-150 active:scale-[0.95]",
        teamId === id ? "bg-zinc-100 text-zinc-900" : "bg-zinc-800 text-zinc-300 hover:bg-zinc-700",
      )}
    >
      {label}
    </button>
  );

  return (
    <Section title="Photos" className="mb-0">
      {photos.length === 0 ? (
        <p className="text-sm text-zinc-500">No photos yet. Photos from event submissions show up here.</p>
      ) : (
        <div className="space-y-3">
          <div className="flex gap-2 overflow-x-auto pb-1">
            {chip(null, "All teams")}
            {teams.map((t) => chip(t.id, t.name))}
          </div>

          {filtered.length === 0 ? (
            <p className="text-sm text-zinc-500">No photos from this team yet.</p>
          ) : (
            <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4">
              {shown.map((p, i) => (
                <button
                  key={`${p.content_id}-${p.url}`}
                  type="button"
                  onClick={() => setOpenIndex(i)}
                  aria-label={`Enlarge photo from ${teamName.get(p.team_id ?? "") ?? "the event"}`}
                  className="aspect-square overflow-hidden rounded-xl bg-zinc-900 touch-manipulation transition-transform duration-150 active:scale-[0.97]"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p.url} alt="" loading="lazy" className="h-full w-full object-cover" />
                </button>
              ))}
            </div>
          )}

          {filtered.length > limit && (
            <button
              type="button"
              onClick={() => setLimit((n) => n + PAGE_SIZE)}
              className="min-h-11 w-full rounded-full bg-zinc-800 text-sm font-semibold text-zinc-200 touch-manipulation hover:bg-zinc-700"
            >
              Show more ({filtered.length - limit})
            </button>
          )}
        </div>
      )}

      {openIndex !== null && filtered[openIndex] && (
        <Lightbox
          images={filtered.map((p) => p.url)}
          index={openIndex}
          onClose={() => setOpenIndex(null)}
          onNavigate={setOpenIndex}
          renderActions={(url, i) => {
            const p = filtered[i];
            const name = p.display_name || p.username;
            return (
              <div className="flex flex-col items-center gap-2">
                <p className="text-center text-sm text-zinc-300">
                  {p.username ? (
                    <Link href={`/users/${p.username}`} className="font-semibold hover:underline">
                      {name}
                    </Link>
                  ) : (
                    name
                  )}
                  {p.team_id && teamName.has(p.team_id) && ` · ${teamName.get(p.team_id)}`}
                </p>
                <ReportPhotoButton
                  key={url}
                  contentType={p.content_type}
                  contentId={p.content_id}
                  photoUrl={url}
                  userId={userId}
                  onHidden={() => {
                    setOpenIndex(null);
                    setPhotos((all) => all && all.filter((x) => x.url !== url));
                  }}
                />
              </div>
            );
          }}
        />
      )}
    </Section>
  );
}
