/* DPtoolkit — Report a problem. Collects what's needed to see what went wrong (versions, comp settings,
   DPtoolkit settings, the panel's recent log) — never the licence key and nothing from the user's files —
   and sends it to the DPtoolkit team's Discord channel (webhook in dptoolkit.config.json → report.webhook),
   or saves it as a text file the user can send themselves. */
(function () {
  "use strict";
  const L = window.DPtoolkit;
  const { os, https, path } = L.node;
  const { h, ico, toast, dialog } = L.ui;
  const CFG = (L.config && L.config.report) || {};
  const errors = []; // the last error messages the panel showed
  let lastSent = 0;

  function noteError(title, message) {
    errors.push(`${new Date().toISOString().slice(11, 19)} ${title ? title + ": " : ""}${String(message || "").slice(0, 400)}`);
    if (errors.length > 8) errors.shift();
  }

  /** Remove anything private: licence keys, tokens, the user's name in paths. */
  function redact(s) {
    const home = os.homedir();
    let out = String(s);
    if (home && home.length > 3) out = out.split(home).join("~");
    out = out.replace(/DP-[A-Z0-9]{4}(-[A-Z0-9]{4}){3}/g, "DP-****-****-****-****");
    out = out.replace(/[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{8,}/g, "[token removed]");
    out = out.replace(/https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/\S+/g, "[webhook removed]");
    out = out.replace(/\/Users\/[^/\s"']+/g, "/Users/…");
    return out;
  }

  async function macVersion() {
    if (!L.isMac) return `${os.type()} ${os.release()}`;
    try { const r = await L.run("/usr/bin/sw_vers", ["-productVersion"]); if (r.stdout.trim()) return "macOS " + r.stdout.trim(); } catch (e) {}
    try { return "macOS (Darwin " + os.release() + ")"; } catch (e) { return "macOS (Darwin " + os.release() + ")"; }
  }

  /** The report text. o = { text, contact } */
  async function build(o = {}) {
    let ae = null;
    try { ae = await L.host.call("ping", {}, { quiet: true }); } catch (e) {}
    const st = L.status || {};
    const prefs = (() => { try { const p = L.store.all(); delete p.license; delete p.tools; return p; } catch (e) { return {}; } })();
    const tools = [];
    try { for (const n of ["ffmpeg", "ffprobe", "ytdlp"]) { const v = await L.tools.version(n); tools.push(`${n}: ${v ? v.version || "found" : "not installed"}`); } } catch (e) {}
    try { const c = L.captions && L.captions.status(); if (c) tools.push(`whisper.cpp: ${c.whisper ? "installed" : "not installed"}, model ${c.model}${c.models[c.model] ? "" : " (not downloaded)"}`); } catch (e) {}
    let licence = "not used";
    try { if (L.license && L.license.enabled) { const i = L.license.info && L.license.info(); licence = i.state === "active" ? (i.trial ? "trial" : "activated") : `not activated (${i.state})`; } } catch (e) {}
    const cpu = (os.cpus() || [])[0];
    const lines = [
      "DPTOOLKIT PROBLEM REPORT",
      `Made: ${new Date().toISOString()}`,
      "",
      "WHAT WENT WRONG",
      String(o.text || "").trim() || "(nothing written)",
      "",
      `Contact: ${String(o.contact || "").trim() || "-"}`,
      "",
      "SYSTEM",
      `DPtoolkit ${L.version} (${L.boot.source || "payload"}), shell ${(L.boot.shell && L.boot.shell.shellVersion) || "?"}`,
      `After Effects: ${ae && ae.ae ? `${ae.ae}${ae.build ? " build " + ae.build : ""}` : "not connected"}`,
      `${await macVersion()} · ${process.arch} · ${cpu ? cpu.model : "?"} · ${Math.round(os.totalmem() / 1073741824)} GB RAM`,
      `Licence: ${licence}`,
      "",
      "PANEL",
      `Tab: ${L.currentTab ? L.currentTab() : "?"} · panel ${window.innerWidth}×${window.innerHeight}`,
      st.comp ? `Comp: ${st.comp.width}×${st.comp.height}, ${Math.round(st.comp.fps * 1000) / 1000} fps, ${st.comp.duration.toFixed(2)} s · ${st.selected} layer(s) selected (${st.firstType || "-"})` : "Comp: none open",
      ...tools,
      "",
      "LAST ERRORS SHOWN",
      ...(errors.length ? errors : ["(none)"]),
      "",
      "SETTINGS",
      JSON.stringify(prefs, null, 1),
      "",
      "RECENT LOG",
      ...L.log.recent().slice(-150)
    ];
    return redact(lines.join("\n"));
  }

  function summary(o, report) {
    const ver = (report.match(/^After Effects: (.*)$/m) || [])[1] || "?";
    const sys = (report.match(/^(macOS [^·]*)/m) || [])[1] || "";
    const text = String(o.text || "").trim().replace(/@(everyone|here)/g, "@​$1");
    return `🚩 **Problem report** · DPtoolkit ${L.version} · AE ${ver} · ${sys.trim()}\n>>> ${text.slice(0, 1500)}${o.contact ? `\n\n**Contact:** ${String(o.contact).trim().slice(0, 100)}` : ""}`;
  }

  /** POST to the Discord webhook: a short message plus the full report as a .txt attachment. */
  function post(webhook, content, report) {
    return new Promise((resolve, reject) => {
      const boundary = "----dp" + Math.random().toString(16).slice(2);
      const json = JSON.stringify({ username: "DPtoolkit Reports", content, allowed_mentions: { parse: [] } });
      const body = Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="payload_json"\r\nContent-Type: application/json\r\n\r\n${json}\r\n`),
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="files[0]"; filename="dptoolkit-report.txt"\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n`),
        Buffer.from(report, "utf8"),
        Buffer.from(`\r\n--${boundary}--\r\n`)
      ]);
      const u = new URL(webhook);
      const req = https.request({ hostname: u.hostname, port: u.port || 443, path: u.pathname + u.search, method: "POST", timeout: 20000,
        headers: { "Content-Type": `multipart/form-data; boundary=${boundary}`, "Content-Length": body.length, "User-Agent": `DPtoolkit/${L.version}` } }, (res) => {
        let t = ""; res.on("data", (d) => { t += d; });
        res.on("end", () => res.statusCode >= 200 && res.statusCode < 300 ? resolve() : reject(new Error(res.statusCode === 429 ? "Too many reports right now. Try again in a minute." : `The report couldn’t be sent (HTTP ${res.statusCode}).`)));
      });
      req.on("timeout", () => req.destroy(new Error("The connection timed out.")));
      req.on("error", (e) => reject(new Error("No connection: " + e.message)));
      req.end(body);
    });
  }

  async function send(o) {
    if (!CFG.webhook) throw new Error("Sending isn’t set up in this version of DPtoolkit. Use “Make the report” instead.");
    if (Date.now() - lastSent < 60000) throw new Error("You just sent a report. Wait a minute before sending another one.");
    const report = await build(o);
    await post(CFG.webhook, summary(o, report), report);
    lastSent = Date.now();
  }
  async function save(o) {
    const report = await build(o);
    const dir = path.join(os.homedir(), "Desktop");
    const file = path.join(L.fsx.exists(dir) ? dir : os.homedir(), `DPtoolkit report ${new Date().toISOString().slice(0, 16).replace(/[T:]/g, "-")}.txt`);
    L.node.fs.writeFileSync(file, report);
    return file;
  }

  /** The "Report a problem" dialog. o = { error } pre-fills the text with an error the panel showed. */
  async function open(o = {}) {
    const ta = h("textarea", { class: "input rp-text", rows: 4, placeholder: "e.g. I clicked Generate Captions on two clips and the second one got no captions." });
    if (o.error) ta.value = `I got this error: “${o.error}”\n\nWhat I did: `;
    const contact = h("input", { class: "input", placeholder: "Your Discord name or e-mail (optional, so we can reply)" });
    const body = h("div", { class: "rp" },
      h("p", { class: "hint" }, "DPtoolkit adds what’s needed to see what went wrong: the DPtoolkit and After Effects versions, your macOS version, the open comp’s size and frame rate, your DPtoolkit settings, the last errors and the panel’s recent log. Never your licence key, and nothing from your files."),
      h("div", { class: "field" }, h("label", null, "What went wrong?"), h("span", { class: "hint" }, "What you clicked, and what you expected to happen."), ta),
      h("div", { class: "field" }, contact));
    setTimeout(() => { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }, 80);
    const need = () => { const ok = ta.value.trim().length >= 5; ta.classList.toggle("invalid", !ok); if (!ok) ta.focus(); return ok; };
    const actions = [{ label: "Cancel", value: null }, { label: "Make the report", value: "save", validate: need }];
    if (CFG.webhook) actions.push({ label: "Send to DPtoolkit", primary: true, value: "send", validate: need });
    else actions[1].primary = true;
    const v = await dialog({ title: "Report a problem", icon: "flag", class: "wide", body, actions });
    if (!v) return;
    const data = { text: ta.value, contact: contact.value };
    if (v === "send") {
      try { await send(data); toast("Thanks! Your report was sent to the DPtoolkit team.", { type: "success" }); }
      catch (e) {
        const file = await save(data).catch(() => null);
        toast(e.message, { type: "warning", title: "Not sent", detail: file ? "The report was saved on your Desktop instead." : null, action: file ? { label: "Show", fn: () => L.revealPath(file) } : { label: "OK", fn: () => {} } });
      }
    } else {
      const file = await save(data);
      toast("Report saved on your Desktop.", { type: "success", detail: "Send it to the DPtoolkit team, e.g. in Discord.", action: { label: "Show", fn: () => L.revealPath(file) } });
    }
  }

  /* After Effects panel menu (☰ next to the panel name) */
  function flyout() {
    const cep = window.__adobe_cep__;
    if (!cep || !cep.invokeSync) return;
    try {
      cep.invokeSync("setPanelFlyoutMenu", '<Menu><MenuItem Id="report" Label="Report a problem…" Enabled="true" Checked="false"/><MenuItem Label="---" /><MenuItem Id="settings" Label="Settings" Enabled="true" Checked="false"/></Menu>');
      cep.addEventListener("com.adobe.csxs.events.flyoutMenuClicked", (ev) => {
        let d = ev && ev.data;
        if (typeof d === "string") { try { d = JSON.parse(d); } catch (e) { d = { menuId: (/<menuId>([^<]+)/.exec(d) || [])[1] }; } }
        const id = d && (d.menuId || d.id);
        if (id === "report") open();
        else if (id === "settings") L.settings.open();
      });
    } catch (e) { L.log.warn("flyout menu", e.message); }
  }

  L.report = { open, build, send, save, noteError, redact, summary, flyout, get canSend() { return !!CFG.webhook; } };
  void ico;
})();
