/*
 * DPtoolkit host engine \u2014 core.
 * ExtendScript (ES3). No Array.prototype.indexOf/map/forEach, no JSON, no String.trim.
 * Every public function is registered in LumoHost.fns and called from the panel through
 * LumoHost.run(name, argsObjectLiteral), which always returns a JSON string:
 *   {"ok":true,"data":...}  or  {"ok":false,"error":"...","code":"..."}
 */
// Register globally: $.evalFile can run in a function scope (After Effects 2026), so a plain
// "var" would stay private and the panel could never reach the engine.
var LumoHost = $.global.LumoHost = ($.global.LumoHost || {});
LumoHost.fns = LumoHost.fns || {};
LumoHost.VERSION = "1";

/* ------------------------------------------------------------------ JSON */
LumoHost.json = (function () {
  // Character-by-character escaping: no regular expressions with \u escapes, which ExtendScript mishandles.
  var meta = { 8: "\\b", 9: "\\t", 10: "\\n", 12: "\\f", 13: "\\r", 34: "\\\"", 92: "\\\\" };
  function hex4(c) { var h = c.toString(16); while (h.length < 4) h = "0" + h; return "\\u" + h; }
  function quote(s) {
    var out = "\"";
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (meta[c]) out += meta[c];
      else if (c < 32 || c > 126) out += hex4(c);
      else out += s.charAt(i);
    }
    return out + "\"";
  }
  function str(v, depth) {
    if (depth > 40) return "null";
    if (v === null || v === undefined) return "null";
    var t = typeof v;
    if (t === "number") return isFinite(v) ? String(v) : "null";
    if (t === "boolean") return String(v);
    if (t === "string") return quote(v);
    if (t === "function") return "null";
    if (Object.prototype.toString.call(v) === "[object Array]") {
      var a = [];
      for (var i = 0; i < v.length; i++) a.push(str(v[i], depth + 1));
      return "[" + a.join(",") + "]";
    }
    var parts = [];
    for (var k in v) {
      if (!v.hasOwnProperty(k)) continue;
      var val = v[k];
      if (typeof val === "function" || val === undefined) continue;
      parts.push(quote(k) + ":" + str(val, depth + 1));
    }
    return "{" + parts.join(",") + "}";
  }
  return { stringify: function (v) { return str(v, 0); } };
})();

/* ------------------------------------------------------------------ errors */
LumoHost.fail = function (code, message) {
  var e = new Error(message);
  e.lumoCode = code;
  throw e;
};

LumoHost.run = function (name, args) {
  var fn = LumoHost.fns[name];
  if (!fn) return LumoHost.json.stringify({ ok: false, code: "NO_FN", error: "Unknown command: " + name });
  try {
    var data = fn(args || {});
    return LumoHost.json.stringify({ ok: true, data: data === undefined ? null : data });
  } catch (e) {
    return LumoHost.json.stringify({
      ok: false,
      code: e.lumoCode || "ERROR",
      error: (e && e.message) ? e.message : String(e),
      line: e && e.line ? e.line : null
    });
  }
};

/* ------------------------------------------------------------------ helpers */
LumoHost.util = {
  indexOf: function (arr, v) {
    for (var i = 0; i < arr.length; i++) if (arr[i] === v) return i;
    return -1;
  },
  trim: function (s) { return String(s).replace(/^\s+|\s+$/g, ""); },
  clamp: function (v, a, b) { return v < a ? a : (v > b ? b : v); },
  isArray: function (v) { return Object.prototype.toString.call(v) === "[object Array]"; }
};

LumoHost.comp = function (required) {
  var c = app.project ? app.project.activeItem : null;
  if (c && c instanceof CompItem) return c;
  if (required !== false) LumoHost.fail("NO_COMP", "Open a composition first.");
  return null;
};

LumoHost.selectedLayers = function (comp, required) {
  var sel = comp.selectedLayers, out = [];
  for (var i = 0; i < sel.length; i++) out.push(sel[i]);
  if (!out.length && required !== false) LumoHost.fail("NO_SELECTION", "Select at least one layer.");
  return out;
};

