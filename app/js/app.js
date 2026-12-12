/* DPtoolkit — application shell: navigation, theming, status bar, selection polling, update notifications. */
(function () {
  "use strict";
  const L = window.DPtoolkit;
  const { h, ico, button, toast } = L.ui;
  const TABS = [
    { id: "edit", label: "Edit", icon: "edit" },
    { id: "motion", label: "Motion", icon: "motion" },
    { id: "presets", label: "Presets", icon: "presets" },
    { id: "graphs", label: "Graphs", icon: "graphs" },
    { id: "import", label: "Import", icon: "import" },
    { id: "captions", label: "Captions", icon: "captions" }
  ];
  L.tabs = L.tabs || {};
  L.status = { comp: null, selected: 0, selectedKeys: 0, selectedProps: 0, connected: false };

  /* ------------------------------------------------------------ theme */
  function hexToRgb(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex || "");
    if (!m) return [255, 122, 69];
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function applyTheme() {
    const b = document.body, s = L.store;
    b.classList.toggle("light", s.get("theme") === "light");
    b.classList.toggle("compact", !!s.get("compact"));
    b.classList.toggle("no-anim", !s.get("animations"));
    b.classList.toggle("glass", !!s.get("glass"));
    if (L.motion) L.motion.apply();
    const [r, g, bl] = hexToRgb(s.get("accent"));
    const lum = (0.2126 * r + 0.7152 * g + 0.0722 * bl) / 255;
    const root = document.documentElement.style;
    root.setProperty("--accent", `rgb(${r}, ${g}, ${bl})`);
    root.setProperty("--accent-rgb", `${r}, ${g}, ${bl}`);
    root.setProperty("--accent-fg", lum > 0.55 ? "#141414" : "#ffffff");
    const scale = Math.max(0.8, Math.min(1.4, +s.get("uiScale") || 1));
    document.getElementById("app").style.zoom = scale;
  }
  L.applyTheme = applyTheme;

  /* ------------------------------------------------------------ layout */
  let current = null;
  const views = {}, tabBtns = {};
  let statusOp, statusSel, statusDot, verBtn, ind;

  function build() {
    const app = document.getElementById("app");
    ind = h("div", { class: "tab-ind" });
    const tabs = h("nav", { class: "tabs", role: "tablist" }, ind);
    for (const t of TABS) {
      const b = h("button", { class: "tab", role: "tab", type: "button", tip: t.label, "aria-label": t.label }, ico(t.icon, 15), h("span", { class: "lbl" }, t.label));
      b.addEventListener("click", () => { if (L.settings) L.settings.close(); show(t.id); });
      tabs.appendChild(b);
      tabBtns[t.id] = b;
    }
    const settingsBtn = button({ icon: "settings", kind: "ghost", tip: "Settings", onClick: () => L.settings.open() });
    const top = h("header", { class: "topbar" }, h("div", { class: "brand", tip: "DPtoolkit" }, ico("logo", 26)), tabs, settingsBtn);
    const main = h("main", { class: "main" });
    for (const t of TABS) { views[t.id] = h("div", { class: "view", id: "view-" + t.id, role: "tabpanel" }); main.appendChild(views[t.id]); }
    statusDot = h("span", { class: "sb-dot" });
    statusSel = h("span", null, "Connecting…");
    statusOp = h("span", { class: "sb-op" }, "");
    verBtn = h("button", { class: "sb-ver", tip: "Version & updates", onClick: () => L.settings.open("updates") }, "v" + L.version);
    const sel = h("span", { class: "sb-sel", style: { cursor: "pointer" } }, statusDot, statusSel);
    sel.addEventListener("click", () => {
      if (L.status.connected) return;
      L.ui.dialog({ title: "Not connected to After Effects", icon: "warning", class: "wide",
        body: L.ui.h("div", null, L.ui.h("p", null, "The panel couldn\u2019t talk to After Effects. Exact error:"),
          L.ui.h("pre", { class: "log-box", style: { height: "auto", maxHeight: "200px" } }, L.status.error || "(no error recorded yet)"),
          L.ui.h("p", { class: "muted" }, "Settings \u203a Advanced \u203a Error logs has the full log.")),
        actions: [{ label: "Close", value: false }, { label: "Retry", primary: true, value: true }] }).then((retry) => { if (retry) poll(); });
    });
    const bar = h("footer", { class: "statusbar" }, sel, statusOp, verBtn);
    updateSlot = h("div", { class: "update-slot" });
    app.append(top, updateSlot, main, bar);
    main.appendChild(L.settings.build());
    window.addEventListener("resize", moveIndicator);
  }

  /* The indicator glides like a drop of liquid: the leading edge runs ahead, the trailing edge
     follows, it thins slightly on the way and settles with a soft spring. No motion when reduced. */
  let indX = null, indW = null, indAnim = null;
  function moveIndicator(animate) {
    const b = tabBtns[current];
    if (!b) return;
    const pr = b.parentElement.getBoundingClientRect(), r = b.getBoundingClientRect();
    const z = parseFloat(document.getElementById("app").style.zoom) || 1;
    const x = (r.left - pr.left) / z - 2, w = r.width / z;
    let from = indX == null ? null : { x: indX, w: indW };
    if (indAnim && indAnim.playState === "running") {
      try {
        const cs = getComputedStyle(ind), m = new DOMMatrixReadOnly(cs.transform === "none" ? undefined : cs.transform);
        from = { x: m.m41, w: parseFloat(cs.width) || from.w };
      } catch (e) {}
      indAnim.cancel();
    }
    indAnim = null;
    indX = x; indW = w;
    ind.style.width = w + "px";
    ind.style.transform = `translateX(${x}px)`;
    const reduced = L.motion ? L.motion.reduced() : !L.store.get("animations");
    if (animate !== true || !from || reduced || !ind.animate || (Math.abs(from.x - x) < 0.5 && Math.abs(from.w - w) < 0.5)) return;
    const l0 = from.x, r0 = from.x + from.w, l1 = x, r1 = x + w, right = l1 > l0;
    const midL = l0 + (l1 - l0) * (right ? 0.22 : 0.86), midR = r0 + (r1 - r0) * (right ? 0.86 : 0.22);
    indAnim = ind.animate([
      { transform: `translateX(${l0}px) scaleY(1)`, width: from.w + "px", easing: "cubic-bezier(.45, 0, .7, .6)" },
      { offset: 0.38, transform: `translateX(${midL}px) scaleY(.86)`, width: Math.max(w, midR - midL) + "px", easing: "cubic-bezier(.2, 1.35, .4, 1)" },
      { transform: `translateX(${l1}px) scaleY(1)`, width: w + "px" }
    ], { duration: 620 });
  }

  /* Apple-style page change: the page glides in from the side of its tab and settles with a soft
     spring, then its first sections follow one after another. Only transform and opacity move. */
  function arrive(view, dir) {
    if (!view.animate || (L.motion && L.motion.reduced())) return;
    const spring = "cubic-bezier(.22, 1.2, .36, 1)";
    try { view.animate([{ transform: `translateX(${dir * 18}px)`, opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 460, easing: spring }); } catch (e) {}
    const kids = Array.prototype.slice.call(view.children, 0, 8);
    kids.forEach((k, i) => {
      try { k.animate([{ transform: "translateY(10px) scale(.985)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 520, delay: 40 + i * 38, easing: spring, fill: "backwards" }); } catch (e) {}
    });
  }

  const mounted = {};
  function show(id) {
    if (!views[id]) id = "edit";
    if (!mounted[id] && L.tabs[id]) {
      try { L.tabs[id].mount(views[id]); } catch (e) { L.log.error("tab mount failed", id, e); views[id].appendChild(L.ui.empty("warning", "This section failed to load", e.message)); }
      mounted[id] = true;
    }
    const changed = current !== null && current !== id;
    const prev = current;
    current = id;
    for (const t of TABS) { views[t.id].classList.toggle("on", t.id === id); tabBtns[t.id].classList.toggle("on", t.id === id); tabBtns[t.id].setAttribute("aria-selected", String(t.id === id)); }
    moveIndicator(changed);
    if (changed) arrive(views[id], TABS.findIndex((t) => t.id === id) > TABS.findIndex((t) => t.id === prev) ? 1 : -1);
    if (changed && L.perfNote) { const t = performance.now(); requestAnimationFrame(() => setTimeout(() => { const d = performance.now() - t; if (d > 150) L.perfNote(`opening the ${id} tab`, d); }, 0)); }
    L.store.set("lastTab", id);
    if (L.tabs[id] && L.tabs[id].onShow) L.tabs[id].onShow();
  }
  L.showTab = show;
  L.currentTab = () => current;

  /* ------------------------------------------------------------ operation status */
  const ops = [];
  L.bus.on("op:start", (label) => { ops.push(label); renderOp(); });
  L.bus.on("op:end", (label) => { const i = ops.lastIndexOf(label); if (i >= 0) ops.splice(i, 1); renderOp(); });
  function renderOp() {
    const busy = ops.length > 0;
    statusOp.classList.toggle("busy", busy);
    statusOp.textContent = busy ? ops[ops.length - 1] + "…" : (L.status.connected ? "Ready" : "");
  }

  /* ------------------------------------------------------------ selection polling */
  let polling = false, failures = 0, lastPollMs = 0;
  async function poll() {
    if (polling || document.hidden) return;
    polling = true;
    const t0 = Date.now();
    try {
      const s = await L.host.call("status", {}, { quiet: true });
      failures = 0;
      Object.assign(L.status, s, { connected: true, error: null });
    } catch (e) {
      failures++;
      L.status.error = e && e.message ? e.message : String(e);
      if (failures > 2) Object.assign(L.status, { connected: false, comp: null, selected: 0, selectedKeys: 0 });
    } finally { polling = false; lastPollMs = Date.now() - t0; }
    renderStatus();
  }
  /* Every call briefly uses After Effects' main thread, so ask often only while you use the panel:
     about once a second then, every 3 seconds while you work in After Effects, and less when
     After Effects is slow to answer (busy rendering or previewing). */
  let pollTimer = 0;
  function pollLoop() {
    clearTimeout(pollTimer);
    const active = !L.activity || L.activity.active();
    let delay = active ? 900 : 3000;
    if (lastPollMs > 150) delay = Math.max(delay, Math.min(15000, lastPollMs * 8));
    pollTimer = setTimeout(async () => { await poll(); pollLoop(); }, delay);
  }
  function renderStatus() {
    const s = L.status;
    statusDot.className = "sb-dot " + (s.connected ? "ok" : "bad");
    statusDot.setAttribute("data-tip", s.connected ? "Connected to After Effects" : "Not connected to After Effects");
    if (!s.connected) statusSel.textContent = "After Effects not connected";
    else if (!s.comp) statusSel.textContent = "No composition";
    else statusSel.textContent = s.selected === 0 ? "No layers selected" : `${s.selected} layer${s.selected === 1 ? "" : "s"} selected`;
    if (!ops.length) renderOp();
    applyRequirements();
    L.bus.emit("status", s);
  }
  function applyRequirements() {
    const s = L.status;
    const ok = {
      comp: s.connected && !!s.comp,
      layer: s.connected && s.selected > 0,
      layers2: s.connected && s.selected > 1,
      keys: s.connected && s.selectedKeys >= 2,
      host: s.connected
    };
    document.querySelectorAll("[data-requires]").forEach((el) => {
      if (el.dataset.busy) return; // a running job keeps its own button off
      const need = el.dataset.requires;
      const can = ok[need] !== undefined ? ok[need] : true;
      if (el.disabled === can) el.disabled = !can;
    });
  }
  L.applyRequirements = applyRequirements;

  /* ------------------------------------------------------------ updates */
  function md(text) {
    const esc = L.ui.esc;
    const lines = String(text || "").split(/\r?\n/);
    let html = "", inList = false;
    const inline = (s) => esc(s).replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
    for (const l of lines) {
      const hm = l.match(/^#{1,4}\s+(.*)/), lm = l.match(/^\s*[-*]\s+(.*)/);
      if (lm) { if (!inList) { html += "<ul>"; inList = true; } html += `<li>${inline(lm[1])}</li>`; continue; }
      if (inList) { html += "</ul>"; inList = false; }
      if (hm) html += `<h3>${inline(hm[1])}</h3>`;
      else if (l.trim()) html += `<p>${inline(l)}</p>`;
    }
    if (inList) html += "</ul>";
    return html;
  }
  L.md = md;

  /* A banner right under the tabs, on every tab: "New update" with one "Update now" button that
     downloads, verifies and installs the update and then restarts the panel by itself. */
  let updateCard = null, updateSlot = null;
  function showUpdateCard(info, mode) {
    if (!verBtn || !updateSlot) return; // panel not built yet (e.g. activation screen) — that screen offers the update itself
    // the same update is already on screen (regular checks find it again): leave it as it is
    if (updateCard && updateCard.isConnected && updateCard.dataset.version === String(info.version) && updateCard.dataset.mode === String(mode || "")) return;
    if (updateCard) updateCard.remove();
    const title = h("div", { class: "ub-title" }, mode === "ready" ? "Update ready" : "New update");
    const ver = h("span", { class: "ub-ver" }, "DPtoolkit " + info.version);
    const sub = h("div", { class: "ub-sub" }, `You have ${info.current || L.version}. `);
    const notesBox = h("div", { class: "ub-notes md", html: md(info.notes || "No release notes.") });
    notesBox.hidden = true;
    const toggle = h("button", { class: "ub-link", type: "button" }, "What’s new");
    toggle.addEventListener("click", () => { notesBox.hidden = !notesBox.hidden; toggle.textContent = notesBox.hidden ? "What’s new" : "Hide"; });
    if (info.notes) sub.appendChild(toggle);
    const prog = L.ui.progress({ label: "Downloading update…" });
    prog.style.display = "none";
    const restart = (msg) => {
      title.textContent = "Restarting DPtoolkit…";
      sub.textContent = msg || "Your project is not affected.";
      L.ui.clear(actions);
      setTimeout(() => location.reload(), 1400);
    };
    const later = button({ icon: "close", kind: "ghost", class: "btn-sm ub-close", tip: "Remind me tomorrow", onClick: () => {
      L.updater.snooze(info.version, 24); card.remove(); updateCard = null; toast("We’ll remind you tomorrow.", { type: "info", duration: 2200 });
    } });
    const now = button({ icon: mode === "ready" ? "refresh" : "download", label: mode === "ready" ? "Restart now" : "Update now", kind: "primary", class: "btn-sm ub-now", onClick: async () => {
      if (mode === "ready") { restart(); return; }
      now.disabled = true; later.disabled = true;
      title.textContent = "Updating…";
      prog.style.display = "";
      prog.set(0, "Downloading update…");
      const off = L.bus.on("update:state", (st) => { if (st.status === "downloading") prog.set(st.progress, st.label); else if (st.status === "verifying" || st.status === "staging") prog.set(null, st.label); });
      try {
        await L.updater.install(info);
        prog.set(1, "Installed");
        restart(info.shellUrl ? "Some parts finish the next time After Effects starts. Your project is not affected." : undefined);
      } catch (e) {
        prog.style.display = "none";
        title.textContent = "Update failed";
        sub.textContent = (e && e.message ? e.message : String(e)) + " ";
        now.disabled = false; later.disabled = false;
        now.querySelector(".lbl").textContent = "Try again";
        throw e;
      } finally { off(); }
    } });
    const actions = h("div", { class: "ub-actions" }, now, later);
    const card = h("div", { class: "update-banner", role: "status" },
      h("div", { class: "ub-row" },
        h("div", { class: "ub-ico" }, ico("update", 16)),
        h("div", { class: "ub-text" }, h("div", { class: "ub-head" }, title, ver), sub),
        actions),
      prog, notesBox);
    card.dataset.version = String(info.version);
    card.dataset.mode = String(mode || "");
    updateSlot.appendChild(card);
    updateCard = card;
    verBtn.classList.add("has-update");
    verBtn.textContent = `v${L.version} → ${info.version}`;
    requestAnimationFrame(() => moveIndicator());
  }
  L.bus.on("update:available", (info) => showUpdateCard(info));
  L.showUpdateCard = showUpdateCard;

  function bootEvents() {
    for (const ev of L.boot.events || []) {
      if (ev.type === "activated") toast(`DPtoolkit was updated to ${ev.version}.`, { type: "success", title: "Update complete", action: { label: "What’s new", fn: () => L.settings.showChangelog() } });
      if (ev.type === "rolled-back") toast(`Version ${ev.from} failed to start, so DPtoolkit restored ${ev.to === "builtin" ? "the installed version" : ev.to}.`, { type: "warning", title: "Rolled back", duration: 12000 });
      if (ev.type === "builtin-newer") toast(`Using the newly installed version ${ev.to}.`, { type: "info" });
    }
  }

  /* ------------------------------------------------------------ unexpected errors: log and show, never fail silently */
  let lastErrToast = 0;
  function reportError(msg, where) {
    L.log.error("unexpected error" + (where ? " (" + where + ")" : "") + ": " + msg);
    if (Date.now() - lastErrToast < 3000) return;
    lastErrToast = Date.now();
    toast(String(msg).slice(0, 300), { type: "error", title: "Something went wrong", detail: where || undefined });
  }
  // "ResizeObserver loop …" is a harmless browser notice, not an error in DPtoolkit: never show it.
  const benign = (m) => /ResizeObserver loop/.test(String(m || ""));
  window.addEventListener("error", (e) => benign(e.message) || reportError(e.message || "Error", e.filename ? e.filename.split("/").slice(-2).join("/") + ":" + e.lineno : ""));
  window.addEventListener("unhandledrejection", (e) => { const r = e.reason; if (r && r.cancelled) return; reportError(r && r.message ? r.message : String(r)); });

  /* ------------------------------------------------------------ tamper lock */
  function showTamper() {
    const root = document.getElementById("app") || document.body;
    root.innerHTML =
      '<div class="tamper-screen"><div class="tamper-card">' +
      '<div class="tamper-title">DPtoolkit can’t start</div>' +
      '<div class="tamper-msg">This copy of DPtoolkit was modified, so it has been locked to protect it. ' +
      'Please delete it and install the original DPtoolkit again from your purchase, then reopen it.</div>' +
      '</div></div>';
    const s = document.createElement("style");
    s.textContent = ".tamper-screen{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;padding:20px;background:#0e0f11;z-index:99999}" +
      ".tamper-card{max-width:340px;text-align:center;background:#17181b;border:1px solid rgba(255,255,255,.08);border-radius:14px;padding:22px}" +
      ".tamper-title{font-weight:650;font-size:15px;margin-bottom:10px;color:#fff}" +
      ".tamper-msg{color:#a3a4ab;line-height:1.55;font-size:12px}";
    document.head.appendChild(s);
  }

  /* ------------------------------------------------------------ start */
  async function start() {
    if (window.DP_INTEGRITY && !window.DP_INTEGRITY.ok) {
      try { L.log.error("integrity check failed:", window.DP_INTEGRITY.reason); } catch (e) {}
      showTamper();
      try { L.boot.ready(); } catch (e) {} // our own lock screen — not a boot failure, so don't trigger rollback
      return;
    }
    L.ui.mount();
    applyTheme();
    L.bus.on("prefs", (p) => { if (["theme", "accent", "compact", "animations", "uiScale", "glass", "*"].includes(p.key)) { applyTheme(); setTimeout(moveIndicator, 50); } });
    // licensing (switched off until dptoolkit.config.json has a license server) — waits on the activation screen if needed
    try { if (L.license) await L.license.ensure(); } catch (e) { L.log.error("license check", e); }
    try { L.library.load(); } catch (e) { L.log.error("library load", e); }
    try { L.graphs.load(); } catch (e) { L.log.error("graphs load", e); }
    build();
    show(L.store.get("lastTab") || "edit");
    try { L.holiday.init(); } catch (e) { L.log.error("holiday theme", e); }
    try { if (L.discord) L.discord.init(); } catch (e) { L.log.error("discord", e); }
    try { if (L.report) L.report.flyout(); } catch (e) { L.log.error("flyout", e); }
    L.boot.ready();
    bootEvents();
    try { await L.host.ready(); }
    catch (e) {
      L.log.error(e);
      toast(e.message, { type: "error", title: "After Effects connection failed", duration: 0 });
    }
    poll().then(pollLoop);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) poll(); });
    L.bus.on("activity", (on) => { if (on) { poll(); pollLoop(); } });
    // updates
    const st = L.boot.readState();
    if (st.pending && st.pending !== "builtin") {
      setTimeout(() => showUpdateCard({ version: st.pending, current: L.version, notes: "" }, "ready"), 600);
    }
    if (L.isMac || L.isWin) L.updater.resumeShellUpdate();
    L.updater.startSchedule();
    // also look on every start (the schedule skips it when the last check was recent, and a found update would not show again)
    if (L.store.get("updates.auto") && Date.now() - (+L.store.get("updates.lastCheck") || 0) <= 30 * 60 * 1000) setTimeout(() => L.updater.check(), 4000);
    // keep looking while the panel is open: every 10 minutes, and when you come back to the panel
    // (at most every 3 minutes), so a new release shows up without reopening the panel
    let lastLook = Date.now();
    const look = (minGap) => {
      if (!L.store.get("updates.auto") || document.hidden || Date.now() - lastLook < minGap) return;
      lastLook = Date.now();
      L.updater.check();
    };
    setInterval(() => look(9 * 60 * 1000), 10 * 60 * 1000);
    window.addEventListener("focus", () => look(3 * 60 * 1000));
    document.addEventListener("visibilitychange", () => look(3 * 60 * 1000));
    L.bus.on("pref:updates.auto", () => L.updater.startSchedule());
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
