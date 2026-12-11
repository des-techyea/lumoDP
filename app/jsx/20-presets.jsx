/*
 * DPtoolkit host engine \u2014 preset application with automatic stretching.
 *
 * How it works (per selected layer, all inside ONE undo group):
 *  1. If the layer already has keyframes, the preset is first applied to a temporary duplicate
 *     whose keyframes were stripped. Every keyframe found there is, by definition, a keyframe
 *     introduced by the preset. This "signature" tells us exactly which properties and times
 *     belong to the preset, so existing animation is never mistaken for preset animation.
 *  2. The preset is applied to the real layer (only that layer selected, CTI at the in-point).
 *  3. Only the preset's keyframes are retimed: removed and re-created at their new times with
 *     value, interpolation, temporal ease (speed divided by the stretch factor, influence kept),
 *     continuity, auto-bezier, spatial tangents, roving and labels preserved.
 */
(function () {
  var H = DPHost, U = H.util, F = H.fns;
  var EPS = 1e-4;

  var KIT = KeyframeInterpolationType;

  /* ------------------------------------------------------------ key IO */
  function retimable(p) {
    var t = p.propertyValueType;
    if (t === PropertyValueType.NO_VALUE || t === PropertyValueType.CUSTOM_VALUE) return false;
    if (p.matchName === "ADBE Marker") return false;
    return true;
  }

  function easeToPlain(arr) {
    var out = [];
    for (var i = 0; i < arr.length; i++) out.push({ speed: arr[i].speed, influence: arr[i].influence });
    return out;
  }

  function readKey(p, i) {
    var k = { t: p.keyTime(i), v: p.keyValue(i), inI: p.keyInInterpolationType(i), outI: p.keyOutInterpolationType(i) };
    try { k.inE = easeToPlain(p.keyInTemporalEase(i)); k.outE = easeToPlain(p.keyOutTemporalEase(i)); } catch (e1) {}
    try { k.tc = p.keyTemporalContinuous(i); k.ta = p.keyTemporalAutoBezier(i); } catch (e2) {}
    if (p.isSpatial) {
      try {
        k.sit = p.keyInSpatialTangent(i); k.sot = p.keyOutSpatialTangent(i);
        k.sc = p.keySpatialContinuous(i); k.sa = p.keySpatialAutoBezier(i);
      } catch (e3) {}
      try { k.rv = p.keyRoving(i); } catch (e4) {}
    }
    try { k.lb = p.keyLabel(i); } catch (e5) {}
    return k;
  }

  function makeEase(list, s) {
    var out = [];
    for (var i = 0; i < list.length; i++) {
      out.push(new KeyframeEase(list[i].speed / s, U.clamp(list[i].influence, 0.1, 100)));
    }
    return out;
  }

  /** Write a key at time t and restore all of its attributes. speedScale = stretch factor. */
  function writeKey(p, t, k, speedScale) {
    var idx = p.addKey(t);
    p.setValueAtKey(idx, k.v);
    try { p.setInterpolationTypeAtKey(idx, k.inI, k.outI); } catch (e1) {}
    if (k.inE && k.outE && (k.inI === KIT.BEZIER || k.outI === KIT.BEZIER)) {
      try { p.setTemporalEaseAtKey(idx, makeEase(k.inE, speedScale), makeEase(k.outE, speedScale)); } catch (e2) {}
    }
    try { if (k.tc !== undefined) p.setTemporalContinuousAtKey(idx, k.tc); } catch (e3) {}
    try { if (k.ta !== undefined) p.setTemporalAutoBezierAtKey(idx, k.ta); } catch (e4) {}
    if (k.sit !== undefined) {
      try { p.setSpatialContinuousAtKey(idx, k.sc); } catch (e5) {}
      try { p.setSpatialAutoBezierAtKey(idx, k.sa); } catch (e6) {}
      if (!k.sa) { try { p.setSpatialTangentsAtKey(idx, k.sit, k.sot); } catch (e7) {} }
    }
    try { if (k.lb) p.setLabelAtKey(idx, k.lb); } catch (e8) {}
    return idx;
  }

  H.keyIO = { read: readKey, write: writeKey }; // shared with caption templates

  function applyRoving(p, times, roving) {
    for (var i = 0; i < times.length; i++) {
      if (!roving[i]) continue;
      try { p.setRovingAtKey(p.nearestKeyIndex(times[i]), true); } catch (e) {}
    }
  }

  function timeIn(list, t) {
    for (var i = 0; i < list.length; i++) if (Math.abs(list[i] - t) < EPS) return true;
    return false;
  }

  /* ------------------------------------------------------------ layer scans */
  function layerHasKeys(layer) {
    var found = false;
    H.walk(layer, "", function (p) { if (!found && p.numKeys > 0 && p.matchName !== "ADBE Marker") found = true; });
    return found;
  }

  /** path -> [key data] for every keyed property. */
  function snapshot(layer) {
    var snap = {};
    H.walk(layer, "", function (p, path) {
      if (p.numKeys > 0 && retimable(p)) {
        var arr = [];
        for (var i = 1; i <= p.numKeys; i++) arr.push(readKey(p, i));
        snap[path] = arr;
      }
    });
    return snap;
  }

  /** path -> [times] of every key on the layer. */
  function keyTimes(layer) {
    var out = {};
    H.walk(layer, "", function (p, path) {
      if (p.numKeys > 0 && p.matchName !== "ADBE Marker") {
        var t = [];
        for (var i = 1; i <= p.numKeys; i++) t.push(p.keyTime(i));
        out[path] = t;
      }
    });
    return out;
  }

  function selectOnly(comp, layer) {
    for (var i = 1; i <= comp.numLayers; i++) { try { comp.layer(i).selected = false; } catch (e) {} }
    layer.selected = true;
  }

  function setCompTime(comp, t) {
    comp.time = U.clamp(t, 0, Math.max(0, comp.duration - comp.frameDuration));
  }

  /** Apply the preset to a key-stripped duplicate to learn exactly what the preset animates. */
  function signature(comp, layer, file, applyTime) {
    var dup = layer.duplicate();
    try {
      H.walk(dup, "", function (p) {
        if (p.numKeys > 0 && p.matchName !== "ADBE Marker") {
          for (var i = p.numKeys; i >= 1; i--) { try { p.removeKey(i); } catch (e) {} }
        }
      });
      setCompTime(comp, applyTime);
      selectOnly(comp, dup);
      dup.applyPreset(file);
      return keyTimes(dup);
    } finally {
      try { dup.remove(); } catch (e2) {}
    }
  }

  function propName(layer, path) {
    var p = H.byPath(layer, path);
    if (!p) return path;
    var names = [], cur = p;
    try {
      while (cur && cur.parentProperty && !(cur instanceof AVLayer) && names.length < 4) {
        if (cur.name) names.unshift(cur.name);
        cur = cur.parentProperty;
      }
    } catch (e) {}
    return names.join(" \u203a ");
  }

  /* ------------------------------------------------------------ timing */
  function buildMap(mode, layer, comp, t0, t1, userTime, autoStretch) {
    var fd = comp.frameDuration;
    var inP = layer.inPoint;
    var last = Math.max(inP, layer.outPoint - fd); // final visible frame
    var span = t1 - t0;
    if (mode === "fit" && !autoStretch) mode = "start";
    if (mode === "fit") {
      if (span < EPS) return { s: 1, f: function (t) { return inP + (t - t0); } };
      var target = Math.max(last - inP, fd);
      var s = target / span;
      return { s: s, f: function (t) { return inP + (t - t0) * s; } };
    }
    if (mode === "end") return { s: 1, f: function (t) { return last - (t1 - t); } };
    if (mode === "cti") return { s: 1, f: function (t) { return userTime + (t - t0); } };
    return { s: 1, f: function (t) { return inP + (t - t0); } }; // start
  }

  function snapTimes(comp, times) {
    var out = [], seen = {};
    for (var i = 0; i < times.length; i++) {
      var s = H.frameSnap(comp, times[i]);
      var key = String(Math.round(s / comp.frameDuration));
      if (seen[key]) return times; // snapping would merge keys: keep exact times
      seen[key] = true;
      out.push(s);
    }
    return out;
  }

  /* ------------------------------------------------------------ retime one property */
  function retimeProperty(p, presetTimes, map, opts, overwritten, report) {
    if (!retimable(p)) { report.unsupported++; return; }
    var n = p.numKeys, presetKeys = [];
    for (var i = 1; i <= n; i++) {
      var t = p.keyTime(i);
      if (timeIn(presetTimes, t)) presetKeys.push(readKey(p, i));
    }
    if (!presetKeys.length) return;
    // remove preset keys (descending so indices stay valid). Time Remap must never lose its last key:
    // After Effects would switch Time Remap off and hide the property, so one key stays until the new ones exist.
    var remap = p.matchName === "ADBE Time Remapping", keepT = null;
    for (var j = n; j >= 1; j--) {
      if (!timeIn(presetTimes, p.keyTime(j))) continue;
      if (remap && p.numKeys === 1) { keepT = p.keyTime(j); break; }
      p.removeKey(j);
    }

    var newTimes = [];
    for (var a = 0; a < presetKeys.length; a++) newTimes.push(map.f(presetKeys[a].t));
    if (opts.snap) newTimes = snapTimes(opts.comp, newTimes);

    var existing = [];
    for (var e = 1; e <= p.numKeys; e++) existing.push(p.keyTime(e));
    var rov = [];
    for (var b = 0; b < presetKeys.length; b++) {
      if (timeIn(existing, newTimes[b])) report.collisions++;
      writeKey(p, newTimes[b], presetKeys[b], map.s);
      rov.push(presetKeys[b].rv);
      report.keys++;
    }
    applyRoving(p, newTimes, rov);
    if (keepT !== null && !timeIn(newTimes, keepT) && p.numKeys > 1) p.removeKey(p.nearestKeyIndex(keepT));

    // merge mode: bring back existing keys that applyPreset overwrote at identical times
    if (overwritten && overwritten.length) {
      for (var o = 0; o < overwritten.length; o++) {
        var ok = overwritten[o];
        var now = [];
        for (var q = 1; q <= p.numKeys; q++) now.push(p.keyTime(q));
        if (timeIn(now, ok.t)) { report.collisions++; continue; }
        writeKey(p, ok.t, ok, 1);
        report.restored++;
      }
    }
  }

  /* ------------------------------------------------------------ public API */

  /** Check selected layers for properties that already have keyframes the preset would also animate. */
  F.presetCheck = function (a) {
    var comp = H.comp(), layers = H.selectedLayers(comp);
    var file = new File(a.file);
    if (!file.exists) H.fail("NO_FILE", "Preset file not found: " + a.file);
    var userTime = comp.time, conflicts = [];
    H.undo("Check preset", function () {
      try {
        for (var i = 0; i < layers.length; i++) {
          var l = layers[i];
          if (!layerHasKeys(l)) continue;
          var sig = signature(comp, l, file, l.inPoint);
          var existing = keyTimes(l), props = [];
          for (var path in sig) if (sig.hasOwnProperty(path) && existing[path]) props.push(propName(l, path));
          if (props.length) conflicts.push({ layer: l.name, index: l.index, props: props });
        }
      } finally {
        setCompTime(comp, userTime);
        for (var j = 0; j < layers.length; j++) layers[j].selected = true;
      }
    });
    return { conflicts: conflicts };
  };

  /**
   * a = { file, mode: fit|start|end|cti|original, autoStretch: bool, conflict: merge|replace|skip, snap: bool }
   */
  F.presetApply = function (a) {
    var comp = H.comp(), layers = H.selectedLayers(comp);
    var file = new File(a.file);
    if (!file.exists) H.fail("NO_FILE", "Preset file not found: " + a.file);
    var mode = a.mode || "fit";
    var conflictMode = a.conflict || "merge";
    var userTime = comp.time;
    var report = { layers: [], skipped: [], keys: 0, collisions: 0, restored: 0, unsupported: 0, stretch: [] };

    H.undo("Apply preset " + file.displayName.replace(/\.ffx$/i, ""), function () {
      try {
        for (var i = 0; i < layers.length; i++) {
          var l = layers[i];
          if (mode === "original") {
            setCompTime(comp, userTime);
            selectOnly(comp, l);
            l.applyPreset(file);
            report.layers.push(l.name);
            continue;
          }
          var applyTime = Math.max(0, l.inPoint);
          var sig = null, before = null;
          if (layerHasKeys(l)) {
            sig = signature(comp, l, file, applyTime);
            before = snapshot(l);
            var conflicted = [];
            for (var pth in sig) if (sig.hasOwnProperty(pth) && before[pth]) conflicted.push(pth);
            if (conflicted.length && conflictMode === "skip") {
              report.skipped.push({ name: l.name, reason: "it already has keyframes on properties this preset animates" });
              continue;
            }
            if (conflicted.length && conflictMode === "replace") {
              for (var c = 0; c < conflicted.length; c++) {
                var cp = H.byPath(l, conflicted[c]);
                if (cp) for (var r = cp.numKeys; r >= (cp.matchName === "ADBE Time Remapping" ? 2 : 1); r--) cp.removeKey(r); // Time Remap keeps one key (see retimeProperty)
                delete before[conflicted[c]];
              }
            }
          }

          setCompTime(comp, applyTime);
          selectOnly(comp, l);
          l.applyPreset(file);

          if (!sig) sig = keyTimes(l); // layer had no keys: everything on it now came from the preset

          var t0 = 1e12, t1 = -1e12, hasKeys = false;
          for (var path in sig) {
            if (!sig.hasOwnProperty(path)) continue;
            var ts = sig[path];
            for (var x = 0; x < ts.length; x++) {
              hasKeys = true;
              if (ts[x] < t0) t0 = ts[x];
              if (ts[x] > t1) t1 = ts[x];
            }
          }
          report.layers.push(l.name);
          if (!hasKeys) continue; // static preset (effects only): nothing to retime

          var map = buildMap(mode, l, comp, t0, t1, userTime, a.autoStretch !== false);
          report.stretch.push({ layer: l.name, from: t1 - t0, factor: map.s });
          for (var path2 in sig) {
            if (!sig.hasOwnProperty(path2)) continue;
            var prop = H.byPath(l, path2);
            if (!prop || prop.propertyType !== PropertyType.PROPERTY) continue;
            var over = null;
            if (before && before[path2]) {
              over = [];
              for (var b = 0; b < before[path2].length; b++) if (timeIn(sig[path2], before[path2][b].t)) over.push(before[path2][b]);
            }
            retimeProperty(prop, sig[path2], map, { snap: a.snap !== false, comp: comp }, over, report);
          }
        }
      } finally {
        setCompTime(comp, userTime);
        for (var s = 1; s <= comp.numLayers; s++) { try { comp.layer(s).selected = false; } catch (e) {} }
        for (var j = 0; j < layers.length; j++) { try { layers[j].selected = true; } catch (e2) {} }
      }
    });
    return report;
  };

  /** Opens After Effects' own "Save Animation Preset\u2026" dialog for the selected properties/effects. */
  F.presetSaveNative = function () {
    var comp = H.comp();
    if (!comp.selectedProperties.length) H.fail("NO_PROPS", "Select the effects or properties you want to save (in the timeline or Effect Controls).");
    var id = 0;
    try { id = app.findMenuCommandId("Save Animation Preset..."); } catch (e) {}
    if (!id) { try { id = app.findMenuCommandId("Save Animation Preset\u2026"); } catch (e2) {} }
    if (!id) id = 3075;
    app.executeCommand(id);
    return { invoked: true };
  };

  // exposed for tests
  H._presets = { buildMap: buildMap, snapTimes: snapTimes, readKey: readKey };
})();
