/* DPtoolkit — Presets tab: library browser, one-click apply with automatic stretching, overlays. */
(function () {
  "use strict";
  const L = window.DPtoolkit;
  const { h, ico, button, toast, confirm, prompt, dialog, menu, segmented, toggle, select, empty } = L.ui;
  const { fs, path } = L.node;
  const lib = () => L.library;

  const MODES = [
    { value: "fit", label: "Fit to clip" },
    { value: "start", label: "Start of clip" },
    { value: "end", label: "End of clip" },
    { value: "cti", label: "Current time" },
    { value: "original", label: "Original timing" }
  ];
  const st = { folder: L.store.get("presets.lastFolder") || null, filter: "all", query: "", ovDir: L.store.get("overlays.lastDir") || "" };
  let root, listEl, crumbsEl, chipEls = {}, searchInput, applyBar, ovBar;
  const O = () => L.overlays;

  // Windows paths (C:\\...) need "file:///C:/..." with forward slashes, or images and videos don't load.
  const fileUrl = (p, rev) => { let s = String(p).replace(/\\/g, "/"); if (s[0] !== "/") s = "/" + s; return "file://" + encodeURI(s).replace(/#/g, "%23").replace(/\?/g, "%3F") + (rev ? "?v=" + rev : ""); };
  function hash(s) { let x = 2166136261; for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 16777619); } return x >>> 0; }
  function initials(name) {
    const w = name.replace(/[_\-.]+/g, " ").split(/\s+/).filter(Boolean);
    return ((w[0] || "?")[0] + (w[1] ? w[1][0] : (w[0] || "").slice(1, 2))).toUpperCase();
  }
  function genArt(name) {
    const n = hash(name), h1 = n % 360, h2 = (h1 + 40 + (n >> 9) % 80) % 360, ang = (n >> 3) % 180;
    const el = h("div", { class: "gen" });
    el.style.background = `linear-gradient(${ang}deg, hsl(${h1} 55% 32%), hsl(${h2} 60% 22%))`;
    const path_ = L.graphs.Bezier.svgPath([((n >> 4) % 70) / 100 + 0.1, 0, ((n >> 11) % 60) / 100 + 0.3, 1], 100, 62, 10);
    el.innerHTML = `<svg viewBox="0 0 100 62" width="100%" height="100%" preserveAspectRatio="none" style="position:absolute;inset:0;opacity:.35"><path d="${path_}" fill="none" stroke="white" stroke-width="1.6" vector-effect="non-scaling-stroke"/></svg>`;
    return el;
  }

  /* ------------------------------------------------------------ apply */
  async function conflictDialog(conflicts) {
    let remember = false;
    const list = h("div", { style: { display: "flex", flexDirection: "column", gap: "6px", margin: "6px 0 10px" } },
      conflicts.slice(0, 6).map((c) => h("div", { class: "note" }, ico("warning", 14), h("div", null, h("b", null, c.layer), h("div", { class: "muted" }, c.props.slice(0, 4).join(", ") + (c.props.length > 4 ? "…" : ""))))));
    const rem = L.ui.checkbox("Remember my choice", false, (v) => { remember = v; });
    const body = h("div", null, h("p", null, "This preset animates properties that already have keyframes. How should DPtoolkit apply it?"), list, rem);
    const choice = await dialog({ title: "Existing animation found", icon: "warning", class: "wide", body, actions: [
      { label: "Cancel", value: null },
      { label: "Skip these layers", value: "skip" },
      { label: "Replace existing", value: "replace" },
      { label: "Keep both", primary: true, value: "merge" }] });
    if (choice && remember) L.store.set("presets.conflict", choice);
    return choice;
  }

  async function apply(item, el, modeOverride) {
    if (!L.status.connected) throw new Error("After Effects isn’t connected.");
    if (!L.status.comp) throw Object.assign(new Error("Open a composition and select a clip."), { code: "NO_COMP" });
    if (!L.status.selected) throw Object.assign(new Error("Select one or more clips in the timeline, then click the preset."), { code: "NO_SELECTION" });
    const file = lib().abs(item.file);
    if (!L.fsx.exists(file)) throw new Error("The preset file is missing from the library folder.");
    const mode = modeOverride || L.store.get("presets.mode");
    let conflict = L.store.get("presets.conflict");
    if (conflict === "ask" && mode !== "original") {
      const chk = await L.host.call("presetCheck", { file }, { label: "Checking existing animation" });
      if (chk.conflicts.length) { conflict = await conflictDialog(chk.conflicts); if (!conflict) return; }
      else conflict = "merge";
    }
    const r = await L.host.call("presetApply", { file, mode, autoStretch: L.store.get("presets.autoStretch"), conflict, snap: L.store.get("presets.snap") }, { label: "Applying " + item.name });
    lib().markUsed(item.id);
    if (el) { el.classList.add("applied"); setTimeout(() => el.classList.remove("applied"), 900); }
    const n = r.layers.length;
    let detail = "";
    if (r.stretch.length) {
      const s = r.stretch[0];
      const to = s.from * s.factor;
      detail = mode === "fit" && L.store.get("presets.autoStretch") ? `Animation ${s.from.toFixed(2)}s → ${to.toFixed(2)}s${r.stretch.length > 1 ? " (first clip)" : ""}` : `Placed with ${MODES.find((m) => m.value === mode).label.toLowerCase()} timing`;
    } else if (n && mode !== "original") detail = "No keyframes in this preset — nothing to stretch.";
    if (r.collisions) detail += (detail ? " · " : "") + `${r.collisions} keyframe overlap${r.collisions > 1 ? "s" : ""} resolved`;
    if (r.unsupported) detail += (detail ? " · " : "") + `${r.unsupported} propert${r.unsupported > 1 ? "ies" : "y"} kept original timing`;
    if (r.skipped.length) detail += (detail ? " · " : "") + `skipped ${r.skipped.map((s) => s.name).join(", ")}`;
    if (n) toast(`Applied “${item.name}” to ${n} layer${n > 1 ? "s" : ""}.`, { type: "success", detail, duration: 3200 });
    else toast("The preset wasn’t applied to any layer.", { type: "info", detail });
  }

  /* ------------------------------------------------------------ dialogs */
  function folderOptions(excludeId) {
    const out = [{ value: "", label: "Library (top level)" }];
    const walk = (parent, depth) => {
      for (const f of lib().children(parent).folders) {
        if (f.id === excludeId) continue;
        out.push({ value: f.id, label: " ".repeat(depth) + f.name });
        walk(f.id, depth + 1);
      }
    };
    walk(null, 1);
    return out;
  }
  async function pickFolder(title, excludeId) {
    let v = st.folder || "";
    const body = h("div", { class: "field" }, h("label", null, "Destination"), select(folderOptions(excludeId), v, (x) => { v = x; }, { class: "grow" }));
    body.querySelector(".select").style.width = "100%";
    body.querySelector(".select-wrap").style.display = "flex";
    const ok = await dialog({ title, icon: "folder", body, actions: [{ label: "Cancel", value: false }, { label: "Move", primary: true, value: true }] });
    return ok ? (v || null) : undefined;
  }

  async function importFiles() {
    const files = L.dialogs.openFiles({ multiple: true, title: "Import presets", types: ["ffx"] });
    if (!files.length) return;
    report(lib().importPaths(files, st.folder));
  }
  async function importFolder() {
    const dir = L.dialogs.openFolder("Import a preset folder");
    if (!dir) return;
    report(lib().importPaths([dir], st.folder));
  }
  function report(r) {
    if (r.added) toast(`Imported ${r.added} preset${r.added > 1 ? "s" : ""}${r.folders ? ` in ${r.folders} folder${r.folders > 1 ? "s" : ""}` : ""}.`, { type: "success", detail: r.skipped.length ? `Skipped (not .ffx): ${r.skipped.slice(0, 4).join(", ")}${r.skipped.length > 4 ? "…" : ""}` : undefined });
    else toast("No .ffx presets were found.", { type: "info", detail: r.skipped.length ? `Skipped: ${r.skipped.slice(0, 4).join(", ")}` : undefined });
    render();
  }
  async function saveSelected() {
    const started = Date.now();
    await L.host.call("presetSaveNative", {}, { label: "Saving preset" });
    let dirs = [];
    try { dirs = await L.host.call("userPresetFolders", {}, { quiet: true }); } catch (e) {}
    dirs.push(path.join(L.node.os.homedir(), "Documents"), path.join(L.node.os.homedir(), "Desktop"));
    const found = [];
    for (const d of dirs) {
      for (const f of L.fsx.walk(d, (p) => /\.ffx$/i.test(p))) {
        try { if (fs.statSync(f).mtimeMs >= started - 2000) found.push(f); } catch (e) {}
      }
    }
    if (!found.length) { toast("If you saved a preset, add it with Import presets — it wasn’t found in the usual folders.", { type: "info", title: "Preset not found automatically" }); return; }
    const r = lib().importPaths(Array.from(new Set(found)), st.folder);
    toast(`Added ${r.added} new preset${r.added > 1 ? "s" : ""} to your library.`, { type: "success" });
    render();
  }
  async function exportLib() {
    const dest = L.dialogs.saveFile({ title: "Export preset library", name: `DPtoolkit Presets ${new Date().toISOString().slice(0, 10)}.dplib`, types: ["dplib"] });
    if (!dest) return;
    const r = await lib().exportLibrary(/\.(dplib|lumolib)$/i.test(dest) ? dest : dest + ".dplib");
    toast(`Exported ${r.presets} presets.`, { type: "success", action: { label: "Show in Finder", fn: () => L.revealPath(r.file) } });
  }
  async function importLib() {
    const f = L.dialogs.openFiles({ multiple: false, title: "Import a DPtoolkit preset library", types: ["dplib", "lumolib", "zip"] })[0];
    if (!f) return;
    const mode = await dialog({ title: "Import library", icon: "upload", body: "Add the presets to your library, or replace your whole library? (Replacing keeps a backup.)", actions: [
      { label: "Cancel", value: null }, { label: "Replace library", danger: true, value: "replace" }, { label: "Add to library", primary: true, value: "merge" }] });
    if (!mode) return;
    const r = await lib().importLibrary(f, mode);
    toast(`Imported ${r.added} presets${r.folder ? ` into “${r.folder}”` : ""}.`, { type: "success" });
    render();
  }

  /* ------------------------------------------------------------ menus */
  function itemMenu(it, el, at) {
    menu(at, [
      { label: "Apply", icon: "wand", fn: () => apply(it, el) },
      { header: "Apply with timing" },
      ...MODES.filter((m) => m.value !== L.store.get("presets.mode")).map((m) => ({ label: m.label, icon: "clock", fn: () => apply(it, el, m.value) })),
      { divider: true },
      { label: it.fav ? "Remove from favorites" : "Add to favorites", icon: it.fav ? "starFilled" : "star", fn: () => { lib().toggleFav(it.id); render(); } },
      { label: "Rename…", icon: "rename", fn: async () => { const n = await prompt("Rename preset", { value: it.name }); if (n) { lib().rename(it.id, n); render(); } } },
      { label: "Duplicate", icon: "duplicate", fn: () => { lib().duplicate(it.id); render(); } },
      { label: "Move to…", icon: "folder", fn: async () => { const f = await pickFolder("Move preset"); if (f !== undefined) { lib().move(it.id, f); render(); } } },
      { divider: true },
      { label: it.preview ? "Change preview image…" : "Add preview image…", icon: "image", fn: () => { const f = L.dialogs.openFiles({ multiple: false, title: "Choose a preview image", types: ["png", "jpg", "jpeg", "gif", "webp"] })[0]; if (f) { lib().setPreview(it.id, f); render(); } } },
      it.preview ? { label: "Remove preview", icon: "close", fn: () => { lib().clearPreview(it.id); render(); } } : null,
      { label: "Show file in Finder", icon: "reveal", fn: () => L.revealPath(lib().abs(it.file)) },
      { divider: true },
      { label: "Delete", icon: "trash", danger: true, fn: async () => { if (await confirm("Delete preset?", `“${it.name}” will be removed from your library.`, { danger: true, ok: "Delete" })) { lib().remove(it.id); render(); } } }
    ]);
  }
  function folderMenu(f, at) {
    menu(at, [
      { label: "Open", icon: "folder", fn: () => openFolder(f.id) },
      { label: "Rename…", icon: "rename", fn: async () => { const n = await prompt("Rename folder", { value: f.name }); if (n) { lib().renameFolder(f.id, n); render(); } } },
      { label: "New subfolder…", icon: "folderPlus", fn: async () => { const n = await prompt("New folder", { placeholder: "Folder name" }); if (n) { lib().createFolder(n, f.id); render(); } } },
      { label: "Move to…", icon: "folder", fn: async () => { const p = await pickFolder("Move folder", f.id); if (p !== undefined) { lib().moveFolder(f.id, p); render(); } } },
      { divider: true },
      { label: "Delete folder", icon: "trash", danger: true, fn: async () => {
        const n = lib().countIn(f.id);
        if (await confirm("Delete folder?", n ? `“${f.name}” and the ${n} preset${n > 1 ? "s" : ""} inside will be removed.` : `“${f.name}” will be removed.`, { danger: true, ok: "Delete" })) { lib().deleteFolder(f.id); render(); }
      } }
    ]);
  }

  /* ------------------------------------------------------------ drag & drop */
  const DRAG = "application/x-dp-preset";
  function droppedPaths(e) {
    const out = [];
    for (const f of Array.from(e.dataTransfer.files || [])) if (f.path) out.push(f.path);
    if (!out.length) {
      const uris = (e.dataTransfer.getData("text/uri-list") || "").split(/\r?\n/).filter((u) => u.startsWith("file://"));
      for (const u of uris) out.push(decodeURIComponent(u.replace(/^file:\/\//, "")));
    }
    return out;
  }
  function makeDropTarget(el, folderId) {
    el.addEventListener("dragover", (e) => { if (e.dataTransfer.types.includes(DRAG)) { e.preventDefault(); e.stopPropagation(); el.classList.add("drop-target"); } });
    el.addEventListener("dragleave", () => el.classList.remove("drop-target"));
    el.addEventListener("drop", (e) => {
      const id = e.dataTransfer.getData(DRAG);
      el.classList.remove("drop-target");
      if (!id) return;
      e.preventDefault(); e.stopPropagation();
      if (id.startsWith("folder:")) { try { lib().moveFolder(id.slice(7), folderId); } catch (x) { toast(x.message, { type: "error" }); } }
      else lib().move(id, folderId);
      render();
    });
  }

  /* ------------------------------------------------------------ overlays */
  const MEDIA_TYPES = ["mov", "mp4", "m4v", "avi", "mxf", "png", "jpg", "jpeg", "tif", "tiff"];
  function openOverlayFolder(rel) {
    const r = O().ensureRoot();
    const dir = rel ? path.join(r, rel) : r;
    L.fsx.ensureDir(dir);
    L.openPath(dir);
  }
  async function addOverlay(it, el) {
    if (!L.status.connected) throw new Error("After Effects isn’t connected.");
    if (!L.status.comp) throw Object.assign(new Error("Open a composition first. The overlay is added above the selected layer at the playhead."), { code: "NO_COMP" });
    const r = await O().addToComp(it);
    if (el) { el.classList.add("applied"); setTimeout(() => el.classList.remove("applied"), 900); }
    toast(`Added “${it.name}” ${r.above ? `above “${r.above}”` : "on top"} at the playhead.`, { type: "success", duration: 3200,
      detail: `Blend mode ${O().label(r.blend)} · scaled to ${r.scale}%${r.still ? " · still image, lasts " + (r.above ? "as long as the clip" : "to the end of the comp") : ""}${r.reused ? " · reused the file already in your project" : ""}` });
  }
  function blendItems(current, auto, onPick) {
    return [
      { header: "Blend mode" },
      { label: `Automatic (${O().label(auto)})`, checked: !current, fn: () => onPick(null) },
      ...O().MODES.map((m) => ({ label: m.label, checked: current === m.value, fn: () => onPick(m.value) }))
    ];
  }
  function itemBlendMenu(it, at) {
    const own = (() => { const b = O().blendFor(it.rel); return b.source === "item" ? b.mode : null; })();
    const auto = O().detectBlend(it.rel).mode;
    menu(at, blendItems(own, auto, (m) => { O().setBlend(it.rel, m); render(); toast(m ? `“${it.name}” now uses ${O().label(m)}.` : `“${it.name}” uses the automatic blend mode again.`, { type: "success", duration: 1800 }); }));
  }
  function ovItemMenu(it, el, at) {
    const own = O().blendFor(it.rel);
    menu(at, [
      { label: "Add to composition", icon: "plus", fn: () => addOverlay(it, el) },
      { divider: true },
      ...blendItems(own.source === "item" ? own.mode : null, O().detectBlend(it.rel).mode, (m) => { O().setBlend(it.rel, m); render(); }),
      { divider: true },
      { label: O().isPinned(it.rel) ? "Unpin from favourites bar" : "Pin to favourites bar", icon: "pin", fn: () => { O().setPin(it.rel, !O().isPinned(it.rel)); renderFavBar(); } },
      { label: "Show in Finder", icon: "reveal", fn: () => L.revealPath(it.abs) }
    ]);
  }
  function ovFolderMenu(f, at) {
    menu(at, [
      { label: "Open", icon: "folder", fn: () => openOvDir(f.rel) },
      { label: "Show in Finder", icon: "reveal", fn: () => openOverlayFolder(f.rel) },
      { divider: true },
      { header: "Blend mode for everything inside" },
      { label: "Automatic (from names)", checked: !f.blend, fn: () => { O().setFolderBlend(f.rel, null); render(); } },
      ...O().MODES.map((m) => ({ label: m.label, checked: f.blend === m.value, fn: () => { O().setFolderBlend(f.rel, m.value); render(); toast(`Overlays in “${f.name}” now use ${m.label} unless you set one yourself.`, { type: "success", duration: 2400 }); } }))
    ]);
  }
  function openOvDir(rel) { st.ovDir = rel || ""; st.query = ""; if (searchInput) searchInput.value = ""; L.store.set("overlays.lastDir", st.ovDir); render(); }
  async function addOverlayFiles(paths, rel) {
    const r = await O().addPaths(paths, rel == null ? st.ovDir : rel);
    if (r.added) toast(`Added ${r.added} overlay${r.added > 1 ? "s" : ""}${r.folders ? ` in ${r.folders} folder${r.folders > 1 ? "s" : ""}` : ""}.`, { type: "success",
      detail: r.skipped.length ? `Skipped: ${r.skipped.slice(0, 4).join(", ")}${r.skipped.length > 4 ? "…" : ""}` : "Blend modes were picked from the names — click a badge to change one." });
    else toast("No videos or images were added.", { type: "info", detail: r.skipped.length ? `Skipped: ${r.skipped.slice(0, 4).join(", ")}` : "Overlays can be MOV, MP4, M4V, AVI, MXF, PNG, JPG or TIFF files." });
    render();
  }
  async function importOverlayFiles() {
    const files = L.dialogs.openFiles({ multiple: true, title: "Add overlays", types: MEDIA_TYPES });
    if (!files.length) return;
    if (st.filter !== "overlays") { st.filter = "overlays"; }
    await addOverlayFiles(files);
  }
  function makeOvDropTarget(el, rel) {
    el.addEventListener("dragover", (e) => { if (Array.from(e.dataTransfer.types).includes("Files")) { e.preventDefault(); e.stopPropagation(); el.classList.add("drop-target"); } });
    el.addEventListener("dragleave", () => el.classList.remove("drop-target"));
    el.addEventListener("drop", (e) => {
      el.classList.remove("drop-target");
      if (!Array.from(e.dataTransfer.types).includes("Files")) return;
      e.preventDefault(); e.stopPropagation();
      listEl.classList.remove("dropping");
      const paths = droppedPaths(e);
      if (paths.length) L.ui.action(null, "Adding overlays", () => addOverlayFiles(paths, rel));
    });
  }

  let previewTimer = null;
  function ovEl(it, showPath) {
    const thumb = h("div", { class: "preset-thumb ov-thumb" });
    const gen = genArt(it.name), init = h("span", { class: "init" }, initials(it.name));
    thumb.append(gen, init);
    O().thumb(it, (p) => {
      if (!p) return;
      const img = h("img", { src: fileUrl(p), alt: "", decoding: "async" });
      img.style.position = "absolute"; img.style.inset = "0";
      img.onload = () => { gen.remove(); init.remove(); };
      img.onerror = () => img.remove();
      thumb.insertBefore(img, thumb.firstChild);
    });
    const blendBtn = h("button", { class: "ov-blend" + (it.blendSource !== "auto" ? " set" : ""), type: "button", tip: `Blend mode: ${O().label(it.blend)} — ${it.blendWhy}. Click to change.` }, O().label(it.blend));
    const badges = h("div", { class: "ov-badges" }, blendBtn);
    thumb.append(badges, h("span", { class: "ov-kind ov-kind-corner" }, it.kind === "video" ? "▶ " + it.ext.toUpperCase() : it.ext.toUpperCase()));
    const more = h("button", { class: "preset-more", type: "button", tip: "More" }, ico("more", 13));
    const el = h("div", { class: "preset ov-item", tabindex: "0", role: "button", tip: `Add “${it.name}” above the selected layer at the playhead` }, thumb,
      h("div", { class: "preset-name" }, it.name), showPath ? h("span", { class: "preset-path" }, path.dirname(it.rel) === "." ? "" : path.dirname(it.rel)) : null, more);
    if (L.store.get("presets.view") === "list") el.insertBefore(badges, more);
    el.addEventListener("click", (e) => { if (e.target.closest(".preset-more,.ov-blend")) return; L.ui.action(null, "Add overlay", () => addOverlay(it, el)); });
    el.addEventListener("keydown", (e) => { if (e.key === "Enter") L.ui.action(null, "Add overlay", () => addOverlay(it, el)); });
    el.addEventListener("contextmenu", (e) => { e.preventDefault(); ovItemMenu(it, el, { x: e.clientX, y: e.clientY }); });
    more.addEventListener("click", (e) => { e.stopPropagation(); ovItemMenu(it, el, more); });
    blendBtn.addEventListener("click", (e) => { e.stopPropagation(); itemBlendMenu(it, blendBtn); });
    // moving preview on hover (H.264 files play; others keep the still thumbnail)
    if (it.kind === "video" && /\.(mp4|m4v|mov)$/i.test(it.abs)) {
      let vid = null;
      el.addEventListener("mouseenter", () => {
        clearTimeout(previewTimer);
        if (!L.motion || !L.motion.ok() || L.store.get("presets.view") === "list") return;
        previewTimer = setTimeout(() => {
          if (!el.isConnected || vid) return;
          vid = h("video", { muted: true, loop: true, autoplay: true, playsinline: true, preload: "auto" });
          vid.muted = true;
          vid.onerror = () => { if (vid) { vid.remove(); vid = null; } };
          vid.src = fileUrl(it.abs);
          thumb.insertBefore(vid, badges);
          const p = vid.play && vid.play();
          if (p && p.catch) p.catch(() => { if (vid) { vid.remove(); vid = null; } });
        }, 380);
      });
      el.addEventListener("mouseleave", () => { clearTimeout(previewTimer); if (vid) { try { vid.pause(); vid.removeAttribute("src"); vid.load(); } catch (e) {} vid.remove(); vid = null; } });
    }
    return el;
  }
  function ovFolderEl(f) {
    const el = h("div", { class: "folder-tile ov-folder", tabindex: "0", role: "button", tip: f.blend ? `Everything inside uses ${O().label(f.blend)} unless set otherwise` : undefined },
      ico("folder", 15), h("span", { class: "name" }, f.name), f.blend ? h("span", { class: "ov-folder-blend" }, O().label(f.blend)) : null, h("span", { class: "count" }, String(f.count)));
    el.addEventListener("click", () => openOvDir(f.rel));
    el.addEventListener("keydown", (e) => { if (e.key === "Enter") openOvDir(f.rel); });
    el.addEventListener("contextmenu", (e) => { e.preventDefault(); ovFolderMenu(f, { x: e.clientX, y: e.clientY }); });
    makeOvDropTarget(el, f.rel);
    return el;
  }

  // Refresh when files change in Finder (the folder being viewed only).
  let watcher = null, watchedDir = null, watchTimer = null;
  function watchDir(dir) {
    if (dir === watchedDir) return;
    if (watcher) { try { watcher.close(); } catch (e) {} watcher = null; }
    watchedDir = dir;
    if (!dir) return;
    try {
      watcher = fs.watch(dir, { persistent: false }, (ev, name) => {
        if (name && String(name).startsWith(".")) return;
        clearTimeout(watchTimer);
        watchTimer = setTimeout(() => { if (st.filter === "overlays") render(); }, 400);
      });
      watcher.on("error", () => { try { watcher.close(); } catch (e) {} watcher = null; });
    } catch (e) { watcher = null; }
  }

  function renderOverlays(frag) {
    let data;
    try { data = st.query ? { folders: [], items: O().search(st.query) } : O().list(st.ovDir); }
    catch (e) { st.ovDir = ""; data = O().list(""); }
    try { watchDir(st.query ? null : path.join(O().root(), st.ovDir)); } catch (e) {}
    // crumbs
    if (!st.query) {
      const rootC = h("button", { class: "crumb" + (st.ovDir ? "" : " cur") }, "Overlays");
      rootC.addEventListener("click", () => openOvDir(""));
      makeOvDropTarget(rootC, "");
      crumbsEl.appendChild(rootC);
      for (const f of O().breadcrumb(st.ovDir)) {
        crumbsEl.appendChild(h("span", { class: "sep" }, ico("chevronRight", 11)));
        const c = h("button", { class: "crumb" + (f.rel === st.ovDir ? " cur" : "") }, f.name);
        c.addEventListener("click", () => openOvDir(f.rel));
        makeOvDropTarget(c, f.rel);
        crumbsEl.appendChild(c);
      }
    }
    const open = () => button({ icon: "reveal", label: "Open Folder", kind: "primary", class: "btn-sm", onClick: () => openOverlayFolder(st.ovDir) });
    const imp = () => button({ icon: "upload", label: "Add files…", class: "btn-sm", onClick: importOverlayFiles });
    const intro = () => empty("film", "Add your overlays",
      "Put videos or PNGs — light leaks, film grain, dust, transitions — into the overlay folder, or drop them here. DPtoolkit picks the blend mode from the folder or file name: Light Leaks → Screen, Dust → Add, Film Grain → Overlay, Transitions → Normal.",
      [open(), imp()]);
    const nothingYet = !st.query && !st.ovDir && !data.items.length && !data.folders.some((f) => f.count > 0);
    if (data.folders.length) frag.appendChild(h("div", { class: "folders" }, data.folders.map(ovFolderEl)));
    if (data.items.length) {
      const wrap = h("div", { class: L.store.get("presets.view") === "list" ? "lib-list" : "lib-grid" });
      for (const it of data.items) wrap.appendChild(ovEl(it, !!st.query));
      frag.appendChild(wrap);
    }
    if (nothingYet) frag.appendChild(intro());
    else if (!data.folders.length && !data.items.length) {
      if (st.query) frag.appendChild(empty("search", "No matches", `No overlay matches “${st.query}”.`));
      else frag.appendChild(empty("folder", "This folder is empty", "Drop videos or images here, or add them in Finder.", [open(), imp()]));
    }
  }

  /* ------------------------------------------------------------ favourites bar */
  let favBar = null;
  function renderFavBar() {
    if (!favBar) return;
    L.ui.clear(favBar);
    const presets = lib().favorites();
    let overlays = [];
    try { overlays = O().pinned(); } catch (e) {}
    favBar.style.display = presets.length || overlays.length ? "" : "none";
    if (!presets.length && !overlays.length) return;
    favBar.appendChild(h("span", { class: "fav-lbl", tip: "Star a preset or pin an overlay to keep it here" }, ico("starFilled", 12)));
    for (const it of presets) {
      const b = h("button", { class: "fav-pill", type: "button", tip: `Apply “${it.name}” to the selected clips` }, it.name);
      b.addEventListener("click", () => L.ui.action(b, "Apply preset", () => apply(it, b)));
      b.addEventListener("contextmenu", (e) => { e.preventDefault(); menu({ x: e.clientX, y: e.clientY }, [{ label: "Remove from favourites", icon: "star", fn: () => { lib().toggleFav(it.id); render(); } }]); });
      favBar.appendChild(b);
    }
    for (const it of overlays) {
      const b = h("button", { class: "fav-pill ov", type: "button", tip: `Add “${it.name}” (${O().label(it.blend)}) above the selected layer` }, ico("film", 11), it.name);
      b.addEventListener("click", () => L.ui.action(b, "Add overlay", () => addOverlay(it, b)));
      b.addEventListener("contextmenu", (e) => { e.preventDefault(); menu({ x: e.clientX, y: e.clientY }, [{ label: "Unpin", icon: "pin", fn: () => { O().setPin(it.rel, false); renderFavBar(); } }]); });
      favBar.appendChild(b);
    }
  }

  /* ------------------------------------------------------------ rendering */
  function presetEl(it, showPath) {
    const thumb = h("div", { class: "preset-thumb" });
    if (it.preview && L.fsx.exists(lib().abs(it.preview))) thumb.appendChild(h("img", { src: fileUrl(lib().abs(it.preview), it.previewRev), loading: "lazy", alt: "" }));
    else { thumb.appendChild(genArt(it.name)); thumb.appendChild(h("span", { class: "init" }, initials(it.name))); }
    const fav = h("button", { class: "preset-fav" + (it.fav ? " on" : ""), type: "button", tip: it.fav ? "Remove from favorites" : "Add to favorites" }, ico(it.fav ? "starFilled" : "star", 13));
    const more = h("button", { class: "preset-more", type: "button", tip: "More" }, ico("more", 13));
    const el = h("div", { class: "preset", draggable: "true", tabindex: "0", role: "button", tip: `Apply “${it.name}” to the selected clips` }, thumb, h("div", { class: "preset-name" }, it.name),
      showPath && it.folder ? h("span", { class: "preset-path" }, lib().breadcrumb(it.folder).map((f) => f.name).join(" / ")) : null, fav, more);
    el.addEventListener("click", (e) => { if (e.target.closest(".preset-fav,.preset-more")) return; L.ui.action(null, "Apply preset", () => apply(it, el)); });
    el.addEventListener("keydown", (e) => { if (e.key === "Enter") L.ui.action(null, "Apply preset", () => apply(it, el)); });
    el.addEventListener("contextmenu", (e) => { e.preventDefault(); itemMenu(it, el, { x: e.clientX, y: e.clientY }); });
    fav.addEventListener("click", () => { lib().toggleFav(it.id); render(); });
    more.addEventListener("click", () => itemMenu(it, el, more));
    el.addEventListener("dragstart", (e) => { e.dataTransfer.setData(DRAG, it.id); e.dataTransfer.effectAllowed = "move"; el.classList.add("dragging"); document.body.classList.add("dragging"); });
    el.addEventListener("dragend", () => { el.classList.remove("dragging"); document.body.classList.remove("dragging"); });
    el.addEventListener("dragover", (e) => { if (e.dataTransfer.types.includes(DRAG) && st.filter === "all" && !st.query) { e.preventDefault(); el.classList.add("drop-before"); } });
    el.addEventListener("dragleave", () => el.classList.remove("drop-before"));
    el.addEventListener("drop", (e) => {
      el.classList.remove("drop-before");
      const id = e.dataTransfer.getData(DRAG);
      if (!id || id === it.id || id.startsWith("folder:")) return;
      e.preventDefault(); e.stopPropagation();
      const moving = lib().byId(id);
      if (moving && (moving.folder || null) !== (it.folder || null)) lib().move(id, it.folder);
      lib().reorder(id, it.id);
      render();
    });
    return el;
  }

  function folderEl(f) {
    const el = h("div", { class: "folder-tile", draggable: "true", tabindex: "0", role: "button" }, ico("folder", 15), h("span", { class: "name" }, f.name), h("span", { class: "count" }, String(lib().countIn(f.id))));
    el.addEventListener("click", () => openFolder(f.id));
    el.addEventListener("contextmenu", (e) => { e.preventDefault(); folderMenu(f, { x: e.clientX, y: e.clientY }); });
    el.addEventListener("dragstart", (e) => { e.dataTransfer.setData(DRAG, "folder:" + f.id); });
    makeDropTarget(el, f.id);
    return el;
  }

  function openFolder(id) { st.folder = id; st.filter = "all"; st.query = ""; if (searchInput) searchInput.value = ""; L.store.set("presets.lastFolder", id); render(); }

  function renderCrumbs() {
    L.ui.clear(crumbsEl);
    if (st.query || st.filter !== "all" || !st.folder) return;
    const rootC = h("button", { class: "crumb" + (st.folder ? "" : " cur") }, "Library");
    rootC.addEventListener("click", () => openFolder(null));
    makeDropTarget(rootC, null);
    crumbsEl.appendChild(rootC);
    for (const f of lib().breadcrumb(st.folder)) {
      crumbsEl.appendChild(h("span", { class: "sep" }, ico("chevronRight", 11)));
      const c = h("button", { class: "crumb" + (f.id === st.folder ? " cur" : "") }, f.name);
      c.addEventListener("click", () => openFolder(f.id));
      makeDropTarget(c, f.id);
      crumbsEl.appendChild(c);
    }
  }

  function render() {
    if (!listEl) return;
    renderFavBar();
    if (st.folder && !lib().folderById(st.folder)) st.folder = null;
    for (const k of Object.keys(chipEls)) chipEls[k].classList.toggle("on", st.filter === k && (!st.query || k === "overlays"));
    const overlays = st.filter === "overlays";
    if (applyBar) applyBar.style.display = overlays ? "none" : "";
    if (ovBar) ovBar.style.display = overlays ? "" : "none";
    if (searchInput) searchInput.placeholder = overlays ? "Search overlays" : "Search presets";
    if (overlays) {
      L.ui.clear(crumbsEl);
      const frag = document.createDocumentFragment();
      try { renderOverlays(frag); }
      catch (e) { L.log.error("overlays", e); frag.appendChild(empty("warning", "Couldn’t read the overlay folder", e.message, [button({ icon: "reveal", label: "Open Folder", class: "btn-sm", onClick: () => openOverlayFolder("") })])); }
      const dz = h("div", { class: "dropzone" }, ico("upload", 24), "Drop videos or images to add them here");
      L.ui.clear(listEl).append(frag, dz);
      return;
    }
    watchDir(null);
    renderCrumbs();
    const view = L.store.get("presets.view");
    const frag = document.createDocumentFragment();
    let items, folders = [];
    if (st.query) items = lib().search(st.query);
    else if (st.filter === "fav") items = lib().favorites();
    else if (st.filter === "recent") items = lib().recent();
    else { const c = lib().children(st.folder); folders = c.folders; items = c.items; }

    if (!lib().data.items.length && !lib().data.folders.length) {
      frag.appendChild(empty("presets", "Your preset library is empty", "Import .ffx presets or whole folders — or drag them here from Finder. They’re stored safely in your user folder and survive updates.",
        [button({ icon: "upload", label: "Import presets", kind: "primary", class: "btn-sm", onClick: importFiles }), button({ icon: "folder", label: "Import folder", class: "btn-sm", onClick: importFolder })]));
    } else if (!items.length && !folders.length) {
      frag.appendChild(empty(st.query ? "search" : st.filter === "fav" ? "star" : "folder", st.query ? "No matches" : st.filter === "fav" ? "No favorites yet" : st.filter === "recent" ? "Nothing applied yet" : "This folder is empty",
        st.query ? `Nothing matches “${st.query}”.` : st.filter === "fav" ? "Click the star on a preset to pin it here." : st.filter === "recent" ? "Presets you apply will appear here." : "Drop presets here or import them."));
    } else {
      if (folders.length) frag.appendChild(h("div", { class: "folders" }, folders.map(folderEl)));
      const wrap = h("div", { class: view === "list" ? "lib-list" : "lib-grid" });
      for (const it of items) wrap.appendChild(presetEl(it, !!st.query || st.filter !== "all"));
      frag.appendChild(wrap);
    }
    const dz = h("div", { class: "dropzone" }, ico("upload", 24), "Drop .ffx presets or folders to import");
    L.ui.clear(listEl).append(frag, dz);
  }

  function mount(el) {
    root = el;
    searchInput = h("input", { class: "input", placeholder: "Search presets", spellcheck: "false", type: "search" });
    let t = null;
    searchInput.addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => { st.query = searchInput.value.trim(); render(); }, 90); });
    searchInput.addEventListener("keydown", (e) => { if (e.key === "Escape") { searchInput.value = ""; st.query = ""; render(); } });
    const viewSeg = segmented([{ icon: "grid", value: "grid", tip: "Grid view" }, { icon: "list", value: "list", tip: "List view" }], L.store.get("presets.view"), (v) => { L.store.set("presets.view", v); render(); });
    const addBtn = button({ icon: "plus", kind: "primary", tip: "Import or save presets", onClick: () => menu(addBtn, [
      { label: "Import presets…", icon: "upload", fn: importFiles },
      { label: "Import folder…", icon: "folder", fn: importFolder },
      { label: "Save selected as preset…", icon: "save", fn: saveSelected, disabled: !L.status.comp },
      { divider: true },
      { label: "Add overlays…", icon: "film", fn: importOverlayFiles },
      { label: "Open overlay folder", icon: "reveal", fn: () => openOverlayFolder(st.filter === "overlays" ? st.ovDir : "") },
      { divider: true },
      { label: "New folder…", icon: "folderPlus", fn: async () => { const n = await prompt("New folder", { placeholder: "e.g. Transitions" }); if (n) { lib().createFolder(n, st.folder); render(); } } },
      { divider: true },
      { label: "Import library…", icon: "upload", fn: importLib },
      { label: "Export library…", icon: "download", fn: exportLib }]) });

    const auto = toggle(L.store.get("presets.autoStretch"), (v) => { L.store.set("presets.autoStretch", v); toast(v ? "Auto Stretch on — presets fit each clip." : "Auto Stretch off — presets keep their original speed.", { type: "info", duration: 1800 }); }, { tip: "Stretch or compress preset animation to fit each selected clip" });
    L.bus.on("pref:presets.autoStretch", (v) => auto.set(v));
    const modeSel = select(MODES, L.store.get("presets.mode"), (v) => L.store.set("presets.mode", v), { tip: "Where the preset animation is placed" });
    L.bus.on("pref:presets.mode", (v) => { modeSel.querySelector("select").value = v; });

    const chips = h("div", { class: "chips" });
    for (const [k, label, icon] of [["all", "All", "presets"], ["fav", "Favorites", "star"], ["recent", "Recent", "clock"], ["overlays", "Overlays", "film"]]) {
      const c = h("button", { class: "chip", type: "button", tip: k === "overlays" ? "Light leaks, film grain, dust and transitions — one click adds them with the right blend mode" : undefined }, ico(icon, 12), label);
      c.addEventListener("click", () => { st.filter = k; st.query = ""; searchInput.value = ""; if (k === "all") st.folder = st.folder; render(); });
      chips.appendChild(c); chipEls[k] = c;
    }
    crumbsEl = h("div", { class: "crumbs" });
    listEl = h("div", { class: "lib" });

    // external file drop (Finder)
    let depth = 0;
    root.addEventListener("dragenter", (e) => { if (Array.from(e.dataTransfer.types).includes("Files")) { depth++; listEl.classList.add("dropping"); } });
    root.addEventListener("dragleave", () => { depth = Math.max(0, depth - 1); if (!depth) listEl.classList.remove("dropping"); });
    root.addEventListener("dragover", (e) => { if (Array.from(e.dataTransfer.types).includes("Files")) e.preventDefault(); });
    root.addEventListener("drop", (e) => {
      depth = 0; listEl.classList.remove("dropping");
      if (!Array.from(e.dataTransfer.types).includes("Files")) return;
      e.preventDefault();
      const paths = droppedPaths(e);
      if (!paths.length) { toast("Couldn’t read the dropped files. Use Import presets instead.", { type: "error" }); return; }
      if (st.filter === "overlays") { L.ui.action(null, "Adding overlays", () => addOverlayFiles(paths)); return; }
      // .ffx files (and folders that contain them) go to the preset library; videos and images become overlays
      const isPresetDir = (p) => { try { return fs.statSync(p).isDirectory() && L.fsx.walk(p, (x) => /\.ffx$/i.test(x)).length > 0; } catch (x) { return false; } };
      const isMediaDir = (p) => { try { return fs.statSync(p).isDirectory() && L.fsx.walk(p, O().isMedia).length > 0; } catch (x) { return false; } };
      const media = paths.filter((p) => O().isMedia(p) || (!isPresetDir(p) && isMediaDir(p)));
      const rest = paths.filter((p) => media.indexOf(p) < 0);
      if (rest.length) report(lib().importPaths(rest, st.folder));
      // outside the Overlays view, media goes to the top of the overlay folder (and the view follows when nothing else was dropped)
      if (media.length) L.ui.action(null, "Adding overlays", async () => { if (!rest.length) { st.filter = "overlays"; st.ovDir = ""; L.store.set("overlays.lastDir", ""); } await addOverlayFiles(media, ""); });
    });

    applyBar = h("div", { class: "apply-bar" }, auto, h("span", { class: "lbl", tip: "Stretch or compress preset animation to fit each selected clip" }, "Auto Stretch"), h("span", { class: "grow" }), modeSel);
    const fitSel = select([{ value: "cover", label: "Fill comp" }, { value: "contain", label: "Fit in comp" }, { value: "stretch", label: "Stretch" }], L.store.get("overlays.fit"), (v) => L.store.set("overlays.fit", v), { tip: "How overlays are scaled to the composition size: Fill covers the whole frame, Fit keeps all of the overlay visible, Stretch distorts to the exact size" });
    L.bus.on("pref:overlays.fit", (v) => { fitSel.querySelector("select").value = v; });
    ovBar = h("div", { class: "apply-bar ov-bar" }, fitSel, h("span", { class: "grow" }),
      button({ icon: "refresh", kind: "ghost", class: "btn-sm", tip: "Refresh", onClick: () => render() }),
      button({ icon: "folderPlus", kind: "ghost", class: "btn-sm", tip: "New folder", onClick: async () => { const n = await prompt("New overlay folder", { placeholder: "e.g. Light Leaks" }); if (n) { O().createFolder(st.ovDir, n); render(); } } }),
      button({ icon: "reveal", label: "Open Folder", class: "btn-sm", tip: "Open the overlay folder in Finder — put your light leaks, grain, dust and transitions there", onClick: () => openOverlayFolder(st.ovDir) }));
    ovBar.style.display = "none";

    el.append(
      h("div", { class: "toolbar" }, h("div", { class: "input-wrap grow" }, ico("search", 14), searchInput), viewSeg, addBtn),
      applyBar, ovBar,
      (favBar = h("div", { class: "fav-bar" })),
      chips, crumbsEl,
      listEl);
    L.bus.on("library:changed", () => { clearTimeout(t); t = setTimeout(render, 30); });
    L.bus.on("overlays:changed", () => { renderFavBar(); if (st.filter === "overlays") { clearTimeout(t); t = setTimeout(render, 30); } });
    L.bus.on("pref:overlays.folder", () => { st.ovDir = ""; if (st.filter === "overlays") render(); });
    window.addEventListener("focus", () => { if (st.filter === "overlays" && !watcher) render(); });
    render();
  }

  L.tabs.presets = { mount, render, apply, addOverlay, showOverlays: (rel) => { st.filter = "overlays"; if (rel != null) st.ovDir = rel; render(); } };
})();