/** Wrap a mutation in exactly one undo group. */
LumoHost.undo = function (label, fn) {
  app.beginUndoGroup("DPtoolkit: " + label);
  try { return fn(); }
  finally { app.endUndoGroup(); }
};

LumoHost.sortByIndex = function (layers) {
  var a = layers.slice(0);
  a.sort(function (x, y) { return x.index - y.index; });
  return a;
};

LumoHost.frameSnap = function (comp, t) {
  var fd = comp.frameDuration;
  return Math.round(t / fd) * fd;
};

/** Walk every leaf property under a group; cb(prop, path). path = "/matchName#index/..." */
LumoHost.walk = function (group, path, cb) {
  var n = 0;
  try { n = group.numProperties; } catch (e) { return; }
  for (var i = 1; i <= n; i++) {
    var p;
    try { p = group.property(i); } catch (e2) { continue; }
    if (!p) continue;
    var pp = path + "/" + p.matchName + "#" + i;
    if (p.propertyType === PropertyType.PROPERTY) cb(p, pp);
    else LumoHost.walk(p, pp, cb);
  }
};

LumoHost.byPath = function (layer, path) {
  var parts = path.split("/"), cur = layer;
  for (var i = 1; i < parts.length; i++) {
    var idx = parseInt(parts[i].substring(parts[i].lastIndexOf("#") + 1), 10);
    try { cur = cur.property(idx); } catch (e) { return null; }
    if (!cur) return null;
  }
  return cur;
};

LumoHost.layerType = function (l) {
  if (l instanceof CameraLayer) return "camera";
  if (l instanceof LightLayer) return "light";
  if (l instanceof TextLayer) return "text";
  if (l instanceof ShapeLayer) return "shape";
  if (l.nullLayer) return "null";
  if (l.adjustmentLayer) return "adjustment";
  if (l instanceof AVLayer && l.source) {
    if (l.source instanceof CompItem) return "precomp";
    if (l.source.mainSource && l.source.mainSource instanceof SolidSource) return "solid";
    if (l.source.footageMissing) return "missing";
    return "footage";
  }
  return "layer";
};

/* ------------------------------------------------------------------ status */
LumoHost.fns.ping = function () {
  return { ok: true, ae: app.version, build: app.buildNumber, os: $.os, engine: LumoHost.VERSION };
};

LumoHost.fns.status = function () {
  var c = LumoHost.comp(false);
  if (!c) return { comp: null, selected: 0 };
  var sel = c.selectedLayers, keys = 0, props = 0, sp = c.selectedProperties;
  for (var i = 0; i < sp.length && i < 300; i++) {
    if (sp[i].propertyType === PropertyType.PROPERTY) {
      props++;
      try { keys += sp[i].selectedKeys.length; } catch (e) {}
    }
  }
  return {
    comp: { name: c.name, fps: c.frameRate, time: c.time, duration: c.duration, width: c.width, height: c.height },
    selected: sel.length,
    selectedProps: props,
    selectedKeys: keys,
    firstType: sel.length ? LumoHost.layerType(sel[0]) : null
  };
};

LumoHost.fns.setTime = function (a) {
  var c = LumoHost.comp();
  c.time = LumoHost.util.clamp(a.time, 0, c.duration - c.frameDuration);
  return { time: c.time };
};

LumoHost.fns.userPresetFolders = function () {
  var out = [], v = parseInt(app.version, 10), years = [];
  // AE 24 => 2024, 25 => 2025, 26 => 2026
  if (v >= 24) years.push(2000 + v);
  for (var y = 2024; y <= 2030; y++) if (LumoHost.util.indexOf(years, y) < 0) years.push(y);
  for (var i = 0; i < years.length; i++) {
    var f = new Folder(Folder.myDocuments.fsName + "/Adobe/After Effects " + years[i] + "/User Presets");
    if (f.exists) out.push(f.fsName);
  }
  return out;
};
