/* DPtoolkit — bezier maths + graph library (built-in and custom easing curves). */
(function (root) {
  "use strict";

  /* ------------------------------------------------------------ bezier maths */
  const Bezier = {
    /** Point on a cubic-bezier(x1,y1,x2,y2) easing curve at parameter t. */
    point(c, t) {
      const u = 1 - t;
      return { x: 3 * u * u * t * c[0] + 3 * u * t * t * c[2] + t * t * t, y: 3 * u * u * t * c[1] + 3 * u * t * t * c[3] + t * t * t };
    },
    /** y for a given x (progress over time), solved with Newton + bisection. */
    yAt(c, x) {
      if (x <= 0) return 0;
      if (x >= 1) return 1;
      let t = x;
      for (let i = 0; i < 8; i++) {
        const u = 1 - t;
        const fx = 3 * u * u * t * c[0] + 3 * u * t * t * c[2] + t * t * t - x;
        const dx = 3 * u * u * c[0] + 6 * u * t * (c[2] - c[0]) + 3 * t * t * (1 - c[2]);
        if (Math.abs(fx) < 1e-7) break;
        if (Math.abs(dx) < 1e-6) break;
        t -= fx / dx;
      }
      if (t < 0 || t > 1 || Math.abs(Bezier.point(c, t).x - x) > 1e-5) {
        let lo = 0, hi = 1;
        for (let i = 0; i < 40; i++) { t = (lo + hi) / 2; if (Bezier.point(c, t).x < x) lo = t; else hi = t; }
      }
      return Bezier.point(c, t).y;
    },
    reverse(c) { return [1 - c[2], 1 - c[3], 1 - c[0], 1 - c[1]]; },
    mirror(c) { return [c[0], c[1], 1 - c[0], 1 - c[1]]; },
    round(c) { return c.map((v) => Math.round(v * 1000) / 1000); },
    css(c) { return `cubic-bezier(${Bezier.round(c).join(", ")})`; },
    /** Parse "cubic-bezier(a,b,c,d)" or "a, b, c, d". */
    parse(s) {
      const m = String(s).match(/-?\d*\.?\d+(?:e-?\d+)?/gi);
      if (!m || m.length < 4) return null;
      const c = m.slice(0, 4).map(Number);
      if (c.some((v) => !isFinite(v)) || c[0] < 0 || c[0] > 1 || c[2] < 0 || c[2] > 1) return null;
      return c;
    },
    /** SVG path for a thumbnail of size w×h with padding (y range auto-expands for overshoot). */
    svgPath(c, w, h, pad = 4) {
      const lo = Math.min(0, c[1], c[3]), hi = Math.max(1, c[1], c[3]);
      const sx = (x) => pad + x * (w - 2 * pad);
      const sy = (y) => h - pad - ((y - lo) / (hi - lo)) * (h - 2 * pad);
      return `M${sx(0).toFixed(2)},${sy(0).toFixed(2)} C${sx(c[0]).toFixed(2)},${sy(c[1]).toFixed(2)} ${sx(c[2]).toFixed(2)},${sy(c[3]).toFixed(2)} ${sx(1).toFixed(2)},${sy(1).toFixed(2)}`;
    }
  };

  const BUILTIN = [
    { id: "b-linear", name: "Linear", c: [0, 0, 1, 1], category: "Basic" },
    { id: "b-smooth", name: "Smooth", c: [0.25, 0.1, 0.25, 1], category: "Basic" },
    { id: "b-in", name: "Ease In", c: [0.42, 0, 1, 1], category: "Basic" },
    { id: "b-out", name: "Ease Out", c: [0, 0, 0.58, 1], category: "Basic" },
    { id: "b-inout", name: "Ease In Out", c: [0.42, 0, 0.58, 1], category: "Basic" },
    { id: "b-soft", name: "Soft", c: [0.45, 0.05, 0.55, 0.95], category: "Basic" },
    { id: "b-sharp", name: "Sharp", c: [0.85, 0, 0.15, 1], category: "Expressive" },
    { id: "b-snap", name: "Snap", c: [0.2, 0.9, 0.1, 1], category: "Expressive" },
    { id: "b-expin", name: "Exponential In", c: [0.7, 0, 0.84, 0], category: "Expressive" },
    { id: "b-expout", name: "Exponential Out", c: [0.16, 1, 0.3, 1], category: "Expressive" },
    { id: "b-expinout", name: "Exponential In Out", c: [0.87, 0, 0.13, 1], category: "Expressive" },
    { id: "b-glide", name: "Glide", c: [0.05, 0.7, 0.1, 1], category: "Expressive" },
    { id: "b-over", name: "Overshoot", c: [0.34, 1.56, 0.64, 1], category: "Elastic" },
    { id: "b-anticip", name: "Anticipate", c: [0.36, 0, 0.66, -0.56], category: "Elastic" },
    { id: "b-backinout", name: "Back In Out", c: [0.68, -0.6, 0.32, 1.6], category: "Elastic" },
    { id: "b-bounce", name: "Pop", c: [0.5, 1.8, 0.6, 0.9], category: "Elastic" }
  ];

  root.DPBezier = Bezier;
  // In After Effects the page has Node enabled, so `module` exists there too: only export for plain Node (tests).
  if (typeof window === "undefined" || !window.DPtoolkit) { if (typeof module !== "undefined" && module.exports) module.exports = { Bezier, BUILTIN }; return; }

  const L = window.DPtoolkit;
  const { path } = L.node;
  const file = () => path.join(L.paths.graphs, "library.json");
  let data = null;

  function load() {
    data = L.fsx.readJSON(file(), null);
    if (!data || !Array.isArray(data.items)) data = { version: 1, items: [], categories: ["Custom"] };
    data.categories = data.categories || ["Custom"];
    return data;
  }
  function save() { L.fsx.writeJSON(file(), data); L.bus.emit("graphs:changed"); }

  const favs = () => new Set(L.store.get("graphs.favorites") || []);
  function all() {
    const f = favs();
    return BUILTIN.map((b) => Object.assign({}, b, { builtin: true, fav: f.has(b.id) }))
      .concat(data.items.map((i) => Object.assign({}, i, { fav: f.has(i.id) })));
  }
  function categories() {
    const set = new Set(BUILTIN.map((b) => b.category));
    for (const c of data.categories) set.add(c);
    for (const i of data.items) set.add(i.category || "Custom");
    return Array.from(set);
  }
  function add(name, c, category) {
    const it = { id: L.uid(), name: name || "Custom curve", c: Bezier.round(c), category: category || "Custom", created: Date.now() };
    data.items.push(it);
    if (!data.categories.includes(it.category)) data.categories.push(it.category);
    save();
    return it;
  }
  function update(id, patch) {
    const it = data.items.find((x) => x.id === id);
    if (!it) throw new Error("Built-in graphs can’t be changed. Save a copy instead.");
    Object.assign(it, patch);
    if (patch.category && !data.categories.includes(patch.category)) data.categories.push(patch.category);
    save();
  }
  function remove(id) { data.items = data.items.filter((x) => x.id !== id); save(); }
  function toggleFav(id) {
    const f = favs();
    if (f.has(id)) f.delete(id); else f.add(id);
    L.store.set("graphs.favorites", Array.from(f));
    L.bus.emit("graphs:changed");
    return f.has(id);
  }
  function addCategory(name) { if (name && !data.categories.includes(name)) { data.categories.push(name); save(); } }

  function exportTo(dest) {
    const out = { format: "dptoolkit-graphs", version: 1, exported: new Date().toISOString(), items: data.items.map((i) => ({ name: i.name, c: i.c, category: i.category })), favorites: L.store.get("graphs.favorites") };
    L.fsx.writeJSON(dest, out);
    return { file: dest, count: out.items.length };
  }
  function importFrom(src) {
    const j = L.fsx.readJSON(src, null);
    if (!j || !Array.isArray(j.items)) throw new Error("This isn’t a DPtoolkit graph library (.json).");
    let n = 0;
    for (const it of j.items) {
      const c = Array.isArray(it.c) ? it.c.map(Number) : Bezier.parse(it.c || it.bezier || "");
      if (!c || c.length !== 4 || c.some((v) => !isFinite(v))) continue;
      data.items.push({ id: L.uid(), name: String(it.name || "Imported"), c: Bezier.round(c), category: it.category || "Imported", created: Date.now() });
      if (!data.categories.includes(it.category || "Imported")) data.categories.push(it.category || "Imported");
      n++;
    }
    save();
    return { added: n };
  }

  L.graphs = { Bezier, BUILTIN, load, all, categories, add, update, remove, toggleFav, addCategory, exportTo, importFrom };
})(typeof window !== "undefined" ? window : globalThis);
