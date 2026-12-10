/*
 * DPtoolkit host engine \u2014 Quick Edit toolkit (new layers + layer management).
 */
(function () {
  var H = DPHost, U = H.util, F = H.fns;

  /* -------------------------------------------------------------- placement */
  /** Timeline range covered by the clips. A reversed clip (negative stretch) has inPoint > outPoint. */
  function spanOf(refs) {
    var a = null, b = null;
    for (var i = 0; i < refs.length; i++) {
      var s = Math.min(refs[i].inPoint, refs[i].outPoint), e = Math.max(refs[i].inPoint, refs[i].outPoint);
      if (a === null || s < a) a = s;
      if (b === null || e > b) b = e;
    }
    return a === null ? null : { inP: a, outP: b };
  }

  /** No clip selected: the top video or precomp layer under the playhead (visible, not a guide). */
  function clipAtTime(comp) {
    var t = comp.time;
    for (var i = 1; i <= comp.numLayers; i++) {
      var l = comp.layer(i), ty = H.layerType(l);
      if (ty !== "footage" && ty !== "precomp" && ty !== "missing") continue;
      try { if (!l.enabled || l.guideLayer) continue; } catch (e) {}
      var a = Math.min(l.inPoint, l.outPoint), b = Math.max(l.inPoint, l.outPoint);
      if (t >= a - 1e-6 && t < b - 1e-6) return l;
    }
    return null;
  }

  function placeNew(comp, layer, refs, opts) {
    opts = opts || {};
    if (refs.length) {
      var top = H.sortByIndex(refs)[0];
      layer.moveBefore(top);
      if (opts.span) {
        try { layer.startTime = 0; layer.inPoint = opts.span.inP; layer.outPoint = opts.span.outP; } catch (e) {}
      }
    } else {
      try { layer.startTime = 0; layer.inPoint = comp.time; layer.outPoint = comp.duration; } catch (e2) {}
    }
    for (var j = 1; j <= comp.numLayers; j++) comp.layer(j).selected = false;
    layer.selected = true;
    return layer;
  }

  /** Fill effect with the given colour (its colour is the first colour control of the effect). */
  function addFill(layer, color) {
    try {
      var fx = layer.property("ADBE Effect Parade").addProperty("ADBE Fill");
      for (var i = 1; i <= fx.numProperties; i++) {
        var p = fx.property(i);
        if (p.propertyValueType === PropertyValueType.COLOR) { try { p.setValue([color[0], color[1], color[2], 1]); } catch (e1) { p.setValue([color[0], color[1], color[2]]); } break; }
      }
    } catch (e) {}
  }

  /** New null on the selected clip(s): placed where the clip is, and the clip(s) parented to it.
      A clip that already had a parent keeps it, through the null (null -> old parent). Returns how many got linked. */
  function linkToNull(comp, nul, refs) {
    var first = refs[0], par = null, n = 0, i;
    try { par = first.parent; } catch (e) {}
    var three = false, sum = [0, 0, 0], cnt = 0;
    for (i = 0; i < refs.length; i++) {
      var r = refs[i];
      var rp = null;
      try { rp = r.parent; } catch (e1) {}
      if (rp !== par) continue; // average only clips in the same space
      try { if (r.threeDLayer) three = true; } catch (e2) {}
      try {
        var v = r.transform.position.valueAtTime(comp.time, false);
        sum[0] += v[0]; sum[1] += v[1]; sum[2] += v.length > 2 ? v[2] : 0; cnt++;
      } catch (e3) {}
    }
    try { if (three) nul.threeDLayer = true; } catch (e4) {}
    if (par) { try { nul.parent = par; } catch (e5) {} }
    if (cnt) {
      var pos = three ? [sum[0] / cnt, sum[1] / cnt, sum[2] / cnt] : [sum[0] / cnt, sum[1] / cnt];
      try { nul.transform.position.setValue(pos); } catch (e6) {}
    }
    try { nul.name = uniqueName(comp, (refs.length === 1 ? first.name : "Clips") + " Null"); } catch (e7) {}
    for (i = 0; i < refs.length; i++) {
      if (refs[i] === nul) continue;
      try { refs[i].parent = nul; n++; } catch (e8) {} // a locked layer can't be re-parented: skipped
    }
    return n;
  }

  function layerInfo(l) { return { index: l.index, name: l.name, type: H.layerType(l) }; }

  function uniqueName(comp, base) {
    var names = {}, n = 1;
    for (var i = 1; i <= comp.numLayers; i++) names[comp.layer(i).name] = true;
    if (!names[base]) return base;
    while (names[base + " " + n]) n++;
    return base + " " + n;
  }

  /* -------------------------------------------------------------- new layers */
  F.newLayer = function (a) {
    var comp = H.comp();
    var refs = H.selectedLayers(comp, false);
    var kind = a.kind;
    // read the clips' times before anything is added to the comp
    var timed = kind !== "camera" && kind !== "light";
    // nothing selected: take the length of the clip under the playhead
    var auto = !refs.length && timed && kind !== "null" ? clipAtTime(comp) : null;
    var span = !timed ? null : spanOf(auto ? [auto] : refs);
    return H.undo("New " + kind, function () {
      var L, c = comp, center = [c.width / 2, c.height / 2];
      var col = a.color || [0.12, 0.12, 0.14];
      switch (kind) {
        case "text":
          L = c.layers.addText(a.text || "Text");
          try {
            var doc = L.property("ADBE Text Properties").property("ADBE Text Document").value;
            doc.justification = ParagraphJustification.CENTER_JUSTIFY;
            L.property("ADBE Text Properties").property("ADBE Text Document").setValue(doc);
            var r = L.sourceRectAtTime(c.time, false);
            L.transform.anchorPoint.setValue([r.left + r.width / 2, r.top + r.height / 2]);
            L.transform.position.setValue(center);
          } catch (et) {}
          break;
        case "adjustment":
          L = c.layers.addSolid([1, 1, 1], uniqueName(c, "Adjustment Layer"), c.width, c.height, c.pixelAspect, c.duration);
          L.adjustmentLayer = true;
          L.label = 5;
          break;
        case "solid":
          // a white solid with a Fill effect on it: change the colour any time in Effect Controls
          L = c.layers.addSolid([1, 1, 1], uniqueName(c, a.name || "Solid"), c.width, c.height, c.pixelAspect, c.duration);
          addFill(L, a.color || [1, 1, 1]);
          break;
        case "null":
          L = c.layers.addNull(c.duration);
          L.name = uniqueName(c, "Null");
          break;
        case "shape":
          L = c.layers.addShape();
          L.name = uniqueName(c, "Shape Layer");
          if (a.shape !== "empty") {
            var contents = L.property("ADBE Root Vectors Group");
            var grp = contents.addProperty("ADBE Vector Group");
            grp.name = a.shape === "ellipse" ? "Ellipse 1" : "Rectangle 1";
            var vecs = grp.property("ADBE Vectors Group");
            var size = Math.round(Math.min(c.width, c.height) * 0.4);
            if (a.shape === "ellipse") vecs.addProperty("ADBE Vector Shape - Ellipse").property("ADBE Vector Ellipse Size").setValue([size, size]);
            else {
              var rect = vecs.addProperty("ADBE Vector Shape - Rect");
              rect.property("ADBE Vector Rect Size").setValue([size, size]);
              rect.property("ADBE Vector Rect Roundness").setValue(a.roundness || 0);
            }
            var fill = vecs.addProperty("ADBE Vector Graphic - Fill");
            fill.property("ADBE Vector Fill Color").setValue(a.color || [1, 1, 1]);
            L.transform.position.setValue(center);
            L.transform.anchorPoint.setValue([0, 0]);
          }
          break;
        case "camera":
          L = c.layers.addCamera(uniqueName(c, "Camera"), center);
          break;
        case "light":
          L = c.layers.addLight(uniqueName(c, "Light"), center);
          try {
            var lt = { point: LightType.POINT, spot: LightType.SPOT, parallel: LightType.PARALLEL, ambient: LightType.AMBIENT }[a.lightType || "point"];
            if (lt) L.lightType = lt;
          } catch (el) {}
          break;
        default:
          H.fail("BAD_KIND", "Unknown layer type: " + kind);
      }
      // Cameras and lights should not be trimmed to a clip \u2014 keep full duration but still stack them on top.
      placeNew(c, L, auto ? [auto] : refs, { span: span });
      var linked = kind === "null" && refs.length ? linkToNull(c, L, refs) : 0;
      var info = layerInfo(L);
      info.linked = linked;
      info.timed = kind !== "camera" && kind !== "light";
      info.clips = refs.length;
      info.auto = auto ? auto.name : null;
      info.length = L.outPoint - L.inPoint;
      return info;
    });
  };

  /* -------------------------------------------------------------- precompose */
  F.precompose = function (a) {
    var comp = H.comp();
    var layers = H.sortByIndex(H.selectedLayers(comp));
    return H.undo(a.individually ? "Precompose individually" : "Precompose", function () {
      var created = [];
      if (a.individually) {
        for (var i = layers.length - 1; i >= 0; i--) {
          var l = layers[i], idx = l.index, inP = l.inPoint, outP = l.outPoint, nm = l.name;
          var pc = comp.layers.precompose([idx], nm + " Comp", true);
          var nl = comp.layer(idx);
          if (a.trim !== false) { try { nl.inPoint = inP; nl.outPoint = outP; } catch (e) {} }
          created.push(pc.name);
        }
      } else {
        var idxs = [], inMin = 1e9, outMax = -1e9;
        for (var j = 0; j < layers.length; j++) {
          idxs.push(layers[j].index);
          if (layers[j].inPoint < inMin) inMin = layers[j].inPoint;
          if (layers[j].outPoint > outMax) outMax = layers[j].outPoint;
        }
        var name = a.name || (layers.length === 1 ? layers[0].name + " Comp" : "Precomp " + (app.project.numItems + 1));
        var pc2 = comp.layers.precompose(idxs, name, true);
        var top = comp.layer(idxs[0]);
        if (a.trim !== false) { try { top.inPoint = inMin; top.outPoint = outMax; } catch (e2) {} }
        created.push(pc2.name);
      }
      return { created: created };
    });
  };

  /* A precomp layer can be decomposed losslessly only when its own transform, effects,
     masks and timing do not change how the inner layers look. Everything else is refused. */
  function decomposeBlocker(l, comp) {
    if (!(l instanceof AVLayer) || !(l.source instanceof CompItem)) return "not a precomp";
    var src = l.source;
    if (l.timeRemapEnabled) return "time remapping is enabled";
    if (Math.abs(l.stretch - 100) > 0.001) return "the layer is time-stretched";
    if (l.threeDLayer) return "it is a 3D layer";
    if (l.parent) return "it has a parent";
    if (l.property("ADBE Effect Parade").numProperties > 0) return "it has effects";
    if (l.property("ADBE Mask Parade").numProperties > 0) return "it has masks";
    if (l.blendingMode !== BlendingMode.NORMAL) return "it uses a blending mode";
    if (l.trackMatteType !== TrackMatteType.NO_TRACK_MATTE) return "it uses a track matte";
    if (Math.abs(src.frameRate - comp.frameRate) > 0.001) return "frame rates differ";
    if (src.width !== comp.width || src.height !== comp.height) return "sizes differ";
    var t = l.transform;
    var checks = [
      [t.anchorPoint, [src.width / 2, src.height / 2]],
      [t.position, [comp.width / 2, comp.height / 2]],
      [t.scale, [100, 100]]
    ];
    for (var i = 0; i < checks.length; i++) {
      var p = checks[i][0], want = checks[i][1];
      if (p.numKeys > 0 || p.expressionEnabled) return "its " + p.name + " is animated";
      for (var d = 0; d < want.length; d++) if (Math.abs(p.value[d] - want[d]) > 0.01) return "its " + p.name + " is not default";
    }
    if (t.rotation.numKeys || Math.abs(t.rotation.value) > 0.001) return "it is rotated";
    if (t.opacity.numKeys || Math.abs(t.opacity.value - 100) > 0.001) return "its opacity is not 100%";
    return null;
  }

  F.decompose = function () {
    var comp = H.comp();
    var layers = H.sortByIndex(H.selectedLayers(comp));
    var report = { done: [], skipped: [] };
    H.undo("Decompose", function () {
      for (var i = layers.length - 1; i >= 0; i--) {
        var l = layers[i], why = decomposeBlocker(l, comp);
        if (why) { report.skipped.push({ name: l.name, reason: why }); continue; }
        var src = l.source, offset = l.startTime, inP = l.inPoint, outP = l.outPoint;
        var n = src.numLayers, map = {}, copies = [];
        // copyToComp puts each copy at the top; copy bottom-up so the stacking order is preserved
        for (var k = n; k >= 1; k--) {
          src.layer(k).copyToComp(comp);
          var c = comp.layer(1);
          map[k] = c;
          copies.unshift(c);
        }
        // restore parenting between the copied layers
        for (var k2 = 1; k2 <= n; k2++) {
          var orig = src.layer(k2);
          if (orig.parent) {
            try {
              var pi = orig.parent.index;
              if (map[pi]) map[k2].setParentWithJump(map[pi]);
            } catch (ep) {}
          }
        }
        for (var m = 0; m < copies.length; m++) {
          var c2 = copies[m];
          c2.moveBefore(l);
          if (offset !== 0) c2.startTime += offset;
          try {
            if (c2.inPoint < inP) c2.inPoint = inP;
            if (c2.outPoint > outP) c2.outPoint = outP;
          } catch (et) {}
        }
        var nm = l.name;
        l.remove();
        report.done.push(nm);
      }
    });
    return report;
  };

  /* -------------------------------------------------------------- duplicate / rename */
  F.duplicate = function () {
    var comp = H.comp();
    var layers = H.sortByIndex(H.selectedLayers(comp));
    return H.undo("Duplicate", function () {
      var dups = [];
      for (var i = 0; i < layers.length; i++) dups.push(layers[i].duplicate());
      for (var j = 0; j < layers.length; j++) layers[j].selected = false;
      for (var k = 0; k < dups.length; k++) dups[k].selected = true;
      return { count: dups.length };
    });
  };

  F.batchRename = function (a) {
    var comp = H.comp();
    var layers = H.sortByIndex(H.selectedLayers(comp));
    var start = a.start === undefined ? 1 : a.start, pad = a.pad || 0, step = a.step || 1;
    var re = null;
    if (a.find) {
      if (a.useRegex) re = new RegExp(a.find, a.caseSensitive ? "g" : "gi");
      else re = new RegExp(a.find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), a.caseSensitive ? "g" : "gi");
    }
    function padNum(n) { var s = String(n); while (s.length < pad) s = "0" + s; return s; }
    return H.undo("Batch rename", function () {
      var out = [];
      for (var i = 0; i < layers.length; i++) {
        var l = layers[i], name = l.name;
        if (re) name = name.replace(re, a.replace || "");
        if (a.pattern) {
          name = a.pattern
            .replace(/\{name\}/g, name)
            .replace(/\{n\}/g, padNum(start + i * step))
            .replace(/\{index\}/g, String(l.index))
            .replace(/\{comp\}/g, comp.name)
            .replace(/\{type\}/g, H.layerType(l));
        }
        if (a.prefix) name = a.prefix + name;
        if (a.suffix) name = name + a.suffix;
        if (name.length) { l.name = name; out.push(name); }
      }
      return { renamed: out.length, names: out };
    });
  };

  /* -------------------------------------------------------------- timing */
  F.sequence = function (a) {
    var comp = H.comp();
    var layers = H.selectedLayers(comp);
    if (layers.length < 2) H.fail("NEED_TWO", "Select two or more layers to sequence.");
    if (a.order === "top-down") layers = H.sortByIndex(layers);
    else if (a.order === "bottom-up") { layers = H.sortByIndex(layers); layers.reverse(); }
    var gap = (a.gapFrames || 0) * comp.frameDuration;
    return H.undo("Sequence layers", function () {
      var cursor = layers[0].outPoint + gap;
      for (var i = 1; i < layers.length; i++) {
        var l = layers[i];
        l.startTime += cursor - l.inPoint;
        cursor = l.outPoint + gap;
      }
      return { count: layers.length, end: cursor - gap };
    });
  };

  F.split = function () {
    var comp = H.comp(), t = comp.time;
    var layers = H.sortByIndex(H.selectedLayers(comp));
    return H.undo("Split layers", function () {
      var n = 0, skipped = 0;
      for (var i = 0; i < layers.length; i++) {
        var l = layers[i];
        if (t <= l.inPoint + 1e-6 || t >= l.outPoint - 1e-6) { skipped++; continue; }
        var d = l.duplicate();
        l.outPoint = t;
        d.inPoint = t;
        n++;
      }
      return { split: n, skipped: skipped };
    });
  };

  F.trim = function (a) {
    var comp = H.comp(), t = comp.time;
    var layers = H.selectedLayers(comp);
    return H.undo(a.edge === "start" ? "Trim start" : "Trim end", function () {
      var n = 0, skipped = 0;
      for (var i = 0; i < layers.length; i++) {
        var l = layers[i];
        if (t <= l.inPoint + 1e-6 || t >= l.outPoint - 1e-6) { skipped++; continue; }
        if (a.edge === "start") l.inPoint = t; else l.outPoint = t;
        n++;
      }
      return { trimmed: n, skipped: skipped };
    });
  };

  F.freezeFrame = function () {
    var comp = H.comp(), t = comp.time;
    var layers = H.selectedLayers(comp);
    return H.undo("Freeze frame", function () {
      var n = 0, skipped = [];
      for (var i = 0; i < layers.length; i++) {
        var l = layers[i];
        if (!l.canSetTimeRemapEnabled) { skipped.push(l.name); continue; }
        var src;
        if (l.timeRemapEnabled) src = l.property("ADBE Time Remapping").valueAtTime(t, false);
        else src = (t - l.startTime) * 100 / l.stretch;
        l.timeRemapEnabled = true;
        var tr = l.property("ADBE Time Remapping");
        for (var k = tr.numKeys; k >= 1; k--) tr.removeKey(k);
        var idx = tr.addKey(t);
        tr.setValueAtKey(idx, src);
        tr.setInterpolationTypeAtKey(idx, KeyframeInterpolationType.HOLD, KeyframeInterpolationType.HOLD);
        n++;
      }
      return { frozen: n, skipped: skipped };
    });
  };

  /* -------------------------------------------------------------- transform fitting */
  function setPropValue(p, v, t) {
    if (p.numKeys > 0) p.setValueAtTime(t, v); else p.setValue(v);
  }

  function setPosition(l, v, t) {
    var pos = l.transform.position;
    if (pos.dimensionsSeparated) {
      setPropValue(l.transform.xPosition, v[0], t);
      setPropValue(l.transform.yPosition, v[1], t);
      if (l.threeDLayer && v.length > 2) setPropValue(l.transform.zPosition, v[2], t);
    } else {
      var cur = pos.valueAtTime(t, false);
      var nv = [v[0], v[1]];
      if (cur.length > 2) nv.push(v.length > 2 ? v[2] : cur[2]);
      setPropValue(pos, nv, t);
    }
  }

  function canTransform(l) { return !(l instanceof CameraLayer) && !(l instanceof LightLayer); }

  /** mode: "fill" (non-uniform, like AE Fit to Comp), "width", "height", "center" */
  F.fit = function (a) {
    var comp = H.comp(), t = comp.time;
    var layers = H.selectedLayers(comp);
    var label = { fill: "Fit to comp", width: "Fit to comp width", height: "Fit to comp height", center: "Center layers" }[a.mode] || "Fit";
    return H.undo(label, function () {
      var n = 0, skipped = [];
      for (var i = 0; i < layers.length; i++) {
        var l = layers[i];
        if (!canTransform(l)) { skipped.push(l.name); continue; }
        var parent = l.parent;
        if (parent) l.parent = null; // AE keeps the layer visually in place
        var r = l.sourceRectAtTime(t, false);
        if (r.width <= 0 || r.height <= 0) { if (parent) l.parent = parent; skipped.push(l.name); continue; }
        var sc = l.transform.scale.valueAtTime(t, false);
        var sx = sc[0], sy = sc[1], sxs = sx < 0 ? -1 : 1, sys = sy < 0 ? -1 : 1;
        if (a.mode === "fill") { sx = sxs * comp.width / r.width * 100; sy = sys * comp.height / r.height * 100; }
        else if (a.mode === "width") { sx = sxs * comp.width / r.width * 100; sy = sys * Math.abs(sx); }
        else if (a.mode === "height") { sy = sys * comp.height / r.height * 100; sx = sxs * Math.abs(sy); }
        if (a.mode !== "center") {
          var ns = [sx, sy];
          if (sc.length > 2) ns.push(sc[2]);
          setPropValue(l.transform.scale, ns, t);
        }
        var ap = l.transform.anchorPoint.valueAtTime(t, false);
        var cx = r.left + r.width / 2, cy = r.top + r.height / 2;
        var dx = (ap[0] - cx) * sx / 100, dy = (ap[1] - cy) * sy / 100;
        var rot = 0;
        try { rot = (l.threeDLayer ? l.transform.zRotation : l.transform.rotation).valueAtTime(t, false) * Math.PI / 180; } catch (er) {}
        var rx = dx * Math.cos(rot) - dy * Math.sin(rot), ry = dx * Math.sin(rot) + dy * Math.cos(rot);
        var curPos = l.transform.position.valueAtTime(t, false);
        var np = [comp.width / 2 + rx, comp.height / 2 + ry];
        if (curPos.length > 2) np.push(curPos[2]);
        setPosition(l, np, t);
        if (parent) l.parent = parent;
        n++;
      }
      return { count: n, skipped: skipped };
    });
  };

  /* -------------------------------------------------------------- cleanup */
  F.countEffects = function () {
    var comp = H.comp(), layers = H.selectedLayers(comp), n = 0;
    for (var i = 0; i < layers.length; i++) {
      try { n += layers[i].property("ADBE Effect Parade").numProperties; } catch (e) {}
    }
    return { effects: n, layers: layers.length };
  };

  F.removeEffects = function () {
    var comp = H.comp(), layers = H.selectedLayers(comp);
    return H.undo("Remove effects", function () {
      var n = 0;
      for (var i = 0; i < layers.length; i++) {
        var fx;
        try { fx = layers[i].property("ADBE Effect Parade"); } catch (e) { continue; }
        if (!fx) continue;
        for (var k = fx.numProperties; k >= 1; k--) { fx.property(k).remove(); n++; }
      }
      return { removed: n };
    });
  };

  F.purge = function () {
    app.purge(PurgeTarget.ALL_CACHES);
    return { purged: true };
  };
})();
