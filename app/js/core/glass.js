/* Lumo — Liquid Glass interactions and motion preferences.
   - L.motion: one place that decides whether anything may move (the "Animations" setting and
     macOS "Reduce motion" both switch movement off).
   - A soft light that follows the pointer across glass controls and panes, brighter while pressed.
   Cost: one mousemove listener, at most one update per frame, and only for the 1–2 elements under
   the pointer. Nothing runs while the pointer is outside the panel. */
(function () {
  "use strict";
  const L = window.Lumo;
  const S = L.store;
  const mq = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;

  /* ------------------------------------------------------------ motion */
  function reduced() { return !S.get("animations") || !!(mq && mq.matches); }
  let lastReduced = null;
  function applyMotion() {
    const r = reduced();
    if (document.body) document.body.classList.toggle("reduce-motion", r);
    if (r !== lastReduced) { lastReduced = r; L.bus.emit("motion", !r); }
    if (r) clearHot();
  }
  if (mq) {
    if (mq.addEventListener) mq.addEventListener("change", applyMotion);
    else if (mq.addListener) mq.addListener(applyMotion);
  }
  L.bus.on("pref:animations", applyMotion);
  L.bus.on("prefs", (p) => { if (p && p.key === "*") applyMotion(); });
  L.motion = { reduced, ok: () => !reduced(), apply: applyMotion };

  /* ------------------------------------------------------------ pointer sheen */
  const CONTROL = ".btn, .tile, .chip, .folder-tile, .gcard, .preset";
  const PANE = ".section, .apply-bar, .tabs, .dialog, .menu, .toast, .update-card";
  let hot = [], pending = null, raf = 0;

  const active = () => document.body.classList.contains("glass") && !document.body.classList.contains("reduce-motion");
  function zoomOf(el) {
    if (!el.closest("#app")) return 1;
    const app = document.getElementById("app");
    return (app && parseFloat(app.style.zoom)) || 1;
  }
  function place(el, x, y) {
    const r = el.getBoundingClientRect(), z = zoomOf(el);
    el.style.setProperty("--mx", ((x - r.left) / z).toFixed(1) + "px");
    el.style.setProperty("--my", ((y - r.top) / z).toFixed(1) + "px");
  }
  function clearHot() {
    for (const el of hot) el.classList.remove("lg-hot", "lg-press");
    hot = [];
  }
  function update() {
    raf = 0;
    const e = pending;
    pending = null;
    if (!e) return;
    const next = [];
    if (active() && e.target && e.target.closest) {
      const c = e.target.closest(CONTROL);
      if (c && !c.disabled) next.push(c);
      const p = e.target.closest(PANE);
      if (p && p !== c) next.push(p);
    }
    for (const el of hot) if (next.indexOf(el) < 0) el.classList.remove("lg-hot", "lg-press");
    for (const el of next) { place(el, e.clientX, e.clientY); el.classList.add("lg-hot"); }
    hot = next;
  }
  document.addEventListener("mousemove", (e) => {
    if (!hot.length && !active()) return;
    pending = e;
    if (!raf) raf = requestAnimationFrame(update);
  }, { passive: true });
  document.addEventListener("mouseleave", clearHot);
  window.addEventListener("blur", clearHot);

  // Pressing: the control gives way at once (is-pressed mirrors :active, which some embedded
  // browsers apply a few frames late) and the light under the pointer gets brighter.
  // Releasing springs back — the spring itself is pure CSS.
  const PRESSABLE = CONTROL + ", .tool, .seg-btn, .tab, .preset-fav, .preset-more";
  let pressed = null;
  function release() {
    if (pressed) { pressed.classList.remove("is-pressed"); pressed = null; }
    for (const el of hot) el.classList.remove("lg-press");
  }
  document.addEventListener("mousedown", (e) => {
    if (e.button !== 0 || !e.target.closest) return;
    const p = e.target.closest(PRESSABLE);
    if (p && !p.disabled && !reduced()) { release(); pressed = p; p.classList.add("is-pressed"); }
    if (!active()) return;
    const c = e.target.closest(CONTROL);
    if (!c || c.disabled) return;
    place(c, e.clientX, e.clientY);
    c.classList.add("lg-hot", "lg-press");
    if (hot.indexOf(c) < 0) hot.push(c);
  }, true);
  document.addEventListener("mouseup", release, true);
  window.addEventListener("blur", release);
  document.addEventListener("dragstart", release, true);

  if (document.body) applyMotion();
  else document.addEventListener("DOMContentLoaded", applyMotion);
})();
