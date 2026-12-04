/* Lumo — seasonal Christmas theme: snowfall, festive colours, twinkling lights, a little hat.
   Fully reversible: turning it off restores the accent colour that was set before. */
(function () {
  "use strict";
  const L = window.Lumo;
  const S = L.store;
  const XMAS_ACCENT = "#E5484D";
  let canvas = null, ctx = null, flakes = [], raf = null, last = 0, lights = null, hat = null;

  /* ------------------------------------------------------------ snow */
  function makeFlake(w, h, anywhere) {
    const r = 0.8 + Math.random() * 2.2;
    return { x: Math.random() * w, y: anywhere ? Math.random() * h : -10, r, vy: 12 + r * 9 + Math.random() * 10, drift: Math.random() * Math.PI * 2, sway: 6 + Math.random() * 14, a: 0.35 + Math.random() * 0.5 };
  }
  function resize() {
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(window.innerWidth * dpr);
    canvas.height = Math.round(window.innerHeight * dpr);
    canvas.style.width = window.innerWidth + "px";
    canvas.style.height = window.innerHeight + "px";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const target = Math.round(Math.min(90, Math.max(25, (window.innerWidth * window.innerHeight) / 9000)));
    while (flakes.length < target) flakes.push(makeFlake(window.innerWidth, window.innerHeight, true));
    flakes.length = target;
  }
  function frame(t) {
    raf = requestAnimationFrame(frame);
    if (document.hidden) return;
    const dt = Math.min(0.05, (t - (last || t)) / 1000);
    if (t - last < 30) return; // ~30 fps is plenty and keeps After Effects responsive
    last = t;
    const w = window.innerWidth, h = window.innerHeight;
    ctx.clearRect(0, 0, w, h);
    const light = document.body.classList.contains("light");
    for (let i = 0; i < flakes.length; i++) {
      const f = flakes[i];
      f.y += f.vy * dt;
      f.drift += dt * 0.9;
      const x = f.x + Math.sin(f.drift) * f.sway;
      if (f.y > h + 6) { flakes[i] = makeFlake(w, h, false); continue; }
      ctx.beginPath();
      ctx.arc(x, f.y, f.r, 0, Math.PI * 2);
      ctx.fillStyle = light ? `rgba(150,170,200,${f.a})` : `rgba(255,255,255,${f.a})`;
      ctx.fill();
    }
  }
  function startSnow() {
    if (canvas) return;
    canvas = document.createElement("canvas");
    canvas.className = "snow";
    canvas.setAttribute("aria-hidden", "true");
    document.body.appendChild(canvas);
    ctx = canvas.getContext("2d");
    flakes = [];
    resize();
    window.addEventListener("resize", resize);
    last = 0;
    raf = requestAnimationFrame(frame);
  }
  function stopSnow() {
    if (raf) cancelAnimationFrame(raf);
    raf = null;
    window.removeEventListener("resize", resize);
    if (canvas) canvas.remove();
    canvas = null; ctx = null; flakes = [];
  }

  /* ------------------------------------------------------------ decorations */
  function decorate(on) {
    document.body.classList.toggle("xmas", on);
    const top = document.querySelector(".topbar");
    if (on && top && !lights) {
      lights = document.createElement("div");
      lights.className = "xmas-lights";
      lights.setAttribute("aria-hidden", "true");
      for (let i = 0; i < 40; i++) lights.appendChild(document.createElement("i"));
      top.appendChild(lights);
    }
    if (!on && lights) { lights.remove(); lights = null; }
    const brand = document.querySelector(".brand");
    if (on && brand && !hat) {
      hat = document.createElement("span");
      hat.className = "xmas-hat";
      hat.setAttribute("aria-hidden", "true");
      hat.innerHTML = '<svg viewBox="0 0 24 20" width="20" height="17"><path d="M3 15 C6 6 12 2 19 4 L15 9 C17 11 18 13 19 15 Z" fill="#E5484D"/><rect x="1.5" y="14" width="19" height="4.5" rx="2.2" fill="#fff"/><circle cx="20" cy="4" r="2.6" fill="#fff"/></svg>';
      brand.appendChild(hat);
    }
    if (!on && hat) { hat.remove(); hat = null; }
  }

  /* ------------------------------------------------------------ state */
  function apply() {
    const on = !!S.get("holiday.enabled");
    decorate(on);
    if (on && S.get("holiday.snow") && S.get("animations")) startSnow(); else stopSnow();
  }

  /** Turn the theme on or off. The previous accent is remembered and restored. */
  function setEnabled(on) {
    if (on === !!S.get("holiday.enabled")) return;
    if (on) {
      S.set("holiday.prevAccent", S.get("accent"));
      S.set("accent", XMAS_ACCENT);
    } else {
      const prev = S.get("holiday.prevAccent");
      S.set("accent", prev || S.defaults.accent);
    }
    S.set("holiday.enabled", on);
    apply();
  }

  function init() {
    // First start of this version: switch the theme on once and say how to turn it off.
    if (!S.get("holiday.introduced")) {
      S.set("holiday.introduced", true);
      const m = new Date().getMonth();
      if (m === 11 || m === 0) {
        setEnabled(true);
        setTimeout(() => L.ui.toast("Turn it off any time in Settings › Appearance › Christmas theme.", {
          type: "success", title: "Happy holidays ❄️", duration: 9000,
          action: { label: "Turn off", fn: () => setEnabled(false) }
        }), 1200);
      }
    }
    apply();
    L.bus.on("pref:holiday.snow", apply);
    L.bus.on("pref:animations", apply);
  }

  L.holiday = { init, setEnabled, apply, XMAS_ACCENT };
})();
