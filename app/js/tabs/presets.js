/* Lumo — Presets tab: library browser, one-click apply with automatic stretching. */
(function () {
  "use strict";
  const L = window.Lumo;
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
  const st = { folder: L.store.get("presets.lastFolder") || null, filter: "all", query: "" };
  let root, listEl, crumbsEl, chipEls = {}, searchInput;

  const fileUrl = (p, rev) => "file://" + encodeURI(p).replace(/#/g, "%23").replace(/\?/g, "%3F") + (rev ? "?v=" + rev : "");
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
    const body = h("div", null, h("p", null, "This preset animates properties that already have keyframes. How should Lumo apply it?"), list, rem);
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
    const dest = L.dialogs.saveFile({ title: "Export preset library", name: `Lumo Presets ${new Date().toISOString().slice(0, 10)}.lumolib`, types: ["lumolib"] });
    if (!dest) return;
    const r = await lib().exportLibrary(/\.lumolib$/i.test(dest) ? dest : dest + ".lumolib");
    toast(`Exported ${r.presets} presets.`, { type: "success", action: { label: "Show in Finder", fn: () => L.revealPath(r.file) } });
  }
  async function importLib() {
    const f = L.dialogs.openFiles({ multiple: false, title: "Import a Lumo preset library", types: ["lumolib", "zip"] })[0];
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
  const DRAG = "application/x-lumo-preset";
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
    if (st.folder && !lib().folderById(st.folder)) st.folder = null;
    for (const k of Object.keys(chipEls)) chipEls[k].classList.toggle("on", st.filter === k && !st.query);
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
      { label: "New folder…", icon: "folderPlus", fn: async () => { const n = await prompt("New folder", { placeholder: "e.g. Transitions" }); if (n) { lib().createFolder(n, st.folder); render(); } } },
      { divider: true },
      { label: "Import library…", icon: "upload", fn: importLib },
      { label: "Export library…", icon: "download", fn: exportLib }]) });

    const auto = toggle(L.store.get("presets.autoStretch"), (v) => { L.store.set("presets.autoStretch", v); toast(v ? "Auto Stretch on — presets fit each clip." : "Auto Stretch off — presets keep their original speed.", { type: "info", duration: 1800 }); }, { tip: "Stretch or compress preset animation to fit each selected clip" });
    L.bus.on("pref:presets.autoStretch", (v) => auto.set(v));
    const modeSel = select(MODES, L.store.get("presets.mode"), (v) => L.store.set("presets.mode", v), { tip: "Where the preset animation is placed" });
    L.bus.on("pref:presets.mode", (v) => { modeSel.querySelector("select").value = v; });

    const chips = h("div", { class: "chips" });
    for (const [k, label, icon] of [["all", "All", "presets"], ["fav", "Favorites", "star"], ["recent", "Recent", "clock"]]) {
      const c = h("button", { class: "chip", type: "button" }, ico(icon, 12), label);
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
      report(lib().importPaths(paths, st.folder));
    });

    el.append(
      h("div", { class: "toolbar" }, h("div", { class: "input-wrap grow" }, ico("search", 14), searchInput), viewSeg, addBtn),
      h("div", { class: "apply-bar" }, auto, h("span", { class: "lbl", tip: "Stretch or compress preset animation to fit each selected clip" }, "Auto Stretch"), h("span", { class: "grow" }), modeSel),
      chips, crumbsEl,
      listEl);
    L.bus.on("library:changed", () => { clearTimeout(t); t = setTimeout(render, 30); });
    render();
  }

  L.tabs.presets = { mount, render, apply };
})();
