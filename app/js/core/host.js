/* DPtoolkit — bridge to the After Effects host engine (ExtendScript). */
(function () {
  "use strict";
  const L = window.Lumo;
  const { path } = L.node;
  const cep = window.__adobe_cep__;
  const LS = new RegExp(String.fromCharCode(0x2028), "g"), PS = new RegExp(String.fromCharCode(0x2029), "g");

  function evalScript(script) {
    return new Promise((resolve) => {
      if (!cep) return resolve("EvalScript error.");
      cep.evalScript(script, (res) => resolve(res));
    });
  }

  let loaded = null;
  let connected = false;

  async function load() {
    if (window.__LUMO_HOST_MOCK__) { connected = true; return true; }
    if (!cep) throw new Error("Not running inside After Effects.");
    const files = (L.boot.payload.host || []).map((f) => path.join(L.boot.payloadPath, f));
    // Evaluate every file at the top level of the ExtendScript engine (not inside a function),
    // so the engine object is global and reachable by later calls.
    const evals = files.map((f) => `$.evalFile(new File(${JSON.stringify(f)}));`).join(" ");
    const script = `var __lumoLoad = "ERR:not run"; try { ${evals} __lumoLoad = (typeof $.global.LumoHost !== "undefined" && typeof $.global.LumoHost.run === "function") ? "OK" : "ERR:engine not registered"; } catch (e) { __lumoLoad = "ERR:" + e.toString() + (e.line ? " (line " + e.line + ")" : ""); } __lumoLoad;`;
    const res = await evalScript(script);
    if (res !== "OK") throw new Error("The After Effects engine failed to load: " + res);
    let ping;
    try { ping = await call("ping", {}, { quiet: true }); }
    catch (e) {
      // Diagnose step by step which part of the bridge fails, and include it in the error.
      const probes = [
        ["1+1", "1+1"],
        ["engine", "$.version + ' / ' + app.version"],
        ["LumoHost", "typeof LumoHost"],
        ["run", "typeof LumoHost.run"],
        ["json", "typeof LumoHost.json"],
        ["stringify", "LumoHost.json.stringify({a:1,b:'x'})"],
        ["fn", "(function(){try{var r=LumoHost.fns.ping({});return 'ok '+r.ae}catch(x){return 'ERR '+x+' line '+x.line}})()"],
        ["runRaw", "(function(){try{var r=LumoHost.run('ping',{});return typeof r+' '+String(r).length+' '+String(r).slice(0,80)}catch(x){return 'ERR '+x+' line '+x.line}})()"]
      ];
      const out = [];
      for (const [label, s] of probes) out.push(`${label}=${JSON.stringify(await evalScript(s))}`);
      const diag = out.join(" | ");
      L.log.error("bridge diagnostics: " + diag);
      throw Object.assign(new Error(`${e.message}\nDiagnostics: ${diag}`), { code: e.code });
    }
    connected = true;
    L.log.info("Host engine loaded", ping);
    return ping;
  }

  /**
   * Call a host function. Resolves with its data or rejects with Error(message) having .code.
   * opts.label: shown in the status bar while running.
   */
  async function call(name, args, opts = {}) {
    if (!opts.skipLoad && name !== "ping") await ready();
    if (window.__LUMO_HOST_MOCK__) {
      const r = await window.__LUMO_HOST_MOCK__(name, args || {});
      if (r && r.ok === false) throw Object.assign(new Error(r.error), { code: r.code });
      return r && r.ok ? r.data : r;
    }
    if (opts.label) L.bus.emit("op:start", opts.label);
    const t0 = Date.now();
    try {
      const raw = await evalScript(`LumoHost.run(${JSON.stringify(name)}, ${JSON.stringify(args || {}).replace(LS, "\\u2028").replace(PS, "\\u2029")})`);
      let res;
      try { res = JSON.parse(raw); }
      catch (e) {
        L.log.error(`host ${name}: unreadable response: ${JSON.stringify(String(raw)).slice(0, 2000)}`);
        throw Object.assign(new Error(raw === "EvalScript error." ? "After Effects didn’t respond. Is a modal dialog open?" : `Unexpected response from After Effects (${name}): ${String(raw).slice(0, 300)}`), { code: "BRIDGE", raw });
      }
      if (!res.ok) throw Object.assign(new Error(res.error), { code: res.code, line: res.line });
      const took = Date.now() - t0;
      if (!opts.quiet) L.log.info(`host ${name} ok in ${took}ms`);
      else if (took > 400) L.log.warn(`slow answer from After Effects: ${name} took ${took} ms`);
      return res.data;
    } catch (e) {
      if (!opts.quiet || e.code === "BRIDGE") L.log.warn(`host ${name} failed: ${e.message}${e.line ? " (line " + e.line + ")" : ""}`);
      throw e;
    } finally {
      if (opts.label) L.bus.emit("op:end", opts.label);
    }
  }

  function ready() {
    if (!loaded) loaded = load().catch((e) => { loaded = null; throw e; });
    return loaded;
  }

  L.host = { call, ready, evalScript, isConnected: () => connected };
})();
