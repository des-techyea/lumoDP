/* DPtoolkit — Edit tab: new layers, layer management, anchor point, bad frame detection. */
(function () {
  "use strict";
  const L = window.DPtoolkit;
  const { h, ico, button, toast, section, confirm, dialog, progress, slider, select } = L.ui;
  const call = (name, args, label) => L.host.call(name, args, { label });
  const { path, fs } = L.node;

  function hexToUnit(hex) {
    const n = parseInt(String(hex).replace("#", ""), 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  function skippedNote(r) {
    const s = r && r.skipped;
    if (!s || !s.length) return undefined;
    return "Skipped: " + s.slice(0, 3).map((x) => (typeof x === "string" ? x : `${x.name} (${x.reason})`)).join(", ") + (s.length > 3 ? "…" : "");
  }

  /* ------------------------------------------------------------ new layers */
  function tile(iconName, label, tip, fn, requires) {
    const b = h("button", { class: "tile", type: "button", tip, "data-requires": requires || "comp" }, ico(iconName, 18), h("span", null, label));
    b.addEventListener("click", (e) => L.ui.action(b, label, () => fn(e, b)));
    return b;
  }

  async function newLayer(kind, extra) {
    // solids are white now; the old grey default (#202126) saved by earlier versions counts as "not chosen"
    const saved = String(L.store.get("edit.solidColor") || "").toLowerCase();
    const color = !saved || saved === "#202126" ? "#ffffff" : saved;
    const r = await call("newLayer", Object.assign({ kind, color: hexToUnit(color) }, extra || {}), "Creating " + kind);
    const detail = !r.timed ? "" : r.clips ? `Length ${r.length.toFixed(2)} s, taken from the selected clip${r.clips === 1 ? "" : "s"}.` : r.auto ? `Length ${r.length.toFixed(2)} s, taken from “${r.auto}” under the playhead.` : "No clip under the playhead, so it runs from the playhead to the end.";
    toast(r.linked ? `Added “${r.name}” — ${r.linked === 1 ? "the clip is" : r.linked + " clips are"} linked to it` : `Added “${r.name}”`, { type: "success", duration: 3500, detail });
  }

  async function imageFromClipboard() {
    if (!L.isMac) throw new Error("Clipboard images are supported on macOS.");
    const dir = L.fsx.ensureDir(path.join(L.store.get("media.folder") || L.paths.downloads, "Clipboard"));
    const out = L.fsx.uniquePath(path.join(dir, "Clipboard " + new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-") + ".png"));
    const script = [
      "on run argv",
      "set p to item 1 of argv",
      "try",
      "set img to the clipboard as «class PNGf»",
      "on error",
      "try",
      "set img to the clipboard as «class TIFF»",
      "set p to p & \".tiff\"",
      "on error",
      "return \"NOIMAGE\"",
      "end try",
      "end try",
      "set f to open for access (POSIX file p) with write permission",
      "set eof f to 0",
      "write img to f",
      "close access f",
      "return p",
      "end run"
    ];
    const args = [];
    for (const l of script) args.push("-e", l);
    const r = await L.run("/usr/bin/osascript", [...args, out]);
    const res = (r.stdout || "").trim();
    if (r.code !== 0 || res === "NOIMAGE" || !res) throw new Error("There’s no image on the clipboard. Copy an image (e.g. a screenshot with ⌃⇧⌘4) and try again.");
    let file = res;
    if (file.endsWith(".tiff")) {
      const conv = await L.run("/usr/bin/sips", ["-s", "format", "png", file, "--out", out]);
      if (conv.code === 0) { L.fsx.rm(file); file = out; }
    }
    const placed = await call("importAndPlace", { path: file, folder: L.store.get("media.projectFolder") || "DPtoolkit Imports" }, "Importing image");
    toast(placed.placed ? "Clipboard image added to the composition." : "Clipboard image imported into the Project panel.", { type: "success",
      detail: !placed.placed ? "" : placed.clip ? `It covers “${placed.clip}” and sits right above it.` : "No clip under the playhead, so it runs from the playhead to the end." });
  }

  function newLayersSection() {
    const grid = h("div", { class: "tile-grid" },
      tile("text", "Text", "New text layer at the playhead (above the selection)", () => newLayer("text")),
      tile("adjustment", "Adjust", "New adjustment layer matching the selected clips", () => newLayer("adjustment")),
      tile("solid", "Solid", "New white solid with a Fill effect — change the colour in Effect Controls", () => newLayer("solid")),
      tile("null", "Null", "New null object. With clips selected, it sits on them and they are linked (parented) to it", () => newLayer("null")),
      tile("shape", "Shape", "New shape layer with a rectangle — right-click for more", () => newLayer("shape", { shape: "rect" })),
      tile("camera", "Camera", "New camera", () => newLayer("camera")),
      tile("light", "Light", "New point light — right-click for other types", () => newLayer("light", { lightType: "point" })),
      tile("clipboard", "Clipboard", "Import the image on the clipboard and place it", () => imageFromClipboard()),
      tile("link", "From link", "Import media from a link", () => { L.showTab("import"); setTimeout(() => L.tabs.import.focus && L.tabs.import.focus(), 250); }, "host"));
    const [shapeTile, lightTile] = [grid.children[4], grid.children[6]];
    shapeTile.addEventListener("contextmenu", (e) => { e.preventDefault(); L.ui.menu({ x: e.clientX, y: e.clientY }, [
      { label: "Rectangle", icon: "shape", fn: () => newLayer("shape", { shape: "rect" }) },
      { label: "Rounded rectangle", icon: "shape", fn: () => newLayer("shape", { shape: "rect", roundness: 24 }) },
      { label: "Ellipse", icon: "shape", fn: () => newLayer("shape", { shape: "ellipse" }) },
      { label: "Empty shape layer", icon: "shape", fn: () => newLayer("shape", { shape: "empty" }) }]); });
    lightTile.addEventListener("contextmenu", (e) => { e.preventDefault(); L.ui.menu({ x: e.clientX, y: e.clientY }, ["point", "spot", "parallel", "ambient"].map((t) => ({ label: t[0].toUpperCase() + t.slice(1) + " light", icon: "light", fn: () => newLayer("light", { lightType: t }) }))); });
    return section("New layer", { icon: "plus", collapsible: "new" }, grid);
  }

  /* ------------------------------------------------------------ layer tools */
  function tool(iconName, label, tip, fn, requires) {
    return button({ icon: iconName, label, tip, class: "tool", onClick: fn, busyLabel: label, requires: requires || "layer" });
  }

  async function batchRename() {
    const sel = L.status.selected;
    const pattern = h("input", { class: "input mono", placeholder: "{name}", value: "{name}", spellcheck: "false" });
    const find = h("input", { class: "input", placeholder: "Find (optional)", spellcheck: "false" });
    const repl = h("input", { class: "input", placeholder: "Replace with", spellcheck: "false" });
    const start = h("input", { class: "input mono", type: "number", value: "1", min: "0" });
    const pad = h("input", { class: "input mono", type: "number", value: "2", min: "0", max: "6" });
    const body = h("div", { class: "field", style: { gap: "10px" } },
      h("div", { class: "field" }, h("label", null, "Name pattern"), pattern,
        h("div", { class: "hint" }, "Tokens: {name} original name, {n} number, {index} layer index, {comp} comp name, {type} layer type. Example: Shot {n}")),
      h("div", { class: "row" }, h("div", { class: "field grow" }, h("label", null, "Find"), find), h("div", { class: "field grow" }, h("label", null, "Replace"), repl)),
      h("div", { class: "row" }, h("div", { class: "field grow" }, h("label", null, "Start number"), start), h("div", { class: "field grow" }, h("label", null, "Digits"), pad)));
    const ok = await dialog({ title: `Rename ${plural(sel, "layer")}`, icon: "rename", body, actions: [{ label: "Cancel", value: false }, { label: "Rename", primary: true, value: true }] });
    if (!ok) return;
    const r = await call("batchRename", { pattern: pattern.value || "{name}", find: find.value, replace: repl.value, start: +start.value || 0, pad: +pad.value || 0 }, "Renaming");
    toast(`Renamed ${plural(r.renamed, "layer")}.`, { type: "success" });
  }

  async function sequence() {
    const gap = h("input", { class: "input mono", type: "number", value: "0", step: "1" });
    let order = "selection";
    const seg = L.ui.segmented([{ label: "Selection order", value: "selection" }, { label: "Top → bottom", value: "top-down" }, { label: "Bottom → top", value: "bottom-up" }], order, (v) => { order = v; });
    const body = h("div", { class: "field", style: { gap: "10px" } }, h("div", { class: "field" }, h("label", null, "Order"), seg),
      h("div", { class: "field" }, h("label", null, "Gap between clips (frames, negative = overlap)"), gap));
    const ok = await dialog({ title: "Sequence clips", icon: "sequence", body, actions: [{ label: "Cancel", value: false }, { label: "Sequence", primary: true, value: true }] });
    if (!ok) return;
    const r = await call("sequence", { order, gapFrames: +gap.value || 0 }, "Sequencing");
    toast(`Sequenced ${plural(r.count, "clip")}.`, { type: "success" });
  }

  function layerSection() {
    const g = (title, ...items) => h("div", { class: "tool-group" }, h("div", { class: "tool-group-title" }, title), h("div", { class: "tool-grid" }, items));
    const done = (msg) => (r) => toast(msg(r), { type: "success", detail: skippedNote(r) });
    return section("Layers", { icon: "precompose", collapsible: "layers" },
      g("Compose",
        tool("precompose", "Precompose", "Precompose the selected layers together (trimmed to their span)", async () => done((r) => `Created “${r.created[0]}”.`)(await call("precompose", {}, "Precomposing"))),
        tool("precomposeEach", "Each separately", "Precompose every selected layer on its own", async () => done((r) => `Created ${plural(r.created.length, "precomp")}.`)(await call("precompose", { individually: true }, "Precomposing"))),
        tool("decompose", "Decompose", "Bring a precomp’s layers back into this comp (only when it can be done without changing the look)", async () => {
          const r = await call("decompose", {}, "Decomposing");
          if (r.done.length) toast(`Decomposed ${plural(r.done.length, "precomp")}.`, { type: "success", detail: r.skipped.length ? `Not decomposed: ${r.skipped.map((s) => `${s.name} (${s.reason})`).join(", ")}` : undefined });
          else toast("Nothing was decomposed. " + r.skipped.map((s) => `${s.name}: ${s.reason}`).join("; "), { type: "info", title: "Not safely possible", duration: 8000 });
        }),
        tool("precompose", "Precompose & trim", "Precompose the selected layers into a comp that is exactly as long as they are", async () => {
          const r = await call("precomposeTrim", {}, "Precomposing");
          toast(`Created “${r.name}” (${r.duration.toFixed(2)} s).`, { type: "success" });
        }),
        tool("trimComp", "Trim comp", "Cut this composition to the length of the selected layers", async () => {
          const r = await call("trimCompToSelection", {}, "Trimming comp");
          toast(`“${r.name}” is now ${r.duration.toFixed(2)} s long.`, { type: "success", detail: r.removedFront > 0 ? `Everything moved ${r.removedFront.toFixed(2)} s earlier. Undo with ⌘Z.` : undefined });
        }),
        tool("duplicate", "Duplicate", "Duplicate the selected layers", async () => done((r) => `Duplicated ${plural(r.count, "layer")}.`)(await call("duplicate", {}, "Duplicating"))),
        tool("rename", "Batch rename", "Rename the selected layers with a pattern", batchRename),
        tool("sequence", "Sequence", "Place the selected clips one after another", sequence, "layers2")),
      g("Fit & align",
        tool("fit", "Fit to comp", "Scale the layer to exactly fill the composition", async () => done((r) => `Fitted ${plural(r.count, "layer")}.`)(await call("fit", { mode: "fill" }, "Fitting"))),
        tool("fitWidth", "Fit width", "Scale uniformly to the composition width", async () => done((r) => `Fitted ${plural(r.count, "layer")} to width.`)(await call("fit", { mode: "width" }, "Fitting"))),
        tool("fitHeight", "Fit height", "Scale uniformly to the composition height", async () => done((r) => `Fitted ${plural(r.count, "layer")} to height.`)(await call("fit", { mode: "height" }, "Fitting"))),
        tool("center", "Center", "Center the layer’s visible content in the composition", async () => done((r) => `Centered ${plural(r.count, "layer")}.`)(await call("fit", { mode: "center" }, "Centering")))),
      g("Time",
        tool("split", "Split at playhead", "Split the selected layers at the current time", async () => {
          const r = await call("split", {}, "Splitting");
          toast(r.split ? `Split ${plural(r.split, "layer")}.` : "The playhead isn’t inside any selected layer.", { type: r.split ? "success" : "info" });
        }),
        tool("trimStart", "Trim start", "Trim the layer start to the playhead", async () => done((r) => r.trimmed ? `Trimmed ${plural(r.trimmed, "layer")}.` : "The playhead isn’t inside any selected layer.")(await call("trim", { edge: "start" }, "Trimming"))),
        tool("trimEnd", "Trim end", "Trim the layer end to the playhead", async () => done((r) => r.trimmed ? `Trimmed ${plural(r.trimmed, "layer")}.` : "The playhead isn’t inside any selected layer.")(await call("trim", { edge: "end" }, "Trimming"))),
        tool("freeze", "Freeze frame", "Hold the frame under the playhead for the whole layer (time remap)", async () => done((r) => `Froze ${plural(r.frozen, "layer")}.`)(await call("freezeFrame", {}, "Freezing")))),
      g("Clean up",
        tool("removeFx", "Remove effects", "Remove all effects from the selected layers", async () => {
          const c = await call("countEffects", {}, "Counting effects");
          if (!c.effects) { toast("The selected layers have no effects.", { type: "info" }); return; }
          if (!(await confirm("Remove effects?", `This removes ${plural(c.effects, "effect")} from ${plural(c.layers, "layer")}. You can undo it with ⌘Z.`, { danger: true, ok: "Remove" }))) return;
          const r = await call("removeEffects", {}, "Removing effects");
          toast(`Removed ${plural(r.removed, "effect")}.`, { type: "success" });
        }),
        tool("purge", "Purge cache", "Purge all memory & disk cache (Edit › Purge › All Memory & Disk Cache)", async () => {
          if (!(await confirm("Purge all caches?", "After Effects will discard all cached frames (RAM and disk). Your project is not changed, but previews must render again.", { ok: "Purge" }))) return;
          await call("purge", {}, "Purging cache");
          toast("Caches purged.", { type: "success" });
        }, "host")));
  }

  /* ------------------------------------------------------------ project: batch render, organize */
  async function batchRender() {
    const [list, tpl] = await Promise.all([call("listComps", {}, "Reading comps"), call("renderTemplates", {}, "Reading render settings")]);
    if (!list.comps.length) throw new Error("This project has no compositions.");
    const R = (k) => L.store.get("render." + k), setR = (k, v) => L.store.set("render." + k, v);
    const picked = new Set(list.comps.filter((c) => c.selected).map((c) => c.id));
    if (!picked.size) list.comps.filter((c) => c.active).forEach((c) => picked.add(c.id));
    const fmtDur = (d) => { const s = Math.round(d); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
    const rows = list.comps.map((c) => {
      const cb = L.ui.checkbox("", picked.has(c.id), (v) => { if (v) picked.add(c.id); else picked.delete(c.id); count(); });
      cb.classList.add("rc-check");
      return { c, cb, el: h("div", { class: "rc-row" + (c.used ? " used" : "") }, cb, h("div", { class: "grow", style: { minWidth: 0 } }, h("div", { class: "rc-name" }, c.name),
        h("div", { class: "rc-meta" }, `${c.width}×${c.height} · ${Math.round(c.fps * 100) / 100} fps · ${fmtDur(c.duration)}${c.folder ? " · " + c.folder : ""}${c.used ? " · precomp" : ""}`))) };
    });
    const counter = h("span", { class: "hint" });
    const count = () => { counter.textContent = `${picked.size} selected`; };
    count();
    const setAll = (on) => { for (const r of rows) { r.cb.set(on); if (on) picked.add(r.c.id); else picked.delete(r.c.id); } count(); };
    const pick = (list_, cur) => { const opts = [{ value: "", label: "Keep the default" }].concat(list_.map((t) => ({ value: t, label: t }))); return select(opts, list_.includes(cur) ? cur : "", () => {}); };
    const rsSel = pick(tpl.render, R("render")), omSel = pick(tpl.output, R("output"));
    let folder = R("folder") || "";
    const folderText = h("span", { class: "p" }, folder || "Next to the project (After Effects default)");
    const folderRow = h("div", { class: "path-row" }, ico("folder", 14), folderText,
      button({ label: "Change", kind: "ghost", class: "btn-sm", onClick: () => { const d = L.dialogs.openFolder("Where should the renders go?", folder); if (d) { folder = d; folderText.textContent = d; } } }),
      button({ icon: "close", kind: "ghost", class: "btn-sm", tip: "Use the default", onClick: () => { folder = ""; folderText.textContent = "Next to the project (After Effects default)"; } }));
    let startNow = false;
    const start = L.ui.checkbox("Start rendering right away", false, (v) => { startNow = v; }, { tip: "After Effects is busy until the render is done" });
    const body = h("div", { class: "field", style: { gap: "10px" } },
      h("div", { class: "row between" }, counter, h("div", { class: "row" }, h("button", { class: "ub-link", type: "button", onClick: () => setAll(true) }, "All"), h("button", { class: "ub-link", type: "button", onClick: () => setAll(false) }, "None"))),
      h("div", { class: "rc-list" }, rows.map((r) => r.el)),
      h("div", { class: "field" }, h("label", null, "Render settings"), rsSel),
      h("div", { class: "field" }, h("label", null, "Output module"), omSel),
      h("div", { class: "field" }, h("label", null, "Save to"), folderRow), start);
    [rsSel, omSel].forEach((w) => { w.style.display = "flex"; w.querySelector("select").style.width = "100%"; });
    const how = await dialog({ title: "Batch render", icon: "render", class: "wide", body, actions: [
      { label: "Cancel", value: null },
      { label: "Send to Media Encoder", value: "ame", validate: () => picked.size > 0 },
      { label: "Add to Render Queue", primary: true, value: "rq", validate: () => picked.size > 0 }] });
    if (!how) return;
    const rs = rsSel.querySelector("select").value, om = omSel.querySelector("select").value;
    setR("render", rs); setR("output", om); setR("folder", folder);
    const ids = list.comps.filter((c) => picked.has(c.id)).map((c) => c.id);
    const r = await call("batchRender", { ids, render: rs, output: om, folder, ame: how === "ame" }, "Adding to the queue");
    if (r.ameError) toast(r.ameError, { type: "warning", title: "Media Encoder", duration: 9000 });
    else if (how === "ame") toast(`Sent ${plural(r.added.length, "comp")} to Media Encoder.`, { type: "success" });
    else toast(`Added ${plural(r.added.length, "comp")} to the Render Queue.`, { type: "success", detail: startNow ? "Rendering now…" : "Press Render in the Render Queue when you’re ready." });
    if (startNow && how === "rq" && !r.ameError) {
      await call("startRender", {}, "Rendering");
      toast("Rendering finished.", { type: "success" });
    }
  }

  async function organize() {
    let all = false;
    const listEl = h("div", { class: "rc-list", style: { maxHeight: "200px" } });
    const total = h("p", null);
    const refresh = async () => {
      const p = await call("organizePlan", { all }, "Checking the project");
      L.ui.clear(listEl);
      total.textContent = p.total ? `${plural(p.total, "item")} will be sorted into folders. Nothing is deleted, and you can undo it with ⌘Z.` : "Everything is already sorted.";
      for (const f of p.folders) listEl.appendChild(h("div", { class: "rc-row" }, ico("folder", 14), h("div", { class: "grow rc-name" }, f.folder.replace("/", " › ")), h("span", { class: "rc-meta" }, String(f.count))));
      return p;
    };
    await refresh();
    const scope = L.ui.checkbox("Also items that are already in your own folders", false, async (v) => { all = v; await refresh(); });
    const body = h("div", null, total, listEl, h("div", { style: { marginTop: "10px" } }, scope),
      h("p", { class: "hint", style: { marginTop: "8px" } }, "Comps used inside other comps go to Precomps. Footage that isn’t used anywhere goes to “Unused footage” so you can review it — DPtoolkit never removes anything."));
    const ok = await dialog({ title: "Organize project", icon: "organize", class: "wide", body, actions: [{ label: "Cancel", value: false }, { label: "Sort into folders", primary: true, value: true }] });
    if (!ok) return;
    const r = await call("organizeApply", { all }, "Organizing");
    toast(r.moved ? `Sorted ${plural(r.moved, "item")} into folders.` : "Everything was already sorted.", { type: "success" });
  }

  function projectSection() {
    return section("Project", { icon: "organize", collapsible: "project" },
      h("div", { class: "tool-grid" },
        tool("render", "Batch render…", "Send several comps to the Render Queue or Media Encoder with your favourite settings", batchRender, "host"),
        tool("organize", "Organize project…", "Sort comps and footage into folders (nothing is deleted)", organize, "host")));
  }

  /* ------------------------------------------------------------ anchor point */
  function anchorSection() {
    const names = ["Top left", "Top center", "Top right", "Middle left", "Center", "Middle right", "Bottom left", "Bottom center", "Bottom right"];
    const pad = h("div", { class: "anchor-pad" });
    names.forEach((n, i) => {
      const x = (i % 3) / 2, y = Math.floor(i / 3) / 2;
      const d = h("button", { class: "anchor-dot", type: "button", tip: n, "data-requires": "layer", "aria-label": "Anchor " + n });
      d.addEventListener("click", () => L.ui.action(d, "Moving anchor", async () => {
        const r = await call("anchorMove", { x, y }, "Moving anchor point");
        d.classList.add("flash"); setTimeout(() => d.classList.remove("flash"), 500);
        toast(r.moved ? `Anchor moved to ${n.toLowerCase()} on ${plural(r.moved, "layer")}.` : "The anchor wasn’t moved.", { type: r.moved ? "success" : "info", duration: 2200, detail: skippedNote(r) });
      }));
      pad.appendChild(d);
    });
    return section("Anchor point", { icon: "anchor", collapsible: "anchor" },
      h("div", { class: "anchor-wrap" }, pad,
        h("div", { class: "hint" }, "Moves the anchor to the layer’s visible bounds without moving the layer. Scale, rotation, 3D and parenting are compensated. Animated positions are adjusted per keyframe.")));
  }

  /* ------------------------------------------------------------ bad frames */
  function badFramesSection() {
    let job = null, last = null, layerInfo = null;
    const prog = progress({ label: "Analysing…" });
    prog.style.display = "none";
    const results = h("div", { class: "bf-results" });
    const summary = h("div", { class: "bf-summary" });
    const actions = h("div", { class: "row", style: { marginTop: "8px", display: "none" } });
    const sens = slider({ label: "Sensitivity", min: 0, max: 100, value: L.store.get("edit.badFrameSensitivity"), format: (v) => v + "%",
      onChange: (v) => { L.store.set("edit.badFrameSensitivity", v); if (last) render(); } });
    const cancelBtn = button({ label: "Cancel", kind: "ghost", class: "btn-sm", onClick: () => job && job.cancel() });
    cancelBtn.style.display = "none";
    const findBtn = button({ icon: "scan", label: "Find bad frames", kind: "primary", class: "btn-sm", tip: "Analyse the selected footage layer frame by frame", onClick: run });
    findBtn.dataset.requires = "layer";

    function fmt(t) {
      const fps = (L.status.comp && L.status.comp.fps) || 30;
      const f = Math.round(t * fps), s = Math.floor(f / fps), fr = f - s * fps;
      const m = Math.floor(s / 60);
      return `${String(m).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}:${String(fr).padStart(2, "0")}`;
    }

    function render() {
      L.ui.clear(results); L.ui.clear(summary); L.ui.clear(actions);
      if (!last) return;
      const list = L.badframes.classify(last.parsed, L.store.get("edit.badFrameSensitivity"));
      const mapped = list.map((r) => Object.assign({}, r, { comp: L.badframes.toCompTime(r, layerInfo) }));
      last.mapped = mapped;
      const counts = {};
      for (const r of list) counts[r.type] = (counts[r.type] || 0) + 1;
      if (!list.length) { summary.appendChild(h("div", { class: "note" }, ico("check", 14), `No problems found in ${last.frames} analysed frames of “${layerInfo.layerName}”.`)); return; }
      for (const k of Object.keys(counts)) summary.appendChild(h("span", { class: "tag " + k }, `${counts[k]} ${L.badframes.LABELS[k]}`));
      if (layerInfo.timeRemap) summary.appendChild(h("div", { class: "note warn", style: { width: "100%" } }, ico("warning", 14), "This layer is time-remapped, so results are shown in source time and can’t be marked on the timeline."));
      for (const r of mapped) {
        const row = h("div", { class: "bf-row", tip: r.comp == null ? "Outside the layer’s trimmed range" : "Go to this frame" },
          h("span", { class: "tag " + r.type }, L.badframes.LABELS[r.type]),
          h("span", { class: "bf-time" }, r.comp == null ? "src " + fmt(r.t) : fmt(r.comp)),
          h("span", { class: "bf-detail" }, r.detail));
        if (r.comp != null) row.addEventListener("click", () => L.ui.action(null, "Go to frame", () => call("setTime", { time: r.comp })));
        else row.style.opacity = ".55";
        results.appendChild(row);
      }
      const markable = mapped.filter((r) => r.comp != null);
      actions.style.display = "";
      actions.append(
        button({ icon: "dot", label: `Add ${markable.length} markers`, class: "btn-sm", disabled: !markable.length, tip: "Add layer markers at each finding (labelled “DPtoolkit:”)", onClick: async () => {
          const r = await call("addMarkers", { layerIndex: layerInfo.layerIndex, clear: true, markers: markable.map((m) => ({ time: m.comp, comment: `${L.badframes.LABELS[m.type]} – ${m.detail}`, label: L.badframes.MARKER_COLORS[m.type] })) }, "Adding markers");
          toast(`Added ${plural(r.added, "marker")}.`, { type: "success" });
        } }),
        button({ icon: "trash", label: "Clear markers", kind: "ghost", class: "btn-sm", tip: "Remove DPtoolkit markers from the selected layers", onClick: async () => {
          const r = await call("clearMarkers", {}, "Clearing markers");
          toast(`Removed ${plural(r.removed, "marker")}.`, { type: "success" });
        } }));
    }

    async function run() {
      layerInfo = await call("footageInfo", {}, "Reading footage");
      if (!L.tools.find("ffmpeg")) {
        const go = await confirm("FFmpeg is needed", "Bad frame detection analyses every frame with FFmpeg. Install it now? (about 30 MB, verified download)", { ok: "Install FFmpeg" });
        if (!go) return;
        await L.settings.installTool("ffmpeg");
      }
      last = null; render();
      prog.style.display = ""; prog.set(0, `Analysing “${layerInfo.layerName}”…`);
      cancelBtn.style.display = ""; findBtn.disabled = true; findBtn.dataset.busy = "1";
      job = L.badframes.analyze(layerInfo.path, { duration: layerInfo.sourceDuration, onProgress: (f) => prog.set(f, `Analysing “${layerInfo.layerName}”…`) });
      try {
        const res = await job.promise;
        last = res;
        render();
      } catch (e) {
        if (!e.cancelled) throw e;
        toast("Analysis cancelled.", { type: "info" });
      } finally {
        job = null; prog.style.display = "none"; cancelBtn.style.display = "none"; delete findBtn.dataset.busy; findBtn.disabled = false; L.applyRequirements();
      }
    }

    return section("Bad frames", { icon: "scan", collapsible: "badframes" },
      sens,
      h("div", { class: "row", style: { marginTop: "10px" } }, findBtn, cancelBtn, h("span", { class: "hint grow", style: { textAlign: "right" } }, "Duplicate · frozen · black · corrupted")),
      h("div", { style: { marginTop: "10px" } }, prog), summary, results, actions);
  }

  L.tabs.edit = {
    mount(el) {
      el.append(newLayersSection(), layerSection(), projectSection(), anchorSection(), badFramesSection());
      L.applyRequirements && L.applyRequirements();
    }
  };
})();
