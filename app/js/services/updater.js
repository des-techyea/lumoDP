/*
 * DPtoolkit — secure automatic updates from GitHub Releases.
 *
 *  check   : GET /repos/{repo}/releases/latest → download update-manifest.json + .sig
 *            → verify Ed25519 signature with the public key(s) built into this version
 *            → compare semantic versions.
 *  install : download the payload zip → verify size + SHA-256 from the signed manifest
 *            → extract into versions/<v>.staging → validate → move to versions/<v>
 *            → mark as "pending". The shell activates it on the next start (restart AE or reload
 *            the panel). The current version stays on disk for rollback; if the new one fails to
 *            start twice, the shell rolls back automatically.
 *  shell   : rarely, a release also updates the CEP shell (manifest/bootstrap). Those files are
 *            replaced by a small helper script only after After Effects has quit.
 */
(function () {
  "use strict";
  const L = window.DPtoolkit;
  const { fs, path, crypto, cp } = L.node;
  const { fsx } = L;
  const BS = L.boot.BootState;

  const state = { status: "idle", info: null, error: null, progress: 0 };
  function set(patch) { Object.assign(state, patch); L.bus.emit("update:state", Object.assign({}, state)); }

  function repo() {
    const r = (L.store.get("updates.repo") || L.config.updateRepo || "").trim().replace(/^https?:\/\/github\.com\//, "").replace(/\.git$/, "").replace(/\/$/, "");
    return /^[\w.-]+\/[\w.-]+$/.test(r) ? r : null;
  }

  function verifySignature(text, sigB64) {
    const keys = (L.config.publicKeys || []).filter(Boolean);
    if (!keys.length) throw new Error("This build has no update signing key.");
    const sig = Buffer.from(String(sigB64).trim(), "base64");
    for (const k of keys) {
      try { if (crypto.verify(null, Buffer.from(text, "utf8"), crypto.createPublicKey(k), sig)) return true; } catch (e) {}
    }
    return false;
  }

  function validateManifest(m) {
    const bad = (msg) => { throw new Error("Invalid update manifest: " + msg); };
    if (!m || m.schema !== 1) bad("unknown format");
    if (m.bundleId !== L.boot.shell.bundleId && L.boot.shell.bundleId) bad("it belongs to a different extension");
    if (!BS.parse(m.version)) bad("bad version");
    if (!m.payload || !/^[a-f0-9]{64}$/.test(m.payload.sha256) || !(m.payload.size > 0) || !m.payload.asset) bad("payload description missing");
    if (m.shell && (!/^[a-f0-9]{64}$/.test(m.shell.sha256) || !m.shell.asset || !BS.parse(m.shell.version))) bad("shell description invalid");
    return m;
  }

  async function getJSON(url) {
    const r = await L.httpGet(url, { headers: { Accept: "application/vnd.github+json" }, timeout: 20000 }).promise;
    return JSON.parse(r.body.toString("utf8"));
  }

  /** Check GitHub for a newer signed release. opts.manual ignores snoozes. */
  async function check(opts = {}) {
    const r = repo();
    if (!r) { set({ status: "unconfigured", error: null }); if (opts.manual) throw new Error("No update source is set. Add your GitHub repository in Settings › Updates."); return null; }
    if (["downloading", "verifying", "staging"].includes(state.status)) return state.info;
    set({ status: "checking", error: null });
    try {
      let rel;
      try { rel = await getJSON(`${L.config.githubApi || "https://api.github.com"}/repos/${r}/releases/latest`); }
      catch (e) {
        if (e.status === 404) throw new Error(`No published release found in ${r} yet.`);
        if (e.status === 403) throw new Error("GitHub rate limit reached. DPtoolkit will try again later.");
        throw new Error("Couldn’t reach GitHub: " + e.message);
      }
      const assets = rel.assets || [];
      const man = assets.find((a) => a.name === "update-manifest.json");
      const sig = assets.find((a) => a.name === "update-manifest.json.sig");
      if (!man || !sig) throw new Error(`Release ${rel.tag_name} has no signed update manifest.`);
      const text = (await L.httpGet(man.browser_download_url, { timeout: 20000 }).promise).body.toString("utf8");
      const sigText = (await L.httpGet(sig.browser_download_url, { timeout: 20000 }).promise).body.toString("utf8");
      if (!verifySignature(text, sigText)) throw new Error("The update’s signature is not valid. It was ignored for your safety.");
      const m = validateManifest(JSON.parse(text));
      const tagVersion = String(rel.tag_name || "").replace(/^v/, "");
      if (tagVersion && BS.compare(tagVersion, m.version) !== 0) throw new Error("Release tag and signed manifest disagree; update ignored.");
      const asset = (name) => { const a = assets.find((x) => x.name === name); if (!a) throw new Error(`Release asset ${name} is missing.`); return a.browser_download_url; };
      const info = {
        version: m.version, current: L.version, notes: m.notes || rel.body || "", released: m.released || rel.published_at,
        url: rel.html_url, manifest: m, payloadUrl: asset(m.payload.asset), shellUrl: m.shell && BS.compare(m.shell.version, L.boot.shell.shellVersion) > 0 ? asset(m.shell.asset) : null
      };
      L.store.set("updates.lastCheck", Date.now());
      const st = L.boot.readState();
      const newer = BS.compare(m.version, L.version) > 0;
      const alreadyStaged = st.pending === m.version;
      if (!newer) { set({ status: "uptodate", info }); return null; }
      if (alreadyStaged) { set({ status: "ready", info }); return info; }
      if ((st.failed || []).includes(m.version) && !opts.manual) { set({ status: "uptodate", info }); return null; }
      set({ status: "available", info });
      const snoozed = (L.store.get("updates.snoozed") || {})[m.version];
      if (opts.manual || !snoozed || Date.now() > snoozed) L.bus.emit("update:available", info);
      return info;
    } catch (e) {
      L.log.warn("update check failed:", e.message);
      set({ status: "error", error: e.message });
      if (opts.manual) throw e;
      return null;
    }
  }

  function snooze(version, hours = 24) {
    const s = Object.assign({}, L.store.get("updates.snoozed") || {});
    s[version] = Date.now() + hours * 3600 * 1000;
    L.store.set("updates.snoozed", s);
  }

  let current = null;
  async function downloadVerified(url, expect, label, base, span) {
    const tmp = path.join(L.paths.staging, path.basename(new URL(url).pathname) + ".part");
    fsx.ensureDir(L.paths.staging);
    current = L.httpGet(url, {
      toFile: tmp, timeout: 60000, maxBytes: expect.size ? expect.size + 1024 : 0,
      onProgress: (p) => set({ status: "downloading", progress: base + span * (p.total ? p.received / p.total : expect.size ? p.received / expect.size : 0), label })
    });
    await current.promise;
    current = null;
    set({ status: "verifying", label: "Verifying integrity…" });
    const size = fs.statSync(tmp).size;
    if (expect.size && size !== expect.size) { fsx.rm(tmp); throw new Error(`Download size mismatch (${size} ≠ ${expect.size}).`); }
    const sum = await fsx.sha256File(tmp);
    if (sum !== expect.sha256) { fsx.rm(tmp); throw new Error("Checksum mismatch — the download was discarded."); }
    return tmp;
  }

  async function install(info) {
    info = info || state.info;
    if (!info) throw new Error("No update to install.");
    const m = info.manifest;
    try {
      set({ status: "downloading", progress: 0, error: null, label: "Downloading update…" });
      const zip = await downloadVerified(info.payloadUrl, m.payload, "Downloading update…", 0, info.shellUrl ? 0.8 : 1);
      set({ status: "staging", label: "Preparing new version…" });
      const stagingDir = path.join(L.paths.versions, m.version + ".staging");
      fsx.rm(stagingDir);
      await L.archive.unzip(zip, stagingDir);
      fsx.rm(zip);
      let root = stagingDir;
      if (!fsx.exists(path.join(root, "payload.json"))) {
        const sub = fs.readdirSync(root).map((n) => path.join(root, n)).find((p) => fsx.exists(path.join(p, "payload.json")));
        if (sub) root = sub;
      }
      const pj = fsx.readJSON(path.join(root, "payload.json"), null);
      if (!pj || pj.version !== m.version) { fsx.rm(stagingDir); throw new Error("The downloaded package is not the expected version."); }
      for (const f of (pj.scripts || []).concat(pj.styles || [], pj.host || [])) {
        if (!fsx.exists(path.join(root, f))) { fsx.rm(stagingDir); throw new Error("The downloaded package is incomplete (" + f + ")."); }
      }
      const dest = path.join(L.paths.versions, m.version);
      fsx.rm(dest);
      fs.renameSync(root, dest);
      if (root !== stagingDir) fsx.rm(stagingDir);

      if (info.shellUrl) await stageShell(info, m);

      const st = L.boot.readState();
      L.boot.writeState(BS.requestVersion(st, m.version));
      cleanup(m.version);
      L.log.info("update staged", m.version);
      set({ status: "ready", progress: 1, label: "Update ready" });
      L.bus.emit("update:ready", info);
      return true;
    } catch (e) {
      if (current) { current.cancel(); current = null; }
      set({ status: "error", error: e.message });
      L.log.error("update install failed", e);
      throw e;
    }
  }

  async function stageShell(info, m) {
    const zip = await downloadVerified(info.shellUrl, m.shell, "Downloading extension shell…", 0.8, 0.2);
    const dir = path.join(L.paths.staging, "shell-" + m.shell.version);
    fsx.rm(dir);
    await L.archive.unzip(zip, dir);
    fsx.rm(zip);
    let root = dir;
    if (!fsx.exists(path.join(root, "CSXS", "manifest.xml"))) {
      const sub = fs.readdirSync(dir).map((n) => path.join(dir, n)).find((p) => fsx.exists(path.join(p, "CSXS", "manifest.xml")));
      if (!sub) throw new Error("The shell update is incomplete.");
      root = sub;
    }
    L.fsx.writeJSON(path.join(L.paths.staging, "shell-pending.json"), { version: m.shell.version, dir: root });
    spawnHelper(root);
  }

  /** Waits for After Effects to quit, then swaps the shell folder (with backup). Never touches a running AE.
   *  macOS uses a bash helper, Windows a .cmd helper; both back up first and restore on failure. */
  function spawnHelper(stagedDir) {
    fsx.ensureDir(L.paths.bin);
    const backup = path.join(L.paths.backups, "shell-" + L.boot.shell.shellVersion);
    const logFile = path.join(L.paths.logs, "update-helper.log");
    let child;
    if (L.isMac) {
      const src = path.join(L.paths.payload, "helper", "dptoolkit-update-helper.sh");
      const helper = path.join(L.paths.bin, "dptoolkit-update-helper.sh");
      fs.copyFileSync(src, helper);
      fs.chmodSync(helper, 0o755);
      child = cp.spawn("/bin/bash", [helper, stagedDir, L.paths.extension, backup, logFile], { detached: true, stdio: "ignore" });
    } else if (L.isWin) {
      const src = path.join(L.paths.payload, "helper", "dptoolkit-update-helper.cmd");
      const helper = path.join(L.paths.bin, "dptoolkit-update-helper.cmd");
      fs.copyFileSync(src, helper);
      child = cp.spawn("cmd", ["/c", helper, stagedDir, L.paths.extension, backup, logFile], { detached: true, stdio: "ignore", windowsHide: true });
    } else {
      return;
    }
    child.unref();
    try { fs.writeFileSync(path.join(L.paths.staging, "helper.pid"), String(child.pid)); } catch (e) {}
    L.log.info("update helper started", child.pid);
  }

  /** True if an update helper launched earlier is still waiting for After Effects to quit. */
  function helperRunning() {
    if (L.isMac) {
      try { return cp.spawnSync("/usr/bin/pgrep", ["-f", "dptoolkit-update-helper.sh"]).status === 0; } catch (e) { return false; }
    }
    try {
      const pid = parseInt(fs.readFileSync(path.join(L.paths.staging, "helper.pid"), "utf8"), 10);
      if (!pid) return false;
      process.kill(pid, 0); // throws if that process is gone
      return true;
    } catch (e) { return false; }
  }

  /** If a shell update is staged but no helper is waiting (e.g. after a reboot), start one again. */
  function resumeShellUpdate() {
    const p = fsx.readJSON(path.join(L.paths.staging, "shell-pending.json"), null);
    if (!p) return;
    if (BS.compare(L.boot.shell.shellVersion, p.version) >= 0 || !fsx.exists(p.dir)) { fsx.rm(path.join(L.paths.staging, "shell-pending.json")); return; }
    if (!L.isMac && !L.isWin) return;
    try { if (!helperRunning()) spawnHelper(p.dir); } catch (e) {}
  }

  function cancel() { if (current) current.cancel(); }

  /** Keep only the active, previous and pending versions on disk. */
  function cleanup(keepAlso) {
    const st = L.boot.readState();
    const keep = new Set([st.active, st.previous, st.pending, keepAlso, L.version].filter(Boolean));
    let list = [];
    try { list = fs.readdirSync(L.paths.versions); } catch (e) { return; }
    for (const v of list) if (!keep.has(v)) fsx.rm(path.join(L.paths.versions, v));
  }

  // versions before the licence check are never offered again (see shell: minPayloadVersion)
  const FLOOR = (L.boot.shell && L.boot.shell.minPayloadVersion) || "1.2.0"; // 1.2.0 = first version with the licence check
  const allowedVersion = (v) => !!v && BS.compare(v, FLOOR) >= 0;
  function previousVersion() {
    const p = previousCandidate();
    return p && allowedVersion(p.version) ? p : null;
  }
  function previousCandidate() {
    const st = L.boot.readState();
    const bv = fsx.readJSON(path.join(L.boot.builtinPath, "payload.json"), {}).version;
    if (st.previous && st.previous !== st.active) return st.previous === "builtin" ? { id: "builtin", version: bv, label: "Installed version (" + (bv || "built-in") + ")" } : { id: st.previous, version: st.previous, label: "Version " + st.previous };
    if (L.boot.source !== "builtin") return { id: "builtin", version: bv, label: "Installed version (" + (bv || "built-in") + ")" };
    return null;
  }
  function restorePrevious() {
    const prev = previousVersion();
    if (!prev) throw new Error("There is no previous version to restore.");
    L.boot.writeState(BS.requestVersion(L.boot.readState(), prev.id));
    set({ status: "ready", label: "Restart to restore" });
    return prev;
  }

  let timer = null;
  function startSchedule() {
    clearInterval(timer);
    if (!L.store.get("updates.auto")) return;
    const hours = Math.max(1, +L.store.get("updates.intervalHours") || 6);
    const last = +L.store.get("updates.lastCheck") || 0;
    const due = Date.now() - last > 30 * 60 * 1000;
    if (due) setTimeout(() => check(), 4000);
    timer = setInterval(() => check(), hours * 3600 * 1000);
  }

  L.updater = { state, check, install, cancel, snooze, restorePrevious, previousVersion, startSchedule, resumeShellUpdate, verifySignature, validateManifest, repo, cleanup };
})();
