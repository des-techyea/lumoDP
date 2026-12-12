/* In-browser stand-ins for Node modules so the panel UI can be rendered and clicked through in a
   normal browser for visual QA (tests/ui/run_ui.py). Not used inside After Effects. */
(function () {
  const files = Object.assign({}, window.__MOCK_FILES__ || {});
  const dirs = new Set(["/", "/Users", "/Users/test"]);
  const norm = (p) => p.replace(/\/+/g, "/").replace(/\/$/, "") || "/";
  const path = {
    sep: "/",
    join: (...a) => norm(a.filter(Boolean).join("/")),
    dirname: (p) => norm(p).split("/").slice(0, -1).join("/") || "/",
    basename: (p, ext) => { let b = norm(p).split("/").pop(); if (ext && b.endsWith(ext)) b = b.slice(0, -ext.length); return b; },
    extname: (p) => { const b = norm(p).split("/").pop(); const i = b.lastIndexOf("."); return i > 0 ? b.slice(i) : ""; },
    resolve: (...a) => norm(a.join("/")),
    relative: (a, b) => b.replace(a + "/", "")
  };
  const mkdirp = (d) => { d = norm(d); while (d && d !== "/") { dirs.add(d); d = path.dirname(d); } };
  for (const f of Object.keys(files)) mkdirp(path.dirname(f));
  const enoent = (p) => Object.assign(new Error("ENOENT: " + p), { code: "ENOENT" });
  const fs = {
    constants: { X_OK: 1 },
    readFileSync(p) { p = norm(p); if (!(p in files)) throw enoent(p); return files[p]; },
    writeFileSync(p, d) { p = norm(p); mkdirp(path.dirname(p)); files[p] = String(d); },
    appendFileSync(p, d) { p = norm(p); files[p] = (files[p] || "") + d; },
    accessSync(p, mode) { p = norm(p); if (!(p in files) && !dirs.has(p)) throw enoent(p); if (mode === 1 && !(p in files && /bin\//.test(p))) throw enoent(p); },
    existsSync(p) { p = norm(p); return p in files || dirs.has(p); },
    mkdirSync(p) { mkdirp(p); },
    renameSync(a, b) { a = norm(a); b = norm(b); if (a in files) { files[b] = files[a]; delete files[a]; } },
    copyFileSync(a, b) { files[norm(b)] = files[norm(a)]; },
    rmSync(p) { p = norm(p); for (const k of Object.keys(files)) if (k === p || k.startsWith(p + "/")) delete files[k]; dirs.delete(p); },
    chmodSync() {},
    statSync(p) { p = norm(p); if (!(p in files) && !dirs.has(p)) throw enoent(p); return { size: (files[p] || "").length, mtimeMs: Date.now(), isFile: () => p in files, isDirectory: () => dirs.has(p), mode: 0o644 }; },
    readdirSync(p, o) {
      p = norm(p);
      const names = new Map();
      for (const k of Object.keys(files)) if (path.dirname(k) === p) names.set(path.basename(k), false);
      for (const d of dirs) if (d !== p && path.dirname(d) === p) names.set(path.basename(d), true);
      const list = Array.from(names.keys());
      return o && o.withFileTypes ? list.map((n) => ({ name: n, isDirectory: () => names.get(n), isFile: () => !names.get(n) })) : list;
    }
  };
  const os = { homedir: () => "/Users/test", tmpdir: () => "/tmp", arch: () => "arm64", platform: () => "darwin", hostname: () => "test-mac" };
  const fakeProc = () => ({ stdout: { on() {} }, stderr: { on() {} }, on(ev, fn) { if (ev === "close") setTimeout(() => fn(1, null), 10); }, kill() {}, unref() {}, stdin: { end() {} } });
  const cp = { spawn: fakeProc, spawnSync: () => ({ status: 1 }) };
  const stub = { get: () => ({ on() {}, destroy() {} }) };
  const crypto = { createHash: () => ({ update() {}, digest: () => "" }), verify: () => false, createPublicKey: (k) => k };
  const mods = { fs, path, os, child_process: cp, crypto, https: stub, http: stub };
  window.process = { platform: "darwin", arch: "arm64", pid: 1, version: "v16.0.0", env: {} };
  window.__DP_NODE__ = { require: (n) => { if (!mods[n]) throw new Error("mock: no module " + n); return mods[n]; }, files };
})();
