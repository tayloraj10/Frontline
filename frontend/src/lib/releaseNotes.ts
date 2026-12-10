import data from "@/data/release-notes.json";

export type ReleaseSection = {
  heading: string;
  items: string[];
};

export type Release = {
  /** Version label shown to users. May cover several bumps, e.g. "0.3.4 and 0.3.5". */
  version: string;
  /** ISO date (YYYY-MM-DD) the release went out. */
  date: string;
  title?: string;
  /** A release has either a flat list of items or headed sections. */
  items?: string[];
  sections?: ReleaseSection[];
};

export type ReleaseNotes = {
  /** Bullets for changes merged since the last release. Stamped into a release by /release. */
  unreleased: string[];
  /** Newest first. */
  releases: Release[];
};

export const releaseNotes = data as ReleaseNotes;

/** Newest release, used for the unread dot. */
export const latestRelease: Release | undefined = releaseNotes.releases[0];

export const LAST_SEEN_KEY = "frontline:whatsNewSeen";

export function formatReleaseDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}
