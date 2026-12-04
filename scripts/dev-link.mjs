#!/usr/bin/env node
// macOS development: build, then symlink dist/extension/<bundle> into the CEP extensions folder
// so After Effects loads your working copy. Re-run `npm run build` after changes, then reload the panel.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, "lumo.config.json"), "utf8"));
execFileSync(process.execPath, [path.join(ROOT, "scripts/build.mjs")], { stdio: "inherit" });
const dest = path.join(os.homedir(), "Library/Application Support/Adobe/CEP/extensions", cfg.bundleId);
const src = path.join(ROOT, "dist/extension", cfg.bundleId);
if (fs.existsSync(dest)) {
  const bak = dest + ".before-dev-link";
  if (!fs.lstatSync(dest).isSymbolicLink()) { fs.rmSync(bak, { recursive: true, force: true }); fs.renameSync(dest, bak); console.log("Existing install moved to", bak); }
  else fs.unlinkSync(dest);
}
fs.mkdirSync(path.dirname(dest), { recursive: true });
fs.copyFileSync(path.join(ROOT, "shell/.debug"), path.join(src, ".debug")); // enables Chrome DevTools on port 8092
fs.symlinkSync(src, dest);
for (const v of [10, 11, 12, 13, 14, 15, 16]) execFileSync("defaults", ["write", `com.adobe.CSXS.${v}`, "PlayerDebugMode", "1"]);
// make sure the dev build is the one that runs (not an installed update)
const state = path.join(os.homedir(), "Library/Application Support", cfg.dataFolderName, "state/update-state.json");
fs.rmSync(state, { force: true });
console.log("Linked", dest, "→", src);
console.log("Debug with Chrome at http://localhost:8092 after enabling .debug (see docs/DEVELOPER.md)");
