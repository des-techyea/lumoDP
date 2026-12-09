/* DPtoolkit — seasonal Christmas theme: snowfall, festive colours, twinkling lights, a little hat and a snowman.
   Fully reversible: turning it off restores the accent colour that was set before. */
(function () {
  "use strict";
  const L = window.Lumo;
  const S = L.store;
  const XMAS_ACCENT = "#E5484D";
  let canvas = null, ctx = null, flakes = [], raf = null, last = 0, lights = null, hat = null;
  let snowman = null, bank = null, waveTimer = null, blinkTimer = null;
  const motionOK = () => (L.motion ? L.motion.ok() : !!S.get("animations"));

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
    drawn = false;
    if (!raf) raf = requestAnimationFrame(frame);
    const target = Math.round(Math.min(60, Math.max(20, (window.innerWidth * window.innerHeight) / 12000)));
    while (flakes.length < target) flakes.push(makeFlake(window.innerWidth, window.innerHeight, true));
    flakes.length = target;
  }
  const awake = () => !document.hidden && (!L.activity || L.activity.active()) && !document.body.classList.contains("fx-lite");
  let drawn = false;
  function draw(dt) {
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
    drawn = true;
  }
  function frame(t) {
    raf = 0;
    if (!ctx) return;
    // you're working in After Effects: the snow rests where it is and costs nothing
    if (!awake()) { if (!drawn) draw(0); last = 0; return; }
    raf = requestAnimationFrame(frame);
    if (last && t - last < 40) return; // ~24 fps is plenty for snow and keeps After Effects responsive
    const dt = last ? Math.min(0.06, (t - last) / 1000) : 0;
    last = t;
    draw(dt);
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
    // resize() may already have started the loop: never start a second one (two loops = double the work, forever)
    if (!raf) raf = requestAnimationFrame(frame);
  }
  function wakeSnow(on) { if (on && canvas && !raf) { last = 0; raf = requestAnimationFrame(frame); } }
  function stopSnow() {
    if (raf) cancelAnimationFrame(raf);
    raf = null;
    window.removeEventListener("resize", resize);
    if (canvas) canvas.remove();
    canvas = null; ctx = null; flakes = []; drawn = false;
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

  /* ------------------------------------------------------------ snowman
     An original drawing: three snowballs, a knitted beanie, a striped scarf, twig arms.
     He waves now and then (only while the panel is visible) and hops when clicked. */
  const SNOWMAN_SVG =
    '<svg viewBox="0 0 64 80" aria-hidden="true">' +
    '<defs><radialGradient id="lumoSmBall" cx="36%" cy="28%" r="78%"><stop offset="0" stop-color="#ffffff"/><stop offset=".62" stop-color="#eef3fa"/><stop offset="1" stop-color="#c9d5e6"/></radialGradient>' +
    '<linearGradient id="lumoSmHat" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f0565b"/><stop offset="1" stop-color="#c7373d"/></linearGradient></defs>' +
    '<ellipse cx="32" cy="77.5" rx="22" ry="3" fill="rgba(0,0,0,.18)"/>' +
    '<g class="sm-arm-l" fill="none" stroke="#7a5236" stroke-width="2.1" stroke-linecap="round"><path d="M21 40 9 31.5"/><path d="M12.6 34.2 9.4 37.6M11.8 33.6 9.6 29.4"/></g>' +
    '<g class="sm-arm-r" fill="none" stroke="#7a5236" stroke-width="2.1" stroke-linecap="round"><path d="M43 40 55.5 30.5"/><path d="M51.8 33.4 55 36.6M52.4 32.8 54.2 28.4"/></g>' +
    '<circle cx="32" cy="61" r="15.5" fill="url(#lumoSmBall)"/>' +
    '<circle cx="32" cy="40" r="11.5" fill="url(#lumoSmBall)"/>' +
    '<circle cx="32" cy="22.5" r="9.2" fill="url(#lumoSmBall)"/>' +
    '<g fill="#2b2f36"><circle cx="32" cy="38" r="1.35"/><circle cx="32" cy="43.4" r="1.35"/><circle cx="32" cy="56" r="1.5"/><circle cx="32" cy="62" r="1.5"/></g>' +
    '<path d="M22.6 30.2Q32 34.4 41.4 30.2L41.6 33.6Q32 37.8 22.4 33.6Z" fill="#e5484d"/>' +
    '<path d="M35.4 33.2 38.6 43.2 34.6 44 32.9 34Z" fill="#c93b40"/>' +
    '<path d="M36.2 36.4 33.8 36.9M37.1 39.4 34.3 39.9" stroke="#2fa86b" stroke-width="1.2" stroke-linecap="round"/>' +
    '<path d="M25.6 31.4 28.6 32.6M30.6 33.1 33.6 33.2M35.6 32.7 38.6 31.6" stroke="#2fa86b" stroke-width="1.2" stroke-linecap="round"/>' +
    '<g class="sm-eye" fill="#2b2f36"><circle cx="28.7" cy="21.6" r="1.35"/><circle cx="35.3" cy="21.6" r="1.35"/></g>' +
    '<g fill="#fff" opacity=".9"><circle cx="29.2" cy="21.1" r=".45"/><circle cx="35.8" cy="21.1" r=".45"/></g>' +
    '<ellipse cx="26.2" cy="25.2" rx="1.9" ry="1.15" fill="#ff9aa8" opacity=".7"/><ellipse cx="37.8" cy="25.2" rx="1.9" ry="1.15" fill="#ff9aa8" opacity=".7"/>' +
    '<path d="M32 23.6 39.6 25.1 32 26.2Z" fill="#ff8a3d"/>' +
    '<path d="M29 27.6Q32 29.8 35 27.6" fill="none" stroke="#2b2f36" stroke-width="1.1" stroke-linecap="round"/>' +
    '<path d="M23.2 18.4Q23.6 9.6 32 9.2 40.4 9.6 40.8 18.4Z" fill="url(#lumoSmHat)"/>' +
    '<path d="M27.5 10.6 27 17.6M32 9.4V17.6M36.5 10.6 37 17.6" stroke="rgba(0,0,0,.14)" stroke-width=".9"/>' +
    '<rect x="22.2" y="16.2" width="19.6" height="4" rx="2" fill="#f4f5f7"/>' +
    '<circle cx="32" cy="8.4" r="2.9" fill="#ffffff"/>' +
    '</svg>';
  const BANK_SVG = '<svg viewBox="0 0 400 14" preserveAspectRatio="none" aria-hidden="true"><path d="M0 7C30 2 60 9 96 5S160 1 200 6 268 9 304 4 370 2 400 6V14H0Z" fill="rgba(255,255,255,.92)" stroke="rgba(255,255,255,.5)" stroke-width="1" vector-effect="non-scaling-stroke"/></svg>';
  const FLAKE_SVG = '<svg viewBox="0 0 12 12" width="100%" height="100%"><g stroke="currentColor" stroke-width="1.2" stroke-linecap="round"><path d="M6 1v10M1.7 3.5l8.6 5M1.7 8.5l8.6-5"/></g></svg>';

  function wave() {
    if (!snowman || !awake() || !motionOK()) return;
    snowman.classList.remove("wave");
    void snowman.offsetWidth;
    snowman.classList.add("wave");
    setTimeout(() => snowman && snowman.classList.remove("wave"), 1700);
  }
  function scheduleWave(first) {
    clearTimeout(waveTimer);
    waveTimer = setTimeout(() => { wave(); scheduleWave(); }, first ? 2200 : 9000 + Math.random() * 9000);
  }
  function scheduleBlink() {
    clearTimeout(blinkTimer);
    blinkTimer = setTimeout(() => {
      if (snowman && awake() && motionOK()) {
        snowman.classList.remove("blink"); void snowman.offsetWidth; snowman.classList.add("blink");
        setTimeout(() => snowman && snowman.classList.remove("blink"), 300);
      }
      scheduleBlink();
    }, 3500 + Math.random() * 4000);
  }

  function burst() {
    if (!snowman) return;
    const moving = motionOK() && !!snowman.animate;
    for (let i = 0; i < 14; i++) {
      const f = document.createElement("span");
      f.className = "sm-flake";
      const size = 6 + Math.random() * 7;
      f.style.width = f.style.height = size + "px";
      const cx = 26 - size / 2, cy = 34 - size / 2;
      f.style.transform = `translate(${cx}px, ${cy}px)`;
      f.innerHTML = FLAKE_SVG;
      snowman.appendChild(f);
      const a = -Math.PI * (0.08 + Math.random() * 0.84), d = 24 + Math.random() * 34;
      const dx = Math.cos(a) * d, dy = Math.sin(a) * d;
      const done = () => f.remove();
      if (moving) {
        const rot = (Math.random() - 0.5) * 300;
        f.animate([
          { transform: `translate(${cx}px, ${cy}px) scale(.3) rotate(0deg)`, opacity: 0 },
          { offset: 0.15, opacity: 1 },
          { transform: `translate(${cx + dx}px, ${cy + dy}px) scale(1) rotate(${rot * 0.7}deg)`, opacity: 1, offset: 0.6 },
          { transform: `translate(${cx + dx * 1.1}px, ${cy + dy + 14}px) scale(.8) rotate(${rot}deg)`, opacity: 0 }
        ], { duration: 900 + Math.random() * 500, easing: "cubic-bezier(.2, .7, .3, 1)" }).onfinish = done;
      } else {
        // Reduce motion: the flakes just appear around him and fade, nothing moves.
        f.style.transform = `translate(${cx + dx}px, ${cy + dy}px)`;
        if (f.animate) f.animate([{ opacity: 0 }, { opacity: 1, offset: 0.2 }, { opacity: 0 }], { duration: 1100 }).onfinish = done;
        else setTimeout(done, 1100);
      }
    }
  }
  function hop() {
    if (!snowman) return;
    if (motionOK()) {
      snowman.classList.remove("hop", "wave");
      void snowman.offsetWidth;
      snowman.classList.add("hop");
      setTimeout(() => snowman && snowman.classList.remove("hop"), 800);
    }
    burst();
  }

  function showSnowman(on) {
    const main = document.querySelector(".main");
    if (on && main && !snowman) {
      bank = document.createElement("div");
      bank.className = "snowbank";
      bank.innerHTML = BANK_SVG;
      snowman = document.createElement("div");
      snowman.className = "snowman";
      snowman.setAttribute("role", "button");
      snowman.setAttribute("tabindex", "0");
      snowman.setAttribute("aria-label", "Snowman");
      snowman.setAttribute("data-tip", "Happy holidays! \u2603\ufe0f");
      snowman.innerHTML = SNOWMAN_SVG;
      snowman.addEventListener("click", hop);
      snowman.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); hop(); } });
      main.append(bank, snowman);
      document.body.classList.add("has-snowman");
      scheduleWave(true);
      scheduleBlink();
    }
    if (!on && snowman) {
      clearTimeout(waveTimer); clearTimeout(blinkTimer);
      snowman.remove(); bank.remove();
      snowman = null; bank = null;
      document.body.classList.remove("has-snowman");
    }
  }

  /* ------------------------------------------------------------ state */
  function apply() {
    const on = !!S.get("holiday.enabled");
    decorate(on);
    showSnowman(on && S.get("holiday.snowman") !== false);
    if (on && S.get("holiday.snow") && motionOK()) startSnow(); else stopSnow();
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
    L.bus.on("pref:holiday.snowman", apply);
    L.bus.on("pref:animations", apply);
    L.bus.on("motion", apply);
    L.bus.on("activity", wakeSnow);
    L.bus.on("pref:effects", () => wakeSnow(true));
    L.bus.on("pref:effectsAutoLite", () => wakeSnow(true));
  }

  L.holiday = { init, setEnabled, apply, hop, XMAS_ACCENT };
})();
