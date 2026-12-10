// Validates src/data/release-notes.json. Run from CI and by the /release skill.
// Usage:
//   node scripts/check-release-notes.mjs                 shape check only
//   node scripts/check-release-notes.mjs --base <file>   also require new "unreleased" bullets vs the base copy
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const file = path.join(here, "..", "src", "data", "release-notes.json");
const errors = [];

let notes;
try {
  notes = JSON.parse(fs.readFileSync(file, "utf8"));
} catch (e) {
  console.error(`release-notes.json is not valid JSON: ${e.message}`);
  process.exit(1);
}

const isText = (s) => typeof s === "string" && s.trim().length > 0;
const bad = (s) => (/—|–/.test(s) ? "contains an em or en dash" : null);

if (!Array.isArray(notes.unreleased)) errors.push('"unreleased" must be an array');
if (!Array.isArray(notes.releases)) errors.push('"releases" must be an array');

for (const s of notes.unreleased ?? []) {
  if (!isText(s)) errors.push(`unreleased has an empty or non-string bullet`);
  else if (bad(s)) errors.push(`unreleased bullet "${s.slice(0, 40)}" ${bad(s)}`);
}

let prevDate = "9999-99-99";
for (const r of notes.releases ?? []) {
  const tag = `release ${r?.version ?? "?"}`;
  if (!isText(r.version)) errors.push(`${tag}: missing version`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date ?? "")) errors.push(`${tag}: date must be YYYY-MM-DD`);
  else {
    if (r.date > prevDate) errors.push(`${tag}: releases must be newest first`);
    prevDate = r.date;
  }
  if (r.title !== undefined && !isText(r.title)) errors.push(`${tag}: title is empty`);
  if (r.sections !== undefined && r.items !== undefined) errors.push(`${tag}: use items or sections, not both`);
  const sections = Array.isArray(r.sections) ? r.sections : [{ items: r.items }];
  if (r.sections !== undefined) {
    if (!Array.isArray(r.sections) || r.sections.length === 0) errors.push(`${tag}: sections must be a non-empty array`);
    for (const sec of sections) {
      if (!isText(sec.heading)) errors.push(`${tag}: section is missing a heading`);
      else if (bad(sec.heading)) errors.push(`${tag}: heading "${sec.heading}" ${bad(sec.heading)}`);
    }
  }
  if (sections.some((sec) => !Array.isArray(sec.items) || sec.items.length === 0)) {
    errors.push(`${tag}: needs at least one item`);
  }
  for (const s of sections.flatMap((sec) => sec.items ?? [])) {
    if (!isText(s)) errors.push(`${tag}: empty bullet`);
    else if (bad(s)) errors.push(`${tag}: bullet "${s.slice(0, 40)}" ${bad(s)}`);
  }
}

const versions = (notes.releases ?? []).map((r) => r.version);
if (new Set(versions).size !== versions.length) errors.push("duplicate release versions");

const baseIdx = process.argv.indexOf("--base");
if (baseIdx !== -1) {
  let base = { unreleased: [] };
  try {
    base = JSON.parse(fs.readFileSync(process.argv[baseIdx + 1], "utf8"));
  } catch {
    // base branch has no notes file yet: treat everything as new
  }
  const before = new Set(base.unreleased ?? []);
  const added = (notes.unreleased ?? []).filter((s) => !before.has(s));
  const stamped = (notes.releases ?? []).length > (base.releases ?? []).length;
  if (added.length === 0 && !stamped) {
    errors.push(
      "This PR changes frontend code but adds no bullet to \"unreleased\" in src/data/release-notes.json. " +
        "Add a short user-facing line, or add the no-release-notes label to the PR.",
    );
  }
}

if (errors.length) {
  for (const e of errors) console.error(`- ${e}`);
  process.exit(1);
}
console.log("release-notes.json OK");
