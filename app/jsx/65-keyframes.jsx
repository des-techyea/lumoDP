/*
 * DPtoolkit host engine - Keyframes: copy the selected keyframes, then paste them onto another
 * clip. On paste the timing is adapted to the target clip (stretched to its length, placed at its
 * start, or dropped at the playhead). Interpolation, temporal eases and spatial tangents are kept.
 * Properties are found on the target by match name (not by position), so other effects or another
 * layer type don't matter; an effect the target lacks is added (with the copied effect's settings),
 * and Time Remapping is switched on, as After Effects itself does when pasting.
 * ExtendScript (ES3), ASCII only.
 */
(function () {
  var H = DPHost, F = H.fns;
  var KIT = KeyframeInterpolationType, PVT = PropertyValueType;
  var FX = "ADBE Effect Parade", REMAP = "ADBE Time Remapping";

  function itoi(t) { if (t === KIT.HOLD) return 3; if (t === KIT.BEZIER) return 2; return 1; }
  function itoe(n) { if (n === 3) return KIT.HOLD; if (n === 2) return KIT.BEZIER; return KIT.LINEAR; }

  function easeArr(a) { var o = []; for (var i = 0; i < a.length; i++) o.push({ s: a[i].speed, f: a[i].influence }); return o; }
  function toEase(a, mult) {
    var o = [];
    for (var i = 0; i < a.length; i++) {
      var sp = a[i].s * (mult || 1), inf = a[i].f;
      if (inf < 0.1) inf = 0.1;
      if (inf > 100) inf = 100;
      o.push(new KeyframeEase(sp, inf));
    }
    return o;
  }

  /** Numeric value types we can copy faithfully (skip markers, text, shapes, masks, etc.). */
  function copyable(vt) {
    return vt === PVT.OneD || vt === PVT.TwoD || vt === PVT.ThreeD || vt === PVT.COLOR ||
      vt === PVT.TwoD_SPATIAL || vt === PVT.ThreeD_SPATIAL;
  }

  /** The properties from just below the layer down to p, top first. */
  function chainOf(p) {
    var nodes = [], cur = p, guard = 0;
    while (cur && guard < 60) {
      guard++;
      var mn, pi;
      try { mn = cur.matchName; pi = cur.propertyIndex; } catch (e) { break; }
      if (mn === undefined || pi === undefined) break;
      nodes.push(cur);
      var par;
      try { par = cur.parentProperty; } catch (e2) { par = null; }
      if (!par) break;
      var isLayer = false;
      try { isLayer = (par.containingComp !== undefined && par.containingComp !== null); } catch (e3) { isLayer = false; }
      if (isLayer) break; // the layer itself is not part of the property path
      var pmn;
      try { pmn = par.matchName; } catch (e4) { pmn = undefined; }
      if (pmn === undefined) break;
      cur = par;
    }
    nodes.reverse();
    return nodes;
  }
  /** Which one of its kind p is among its siblings (2 = the second Twixtor, the second mask...). */
  function ordinalOf(p) {
    var n = 1, par = null, mn, pi, i;
    try { par = p.parentProperty; mn = p.matchName; pi = p.propertyIndex; } catch (e) { return 1; }
    if (!par) return 1;
    for (i = 1; i < pi; i++) { try { if (par.property(i).matchName === mn) n++; } catch (e2) {} }
    return n;
  }
  /** Index path, e.g. "/ADBE Transform Group#1/ADBE Position#2" (kept for older copies and the settings below). */
  function pathOf(nodes) {
    var parts = [];
    for (var i = 0; i < nodes.length; i++) parts.push(nodes[i].matchName + "#" + nodes[i].propertyIndex);
    return "/" + parts.join("/");
  }
  function ordsOf(nodes) { var o = []; for (var i = 0; i < nodes.length; i++) o.push(ordinalOf(nodes[i])); return o; }

  /** g's child with this match name: the ord-th of its kind when known, else the one at idx, else the first. */
  function childOf(g, mn, idx, ord) {
    var n = 0, list = [], atIdx = null, i, c, cm;
    try { n = g.numProperties; } catch (e) { return null; }
    for (i = 1; i <= n; i++) {
      c = null;
      try { c = g.property(i); cm = c.matchName; } catch (e1) { c = null; }
      if (!c || cm !== mn) continue;
      list.push(c);
      if (i === idx) atIdx = c;
    }
    if (!list.length) return null;
    if (ord) return list[Math.min(ord, list.length) - 1];
    return atIdx || list[0];
  }
  /** The property at a copied path under root (a layer or an effect), or null. */
  function find(root, path, ords) {
    var parts = String(path).split("/"), cur = root;
    for (var i = 1; i < parts.length; i++) {
      var s = parts[i], h = s.lastIndexOf("#");
      var mn = h >= 0 ? s.substring(0, h) : s, idx = h >= 0 ? parseInt(s.substring(h + 1), 10) : 0;
      cur = childOf(cur, mn, idx, ords ? ords[i - 1] : 0);
      if (!cur) return null;
    }
    return cur;
  }

  /** Settings of an effect that aren't animated, so the copy added on paste looks the same. Paths are relative to the effect. */
  function effectSettings(g, prefix, out, depth) {
    var n = 0, i, c, path;
    if (depth > 3) return;
    try { n = g.numProperties; } catch (e) { return; }
    for (i = 1; i <= n && out.length < 400; i++) {
      try {
        c = g.property(i);
        if (!c) continue;
        path = prefix + "/" + c.matchName + "#" + i;
        if (c.propertyType === PropertyType.PROPERTY) {
          if (c.numKeys > 0 || !copyable(c.propertyValueType)) continue;
          if (c.expressionEnabled && c.expression) continue;
          out.push({ p: path, v: c.value });
        } else effectSettings(c, path, out, depth + 1);
      } catch (e2) {}
    }
  }

  function selectedKeyList(p, numK) {
    var sel = [];
    try { sel = p.selectedKeys; } catch (e) {}
    var idx = [];
    if (sel && sel.length) { for (var s = 0; s < sel.length; s++) idx.push(sel[s]); }
    else { for (var k = 1; k <= numK; k++) idx.push(k); }
    idx.sort(function (a, b) { return a - b; });
    return idx;
  }

  /** Read one key into a plain object (relative time filled in later). */
  function readKey(p, ki) {
    var key = { t: p.keyTime(ki), v: p.keyValue(ki) };
    try { key.inI = itoi(p.keyInInterpolationType(ki)); key.outI = itoi(p.keyOutInterpolationType(ki)); } catch (e1) {}
    try { key.inE = easeArr(p.keyInTemporalEase(ki)); key.outE = easeArr(p.keyOutTemporalEase(ki)); } catch (e2) {}
    try { key.tcont = p.keyTemporalContinuous(ki); key.tauto = p.keyTemporalAutoBezier(ki); } catch (e3) {}
    if (p.isSpatial) {
      try { key.inS = p.keyInSpatialTangent(ki); key.outS = p.keyOutSpatialTangent(ki); } catch (e4) {}
      try { key.rove = p.keyRoving(ki); key.scont = p.keySpatialContinuous(ki); key.sauto = p.keySpatialAutoBezier(ki); } catch (e5) {}
    }
    return key;
  }

  /* ------------------------------------------------------------ copy */
  /** Reads the selected keyframes (or, if none are selected, every key of the selected properties). */
  F.keysCopy = function () {
    var comp = H.comp();
    var sp = comp.selectedProperties, props = [], tMin = null, tMax = null, total = 0, skipped = 0, effects = [], fxSeen = {};
    for (var i = 0; i < sp.length; i++) {
      var p = sp[i];
      if (p.propertyType !== PropertyType.PROPERTY) continue;
      var numK = 0;
      try { numK = p.numKeys; } catch (e) { continue; }
      if (!numK) continue;
      if (!copyable(p.propertyValueType)) { skipped++; continue; }
      var idx = selectedKeyList(p, numK);
      if (!idx.length) continue;
      var keys = [];
      for (var j = 0; j < idx.length; j++) {
        var ki = idx[j], t = p.keyTime(ki);
        if (tMin === null || t < tMin) tMin = t;
        if (tMax === null || t > tMax) tMax = t;
        keys.push(readKey(p, ki));
        total++;
      }
      var nodes = chainOf(p), path = pathOf(nodes);
      props.push({ path: path, ord: ordsOf(nodes), name: p.name, spatial: p.isSpatial ? 1 : 0, keys: keys });
      // the effect around an effect property: remember its other settings, in case the target needs it added
      if (nodes.length > 2 && nodes[0].matchName === FX) {
        var fxKey = "/" + path.split("/").slice(1, 3).join("/");
        if (!fxSeen[fxKey]) {
          fxSeen[fxKey] = 1;
          var set = [];
          effectSettings(nodes[1], "", set, 0);
          effects.push({ key: fxKey, mn: nodes[1].matchName, name: nodes[1].name, set: set });
        }
      }
    }
    if (!props.length) H.fail("NO_KEYS", "Select some keyframes in the timeline first.");
    for (var a = 0; a < props.length; a++) {
      var ks = props[a].keys;
      for (var b = 0; b < ks.length; b++) { ks[b].rt = ks[b].t - tMin; delete ks[b].t; }
    }
    return { props: props, effects: effects, span: tMax - tMin, count: total, skipped: skipped };
  };

  /* ------------------------------------------------------------ paste */
  function applyKeys(p, keys, base, scale, invScale) {
    var times = [], vals = [];
    for (var i = 0; i < keys.length; i++) { times.push(base + keys[i].rt * scale); vals.push(keys[i].v); }
    if (p.matchName === REMAP) H.replaceRemapKeys(p, times, vals); // removing its last key would switch Time Remap off
    else {
      for (var k = p.numKeys; k >= 1; k--) p.removeKey(k);
      if (times.length === 1) p.setValueAtTime(times[0], vals[0]);
      else p.setValuesAtTimes(times, vals);
    }
    for (var j = 0; j < keys.length; j++) {
      var key = keys[j], ki = p.nearestKeyIndex(times[j]);
      try { if (key.inI !== undefined) p.setInterpolationTypeAtKey(ki, itoe(key.inI), itoe(key.outI)); } catch (e1) {}
      if ((key.inI === 2 || key.outI === 2) && key.inE && key.outE) {
        try { p.setTemporalEaseAtKey(ki, toEase(key.inE, invScale), toEase(key.outE, invScale)); } catch (e2) {}
      }
      if (p.isSpatial && key.inS) {
        try { p.setSpatialTangentsAtKey(ki, key.inS, key.outS); } catch (e3) {}
        try { if (key.rove !== undefined) p.setRovingAtKey(ki, key.rove); } catch (e4) {}
        try { if (key.scont !== undefined) p.setSpatialContinuousAtKey(ki, key.scont); } catch (e5) {}
        try { if (key.sauto !== undefined) p.setSpatialAutoBezierAtKey(ki, key.sauto); } catch (e6) {}
      }
      try { if (key.tcont !== undefined) p.setTemporalContinuousAtKey(ki, key.tcont); } catch (e7) {}
      try { if (key.tauto !== undefined) p.setTemporalAutoBezierAtKey(ki, key.tauto); } catch (e8) {}
    }
    return keys.length;
  }

  function isRemap(pr) { return String(pr.path).indexOf("/" + REMAP + "#") === 0; }
  function names(props) {
    var o = [], seen = {};
    for (var i = 0; i < props.length && o.length < 4; i++) if (!seen[props[i].name]) { seen[props[i].name] = 1; o.push(props[i].name); }
    return o.join(", ") + (props.length > o.length ? ", ..." : "");
  }
  /** Copied Time Remap keys onto a layer with Time Remapping off: switch it on (After Effects does the same). */
  function needsRemap(layer, props) {
    for (var i = 0; i < props.length; i++) {
      if (!isRemap(props[i])) continue;
      try { return !layer.timeRemapEnabled && layer.canSetTimeRemapEnabled === true; } catch (e) { return false; }
    }
    return false;
  }
  /** Effects of the copied keyframes that the target doesn't have and that can be added: [{ key, mn, set }]. */
  function missingEffects(layer, props, effects) {
    var out = [], seen = {}, fxGroup = null, i, j;
    try { fxGroup = layer.property(FX); } catch (e) { fxGroup = null; }
    if (!fxGroup) return out;
    for (i = 0; i < props.length; i++) {
      var parts = String(props[i].path).split("/");
      if (parts.length < 4 || parts[1].indexOf(FX + "#") !== 0) continue;
      var key = "/" + parts[1] + "/" + parts[2];
      if (seen[key]) continue;
      seen[key] = 1;
      if (find(layer, key, props[i].ord)) continue;
      var mn = parts[2].substring(0, parts[2].lastIndexOf("#")), ok = false;
      try { ok = fxGroup.canAddProperty(mn); } catch (e2) { ok = false; }
      if (!ok) continue;
      var set = null;
      if (effects) for (j = 0; j < effects.length; j++) if (effects[j].key === key) { set = effects[j].set; break; }
      out.push({ key: key, mn: mn, set: set });
    }
    return out;
  }
  function addedBy(pr, fxAdd) {
    for (var i = 0; i < fxAdd.length; i++) if (String(pr.path).indexOf(fxAdd[i].key + "/") === 0) return true;
    return false;
  }
  function applySettings(fx, set) {
    for (var i = 0; i < set.length; i++) {
      var p = find(fx, set[i].p, null);
      if (!p || p.propertyType !== PropertyType.PROPERTY) continue;
      try { if (!p.numKeys) p.setValue(set[i].v); } catch (e) {}
    }
  }

  /** a = { data: { props, effects?, span }, mode: "fit" | "start" | "playhead" } */
  F.keysPaste = function (a) {
    var comp = H.comp();
    var data = a.data;
    if (!data || !data.props || !data.props.length) H.fail("NO_DATA", "Copy some keyframes first.");
    var sel = H.selectedLayers(comp, false);
    var layer = sel.length ? sel[0] : H.clipAtTime(comp);
    if (!layer) H.fail("NO_TARGET", "Select the clip (layer) you want to paste onto.");

    var mode = a.mode || "fit", base, scale = 1;
    if (mode === "playhead") { base = comp.time; }
    else {
      base = layer.inPoint;
      if (mode === "fit" && data.span > 1e-6) {
        var clipDur = Math.abs(layer.outPoint - layer.inPoint);
        scale = clipDur > 1e-6 ? clipDur / data.span : 1;
      }
    }
    var invScale = scale > 1e-9 ? 1 / scale : 1;

    var props = data.props, fxAdd = missingEffects(layer, props, data.effects), remap = needsRemap(layer, props), usable = 0, k;
    for (k = 0; k < props.length; k++) {
      var pp = find(layer, props[k].path, props[k].ord);
      if ((pp && pp.propertyType === PropertyType.PROPERTY) || addedBy(props[k], fxAdd) || (remap && isRemap(props[k]))) usable++;
    }
    if (!usable) H.fail("NO_MATCH", "\u201c" + layer.name + "\u201d has none of the copied properties (" + names(props) + ").");

    return H.undo("Paste keyframes", function () {
      var applied = 0, missing = 0, missed = [], added = [], i, n0 = 0;
      if (fxAdd.length) n0 = layer.property(FX).numProperties;
      for (i = 0; i < fxAdd.length; i++) {
        var fx = layer.property(FX).addProperty(fxAdd[i].mn);
        if (fxAdd[i].set) applySettings(fx, fxAdd[i].set);
        added.push(fx.name);
      }
      if (remap) layer.timeRemapEnabled = true;
      for (i = 0; i < props.length; i++) {
        var pr = props[i], p = find(layer, pr.path, pr.ord);
        if (!p || p.propertyType !== PropertyType.PROPERTY) { missing++; missed.push(pr.name); continue; }
        try { applyKeys(p, pr.keys, base, scale, invScale); applied++; }
        catch (e) { missing++; missed.push(pr.name); }
      }
      if (!applied) {
        // nothing took: take back what this paste added, so the clip is as it was
        if (fxAdd.length) { var g = layer.property(FX); for (i = g.numProperties; i > n0; i--) { try { g.property(i).remove(); } catch (eR) {} } }
        if (remap) { try { layer.timeRemapEnabled = false; } catch (eT) {} }
        H.fail("PASTE_FAILED", "After Effects didn\u2019t accept the keyframes on \u201c" + layer.name + "\u201d (" + missed.join(", ") + ").");
      }
      return { applied: applied, missing: missing, missed: missed, added: added, remap: remap, layer: layer.name, mode: mode, scale: Math.round(scale * 1000) / 1000 };
    });
  };
})();
