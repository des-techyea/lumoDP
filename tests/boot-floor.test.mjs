// The shell never starts a version from before the licence check (minPayloadVersion), whatever way
// someone tries: "Use previous version", "Restore previous version", a failed start, or an old installer.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const ROOT = path.join(import.meta.dirname, "..");
const BOOT = fs.readFileSync(path.join(ROOT, "shell/boot.js"), "utf8");
const STATE = fs.readFileSync(path.join(ROOT, "shell/boot-state.js"), "utf8");

function setup({ builtin, installed = [], state = {}, floor = "1.2.0" }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "boot-"));
  const ext = path.join(dir, "ext"), data = path.join(dir, "data");
  const payload = (d, v) => { fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, "payload.json"), JSON.stringify({ version: v, scripts: ["js/app.js"], styles: [] })); };
  fs.mkdirSync(ext, { recursive: true });
  fs.writeFileSync(path.join(ext, "shell.json"), JSON.stringify({ name: "DPtoolkit", dataFolderName: "Lumo", shellVersion: "1.3.0", minPayloadVersion: floor }));
  payload(path.join(ext, "payload"), builtin);
  for (const v of installed) payload(path.join(data, "versions", v), v);
  fs.mkdirSync(path.join(data, "state"), { recursive: true });
  fs.writeFileSync(path.join(data, "state", "update-state.json"), JSON.stringify(state));
  return { ext, data };
}
function boot(env) {
  const fallback = { shown: false, html: "", msg: "" };
  const el = () => ({ appendChild() {}, style: {}, set onload(f) {}, set onerror(f) {} });
  const root = { style: {}, set innerHTML(v) { fallback.shown = true; fallback.html = v; }, querySelector: () => ({ set textContent(v) { fallback.msg = v; } }) };
  const scripts = [];
  const document = {
    getElementById: (id) => (id === "dp-boot" ? root : { set onclick(f) {} }),
    createElement: () => el(),
    head: { appendChild() {} },
    body: { appendChild(s) { scripts.push(s); } }
  };
  const window = { __DP_EXT_PATH__: env.ext, __DP_DATA_PATH__: env.data, addEventListener() {}, location: { reload() {} } };
  const ctx = vm.createContext({ window, document, require, process, setTimeout: () => 0, location: window.location, console });
  vm.runInContext(STATE.replace(/module\.exports/g, "window.__ignore"), ctx);
  if (!window.DPBootState) window.DPBootState = require("../shell/boot-state.js");
  vm.runInContext(BOOT, ctx);
  const st = JSON.parse(fs.readFileSync(path.join(env.data, "state", "update-state.json"), "utf8"));
  return { boot: window.DP_BOOT, fallback, scripts: scripts.length, state: st };
}

test("normal: the current version starts", () => {
  const r = boot(setup({ builtin: "1.9.3" }));
  assert.equal(r.boot.version, "1.9.3"); assert.equal(r.fallback.shown, false); assert.equal(r.scripts, 1);
});

test("restoring / rolling back to a version before the licence check starts the newest allowed one instead", () => {
  // someone installed 1.1.0 long ago (built-in) and updated to 1.9.3, then asks for the previous version
  const r = boot(setup({ builtin: "1.1.0", installed: ["1.9.3"], state: { active: "1.9.3", pending: "builtin" } }));
  assert.equal(r.boot.version, "1.9.3", "not 1.1.0");
  assert.equal(r.fallback.shown, false);
  assert.equal(r.state.active, "1.9.3");
});

test("“Use previous version” after failed starts can't reach a version without the licence check", () => {
  const r = boot(setup({ builtin: "1.0.4", installed: ["1.9.2", "1.9.3"], state: { active: "1.9.3", previous: "builtin", attempts: 99 } }));
  assert.ok(["1.9.2", "1.9.3"].includes(r.boot.version), "got " + r.boot.version);
  assert.equal(r.fallback.shown, false);
});

test("an allowed version that already failed is skipped when another allowed one exists", () => {
  const r = boot(setup({ builtin: "1.1.0", installed: ["1.9.2", "1.9.3"], state: { active: "builtin", failed: ["1.9.3"] } }));
  assert.equal(r.boot.version, "1.9.2");
});

test("only a version before the licence check on this Mac: it does not start, a clear message instead", () => {
  const r = boot(setup({ builtin: "1.1.0" }));
  assert.equal(r.fallback.shown, true);
  assert.match(r.fallback.msg, /1\.1\.0\) is no longer supported/);
  assert.doesNotMatch(r.fallback.html, /Use previous version/);
  assert.equal(r.scripts, 0, "none of its scripts were loaded");
});

test("versions from 1.2.0 on stay restorable", () => {
  const r = boot(setup({ builtin: "1.2.0", installed: ["1.9.3"], state: { active: "1.9.3", pending: "builtin" } }));
  assert.equal(r.boot.version, "1.2.0");
});

test("Windows: the extension path After Effects reports (file:///C:/...) becomes a usable path and script URL", () => {
  const r = boot(setup({ builtin: "1.9.3" }));
  const b = r.boot;
  // what CEP reports on Windows, and what it reports on macOS
  assert.equal(b.toFilePath("file:///C:/Users/Kai%20M/AppData/Roaming/Adobe/CEP/extensions/com.lumo.toolkit", true),
    "C:/Users/Kai M/AppData/Roaming/Adobe/CEP/extensions/com.lumo.toolkit");
  assert.equal(b.toFilePath("C:/Program Files/Common Files/Adobe/CEP/extensions/x", true), "C:/Program Files/Common Files/Adobe/CEP/extensions/x");
  assert.equal(b.toFilePath("file:///Users/kai/Library/Application%20Support/Adobe/CEP/extensions/x", false),
    "/Users/kai/Library/Application Support/Adobe/CEP/extensions/x");
  // scripts are loaded by URL: Windows paths need forward slashes and three slashes after file:
  assert.equal(b.fileUrl("C:\\Users\\Kai M\\ext\\payload\\js\\app.js"), "file:///C:/Users/Kai%20M/ext/payload/js/app.js");
  assert.equal(b.fileUrl("/Users/kai/ext/payload/js/app#1.js"), "file:///Users/kai/ext/payload/js/app%231.js");
});

test("the shell finds its payload from the path After Effects reports (no test override)", () => {
  const env = setup({ builtin: "1.9.3" });
  const fallback = { shown: false };
  const root = { style: {}, set innerHTML(v) { fallback.shown = true; }, querySelector: () => ({ set textContent(v) {} }) };
  const document = { getElementById: (id) => (id === "dp-boot" ? root : { set onclick(f) {} }), createElement: () => ({ style: {} }), head: { appendChild() {} }, body: { appendChild() {} } };
  const window = { __adobe_cep__: { getSystemPath: () => "file://" + encodeURI(env.ext) }, __DP_DATA_PATH__: env.data, addEventListener() {}, location: { reload() {} } };
  const ctx = vm.createContext({ window, document, require, process, setTimeout: () => 0, location: window.location, console });
  window.DPBootState = require("../shell/boot-state.js");
  vm.runInContext(BOOT, ctx);
  assert.equal(window.DP_BOOT.version, "1.9.3");
  assert.equal(fallback.shown, false);
});
