export const CURRENT_TERMS_VERSION = "2026-08-01";
export const CURRENT_PRIVACY_VERSION = "2026-12-16";

// Shown under "What's changed" when someone is asked to accept a new version. Whenever you
// bump a version above, rewrite its summary in plain words. Empty hides it for that document.
export const LEGAL_CHANGES: Record<"terms" | "privacy", string> = {
  terms: "",
  privacy:
    "We may now email you about partnerships and marketing opportunities, and you can turn that off " +
    "at any time in account settings. You can also choose to add a phone number and the cities " +
    "you're interested in.",
};

export function formatLegalVersion(version: string): string {
  const [year, month] = version.split("-").map(Number);
  return new Date(year, month - 1, 1).toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
  });
}
