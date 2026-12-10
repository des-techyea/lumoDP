/* DPtoolkit — overlays: videos and images (light leaks, film grain, dust, transitions) that live in a real
   folder on disk. DPtoolkit scans the folder, guesses the right blend mode from folder and file names,
   makes preview thumbnails and adds an overlay above the selected layer at the playhead.

   Folder:   <preset library>/Overlays (or a custom folder from Settings › Presets)
   Settings: <overlay folder>/.lumo-overlays.json  — per-file and per-folder blend modes (travels with the folder) */
(function () {
  "use strict";
  const L = window.DPtoolkit;
  const { fs, path, crypto } = L.node;
  const { fsx } = L;

  const VIDEO = /\.(mov|mp4|m4v|avi|mxf)$/i;
  const IMAGE = /\.(png|jpe?g|tiff?)$/i;
  const isMedia = (p) => VIDEO.test(p) || IMAGE.test(p);
  const SETTINGS_FILE = ".lumo-overlays.json";
  const STARTER = ["Light Leaks", "Film Grain", "Dust & Scratches", "Transitions"];

  const MODES = [
    { value: "normal", label: "Normal" },
    { value: "screen", label: "Screen" },
    { value: "add", label: "Add" },
    { value: "lighten", label: "Lighten" },
    { value: "overlay", label: "Overlay" },
    { value: "softLight", label: "Soft Light" },
    { value: "multiply", label: "Multiply" }
  ];
  const label = (m) => (MODES.find((x) => x.value === m) || MODES[0]).label;

  /* ------------------------------------------------------------ blend mode detection */
  const TAG = /[[({]\s*(normal|screen|add|lighten|overlay|soft\s?light|multiply|linear\s?dodge)\s*[\])}]/;
  const EXPLICIT = /(?:^|\s)(screen|add|lighten|soft\s?light|multiply|linear\s?dodge)(?=\s|$)/;
  const CATEGORIES = [
    ["screen", /(?:^|\s)(light\s?leaks?|leaks?|lens\s?flares?|flares?|bokeh|light\s?burns?|burns?|glows?|prisms?|sun\s?rays?|rays|lights?\s?streaks?)(?=\s|$)/],
    ["add", /(?:^|\s)(dust|scratch(?:es)?|specks?|particles?|sparkles?|sparks?|embers?|fireflies|glitter|hair)(?=\s|$)/],
    ["overlay", /(?:^|\s)(film\s?grain|grain|grains|noise|textures?|paper)(?=\s|$)/],
    ["normal", /(?:^|\s)(transitions?|wipes?|swipes?|whips?|swooshes?|shape\s?transitions?)(?=\s|$)/]
  ];
  function words(s) {
    return String(s || "")
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .toLowerCase()
      .replace(/&/g, " ")
      .replace(/[_\-.+,]+/g, " ")
      .replace(/(\D)(\d)/g, "$1 $2")
      .replace(/\s+/g, " ")
      .trim();
  }
  const norm = (m) => (m === "soft light" || m === "softlight" ? "softLight" : /linear\s?dodge/.test(m) ? "add" : m);

  /**
   * Guess the blend mode from a path relative to the overlay folder ("Light Leaks/Warm 01.mov").
   * Order: a tag like [Screen] → a blend-mode word (Screen, Add, Soft Light…) → a category word
   * (light leak, dust, grain, transition…) → "Overlay" in the file name → Normal.
   * The file name is checked before its folders, the deepest folder before its parents.
   */
  function detectBlend(rel) {
    const parts = String(rel || "").split(/[\\/]+/).filter(Boolean);
    if (!parts.length) return { mode: "normal", why: "default" };
    const file = parts[parts.length - 1].replace(/\.[^.]+$/, "");
    const segs = [{ text: file, where: "file name" }];
    for (let i = parts.length - 2; i >= 0; i--) segs.push({ text: parts[i], where: `folder “${parts[i]}”` });
    for (const s of segs) { const m = String(s.text).toLowerCase().match(TAG); if (m) return { mode: norm(m[1].replace(/\s+/g, " ")), why: s.where }; }
    for (const s of segs) { const m = words(s.text).match(EXPLICIT); if (m) return { mode: norm(m[1].replace(/\s+/g, " ")), why: s.where }; }
    for (const s of segs) {
      const w = words(s.text);
      for (const [mode, re] of CATEGORIES) if (re.test(w)) return { mode, why: s.where };
    }
    if (/(?:^|\s)overlay(?=\s|$)/.test(words(file))) return { mode: "overlay", why: "file name" };
    return { mode: "normal", why: "default" };
  }

  /* ------------------------------------------------------------ folder + settings */
  function root() { return L.store.get("overlays.folder") || path.join(L.library.root, "Overlays"); }
  function ensureRoot() {
    const r = root();
    if (!fsx.exists(r)) {
      fsx.ensureDir(r);
      for (const n of STARTER) fsx.ensureDir(path.join(r, n));
    }
    return r;
  }
  let cfg = null, cfgRoot = null;
  function settings() {
    const r = root();
    if (!cfg || cfgRoot !== r) {
      cfg = fsx.readJSON(path.join(r, SETTINGS_FILE), null) || {};
      cfg.items = cfg.items || {};
      cfg.folders = cfg.folders || {};
      cfgRoot = r;
    }
    return cfg;
  }
  function saveSettings() {
    try { fsx.writeJSON(path.join(ensureRoot(), SETTINGS_FILE), { version: 1, items: cfg.items, folders: cfg.folders }); }
    catch (e) { L.log.error("overlay settings save failed", e); throw new Error("Couldn’t save the overlay settings: " + e.message); }
    L.bus.emit("overlays:changed");
  }
  const key = (rel) => String(rel || "").split(path.sep).join("/");

  /** Effective blend mode for a file: own setting › nearest folder setting › detected. */
  function blendFor(rel) {
    const c = settings(), k = key(rel);
    if (c.items[k] && c.items[k].blend) return { mode: c.items[k].blend, source: "item", why: "set for this overlay" };
    const parts = k.split("/");
    for (let i = parts.length - 1; i > 0; i--) {
      const f = parts.slice(0, i).join("/");
      if (c.folders[f]) return { mode: c.folders[f], source: "folder", why: `set for folder “${parts[i - 1]}”` };
    }
    const d = detectBlend(k);
    return { mode: d.mode, source: "auto", why: d.why === "default" ? "no hint in the name" : "from " + d.why };
  }
  function setBlend(rel, mode) {
    const c = settings(), k = key(rel);
    if (!mode) { if (c.items[k]) delete c.items[k].blend; if (c.items[k] && !Object.keys(c.items[k]).length) delete c.items[k]; }
    else c.items[k] = Object.assign(c.items[k] || {}, { blend: mode });
    saveSettings();
  }
  function setFolderBlend(relDir, mode) {
    const c = settings(), k = key(relDir);
    if (!mode) delete c.folders[k]; else c.folders[k] = mode;
    saveSettings();
  }
  const folderBlend = (relDir) => settings().folders[key(relDir)] || null;
  /** Pinned overlays show in the favourites bar of the Presets tab. */
  function setPin(rel, on) {
    const c = settings(), k = key(rel);
    if (on) c.items[k] = Object.assign(c.items[k] || {}, { pin: true });
    else if (c.items[k]) { delete c.items[k].pin; if (!Object.keys(c.items[k]).length) delete c.items[k]; }
    saveSettings();
  }
  const isPinned = (rel) => !!(settings().items[key(rel)] && settings().items[key(rel)].pin);
  function pinned() {
    const out = [], r = root();
    for (const k of Object.keys(settings().items)) {
      if (!settings().items[k].pin) continue;
      const abs = path.join(r, k);
      try { out.push(itemOf(abs, fs.statSync(abs))); } catch (e) {}
    }
    return out.sort(sortName);
  }

  /* ------------------------------------------------------------ listing */
  function safeDir(relDir) {
    const r = path.resolve(root());
    const d = path.resolve(r, relDir || "");
    if (d !== r && !d.startsWith(r + path.sep)) throw new Error("That folder is outside the overlay folder.");
    return d;
  }
  function itemOf(abs, st) {
    const rel = key(path.relative(root(), abs));
    const b = blendFor(rel);
    return { rel, abs, name: path.basename(abs).replace(/\.[^.]+$/, ""), ext: path.extname(abs).slice(1).toLowerCase(),
      kind: VIDEO.test(abs) ? "video" : "image", size: st.size, mtime: st.mtimeMs, blend: b.mode, blendSource: b.source, blendWhy: b.why };
  }
  function countMedia(dir, depth = 0) {
    if (depth > 6) return 0;
    let n = 0, list = [];
    try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return 0; }
    for (const e of list) {
      if (e.name.startsWith(".")) continue;
      if (e.isDirectory()) n += countMedia(path.join(dir, e.name), depth + 1);
      else if (isMedia(e.name)) n++;
    }
    return n;
  }
  const sortName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true });

  /** Folders and overlays directly inside relDir ("" = top level). */
  function list(relDir) {
    ensureRoot();
    const dir = safeDir(relDir);
    const out = { folders: [], items: [] };
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return out; }
    for (const e of entries) {
      if (e.name.startsWith(".")) continue;
      const abs = path.join(dir, e.name);
      let st;
      try { st = fs.statSync(abs); } catch (x) { continue; }
      if (st.isDirectory()) {
        const rel = key(path.relative(root(), abs));
        out.folders.push({ name: e.name, rel, count: countMedia(abs), blend: folderBlend(rel) });
      } else if (st.isFile() && isMedia(e.name)) out.items.push(itemOf(abs, st));
    }
    out.folders.sort(sortName);
    out.items.sort(sortName);
    return out;
  }
  function all() {
    ensureRoot();
    return fsx.walk(root(), isMedia).map((p) => { try { return itemOf(p, fs.statSync(p)); } catch (e) { return null; } }).filter(Boolean);
  }
  function search(q) {
    const terms = String(q || "").toLowerCase().split(/\s+/).filter(Boolean);
    return all().filter((it) => terms.every((t) => it.rel.toLowerCase().includes(t))).sort(sortName);
  }
  function breadcrumb(relDir) {
    const parts = key(relDir).split("/").filter(Boolean);
    return parts.map((name, i) => ({ name, rel: parts.slice(0, i + 1).join("/") }));
  }
  function createFolder(relDir, name) {
    const clean = fsx.safeName(name, 60);
    const d = path.join(safeDir(relDir), clean);
    if (fsx.exists(d)) throw new Error(`A folder named “${clean}” already exists here.`);
    fsx.ensureDir(d);
    L.bus.emit("overlays:changed");
    return d;
  }

  /* ------------------------------------------------------------ adding files (Finder drop / import) */
  /** Copy media files and folders (only their media) into relDir. Existing files are never overwritten. */
  async function addPaths(paths, relDir) {
    ensureRoot();
    const dest = safeDir(relDir);
    const report = { added: 0, skipped: [], folders: 0 };
    const copyOne = async (src, dir) => {
      const target = fsx.uniquePath(path.join(dir, path.basename(src)));
      await fs.promises.copyFile(src, target);
      report.added++;
    };
    const copyTree = async (src, dir, depth) => {
      if (depth > 8) return;
      const target = path.join(dir, path.basename(src));
      fsx.ensureDir(target);
      report.folders++;
      let entries = [];
      try { entries = fs.readdirSync(src, { withFileTypes: true }); } catch (e) { return; }
      for (const e of entries) {
        if (e.name.startsWith(".")) continue;
        const p = path.join(src, e.name);
        if (e.isDirectory()) await copyTree(p, target, depth + 1);
        else if (isMedia(e.name)) { if (!fsx.exists(path.join(target, e.name))) await copyOne(p, target); }
      }
    };
    const r = path.resolve(root());
    for (const p of paths) {
      let st;
      try { st = fs.statSync(p); } catch (e) { report.skipped.push(path.basename(p)); continue; }
      if (path.resolve(p).startsWith(r + path.sep)) { report.skipped.push(path.basename(p) + " (already in the overlay folder)"); continue; }
      try {
        if (st.isDirectory()) await copyTree(p, dest, 0);
        else if (isMedia(p)) await copyOne(p, dest);
        else report.skipped.push(path.basename(p));
      } catch (e) { report.skipped.push(path.basename(p) + " (" + e.message + ")"); }
    }
    L.bus.emit("overlays:changed");
    return report;
  }

  /* ------------------------------------------------------------ thumbnails */
  const THUMBS = () => fsx.ensureDir(path.join(L.paths.cache, "overlay-thumbs"));
  const failed = new Set();
  const pending = new Map();
  const queue = [];
  let running = 0;
  function thumbKey(it) { return crypto.createHash("sha1").update(it.abs + "|" + it.size + "|" + Math.round(it.mtime)).digest("hex").slice(0, 20); }
  function cachedThumb(it) {
    if (it.kind === "image" && it.size < 1.5 * 1024 * 1024) return it.abs;
    const p = path.join(THUMBS(), thumbKey(it) + ".jpg");
    return fsx.exists(p) ? p : null;
  }
  function withTimeout(job, ms) {
    const t = setTimeout(() => job.kill(), ms);
    return job.promise.finally(() => clearTimeout(t));
  }
  async function makeThumb(it) {
    const out = path.join(THUMBS(), thumbKey(it) + ".jpg");
    const ffmpeg = L.tools.find("ffmpeg");
    if (it.kind === "video" && ffmpeg) {
      let at = 1;
      const ffprobe = L.tools.find("ffprobe");
      if (ffprobe) {
        try {
          const r = await withTimeout(L.spawn(ffprobe, ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", it.abs]), 10000);
          const d = parseFloat(r.stdout);
          if (d > 0) at = Math.min(d * 0.4, Math.max(0, d - 0.1));
        } catch (e) {}
      }
      const r = await withTimeout(L.spawn(ffmpeg, ["-hide_banner", "-nostdin", "-y", "-ss", at.toFixed(2), "-i", it.abs, "-frames:v", "1", "-vf", "scale=320:-2", "-q:v", "4", out]), 20000);
      if (r.code === 0 && fsx.exists(out)) return out;
    }
    if (L.isMac && it.kind === "image") {
      const r = await withTimeout(L.spawn("/usr/bin/sips", ["-s", "format", "jpeg", "-Z", "320", it.abs, "--out", out]), 15000);
      if (r.code === 0 && fsx.exists(out)) return out;
    }
    if (L.isMac) {
      // Quick Look makes thumbnails for most videos without any extra tools.
      const tmp = path.join(THUMBS(), "ql-" + thumbKey(it));
      fsx.ensureDir(tmp);
      try {
        const r = await withTimeout(L.spawn("/usr/bin/qlmanage", ["-t", "-s", "320", "-o", tmp, it.abs]), 20000);
        const made = fs.readdirSync(tmp).find((n) => /\.png$/i.test(n));
        if (r.code === 0 && made) {
          const png = path.join(THUMBS(), thumbKey(it) + ".png");
          fs.renameSync(path.join(tmp, made), png);
          return png;
        }
      } finally { fsx.rm(tmp); }
    }
    if (it.kind === "image") return it.abs;
    return null;
  }
  function pump() {
    while (running < 2 && queue.length) {
      const it = queue.shift();
      running++;
      const k = thumbKey(it);
      makeThumb(it)
        .then((p) => { const cbs = pending.get(k) || []; pending.delete(k); if (!p) failed.add(k); cbs.forEach((cb) => { try { cb(p); } catch (e) {} }); })
        .catch((e) => { failed.add(k); pending.delete(k); L.log.warn("overlay thumbnail", it.rel, e && e.message); })
        .finally(() => { running--; pump(); });
    }
  }
  /** Calls cb(pathOrNull) with a thumbnail; immediately when cached, otherwise when it's made. */
  function thumb(it, cb) {
    const c = cachedThumb(it);
    if (c) { cb(c); return; }
    const png = path.join(THUMBS(), thumbKey(it) + ".png");
    if (fsx.exists(png)) { cb(png); return; }
    const k = thumbKey(it);
    if (failed.has(k)) { cb(null); return; }
    if (pending.has(k)) { pending.get(k).push(cb); return; }
    pending.set(k, [cb]);
    queue.push(it);
    pump();
  }

  /* ------------------------------------------------------------ adding to the composition */
  async function addToComp(it, o = {}) {
    if (!fsx.exists(it.abs)) throw new Error("The overlay file is no longer in the overlay folder.");
    const blend = o.blend || it.blend || blendFor(it.rel).mode;
    return L.host.call("overlayAdd", {
      path: it.abs, blend,
      fit: L.store.get("overlays.fit") || "cover",
      folder: L.store.get("overlays.projectFolder") || "DPtoolkit Overlays"
    }, { label: "Adding " + it.name });
  }

  L.overlays = {
    MODES, label, detectBlend, isMedia, VIDEO, IMAGE,
    root, ensureRoot, list, all, search, breadcrumb, createFolder, addPaths,
    blendFor, setBlend, setFolderBlend, folderBlend, setPin, isPinned, pinned, thumb, addToComp
  };
})();
