#!/usr/bin/env node
/*
 * DPtoolkit build.
 *   node scripts/build.mjs                 → dist/ (extension folder, installer ZIP, update payload, manifest)
 * Env:
 *   LUMO_UPDATE_REPO / GITHUB_REPOSITORY   → "owner/repo" baked in as the default update source
 *   LUMO_SIGNING_KEY  (PEM text)  or  LUMO_SIGNING_KEY_FILE (path) → signs update-manifest.json
 *   LUMO_REQUIRE_SIGNATURE=1               → fail if no key is available (used by the release workflow)
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import vm from "node:vm";
import { execFileSync } from "node:child_process";
import { section } from "./changelog.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const DIST = path.join(ROOT, "dist");
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, "dptoolkit.config.json"), "utf8"));
const VERSION = pkg.version;
const SHELL_VERSION = cfg.shellVersion;
const REPO = process.env.LUMO_UPDATE_REPO || process.env.GITHUB_REPOSITORY || cfg.updateRepo || "";

// The release signing key signs both the update manifest and the integrity manifest. A build that has
// it is a protected release: the panel is obfuscated and a signed integrity.json is shipped, so a
// modified copy locks itself. Without the key it is a dev build (readable, no lock). DP_OBFUSCATE=1
// forces obfuscation on for local testing (still unsigned, so it stays in dev mode at runtime).
let keyPem = process.env.LUMO_SIGNING_KEY || "";
if (!keyPem && process.env.LUMO_SIGNING_KEY_FILE) keyPem = fs.readFileSync(process.env.LUMO_SIGNING_KEY_FILE, "utf8");
const SIGNED = !!keyPem;
const OBFUSCATE = SIGNED || process.env.DP_OBFUSCATE === "1";

const SCRIPTS = [
  "js/config.js",
  "js/core/env.js", "js/core/integrity.js", "js/core/host.js", "js/core/icons.js", "js/core/ui.js", "js/core/glass.js", "js/core/holiday.js",
  "js/services/library.js", "js/services/overlays.js", "js/services/graphs.js", "js/services/fx.js", "js/services/tools.js", "js/services/media.js", "js/services/captions-core.js", "js/services/sfx-core.js", "js/services/sfx.js", "js/services/captions.js", "js/services/report.js", "js/services/badframes.js", "js/services/voice-core.js", "js/services/voice.js", "js/services/updater.js", "js/services/license.js", "js/services/discord.js",
  "js/tabs/settings.js", "js/tabs/edit.js", "js/tabs/motion.js", "js/tabs/presets.js", "js/tabs/graphs.js", "js/tabs/import.js", "js/tabs/captions.js",
  "js/app.js"
];
const STYLES = ["css/dptoolkit.css"];
const HOST = fs.readdirSync(path.join(ROOT, "app/jsx")).filter((f) => f.endsWith(".jsx")).sort().map((f) => "jsx/" + f);

const log = (...a) => console.log("•", ...a);
const rm = (p) => fs.rmSync(p, { recursive: true, force: true });
const mkdir = (p) => fs.mkdirSync(p, { recursive: true });
function copyDir(src, dst, filter = () => true) {
  mkdir(dst);
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (e.name.startsWith(".") || !filter(e.name)) continue;
    const a = path.join(src, e.name), b = path.join(dst, e.name);
    if (e.isDirectory()) copyDir(a, b, filter);
    else { fs.copyFileSync(a, b); fs.chmodSync(b, fs.statSync(a).mode & 0o777); }
  }
}
const sha256 = (f) => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");

// Dependency-free obfuscation: the real source is XOR-masked and base64-packed, then run verbatim via
// indirect eval at load time. The shipped file is one opaque blob instead of readable code, so the
// licence check can't simply be found and deleted. It is NOT unbreakable (nothing client-side is), but
// together with the signed integrity lock it stops casual copying. The source runs unchanged, so this
// never alters behaviour. Applied only to the panel .js (never the ES3 .jsx host files).
function packSource(src) {
  const key = crypto.randomBytes(12);
  const buf = Buffer.from(src, "utf8");
  for (let i = 0; i < buf.length; i++) buf[i] ^= key[i % key.length];
  return `/* DPtoolkit (protected) */\n(function(){var k=${JSON.stringify(Array.from(key))},s="${buf.toString("base64")}";` +
    `var r=atob(s),n=r.length,o=new Uint8Array(n);for(var i=0;i<n;i++)o[i]=r.charCodeAt(i)^k[i%k.length];` +
    `(0,eval)(new TextDecoder("utf-8").decode(o));})();\n`;
}
function obfuscateDir(dir) {
  let n = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) n += obfuscateDir(abs);
    else if (e.name.endsWith(".js")) { fs.writeFileSync(abs, packSource(fs.readFileSync(abs, "utf8"))); n++; }
  }
  return n;
}
// SHA-256 of every panel/host file, for the signed integrity manifest the runtime re-checks on disk.
function hashTree(dir, base = dir, out = {}) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, e.name);
    const rel = path.relative(base, abs).split(path.sep).join("/");
    if (e.isDirectory()) hashTree(abs, base, out);
    else if (/\.(js|jsx)$/.test(e.name)) out[rel] = crypto.createHash("sha256").update(fs.readFileSync(abs)).digest("hex");
  }
  return out;
}
function zipDir(cwd, what, out) {
  rm(out);
  execFileSync("zip", ["-r", "-X", "-q", "-y", out, what], { cwd, stdio: "inherit" });
  return out;
}

// ---------------------------------------------------------------- checks
execFileSync(process.execPath, [path.join(ROOT, "scripts/check-jsx.mjs")], { stdio: "inherit" });
for (const f of [...SCRIPTS.filter((s) => s !== "js/config.js"), ...STYLES, ...HOST]) {
  if (!fs.existsSync(path.join(ROOT, "app", f))) throw new Error("Missing payload file: app/" + f);
}
for (const f of SCRIPTS.filter((s) => s !== "js/config.js").concat(["../shell/boot.js", "../shell/boot-state.js"])) {
  const src = fs.readFileSync(path.join(ROOT, "app", f), "utf8");
  if (/[\u2028\u2029]/.test(src)) throw new Error(`${f}: contains a raw line/paragraph separator character`);
  try { new vm.Script(src, { filename: f }); } catch (e) { throw new Error(`${f}: syntax error: ${e.message}`); }
}
if (!/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(VERSION)) throw new Error("package.json version is not semantic: " + VERSION);

rm(DIST);
mkdir(DIST);

// ---------------------------------------------------------------- payload
const PAYLOAD = path.join(DIST, "payload");
copyDir(path.join(ROOT, "app"), PAYLOAD);
fs.copyFileSync(path.join(ROOT, "CHANGELOG.md"), path.join(PAYLOAD, "CHANGELOG.md"));
fs.writeFileSync(path.join(PAYLOAD, "js/config.js"), `/* generated by scripts/build.mjs */\nwindow.DP_CONFIG = ${JSON.stringify({
  name: cfg.name, productName: cfg.productName, bundleId: cfg.bundleId, version: VERSION, shellVersion: SHELL_VERSION, updateRepo: REPO, publicKeys: cfg.publicKeys,
  protected: SIGNED,
  license: { api: (cfg.license && cfg.license.api) || "", publicKey: (cfg.license && cfg.license.publicKey) || "", support: (cfg.license && cfg.license.support) || "" },
  discord: cfg.discord && cfg.discord.clientId ? cfg.discord : null,
  report: cfg.report && cfg.report.webhook ? { webhook: cfg.report.webhook } : null
}, null, 2)};\n`);
fs.writeFileSync(path.join(PAYLOAD, "payload.json"), JSON.stringify({ name: cfg.name, version: VERSION, minShell: "1.0.0", built: new Date().toISOString(), styles: STYLES, scripts: SCRIPTS, host: HOST }, null, 2));
log(`payload ${VERSION} (${SCRIPTS.length} scripts, ${HOST.length} host files)`);

// Obfuscate the panel code (protected releases, or DP_OBFUSCATE=1 for local testing).
if (OBFUSCATE) log(`obfuscated ${obfuscateDir(path.join(PAYLOAD, "js"))} panel files`);

// Integrity manifest: hash every shipped .js/.jsx, then (on a signed release) sign it so a modified
// install is detected and locked at runtime. integrity.json itself is excluded (it isn't hashed).
const integrity = { schema: 1, name: cfg.name, version: VERSION, algo: "sha256", files: hashTree(PAYLOAD) };
const integrityText = JSON.stringify(integrity, null, 2);
fs.writeFileSync(path.join(PAYLOAD, "integrity.json"), integrityText);
if (SIGNED) {
  const iSig = crypto.sign(null, Buffer.from(integrityText, "utf8"), crypto.createPrivateKey(keyPem)).toString("base64");
  fs.writeFileSync(path.join(PAYLOAD, "integrity.json.sig"), iSig + "\n");
  log(`integrity manifest signed (${Object.keys(integrity.files).length} files)`);
} else {
  log(`integrity manifest written, unsigned (dev build, ${Object.keys(integrity.files).length} files)`);
}

// ---------------------------------------------------------------- shell (installed extension folder)
const EXT = path.join(DIST, "extension", cfg.bundleId);
copyDir(path.join(ROOT, "shell"), EXT);
const manifest = fs.readFileSync(path.join(ROOT, "shell/CSXS/manifest.xml"), "utf8")
  .replace(/\{\{BUNDLE_ID\}\}/g, cfg.bundleId).replace(/\{\{PANEL_ID\}\}/g, cfg.panelId)
  .replace(/\{\{SHELL_VERSION\}\}/g, SHELL_VERSION).replace(/\{\{PRODUCT_NAME\}\}/g, cfg.productName)
  .replace(/\{\{HOST_RANGE\}\}/g, cfg.hostVersionRange).replace(/\{\{CSXS_VERSION\}\}/g, cfg.csxsVersion)
  .replace(/<!--.*?-->\n/, "");
if (/\{\{/.test(manifest)) throw new Error("Unfilled token in manifest.xml");
fs.writeFileSync(path.join(EXT, "CSXS/manifest.xml"), manifest);
fs.writeFileSync(path.join(EXT, "shell.json"), JSON.stringify({ name: cfg.name, bundleId: cfg.bundleId, dataFolderName: cfg.dataFolderName, shellVersion: SHELL_VERSION, minPayloadVersion: cfg.minPayloadVersion || "0.0.0" }, null, 2));
copyDir(PAYLOAD, path.join(EXT, "payload"));
log(`extension folder ${cfg.bundleId} (shell ${SHELL_VERSION})`);

// ---------------------------------------------------------------- installer packages (mac + windows)
const REL = path.join(DIST, "release");
mkdir(REL);

function buildInstaller(srcDirName, suffix) {
  const pkgName = `DPtoolkit-${VERSION}-${suffix}`;
  const pkg = path.join(DIST, pkgName);
  mkdir(pkg);
  copyDir(EXT, path.join(pkg, cfg.bundleId));
  const win = suffix === "win";
  for (const f of fs.readdirSync(path.join(ROOT, srcDirName))) {
    const src = path.join(ROOT, srcDirName, f), dst = path.join(pkg, f);
    let text = fs.readFileSync(src, "utf8")
      .replace(/\{\{VERSION\}\}/g, VERSION).replace(/\{\{BUNDLE_ID\}\}/g, cfg.bundleId)
      .replace(/\{\{DATA_FOLDER\}\}/g, cfg.dataFolderName).replace(/\{\{DATA_FOLDER_LC\}\}/g, cfg.dataFolderName.toLowerCase())
      .replace(/\{\{PRODUCT_NAME\}\}/g, cfg.productName);
    if (win) text = text.replace(/\r?\n/g, "\r\n"); // Windows .bat/.txt want CRLF
    fs.writeFileSync(dst, text);
    if (f.endsWith(".command") || f.endsWith(".sh")) fs.chmodSync(dst, 0o755);
  }
  return zipDir(DIST, pkgName, path.join(REL, `${pkgName}.zip`));
}

const macInstallerZip = buildInstaller("installer", "mac");
const winInstallerZip = buildInstaller("installer-win", "win");
const payloadZip = zipDir(PAYLOAD, ".", path.join(REL, `dptoolkit-payload-${VERSION}.zip`));
const shellZip = zipDir(path.join(DIST, "extension"), cfg.bundleId, path.join(REL, `dptoolkit-shell-${SHELL_VERSION}.zip`));
log("installer", path.relative(ROOT, macInstallerZip));
log("installer", path.relative(ROOT, winInstallerZip));

// ---------------------------------------------------------------- signed update manifest
const notes = section(fs.readFileSync(path.join(ROOT, "CHANGELOG.md"), "utf8"), VERSION);
const um = {
  schema: 1, name: cfg.name, bundleId: cfg.bundleId, version: VERSION, released: new Date().toISOString(), notes,
  payload: { asset: path.basename(payloadZip), sha256: sha256(payloadZip), size: fs.statSync(payloadZip).size },
  shell: { version: SHELL_VERSION, asset: path.basename(shellZip), sha256: sha256(shellZip), size: fs.statSync(shellZip).size }
};
const umText = JSON.stringify(um, null, 2);
fs.writeFileSync(path.join(REL, "update-manifest.json"), umText);
fs.writeFileSync(path.join(DIST, "release-notes.md"), notes || `DPtoolkit ${VERSION}`);

if (keyPem) {
  const key = crypto.createPrivateKey(keyPem);
  const sig = crypto.sign(null, Buffer.from(umText, "utf8"), key).toString("base64");
  const pub = crypto.createPublicKey(key).export({ type: "spki", format: "pem" }).toString();
  if (!cfg.publicKeys.some((k) => k.trim() === pub.trim())) throw new Error("The signing key does not match any public key in dptoolkit.config.json — installed copies would reject this update.");
  fs.writeFileSync(path.join(REL, "update-manifest.json.sig"), sig + "\n");
  log("update manifest signed");
} else if (process.env.LUMO_REQUIRE_SIGNATURE) {
  throw new Error("LUMO_SIGNING_KEY is required for a release build.");
} else {
  log("update manifest NOT signed (no LUMO_SIGNING_KEY) — fine for local builds, not for releases");
}

console.log(`\nBuilt DPtoolkit ${VERSION}${REPO ? ` (updates from ${REPO})` : " (no update repository configured)"}`);
for (const f of fs.readdirSync(REL)) console.log("  dist/release/" + f, `${(fs.statSync(path.join(REL, f)).size / 1024).toFixed(0)} KB`);
