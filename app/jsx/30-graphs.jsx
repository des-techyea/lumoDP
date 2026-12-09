/*
 * DPtoolkit host engine \u2014 graph (temporal easing) application and reading.
 *
 * A normalized curve cubic-bezier(x1, y1, x2, y2) on a segment between keys k and k+1 maps to
 * After Effects temporal ease exactly:
 *    out influence (key k)    = x1 * 100
 *    out speed     (key k)    = (y1 / x1)             * \u0394v / \u0394t
 *    in  influence (key k+1)  = (1 - x2) * 100
 *    in  speed     (key k+1)  = ((1 - y2) / (1 - x2)) * \u0394v / \u0394t
 * \u0394v is the value change per dimension for non-spatial properties, and the arc length of the
 * motion path for spatial properties (whose speed is measured along the path).
 * Cases AE cannot express (overshoot on spatial paths, non-numeric properties, handles closer to
 * the key than AE's 0.1% minimum influence) are reported, never silently approximated.
 */
(function () {
  var H = LumoHost, U = H.util, F = H.fns;
  var KIT = KeyframeInterpolationType;
  var PVT = PropertyValueType;
  var MIN_INF = 0.1;

  function numericType(p) {
    var t = p.propertyValueType;
    return t === PVT.OneD || t === PVT.TwoD || t === PVT.ThreeD || t === PVT.TwoD_SPATIAL || t === PVT.ThreeD_SPATIAL || t === PVT.COLOR;
  }

  function arcLength(a, b, outT, inT) {
    var p0 = a, p3 = b, p1 = [], p2 = [], d, i;
    for (d = 0; d < a.length; d++) { p1.push(a[d] + (outT[d] || 0)); p2.push(b[d] + (inT[d] || 0)); }
    var len = 0, prev = p0.slice(0), N = 96;
    for (i = 1; i <= N; i++) {
      var t = i / N, u = 1 - t, pt = [];
      for (d = 0; d < a.length; d++) pt.push(u * u * u * p0[d] + 3 * u * u * t * p1[d] + 3 * u * t * t * p2[d] + t * t * t * p3[d]);
      var s = 0;
      for (d = 0; d < a.length; d++) s += (pt[d] - prev[d]) * (pt[d] - prev[d]);
      len += Math.sqrt(s);
      prev = pt;
    }
    return len;
  }

  function asArray(v) { return U.isArray(v) ? v : [v]; }

  /** Collect selected adjacent keyframe pairs from all selected properties. */
  function segments(comp) {
    var props = comp.selectedProperties, out = [], seen = {};
    for (var i = 0; i < props.length; i++) {
      var p = props[i];
      if (p.propertyType !== PropertyType.PROPERTY) continue;
      var sk;
      try { sk = p.selectedKeys; } catch (e) { continue; }
      if (!sk || sk.length < 2) continue;
      var keys = sk.slice(0).sort(function (a, b) { return a - b; });
      for (var j = 0; j < keys.length - 1; j++) {
        if (keys[j + 1] === keys[j] + 1) out.push({ prop: p, k: keys[j] });
      }
    }
    return out;
  }

  function describe(p) {
    var n = p.name;
    try { var l = p.propertyGroup(p.propertyDepth); n = l.name + " \u203a " + p.name; } catch (e) {}
    return n;
  }

  /** Returns { ok, reason, data } describing how the curve maps onto the segment. */
  function plan(seg, c) {
    var p = seg.prop, k = seg.k;
    if (!numericType(p)) return { ok: false, reason: describe(p) + ": this property type has no numeric value graph (e.g. path, text or menu)." };
    var t1 = p.keyTime(k), t2 = p.keyTime(k + 1), dt = t2 - t1;
    if (dt <= 0) return { ok: false, reason: describe(p) + ": keyframes share the same time." };
    var v1 = asArray(p.keyValue(k)), v2 = asArray(p.keyValue(k + 1));
    var nEase = p.keyOutTemporalEase(k).length;
    var linear = Math.abs(c.x1 - c.y1) < 1e-9 && Math.abs(c.x2 - c.y2) < 1e-9;
    var spatial = p.isSpatial && (p.propertyValueType === PVT.TwoD_SPATIAL || p.propertyValueType === PVT.ThreeD_SPATIAL);
    var notes = [];
    if (spatial && (c.y1 < 0 || c.y1 > 1 || c.y2 < 0 || c.y2 > 1) && !linear) {
      return { ok: false, reason: describe(p) + ": a motion path cannot overshoot or move backwards along its path, so handles outside 0\u20131 on the value axis can\u2019t be represented. Use separated dimensions (X/Y Position) for overshoot." };
    }
    var x1 = c.x1, x2 = c.x2;
    if (!linear) {
      if (x1 * 100 < MIN_INF) { x1 = MIN_INF / 100; notes.push("outgoing handle influence raised to AE\u2019s minimum (0.1%)"); }
      if ((1 - x2) * 100 < MIN_INF) { x2 = 1 - MIN_INF / 100; notes.push("incoming handle influence raised to AE\u2019s minimum (0.1%)"); }
    }
    var sOut = c.y1 / x1, sIn = (1 - c.y2) / (1 - x2);
    var deltas = [];
    if (spatial) {
      var ot = p.keyOutSpatialTangent(k), it = p.keyInSpatialTangent(k + 1);
      deltas.push(arcLength(v1, v2, ot, it));
    } else if (nEase === v1.length) {
      for (var d = 0; d < v1.length; d++) deltas.push(v2[d] - v1[d]);
    } else {
      // one ease for a multi-value property (e.g. color): AE measures the overall change
      var s2 = 0;
      for (var d2 = 0; d2 < v1.length; d2++) s2 += (v2[d2] - v1[d2]) * (v2[d2] - v1[d2]);
      deltas.push(Math.sqrt(s2));
    }
    var outE = [], inE = [];
    for (var e = 0; e < deltas.length; e++) {
      var avg = deltas[e] / dt;
      outE.push({ speed: sOut * avg, influence: x1 * 100 });
      inE.push({ speed: sIn * avg, influence: (1 - x2) * 100 });
    }
    return { ok: true, linear: linear, outE: outE, inE: inE, notes: notes };
  }

  function toEase(list) {
    var out = [];
    for (var i = 0; i < list.length; i++) out.push(new KeyframeEase(list[i].speed, U.clamp(list[i].influence, MIN_INF, 100)));
    return out;
  }

  /**
   * a = { x1, y1, x2, y2, skipUnrepresentable: bool }
   * Returns needsDecision + problems if some segments can't be represented and skip wasn't requested.
   */
  F.graphApply = function (a) {
    var comp = H.comp();
    var c = { x1: U.clamp(+a.x1, 0, 1), y1: +a.y1, x2: U.clamp(+a.x2, 0, 1), y2: +a.y2 };
    var segs = segments(comp);
    if (!segs.length) H.fail("NO_KEYS", "Select two or more adjacent keyframes in the timeline.");
    var plans = [], problems = [], notes = [];
    for (var i = 0; i < segs.length; i++) {
      var pl = plan(segs[i], c);
      plans.push(pl);
      if (!pl.ok) problems.push(pl.reason);
      else for (var n = 0; n < pl.notes.length; n++) if (U.indexOf(notes, pl.notes[n]) < 0) notes.push(pl.notes[n]);
    }
    if (problems.length && !a.skipUnrepresentable) {
      return { applied: 0, needsDecision: true, problems: problems, total: segs.length };
    }
    var applied = 0;
    H.undo("Apply graph", function () {
      for (var i2 = 0; i2 < segs.length; i2++) {
        var pl2 = plans[i2];
        if (!pl2.ok) continue;
        var p = segs[i2].prop, k = segs[i2].k;
        if (pl2.linear) {
          p.setInterpolationTypeAtKey(k, p.keyInInterpolationType(k), KIT.LINEAR);
          p.setInterpolationTypeAtKey(k + 1, KIT.LINEAR, p.keyOutInterpolationType(k + 1));
          applied++;
          continue;
        }
        try { p.setTemporalAutoBezierAtKey(k, false); p.setTemporalAutoBezierAtKey(k + 1, false); } catch (e1) {}
        try { p.setTemporalContinuousAtKey(k, false); p.setTemporalContinuousAtKey(k + 1, false); } catch (e2) {}
        p.setInterpolationTypeAtKey(k, p.keyInInterpolationType(k), KIT.BEZIER);
        p.setInterpolationTypeAtKey(k + 1, KIT.BEZIER, p.keyOutInterpolationType(k + 1));
        p.setTemporalEaseAtKey(k, p.keyInTemporalEase(k), toEase(pl2.outE));
        p.setTemporalEaseAtKey(k + 1, toEase(pl2.inE), p.keyOutTemporalEase(k + 1));
        applied++;
      }
    });
    return { applied: applied, skipped: problems.length, problems: problems, notes: notes, total: segs.length };
  };

  /** Read the easing of the first selected segment as a normalized bezier. */
  F.graphRead = function () {
    var comp = H.comp();
    var segs = segments(comp);
    if (!segs.length) H.fail("NO_KEYS", "Select two adjacent keyframes to read their graph.");
    var p = segs[0].prop, k = segs[0].k, notes = [];
    if (!numericType(p)) H.fail("UNSUPPORTED", "This property has no numeric value graph.");
    var outI = p.keyOutInterpolationType(k), inI = p.keyInInterpolationType(k + 1);
    if (outI === KIT.HOLD) H.fail("HOLD", "The selected segment uses hold interpolation, which isn\u2019t a curve.");
    var t1 = p.keyTime(k), t2 = p.keyTime(k + 1), dt = t2 - t1;
    var v1 = asArray(p.keyValue(k)), v2 = asArray(p.keyValue(k + 1));
    var outE = p.keyOutTemporalEase(k), inE = p.keyInTemporalEase(k + 1);
    var spatial = p.isSpatial && (p.propertyValueType === PVT.TwoD_SPATIAL || p.propertyValueType === PVT.ThreeD_SPATIAL);
    var deltas = [];
    if (spatial) deltas.push(arcLength(v1, v2, p.keyOutSpatialTangent(k), p.keyInSpatialTangent(k + 1)));
    else if (outE.length === v1.length) for (var d = 0; d < v1.length; d++) deltas.push(v2[d] - v1[d]);
    else { var s2 = 0; for (var d2 = 0; d2 < v1.length; d2++) s2 += (v2[d2] - v1[d2]) * (v2[d2] - v1[d2]); deltas.push(Math.sqrt(s2)); }

    var curves = [];
    for (var e = 0; e < deltas.length; e++) {
      var avg = deltas[e] / dt;
      if (Math.abs(avg) < 1e-9) continue;
      var x1 = outI === KIT.LINEAR ? 1 / 3 : outE[e].influence / 100;
      var y1 = outI === KIT.LINEAR ? 1 / 3 : outE[e].speed * x1 / avg;
      var x2 = inI === KIT.LINEAR ? 2 / 3 : 1 - inE[e].influence / 100;
      var y2 = inI === KIT.LINEAR ? 2 / 3 : 1 - inE[e].speed * (1 - x2) / avg;
      curves.push({ dim: e, x1: x1, y1: y1, x2: x2, y2: y2, weight: Math.abs(deltas[e]) });
    }
    if (!curves.length) H.fail("FLAT", "The two keyframes have the same value, so the segment has no curve to read.");
    var best = curves[0];
    for (var i = 1; i < curves.length; i++) if (curves[i].weight > best.weight) best = curves[i];
    for (var j = 0; j < curves.length; j++) {
      var cj = curves[j];
      if (Math.abs(cj.x1 - best.x1) > 0.01 || Math.abs(cj.y1 - best.y1) > 0.01 || Math.abs(cj.x2 - best.x2) > 0.01 || Math.abs(cj.y2 - best.y2) > 0.01) {
        notes.push("Dimensions use different curves; showing the dimension with the largest change.");
        break;
      }
    }
    if ((outI === KIT.LINEAR) !== (inI === KIT.LINEAR)) notes.push("One side is linear; the linear side is shown as a straight handle.");
    return { x1: best.x1, y1: best.y1, x2: best.x2, y2: best.y2, property: describe(p), segments: segs.length, notes: notes };
  };

  H._graphs = { plan: plan, arcLength: arcLength };
})();
