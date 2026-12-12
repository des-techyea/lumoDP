/*
 * DPtoolkit host engine \u2014 core.
 * ExtendScript (ES3). No Array.prototype.indexOf/map/forEach, no JSON, no String.trim.
 * Every public function is registered in DPHost.fns and called from the panel through
 * DPHost.run(name, argsObjectLiteral), which always returns a JSON string:
 *   {"ok":true,"data":...}  or  {"ok":false,"error":"...","code":"..."}
 */
// Register globally: $.evalFile can run in a function scope (After Effects 2026), so a plain
// "var" would stay private and the panel could never reach the engine.
var DPHost = $.global.DPHost = ($.global.DPHost || {});
DPHost.fns = DPHost.fns || {};
DPHost.VERSION = "1";

/* ------------------------------------------------------------------ JSON */
DPHost.json = (function () {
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
DPHost.fail = function (code, message) {
  var e = new Error(message);
  e.dpCode = code;
  throw e;
};

DPHost.run = function (name, args) {
  var fn = DPHost.fns[name];
  if (!fn) return DPHost.json.stringify({ ok: false, code: "NO_FN", error: "Unknown command: " + name });
  try {
    var data = fn(args || {});
    return DPHost.json.stringify({ ok: true, data: data === undefined ? null : data });
  } catch (e) {
    return DPHost.json.stringify({
      ok: false,
      code: e.dpCode || "ERROR",
      error: (e && e.message) ? e.message : String(e),
      line: e && e.line ? e.line : null
    });
  }
};

/* ------------------------------------------------------------------ helpers */
DPHost.util = {
  indexOf: function (arr, v) {
    for (var i = 0; i < arr.length; i++) if (arr[i] === v) return i;
    return -1;
  },
  trim: function (s) { return String(s).replace(/^\s+|\s+$/g, ""); },
  clamp: function (v, a, b) { return v < a ? a : (v > b ? b : v); },
  isArray: function (v) { return Object.prototype.toString.call(v) === "[object Array]"; }
};

DPHost.comp = function (required) {
  var c = app.project ? app.project.activeItem : null;
  if (c && c instanceof CompItem) return c;
  if (required !== false) DPHost.fail("NO_COMP", "Open a composition first.");
  return null;
};

DPHost.selectedLayers = function (comp, required) {
  var sel = comp.selectedLayers, out = [];
  for (var i = 0; i < sel.length; i++) out.push(sel[i]);
  if (!out.length && required !== false) DPHost.fail("NO_SELECTION", "Select at least one layer.");
  return out;
};

/** Replace every Time Remap key. Removing the LAST key makes After Effects switch Time Remap off
    (the property becomes hidden), so one old key is kept until the new keys exist, then removed. */
DPHost.replaceRemapKeys = function (tr, times, vals) {
  var k, oldT = null, i;
  for (k = tr.numKeys; k >= 2; k--) tr.removeKey(k);
  if (tr.numKeys) oldT = tr.keyTime(1);
  tr.setValuesAtTimes(times, vals);
  if (oldT !== null) {
    var reused = false;
    for (i = 0; i < times.length; i++) if (Math.abs(times[i] - oldT) < 1e-6) reused = true;
    if (!reused && tr.numKeys > times.length) tr.removeKey(tr.nearestKeyIndex(oldT));
  }
  return tr;
};

/** Wrap a mutation in exactly one undo group. */
DPHost.undo = function (label, fn) {
  app.beginUndoGroup("DPtoolkit: " + label);
  try { return fn(); }
  finally { app.endUndoGroup(); }
};

DPHost.sortByIndex = function (layers) {
  var a = layers.slice(0);
  a.sort(function (x, y) { return x.index - y.index; });
  return a;
};

DPHost.frameSnap = function (comp, t) {
  var fd = comp.frameDuration;
  return Math.round(t / fd) * fd;
};

/** Walk every leaf property under a group; cb(prop, path). path = "/matchName#index/..." */
DPHost.walk = function (group, path, cb) {
  var n = 0;
  try { n = group.numProperties; } catch (e) { return; }
  for (var i = 1; i <= n; i++) {
    var p;
    try { p = group.property(i); } catch (e2) { continue; }
    if (!p) continue;
    var pp = path + "/" + p.matchName + "#" + i;
    if (p.propertyType === PropertyType.PROPERTY) cb(p, pp);
    else DPHost.walk(p, pp, cb);
  }
};

DPHost.byPath = function (layer, path) {
  var parts = path.split("/"), cur = layer;
  for (var i = 1; i < parts.length; i++) {
    var idx = parseInt(parts[i].substring(parts[i].lastIndexOf("#") + 1), 10);
    try { cur = cur.property(idx); } catch (e) { return null; }
    if (!cur) return null;
  }
  return cur;
};

/** Timeline range covered by the clips. A reversed clip (negative stretch) has inPoint > outPoint. */
DPHost.spanOf = function (refs) {
  var a = null, b = null;
  for (var i = 0; i < refs.length; i++) {
    var s = Math.min(refs[i].inPoint, refs[i].outPoint), e = Math.max(refs[i].inPoint, refs[i].outPoint);
    if (a === null || s < a) a = s;
    if (b === null || e > b) b = e;
  }
  return a === null ? null : { inP: a, outP: b };
};

/** No clip selected: the top video or precomp layer under the playhead (visible, not a guide). */
DPHost.clipAtTime = function (comp) {
  var t = comp.time;
  for (var i = 1; i <= comp.numLayers; i++) {
    var l = comp.layer(i), ty = DPHost.layerType(l);
    if (ty !== "footage" && ty !== "precomp" && ty !== "missing") continue;
    try { if (!l.enabled || l.guideLayer) continue; } catch (e) {}
    var a = Math.min(l.inPoint, l.outPoint), b = Math.max(l.inPoint, l.outPoint);
    if (t >= a - 1e-6 && t < b - 1e-6) return l;
  }
  return null;
};

/** Time range for a NEW layer - the one rule every "new layer" tool uses.
    Read from the live selection on every call (nothing is cached):
    - clip(s) selected: from the clip's start to its end (several clips: earliest start to latest end);
    - nothing selected: the whole composition, frame 0 to its last frame.
    Clamped to the composition, because After Effects refuses in/out points outside it. */
DPHost.newLayerRange = function (comp) {
  var refs = DPHost.selectedLayers(comp, false);
  var inP = 0, outP = comp.duration;
  var span = refs.length ? DPHost.spanOf(refs) : null;
  if (span) {
    var a = Math.max(0, span.inP), b = Math.min(comp.duration, span.outP);
    if (b - a >= comp.frameDuration / 2) { inP = a; outP = b; } // a clip entirely outside the comp keeps the comp range
  }
  return { refs: refs, selected: refs.length > 0, inP: inP, outP: outP, duration: outP - inP, compDuration: comp.duration };
};

/** Give a layer exactly the range from newLayerRange. startTime 0 so the layer's own content starts
    with the comp; in/out are set in the order that never lets the in point pass the out point. */
DPHost.applyRange = function (layer, r) {
  try { layer.startTime = 0; } catch (e) {}
  if (r.inP >= layer.outPoint) { layer.outPoint = r.outP; layer.inPoint = r.inP; }
  else { layer.inPoint = r.inP; layer.outPoint = r.outP; }
  return layer;
};

/** The clips a new layer belongs to: the selected layers, else the clip under the playhead. */
DPHost.targetClips = function (comp, refs) {
  if (refs && refs.length) return { refs: refs, auto: null };
  var c = DPHost.clipAtTime(comp);
  return { refs: c ? [c] : [], auto: c };
};

DPHost.layerType = function (l) {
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
DPHost.fns.ping = function () {
  return { ok: true, ae: app.version, build: app.buildNumber, os: $.os, engine: DPHost.VERSION };
};

DPHost.fns.status = function () {
  var c = DPHost.comp(false);
  if (!c) return { comp: null, selected: 0 };
  var sel = c.selectedLayers, keys = 0, props = 0, sp = c.selectedProperties;
  for (var i = 0; i < sp.length && i < 300; i++) {
    if (sp[i].propertyType === PropertyType.PROPERTY) {
      props++;
      try { keys += sp[i].selectedKeys.length; } catch (e) {}
    }
  }
  // which layers are selected and which source each one plays (changes when a clip is picked or its source swapped)
  var selKey = "";
  for (var j = 0; j < sel.length && j < 8; j++) {
    var sid = "";
    try { sid = sel[j].source ? sel[j].source.id : ""; } catch (e2) {}
    selKey += sel[j].index + ":" + sid + ",";
  }
  return {
    comp: { name: c.name, fps: c.frameRate, time: c.time, duration: c.duration, width: c.width, height: c.height },
    selected: sel.length,
    selKey: selKey,
    selectedProps: props,
    selectedKeys: keys,
    firstType: sel.length ? DPHost.layerType(sel[0]) : null
  };
};

DPHost.fns.setTime = function (a) {
  var c = DPHost.comp();
  c.time = DPHost.util.clamp(a.time, 0, c.duration - c.frameDuration);
  return { time: c.time };
};

DPHost.fns.userPresetFolders = function () {
  var out = [], v = parseInt(app.version, 10), years = [];
  // AE 24 => 2024, 25 => 2025, 26 => 2026
  if (v >= 24) years.push(2000 + v);
  for (var y = 2024; y <= 2030; y++) if (DPHost.util.indexOf(years, y) < 0) years.push(y);
  for (var i = 0; i < years.length; i++) {
    var f = new Folder(Folder.myDocuments.fsName + "/Adobe/After Effects " + years[i] + "/User Presets");
    if (f.exists) out.push(f.fsName);
  }
  return out;
};
