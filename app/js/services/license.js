/* DPtoolkit — license activation: lifetime DP- keys, one Mac at a time, server-signed activation stored
 * in ~/Library/Application Support/Lumo/license (outside the extension, so updates never touch it).
 *
 * Offline rules (the server decides the numbers; defaults shown):
 *  • Every activation is an Ed25519-signed token from the license server, bound to this Mac's hardware.
 *  • DPtoolkit re-checks it in the background whenever the panel opens and every 6 hours while it's open.
 *  • If the server can't be reached, DPtoolkit keeps working until 30 days after the last successful check.
 *  • A reset or revocation takes effect at the next successful check; a Mac that stays offline keeps
 *    working until its 30 days run out, then asks to go online.
 * Licensing is switched off entirely until dptoolkit.config.json has license.api and license.publicKey. */
(function () {
  "use strict";
  const L = window.DPtoolkit;
  const { fs, path, crypto, os, cp, https, http } = L.node;
  const CFG = (L.config && L.config.license) || {};
  const API = String(CFG.api || "").trim().replace(/\/+$/, "");
  const PUB = String(CFG.publicKey || "").trim();
  const enabled = !!(API && PUB);
  const DIR = path.join(L.paths.data, "license");
  const FILE = path.join(DIR, "activation.json");
  let clock = () => Date.now();
  const KEY_RE = /^DP-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/;

  /* ------------------------------------------------------------ keys & device */
  function normalizeKey(input) {
    const s = String(input || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (s.length !== 18 || s.slice(0, 2) !== "DP") return null;
    const b = s.slice(2);
    const k = `DP-${b.slice(0, 4)}-${b.slice(4, 8)}-${b.slice(8, 12)}-${b.slice(12, 16)}`;
    return KEY_RE.test(k) ? k : null;
  }
  const keyHint = (k) => "DP-••••-••••-••••-" + k.slice(-4);

  let deviceSource = null, devCache = null;
  function hardwareId() {
    if (deviceSource) return deviceSource();
    if (L.isMac) {
      try {
        const out = cp.execFileSync("/usr/sbin/ioreg", ["-rd1", "-c", "IOPlatformExpertDevice"], { encoding: "utf8", timeout: 5000 });
        const m = /"IOPlatformUUID"\s*=\s*"([0-9A-Fa-f-]{36})"/.exec(out);
        if (m) return "mac:" + m[1].toUpperCase();
      } catch (e) { L.log.warn("license: couldn’t read the hardware ID", e.message); }
    } else if (L.isWin) {
      try {
        const out = cp.execFileSync("reg", ["query", "HKLM\\SOFTWARE\\Microsoft\\Cryptography", "/v", "MachineGuid", "/reg:64"], { encoding: "utf8", timeout: 5000 });
        const m = /MachineGuid\s+REG_SZ\s+\{?([0-9A-Fa-f-]{36})\}?/.exec(out);
        if (m) return "win:" + m[1].toUpperCase();
      } catch (e) { L.log.warn("license: couldn’t read the hardware ID", e.message); }
    }
    const f = path.join(DIR, "device-id");
    let id = "";
    try { id = fs.readFileSync(f, "utf8").trim(); } catch (e) {}
    if (!/^[a-f0-9]{32}$/.test(id)) { id = crypto.randomBytes(16).toString("hex"); L.fsx.ensureDir(DIR); fs.writeFileSync(f, id); }
    return "local:" + id;
  }
  /** SHA-256 of the machine's hardware id (Mac UUID / Windows MachineGuid) — the raw id never leaves the device. */
  function deviceHash() {
    if (!devCache) devCache = crypto.createHash("sha256").update("lumo-device-v1|" + hardwareId()).digest("hex");
    return devCache;
  }
  const deviceName = () => String(os.hostname() || (L.isWin ? "PC" : "Mac")).replace(/\.local$/i, "").slice(0, 64);

  /* ------------------------------------------------------------ signed activation */
  function b64(s) { s = String(s).replace(/-/g, "+").replace(/_/g, "/"); while (s.length % 4) s += "="; return Buffer.from(s, "base64"); }
  function verifyToken(token) {
    const parts = String(token || "").split(".");
    if (parts.length !== 2 || !PUB) return null;
    try {
      if (!crypto.verify(null, Buffer.from(parts[0], "utf8"), crypto.createPublicKey(PUB), b64(parts[1]))) return null;
      const p = JSON.parse(b64(parts[0]).toString("utf8"));
      return p && p.typ === "lumo-activation" && p.v === 1 && typeof p.exp === "number" ? p : null;
    } catch (e) { return null; }
  }
  const read = () => L.fsx.readJSON(FILE, null);
  function write(rec) { L.fsx.ensureDir(DIR); L.fsx.writeJSON(FILE, rec); try { fs.chmodSync(FILE, 0o600); } catch (e) {} }
  function remove() { L.fsx.rm(FILE); }

  /** Local decision, no network: active | expired | clock | invalid | wrong_device | none */
  function evaluate() {
    if (!enabled) return { state: "disabled" };
    const rec = read();
    if (!rec || !rec.token) return { state: "none" };
    const p = verifyToken(rec.token);
    if (!p) return { state: "invalid", rec };
    if (p.dev !== deviceHash()) return { state: "wrong_device", rec };
    const now = clock() / 1000;
    // trials tolerate only a couple of minutes of clock drift; lifetime keys a day
    const slack = p.trial ? 120 : 86400;
    if (now < (rec.maxSeen || 0) / 1000 - slack || now < p.iat - slack) return { state: "clock", rec, p };
    if (now > p.exp) return { state: "expired", rec, p };
    if (!rec.maxSeen || clock() - rec.maxSeen > (p.trial ? 30e3 : 3600e3)) { rec.maxSeen = clock(); try { write(rec); } catch (e) {} }
    return { state: "active", rec, p, needsRefresh: now >= p.ref, offlineUntil: p.exp * 1000, trial: !!p.trial };
  }

  /* ------------------------------------------------------------ server */
  function post(route, body) {
    return new Promise((resolve, reject) => {
      let u;
      try { u = new URL(API + route); } catch (e) { return reject(new Error("The license server address in this build is invalid.")); }
      const local = /^(localhost|127\.0\.0\.1)$/.test(u.hostname);
      if (u.protocol !== "https:" && !local) return reject(new Error("The license server must use HTTPS."));
      const data = Buffer.from(JSON.stringify(body));
      const lib = u.protocol === "https:" ? https : http;
      const fail = (e) => reject(Object.assign(new Error("Couldn’t reach the license server. Check your internet connection and try again."), { network: true, cause: e && e.message }));
      // plain options object: CEP's Node doesn't recognise the browser's URL class as a URL
      const opts = { protocol: u.protocol, hostname: u.hostname, port: u.port || undefined, path: u.pathname + u.search, method: "POST", timeout: 15000,
        headers: { "Content-Type": "application/json", "Content-Length": data.length, "User-Agent": `DPtoolkit/${L.version}` } };
      const req = lib.request(opts, (res) => {
        let buf = "";
        res.on("data", (d) => { if (buf.length < 50000) buf += d; });
        res.on("end", () => { let j = null; try { j = JSON.parse(buf); } catch (e) {} resolve({ status: res.statusCode, data: j || {} }); });
        res.on("error", fail);
      });
      req.on("timeout", () => req.destroy(new Error("timed out")));
      req.on("error", fail);
      req.end(data);
    });
  }
  const DEFINITIVE = [400, 403, 404];

  async function activate(rawKey) {
    if (!enabled) return { state: "disabled" };
    const key = normalizeKey(rawKey);
    if (!key) throw Object.assign(new Error("That isn’t a complete DPtoolkit key. Keys look like DP-XXXX-XXXX-XXXX-XXXX."), { code: "invalid_key" });
    const r = await post("/v1/activate", { key, device: deviceHash(), deviceName: deviceName(), appVersion: L.version });
    if (r.status === 200 && r.data.token) {
      const p = verifyToken(r.data.token);
      if (!p || p.dev !== deviceHash()) throw new Error("The license server’s answer couldn’t be verified. Please update DPtoolkit, or contact us.");
      write({ version: 1, token: r.data.token, keyHint: keyHint(key), activatedAt: clock(), lastCheck: clock(), maxSeen: clock() });
      L.log.info("license: activated", keyHint(key));
      const st = evaluate();
      L.bus.emit("license:changed", st);
      return st;
    }
    if (r.status === 429) throw Object.assign(new Error(r.data.message || "Too many attempts. Please wait a little and try again."), { code: "rate_limited" });
    throw Object.assign(new Error(r.data.message || `The license server answered with an error (${r.status}). Please try again later.`), { code: r.data.error || "server_error" });
  }

  let refreshing = null;
  /** Online check. Never throws: on network trouble the local activation keeps working until it expires. */
  function refresh() {
    if (!enabled) return Promise.resolve({ state: "disabled" });
    if (refreshing) return refreshing;
    refreshing = (async () => {
      const rec = read();
      if (!rec || !rec.token) return { state: "none" };
      let r;
      try { r = await post("/v1/validate", { token: rec.token, device: deviceHash(), appVersion: L.version }); }
      catch (e) { L.log.warn("license: check skipped —", e.cause || e.message); rec.lastAttempt = clock(); write(rec); return Object.assign(evaluate(), { offline: true }); }
      if (r.status === 200 && r.data.token && verifyToken(r.data.token)) {
        Object.assign(rec, { token: r.data.token, lastCheck: clock(), maxSeen: clock() });
        write(rec);
        const st = evaluate();
        L.bus.emit("license:changed", st);
        return st;
      }
      if (DEFINITIVE.includes(r.status)) {
        remove();
        L.log.warn("license: ended by server —", r.data.error || r.status);
        const res = { state: "none", ended: r.data.error || "deactivated", message: r.data.message || "This Mac is no longer activated." };
        L.bus.emit("license:ended", res);
        return res;
      }
      rec.lastAttempt = clock(); write(rec);
      return Object.assign(evaluate(), { offline: true, serverMessage: r.data.message });
    })().finally(() => { refreshing = null; });
    return refreshing;
  }

  async function deactivate() {
    const rec = read();
    if (!rec || !rec.token) { remove(); return true; }
    const r = await post("/v1/deactivate", { token: rec.token, device: deviceHash() });
    if (r.status === 200 || DEFINITIVE.includes(r.status)) { remove(); L.bus.emit("license:changed", { state: "none" }); L.log.info("license: deactivated on this Mac"); return true; }
    throw new Error(r.data.message || "Couldn’t deactivate right now. Please try again later.");
  }

  /* ------------------------------------------------------------ activation screen */
  let gate = null, gateResolve = null;
  function formatInput(v) {
    let s = String(v || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (s.slice(0, 2) === "DP") s = s.slice(2);
    else if (s === "D") return "D";
    s = s.slice(0, 16);
    const groups = s.match(/.{1,4}/g) || [];
    return "DP-" + groups.join("-");
  }
  function supportLine() { return CFG.support ? ` Need help? ${CFG.support}` : ""; }
  const NOTICES = {
    expired: "DPtoolkit couldn’t reach the license server for a while. Connect to the internet and click Try again — your key isn’t needed.",
    clock: "Your Mac’s date and time look wrong, so DPtoolkit can’t check its license offline. Fix the clock or connect to the internet, then click Try again.",
    invalid: "The saved activation is damaged. Enter your key to activate again.",
    wrong_device: "This activation belongs to a different Mac. Enter your key to activate this Mac.",
    trial_ended: "Your DPtoolkit trial has ended. Enter a lifetime key to keep using DPtoolkit.",
    tampered: "DPtoolkit was modified and has been locked for your safety. Please reinstall the original DPtoolkit from your purchase, then open it again."
  };

  /** Shows the activation screen over everything. Resolves once DPtoolkit is active again. */
  function showGate(opts = {}) {
    if (gate) { if (opts.message) setNotice(opts.message); return new Promise((res) => { const prev = gateResolve; gateResolve = (v) => { if (prev) prev(v); res(v); }; }); }
    const { h, ico } = L.ui;
    const input = h("input", { class: "lg-input", type: "text", placeholder: "DP-XXXX-XXXX-XXXX-XXXX", maxlength: "40", spellcheck: "false", autocomplete: "off", autocapitalize: "characters", "aria-label": "License key" });
    const btn = h("button", { class: "btn btn-primary lg-btn", type: "button", disabled: true }, h("span", { class: "lbl" }, "Activate"));
    const err = h("div", { class: "lg-error", role: "alert" });
    const notice = h("div", { class: "lg-notice" });
    const retry = h("button", { class: "btn lg-retry", type: "button" }, h("span", { class: "lbl" }, "Try again"));
    // updates stay reachable while DPtoolkit is locked, so a fix can always be installed from here
    const upd = h("button", { class: "btn lg-retry", type: "button" }, h("span", { class: "lbl" }, "Install update"));
    upd.hidden = true;
    const offUpd = L.bus.on("update:available", (info) => {
      if (!info || !info.version) return;
      upd.hidden = false;
      upd.querySelector(".lbl").textContent = "Install update " + info.version;
      upd.onclick = async () => {
        upd.disabled = true; upd.querySelector(".lbl").textContent = "Installing…";
        try { await L.updater.install(info); upd.querySelector(".lbl").textContent = "Restarting DPtoolkit…"; setTimeout(() => location.reload(), 400); }
        catch (e) { err.textContent = e.message; upd.disabled = false; upd.querySelector(".lbl").textContent = "Install update " + info.version; }
      };
    });
    if (L.updater && L.updater.check) setTimeout(() => { L.updater.check({ manual: true }).catch(() => {}); }, 300);
    const help = h("div", { class: "lg-help" },
      "Your key is in the email from Payhip after your purchase, and in your Payhip library. It looks like DP-XXXX-XXXX-XXXX-XXXX." + supportLine());
    help.hidden = true;
    const card = h("div", { class: "lg-card", role: "dialog", "aria-modal": "true", "aria-label": "Activate DPtoolkit" },
      h("div", { class: "lg-logo" }, ico("logo", 46)),
      h("div", { class: "lg-title" }, "Activate DPtoolkit"),
      h("div", { class: "lg-sub" }, "Enter the license key from your purchase. You only need to do this once on this Mac."),
      notice,
      h("div", { class: "lg-field" }, ico("key", 15), input),
      err, btn, retry, upd,
      h("div", { class: "lg-foot" },
        h("span", null, "Lifetime license · one Mac at a time"),
        h("button", { class: "lg-link", type: "button", onClick: () => { help.hidden = !help.hidden; } }, "Where’s my key?")),
      help);
    gate = h("div", { class: "license-gate" }, card);
    function setNotice(m) { notice.textContent = m || ""; notice.hidden = !m; }
    setNotice(opts.message || NOTICES[opts.reason] || "");
    retry.hidden = !(opts.reason === "expired" || opts.reason === "clock");
    if (opts.reason === "tampered") { input.parentNode.hidden = true; btn.hidden = true; retry.hidden = true; help.hidden = true; } // a key can't fix tampering — show it as a lock

    const update = () => {
      const pos = input.selectionStart === input.value.length;
      const f = formatInput(input.value);
      if (f !== input.value) { input.value = f; if (pos) input.setSelectionRange(f.length, f.length); }
      btn.disabled = !normalizeKey(input.value);
      err.textContent = "";
    };
    input.addEventListener("input", update);
    input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !btn.disabled) btn.click(); });
    const busy = (on, label) => { btn.classList.toggle("busy", on); btn.disabled = on || !normalizeKey(input.value); input.disabled = on; btn.querySelector(".lbl").textContent = label; };
    btn.addEventListener("click", async () => {
      busy(true, "Activating…");
      try {
        await activate(input.value);
        success();
      } catch (e) {
        err.textContent = e.message;
        busy(false, "Activate");
        card.classList.remove("shake"); void card.offsetWidth; card.classList.add("shake");
        input.focus();
      }
    });
    retry.addEventListener("click", async () => {
      retry.disabled = true; retry.querySelector(".lbl").textContent = "Checking…";
      const st = await refresh();
      retry.disabled = false; retry.querySelector(".lbl").textContent = "Try again";
      if (st.state === "active") success();
      else if (st.ended) { setNotice(st.message); retry.hidden = true; }
      else err.textContent = st.offline ? "Still can’t reach the license server. Check your internet connection." : (NOTICES[st.state] || "Couldn’t verify the license.");
    });
    function success() {
      card.classList.add("done");
      const now = evaluate();
      const trialEnd = now.trial ? new Date(now.offlineUntil).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : null;
      L.ui.clear(card).append(h("div", { class: "lg-check" }, ico("check", 28)), h("div", { class: "lg-title" }, trialEnd ? "Your trial has started" : "DPtoolkit is activated"),
        h("div", { class: "lg-sub" }, trialEnd ? "Enjoy DPtoolkit until " + trialEnd + "." : "Thanks for supporting D & P. Enjoy!"));
      setTimeout(() => {
        gate.classList.add("out");
        setTimeout(() => { offUpd(); if (gate) gate.remove(); gate = null; const r = gateResolve; gateResolve = null; if (r) r(evaluate()); }, 260);
      }, 900);
      schedule();
    }
    document.body.appendChild(gate);
    requestAnimationFrame(() => gate.classList.add("in"));
    setTimeout(() => input.focus(), 60);
    return new Promise((res) => { gateResolve = res; });
  }

  /* ------------------------------------------------------------ lifecycle */
  let timer = null;
  function schedule() {
    clearInterval(timer);
    const trial = !!evaluate().trial;
    // trials are watched every 20 seconds so DPtoolkit locks right when the trial ends
    timer = setInterval(() => { const st = evaluate(); if (st.state === "active" && st.needsRefresh) refresh(); else if (st.state !== "active" && st.state !== "disabled" && !gate) ensure(); }, trial ? 20 * 1000 : 15 * 60 * 1000);
    if (timer && timer.unref) timer.unref();
  }
  L.bus.on("license:ended", (r) => { if (!gate) showGate({ message: r.message }); });

  /** Called once at start-up. Resolves when DPtoolkit may be used. */
  async function ensure() {
    if (window.DP_INTEGRITY && !window.DP_INTEGRITY.ok) return showGate({ reason: "tampered" });
    if (!enabled) return { state: "disabled" };
    let st = evaluate();
    if (st.state === "active") { refresh(); schedule(); return st; }
    if (st.state === "wrong_device" || st.state === "invalid") { remove(); return showGate({ reason: st.state }); }
    if (st.state === "expired" || st.state === "clock") {
      const wasTrial = !!(st.p && st.p.trial);
      const r = await refresh();
      if (r.state === "active") { schedule(); return r; }
      if (r.ended) return showGate({ message: r.message });
      if (wasTrial && st.state === "expired") { remove(); return showGate({ reason: "trial_ended" }); }
      return showGate({ reason: st.state });
    }
    return showGate({});
  }

  function info() {
    const st = evaluate();
    const rec = st.rec || read() || {};
    return { enabled, state: st.state, trial: !!(st.p && st.p.trial), keyHint: rec.keyHint || null, activatedAt: rec.activatedAt || null, lastCheck: rec.lastCheck || null, offlineUntil: st.offlineUntil || (st.p ? st.p.exp * 1000 : null), api: API };
  }

  L.license = { enabled, ensure, activate, refresh, deactivate, evaluate, info, showGate, normalizeKey, formatInput, deviceHash, verifyToken, paths: { dir: DIR, file: FILE },
    _setDeviceSource(fn) { deviceSource = fn; devCache = null; }, _setClock(fn) { clock = fn || (() => Date.now()); } };
})();
