/* DPtoolkit — Discord Rich Presence: shows "Playing DPtoolkit · Editing in After Effects" on the user's Discord profile.
   Talks to the Discord desktop app on the same Mac through its local IPC socket (no internet, no tokens).
   Needs a Discord application ID in dptoolkit.config.json (discord.clientId); without it, this does nothing.
   Users can switch it off in Settings › Appearance. Project and comp names are never shared. */
(function () {
  "use strict";
  const L = window.DPtoolkit;
  let net = null; // loaded when connecting
  const { path, os } = L.node;

  const CFG = (L.config && L.config.discord) || {};
  const OP = { HANDSHAKE: 0, FRAME: 1, CLOSE: 2, PING: 3, PONG: 4 };
  const RETRY_MS = 30 * 1000, MIN_GAP_MS = 15 * 1000;
  const started = Date.now();

  let sock = null, ready = false, buf = null, retryTimer = null, sendTimer = null, lastSent = 0, nonce = 0;
  let activity = "Editing in After Effects";
  const state = { status: "off", error: null };

  const enabled = () => !!CFG.clientId && L.store.get("discord.enabled") !== false;
  function setStatus(status, error) { state.status = status; state.error = error || null; L.bus.emit("discord:state", Object.assign({}, state)); }

  /** Candidate socket paths, like the official clients: $XDG_RUNTIME_DIR, $TMPDIR, $TMP, $TEMP, /tmp, then discord-ipc-0..9. */
  function socketPaths() {
    const env = process.env || {};
    const dirs = [env.XDG_RUNTIME_DIR, env.TMPDIR, env.TMP, env.TEMP, os.tmpdir(), "/tmp"].filter(Boolean);
    const out = [];
    for (const d of Array.from(new Set(dirs))) for (let i = 0; i < 10; i++) out.push(path.join(d, "discord-ipc-" + i));
    return out;
  }

  function encode(op, data) {
    const json = Buffer.from(JSON.stringify(data), "utf8");
    const b = Buffer.alloc(8 + json.length);
    b.writeInt32LE(op, 0); b.writeInt32LE(json.length, 4); json.copy(b, 8);
    return b;
  }
  function onData(chunk) {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 8) {
      const op = buf.readInt32LE(0), len = buf.readInt32LE(4);
      if (buf.length < 8 + len) break;
      let msg = null;
      try { msg = JSON.parse(buf.slice(8, 8 + len).toString("utf8")); } catch (e) {}
      buf = buf.slice(8 + len);
      if (op === OP.PING) { try { sock.write(encode(OP.PONG, msg)); } catch (e) {} continue; }
      if (op === OP.CLOSE) { L.log.warn("discord closed the connection", msg && msg.message); drop(msg && msg.message); continue; }
      if (msg && msg.evt === "READY") { ready = true; setStatus("connected"); push(true); introduce(); continue; }
      if (msg && msg.evt === "ERROR") L.log.warn("discord:", msg.data && msg.data.message);
    }
  }

  function tryConnect(list, i) {
    if (!enabled()) return;
    if (i >= list.length) { setStatus("waiting", "Discord isn’t running"); scheduleRetry(); return; }
    if (!net) { try { net = L.boot.require("net"); } catch (e) { setStatus("waiting", "Can’t reach Discord from this panel"); return; } }
    const s = net.createConnection(list[i]);
    let opened = false;
    s.once("connect", () => {
      opened = true;
      sock = s; buf = Buffer.alloc(0);
      s.on("data", onData);
      s.on("close", () => { if (sock === s) drop(); });
      s.on("error", () => {});
      s.write(encode(OP.HANDSHAKE, { v: 1, client_id: String(CFG.clientId) }));
    });
    s.once("error", () => { if (!opened) { try { s.destroy(); } catch (e) {} tryConnect(list, i + 1); } });
  }
  function connect() {
    clearTimeout(retryTimer);
    if (!enabled() || sock) return;
    setStatus("connecting");
    tryConnect(socketPaths(), 0);
  }
  function scheduleRetry() { clearTimeout(retryTimer); if (enabled()) retryTimer = setTimeout(connect, RETRY_MS); }
  function drop(reason) {
    const s = sock;
    sock = null; ready = false;
    if (s) { try { s.destroy(); } catch (e) {} }
    if (enabled()) { setStatus("waiting", reason || "Discord isn’t running"); scheduleRetry(); }
    else setStatus("off");
  }

  function payload() {
    const showTool = L.store.get("discord.showTool") !== false;
    const a = {
      details: showTool ? activity : "Editing in After Effects",
      state: CFG.state || "All-in-one After Effects toolkit",
      timestamps: { start: Math.floor(started / 1000) },
      assets: {},
      instance: false
    };
    if (CFG.largeImage) { a.assets.large_image = CFG.largeImage; a.assets.large_text = CFG.largeText || "DPtoolkit " + L.version; }
    if (CFG.smallImage) { a.assets.small_image = CFG.smallImage; a.assets.small_text = CFG.smallText || "After Effects"; }
    if (!Object.keys(a.assets).length) delete a.assets;
    if (CFG.buttonUrl && /^https:\/\//.test(CFG.buttonUrl)) a.buttons = [{ label: (CFG.buttonLabel || "Get DPtoolkit").slice(0, 32), url: CFG.buttonUrl }];
    return a;
  }
  /** Send the activity (Discord allows ~5 updates per 20 s, so updates are spaced out). */
  function push(now) {
    if (!sock || !ready) return;
    clearTimeout(sendTimer);
    const wait = now ? 0 : Math.max(0, MIN_GAP_MS - (Date.now() - lastSent));
    sendTimer = setTimeout(() => {
      if (!sock || !ready) return;
      lastSent = Date.now();
      try { sock.write(encode(OP.FRAME, { cmd: "SET_ACTIVITY", args: { pid: process.pid, activity: payload() }, nonce: String(++nonce) })); } catch (e) { drop(); }
    }, wait);
  }
  function clear() {
    if (!sock || !ready) return;
    try { sock.write(encode(OP.FRAME, { cmd: "SET_ACTIVITY", args: { pid: process.pid }, nonce: String(++nonce) })); } catch (e) {}
  }

  /** The first time DPtoolkit shows up on Discord, say so and offer to switch it off. */
  function introduce() {
    if (L.store.get("discord.introduced")) return;
    L.store.set("discord.introduced", true);
    setTimeout(() => L.ui && L.ui.toast("Your Discord profile now shows that you’re using DPtoolkit — never your project names. Turn it off any time in Settings › Appearance.", {
      type: "info", title: "DPtoolkit on Discord", duration: 10000, action: { label: "Turn off", fn: () => L.store.set("discord.enabled", false) }
    }), 1500);
  }

  /** What the user is doing, shown under the title (only the kind of work — never project names). */
  function setActivity(text) {
    if (!text || text === activity) return;
    activity = text;
    push(false);
  }

  function apply() {
    if (enabled()) { if (!sock) connect(); else push(true); }
    else { clearTimeout(retryTimer); clear(); setTimeout(() => drop(), 300); setStatus(CFG.clientId ? "off" : "unconfigured"); }
  }

  const TAB_TEXT = { edit: "Editing layers in After Effects", motion: "Adding motion in After Effects", presets: "Applying presets in After Effects", graphs: "Shaping easing curves", import: "Importing media into After Effects", captions: "Making captions" };
  function init() {
    if (!CFG.clientId) { setStatus("unconfigured"); return; }
    L.bus.on("pref:discord.enabled", apply);
    L.bus.on("pref:discord.showTool", () => push(true));
    L.bus.on("pref:lastTab", (id) => setActivity(TAB_TEXT[id]));
    window.addEventListener("beforeunload", stop);
    if (TAB_TEXT[L.store.get("lastTab")]) activity = TAB_TEXT[L.store.get("lastTab")];
    apply();
  }

  /** Stop everything (panel closing, or tests). */
  function stop() {
    clearTimeout(retryTimer); clearTimeout(sendTimer);
    clear();
    const s = sock; sock = null; ready = false;
    if (s) { try { s.destroy(); } catch (e) {} }
  }

  L.discord = { init, apply, stop, setActivity, state, socketPaths, payload, get configured() { return !!CFG.clientId; } };
})();
