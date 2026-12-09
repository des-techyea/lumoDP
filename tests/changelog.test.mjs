// Release notes must reach the update manifest, even if "## [Unreleased]" was typed twice.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { normalize, section, release } from "../scripts/changelog.mjs";

const DOUBLE = "# Changelog\n\n## [Unreleased]\n\n## [Unreleased]\n### Fixed\n- A\n\n## [1.0.0] - 2026-01-01\n\n- Old\n";

test("a repeated Unreleased heading does not end up inside the new version", () => {
  const out = release(DOUBLE, "1.0.1", "2026-02-02");
  assert.equal(out.match(/## \[Unreleased\]/g).length, 1);
  assert.equal(section(out, "1.0.1"), "### Fixed\n- A");
  assert.equal(section(out, "1.0.0"), "- Old");
  assert.equal(section(out, "Unreleased"), "");
});

test("releasing without notes is refused", () => {
  assert.throws(() => release("## [Unreleased]\n\n## [1.0.0]\n\n- Old\n", "1.0.1", "2026-02-02"), /no entries/);
});

test("the current version has release notes and the file is tidy", () => {
  const read = (f) => fs.readFileSync(new URL("../" + f, import.meta.url), "utf8");
  const text = read("CHANGELOG.md");
  assert.ok(section(text, JSON.parse(read("package.json")).version));
  assert.equal(normalize(text), text);
});
