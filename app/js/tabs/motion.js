/* DPtoolkit — Motion tab: animated titles & subtitles, shake / zoom punch / flash, speed ramps,
   beat markers and one-click reframing to 9:16, 1:1, 4:5 and 16:9. */
(function () {
  "use strict";
  const L = window.DPtoolkit;
  const { h, ico, button, toast, section, slider, segmented, select, checkbox, confirm } = L.ui;
  const S = L.store;
  const call = (name, args, label) => L.host.call(name, args, { label });
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const hexToUnit = (hex) => { const n = parseInt(String(hex).replace("#", ""), 16); return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };
  const unitToHex = (c) => "#" + c.slice(0, 3).map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, "0")).join("").toUpperCase();
  const field = (label, control, o = {}) => h("div", { class: "mo-field" + (o.full ? " full" : ""), style: o.style }, h("label", { class: "hint" }, label), control);
  const comp = () => {
    if (!L.status.connected) throw new Error("After Effects isn’t connected.");
    if (!L.status.comp) throw Object.assign(new Error("Open a composition first."), { code: "NO_COMP" });
    return L.status.comp;
  };
  function show(el, on) { el.style.display = on ? "" : "none"; }

  /* ------------------------------------------------------------ titles */
  function titlesSection() {
    const T = (k) => S.get("titles." + k), setT = (k, v) => S.set("titles." + k, v);
    const text = h("textarea", { class: "input mo-text", rows: "2", placeholder: "Your title", spellcheck: "true" });
    text.value = T("text") || "";
    text.addEventListener("input", () => setT("text", text.value));
    const subHint = h("div", { class: "hint" }, "One line per subtitle — each line gets its own layer, one after another.");
    const style = segmented([
      { label: "Pop", value: "pop" }, { label: "Slide", value: "slide" }, { label: "Fade", value: "fade" },
      { label: "Type", value: "typewriter", tip: "Typewriter: letters appear one by one" }, { label: "Bounce", value: "bounce" }, { label: "Subtitles", value: "subtitle" }
    ], T("style"), (v) => { setT("style", v); sync(); }, { class: "mo-seg" });
    const size = slider({ label: "Size", min: 24, max: 240, step: 2, value: T("size"), format: (v) => v + " px", onChange: (v) => setT("size", v) });
    const color = h("input", { type: "color", class: "mo-color", value: T("color"), tip: "Text colour" });
    color.addEventListener("input", () => setT("color", color.value.toUpperCase()));
    const place = select([{ value: "center", label: "Center" }, { value: "lower", label: "Lower third" }, { value: "bottom", label: "Bottom" }], T("place"), (v) => setT("place", v));
    const dur = slider({ label: "Length", min: 0.5, max: 10, step: 0.5, value: T("duration"), format: (v) => v + " s", onChange: (v) => setT("duration", v) });
    function sync() {
      const sub = T("style") === "subtitle";
      show(subHint, sub);
      text.placeholder = sub ? "First subtitle\nSecond subtitle" : "Your title";
      dur.querySelector(".slider-lbl").textContent = sub ? "Per line" : "Length";
    }
    const add = button({ icon: "plus", label: "Add title", kind: "primary", class: "btn-sm", requires: "comp", tip: "Adds the text at the playhead, above the selected layer", onClick: async () => {
      comp();
      const r = await call("textAdd", { text: text.value, style: T("style"), size: T("size"), color: hexToUnit(T("color")), place: T("place"), duration: T("duration") }, "Adding text");
      toast(r.added > 1 ? `Added ${r.added} subtitles at the playhead.` : "Added the title at the playhead.", { type: "success", duration: 2200 });
    } });
    const update = button({ icon: "refresh", label: "Update selected", class: "btn-sm", requires: "layer", tip: "Apply this text, size and colour to the selected text layers", onClick: async () => {
      const r = await call("textUpdate", { text: text.value, size: T("size"), color: hexToUnit(T("color")) }, "Updating text");
      toast(`Updated ${plural(r.updated, "text layer")}.`, { type: "success", duration: 1800, detail: r.updated > 1 ? "With several layers selected only size and colour change." : undefined });
    } });
    const load = button({ icon: "download", kind: "ghost", class: "btn-sm", requires: "layer", tip: "Load the selected text layer into the panel to edit it", onClick: async () => {
      const r = await call("textRead", {}, "Reading text");
      text.value = r.text; setT("text", r.text);
      if (r.size) { setT("size", Math.round(r.size)); const i = size.querySelector("input"); i.value = Math.round(r.size); i.dispatchEvent(new Event("input")); }
      if (r.color) { const hx = unitToHex(r.color); setT("color", hx); color.value = hx; }
      if (r.style) { setT("style", r.style); style.set(r.style); sync(); }
      text.focus();
    } });
    sync();
    return section("Titles & subtitles", { icon: "title", collapsible: "titles" },
      style, h("div", { style: { height: "8px" } }), text, subHint,
      h("div", { class: "mo-grid", style: { marginTop: "8px" } }, size, dur,
        h("div", { class: "row" }, field("Colour", color), field("Position", place, { style: { flex: 1 } }))),
      h("div", { class: "row wrap", style: { marginTop: "10px" } }, add, update, load));
  }

  /* ------------------------------------------------------------ impact */
  function impactSection() {
    const I = (k) => S.get("impact." + k), setI = (k, v) => S.set("impact." + k, v);
    const strength = slider({ label: "Strength", min: 5, max: 100, value: I("strength"), format: (v) => v + "%", onChange: (v) => setI("strength", v) });
    const length = slider({ label: "Length", min: 0.1, max: 2, step: 0.05, value: I("duration"), format: (v) => (+v).toFixed(2) + " s", onChange: (v) => setI("duration", v) });
    const jitter = slider({ label: "Rhythm", min: 1, max: 4, value: I("jitter"), format: (v) => (v === 1 ? "every frame" : `every ${v} frames`), onChange: (v) => setI("jitter", v) });
    const blur = checkbox("Motion blur", I("blur"), (v) => setI("blur", v), { tip: "Adds motion blur to the movement (Transform effect shutter)" });
    const kind = segmented([{ label: "Shake", value: "shake", icon: "shake" }, { label: "Zoom punch", value: "punch", icon: "punch" }, { label: "Flash", value: "flash", icon: "flash" }], I("kind"), (v) => { setI("kind", v); sync(); }, { class: "mo-seg" });
    function sync() { show(jitter, I("kind") === "shake"); show(blur, I("kind") !== "flash"); }
    sync();
    const go = button({ icon: "plus", label: "Add at playhead", kind: "primary", class: "btn-sm", requires: "comp", onClick: async () => {
      const c = comp();
      const keys = L.fx.impactKeys({ kind: I("kind"), strength: I("strength"), duration: I("duration"), fps: c.fps, width: c.width, height: c.height, speed: I("jitter"), seed: Date.now() % 100000 });
      const r = await call("impactApply", { kind: I("kind"), keys, duration: keys.duration, motionBlur: I("blur") && I("kind") !== "flash" }, "Adding " + I("kind"));
      toast(`Added “${r.layer}” at the playhead.`, { type: "success", duration: 2200, detail: I("kind") === "flash" ? "A white layer in Add mode — change its colour like any solid." : "An adjustment layer: it moves everything below it. Drag it to shorten or move the effect." });
    } });
    return section("Shake & impact", { icon: "shake", collapsible: "impact" },
      kind, h("div", { class: "mo-grid", style: { marginTop: "10px" } }, strength, length, jitter),
      h("div", { class: "row", style: { marginTop: "10px" } }, go, h("span", { class: "grow" }), blur));
  }

  /* ------------------------------------------------------------ speed ramps */
  let twixtor = null;
  function speedSection() {
    const R = (k) => S.get("ramp." + k), setR = (k, v) => S.set("ramp." + k, v);
    const fast = slider({ label: "Fast", min: 110, max: 800, step: 10, value: R("fast"), format: (v) => v + "%", onChange: (v) => setR("fast", v) });
    const slow = slider({ label: "Slow", min: 5, max: 95, value: R("slow"), format: (v) => v + "%", onChange: (v) => setR("slow", v) });
    const ramp = slider({ label: "Ramp", min: 0.1, max: 2, step: 0.05, value: R("ramp"), format: (v) => (+v).toFixed(2) + " s", onChange: (v) => setR("ramp", v) });
    const hold = slider({ label: "Hold", min: 0, max: 3, step: 0.1, value: R("hold"), format: (v) => (+v).toFixed(1) + " s", onChange: (v) => setR("hold", v) });
    const pattern = segmented([{ label: "Velocity", value: "velocity", tip: "Fast → slow at the playhead → fast" }, { label: "Slow down", value: "slowdown", tip: "Normal → slow from the playhead" }, { label: "Speed up", value: "speedup", tip: "Normal → fast from the playhead" }], R("pattern"), (v) => { setR("pattern", v); sync(); }, { class: "mo-seg" });
    function curves() {
      const out = [{ value: "current", label: "Graph editor curve" }];
      for (const g of L.graphs.all()) out.push({ value: g.id, label: g.name });
      return out;
    }
    const curveWrap = h("div", { class: "mo-curve" });
    const preview = h("span", { class: "mo-curve-svg" });
    function curveOf(id) {
      if (id === "current") return S.get("graphs.lastCurve") || S.get("graphs.defaultCurve");
      const g = L.graphs.all().find((x) => x.id === id);
      return g ? g.c : [0.42, 0, 0.58, 1];
    }
    function paintCurve() { preview.innerHTML = `<svg viewBox="0 0 40 24" width="40" height="24"><path d="${L.graphs.Bezier.svgPath(curveOf(R("curve")), 40, 24, 3)}" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>`; }
    function buildCurveSelect() {
      L.ui.clear(curveWrap).append(select(curves(), R("curve"), (v) => { setR("curve", v); paintCurve(); }, { tip: "How the speed changes during the ramp — from your Graphs library" }), preview,
        button({ icon: "graphs", kind: "ghost", class: "btn-sm", tip: "Edit curves in the Graphs tab", onClick: () => L.showTab("graphs") }));
      paintCurve();
    }
    L.bus.on("graphs:changed", buildCurveSelect);
    buildCurveSelect();
    const smoothWrap = h("div");
    function buildSmooth() {
      const opts = [{ value: "none", label: "Off (frame by frame)" }, { value: "pixel", label: "Pixel Motion (After Effects)" }];
      if (twixtor && twixtor.length) opts.push({ value: "twixtor", label: twixtor[0].name });
      if (R("smooth") === "twixtor" && !(twixtor && twixtor.length)) setR("smooth", "pixel");
      L.ui.clear(smoothWrap).append(field("Smooth slow motion", select(opts, R("smooth"), (v) => { setR("smooth", v); syncNote(); }), { full: true }));
      syncNote();
    }
    const note = h("div", { class: "hint", style: { marginTop: "6px" } });
    function syncNote() {
      note.textContent = R("smooth") === "twixtor"
        ? "Twixtor does the retiming: DPtoolkit keyframes Twixtor’s Speed %. The clip keeps its length on the timeline."
        : "Uses Time Remap. The frame under the playhead stays where it is; the clip gets shorter or longer to fit.";
    }
    function sync() {
      const p = R("pattern");
      show(fast, p !== "slowdown"); show(slow, p !== "speedup"); show(hold, p === "velocity");
    }
    sync();
    // the remembered answer must be read before the list is built, or a saved Twixtor choice is lost
    const cached = S.get("ramp.twixtorCache");
    if (cached && Array.isArray(cached.list) && Date.now() - (cached.at || 0) < 14 * 864e5) twixtor = cached.list;
    buildSmooth();
    // Is Twixtor installed? Asking After Effects means reading its list of every effect, which can
    // take a moment with many plug-ins — so it is never asked automatically: only when you open the
    // "Smooth slow motion" choice, once, and the answer is remembered (per After Effects version).
    let detecting = false;
    const cacheKey = () => String(L.aeVersion || (L.status && L.status.ae) || "");
    const detect = async () => {
      if (twixtor || detecting || !L.status.connected) return;
      detecting = true;
      note.textContent = "Looking for Twixtor…";
      try {
        twixtor = (await L.host.call("twixtorInfo", {}, { quiet: true })).effects || [];
        if (twixtor.length) S.set("ramp.twixtorCache", { list: twixtor, at: Date.now(), ae: cacheKey() }); // "not installed" is only kept until the panel reloads
      }
      catch (e) { twixtor = []; }
      finally { detecting = false; }
      buildSmooth();
    };
    smoothWrap.addEventListener("mousedown", () => { if (twixtor === null) detect(); }, true);
    smoothWrap.addEventListener("focusin", () => { if (twixtor === null) detect(); });

    const go = button({ icon: "speed", label: "Apply at playhead", kind: "primary", class: "btn-sm", requires: "layer", onClick: async () => {
      comp();
      const info = await call("motionInfo", {}, "Reading layer");
      if (!info.canRemap && R("smooth") !== "twixtor") throw new Error("Select a video or precomp layer — speed ramps need footage with frames.");
      if (info.playhead < info.inPoint || info.playhead >= info.outPoint) throw new Error("Move the playhead over the clip first: the ramp is centred on the playhead.");
      const o = { pattern: R("pattern"), fast: R("fast") / 100, slow: R("slow") / 100, ramp: R("ramp"), hold: R("hold"), curve: curveOf(R("curve")),
        playhead: info.playhead, fps: info.fps, inPoint: info.inPoint, outPoint: info.outPoint, srcAtPlayhead: info.srcAtPlayhead, srcDuration: info.srcDuration };
      if (R("smooth") === "twixtor") {
        const keys = L.fx.speedKeys(o);
        const r = await call("twixtorApply", { index: info.index, matchName: twixtor[0].matchName, keys }, "Speed ramp");
        toast(`Speed ramp on “${info.name}” with ${r.effect}.`, { type: "success", detail: `${r.keys} keyframes on Speed %` });
        return;
      }
      const r = L.fx.rampKeys(o);
      const res = await call("speedRampApply", { index: info.index, keys: r.keys, inPoint: r.inPoint, outPoint: r.outPoint, smooth: R("smooth") }, "Speed ramp");
      toast(`Speed ramp on “${info.name}”.`, { type: "success", detail: `${res.keys} Time Remap keyframes · ${(res.outPoint - res.inPoint).toFixed(2)} s on the timeline${R("smooth") === "pixel" ? " · Pixel Motion on" : ""}` });
    } });
    return section("Speed ramp", { icon: "speed", collapsible: "ramp" },
      pattern, h("div", { class: "mo-grid", style: { marginTop: "10px" } }, fast, slow, ramp, hold),
      field("Curve", curveWrap, { full: true, style: { marginTop: "8px" } }), h("div", { style: { marginTop: "8px" } }, smoothWrap), note,
      h("div", { class: "row", style: { marginTop: "10px" } }, go));
  }

  /* ------------------------------------------------------------ beat markers */
  function beatSection() {
    const B = (k) => S.get("beats." + k), setB = (k, v) => S.set("beats." + k, v);
    const readout = h("div", { class: "mo-bpm" });
    show(readout, false);
    const sens = slider({ label: "Sensitivity", min: 0, max: 100, value: B("sensitivity"), format: (v) => v + "%", onChange: (v) => setB("sensitivity", v) });
    const mode = segmented([{ label: "Every beat", value: "beats" }, { label: "Every bar", value: "bars", tip: "Every 4th beat, starting on the strongest one" }, { label: "Every hit", value: "hits", tip: "Every drum hit or sharp sound" }], B("mode"), (v) => { setB("mode", v); show(sens, v === "hits"); }, { class: "mo-seg" });
    show(sens, B("mode") === "hits");
    const target = select([{ value: "layer", label: "On the layer" }, { value: "comp", label: "On the composition" }], B("target"), (v) => setB("target", v));
    const clear = checkbox("Replace earlier beat markers", B("clear"), (v) => setB("clear", v));
    const go = button({ icon: "beat", label: "Find beats", kind: "primary", class: "btn-sm", requires: "layer", tip: "Select a music layer first", onClick: async () => {
      comp();
      const info = await call("motionInfo", {}, "Reading layer");
      if (!info.path) throw new Error("Select a music or video layer that comes from a file (not a precomp or solid).");
      if (!info.hasAudio) throw new Error(`“${info.name}” has no audio.`);
      if (info.timeRemap) throw new Error("This layer is time-remapped, so its beats can’t be placed on the timeline. Use the original music layer.");
      if (!L.tools.find("ffmpeg")) {
        if (!(await confirm("FFmpeg is needed", "DPtoolkit reads the music with FFmpeg to find the beats. Install it now? (about 30 MB, verified download)", { ok: "Install FFmpeg" }))) return;
        await L.settings.installTool("ffmpeg");
      }
      L.bus.emit("op:start", "Listening for beats");
      let res;
      try {
        const audio = await L.fx.decodeAudio(info.path);
        await new Promise((r) => setTimeout(r, 30));
        res = L.fx.analyzeBeats(audio.samples, audio.sr, { sensitivity: B("sensitivity") });
      } finally { L.bus.emit("op:end", "Listening for beats"); }
      const m = B("mode");
      const times = L.fx.toCompTimes(m === "bars" ? res.bars : m === "hits" ? res.onsets : res.beats, info);
      if (!times.length) throw new Error("No beats fall inside the visible part of this layer.");
      const r = await call("beatMarkers", { target: B("target"), index: info.index, times, word: m === "bars" ? "Bar" : m === "hits" ? "Hit" : "Beat", clear: B("clear") }, "Adding markers");
      show(readout, true);
      L.ui.clear(readout).append(h("b", null, res.bpm + " BPM"), ` · ${plural(r.added, "marker")} on ${B("target") === "comp" ? "the composition" : "“" + info.name + "”"}`);
      toast(`${res.bpm} BPM — added ${plural(r.added, "marker")}.`, { type: "success", detail: r.removed ? `Replaced ${plural(r.removed, "earlier beat marker")}.` : "Tip: with Snapping on, layers and keyframes snap to the markers." });
    } });
    return section("Beat markers", { icon: "beat", collapsible: "beats" },
      mode, h("div", { style: { marginTop: "10px" } }, sens),
      h("div", { class: "row wrap", style: { marginTop: "8px" } }, target, clear),
      h("div", { class: "row", style: { marginTop: "10px" } }, go, readout));
  }

  /* ------------------------------------------------------------ reframe */
  function reframeSection() {
    const fit = segmented([{ label: "Fill", value: "cover", tip: "Fill the new frame (crops the sides)" }, { label: "Fit", value: "contain", tip: "Show everything (adds empty bars)" }], S.get("reframe.fit"), (v) => S.set("reframe.fit", v));
    const tile = (aspect, label, sub) => {
      const b = h("button", { class: "tile mo-frame", type: "button", "data-requires": "comp", tip: `New ${aspect} comp with this comp inside, ${sub}` },
        h("span", { class: "mo-ratio", style: { aspectRatio: aspect.replace(":", " / ") } }), h("span", null, label), h("span", { class: "mo-sub" }, sub));
      b.addEventListener("click", () => L.ui.action(b, "Reframe", async () => {
        comp();
        const r = await call("reframe", { aspect, fit: S.get("reframe.fit") }, "Reframing");
        toast(`Created “${r.name}” (${r.width}×${r.height}) and opened it.`, { type: "success", detail: "Move the nested layer to choose what stays in frame." });
      }));
      return b;
    };
    return section("Reframe", { icon: "reframe", collapsible: "reframe" },
      h("div", { class: "mo-frames" }, tile("9:16", "9:16", "TikTok · Reels"), tile("1:1", "1:1", "Square"), tile("4:5", "4:5", "Feed"), tile("16:9", "16:9", "YouTube")),
      h("div", { class: "row", style: { marginTop: "10px" } }, fit, h("span", { class: "hint grow" }, "Makes a new comp; the original stays untouched.")));
  }

  /* ------------------------------------------------------------ Sound FX generator */
  const SFX_REVERB = { whoosh: 0.15, swoosh: 0.1, riser: 0.2, reverse: 0.35, swipe: 0.05, pop: 0, click: 0, typing: 0.05, ding: 0.25 };
  function sfxSection() {
    const C = () => L.sfxCore;
    const SND = C().SOUNDS;
    const type = () => S.get("sfx.type") in SND ? S.get("sfx.type") : "whoosh";
    const params = (t = type()) => {
      const all = S.get("sfx.params") || {}, d = SND[t];
      return Object.assign({ length: d.len, pitch: 0, tone: 0, reverb: SFX_REVERB[t] || 0 }, all[t] || {});
    };
    const setParam = (k, v) => { const all = Object.assign({}, S.get("sfx.params") || {}); all[type()] = Object.assign(params(), { [k]: v }); S.set("sfx.params", all); };
    let current = null, renderTimer = 0, raf = 0;
    const opts = () => Object.assign({ type: type(), seed: S.get("sfx.seed") || 1 }, params());
    const build = () => { current = C().render(opts()); draw(); return current; };

    // waveform with the hit marked; click it to listen
    const canvas = h("canvas", { class: "sfx-wave" });
    const draw = (pos) => {
      if (!current) return;
      const dpr = window.devicePixelRatio || 1, w = canvas.clientWidth || 260, hh = canvas.clientHeight || 56;
      if (canvas.width !== Math.round(w * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(hh * dpr); }
      const g = canvas.getContext("2d");
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, hh);
      const cs = getComputedStyle(document.body), accent = cs.getPropertyValue("--accent").trim() || "#ff7a45";
      const pk = C().peaks(current, Math.max(20, Math.round(w)));
      g.fillStyle = accent;
      g.globalAlpha = 0.85;
      for (let x = 0; x < pk.length / 2; x++) { const lo = pk[x * 2], hi = pk[x * 2 + 1]; const y0 = hh / 2 - hi * hh / 2 * 0.95, y1 = hh / 2 - lo * hh / 2 * 0.95; g.fillRect(x, y0, 1, Math.max(1, y1 - y0)); }
      g.globalAlpha = 1;
      const sx = current.sync / current.duration * w;
      g.strokeStyle = cs.getPropertyValue("--text").trim() || "#fff"; g.globalAlpha = 0.55; g.setLineDash([3, 3]);
      g.beginPath(); g.moveTo(sx + 0.5, 0); g.lineTo(sx + 0.5, hh); g.stroke(); g.setLineDash([]); g.globalAlpha = 1;
      if (pos != null) { g.fillStyle = "#fff"; g.fillRect(Math.round(pos * w), 0, 2, hh); }
    };
    const play = () => {
      if (!current) build();
      const pl = L.sfx.preview(current);
      cancelAnimationFrame(raf);
      const tick = () => { const p = L.sfx.position(); draw(p); if (p != null && p < 1) raf = requestAnimationFrame(tick); else draw(); };
      raf = requestAnimationFrame(tick);
      pl.ended.then(() => { cancelAnimationFrame(raf); draw(); });
    };
    canvas.addEventListener("click", () => L.ui.action(null, "Playing", async () => play()));
    const playBtn = button({ icon: "play", kind: "ghost", class: "btn-sm sfx-play", tip: "Listen (or click the waveform)", onClick: play });
    const info = h("div", { class: "hint sfx-info" });
    const syncText = () => {
      const s = SND[type()].syncLabel;
      info.textContent = `${current ? current.duration.toFixed(2) + " s" : ""} · dashed line = the ${s === "start" ? "start" : s}`;
      lineLbl.textContent = s === "end" ? "End on the playhead" : s === "start" ? "Start at the playhead" : "Loudest point on the playhead";
    };
    const refresh = (andPlay) => { clearTimeout(renderTimer); renderTimer = setTimeout(() => { build(); syncText(); if (andPlay) play(); }, andPlay ? 0 : 90); };

    // sound types, in two groups
    const typeBtns = [];
    const group = (g) => h("div", { class: "seg mo-seg sfx-types" }, ...Object.keys(SND).filter((k) => SND[k].group === g).map((k) => {
      const b = h("button", { class: "seg-btn" + (k === type() ? " on" : ""), type: "button" }, h("span", null, SND[k].label));
      b.addEventListener("click", () => { S.set("sfx.type", k); typeBtns.forEach(([kk, bb]) => bb.classList.toggle("on", kk === k)); renderControls(); refresh(true); });
      typeBtns.push([k, b]);
      return b;
    }));
    const groups = h("div", { class: "sfx-groups" }, h("div", { class: "sfx-glabel" }, "Transitions"), group("transition"), h("div", { class: "sfx-glabel" }, "UI & Text"), group("ui"));
    groups.querySelectorAll(".seg").forEach((s) => L.ui.watchRows && L.ui.watchRows(s));

    // controls for the chosen type
    const controls = h("div", { class: "sfx-controls" });
    const renderControls = () => {
      L.ui.clear(controls);
      const d = SND[type()], p = params();
      const sl = (label, key, min, max, step, fmt) => slider({ label, min, max, step, value: p[key], format: fmt, onInput: (v) => { setParam(key, v); refresh(false); }, onChange: (v) => setParam(key, v) });
      controls.append(
        sl("Length", "length", d.min, d.max, d.max > 3 ? 0.1 : 0.01, (v) => v.toFixed(d.max > 3 ? 1 : 2) + " s"),
        sl("Pitch", "pitch", -12, 12, 1, (v) => (v > 0 ? "+" : "") + v + " st"),
        sl("Tone", "tone", -1, 1, 0.05, (v) => v < -0.15 ? "Dark" : v > 0.15 ? "Bright" : "Neutral"),
        sl("Space", "reverb", 0, 1, 0.05, (v) => v ? Math.round(v * 100) + "%" : "Dry"));
    };
    const lineUp = checkbox("Loudest point on the playhead", S.get("sfx.lineUp") !== false, (v) => S.set("sfx.lineUp", v), { tip: "Places the sound so its hit lines up with the playhead — e.g. a riser ends exactly on your cut" });
    const lineLbl = lineUp.lastElementChild;
    const reroll = button({ icon: "refresh", label: "New variation", class: "btn-sm", tip: "Same settings, a slightly different sound", onClick: () => { S.set("sfx.seed", ((S.get("sfx.seed") || 1) * 1103515245 + 12345) % 2147483647); refresh(true); } });
    const add = button({ icon: "plus", label: "Add to comp", kind: "primary", requires: "comp", tip: "Saves the sound as a WAV and puts it in your comp at the playhead", onClick: async () => {
      if (!current) build();
      const o = Object.assign(opts(), { lineUp: S.get("sfx.lineUp") !== false });
      const r = await L.sfx.addToComp(current, o);
      toast(r.placed ? `Added “${r.item}”.` : `Imported “${r.item}”.`, { type: "success", detail: o.lineUp && current.sync ? `Starts ${current.sync.toFixed(2)} s before the playhead, so the hit lands on it.` : null });
    } });
    const save = button({ icon: "download", label: "Save WAV", class: "btn-sm", onClick: () => {
      if (!current) build();
      const f = L.sfx.save(current, opts());
      toast(`Saved “${L.node.path.basename(f)}”.`, { type: "success", action: { label: "Show in Finder", fn: () => L.revealPath(f) } });
    } });
    const more = button({ icon: "more", kind: "ghost", class: "btn-sm", tip: "More", onClick: () => L.ui.menu(more, [
      { label: "Open sounds folder", icon: "reveal", fn: () => { L.fsx.ensureDir(L.sfx.folder()); L.openPath(L.sfx.folder()); } },
      { label: "Change folder…", icon: "folder", fn: () => { const d = L.dialogs.openFolder("Where should sounds be saved?", L.sfx.folder()); if (d) { S.set("sfx.folder", d); toast("Sounds will be saved in " + d, { type: "success" }); } } },
      { label: "Reset this sound", icon: "refresh", fn: () => { const all = Object.assign({}, S.get("sfx.params") || {}); delete all[type()]; S.set("sfx.params", all); renderControls(); refresh(true); } }
    ]) });
    renderControls();
    const sec = section("Sound FX", { icon: "music", collapsible: "sfx" },
      h("p", { class: "hint" }, "Original sounds, made right here — free to use anywhere."),
      groups,
      h("div", { class: "sfx-wave-row" }, playBtn, canvas),
      info,
      controls,
      h("div", { class: "row", style: { marginTop: "6px" } }, lineUp),
      h("div", { class: "row sfx-actions" }, add, save, reroll, more));
    // draw once it's visible (sizes known), and redraw when the panel is resized
    if (window.ResizeObserver) new ResizeObserver(() => { if (!current) { build(); syncText(); } else draw(); }).observe(canvas);
    else setTimeout(() => { build(); syncText(); }, 0);
    return sec;
  }

  /* ------------------------------------------------------------ copy keyframes */
  function keyframesSection() {
    const K = (k) => S.get("kf." + k), setK = (k, v) => S.set("kf." + k, v);
    const statusEl = h("div", { class: "hint" });
    const syncStatus = () => {
      const c = K("clip");
      statusEl.textContent = c && c.count
        ? `${plural(c.count, "keyframe")} copied${c.props && c.props.length > 1 ? ` on ${c.props.length} properties` : ""} — pick a clip and paste.`
        : "Select keyframes in the timeline, then Copy.";
    };
    const mode = segmented([
      { label: "Fit to clip", value: "fit", tip: "Stretch the animation to the whole clip" },
      { label: "At start", value: "start", tip: "Keep the original timing, start at the clip’s in point" },
      { label: "Playhead", value: "playhead", tip: "Keep the original timing, start at the playhead" }
    ], K("mode") || "fit", (v) => setK("mode", v), { class: "mo-seg" });
    const copy = button({ icon: "copy", label: "Copy keyframes", class: "btn-sm", requires: "keys", tip: "Copy the selected keyframes", onClick: async () => {
      const r = await call("keysCopy", {}, "Copying keyframes");
      setK("clip", r);
      syncStatus();
      toast(`Copied ${plural(r.count, "keyframe")}.`, { type: "success", duration: 1800, detail: r.skipped ? `${r.skipped} property type${r.skipped === 1 ? "" : "s"} couldn’t be copied.` : undefined });
    } });
    const paste = button({ icon: "paste", label: "Paste on clip", kind: "primary", class: "btn-sm", requires: "layer", tip: "Paste the copied keyframes onto the selected clip", onClick: async () => {
      const data = K("clip");
      if (!data || !data.count) { toast("Copy some keyframes first.", { type: "warning" }); return; }
      const r = await call("keysPaste", { data, mode: K("mode") || "fit" }, "Pasting keyframes");
      const stretched = r.mode === "fit" && r.scale && Math.abs(r.scale - 1) > 0.01;
      const bits = [];
      if (r.added && r.added.length) bits.push(`Added ${r.added.join(", ")}.`);
      if (r.remap) bits.push("Turned on Time Remapping.");
      if (r.missing) bits.push(`${r.missing} propert${r.missing === 1 ? "y was" : "ies were"} skipped (not on this clip${r.missed && r.missed.length ? ": " + r.missed.slice(0, 3).join(", ") : ""}).`);
      if (stretched) bits.push(`Stretched ${r.scale}× to fit the clip.`);
      toast(`Pasted onto “${r.layer}”.`, { type: "success", duration: 2200, detail: bits.join(" ") || undefined });
    } });
    syncStatus();
    return section("Copy keyframes", { icon: "motion", collapsible: "keyframes" },
      h("p", { class: "hint" }, "Copy the selected keyframes, then paste them onto another clip — the timing adapts to that clip."),
      statusEl,
      h("div", { class: "row", style: { marginTop: "6px" } }, mode),
      h("div", { class: "row", style: { marginTop: "6px" } }, copy, paste));
  }

  L.tabs.motion = {
    mount(el) {
      el.append(titlesSection(), impactSection(), speedSection(), keyframesSection(), beatSection(), reframeSection(), sfxSection());
      L.applyRequirements && L.applyRequirements();
    }
  };
})();
