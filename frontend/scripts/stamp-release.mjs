// Stamps the "unreleased" bullets in src/data/release-notes.json into a new dated release
// and bumps the version in package.json. Used by the /release skill and the Release workflow.
// Usage: node scripts/stamp-release.mjs --bump patch|minor|major [--title "Optional title"]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const notesFile = path.join(here, "..", "src", "data", "release-notes.json");
const pkgFile = path.join(here, "..", "package.json");

const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
};
const bump = arg("bump") ?? "patch";
const title = arg("title");
if (!["patch", "minor", "major"].includes(bump)) {
  console.error('--bump must be "patch", "minor" or "major"');
  process.exit(1);
}

const notes = JSON.parse(fs.readFileSync(notesFile, "utf8"));
if (!notes.unreleased?.length) {
  console.error('Nothing to release: "unreleased" is empty.');
  process.exit(1);
}

const pkgText = fs.readFileSync(pkgFile, "utf8");
const m = pkgText.match(/"version":\s*"(\d+)\.(\d+)\.(\d+)"/);
if (!m) {
  console.error("Could not find a version in package.json");
  process.exit(1);
}
let [maj, min, pat] = [Number(m[1]), Number(m[2]), Number(m[3])];
if (bump === "major") [maj, min, pat] = [maj + 1, 0, 0];
else if (bump === "minor") [min, pat] = [min + 1, 0];
else pat += 1;
const version = `${maj}.${min}.${pat}`;

const release = { version, date: new Date().toISOString().slice(0, 10) };
if (title) release.title = title;
release.items = notes.unreleased;
notes.releases.unshift(release);
notes.unreleased = [];

fs.writeFileSync(notesFile, JSON.stringify(notes, null, 2) + "\n");
// Text replace so the rest of package.json (formatting, key order) is untouched.
fs.writeFileSync(pkgFile, pkgText.replace(/("version":\s*")\d+\.\d+\.\d+(")/, `$1${version}$2`));
console.log(`Stamped ${version} with ${release.items.length} items`);
