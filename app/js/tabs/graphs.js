/* DPtoolkit — Graphs tab: interactive bezier editor + graph preset library applied to real AE keyframes. */
(function () {
  "use strict";
  const L = window.DPtoolkit;
  const { h, ico, button, toast, dialog, prompt, menu, toggle, confirm } = L.ui;
  const B = () => L.graphs.Bezier;
  const NS = "http://www.w3.org/2000/svg";
  const W = 320, H = 250, PX = 26, PY = 20;

  let curve = (L.store.get("graphs.lastCurve") || L.store.get("graphs.defaultCurve") || [0.25, 0.1, 0.25, 1]).slice();
  let range = [-0.2, 1.2];
  let svg, pathEl, glowEl, arm1, arm2, h1, h2, hit1, hit2, readout, inputs = [], scrub, ball, preview, previewOn, activeId = null, libEl, cat = L.store.get("graphs.category") || "all";

  const s = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
  const X = (x) => PX + x * (W - 2 * PX);
  const Y = (y) => H - PY - ((y - range[0]) / (range[1] - range[0])) * (H - 2 * PY);
  const invX = (px) => (px - PX) / (W - 2 * PX);
  const invY = (py) => range[0] + ((H - PY - py) / (H - 2 * PY)) * (range[1] - range[0]);

  function fitRange() {
    const lo = Math.min(-0.2, curve[1] - 0.12, curve[3] - 0.12), hi = Math.max(1.2, curve[1] + 0.12, curve[3] + 0.12);
    range = [lo, hi];
  }

  /* ------------------------------------------------------------ editor drawing */
  function drawGrid(g) {
    while (g.firstChild) g.removeChild(g.firstChild);
    for (let i = 0; i <= 8; i++) { const x = X(i / 8); g.appendChild(s("line", { x1: x, x2: x, y1: PY - 6, y2: H - PY + 6, class: i % 4 === 0 ? "major" : "" })); }
    const step = 0.25;
    for (let v = Math.ceil(range[0] / step) * step; v <= range[1] + 1e-9; v += step) {
      const y = Y(v);
      g.appendChild(s("line", { x1: PX - 6, x2: W - PX + 6, y1: y, y2: y, class: Math.abs(v) < 1e-9 || Math.abs(v - 1) < 1e-9 ? "major" : "" }));
    }
    g.appendChild(s("rect", { x: X(0), y: Y(1), width: X(1) - X(0), height: Y(0) - Y(1), class: "unit" }));
    g.appendChild(s("line", { x1: X(0), y1: Y(0), x2: X(1), y2: Y(1), class: "diag" }));
    const t1 = s("text", { x: X(0) - 4, y: Y(0) + 12, class: "label", "text-anchor": "end" }); t1.textContent = "0";
    const t2 = s("text", { x: X(1) + 4, y: Y(1) - 4, class: "label" }); t2.textContent = "1";
    g.appendChild(t1); g.appendChild(t2);
  }

  let gridG;
  function draw(updateInputs = true) {
    const [x1, y1, x2, y2] = curve;
    const d = `M${X(0)},${Y(0)} C${X(x1)},${Y(y1)} ${X(x2)},${Y(y2)} ${X(1)},${Y(1)}`;
    pathEl.setAttribute("d", d); glowEl.setAttribute("d", d);
    arm1.setAttribute("x1", X(0)); arm1.setAttribute("y1", Y(0)); arm1.setAttribute("x2", X(x1)); arm1.setAttribute("y2", Y(y1));
    arm2.setAttribute("x1", X(1)); arm2.setAttribute("y1", Y(1)); arm2.setAttribute("x2", X(x2)); arm2.setAttribute("y2", Y(y2));
    for (const [c, hh] of [[h1, [x1, y1]], [hit1, [x1, y1]], [h2, [x2, y2]], [hit2, [x2, y2]]]) { c.setAttribute("cx", X(hh[0])); c.setAttribute("cy", Y(hh[1])); }
    svg.querySelector(".ep0").setAttribute("cx", X(0)); svg.querySelector(".ep0").setAttribute("cy", Y(0));
    svg.querySelector(".ep1").setAttribute("cx", X(1)); svg.querySelector(".ep1").setAttribute("cy", Y(1));
    readout.textContent = B().round(curve).map((v) => v.toFixed(2)).join(", ");
    if (updateInputs) inputs.forEach((inp, i) => { if (document.activeElement !== inp) inp.value = (+curve[i].toFixed(3)).toString(); });
    L.store.set("graphs.lastCurve", B().round(curve));
    markActive();
  }

  function setCurve(c, id) {
    curve = [+c[0], +c[1], +c[2], +c[3]];
    activeId = id || null;
    try { fitRange(); drawGrid(gridG); draw(); }
    catch (e) { L.log.error("graph redraw failed", e); toast("The graph couldn\u2019t redraw: " + e.message, { type: "error" }); }
  }

  function svgPoint(e) {
    const pt = svg.createSVGPoint();
    pt.x = e.clientX; pt.y = e.clientY;
    return pt.matrixTransform(svg.getScreenCTM().inverse());
  }

  /* Mouse-based dragging on the whole document: works in After Effects' embedded browser, where
     pointer capture on SVG elements is unreliable. */
  function svgCoords(e) {
    const ctm = svg.getScreenCTM && svg.getScreenCTM();
    if (ctm) { const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY; return pt.matrixTransform(ctm.inverse()); }
    const r = svg.getBoundingClientRect();
    return { x: (e.clientX - r.left) * W / r.width, y: (e.clientY - r.top) * H / r.height };
  }
  function bindDrag(hitEl, handleEl, idx) {
    const start = (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      e.preventDefault(); e.stopPropagation();
      handleEl.classList.add("drag");
      document.body.classList.add("dragging");
      activeId = null;
      const move = (ev) => {
        try {
          const p = svgCoords(ev);
          let x = Math.max(0, Math.min(1, invX(p.x))), y = Math.max(-1.5, Math.min(2.5, invY(p.y)));
          if (ev.shiftKey) { x = Math.round(x * 20) / 20; y = Math.round(y * 20) / 20; }
          curve[idx] = x; curve[idx + 1] = y;
          draw();
        } catch (err) { L.log.error("graph drag", err); }
      };
      const up = () => {
        document.removeEventListener("mousemove", move, true);
        document.removeEventListener("mouseup", up, true);
        window.removeEventListener("blur", up);
        handleEl.classList.remove("drag");
        document.body.classList.remove("dragging");
        try { fitRange(); drawGrid(gridG); draw(); } catch (err) { L.log.error("graph redraw", err); }
      };
      document.addEventListener("mousemove", move, true);
      document.addEventListener("mouseup", up, true);
      window.addEventListener("blur", up);
    };
    hitEl.addEventListener("mousedown", start);
    handleEl.addEventListener("mousedown", start);
    hitEl.addEventListener("dblclick", () => { const d = idx === 0 ? [0.25, 0.1] : [0.25, 1]; curve[idx] = d[0]; curve[idx + 1] = d[1]; draw(); });
  }

  /* ------------------------------------------------------------ preview animation */
  /* The preview only runs while you can see it: Graphs tab open, panel in use, window visible.
     (It used to keep running forever after a visit, forcing a full layout every frame on every
     tab — that made the heavy Edit tab lag.) It moves the dots with transforms, so a frame costs
     no layout at all. */
  let raf = null, t0 = 0, trackW = 0, dotEl = null, ghostEl = null;
  const previewVisible = () => previewOn && L.currentTab && L.currentTab() === "graphs" && !document.hidden && (!L.activity || L.activity.active());
  function startPreview() { if (!raf && previewVisible()) { t0 = 0; raf = requestAnimationFrame(tick); } }
  function tick(now) {
    if (!previewVisible()) { raf = null; return; }
    if (!t0) t0 = now;
    const DUR = 1300, HOLD = 450, cycle = DUR + HOLD;
    const t = ((now - t0) % cycle) / DUR;
    const x = Math.min(1, t);
    const y = B().yAt(curve, x);
    if (!dotEl) { dotEl = preview.querySelector(".dot:not(.ghost)"); ghostEl = preview.querySelector(".ghost"); }
    if (!trackW) trackW = preview.querySelector(".track").offsetWidth; // measured once, then kept up to date by a ResizeObserver
    dotEl.style.transform = `translateX(${(y * trackW).toFixed(1)}px)`;
    ghostEl.style.transform = `translateX(${(x * trackW).toFixed(1)}px)`;
    scrub.setAttribute("x1", X(x)); scrub.setAttribute("x2", X(x)); scrub.setAttribute("y1", PY - 6); scrub.setAttribute("y2", H - PY + 6);
    ball.setAttribute("cx", X(x)); ball.setAttribute("cy", Y(y));
    raf = requestAnimationFrame(tick);
  }
  function setPreview(on) {
    previewOn = on;
    L.store.set("graphs.preview", on);
    preview.style.display = on ? "" : "none";
    scrub.style.display = ball.style.display = on ? "" : "none";
    if (on) startPreview();
  }

  /* ------------------------------------------------------------ AE actions */
  async function applyCurve(c, label) {
    let r = await L.host.call("graphApply", { x1: c[0], y1: c[1], x2: c[2], y2: c[3] }, { label: "Applying graph" });
    if (r.needsDecision) {
      const list = h("ul", { class: "md", style: { margin: "4px 0 8px", paddingLeft: "16px" } }, r.problems.slice(0, 5).map((p) => h("li", null, p)));
      const ok = r.problems.length < r.total;
      const go = await dialog({ title: "Can’t represent this curve exactly", icon: "warning", class: "wide",
        body: h("div", null, h("p", null, `${r.problems.length} of ${r.total} selected segment${r.total > 1 ? "s" : ""} can’t use this curve exactly in After Effects:`), list,
          h("p", { class: "muted" }, ok ? "DPtoolkit won’t approximate them. You can apply the curve to the other segments only." : "Nothing was changed.")),
        actions: ok ? [{ label: "Cancel", value: false }, { label: "Apply to the others", primary: true, value: true }] : [{ label: "OK", primary: true, value: false }] });
      if (!go) return;
      r = await L.host.call("graphApply", { x1: c[0], y1: c[1], x2: c[2], y2: c[3], skipUnrepresentable: true }, { label: "Applying graph" });
    }
    toast(`${label ? "“" + label + "”" : "Curve"} applied to ${r.applied} segment${r.applied === 1 ? "" : "s"}.`, { type: "success", detail: [r.skipped ? `${r.skipped} skipped` : "", ...(r.notes || [])].filter(Boolean).join(" · ") || undefined });
  }

  async function readSelected() {
    const r = await L.host.call("graphRead", {}, { label: "Reading graph" });
    setCurve([r.x1, r.y1, r.x2, r.y2]);
    toast(`Read from ${r.property}.`, { type: "success", detail: [(r.segments > 1 ? `First of ${r.segments} selected segments` : ""), ...(r.notes || [])].filter(Boolean).join(" · ") || undefined });
  }

  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return; } catch (e) {}
    if (L.isMac) { const p = L.node.cp.spawn("/usr/bin/pbcopy"); p.stdin.end(text); }
  }
  async function pasteText() {
    try { const t = await navigator.clipboard.readText(); if (t) return t; } catch (e) {}
    if (L.isMac) return (await L.run("/usr/bin/pbpaste", [])).stdout;
    return "";
  }

  async function saveCurve() {
    const cats = L.graphs.categories().filter((c) => !["Basic", "Expressive", "Elastic"].includes(c));
    if (!cats.includes("Custom")) cats.unshift("Custom");
    const name = h("input", { class: "input", placeholder: "My curve", spellcheck: "false" });
    let category = cats[0];
    const newCat = h("input", { class: "input", placeholder: "or a new category", spellcheck: "false" });
    const body = h("div", { class: "field", style: { gap: "10px" } }, h("div", { class: "field" }, h("label", null, "Name"), name),
      h("div", { class: "field" }, h("label", null, "Category"), L.ui.select(cats.map((c) => ({ value: c, label: c })), category, (v) => { category = v; }), newCat));
    const ok = await dialog({ title: "Save graph", icon: "save", body, actions: [{ label: "Cancel", value: false }, { label: "Save", primary: true, value: true }] });
    if (!ok) return;
    const it = L.graphs.add(name.value.trim() || "Custom curve", curve, newCat.value.trim() || category);
    activeId = it.id;
    cat = it.category; L.store.set("graphs.category", cat);
    renderLib();
    toast(`Saved “${it.name}”.`, { type: "success" });
  }

  /* ------------------------------------------------------------ library */
  function thumb(c) {
    const w = 84, hh = 52;
    return `<svg viewBox="0 0 ${w} ${hh}"><path class="b" d="M4,${hh - 4} L${w - 4},4"/><path class="c" d="${B().svgPath(c, w, hh, 5)}"/></svg>`;
  }
  function markActive() {
    if (!libEl) return;
    libEl.querySelectorAll(".gcard").forEach((el) => el.classList.toggle("on", el.dataset.id === activeId || (!activeId && el.dataset.c === B().round(curve).join(","))));
  }
  function cardMenu(g, at) {
    menu(at, [
      { label: "Apply to selected keyframes", icon: "wand", fn: () => applyCurve(g.c, g.name), disabled: L.status.selectedKeys < 2 },
      { label: "Load into editor", icon: "graphs", fn: () => setCurve(g.c, g.id) },
      { label: g.fav ? "Remove from favorites" : "Add to favorites", icon: g.fav ? "starFilled" : "star", fn: () => { L.graphs.toggleFav(g.id); renderLib(); } },
      { label: "Copy values", icon: "copy", fn: () => copyText(B().css(g.c)).then(() => toast("Copied " + B().css(g.c), { type: "success", duration: 1600 })) },
      { divider: true },
      g.builtin ? { label: "Save a copy…", icon: "duplicate", fn: () => { setCurve(g.c); return saveCurve(); } } : null,
      !g.builtin ? { label: "Rename…", icon: "rename", fn: async () => { const n = await prompt("Rename graph", { value: g.name }); if (n) { L.graphs.update(g.id, { name: n }); renderLib(); } } } : null,
      !g.builtin ? { label: "Change category…", icon: "folder", fn: async () => { const n = await prompt("Category", { value: g.category, hint: "Type an existing or a new category name." }); if (n) { L.graphs.update(g.id, { category: n }); renderLib(); } } } : null,
      !g.builtin ? { label: "Replace with editor curve", icon: "save", fn: () => { L.graphs.update(g.id, { c: B().round(curve) }); renderLib(); } } : null,
      !g.builtin ? { divider: true } : null,
      !g.builtin ? { label: "Delete", icon: "trash", danger: true, fn: async () => { if (await confirm("Delete graph?", `“${g.name}” will be removed.`, { danger: true, ok: "Delete" })) { L.graphs.remove(g.id); renderLib(); } } } : null
    ]);
  }

  let chipsEl;
  function renderLib() {
    if (!libEl) return;
    L.ui.clear(chipsEl);
    const cats = ["all", "fav", ...L.graphs.categories()];
    if (!cats.includes(cat)) cat = "all";
    for (const c of cats) {
      const chip = h("button", { class: "chip" + (c === cat ? " on" : ""), type: "button" }, c === "fav" ? ico("star", 12) : null, c === "all" ? "All" : c === "fav" ? "Favorites" : c);
      chip.addEventListener("click", () => { cat = c; L.store.set("graphs.category", c); renderLib(); });
      chipsEl.appendChild(chip);
    }
    const list = L.graphs.all().filter((g) => cat === "all" || (cat === "fav" ? g.fav : g.category === cat));
    L.ui.clear(libEl);
    if (!list.length) { libEl.appendChild(h("div", { class: "hint", style: { gridColumn: "1/-1", padding: "8px 2px" } }, cat === "fav" ? "Right-click a graph → Add to favorites." : "No graphs here yet. Shape a curve above and press Save.")); return; }
    for (const g of list) {
      const el = h("div", { class: "gcard", tabindex: "0", role: "button", tip: `${g.name} — ${B().css(g.c)}. Click to ${L.status.selectedKeys >= 2 ? "apply to the selected keyframes" : "load (select keyframes to apply)"}`, dataset: { id: g.id, c: B().round(g.c).join(",") }, html: thumb(g.c) },
        h("div", { class: "gname" }, g.name), g.fav ? h("span", { class: "gfav" }, ico("starFilled", 10)) : null);
      el.addEventListener("click", () => {
        setCurve(g.c, g.id);
        L.log.info("graph preset selected", g.name);
        if (L.status.selectedKeys >= 2) L.ui.action(el, "Applying graph", () => applyCurve(g.c, g.name));
        else if (L.status.connected) toast("Loaded into the editor. Select two or more keyframes to apply it.", { type: "info", duration: 2200 });
      });
      el.addEventListener("contextmenu", (e) => { e.preventDefault(); cardMenu(g, { x: e.clientX, y: e.clientY }); });
      libEl.appendChild(el);
    }
    markActive();
  }

  /* ------------------------------------------------------------ mount */
  function mount(el) {
    svg = s("svg", { viewBox: `0 0 ${W} ${H}`, class: "graph-svg" });
    gridG = s("g", { class: "grid" });
    scrub = s("line", { class: "scrub" });
    arm1 = s("line", { class: "arm" }); arm2 = s("line", { class: "arm" });
    pathEl = s("path", { class: "curve" }); glowEl = s("path", { class: "curve-glow" });
    ball = s("circle", { r: 4, class: "ball" });
    h1 = s("circle", { r: 6.5, class: "handle" }); h2 = s("circle", { r: 6.5, class: "handle" });
    hit1 = s("circle", { r: 16, class: "hit" }); hit2 = s("circle", { r: 16, class: "hit" });
    svg.append(gridG, scrub, arm1, arm2, glowEl, pathEl, s("circle", { r: 3.5, class: "endpoint ep0" }), s("circle", { r: 3.5, class: "endpoint ep1" }), ball, h1, h2, hit1, hit2);
    bindDrag(hit1, h1, 0); bindDrag(hit2, h2, 2);
    readout = h("div", { class: "graph-readout" });
    const box = h("div", { class: "graph-box" }, svg, readout);

    const labels = ["x1", "y1", "x2", "y2"];
    inputs = labels.map((l, i) => {
      const inp = h("input", { class: "input", type: "number", step: "0.01", min: i % 2 === 0 ? "0" : "-2", max: i % 2 === 0 ? "1" : "3" });
      inp.addEventListener("input", () => { const v = parseFloat(inp.value); if (!isFinite(v)) return; curve[i] = i % 2 === 0 ? Math.max(0, Math.min(1, v)) : Math.max(-2, Math.min(3, v)); activeId = null; draw(false); });
      inp.addEventListener("change", () => { fitRange(); drawGrid(gridG); draw(); });
      return inp;
    });
    const nums = h("div", { class: "graph-inputs" }, inputs.map((inp, i) => h("label", { class: "num", tip: ["Outgoing handle: time (0–1)", "Outgoing handle: value", "Incoming handle: time (0–1)", "Incoming handle: value"][i] }, h("span", null, labels[i]), inp)));

    preview = h("div", { class: "ease-preview", tip: "Accent dot: your curve. Grey dot: linear for comparison." }, h("div", { class: "track" }), h("div", { class: "dot ghost" }), h("div", { class: "dot" }));
    if (window.ResizeObserver) new ResizeObserver(() => { trackW = 0; }).observe(preview);
    const previewToggle = toggle(L.store.get("graphs.preview"), setPreview, { tip: "Animated preview" });

    const tools = h("div", { class: "graph-tools" },
      button({ icon: "reset", kind: "ghost", class: "btn-sm", tip: "Reset to the default curve", onClick: () => setCurve(L.store.get("graphs.defaultCurve")) }),
      button({ icon: "reverse", kind: "ghost", class: "btn-sm", tip: "Reverse (ease in ↔ ease out)", onClick: () => setCurve(B().reverse(curve)) }),
      button({ icon: "mirror", kind: "ghost", class: "btn-sm", tip: "Mirror (make symmetric from the outgoing handle)", onClick: () => setCurve(B().mirror(curve)) }),
      button({ icon: "copy", kind: "ghost", class: "btn-sm", tip: "Copy curve", onClick: async () => { await copyText(B().css(curve)); toast("Copied " + B().css(curve), { type: "success", duration: 1600 }); } }),
      button({ icon: "paste", kind: "ghost", class: "btn-sm", tip: "Paste curve (cubic-bezier or four numbers)", onClick: async () => { const c = B().parse(await pasteText()); if (!c) throw new Error("The clipboard doesn’t contain a curve like cubic-bezier(0.4, 0, 0.2, 1)."); setCurve(c); } }),
      button({ icon: "save", kind: "ghost", class: "btn-sm", tip: "Save to your graph library", onClick: saveCurve }),
      h("span", { class: "grow" }),
      h("span", { class: "hint", style: { alignSelf: "center" } }, "Preview"), previewToggle);

    const applyBtn = button({ icon: "wand", label: "Apply to keyframes", kind: "primary", class: "grow", tip: "Apply this curve to the selected keyframes in After Effects", requires: "keys", onClick: () => applyCurve(curve, null) });
    const readBtn = button({ icon: "eyedropper", label: "Read selected", tip: "Read the easing of the selected keyframes into the editor", requires: "keys", onClick: readSelected });

    const editor = L.ui.section("Graph editor", { icon: "graphs" }, box, nums, tools, preview, h("div", { class: "row", style: { marginTop: "10px" } }, applyBtn, readBtn),
      h("div", { class: "hint", style: { marginTop: "8px" } }, "Drag the handles (⇧ to snap). Select two or more keyframes in the timeline, then apply. Easing only — keyframe times and values never change."));

    chipsEl = h("div", { class: "chips" });
    libEl = h("div", { class: "graph-lib" });
    const libMenuBtn = button({ icon: "more", kind: "ghost", class: "btn-sm", tip: "Import or export graphs", onClick: () => menu(libMenuBtn, [
      { label: "Import graph library…", icon: "upload", fn: () => { const f = L.dialogs.openFiles({ multiple: false, title: "Import graphs", types: ["json"] })[0]; if (f) { const r = L.graphs.importFrom(f); renderLib(); toast(`Imported ${r.added} graphs.`, { type: "success" }); } } },
      { label: "Export graph library…", icon: "download", fn: () => { const d = L.dialogs.saveFile({ title: "Export graphs", name: "DPtoolkit Graphs.json", types: ["json"] }); if (d) { const r = L.graphs.exportTo(/\.json$/i.test(d) ? d : d + ".json"); toast(`Exported ${r.count} custom graphs.`, { type: "success", action: { label: "Show in Finder", fn: () => L.revealPath(r.file) } }); } } }]) });
    const library = L.ui.section("Graph presets", { icon: "presets", actions: [libMenuBtn] }, chipsEl, libEl);

    el.append(editor, library);
    fitRange(); drawGrid(gridG); draw();
    setPreview(L.store.get("graphs.preview"));
    renderLib();
    L.bus.on("graphs:changed", renderLib);
    let lastKeys = -1;
    L.bus.on("status", (st) => { const k = st.selectedKeys >= 2; if (k !== lastKeys) { lastKeys = k; libEl.querySelectorAll(".gcard").forEach((c) => c.classList.toggle("can-apply", k)); } });
  }

  L.bus.on("activity", (on) => { if (on) startPreview(); });
  document.addEventListener("visibilitychange", startPreview);
  L.tabs.graphs = { mount, onShow() { startPreview(); }, setCurve, applyCurve };
})();
