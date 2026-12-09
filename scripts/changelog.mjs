// CHANGELOG.md handling shared by build.mjs, bump.mjs and the tests.
const UNRELEASED = /^## \[Unreleased\]\s*$/i;

/** Keeps only the first "## [Unreleased]" heading; repeated ones are dropped, their notes stay. */
export function normalize(text) {
  let seen = false;
  const lines = text.split("\n").filter((l) => {
    if (!UNRELEASED.test(l)) return true;
    if (seen) return false;
    return (seen = true);
  });
  return lines.join("\n").replace(/\n{3,}/g, "\n\n");
}

/** The notes under "## [name]", or "" if there are none. */
export function section(text, name) {
  const lines = normalize(text).split("\n");
  const start = lines.findIndex((l) => l === `## [${name}]` || l.startsWith(`## [${name}] `));
  if (start < 0) return "";
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => l.startsWith("## "));
  return rest.slice(0, end < 0 ? rest.length : end).join("\n").trim();
}

/** Moves the notes under "## [Unreleased]" into a new "## [version] - date" section. */
export function release(text, version, date) {
  const body = section(text, "Unreleased");
  if (!body) throw new Error("CHANGELOG.md has no entries under ## [Unreleased]. Describe the changes first.");
  const clean = normalize(text);
  const head = clean.indexOf("## [Unreleased]");
  const next = clean.indexOf("\n## ", head + 1);
  const tail = next < 0 ? "" : clean.slice(next);
  return `${clean.slice(0, head)}## [Unreleased]\n\n## [${version}] - ${date}\n\n${body}\n${tail}`;
}
