#!/usr/bin/env node
/*
 * Bump the version (semver) and roll the changelog.
 *   node scripts/bump.mjs patch|minor|major|<x.y.z> [--shell]
 * Moves everything under "## [Unreleased]" in CHANGELOG.md into a new "## [x.y.z] - date" section.
 * --shell also bumps dptoolkit.config.json shellVersion (needed when files in shell/ changed).
 */
import fs from "node:fs";
import path from "node:path";
import { release } from "./changelog.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const pkgFile = path.join(ROOT, "package.json"), cfgFile = path.join(ROOT, "dptoolkit.config.json"), clFile = path.join(ROOT, "CHANGELOG.md");
const pkg = JSON.parse(fs.readFileSync(pkgFile, "utf8"));
const arg = process.argv[2];
const bump = (v, kind) => {
  const [a, b, c] = v.split("-")[0].split(".").map(Number);
  if (kind === "major") return `${a + 1}.0.0`;
  if (kind === "minor") return `${a}.${b + 1}.0`;
  if (kind === "patch") return `${a}.${b}.${c + 1}`;
  if (/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(kind)) return kind;
  throw new Error("Usage: bump.mjs patch|minor|major|x.y.z [--shell]");
};
const prev = pkg.version;
const next = bump(prev, arg);

let cl;
try { cl = release(fs.readFileSync(clFile, "utf8"), next, new Date().toISOString().slice(0, 10)); }
catch (e) { console.error(e.message); process.exit(1); }
fs.writeFileSync(clFile, cl);

pkg.version = next;
fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, 2) + "\n");

if (process.argv.includes("--shell")) {
  const cfg = JSON.parse(fs.readFileSync(cfgFile, "utf8"));
  cfg.shellVersion = bump(cfg.shellVersion, "minor");
  fs.writeFileSync(cfgFile, JSON.stringify(cfg, null, 2) + "\n");
  console.log("shell version →", cfg.shellVersion);
}
console.log(`version ${pkg.version.replace(next, "")}→ ${next}`);
console.log(`Next: git commit -am "Release v${next}" && git tag v${next} && git push --follow-tags`);
