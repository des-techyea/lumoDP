/* DPtoolkit — environment: Node access, paths, files, logging, preferences, events, processes, HTTP. */
(function () {
  "use strict";
  // DP_BOOT is the current name; LUMO_BOOT is the pre-rename name an older installed shell still
  // sets. Accept both so a payload-only auto-update keeps working under an older shell.
  const B = window.DP_BOOT || window.LUMO_BOOT;
  const req = B.require;
  const fs = req("fs"), path = req("path"), os = req("os"), cp = req("child_process");
  const crypto = req("crypto"), https = req("https"), http = req("http");

  const DPtoolkit = (window.DPtoolkit = window.DPtoolkit || {});
  DPtoolkit.tabs = DPtoolkit.tabs || {};
  const CONFIG = window.DP_CONFIG || {};
  const isMac = process.platform === "darwin";
  const isWin = process.platform === "win32";
  const DATA = B.dataPath;

  const paths = {
    data: DATA,
    prefs: path.join(DATA, "prefs.json"),
    presets: path.join(DATA, "presets"),
    graphs: path.join(DATA, "graphs"),
    logs: path.join(DATA, "logs"),
    bin: path.join(DATA, "bin"),
    versions: path.join(DATA, "versions"),
    staging: path.join(DATA, "staging"),
    backups: path.join(DATA, "backups"),
    cache: path.join(DATA, "cache"),
    extension: B.extensionPath,
    payload: B.payloadPath,
    downloads: path.join(os.homedir(), isMac ? "Movies" : "Videos", "DPtoolkit Downloads")
  };

  /* ------------------------------------------------------------ files */
  const fsx = {
    ensureDir(d) { fs.mkdirSync(d, { recursive: true }); return d; },
    exists(p) { try { fs.accessSync(p); return true; } catch (e) { return false; } },
    readJSON(p, fallback) { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch (e) { return fallback; } },
    writeJSON(p, data) {
      fsx.ensureDir(path.dirname(p));
      const tmp = `${p}.tmp-${process.pid}-${Date.now()}`;
      fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
      fs.renameSync(tmp, p);
    },
    rm(p) { try { fs.rmSync(p, { recursive: true, force: true }); } catch (e) {} },
    copyDir(src, dst) {
      fsx.ensureDir(dst);
      for (const e of fs.readdirSync(src, { withFileTypes: true })) {
        const a = path.join(src, e.name), b = path.join(dst, e.name);
        if (e.isDirectory()) fsx.copyDir(a, b);
        else if (e.isFile()) fs.copyFileSync(a, b);
      }
    },
    walk(dir, filter, out = []) {
      let list = [];
      try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return out; }
      for (const e of list) {
        if (e.name.startsWith(".")) continue;
        const p = path.join(dir, e.name);
        if (e.isDirectory()) fsx.walk(p, filter, out);
        else if (!filter || filter(p)) out.push(p);
      }
      return out;
    },
    safeName(s, max = 80) {
      return String(s || "file").replace(/[\/\\:*?"<>|\u0000-\u001f]/g, "_").replace(/\s+/g, " ").trim().slice(0, max) || "file";
    },
    uniquePath(p) {
      if (!fsx.exists(p)) return p;
      const ext = path.extname(p), base = p.slice(0, p.length - ext.length);
      for (let i = 2; i < 10000; i++) { const c = `${base} ${i}${ext}`; if (!fsx.exists(c)) return c; }
      return `${base} ${Date.now()}${ext}`;
    },
    sha256File(p) {
      return new Promise((resolve, reject) => {
        const h = crypto.createHash("sha256");
        fs.createReadStream(p).on("data", (d) => h.update(d)).on("end", () => resolve(h.digest("hex"))).on("error", reject);
      });
    },
    tmpFile(ext) { fsx.ensureDir(paths.cache); return path.join(paths.cache, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext || ""}`); }
  };

  /* ------------------------------------------------------------ logging */
  const ring = [];
  const LOG_FILE = path.join(paths.logs, "dptoolkit.log");
  function log(level, ...parts) {
    const msg = parts.map((p) => (p instanceof Error ? `${p.message}\n${p.stack || ""}` : typeof p === "object" ? safeJSON(p) : String(p))).join(" ");
    const line = `${new Date().toISOString()} [${level}] ${msg}`;
    ring.push(line); if (ring.length > 500) ring.shift();
    try {
      fsx.ensureDir(paths.logs);
      try { if (fs.statSync(LOG_FILE).size > 2 * 1024 * 1024) fs.renameSync(LOG_FILE, LOG_FILE + ".1"); } catch (e) {}
      fs.appendFileSync(LOG_FILE, line + "\n");
    } catch (e) {}
    if (level === "error") console.error(line); else console.log(line);
  }
  function safeJSON(o) { try { return JSON.stringify(o); } catch (e) { return String(o); } }
  const logger = {
    info: (...a) => log("info", ...a), warn: (...a) => log("warn", ...a), error: (...a) => log("error", ...a),
    recent: () => ring.slice(), file: LOG_FILE
  };

  /* ------------------------------------------------------------ events */
  const handlers = {};
  const bus = {
    on(ev, fn) { (handlers[ev] = handlers[ev] || []).push(fn); return () => bus.off(ev, fn); },
    off(ev, fn) { handlers[ev] = (handlers[ev] || []).filter((f) => f !== fn); },
    emit(ev, data) { (handlers[ev] || []).slice().forEach((f) => { try { f(data); } catch (e) { logger.error("event", ev, e); } }); }
  };

  /* ------------------------------------------------------------ preferences */
  const DEFAULTS = {
    theme: "dark", accent: "#FF7A45", uiScale: 1, animations: true, compact: false, glass: true, effects: "auto", effectsAutoLite: false, lastTab: "edit",
    presets: { autoStretch: true, mode: "fit", conflict: "ask", snap: true, view: "grid", storage: "", sortBy: "manual", lastFolder: null },
    graphs: { preview: true, defaultCurve: [0.25, 0.1, 0.25, 1], favorites: [], lastCurve: null, category: "all" },
    media: { quality: "best", folder: "", soundOnly: false, smooth: true, editCodec: "h264", projectFolder: "DPtoolkit Imports", autoPlace: true },
    updates: { auto: true, intervalHours: 6, repo: "", snoozed: {}, lastCheck: 0 },
    edit: { solidColor: "#ffffff", badFrameSensitivity: 50, voiceStrength: "medium" },
    tools: { ffmpeg: "", ffprobe: "", ytdlp: "" },
    holiday: { enabled: false, snow: true, snowman: true, prevAccent: null, introduced: false },
    overlays: { folder: "", projectFolder: "DPtoolkit Overlays", fit: "cover" },
    projects: { recent: [] },
    titles: { style: "pop", size: 96, color: "#FFFFFF", place: "center", duration: 3, text: "" },
    impact: { kind: "shake", strength: 50, duration: 0.5, jitter: 2, blur: true },
    ramp: { pattern: "velocity", fast: 250, slow: 25, ramp: 0.5, hold: 0.6, curve: "b-inout", smooth: "pixel" },
    beats: { mode: "beats", sensitivity: 50, target: "layer", clear: true },
    reframe: { fit: "cover" },
    render: { output: "", render: "", folder: "" },
    discord: { enabled: true, showTool: true, introduced: false },
    sfx: { type: "whoosh", lineUp: true, folder: "", seed: 1, params: {} },
    captions: { lang: "auto", model: "small", look: "tiktok", font: "", size: 5.5, fill: "#ffffff", outline: 14, outlineColor: "#000000", highlight: "#ffd400", y: 78, maxWords: 5, lines: 2, replace: true, preset: "" }
  };
  function merge(base, over) {
    const out = Array.isArray(base) ? base.slice() : Object.assign({}, base);
    if (!over || typeof over !== "object") return out;
    for (const k of Object.keys(over)) {
      if (base && typeof base[k] === "object" && base[k] && !Array.isArray(base[k]) && typeof over[k] === "object" && over[k] && !Array.isArray(over[k])) out[k] = merge(base[k], over[k]);
      else out[k] = over[k];
    }
    return out;
  }
  let prefs = merge(DEFAULTS, fsx.readJSON(paths.prefs, {}));
  let saveTimer = null;
  const store = {
    get(key) { return key.split(".").reduce((o, k) => (o == null ? o : o[k]), prefs); },
    set(key, value) {
      const parts = key.split("."), last = parts.pop();
      let o = prefs;
      for (const p of parts) { o[p] = o[p] && typeof o[p] === "object" ? o[p] : {}; o = o[p]; }
      o[last] = value;
      clearTimeout(saveTimer);
      saveTimer = setTimeout(store.flush, 250);
      bus.emit("pref:" + parts.concat(last).join("."), value);
      bus.emit("prefs", { key, value });
    },
    all: () => JSON.parse(JSON.stringify(prefs)),
    replace(obj) { prefs = merge(DEFAULTS, obj); store.flush(); bus.emit("prefs", { key: "*" }); },
    reset() { prefs = merge(DEFAULTS, {}); store.flush(); bus.emit("prefs", { key: "*" }); },
    flush() { try { fsx.writeJSON(paths.prefs, prefs); } catch (e) { logger.error("prefs save failed", e); } },
    defaults: DEFAULTS
  };
  window.addEventListener("beforeunload", () => store.flush());

  /* ------------------------------------------------------------ processes */
  const EXTRA_PATH = ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", paths.bin];
  function procEnv() {
    const env = Object.assign({}, process.env);
    env.PATH = EXTRA_PATH.concat((env.PATH || "").split(":")).filter(Boolean).join(":");
    env.LC_ALL = env.LC_ALL || "en_US.UTF-8";
    env.LANG = env.LANG || "en_US.UTF-8"; // pbcopy/pbpaste pick their text encoding from LANG only
    return env;
  }
  /** Run a process. Returns { promise, kill }. onLine(stream, line) receives output lines as they arrive. */
  function spawn(cmd, args, opts = {}) {
    let child, killed = false;
    const promise = new Promise((resolve, reject) => {
      try { child = cp.spawn(cmd, args, { env: procEnv(), cwd: opts.cwd, detached: false }); }
      catch (e) { reject(e); return; }
      let out = "", err = "";
      const feed = (stream, buf) => {
        const s = buf.toString();
        if (stream === "stdout") out += s; else err += s;
        if (out.length > 8e6) out = out.slice(-4e6);
        if (err.length > 8e6) err = err.slice(-4e6);
        if (opts.onLine) s.split(/\r|\n/).forEach((l) => l && opts.onLine(stream, l));
      };
      child.stdout.on("data", (d) => feed("stdout", d));
      child.stderr.on("data", (d) => feed("stderr", d));
      child.on("error", reject);
      child.on("close", (code, signal) => resolve({ code, signal, stdout: out, stderr: err, killed }));
    });
    return { promise, kill: () => { killed = true; try { child && child.kill("SIGTERM"); } catch (e) {} } };
  }
  const run = (cmd, args, opts) => spawn(cmd, args, opts).promise;

  /* ------------------------------------------------------------ archives */
  // PowerShell single-quote escaping for paths passed to Expand-/Compress-Archive on Windows.
  const psq = (s) => "'" + String(s).replace(/'/g, "''") + "'";
  const PS = ["-NoProfile", "-NonInteractive", "-Command"];
  const archive = {
    async zip(srcDir, outFile) {
      fsx.rm(outFile);
      let r;
      if (isMac) r = await run("/usr/bin/ditto", ["-c", "-k", "--norsrc", srcDir, outFile]);
      else if (isWin) r = await run("powershell", [...PS, `Compress-Archive -Path ${psq(path.join(srcDir, "*"))} -DestinationPath ${psq(outFile)} -Force`]);
      else r = await run("zip", ["-r", "-q", "-X", outFile, "."], { cwd: srcDir });
      if (r.code !== 0) throw new Error("Couldn’t create archive: " + (r.stderr || r.code));
      return outFile;
    },
    async unzip(file, destDir) {
      fsx.ensureDir(destDir);
      let r;
      if (isMac) r = await run("/usr/bin/ditto", ["-x", "-k", file, destDir]);
      else if (isWin) r = await run("powershell", [...PS, `Expand-Archive -LiteralPath ${psq(file)} -DestinationPath ${psq(destDir)} -Force`]);
      else r = await run("unzip", ["-o", "-q", file, "-d", destDir]);
      if (r.code !== 0) throw new Error("Couldn’t extract archive: " + (r.stderr || r.code));
      return destDir;
    }
  };

  /* ------------------------------------------------------------ clipboard */
  // The panel's web clipboard isn't always available inside After Effects, so text goes through the
  // system's own tool instead: pbcopy/pbpaste on macOS, clip.exe/PowerShell on Windows. Copying rejects
  // when it really failed, so the panel never says "Copied" for something that isn't on the clipboard.
  function pipeTo(cmd, args, data) {
    return new Promise((resolve, reject) => {
      let child;
      try { child = cp.spawn(cmd, args, { env: procEnv(), windowsHide: true }); } catch (e) { reject(e); return; }
      let err = "";
      child.on("error", reject);
      if (child.stderr) child.stderr.on("data", (d) => { err += d; });
      child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(err.trim() || `${path.basename(cmd)} exited with ${code}`))));
      child.stdin.on("error", () => {});
      child.stdin.end(data);
    });
  }
  const clipboard = {
    async writeText(text) {
      text = String(text == null ? "" : text);
      try { await navigator.clipboard.writeText(text); return; } catch (e) {}
      try {
        if (isMac) return await pipeTo("/usr/bin/pbcopy", [], text);
        // clip.exe reads UTF-16 when the text starts with a byte-order mark, so any character survives
        if (isWin) return await pipeTo("clip", [], Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, "utf16le")]));
      } catch (e) { throw new Error("Couldn’t copy to the clipboard: " + e.message); }
      throw new Error("Copying isn’t supported on this system.");
    },
    async readText() {
      try { const t = await navigator.clipboard.readText(); if (t) return t; } catch (e) {}
      let r = null;
      if (isMac) r = await run("/usr/bin/pbpaste", []);
      else if (isWin) r = await run("powershell", [...PS, "[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-Clipboard -Raw"]);
      return r && r.code === 0 ? String(r.stdout || "").replace(/\r?\n$/, "") : "";
    }
  };

  /* ------------------------------------------------------------ HTTP */
  /**
   * GET with redirects, progress and cancellation.
   * opts: { headers, toFile, onProgress({received,total}), maxBytes, timeout }
   * returns { promise, cancel }
   */
  function httpGet(url, opts = {}) {
    let req = null, cancelled = false, file = null;
    const promise = new Promise((resolve, reject) => {
      const go = (u, redirects) => {
        if (cancelled) return reject(Object.assign(new Error("Cancelled"), { cancelled: true }));
        const lib = u.startsWith("https:") ? https : http;
        const headers = Object.assign({ "User-Agent": `DPtoolkit/${B.version} (After Effects extension)` }, opts.headers || {});
        req = lib.get(u, { headers, timeout: opts.timeout || 30000 }, (res) => {
          if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
            res.resume();
            if (redirects > 8) return reject(new Error("Too many redirects"));
            const next = new URL(res.headers.location, u).toString();
            if (u.startsWith("https:") && !next.startsWith("https:")) return reject(new Error("The server tried to switch to an unencrypted connection."));
            return go(next, redirects + 1);
          }
          if (res.statusCode < 200 || res.statusCode >= 300) {
            let body = "";
            res.on("data", (d) => { if (body.length < 4000) body += d; });
            res.on("end", () => reject(Object.assign(new Error(`HTTP ${res.statusCode}`), { status: res.statusCode, body, headers: res.headers })));
            return;
          }
          const total = parseInt(res.headers["content-length"] || "0", 10) || 0;
          let received = 0, chunks = [];
          if (opts.toFile) { fsx.ensureDir(path.dirname(opts.toFile)); file = fs.createWriteStream(opts.toFile); file.on("error", (e) => { if (!cancelled) reject(e); }); }
          res.on("data", (d) => {
            received += d.length;
            if (opts.maxBytes && received > opts.maxBytes) { req.destroy(new Error("Download is larger than allowed")); return; }
            if (cancelled) return;
            if (file) { if (!file.destroyed) file.write(d); } else chunks.push(d);
            if (opts.onProgress) opts.onProgress({ received, total });
          });
          let failed = false;
          const fail = (e) => { if (failed || cancelled) return; failed = true; if (file) { try { file.destroy(); } catch (x) {} } reject(e); };
          res.on("aborted", () => fail(new Error("The connection was interrupted. Please try again.")));
          res.on("end", () => {
            if (failed || cancelled || (file && file.destroyed)) return;
            // A connection that drops early can still end "normally": never hand back a cut-off file.
            if (total && received < total && !res.headers["content-encoding"]) return fail(new Error(`The download was incomplete (${received} of ${total} bytes). Please try again.`));
            const done = () => resolve({ status: res.statusCode, headers: res.headers, url: u, body: file ? null : Buffer.concat(chunks), file: opts.toFile || null, size: received });
            if (file) file.end(done); else done();
          });
          res.on("error", fail);
        });
        req.on("timeout", () => req.destroy(new Error("The connection timed out")));
        req.on("error", (e) => {
          if (file) { try { file.destroy(); } catch (x) {} }
          reject(cancelled ? Object.assign(new Error("Cancelled"), { cancelled: true }) : e);
        });
      };
      go(url, 0);
    });
    return { promise, cancel: () => { cancelled = true; try { req && req.destroy(new Error("Cancelled")); } catch (e) {} } };
  }

  function openPath(p) {
    if (isMac) cp.spawn("/usr/bin/open", [p], { detached: true, stdio: "ignore" }).unref();
    else if (isWin) cp.spawn("explorer.exe", [p], { detached: true, stdio: "ignore" }).unref();
  }
  function revealPath(p) {
    if (isMac) { cp.spawn("/usr/bin/open", ["-R", p], { detached: true, stdio: "ignore" }).unref(); return; }
    if (!isWin) return;
    let isDir = false;
    try { isDir = fs.statSync(p).isDirectory(); } catch (e) {}
    // explorer wants /select,"path" as one verbatim token to highlight a file; a folder opens directly.
    if (isDir) cp.spawn("explorer.exe", [p], { detached: true, stdio: "ignore" }).unref();
    else cp.spawn("explorer.exe", ['/select,"' + p + '"'], { detached: true, stdio: "ignore", windowsVerbatimArguments: true }).unref();
  }
  function openURL(u) {
    if (window.cep && window.cep.util && window.cep.util.openURLInDefaultBrowser) window.cep.util.openURLInDefaultBrowser(u);
    else if (isMac) cp.spawn("/usr/bin/open", [u], { detached: true, stdio: "ignore" }).unref();
    else if (isWin) cp.spawn("cmd", ["/c", "start", "", u], { detached: true, stdio: "ignore" }).unref();
    else window.open(u);
  }

  /* ------------------------------------------------------------ dialogs (CEP) */
  const dialogs = {
    openFiles({ multiple = true, title = "Choose files", types = [] } = {}) {
      if (!(window.cep && window.cep.fs)) return [];
      const r = window.cep.fs.showOpenDialogEx(multiple, false, title, "", types);
      return r && r.err === 0 ? (r.data || []) : [];
    },
    openFolder(title = "Choose a folder", initial = "") {
      if (!(window.cep && window.cep.fs)) return null;
      const r = window.cep.fs.showOpenDialogEx(false, true, title, initial, []);
      return r && r.err === 0 && r.data && r.data[0] ? r.data[0] : null;
    },
    saveFile({ title = "Save", name = "", types = [] } = {}) {
      if (!(window.cep && window.cep.fs)) return null;
      const r = window.cep.fs.showSaveDialogEx(title, "", types, name);
      return r && r.err === 0 && r.data ? r.data : null;
    }
  };

  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }

  Object.assign(DPtoolkit, {
    boot: B, config: CONFIG, version: B.version, isMac, isWin,
    node: { fs, path, os, cp, crypto, https, http },
    paths, fsx, log: logger, bus, store, spawn, run, archive, clipboard, httpGet, openPath, revealPath, openURL, dialogs, uid
  });
  fsx.ensureDir(DATA);
  logger.info(`DPtoolkit ${B.version} (${B.source}) starting; shell ${B.shell.shellVersion}; node ${process.version}; ${process.platform}/${process.arch}`);
})();
