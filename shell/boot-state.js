/*
 * DPtoolkit boot state machine (pure logic, no I/O) — shared by the panel shell and the unit tests.
 *
 * The installed extension folder (the "shell") contains a built-in payload. Updates are
 * downloaded into the user data folder as versioned payloads. On every panel start the
 * shell decides which payload to load:
 *
 *   pending  -> becomes active (previous active is kept for rollback)
 *   active   -> loaded; if it failed to report "healthy" on the last N starts, roll back
 *   builtin  -> used when nothing else is valid, or when a newer installer was run
 */
(function (root) {
  "use strict";

  function parse(v) {
    var m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/.exec(String(v || "").trim());
    if (!m) return null;
    return { major: +m[1], minor: +m[2], patch: +m[3], pre: m[4] ? m[4].split(".") : [] };
  }

  /** Semantic version compare. Returns 1 if a > b, -1 if a < b, 0 if equal. */
  function compare(a, b) {
    var x = parse(a), y = parse(b);
    if (!x && !y) return 0;
    if (!x) return -1;
    if (!y) return 1;
    var keys = ["major", "minor", "patch"];
    for (var i = 0; i < keys.length; i++) {
      if (x[keys[i]] !== y[keys[i]]) return x[keys[i]] > y[keys[i]] ? 1 : -1;
    }
    // A version without prerelease is higher than one with prerelease.
    if (!x.pre.length && y.pre.length) return 1;
    if (x.pre.length && !y.pre.length) return -1;
    for (var j = 0; j < Math.max(x.pre.length, y.pre.length); j++) {
      var p = x.pre[j], q = y.pre[j];
      if (p === undefined) return -1;
      if (q === undefined) return 1;
      var pn = /^\d+$/.test(p), qn = /^\d+$/.test(q);
      if (pn && qn && +p !== +q) return +p > +q ? 1 : -1;
      if (pn !== qn) return pn ? -1 : 1;
      if (p !== q) return p > q ? 1 : -1;
    }
    return 0;
  }

  function isValid(v) { return !!parse(v); }

  /**
   * @param {object} state persisted state ({active, previous, pending, attempts, failed})
   * @param {object} ctx {builtinVersion, hasVersion(v) -> bool, maxAttempts}
   * @returns {{state:object, load:{source:string, version:string}, events:Array}}
   */
  function decide(state, ctx) {
    var s = JSON.parse(JSON.stringify(state || {}));
    var events = [];
    var max = ctx.maxAttempts || 2;
    var has = function (v) { return v === "builtin" || (isValid(v) && !!ctx.hasVersion(v)); };

    s.attempts = s.attempts | 0;
    s.failed = Array.isArray(s.failed) ? s.failed : [];
    if (!s.active) s.active = "builtin";

    if (s.pending) {
      if (has(s.pending) && s.pending !== s.active) {
        s.previous = s.active;
        s.active = s.pending;
        s.attempts = 0;
        events.push({ type: "activated", version: s.active });
      } else if (!has(s.pending)) {
        events.push({ type: "pending-missing", version: s.pending });
      }
      s.pending = null;
    }

    if (s.active !== "builtin" && !has(s.active)) {
      events.push({ type: "active-missing", version: s.active });
      s.active = s.previous && has(s.previous) ? s.previous : "builtin";
      s.previous = null;
      s.attempts = 0;
    }

    if (s.active !== "builtin" && s.attempts >= max) {
      var bad = s.active;
      if (s.failed.indexOf(bad) < 0) s.failed.push(bad);
      s.active = s.previous && s.previous !== bad && has(s.previous) ? s.previous : "builtin";
      s.previous = null;
      s.attempts = 0;
      events.push({ type: "rolled-back", from: bad, to: s.active });
    }

    if (s.active !== "builtin" && compare(ctx.builtinVersion, s.active) > 0) {
      // A newer installer was run manually: prefer the built-in payload.
      events.push({ type: "builtin-newer", from: s.active, to: ctx.builtinVersion });
      s.previous = s.active;
      s.active = "builtin";
      s.attempts = 0;
    }

    s.attempts += 1;
    var version = s.active === "builtin" ? ctx.builtinVersion : s.active;
    return { state: s, load: { source: s.active === "builtin" ? "builtin" : "installed", version: version }, events: events };
  }

  /** Called by the app once it has fully started. */
  function markHealthy(state, version) {
    var s = JSON.parse(JSON.stringify(state || {}));
    s.attempts = 0;
    s.lastHealthy = version;
    return s;
  }

  /** Request activating another installed version on next start (update install or rollback). */
  function requestVersion(state, version) {
    var s = JSON.parse(JSON.stringify(state || {}));
    s.pending = version;
    return s;
  }

  var api = { compare: compare, parse: parse, decide: decide, markHealthy: markHealthy, requestVersion: requestVersion };
  // Always publish on the page: in After Effects (Node-enabled CEP) `module` exists as well.
  if (typeof window !== "undefined") window.LumoBootState = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(this);
