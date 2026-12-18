/*
 * DPtoolkit shell bootstrap.
 * Chooses which payload version to run (built-in or an installed update), loads its styles
 * and scripts, and offers a safe fallback screen if the payload fails to start.
 * This file is intentionally small and stable: it is only replaced by a "shell update".
 */
(function () {
  "use strict";

  var nodeRequire =
    (typeof require === "function" && require) ||
    (window.cep_node && window.cep_node.require) ||
    (window.__DP_NODE__ && window.__DP_NODE__.require);

  var fs = nodeRequire("fs");
  var path = nodeRequire("path");
  var os = nodeRequire("os");
  var BootState = window.DPBootState;

  /** A path After Effects reports ("file:///C:/..." on Windows, "file:///Users/..." on macOS) as a plain file path. */
  function toFilePath(p, win) {
    p = decodeURI(String(p || "")).replace(/^file:\/\//, "");
    // Windows: "/C:/Program Files/..." -> "C:/Program Files/..." (a leading slash makes it an invalid path)
    if (win) p = p.replace(/^\/+([A-Za-z]:)/, "$1");
    return p;
  }
  function extensionPath() {
    if (window.__DP_EXT_PATH__) return window.__DP_EXT_PATH__;
    return toFilePath(window.__adobe_cep__ ? window.__adobe_cep__.getSystemPath("extension") : "", process.platform === "win32");
  }

  function readJSON(file, fallback) {
    try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { return fallback; }
  }

  function writeJSONAtomic(file, data) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    var tmp = file + ".tmp-" + process.pid + "-" + Date.now();
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, file);
  }

  var EXT = extensionPath();
  var SHELL = readJSON(path.join(EXT, "shell.json"), { name: "Lumo", dataFolderName: "Lumo", shellVersion: "1.0.0" });
  var HOME = os.homedir();
  var DATA = process.platform === "darwin"
    ? path.join(HOME, "Library", "Application Support", SHELL.dataFolderName)
    : path.join(HOME, "." + SHELL.dataFolderName.toLowerCase());
  if (window.__DP_DATA_PATH__) DATA = window.__DP_DATA_PATH__;

  var VERSIONS = path.join(DATA, "versions");
  var STATE_FILE = path.join(DATA, "state", "update-state.json");
  var BUILTIN_DIR = path.join(EXT, "payload");
  var builtinInfo = readJSON(path.join(BUILTIN_DIR, "payload.json"), null);

  function versionDir(v) { return path.join(VERSIONS, v); }
  function hasVersion(v) {
    var info = readJSON(path.join(versionDir(v), "payload.json"), null);
    return !!(info && info.version === v);
  }

  var decision;
  try {
    decision = BootState.decide(readJSON(STATE_FILE, {}), {
      builtinVersion: builtinInfo ? builtinInfo.version : "0.0.0",
      hasVersion: hasVersion,
      maxAttempts: 2
    });
    writeJSONAtomic(STATE_FILE, decision.state);
  } catch (e) {
    decision = { state: {}, load: { source: "builtin", version: builtinInfo && builtinInfo.version }, events: [{ type: "state-error", message: String(e) }] };
  }

  var dir = decision.load.source === "builtin" ? BUILTIN_DIR : versionDir(decision.load.version);
  var info = readJSON(path.join(dir, "payload.json"), null);
  if (!info) { dir = BUILTIN_DIR; info = builtinInfo; }

  /* Versions before the licence check (older than minPayloadVersion) are never started again — not by
     "Use previous version", not by "Restore previous version", not as a fallback after a failed start.
     The newest allowed version on this Mac is used instead. */
  var FLOOR = SHELL.minPayloadVersion || "0.0.0";
  function vcmp(a, b) {
    var x = String(a).split("."), y = String(b).split(".");
    for (var k = 0; k < 3; k++) { var d = (parseInt(x[k], 10) || 0) - (parseInt(y[k], 10) || 0); if (d) return d < 0 ? -1 : 1; }
    return 0;
  }
  function allowed(v) { return !!v && vcmp(v, FLOOR) >= 0; }
  var tooOld = false;
  if (info && !allowed(info.version)) {
    var best = null, list = [];
    try { list = fs.readdirSync(VERSIONS); } catch (e) {}
    var failed = (decision.state && decision.state.failed) || [];
    // newest allowed version that hasn't failed to start; if every allowed one failed, the newest anyway
    for (var pass = 0; pass < 2 && !best; pass++)
      for (var j = 0; j < list.length; j++)
        if (hasVersion(list[j]) && allowed(list[j]) && (pass || failed.indexOf(list[j]) < 0) && (!best || vcmp(list[j], best) > 0)) best = list[j];
    if (best) {
      dir = versionDir(best); info = readJSON(path.join(dir, "payload.json"), null);
      try { var fixed = readJSON(STATE_FILE, {}); fixed.active = best; fixed.previous = null; fixed.pending = null; fixed.attempts = 0; writeJSONAtomic(STATE_FILE, fixed); } catch (e2) {}
    } else if (builtinInfo && allowed(builtinInfo.version)) { dir = BUILTIN_DIR; info = builtinInfo; }
    else tooOld = true;
  }

  var healthy = false;
  var bootErrors = [];

  window.DP_BOOT = {
    extensionPath: EXT,
    dataPath: DATA,
    payloadPath: dir,
    payload: info,
    version: info ? info.version : "0.0.0",
    source: dir === BUILTIN_DIR ? "builtin" : "installed",
    shell: SHELL,
    events: decision.events,
    stateFile: STATE_FILE,
    versionsPath: VERSIONS,
    builtinPath: BUILTIN_DIR,
    toFilePath: toFilePath,
    fileUrl: fileUrl,
    require: nodeRequire,
    BootState: BootState,
    /** The app calls this once it has fully started. Resets the failed-start counter. */
    ready: function () {
      healthy = true;
      try { writeJSONAtomic(STATE_FILE, BootState.markHealthy(readJSON(STATE_FILE, {}), window.DP_BOOT.version)); } catch (e) {}
    },
    readState: function () { return readJSON(STATE_FILE, {}); },
    writeState: function (s) { writeJSONAtomic(STATE_FILE, s); }
  };

  /** file:// URL for a local file, also for Windows paths like C:\\Users\\... ("file:///C:/Users/..."). */
  function fileUrl(p) {
    var s = String(p).replace(/\\/g, "/");
    if (s.charAt(0) !== "/") s = "/" + s;
    return "file://" + encodeURI(s).replace(/#/g, "%23").replace(/\?/g, "%3F");
  }

  function showFallback(message) {
    if (healthy) return;
    var root = document.getElementById("dp-boot");
    if (!root) return;
    root.style.display = "flex";
    root.innerHTML =
      '<div class="lb-card"><div class="lb-title">DPtoolkit couldn’t start</div>' +
      '<div class="lb-msg"></div>' +
      '<div class="lb-actions">' +
      (window.DP_BOOT.source !== "builtin" && !tooOld ? '<button id="lb-rollback">Use previous version</button>' : "") +
      '<button id="lb-reload">Reload panel</button></div></div>';
    root.querySelector(".lb-msg").textContent = message + (bootErrors.length ? "\n\n" + bootErrors.join("\n") : "");
    var rb = document.getElementById("lb-rollback");
    if (rb) rb.onclick = function () {
      var s = readJSON(STATE_FILE, {});
      s.attempts = 99; // forces the rollback branch on reload
      writeJSONAtomic(STATE_FILE, s);
      location.reload();
    };
    document.getElementById("lb-reload").onclick = function () { location.reload(); };
  }

  window.addEventListener("error", function (e) {
    if (/ResizeObserver loop/.test(String(e.message || ""))) return;
    if (!healthy) bootErrors.push((e.message || "Error") + (e.filename ? " (" + path.basename(e.filename) + ":" + e.lineno + ")" : ""));
  });

  function loadCSS(list) {
    (list || []).forEach(function (rel) {
      var l = document.createElement("link");
      l.rel = "stylesheet";
      l.href = fileUrl(path.join(dir, rel));
      document.head.appendChild(l);
    });
  }

  function loadScripts(list, i) {
    i = i || 0;
    if (i >= list.length) return;
    var s = document.createElement("script");
    s.src = fileUrl(path.join(dir, list[i]));
    s.onload = function () { loadScripts(list, i + 1); };
    s.onerror = function () { bootErrors.push("Missing file: " + list[i]); showFallback("A file of version " + window.DP_BOOT.version + " is missing or damaged."); };
    document.body.appendChild(s);
  }

  if (!info) {
    showFallback("No valid DPtoolkit payload was found. Please run the installer again.");
    return;
  }
  if (tooOld) {
    showFallback("This version of DPtoolkit (" + info.version + ") is no longer supported. Please install the newest version of DPtoolkit.");
    return;
  }
  loadCSS(info.styles);
  loadScripts(info.scripts || []);
  setTimeout(function () {
    if (!healthy) showFallback("DPtoolkit " + window.DP_BOOT.version + " did not finish starting.");
  }, 20000);
})();
