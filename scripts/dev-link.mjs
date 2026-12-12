#!/usr/bin/env node
// macOS development: build, then symlink dist/extension/<bundle> into the CEP extensions folder
// so After Effects loads your working copy. Re-run `npm run build` after changes, then reload the panel.
// Nothing is deleted: an installed copy and the update state are moved aside (*.before-dev-link)
// so they can be put back by renaming them.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
const ROOT = path.resolve(import.meta.dirname, "..");
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, "dptoolkit.config.json"), "utf8"));
if (process.platform !== "darwin") { console.error("dev:link is for macOS. On Windows, copy dist/extension/" + cfg.bundleId + " into the CEP extensions folder."); process.exit(1); }
execFileSync(process.execPath, [path.join(ROOT, "scripts/build.mjs")], { stdio: "inherit" });
const dest = path.join(os.homedir(), "Library/Application Support/Adobe/CEP/extensions", cfg.bundleId);
const src = path.join(ROOT, "dist/extension", cfg.bundleId);
if (!fs.existsSync(path.join(src, "CSXS/manifest.xml"))) throw new Error("The build didn’t produce " + src);

// Enables Chrome DevTools on port 8092. Prepared before anything in After Effects' folder is touched.
const debugXml = `<?xml version="1.0" encoding="UTF-8"?>
<ExtensionList>
  <Extension Id="${cfg.panelId}">
    <HostList>
      <Host Name="AEFT" Port="8092"/>
    </HostList>
  </Extension>
</ExtensionList>
`;
fs.writeFileSync(path.join(src, ".debug"), debugXml);

/** A free "<p>.before-dev-link" name, so an earlier backup is never overwritten. */
function backupName(p) {
  let bak = p + ".before-dev-link", i = 2;
  while (fs.existsSync(bak)) bak = `${p}.before-dev-link-${i++}`;
  return bak;
}

let stat = null;
try { stat = fs.lstatSync(dest); } catch (e) {}
if (stat && stat.isSymbolicLink()) fs.unlinkSync(dest);
else if (stat) { const bak = backupName(dest); fs.renameSync(dest, bak); console.log("Existing install moved to", bak); }
fs.mkdirSync(path.dirname(dest), { recursive: true });
fs.symlinkSync(src, dest);
for (const v of [10, 11, 12, 13, 14, 15, 16]) execFileSync("defaults", ["write", `com.adobe.CSXS.${v}`, "PlayerDebugMode", "1"]);
// make sure the dev build is the one that runs (not an installed update)
const state = path.join(os.homedir(), "Library/Application Support", cfg.dataFolderName, "state/update-state.json");
if (fs.existsSync(state)) { const bak = backupName(state); fs.renameSync(state, bak); console.log("Update state moved to", bak); }
console.log("Linked", dest, "→", src);
console.log("Debug with Chrome at http://localhost:8092 (see docs/DEVELOPER.md)");
