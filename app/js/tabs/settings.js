/* DPtoolkit — Settings panel. */
(function () {
  "use strict";
  const L = window.DPtoolkit;
  const { h, ico, button, toast, toggle, select, segmented, slider, section, confirm, dialog, progress } = L.ui;
  const { fs, path } = L.node;
  const S = L.store;

  const ACCENTS = ["#FF7A45", "#FFB547", "#B8F25B", "#3DDCB0", "#4CC2FF", "#7C8CFF", "#C084FC", "#FF5C8A"];
  let panel, body, navEl, sections = {};

  function row(label, desc, control, o = {}) {
    return h("div", { class: "set-row" + (o.stack ? " stack" : "") }, h("div", { class: "set-text" }, h("div", { class: "set-label" }, label), desc ? h("div", { class: "set-desc" }, desc) : null), control);
  }
  function sw(key, o) { const t = toggle(S.get(key), (v) => S.set(key, v), o); L.bus.on("pref:" + key, (v) => t.set(v)); return t; }
  function sel(key, options) { const s = select(options, S.get(key), (v) => S.set(key, v)); L.bus.on("pref:" + key, (v) => { s.querySelector("select").value = v; }); return s; }
  function pathRow(getter, onChange, title) {
    const p = h("span", { class: "p" }, getter());
    const el = h("div", { class: "path-row", style: { marginTop: "8px" } }, ico("folder", 14), p,
      button({ label: "Change", kind: "ghost", class: "btn-sm", onClick: async () => { const d = L.dialogs.openFolder(title, getter()); if (d) { await onChange(d); p.textContent = getter(); } } }),
      button({ icon: "reveal", kind: "ghost", class: "btn-sm", tip: "Show in Finder", onClick: () => { L.fsx.ensureDir(getter()); L.openPath(getter()); } }));
    el.refresh = () => { p.textContent = getter(); };
    return el;
  }

  /* ------------------------------------------------------------ tool installs */
  async function installTool(name) {
    const label = name === "ytdlp" ? "yt-dlp" : "FFmpeg";
    const prog = progress({ label: `Downloading ${label}…` });
    let done = false;
    const p = dialog({ title: `Installing ${label}`, icon: "download", dismissable: false, body: h("div", null, prog, h("p", { class: "hint", style: { marginTop: "10px" } }, name === "ytdlp"
      ? "From github.com/yt-dlp (official release). The SHA-256 checksum is verified before use."
      : (L.isWin ? "Official Windows build from gyan.dev (linked from ffmpeg.org). The SHA-256 checksum is verified before use." : "Native build for your Mac from ffmpeg.martin-riedl.de (linked from ffmpeg.org). Checksums are verified before use."))), actions: [] });
    prog.set(0);
    try {
      if (name === "ytdlp") await L.tools.installYtDlp((f) => prog.set(f, "Downloading yt-dlp…"));
      else await L.tools.installFfmpeg((f, which) => prog.set(f, `Downloading ${which || "FFmpeg"}…`));
      done = true;
      toast(`${label} installed.`, { type: "success" });
    } finally {
      p.close(done);
      if (sections.advanced) renderDeps();
    }
    return done;
  }

  /* ------------------------------------------------------------ changelog */
  function showChangelog() {
    const text = (() => { try { return fs.readFileSync(path.join(L.paths.payload, "CHANGELOG.md"), "utf8"); } catch (e) { return "Changelog not available."; } })();
    dialog({ title: "Changelog", icon: "clock", class: "wide", body: h("div", { class: "md", style: { maxHeight: "60vh", overflow: "auto" }, html: L.md(text.replace(/^# Changelog\s*/i, "")) }), actions: [{ label: "Close", primary: true, value: true }] });
  }

  /* ------------------------------------------------------------ sections */
  function appearance() {
    const theme = segmented([{ label: "Dark", icon: "moon", value: "dark" }, { label: "Light", icon: "sun", value: "light" }], S.get("theme"), (v) => S.set("theme", v));
    const sw_ = h("div", { class: "swatches" });
    const paint = () => sw_.querySelectorAll(".swatch").forEach((b) => b.classList.toggle("on", b.dataset.c.toLowerCase() === String(S.get("accent")).toLowerCase()));
    for (const c of ACCENTS) {
      const b = h("button", { class: "swatch", type: "button", dataset: { c }, tip: c, style: { background: c } });
      b.addEventListener("click", () => { S.set("accent", c); paint(); });
      sw_.appendChild(b);
    }
    const custom = h("input", { type: "color", value: S.get("accent") });
    custom.addEventListener("input", () => { S.set("accent", custom.value); paint(); });
    sw_.appendChild(h("label", { class: "swatch-custom", tip: "Custom colour" }, ico("plus", 12), custom));
    paint();
    return section("Appearance", { icon: "sun" },
      row("Theme", null, theme),
      row("Accent colour", null, sw_, { stack: true }),
      row("Interface size", null, slider({ min: 80, max: 130, step: 5, value: Math.round(S.get("uiScale") * 100), format: (v) => v + "%", onChange: (v) => S.set("uiScale", v / 100) }), { stack: true }),
      row("Liquid Glass", "Translucent glass surfaces with soft highlights. Turn off for the classic solid look.", sw("glass")),
      row("Animations", "Transitions, hover effects and previews", sw("animations")),
      row("Effects quality", "Auto switches to lighter effects by itself when this Mac can’t keep the glass smooth. Light: no live blur or pointer light — fastest.", sel("effects", [{ value: "auto", label: "Auto" }, { value: "full", label: "Full" }, { value: "light", label: "Light (fastest)" }])),
      row("Compact mode", "Tighter spacing for small panels", sw("compact")),
      row("Christmas theme \u{1F384}", "Festive colours, twinkling lights and a little hat. Turning it off brings back your previous colours.", (() => {
        const t = toggle(S.get("holiday.enabled"), (v) => { L.holiday.setEnabled(v); paint(); custom.value = S.get("accent"); });
        L.bus.on("pref:holiday.enabled", (v) => t.set(v));
        return t;
      })()),
      row("Snowfall \u2744\ufe0f", "Gentle snow while the Christmas theme is on", sw("holiday.snow")),
      ...discordRows(),
      row("Snowman \u2603\ufe0f", "A little snowman in the bottom corner while the Christmas theme is on. He waves now and then and hops when you click him.", sw("holiday.snowman")));
  }

  /* Discord Rich Presence (only when this build has a Discord application ID) */
  function discordRows() {
    if (!L.discord || !L.discord.configured) return [];
    const status = h("div", { class: "set-desc" });
    const paint = (st) => {
      const t = { connected: "Connected — your profile shows DPtoolkit.", waiting: "Discord isn’t open. DPtoolkit connects as soon as it is.", connecting: "Connecting…", off: "Off." }[st.status] || "";
      status.textContent = t;
      status.style.color = st.status === "connected" ? "var(--ok)" : "";
    };
    L.bus.on("discord:state", paint);
    paint(L.discord.state);
    const main = row("Show on Discord", null, sw("discord.enabled"));
    main.querySelector(".set-text").appendChild(h("div", { class: "set-desc" }, "Your Discord profile shows “Playing DPtoolkit” while the panel is open. Project and comp names are never shared."));
    main.querySelector(".set-text").appendChild(status);
    return [main, row("Show what I’m doing", "For example “Adding motion in After Effects”, based on the tab you use", sw("discord.showTool"))];
  }

  function presets() {
    const storage = pathRow(() => L.library.root, async (d) => {
      if (!(await confirm("Move preset library?", `Your presets will be moved to “${d}/DPtoolkit Presets”.`, { ok: "Move" }))) return;
      const t = L.library.relocate(d);
      toast("Library moved to " + t, { type: "success" });
      L.tabs.presets && L.tabs.presets.render && L.tabs.presets.render();
    }, "Choose a folder for your preset library");
    const ovPath = pathRow(() => L.overlays.root(), (d) => { S.set("overlays.folder", d); toast("Overlay folder changed. Your files stay where they are.", { type: "success" }); }, "Choose your overlay folder");
    const ovDefault = button({ label: "Default", kind: "ghost", class: "btn-sm", tip: "Use the Overlays folder inside the preset library", onClick: () => { S.set("overlays.folder", ""); ovPath.refresh(); } });
    ovPath.appendChild(ovDefault);
    const ovProj = h("input", { class: "input", value: S.get("overlays.projectFolder"), style: { width: "150px" } });
    ovProj.addEventListener("change", () => S.set("overlays.projectFolder", ovProj.value.trim() || "DPtoolkit Overlays"));
    return section("Presets", { icon: "presets" },
      row("Auto Stretch", "Fit preset animation to each selected clip’s duration", sw("presets.autoStretch")),
      row("Default application mode", null, sel("presets.mode", [{ value: "fit", label: "Fit to clip" }, { value: "start", label: "Start of clip" }, { value: "end", label: "End of clip" }, { value: "cti", label: "Current time" }, { value: "original", label: "Original timing" }])),
      row("Existing animation", "When a preset animates properties that already have keyframes", sel("presets.conflict", [{ value: "ask", label: "Ask me" }, { value: "merge", label: "Keep both" }, { value: "replace", label: "Replace existing" }, { value: "skip", label: "Skip layer" }])),
      row("Snap keyframes to frames", "Retimed keyframes land on whole frames when possible", sw("presets.snap")),
      row("Preset storage location", "Kept outside the extension, so updates never touch it", storage, { stack: true }),
      row("Overlay folder", "Videos and images for Presets › Overlays. Any folder works — for example one on an external drive. Blend modes are picked from folder and file names.", ovPath, { stack: true }),
      row("Overlay scaling", "How overlays fit the composition", sel("overlays.fit", [{ value: "cover", label: "Fill comp" }, { value: "contain", label: "Fit inside comp" }, { value: "stretch", label: "Stretch to comp" }])),
      row("Project panel folder for overlays", null, ovProj),
      row("Preset library", null, h("div", { class: "row" },
        button({ icon: "download", label: "Export", class: "btn-sm", onClick: async () => { const d = L.dialogs.saveFile({ title: "Export preset library", name: "DPtoolkit Presets.dplib", types: ["dplib"] }); if (d) { const r = await L.library.exportLibrary(/\.(dplib|lumolib)$/i.test(d) ? d : d + ".dplib"); toast(`Exported ${r.presets} presets.`, { type: "success" }); } } }),
        button({ icon: "upload", label: "Import", class: "btn-sm", onClick: async () => { const f = L.dialogs.openFiles({ multiple: false, title: "Import library", types: ["dplib", "lumolib", "zip"] })[0]; if (f) { const r = await L.library.importLibrary(f, "merge"); toast(`Imported ${r.added} presets.`, { type: "success" }); } } }))));
  }

  function graphs() {
    const cur = h("span", { class: "mono muted", style: { fontSize: "11px" } }, L.graphs.Bezier.css(S.get("graphs.defaultCurve")));
    return section("Graphs", { icon: "graphs" },
      row("Default curve", "Used by Reset in the graph editor", h("div", { class: "row" }, cur, button({ label: "Use editor curve", class: "btn-sm", onClick: () => { const c = S.get("graphs.lastCurve"); if (c) { S.set("graphs.defaultCurve", c); cur.textContent = L.graphs.Bezier.css(c); toast("Default curve updated.", { type: "success" }); } } })), { stack: true }),
      row("Animated preview", null, sw("graphs.preview")),
      row("Graph library", null, h("div", { class: "row" },
        button({ icon: "download", label: "Export", class: "btn-sm", onClick: () => { const d = L.dialogs.saveFile({ title: "Export graphs", name: "DPtoolkit Graphs.json", types: ["json"] }); if (d) { const r = L.graphs.exportTo(/\.json$/i.test(d) ? d : d + ".json"); toast(`Exported ${r.count} graphs.`, { type: "success" }); } } }),
        button({ icon: "upload", label: "Import", class: "btn-sm", onClick: () => { const f = L.dialogs.openFiles({ multiple: false, title: "Import graphs", types: ["json"] })[0]; if (f) { const r = L.graphs.importFrom(f); toast(`Imported ${r.added} graphs.`, { type: "success" }); } } }))));
  }

  function media() {
    const projFolder = h("input", { class: "input", value: S.get("media.projectFolder"), style: { width: "150px" } });
    projFolder.addEventListener("change", () => S.set("media.projectFolder", projFolder.value.trim() || "DPtoolkit Imports"));
    return section("Media", { icon: "import" },
      row("Default video quality", "Footage is never upscaled", sel("media.quality", [{ value: "best", label: "Best available" }, { value: "4k", label: "4K" }, { value: "1080", label: "1080p" }, { value: "720", label: "720p" }])),
      row("Default download folder", null, pathRow(() => S.get("media.folder") || L.paths.downloads, (d) => S.set("media.folder", d), "Choose the download folder"), { stack: true }),
      row("Sound Only", "Retrieve audio and convert to WAV by default", sw("media.soundOnly")),
      row("Smooth for Editing", "Convert variable frame rate to constant by default", sw("media.smooth")),
      row("Conversion format", "Used only when conversion is needed", sel("media.editCodec", [{ value: "h264", label: "H.264 (small)" }, { value: "prores", label: "ProRes 422 (smooth scrubbing)" }])),
      row("Place in composition", "Add imported media at the playhead of the active comp", sw("media.autoPlace")),
      row("Project panel folder", null, projFolder));
  }

  /* ------------------------------------------------------------ license */
  function license() {
    const box = h("div");
    const fmt = (t) => (t ? new Date(t).toLocaleString() : "\u2014");
    const render = () => {
      const i = L.license.info();
      const label = i.state === "active" ? (i.trial ? "Trial — ends " + fmt(i.offlineUntil) : "Activated on this Mac") : i.state === "expired" ? (i.trial ? "Trial ended" : "Needs an online check") : "Not activated";
      L.ui.clear(box).append(h("div", { class: "kv" },
        h("span", { class: "k" }, "Status"), h("span", { class: "v lic-status", style: { color: i.state === "active" ? "var(--ok)" : "var(--warn)" } }, label),
        h("span", { class: "k" }, "Key"), h("span", { class: "v mono" }, i.keyHint || "\u2014"),
        h("span", { class: "k" }, "Activated"), h("span", { class: "v" }, fmt(i.activatedAt)),
        h("span", { class: "k" }, "Last verified"), h("span", { class: "v" }, fmt(i.lastCheck)),
        h("span", { class: "k" }, i.trial ? "Trial ends" : "Works offline until"), h("span", { class: "v" }, fmt(i.offlineUntil))));
    };
    render();
    L.bus.on("license:changed", render);
    return section("License", { icon: "key" },
      box,
      h("div", { class: "hint", style: { marginTop: "8px" } }, "Your lifetime key works on one Mac at a time. DPtoolkit checks it in the background; without internet it keeps working for up to 30 days after the last check."),
      row("Verify now", null, button({ icon: "refresh", label: "Check", class: "btn-sm", onClick: async () => {
        const st = await L.license.refresh();
        render();
        if (st.state === "active" && !st.offline) toast("Your license is active.", { type: "success" });
        else if (st.offline) toast("Couldn\u2019t reach the license server. DPtoolkit keeps working offline for now.", { type: "warning" });
      } })),
      row("Move to another Mac", "Frees your key so you can activate it on a different Mac. DPtoolkit locks on this Mac.", button({ label: "Deactivate this Mac\u2026", kind: "danger", class: "btn-sm", onClick: async () => {
        if (!(await confirm("Deactivate this Mac?", "DPtoolkit will stop working here until you enter your key again. You can then activate your key on another Mac.", { danger: true, ok: "Deactivate" }))) return;
        await L.license.deactivate();
        close();
        L.license.showGate({ message: "DPtoolkit was deactivated on this Mac. You can now activate your key on another Mac." });
      } }), { stack: true }));
  }

  let updStatus, prevBtn;
  function updates() {
    updStatus = h("div", { class: "hint" });
    const renderStatus = (st) => {
      const m = { idle: "", checking: "Checking…", uptodate: "You’re up to date.", available: `Version ${st.info && st.info.version} is available.`, downloading: "Downloading update…", verifying: "Verifying…", staging: "Preparing…", ready: "Update ready — restart After Effects.", error: "Couldn’t check: " + (st.error || ""), unconfigured: "Automatic updates aren’t available in this build." };
      updStatus.textContent = m[st.status] || "";
      updStatus.style.color = st.status === "error" ? "var(--err)" : st.status === "available" || st.status === "ready" ? "var(--accent)" : "";
    };
    L.bus.on("update:state", renderStatus);
    renderStatus(L.updater.state);
    const prev = L.updater.previousVersion();
    prevBtn = button({ icon: "reset", label: prev ? `Restore ${prev.label}` : "No previous version", class: "btn-sm", disabled: !prev, onClick: async () => {
      const p = L.updater.previousVersion();
      if (!(await confirm("Restore previous version?", `${p.label} will be used the next time After Effects starts (or when you reload the panel). Your presets and settings are kept.`, { ok: "Restore" }))) return;
      L.updater.restorePrevious();
      toast("Restart After Effects or reload the panel to finish.", { type: "success", title: "Restore scheduled", action: { label: "Reload now", fn: () => location.reload() } });
    } });
    const kv = h("div", { class: "kv" },
      h("span", { class: "k" }, "Version"), h("span", { class: "v" }, `${L.version} (${L.boot.source === "builtin" ? "installed" : "updated"})`),
      h("span", { class: "k" }, "Extension shell"), h("span", { class: "v" }, L.boot.shell.shellVersion),
      h("span", { class: "k" }, "Last check"), h("span", { class: "v" }, S.get("updates.lastCheck") ? new Date(S.get("updates.lastCheck")).toLocaleString() : "never"));
    return section("Updates", { icon: "update" },
      kv,
      row("Check for updates", null, h("div", { class: "row" }, button({ icon: "refresh", label: "Check now", class: "btn-sm", onClick: async () => {
        const info = await L.updater.check({ manual: true });
        if (!info) toast(`DPtoolkit ${L.version} is the latest version.`, { type: "success" });
        else { close(); L.showUpdateCard(info, L.updater.state.status === "ready" ? "ready" : undefined); }
      } })), {}),
      updStatus,
      row("Automatic update checks", "On start and every few hours while After Effects runs", sw("updates.auto")),
      row("Changelog", null, button({ icon: "clock", label: "View", class: "btn-sm", onClick: showChangelog })),
      row("Previous version", "Roll back if something isn’t right", prevBtn, { stack: true }));
  }

  let depsEl, logBox;
  async function renderDeps() {
    if (!depsEl) return;
    const st = await L.tools.status();
    L.ui.clear(depsEl);
    for (const k of ["ffmpeg", "ffprobe", "ytdlp"]) {
      const t = st[k];
      depsEl.appendChild(h("div", { class: "dep-row" }, h("span", { class: "dep-dot" + (t.path ? " ok" : "") }),
        h("div", { class: "grow", style: { minWidth: 0 } }, h("div", { class: "dep-name" }, t.label, t.version ? h("span", { class: "muted mono", style: { fontWeight: 400, marginLeft: "6px", fontSize: "10.5px" } }, String(t.version).slice(0, 24)) : null),
          h("div", { class: "dep-meta", tip: t.path || "" }, t.path || `Not installed — needed for ${t.purpose}`)),
        k !== "ffprobe" ? button({ icon: t.path ? "refresh" : "download", label: t.path ? "Update" : "Install", class: "btn-sm", tip: t.path && !t.path.startsWith(L.paths.bin) ? "Installs DPtoolkit’s own copy (yours stays untouched)" : undefined, onClick: () => installTool(k) }) : null,
        button({ icon: "more", kind: "ghost", class: "btn-sm", tip: "Use a custom path", onClick: () => { const f = L.dialogs.openFiles({ multiple: false, title: `Locate ${t.label}` })[0]; if (f) { if (!L.tools.isExec(f)) { toast("That file isn’t an executable program.", { type: "error" }); return; } S.set("tools." + k, f); renderDeps(); } } })));
    }
  }

  function advanced() {
    depsEl = h("div");
    logBox = h("div", { class: "log-box" });
    const conn = h("div", { class: "hint" });
    const renderConn = () => { conn.textContent = L.status.connected ? `Connected — ${L.status.comp ? "active comp “" + L.status.comp.name + "”" : "no active composition"}` : "Not connected. Make sure the panel is opened from Window › Extensions in After Effects."; conn.style.color = L.status.connected ? "var(--ok)" : "var(--err)"; };
    L.bus.on("status", renderConn);
    renderConn();
    const refreshLog = () => { logBox.textContent = L.log.recent().slice(-200).join("\n"); logBox.scrollTop = logBox.scrollHeight; };
    return section("Advanced", { icon: "settings" },
      row("Report a problem", L.report && L.report.canSend ? "Something not working? Send it straight to the DPtoolkit team." : "Something not working? Make a report to send to the DPtoolkit team.", button({ icon: "flag", label: "Report…", class: "btn-sm", onClick: () => L.report.open() }), {}),
      row("After Effects connection", null, button({ icon: "refresh", label: "Reconnect", class: "btn-sm", onClick: async () => { await L.host.ready(); toast("Connected.", { type: "success" }); } }), {}), conn,
      row("Dependencies", "Used for media import, conversion and bad frame detection. Installed into DPtoolkit’s own folder.", depsEl, { stack: true }),
      row("Error logs", null, h("div", { class: "row" }, button({ icon: "refresh", kind: "ghost", class: "btn-sm", tip: "Refresh", onClick: refreshLog }), button({ icon: "copy", kind: "ghost", class: "btn-sm", tip: "Copy log", onClick: async () => { try { await navigator.clipboard.writeText(L.log.recent().join("\n")); } catch (e) { if (L.isMac) { const p = L.node.cp.spawn("/usr/bin/pbcopy"); p.stdin.end(L.log.recent().join("\n")); } } toast("Log copied.", { type: "success", duration: 1500 }); } }), button({ icon: "reveal", kind: "ghost", class: "btn-sm", tip: "Show log file", onClick: () => L.revealPath(L.log.file) }))),
      logBox,
      row("Settings", "Back up or move your preferences", h("div", { class: "row" },
        button({ icon: "download", label: "Export", class: "btn-sm", onClick: () => { const d = L.dialogs.saveFile({ title: "Export settings", name: "DPtoolkit Settings.json", types: ["json"] }); if (d) { L.fsx.writeJSON(/\.json$/i.test(d) ? d : d + ".json", { format: "dptoolkit-settings", version: 1, prefs: S.all() }); toast("Settings exported.", { type: "success" }); } } }),
        button({ icon: "upload", label: "Import", class: "btn-sm", onClick: () => { const f = L.dialogs.openFiles({ multiple: false, title: "Import settings", types: ["json"] })[0]; if (!f) return; const j = L.fsx.readJSON(f, null); if (!j || j.format !== "dptoolkit-settings") throw new Error("This isn’t a DPtoolkit settings file."); S.replace(j.prefs); toast("Settings imported. Some changes apply after reloading the panel.", { type: "success", action: { label: "Reload", fn: () => location.reload() } }); } }))),
      row("Reset settings", "Restore all preferences to defaults. Presets and graphs are not affected.", button({ label: "Reset…", kind: "danger", class: "btn-sm", onClick: async () => { if (await confirm("Reset all settings?", "Preferences return to their defaults. Your presets, graphs and downloads are kept.", { danger: true, ok: "Reset" })) { S.reset(); toast("Settings reset.", { type: "success", action: { label: "Reload panel", fn: () => location.reload() } }); } } })),
      row("Data folder", L.paths.data, button({ icon: "reveal", kind: "ghost", class: "btn-sm", tip: "Show in Finder", onClick: () => L.openPath(L.paths.data) })));
  }

  /* ------------------------------------------------------------ panel */
  function build() {
    body = h("div", { class: "settings-body" });
    navEl = h("div", { class: "settings-nav chips" });
    panel = h("div", { class: "settings", role: "dialog", "aria-label": "Settings" },
      h("div", { class: "settings-head" }, button({ icon: "chevronLeft", kind: "ghost", tip: "Back", onClick: close }), h("div", { class: "title" }, "Settings"),
        h("span", { class: "muted mono", style: { fontSize: "10.5px" } }, "DPtoolkit " + L.version)),
      navEl, body);
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && panel.classList.contains("open") && !document.querySelector(".dialog-back,.menu")) close(); });
    return panel;
  }
  let built = false;
  function render() {
    if (built) return;
    built = true;
    sections = Object.assign({ appearance: appearance(), presets: presets(), graphs: graphs(), media: media() }, L.license && L.license.enabled ? { license: license() } : {}, { updates: updates(), advanced: advanced() });
    const labels = { appearance: "Appearance", presets: "Presets", graphs: "Graphs", media: "Media", license: "License", updates: "Updates", advanced: "Advanced" };
    for (const k of Object.keys(sections)) {
      sections[k].id = "set-" + k;
      body.appendChild(sections[k]);
      const c = h("button", { class: "chip", type: "button" }, labels[k]);
      c.addEventListener("click", () => jump(k));
      navEl.appendChild(c);
    }
    body.addEventListener("scroll", () => {
      let cur = "appearance";
      for (const k of Object.keys(sections)) if (sections[k].offsetTop - body.scrollTop < 60) cur = k;
      navEl.querySelectorAll(".chip").forEach((c, i) => c.classList.toggle("on", Object.keys(sections)[i] === cur));
    });
    navEl.firstChild.classList.add("on");
    renderDeps();
    logBox.textContent = L.log.recent().slice(-200).join("\n");
  }
  function jump(k) { if (sections[k]) body.scrollTop = sections[k].offsetTop - 8; }
  function open(where) {
    render();
    panel.classList.add("open");
    if (where) setTimeout(() => jump(where), 60);
    const prev = L.updater.previousVersion();
    if (prevBtn) { prevBtn.disabled = !prev; prevBtn.querySelector(".lbl").textContent = prev ? `Restore ${prev.label}` : "No previous version"; }
  }
  function close() { if (panel) panel.classList.remove("open"); }

  L.settings = { build, open, close, installTool, showChangelog };
})();
