/* Loads DPtoolkit panel modules (no DOM) into a sandbox so services can be tested with real Node APIs. */
const fs = require("fs");
const path = require("path");
const os = require("os");
const vm = require("vm");

function loadPanel(files, opts = {}) {
  const data = opts.dataPath || fs.mkdtempSync(path.join(os.tmpdir(), "dp-data-"));
  const listeners = {};
  const window = {
    LUMO_BOOT: {
      require, dataPath: data, extensionPath: opts.extensionPath || "/tmp/ext", payloadPath: path.join(__dirname, "..", "app"),
      version: opts.version || "1.0.0", source: "builtin", shell: { shellVersion: "1.0.0", dataFolderName: "Lumo" },
      payload: { version: opts.version || "1.0.0", host: [] }, events: [],
      readState: () => JSON.parse(fs.existsSync(path.join(data, "state/update-state.json")) ? fs.readFileSync(path.join(data, "state/update-state.json"), "utf8") : "{}"),
      writeState: (s) => { fs.mkdirSync(path.join(data, "state"), { recursive: true }); fs.writeFileSync(path.join(data, "state/update-state.json"), JSON.stringify(s)); },
      BootState: require("../shell/boot-state.js"),
      versionsPath: path.join(data, "versions"), builtinPath: "/tmp/ext/payload"
    },
    DP_CONFIG: opts.config || {},
    addEventListener: (ev, fn) => { (listeners[ev] = listeners[ev] || []).push(fn); },
    location: { reload() {} }
  };
  // CEP pages with Node enabled expose `module`; keep it here so tests catch environment-detection bugs
  const ctx = { module: { exports: {} }, window, process, Buffer, console: opts.quiet === false ? console : { log() {}, error() {}, warn() {} }, setTimeout, clearTimeout, setInterval, clearInterval, URL, TextDecoder };
  vm.createContext(ctx);
  for (const f of files) vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "app", "js", f), "utf8"), ctx, { filename: f });
  return { L: window.DPtoolkit, window, data };
}

module.exports = { loadPanel };
