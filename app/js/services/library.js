/* DPtoolkit — preset library: persistent folders/categories, presets, favorites, previews, import/export. */
(function () {
  "use strict";
  const L = window.DPtoolkit;
  const { fs, path } = L.node;
  const { fsx } = L;

  const IMG = /\.(png|jpe?g|gif|webp)$/i;
  let root, file, data;

  function rootDir() { return L.store.get("presets.storage") || L.paths.presets; }

  function load() {
    root = rootDir();
    file = path.join(root, "library.json");
    fsx.ensureDir(path.join(root, "files"));
    fsx.ensureDir(path.join(root, "previews"));
    data = fsx.readJSON(file, null);
    if (!data || !Array.isArray(data.items)) {
      if (fsx.exists(file)) {
        // keep a copy of an unreadable library instead of overwriting it
        try { fs.copyFileSync(file, file + ".corrupt-" + Date.now()); } catch (e) {}
      }
      data = { version: 1, folders: [], items: [] };
      save(true);
    }
    data.folders = data.folders || [];
    return data;
  }

  // Writes are immediate (the file is small) so nothing is lost if After Effects quits right after a change.
  function save() {
    const write = () => {
      try {
        if (fsx.exists(file)) fs.copyFileSync(file, file + ".bak");
        fsx.writeJSON(file, data);
      } catch (e) { L.log.error("library save failed", e); L.ui.toast("Couldn’t save the preset library: " + e.message, { type: "error" }); }
    };
    write();
    L.bus.emit("library:changed");
  }

  const abs = (rel) => (rel ? path.join(root, rel) : null);
  const byId = (id) => data.items.find((i) => i.id === id);
  const folderById = (id) => data.folders.find((f) => f.id === id);
  const nextOrder = (list) => list.reduce((m, x) => Math.max(m, x.order || 0), 0) + 1;

  function children(folderId) {
    return {
      folders: data.folders.filter((f) => (f.parent || null) === (folderId || null)).sort((a, b) => (a.order || 0) - (b.order || 0) || a.name.localeCompare(b.name)),
      items: data.items.filter((i) => (i.folder || null) === (folderId || null)).sort(sorter())
    };
  }
  function sorter() {
    const by = L.store.get("presets.sortBy");
    if (by === "name") return (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true });
    if (by === "recent") return (a, b) => (b.lastUsed || 0) - (a.lastUsed || 0);
    if (by === "added") return (a, b) => (b.added || 0) - (a.added || 0);
    return (a, b) => (a.order || 0) - (b.order || 0);
  }
  function breadcrumb(folderId) {
    const out = [];
    let f = folderById(folderId);
    while (f) { out.unshift(f); f = folderById(f.parent); }
    return out;
  }
  function descendants(folderId) {
    const out = [folderId];
    for (const f of data.folders) if (f.parent === folderId) out.push(...descendants(f.id));
    return out;
  }
  function countIn(folderId) {
    const ids = new Set(descendants(folderId));
    return data.items.filter((i) => ids.has(i.folder)).length;
  }

  /* ------------------------------------------------------------ import */
  function importFile(src, folderId, opts = {}) {
    if (!/\.ffx$/i.test(src)) throw new Error("Not an After Effects preset (.ffx): " + path.basename(src));
    const st = fs.statSync(src);
    const id = L.uid();
    const rel = path.join("files", id + ".ffx");
    fs.copyFileSync(src, path.join(root, rel));
    const name = path.basename(src).replace(/\.ffx$/i, "").replace(/\.ae\d+$/i, "");
    const item = { id, name, file: rel, folder: folderId || null, order: nextOrder(data.items), fav: false, preview: null, added: Date.now(), size: st.size, source: src };
    // pick up a preview image that sits next to the preset (same name)
    for (const ext of [".png", ".jpg", ".jpeg", ".gif", ".webp"]) {
      const cand = src.replace(/\.ffx$/i, ext);
      if (fsx.exists(cand)) { try { setPreviewFile(item, cand); } catch (e) {} break; }
    }
    data.items.push(item);
    if (!opts.deferSave) save();
    return item;
  }

  /** Import a mix of .ffx files and folders. Folders are recreated as sub-folders. */
  function importPaths(list, folderId) {
    const report = { added: 0, skipped: [], folders: 0 };
    for (const p of list) {
      let st;
      try { st = fs.statSync(p); } catch (e) { report.skipped.push(path.basename(p)); continue; }
      if (st.isDirectory()) importDir(p, folderId, report);
      else if (/\.ffx$/i.test(p)) {
        try { importFile(p, folderId, { deferSave: true }); report.added++; } catch (e) { report.skipped.push(path.basename(p)); }
      } else if (!IMG.test(p)) report.skipped.push(path.basename(p));
    }
    save();
    return report;
  }
  function importDir(dir, parentId, report) {
    const f = createFolder(path.basename(dir), parentId, true);
    report.folders++;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    for (const e of entries) {
      if (e.name.startsWith(".")) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) importDir(p, f.id, report);
      else if (/\.ffx$/i.test(e.name)) {
        try { importFile(p, f.id, { deferSave: true }); report.added++; } catch (x) { report.skipped.push(e.name); }
      }
    }
  }

  /* ------------------------------------------------------------ folders */
  function createFolder(name, parentId, deferSave) {
    const f = { id: L.uid(), name: name || "New Folder", parent: parentId || null, order: nextOrder(data.folders), created: Date.now() };
    data.folders.push(f);
    if (!deferSave) save();
    return f;
  }
  function renameFolder(id, name) { const f = folderById(id); if (f && name) { f.name = name; save(); } }
  function moveFolder(id, parentId) {
    if (id === parentId || descendants(id).includes(parentId)) throw new Error("A folder can’t be moved into itself.");
    const f = folderById(id); if (f) { f.parent = parentId || null; save(); }
  }
  function deleteFolder(id) {
    const ids = new Set(descendants(id));
    for (const it of data.items.filter((i) => ids.has(i.folder))) removeFiles(it);
    data.items = data.items.filter((i) => !ids.has(i.folder));
    data.folders = data.folders.filter((f) => !ids.has(f.id));
    save();
  }

  /* ------------------------------------------------------------ items */
  function rename(id, name) { const it = byId(id); if (it && name) { it.name = name; save(); } }
  function move(ids, folderId) { for (const id of [].concat(ids)) { const it = byId(id); if (it) { it.folder = folderId || null; it.order = nextOrder(data.items); } } save(); }
  function toggleFav(id) { const it = byId(id); if (it) { it.fav = !it.fav; save(); } return it && it.fav; }
  function duplicate(id) {
    const it = byId(id); if (!it) return null;
    const copy = Object.assign({}, it, { id: L.uid(), name: it.name + " copy", added: Date.now(), fav: false, order: it.order + 0.5 });
    copy.file = path.join("files", copy.id + ".ffx");
    fs.copyFileSync(abs(it.file), abs(copy.file));
    if (it.preview && fsx.exists(abs(it.preview))) {
      copy.preview = path.join("previews", copy.id + path.extname(it.preview));
      fs.copyFileSync(abs(it.preview), abs(copy.preview));
    }
    data.items.push(copy);
    renumber(copy.folder);
    save();
    return copy;
  }
  function removeFiles(it) { fsx.rm(abs(it.file)); if (it.preview) fsx.rm(abs(it.preview)); }
  function remove(ids) {
    const set = new Set([].concat(ids));
    for (const it of data.items.filter((i) => set.has(i.id))) removeFiles(it);
    data.items = data.items.filter((i) => !set.has(i.id));
    save();
  }
  function renumber(folderId) {
    data.items.filter((i) => (i.folder || null) === (folderId || null)).sort((a, b) => (a.order || 0) - (b.order || 0)).forEach((it, i) => { it.order = i + 1; });
  }
  /** Move item `id` before item `beforeId` (or to the end when beforeId is null), within its folder. */
  function reorder(id, beforeId) {
    const it = byId(id); if (!it) return;
    const list = data.items.filter((i) => (i.folder || null) === (it.folder || null) && i.id !== id).sort((a, b) => (a.order || 0) - (b.order || 0));
    const idx = beforeId ? list.findIndex((i) => i.id === beforeId) : -1;
    if (idx < 0) list.push(it); else list.splice(idx, 0, it);
    list.forEach((x, i) => { x.order = i + 1; });
    if (L.store.get("presets.sortBy") !== "manual") L.store.set("presets.sortBy", "manual");
    save();
  }
  function setPreviewFile(it, img) {
    if (!IMG.test(img)) throw new Error("Use a PNG, JPG, GIF or WebP image.");
    if (it.preview) fsx.rm(abs(it.preview));
    it.preview = path.join("previews", it.id + path.extname(img).toLowerCase());
    fs.copyFileSync(img, abs(it.preview));
    it.previewRev = Date.now();
  }
  function setPreview(id, img) { const it = byId(id); if (!it) return; setPreviewFile(it, img); save(); }
  function clearPreview(id) { const it = byId(id); if (it && it.preview) { fsx.rm(abs(it.preview)); it.preview = null; save(); } }
  function markUsed(id) { const it = byId(id); if (it) { it.lastUsed = Date.now(); it.uses = (it.uses || 0) + 1; save(); } }

  function search(q) {
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    const folderName = (id) => breadcrumb(id).map((f) => f.name).join(" ").toLowerCase();
    return data.items.filter((it) => {
      const hay = (it.name + " " + folderName(it.folder)).toLowerCase();
      return terms.every((t) => hay.includes(t));
    }).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  }
  const favorites = () => data.items.filter((i) => i.fav).sort((a, b) => a.name.localeCompare(b.name));
  const recent = () => data.items.filter((i) => i.lastUsed).sort((a, b) => b.lastUsed - a.lastUsed).slice(0, 24);

  /* ------------------------------------------------------------ export / import library */
  async function exportLibrary(dest) {
    const tmp = path.join(L.paths.cache, "export-" + Date.now());
    fsx.ensureDir(tmp);
    fsx.copyDir(path.join(root, "files"), path.join(tmp, "files"));
    fsx.copyDir(path.join(root, "previews"), path.join(tmp, "previews"));
    fsx.writeJSON(path.join(tmp, "library.json"), Object.assign({}, data, { exported: new Date().toISOString(), app: "DPtoolkit " + L.version }));
    try { await L.archive.zip(tmp, dest); } finally { fsx.rm(tmp); }
    return { file: dest, presets: data.items.length };
  }

  /** mode: "merge" adds everything as a new top-level folder; "replace" swaps the whole library (a backup is kept). */
  async function importLibrary(zipFile, mode = "merge") {
    const tmp = path.join(L.paths.cache, "import-" + Date.now());
    try {
      await L.archive.unzip(zipFile, tmp);
      let base = tmp;
      if (!fsx.exists(path.join(base, "library.json"))) {
        const sub = fs.readdirSync(tmp).map((n) => path.join(tmp, n)).find((p) => fsx.exists(path.join(p, "library.json")));
        if (!sub) throw new Error("This file isn’t a DPtoolkit preset library.");
        base = sub;
      }
      const lib = fsx.readJSON(path.join(base, "library.json"), null);
      if (!lib || !Array.isArray(lib.items)) throw new Error("The library file is damaged.");
      if (mode === "replace") {
        const backup = path.join(L.paths.backups, "presets-" + new Date().toISOString().replace(/[:.]/g, "-") + ".zip");
        fsx.ensureDir(L.paths.backups);
        await exportLibrary(backup);
        for (const it of data.items) removeFiles(it);
        data = { version: 1, folders: [], items: [] };
      }
      const top = mode === "merge" ? createFolder(path.basename(zipFile).replace(/\.[^.]+$/, ""), null, true) : null;
      const idMap = {};
      for (const f of lib.folders || []) idMap[f.id] = L.uid();
      for (const f of lib.folders || []) data.folders.push({ id: idMap[f.id], name: f.name, parent: f.parent ? idMap[f.parent] : (top ? top.id : null), order: f.order || 0 });
      let added = 0;
      for (const it of lib.items) {
        const src = path.join(base, it.file || "");
        if (!fsx.exists(src)) continue;
        const id = L.uid();
        const n = { id, name: it.name, file: path.join("files", id + ".ffx"), folder: it.folder ? idMap[it.folder] : (top ? top.id : null), order: it.order || 0, fav: !!it.fav, preview: null, added: Date.now(), size: it.size };
        fs.copyFileSync(src, abs(n.file));
        if (it.preview && fsx.exists(path.join(base, it.preview))) {
          n.preview = path.join("previews", id + path.extname(it.preview));
          fs.copyFileSync(path.join(base, it.preview), abs(n.preview));
        }
        data.items.push(n);
        added++;
      }
      save(true);
      return { added, folder: top ? top.name : null };
    } finally { fsx.rm(tmp); }
  }

  /** Move the whole library to another folder. */
  function relocate(newRoot) {
    if (!newRoot) return;
    const target = path.join(newRoot, "DPtoolkit Presets");
    // Copying the library into a folder inside itself would copy it into itself over and over.
    const inside = (p, dir) => (path.resolve(p) + path.sep).startsWith(path.resolve(dir) + path.sep);
    if (inside(target, root)) throw new Error("Choose a folder outside the current preset library.");
    if (fsx.exists(path.join(target, "library.json"))) throw new Error("That folder already contains a DPtoolkit library.");
    // Overlays can be gigabytes: they stay where they are and DPtoolkit keeps pointing at them.
    const ovOld = path.join(root, "Overlays");
    const pinOverlays = !L.store.get("overlays.folder") && fsx.exists(ovOld);
    if (pinOverlays) L.store.set("overlays.folder", ovOld);
    fsx.ensureDir(target);
    for (const e of fs.readdirSync(root, { withFileTypes: true })) {
      if (pinOverlays && e.name === "Overlays") continue;
      const a = path.join(root, e.name), b = path.join(target, e.name);
      if (e.isDirectory()) fsx.copyDir(a, b); else if (e.isFile()) fs.copyFileSync(a, b);
    }
    const old = root;
    L.store.set("presets.storage", target);
    L.store.flush();
    load();
    const ovCustom = L.store.get("overlays.folder");
    const ovInside = !!ovCustom && (path.resolve(ovCustom) + path.sep).startsWith(path.resolve(old) + path.sep);
    if (!pinOverlays && !ovInside && path.resolve(old) !== path.resolve(L.paths.presets)) fsx.rm(old);
    else fsx.rm(path.join(old, "files")), fsx.rm(path.join(old, "previews")), fsx.rm(path.join(old, "library.json"));
    save(true);
    return target;
  }

  L.library = {
    load, get data() { return data; }, get root() { return root; }, abs, byId, folderById, children, breadcrumb, countIn,
    importFile, importPaths, createFolder, renameFolder, moveFolder, deleteFolder,
    rename, move, toggleFav, duplicate, remove, reorder, setPreview, clearPreview, markUsed,
    search, favorites, recent, exportLibrary, importLibrary, relocate
  };
})();
