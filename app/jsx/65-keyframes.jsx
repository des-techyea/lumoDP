/*
 * DPtoolkit host engine - Keyframes: copy the selected keyframes, then paste them onto another
 * clip. On paste the timing is adapted to the target clip (stretched to its length, placed at its
 * start, or dropped at the playhead). Interpolation, temporal eases and spatial tangents are kept.
 * ExtendScript (ES3), ASCII only.
 */
(function () {
  var H = DPHost, F = H.fns;
  var KIT = KeyframeInterpolationType, PVT = PropertyValueType;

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

  /** Index path from the layer down to this property, e.g. "/ADBE Transform Group#1/ADBE Position#2". */
  function pathOf(p) {
    var parts = [], cur = p, guard = 0;
    while (cur && guard < 60) {
      guard++;
      var mn, pi;
      try { mn = cur.matchName; pi = cur.propertyIndex; } catch (e) { break; }
      if (mn === undefined || pi === undefined) break;
      parts.push(mn + "#" + pi);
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
    var rev = [];
    for (var i = parts.length - 1; i >= 0; i--) rev.push(parts[i]);
    return "/" + rev.join("/");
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
    var sp = comp.selectedProperties, props = [], tMin = null, tMax = null, total = 0, skipped = 0;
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
      props.push({ path: pathOf(p), name: p.name, spatial: p.isSpatial ? 1 : 0, keys: keys });
    }
    if (!props.length) H.fail("NO_KEYS", "Select some keyframes in the timeline first.");
    for (var a = 0; a < props.length; a++) {
      var ks = props[a].keys;
      for (var b = 0; b < ks.length; b++) { ks[b].rt = ks[b].t - tMin; delete ks[b].t; }
    }
    return { props: props, span: tMax - tMin, count: total, skipped: skipped };
  };

  /* ------------------------------------------------------------ paste */
  function applyKeys(p, keys, base, scale, invScale) {
    for (var k = p.numKeys; k >= 1; k--) p.removeKey(k);
    var times = [], vals = [];
    for (var i = 0; i < keys.length; i++) { times.push(base + keys[i].rt * scale); vals.push(keys[i].v); }
    if (times.length === 1) p.setValueAtTime(times[0], vals[0]);
    else p.setValuesAtTimes(times, vals);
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

  /** a = { data: { props, span }, mode: "fit" | "start" | "playhead" } */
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

    var props = data.props, anyMatch = false;
    for (var m = 0; m < props.length; m++) {
      var pp = H.byPath(layer, props[m].path);
      if (pp && pp.propertyType === PropertyType.PROPERTY) { anyMatch = true; break; }
    }
    if (!anyMatch) H.fail("NO_MATCH", "This clip doesn't have the same properties as the copied keyframes.");

    return H.undo("Paste keyframes", function () {
      var applied = 0, missing = 0;
      for (var i = 0; i < props.length; i++) {
        var pr = props[i], p = H.byPath(layer, pr.path);
        if (!p || p.propertyType !== PropertyType.PROPERTY) { missing++; continue; }
        try { applyKeys(p, pr.keys, base, scale, invScale); applied++; }
        catch (e) { missing++; }
      }
      return { applied: applied, missing: missing, layer: layer.name, mode: mode, scale: Math.round(scale * 1000) / 1000 };
    });
  };
})();
