/* DPtoolkit — Captions tab: select audio layers → Generate → correct, split or merge in the preview → Add to Timeline. */
(function () {
  "use strict";
  const L = window.DPtoolkit;
  const { h, ico, button, toast, section, select, segmented, slider, checkbox, progress, empty } = L.ui;
  const S = L.store;
  const C = () => L.captionsCore;
  const CAP = () => L.captions;

  const LOOKS = [
    { value: "clean", label: "Clean", tip: "White text with a subtle shadow", font: "HelveticaNeue-Medium", outline: 0 },
    { value: "apple", label: "Apple", tip: "Clean words that rise and fade in softly as they are spoken, like Apple videos", font: "HelveticaNeue-Medium", outline: 0 },
    { value: "tiktok", label: "TikTok", tip: "Bold white text with a black outline", font: "Arial-BoldMT", outline: 14 },
    { value: "highlight", label: "Word Highlight", tip: "The word you hear lights up in the accent colour", font: "Arial-BoldMT", outline: 12 },
    { value: "pop", label: "Pop", tip: "Each caption pops in with a short scale animation", font: "Arial-BoldMT", outline: 12 }
  ];
  const lookOf = (v) => LOOKS.find((x) => x.value === v) || LOOKS[1];
  const hexToRgb = (hx) => { const m = /^#?([0-9a-f]{6})$/i.exec(hx || ""); const n = m ? parseInt(m[1], 16) : 0xffffff; return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255].map((x) => Math.round(x * 1000) / 1000); };

  let root, setupEl, previewSec, listEl, previewHead, genBtn, cancelBtn, prog, infoEl, replaceWrap, resplitBtn;
  let state = null; // { words, language, source, caps, manual, existing }
  let job = null, setupJob = null;
  let fontsLoaded = false;

  /* ------------------------------------------------------------ setup */
  let setupKey = "";
  function renderSetup(force) {
    if (!setupEl) return;
    const st = CAP().status();
    const key = JSON.stringify(st);
    if (!force && key === setupKey && setupEl.childNodes.length) return;
    setupKey = key;
    L.ui.clear(setupEl);
    const sec = setupEl.closest(".section");
    if (sec) sec.classList.toggle("cap-ready", st.ready);
    const line = (ok, title, detail, ...actions) => h("div", { class: "cap-setup-row" + (ok ? " ok" : "") },
      h("span", { class: "cap-dot" }, ico(ok ? "check" : "dot", 12)), h("div", { class: "grow" }, h("div", { class: "cap-setup-title" }, title), detail ? h("div", { class: "hint" }, detail) : null), ...actions);
    const M = CAP().MODELS;
    const mb = (n) => n >= 1e9 ? (n / 1e9).toFixed(1) + " GB" : Math.round(n / 1e6) + " MB";
    const msel = select(Object.keys(M).map((id) => ({ value: id, label: `${M[id].label} · ${mb(M[id].size)}${st.models[id] ? " ✓" : ""}` })), st.model, (v) => { S.set("captions.model", v); renderSetup(); }, { tip: "Speech model" });
    if (st.ready) { // everything set: one compact line
      setupEl.appendChild(line(true, "Ready", "whisper.cpp · speech model on this computer", msel));
      return;
    }
    // 1. whisper.cpp
    if (st.whisper) setupEl.appendChild(line(true, "whisper.cpp", st.whisper));
    else if (L.isWin) setupEl.appendChild(line(false, "Speech engine", "Downloads the whisper.cpp speech engine (about 10 MB).",
      button({ icon: "download", label: "Install", kind: "primary", class: "btn-sm", onClick: installEngine })));
    else if (st.brew) setupEl.appendChild(line(false, "whisper.cpp", "The speech engine. Installs with Homebrew (about 2 minutes).",
      button({ icon: "download", label: "Install", kind: "primary", class: "btn-sm", onClick: installEngine })));
    else setupEl.appendChild(line(false, "whisper.cpp", "Needs Homebrew. Install Homebrew from brew.sh, then click Check again. Or paste the command into Terminal.",
      h("div", { class: "row wrap" },
        button({ icon: "external", label: "brew.sh", class: "btn-sm", onClick: () => L.openURL("https://brew.sh") }),
        button({ icon: "copy", label: "Copy command", class: "btn-sm", onClick: () => copy('/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)" && brew install whisper-cpp') }),
        button({ icon: "refresh", label: "Check again", kind: "ghost", class: "btn-sm", onClick: renderSetup }))));

    // 2. speech model
    const has = st.models[st.model];
    setupEl.appendChild(line(has, "Speech model", M[st.model].note, msel,
      has ? null : button({ icon: "download", label: "Download", kind: st.whisper ? "primary" : "", class: "btn-sm", onClick: () => downloadModel(st.model) })));

    // 3. FFmpeg (reads the audio)
    if (!st.ffmpeg) setupEl.appendChild(line(false, "FFmpeg", "Reads the audio of your clips.", button({ icon: "download", label: "Install", class: "btn-sm", onClick: async () => { await L.settings.installTool("ffmpeg"); renderSetup(true); } })));
    setupEl.appendChild(h("p", { class: "hint", style: { marginTop: "6px" } }, "Runs on this computer. Your audio is never uploaded."));
  }
  function setupProgress(title, onCancel) {
    const p = progress({ label: title });
    const box = h("div", { class: "cap-setup-job" }, p, button({ label: "Cancel", kind: "ghost", class: "btn-sm", onClick: onCancel }));
    setupEl.appendChild(box);
    return p;
  }
  async function installEngine() {
    if (setupJob) return;
    const j = CAP().installWhisper((line) => p.set(null, "Installing whisper.cpp…", line.slice(0, 60)));
    setupJob = j;
    const p = setupProgress("Installing whisper.cpp…", () => j.cancel());
    p.set(null);
    try { await j.promise; toast("whisper.cpp is installed.", { type: "success" }); }
    catch (e) { if (!e.cancelled) throw e; }
    finally { setupJob = null; renderSetup(true); }
  }
  async function downloadModel(id) {
    if (setupJob) return;
    const j = CAP().downloadModel(id, (f, got, total, text) => p.set(f, text || "Downloading the speech model…", `${L.ui.formatBytes(got)} of ${L.ui.formatBytes(total)}`));
    setupJob = j;
    const p = setupProgress("Downloading the speech model…", () => j.cancel());
    try { await j.promise; toast("Speech model ready.", { type: "success" }); }
    catch (e) { if (!e.cancelled && !/Cancelled/.test(e.message)) throw e; }
    finally { setupJob = null; renderSetup(true); }
  }
  function copy(text) {
    const c = L.node.cp.spawn("/usr/bin/pbcopy");
    c.stdin.end(text);
    toast("Copied. Paste it into Terminal and press Return.", { type: "success" });
  }

  /* ------------------------------------------------------------ generate */
  async function generate() {
    if (job) return;
    const st = CAP().status();
    if (!st.ready) { renderSetup(); throw new Error(st.problem === "whisper" ? "Install whisper.cpp first (Speech engine, above)." : st.problem === "model" ? "Download a speech model first (Speech engine, above)." : st.problem === "ffmpeg" ? "Install FFmpeg first (Speech engine, above)." : st.problem); }
    job = CAP().transcribe({ language: S.get("captions.lang"), onProgress: (p) => prog.set(p.fraction, p.text) });
    prog.style.display = ""; cancelBtn.style.display = ""; genBtn.disabled = true;
    prog.set(0, "Starting…");
    L.bus.emit("op:start", "Making captions");
    try {
      const r = await job.promise;
      if (!r.words.length) { toast("No speech found in the selected layers.", { type: "info", detail: "Check that the layers have audible speech within their trimmed parts." }); return; }
      const ex = await L.host.call("captionsCount", { key: r.source.key }, { quiet: true }).catch(() => ({ count: 0 }));
      state = { words: r.words, language: r.language, source: r.source, caps: null, manual: false, existing: ex.count };
      rebuild();
      if (r.source.skipped.length) toast(`Skipped: ${r.source.skipped.map((s) => `“${s.name}” ${s.reason}`).join("; ")}.`, { type: "info" });
    } catch (e) {
      if (!e.cancelled) throw e;
      toast("Cancelled.", { type: "info" });
    } finally {
      job = null; prog.style.display = "none"; cancelBtn.style.display = "none"; genBtn.disabled = false;
      L.bus.emit("op:end", "Making captions");
    }
  }

  /* ------------------------------------------------------------ preview */
  function layoutOpts() {
    const comp = (state && state.source.comp) || (L.status && L.status.comp) || { width: 1920, height: 1080 };
    const px = Math.round(comp.height * S.get("captions.size") / 100);
    return { maxWords: S.get("captions.maxWords"), maxLines: S.get("captions.lines"), maxChars: C().maxCharsFor(comp.width, px), px };
  }
  function rebuild() {
    if (!state) return;
    state.caps = C().buildCaptions(state.caps ? C().allWords(state.caps) : state.words, layoutOpts());
    state.manual = false;
    renderPreview();
  }
  function tc(t) {
    const d = (state && state.source.comp.displayStart) || 0, x = Math.max(0, t + d);
    const m = Math.floor(x / 60), s = x - m * 60;
    return `${m}:${s.toFixed(1).padStart(4, "0")}`;
  }
  function renderPreview() {
    previewSec.style.display = state ? "" : "none";
    if (!state) return;
    L.ui.clear(listEl);
    const fin = C().finalize(state.caps, layoutOpts());
    const lang = CAP().LANGS[state.language] || state.language;
    previewHead.textContent = `${fin.length} caption${fin.length === 1 ? "" : "s"} · ${lang}`;
    resplitBtn.classList.toggle("attention", !!state.manual && !!state.dirtyLayout);
    replaceWrap.style.display = state.existing ? "" : "none";
    replaceWrap.lastElementChild.textContent = `Replace the ${state.existing} caption${state.existing === 1 ? "" : "s"} DPtoolkit made for this selection`;
    fin.forEach((c, i) => listEl.appendChild(row(c, i, fin.length)));
  }
  function row(c, i, n) {
    const ta = h("textarea", { class: "cap-text", rows: c.lines, spellcheck: "true" });
    ta.value = c.text.replace(/\r/g, "\n");
    let caret = null;
    const remember = () => { caret = ta.selectionStart; };
    ta.addEventListener("keyup", remember); ta.addEventListener("click", remember);
    const commit = () => {
      const now = ta.value.replace(/\s+/g, " ").trim(), before = c.text.replace(/\r/g, " ");
      if (now === before) return false;
      const ws = C().alignEdit(state.caps[i].words, ta.value);
      if (!ws.length) { state.caps.splice(i, 1); state.manual = true; renderPreview(); return true; }
      state.caps[i] = { words: ws };
      return true;
    };
    ta.addEventListener("change", () => { if (commit()) renderPreview(); });
    ta.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); const pos = ta.selectionStart; const empty = !ta.value.trim(); commit(); if (!empty) splitAt(i, pos, true); }
    });
    const split = button({ icon: "split", kind: "ghost", class: "btn-sm", tip: "Split here (or press Return in the text)", onClick: () => { const empty = !ta.value.trim(); commit(); if (!empty) splitAt(i, caret, caret == null); } });
    const merge = button({ icon: "merge", kind: "ghost", class: "btn-sm", tip: "Merge with the next caption", disabled: i >= n - 1, onClick: () => { const empty = !ta.value.trim(); commit(); if (empty) return; state.caps = C().mergeNext(state.caps, i); state.manual = true; renderPreview(); } });
    const time = h("button", { class: "cap-tc", type: "button", tip: "Jump to this caption" }, tc(c.start));
    time.addEventListener("click", () => L.host.call("setTime", { time: c.start + 0.001 }, { quiet: true }).catch(() => {}));
    return h("div", { class: "cap-row" }, time, ta, h("div", { class: "cap-tools" }, split, merge));
  }
  function splitAt(i, pos, middle) {
    const ws = state.caps[i].words;
    if (ws.length < 2) { toast("A caption with one word can’t be split.", { type: "info" }); return; }
    let k = middle || pos == null ? Math.ceil(ws.length / 2) : C().wordAtChar(ws, pos);
    k = Math.max(1, Math.min(ws.length - 1, k));
    state.caps = C().splitAt(state.caps, i, k);
    state.manual = true;
    renderPreview();
    const tas = listEl.querySelectorAll(".cap-text");
    if (tas[i + 1]) tas[i + 1].focus();
  }
  async function addToTimeline() {
    if (!state) return;
    document.activeElement && document.activeElement.blur && document.activeElement.blur(); // commit an edit in progress
    await new Promise((r) => setTimeout(r, 0));
    const o = layoutOpts(), look = S.get("captions.look");
    const caps = C().finalize(state.caps, o).map((c) => ({ start: c.start, end: c.end, text: c.text, words: c.words.map((w) => ({ start: w.start, end: w.end })) }));
    const style = {
      look, font: S.get("captions.font") || lookOf(look).font, size: o.px,
      fill: hexToRgb(S.get("captions.fill")), strokeWidth: Math.round(o.px * S.get("captions.outline") / 100 * 10) / 10, strokeColor: hexToRgb(S.get("captions.outlineColor")),
      highlight: hexToRgb(S.get("captions.highlight")), y: S.get("captions.y") / 100
    };
    const tpl = templateOf();
    if (tpl) {
      try { await ensureTemplate(tpl); } catch (e) { toast(e.message, { type: "error", title: "Text template" }); return; }
      style.template = { comp: tpl.comp, layer: tpl.layer };
    }
    const replace = !!state.existing && S.get("captions.replace");
    const r = await L.host.call("captionsAdd", { key: state.source.key, replace, style, captions: caps }, { label: "Adding captions" });
    state.existing = r.added;
    renderPreview();
    // your own animation preset: put on every new caption (they are still selected), starting at each caption's start
    const pre = tpl ? null : presetFile();
    let preNote = "";
    if (pre && r.added) {
      try {
        if (!L.fsx.exists(pre.file)) throw new Error(`The preset “${pre.name}” can’t be found any more. Choose it again under Animation preset.`);
        await L.host.call("presetApply", { file: pre.file, mode: "start", autoStretch: false, conflict: "merge", snap: true }, { label: "Applying " + pre.name });
        preNote = ` with “${pre.name}”`;
      } catch (e) { toast("The captions were added, but the preset couldn’t be applied: " + e.message, { type: "warning", title: "Animation preset" }); }
    }
    toast(`Added ${r.added} caption${r.added === 1 ? "" : "s"}${preNote}${r.removed ? ` and removed ${r.removed} older ones` : ""}.`, { type: "success", detail: tpl ? `Template “${tpl.layer}” was copied onto every caption.` : preNote ? "Edit › Undo twice removes the preset and then the captions." : "Edit › Undo removes them again in one step." });
  }

  /* ------------------------------------------------------------ your own animation preset */
  // captions.preset: "" (none), "lib:<id>" (from the Presets library) or "file:<path>" (an .ffx anywhere)
  function presetFile() {
    const v = S.get("captions.preset") || "";
    if (v.startsWith("file:")) { const f = v.slice(5); return { file: f, name: f.split("/").pop().replace(/\.ffx$/i, "") }; }
    if (v.startsWith("lib:") && L.library) {
      try { if (!L.library.data) L.library.load(); const it = L.library.byId(v.slice(4)); if (it) return { file: L.library.abs(it.file), name: it.name }; } catch (e) {}
      return { file: "", name: "library preset" };
    }
    return null;
  }
  // captions.preset "tpl:{comp,layer,aep}": a styled, animated text layer copied onto every caption
  function templateOf() {
    const v = S.get("captions.preset") || "";
    if (!v.startsWith("tpl:")) return null;
    try { return JSON.parse(v.slice(4)); } catch (e) { return null; }
  }
  async function chooseTemplate(list, aep) {
    if (!list.length) throw new Error(aep ? "That project has no text layers. Make your animated text layer in it, save, and try again." : "No text layers found.");
    let pick = list[0];
    if (list.length > 1) {
      const sel = h("select", { class: "select" }, list.map((x, i) => h("option", { value: String(i) }, `${x.layer}  ·  ${x.comp}`)));
      const ok = await L.ui.dialog({ title: "Which text layer is your template?", body: h("div", { class: "field" }, h("p", { class: "hint" }, "Its font, effects, animators, keyframes and markers are copied onto every caption."), h("div", { class: "select-wrap" }, sel)),
        actions: [{ label: "Cancel", value: null }, { label: "Use it", primary: true, value: () => sel.value }] });
      if (ok === null || ok === undefined) return false;
      pick = list[Number(ok)];
    }
    S.set("captions.preset", "tpl:" + JSON.stringify({ comp: pick.comp, layer: pick.layer, aep: aep || "" }));
    toast(`Captions will use “${pick.layer}” as template.`, { type: "success", detail: "Font, effects, animators, keyframes and markers are copied; intros stay at the start, outros follow the end of each caption." });
    return true;
  }
  async function templateFromAep() {
    const f = L.dialogs.openFiles({ multiple: false, title: "Project with your text animation", types: ["aep", "aepx"] })[0];
    if (!f) return;
    const r = await L.host.call("importProject", { path: f }, { label: "Importing " + f.split("/").pop() });
    const t = await L.host.call("captionTemplateLayers", { folder: r.folder }, { quiet: true });
    await chooseTemplate(t.layers, f);
  }
  async function templateFromSelection() {
    const t = await L.host.call("captionTemplateSelected", {}, { label: "Reading the selected layer" });
    await chooseTemplate([t], "");
  }
  async function ensureTemplate(t) {
    const r = await L.host.call("captionTemplateFind", t, { quiet: true });
    if (r.found) return;
    if (!t.aep || !L.fsx.exists(t.aep)) throw new Error(`The template “${t.layer}” isn’t in this project. Choose it again under Animation.`);
    await L.host.call("importProject", { path: t.aep }, { label: "Importing your template project" });
    const again = await L.host.call("captionTemplateFind", t, { quiet: true });
    if (!again.found) throw new Error(`“${t.layer}” wasn’t found in ${t.aep.split("/").pop()} any more. Choose it again under Animation.`);
  }

  function presetPicker() {
    const wrap = h("div", { class: "field cap-preset" }, h("label", null, "Animation preset"));
    const draw = () => {
      let items = [];
      try { if (L.library && !L.library.data) L.library.load(); items = ((L.library && L.library.data && L.library.data.items) || []).slice().sort((a, b) => a.name.localeCompare(b.name)); } catch (e) {}
      const v = S.get("captions.preset") || "";
      const opts = [{ value: "", label: "None" }].concat(items.map((it) => ({ value: "lib:" + it.id, label: it.name })));
      if (v.startsWith("file:")) opts.push({ value: v, label: (presetFile() || {}).name + " (file)" });
      const tp = templateOf();
      if (tp) opts.push({ value: v, label: `Template: ${tp.layer}` });
      opts.push({ value: "__choose", label: "Choose an .ffx file…" });
      opts.push({ value: "__aep", label: "Text template from a project (.aep)…" });
      opts.push({ value: "__sel", label: "Use the selected text layer as template" });
      const sel = select(opts, v, (nv) => {
        if (nv === "__choose") {
          const f = L.dialogs.openFiles({ multiple: false, title: "Choose an animation preset", types: ["ffx"] })[0];
          if (f) S.set("captions.preset", "file:" + f);
          draw(); return;
        }
        if (nv === "__aep" || nv === "__sel") {
          (nv === "__aep" ? templateFromAep() : templateFromSelection()).catch((e) => toast(e.message, { type: "error", title: "Text template" })).finally(draw);
          return;
        }
        S.set("captions.preset", nv);
      }, { tip: "A preset (.ffx), or a text layer from any project as template: its look, effects, keyframes and markers go on every caption, timed to each caption." });
      const imp = button({ icon: "upload", label: "Import your own preset (.ffx)", kind: "ghost", class: "btn-sm cap-import", tip: "Add your own .ffx presets. They are saved in DPtoolkit (Presets tab) and the first one is chosen for the captions.", onClick: () => {
        const files = L.dialogs.openFiles({ multiple: true, title: "Import animation presets (.ffx)", types: ["ffx"] });
        if (!files.length) return;
        if (!L.library.data) L.library.load();
        let first = null, n = 0;
        for (const f of files) { try { const it = L.library.importFile(f); if (!first) first = it; n++; } catch (e) { toast(e.message, { type: "warning" }); } }
        if (first) { S.set("captions.preset", "lib:" + first.id); toast(`Imported ${n} preset${n === 1 ? "" : "s"}. “${first.name}” is now used for the captions.`, { type: "success" }); L.bus && L.bus.emit && L.bus.emit("library:changed"); }
        draw();
      } });
      const run = (fn) => () => fn().catch((e) => toast(e.message, { type: "error", title: "Text template" })).finally(draw);
      const fromAep = button({ icon: "upload", label: "Text template from a project (.aep)", kind: "ghost", class: "btn-sm cap-import", tip: "Pick an animated text layer from another project. Every caption becomes a copy of it, timed to the caption.", onClick: run(templateFromAep) });
      const fromSel = button({ icon: "text", label: "Use selected text layer as template", kind: "ghost", class: "btn-sm cap-import", tip: "Select your animated text layer in After Effects first.", onClick: run(templateFromSelection) });
      L.ui.clear(wrap).append(h("label", null, "Animation preset"), sel, imp, fromAep, fromSel);
    };
    draw();
    wrap.addEventListener("mousedown", () => { if (!wrap.dataset.fresh) { wrap.dataset.fresh = "1"; draw(); setTimeout(() => { delete wrap.dataset.fresh; }, 2000); } }, true);
    return wrap;
  }

  /* ------------------------------------------------------------ style */
  function styleControls() {
    const lookSeg = segmented(LOOKS.map((x) => ({ value: x.value, label: x.label, tip: x.tip })), S.get("captions.look"), (v) => {
      S.set("captions.look", v); S.set("captions.outline", lookOf(v).outline); outline.querySelector("input").value = lookOf(v).outline; outline.querySelector(".slider-val").textContent = outFmt(lookOf(v).outline);
      hlRow.style.display = v === "highlight" ? "" : "none";
      fontIn.placeholder = "Default: " + lookOf(v).font;
    }, { class: "cap-looks" });
    const fontIn = h("input", { class: "input", list: "dp-cap-fonts", placeholder: "Default: " + lookOf(S.get("captions.look")).font, value: S.get("captions.font"), spellcheck: "false" });
    fontIn.addEventListener("change", () => S.set("captions.font", fontIn.value.trim()));
    fontIn.addEventListener("focus", loadFonts);
    const fontList = h("datalist", { id: "dp-cap-fonts" });
    const pxOf = (v) => { const c = (state && state.source.comp) || L.status.comp; return c ? `${Math.round(c.height * v / 100)} px` : ""; };
    const size = slider({ label: "Size", min: 2, max: 14, step: 0.5, value: S.get("captions.size"), format: (v) => pxOf(v) || `${v}%`, onChange: (v) => { S.set("captions.size", v); layoutChanged(); } });
    const outFmt = (v) => v ? `${v}%` : "Off";
    const outline = slider({ label: "Outline", min: 0, max: 30, step: 1, value: S.get("captions.outline"), format: outFmt, onChange: (v) => S.set("captions.outline", v) });
    const color = (key, tip) => { const i = h("input", { type: "color", class: "cap-color", value: S.get(key), tip }); i.addEventListener("change", () => S.set(key, i.value)); return i; };
    const colors = h("div", { class: "row wrap cap-colors" }, h("label", { class: "cap-color-lbl" }, color("captions.fill", "Text colour"), "Text"), h("label", { class: "cap-color-lbl" }, color("captions.outlineColor", "Outline colour"), "Outline"));
    const hlRow = h("label", { class: "cap-color-lbl" }, color("captions.highlight", "Colour of the word you hear"), "Highlight");
    hlRow.style.display = S.get("captions.look") === "highlight" ? "" : "none";
    colors.appendChild(hlRow);
    const pos = slider({ label: "Position", min: 5, max: 95, step: 1, value: S.get("captions.y"), format: (v) => v >= 70 ? `${v}% · low` : v <= 30 ? `${v}% · high` : `${v}% · middle`, onChange: (v) => S.set("captions.y", v) });
    const words = slider({ label: "Max words", min: 1, max: 12, step: 1, value: S.get("captions.maxWords"), format: (v) => String(v), onChange: (v) => { S.set("captions.maxWords", v); layoutChanged(); } });
    const lines = segmented([{ value: 1, label: "1 line" }, { value: 2, label: "2 lines" }], S.get("captions.lines"), (v) => { S.set("captions.lines", v); layoutChanged(); });
    return h("div", { class: "cap-style" }, lookSeg,
      h("div", { class: "field" }, h("label", null, "Font"), fontIn, fontList),
      presetPicker(), size, outline, colors, pos, words, h("div", { class: "row" }, h("span", { class: "hint grow" }, "Lines per caption"), lines));
  }
  function layoutChanged() {
    if (!state) return;
    if (!state.manual) rebuild();
    else { state.dirtyLayout = true; renderPreview(); }
  }
  async function loadFonts() {
    if (fontsLoaded) return;
    fontsLoaded = true;
    try {
      const r = await L.host.call("captionsFonts", {}, { quiet: true });
      const dl = document.getElementById("dp-cap-fonts");
      if (r && r.fonts && dl) for (const f of r.fonts) dl.appendChild(h("option", { value: f.ps }, f.name));
    } catch (e) { fontsLoaded = false; }
  }

  /* ------------------------------------------------------------ mount */
  function mount(el) {
    root = el;
    setupEl = h("div", { class: "cap-setup" });
    prog = progress({ label: "" }); prog.style.display = "none";
    infoEl = h("p", { class: "hint" }, "Select one or more layers with speech in your comp. DPtoolkit listens to what you hear in the comp: only the trimmed parts, at their place in time.");
    const lang = select(Object.keys(CAP().LANGS).map((k) => ({ value: k, label: CAP().LANGS[k] })), S.get("captions.lang"), (v) => S.set("captions.lang", v), { tip: "Spoken language" });
    genBtn = button({ icon: "captions", label: "Generate Captions", kind: "primary", class: "cap-gen", requires: "layer", onClick: generate });
    cancelBtn = button({ label: "Cancel", kind: "ghost", class: "btn-sm", onClick: () => job && job.cancel() });
    cancelBtn.style.display = "none";

    previewHead = h("span", { class: "cap-count" });
    resplitBtn = button({ icon: "refresh", label: "Re-split", kind: "ghost", class: "btn-sm", tip: "Divide all text again with the current Max words, lines and size (keeps your corrections)", onClick: rebuild });
    listEl = h("div", { class: "cap-list" });
    replaceWrap = checkbox("Replace", S.get("captions.replace"), (v) => S.set("captions.replace", v), { tip: "Only captions DPtoolkit made for the same layers are replaced. Your own text layers stay." });
    previewSec = section("Preview", { icon: "list", actions: resplitBtn },
      h("div", { class: "row", style: { marginBottom: "6px" } }, previewHead),
      listEl,
      h("div", { class: "cap-foot" }, replaceWrap, button({ icon: "plus", label: "Add to Timeline", kind: "primary", requires: "comp", onClick: addToTimeline })));
    previewSec.style.display = "none";

    el.append(
      section("Speech engine", { icon: "settings", collapsible: "captions-setup", class: "cap-setup-sec" }, setupEl),
      section("Auto Captions", { icon: "captions" }, infoEl,
        h("div", { class: "row", style: { marginTop: "8px" } }, h("span", { class: "hint" }, "Language"), h("div", { class: "grow" }, lang)),
        h("div", { style: { marginTop: "10px" } }, genBtn),
        h("div", { class: "row", style: { marginTop: "8px" } }, h("div", { class: "grow" }, prog), cancelBtn)),
      previewSec,
      section("Style", { icon: "text", collapsible: "captions-style" }, styleControls()));
    renderSetup();
    L.applyRequirements && L.applyRequirements();
  }

  L.tabs.captions = { mount, onShow: () => { if (!setupJob) renderSetup(); }, _state: () => state, _generate: generate, _add: addToTimeline };
})();
