/*
 * DPtoolkit host engine - Motion tab: titles, shake/zoom punch/flash, speed ramps, beat markers, reframe.
 * The panel computes every keyframe; this file only writes them. ExtendScript (ES3), ASCII only.
 */
(function () {
  var H = LumoHost, U = H.util, F = H.fns;
  var KIT = KeyframeInterpolationType;
  function strip(x) { return String(x).replace(/^\s+|\s+$/g, ""); }

  function deselectAll(comp) { for (var i = 1; i <= comp.numLayers; i++) { try { comp.layer(i).selected = false; } catch (e) {} } }
  function uniqueName(comp, base) {
    var names = {}, n = 2;
    for (var i = 1; i <= comp.numLayers; i++) names[comp.layer(i).name] = true;
    if (!names[base]) return base;
    while (names[base + " " + n]) n++;
    return base + " " + n;
  }
  function easeDims(p) {
    if (p.isSpatial) return 1;
    if (p.propertyValueType === PropertyValueType.ThreeD) return 3;
    if (p.propertyValueType === PropertyValueType.TwoD) return 2;
    return 1;
  }
  /** Write keys [{t, v}] at offset t0. ease: "linear" | "smooth" */
  function writeKeys(p, keys, t0, ease) {
    if (!p || !keys || !keys.length) return 0;
    var times = [], vals = [];
    for (var i = 0; i < keys.length; i++) { times.push(t0 + keys[i].t); vals.push(keys[i].v); }
    p.setValuesAtTimes(times, vals);
    for (var k = 1; k <= p.numKeys; k++) {
      var tk = p.keyTime(k);
      if (tk < t0 - 1e-6 || tk > times[times.length - 1] + 1e-6) continue;
      if (ease === "smooth") {
        try {
          p.setInterpolationTypeAtKey(k, KIT.BEZIER, KIT.BEZIER);
          var e = [], n = easeDims(p);
          for (var d = 0; d < n; d++) e.push(new KeyframeEase(0, 55));
          p.setTemporalEaseAtKey(k, e, e);
        } catch (x) {}
      } else { try { p.setInterpolationTypeAtKey(k, KIT.LINEAR, KIT.LINEAR); } catch (x2) {} }
    }
    return keys.length;
  }
  function placeAbove(layer, refs) {
    if (refs.length) { try { layer.moveBefore(H.sortByIndex(refs)[0]); } catch (e) {} }
  }

  /* ------------------------------------------------------------ layer info */
  F.motionInfo = function () {
    var comp = H.comp();
    var layers = H.selectedLayers(comp);
    var l = layers[0], t = comp.time;
    var info = { index: l.index, name: l.name, type: H.layerType(l), startTime: l.startTime, stretch: l.stretch, inPoint: l.inPoint, outPoint: l.outPoint,
      playhead: t, fps: comp.frameRate, width: comp.width, height: comp.height, timeRemap: false, canRemap: false, hasAudio: false, hasVideo: false,
      path: null, srcDuration: 0, srcAtPlayhead: null };
    if (l instanceof AVLayer) {
      try { info.canRemap = l.canSetTimeRemapEnabled; } catch (e) {}
      try { info.timeRemap = l.timeRemapEnabled; } catch (e2) {}
      try { info.hasAudio = l.hasAudio; info.hasVideo = l.hasVideo; } catch (e3) {}
      if (l.source) {
        info.srcDuration = l.source.duration;
        try { if (l.source instanceof FootageItem && l.source.file && !l.source.footageMissing) info.path = l.source.file.fsName; } catch (e4) {}
      }
      if (info.timeRemap) { try { info.srcAtPlayhead = l.property("ADBE Time Remapping").valueAtTime(t, false); } catch (e5) {} }
      else info.srcAtPlayhead = (t - l.startTime) * 100 / (l.stretch || 100);
    }
    return info;
  };

  /* ------------------------------------------------------------ impact */
  function geo(fx, matchName, index) {
    var p = null;
    try { p = fx.property(matchName); } catch (e) {}
    if (!p) { try { p = fx.property(index); } catch (e2) {} }
    return p;
  }
  /** a = { kind: shake|punch|flash, keys: {position, rotation, scale, opacity}, duration, motionBlur } */
  F.impactApply = function (a) {
    var comp = H.comp();
    var refs = H.selectedLayers(comp, false);
    var t0 = comp.time;
    var end = Math.min(comp.duration, t0 + a.duration);
    if (end - t0 < comp.frameDuration) H.fail("NO_ROOM", "The playhead is at the end of the composition.");
    var label = a.kind === "flash" ? "Flash" : a.kind === "punch" ? "Zoom Punch" : "Shake";
    return H.undo(label, function () {
      var L = comp.layers.addSolid([1, 1, 1], uniqueName(comp, "DPtoolkit " + label), comp.width, comp.height, comp.pixelAspect, comp.duration);
      placeAbove(L, refs);
      L.startTime = 0; L.inPoint = t0; L.outPoint = end;
      L.label = 9;
      if (a.kind === "flash") {
        L.blendingMode = BlendingMode.ADD;
        writeKeys(L.property("ADBE Transform Group").property("ADBE Opacity"), a.keys.opacity, t0, "linear");
      } else {
        L.adjustmentLayer = true;
        var fx = L.property("ADBE Effect Parade").addProperty("ADBE Geometry2");
        fx.name = "DPtoolkit " + label;
        if (a.keys.position) writeKeys(geo(fx, "ADBE Geometry2-0002", 2), a.keys.position, t0, "linear");
        if (a.keys.rotation) writeKeys(geo(fx, "ADBE Geometry2-0007", 8), a.keys.rotation, t0, "linear");
        if (a.keys.scale) writeKeys(geo(fx, "ADBE Geometry2-0003", 4), a.keys.scale, t0, a.kind === "shake" ? "smooth" : "linear");
        if (a.motionBlur) {
          try { geo(fx, "ADBE Geometry2-0009", 10).setValue(0); } catch (e1) {}
          try { geo(fx, "ADBE Geometry2-0010", 11).setValue(180); } catch (e2) {}
        }
      }
      deselectAll(comp);
      L.selected = true;
      return { layer: L.name, start: t0, end: end };
    });
  };

  /* ------------------------------------------------------------ speed ramps */
  function layerAt(comp, index) {
    var l = comp.layer(index);
    if (!l) H.fail("NO_LAYER", "The layer is no longer in the composition.");
    return l;
  }
  /** a = { index, keys: [{t, v}], inPoint, outPoint, smooth: none|pixel } */
  F.speedRampApply = function (a) {
    var comp = H.comp();
    var l = layerAt(comp, a.index);
    if (!(l instanceof AVLayer) || !l.canSetTimeRemapEnabled) H.fail("CANT_REMAP", "Speed ramps need a video or precomp layer.");
    return H.undo("Speed ramp", function () {
      l.timeRemapEnabled = true;
      var tr = l.property("ADBE Time Remapping");
      for (var k = tr.numKeys; k >= 1; k--) tr.removeKey(k);
      var times = [], vals = [];
      for (var i = 0; i < a.keys.length; i++) { times.push(a.keys[i].t); vals.push(a.keys[i].v); }
      tr.setValuesAtTimes(times, vals);
      for (var j = 1; j <= tr.numKeys; j++) { try { tr.setInterpolationTypeAtKey(j, KIT.LINEAR, KIT.LINEAR); } catch (e) {} }
      try { l.outPoint = a.outPoint; l.inPoint = a.inPoint; } catch (e2) { try { l.inPoint = a.inPoint; l.outPoint = a.outPoint; } catch (e3) {} }
      if (a.smooth === "pixel") {
        try { l.frameBlendingType = FrameBlendingType.PIXEL_MOTION; comp.frameBlending = true; } catch (e4) {}
      }
      return { keys: tr.numKeys, inPoint: l.inPoint, outPoint: l.outPoint };
    });
  };

  /* app.effects builds the full list of every installed effect EACH time it is read. Reading it
     inside the loop (app.effects.length, app.effects[i]) rebuilt that list thousands of times:
     with many plug-ins that blocked After Effects for minutes. Read it once; remember the answer
     for the rest of the After Effects session. */
  var twixtorCache = null;
  F.twixtorInfo = function () {
    if (twixtorCache) return { effects: twixtorCache, cached: true };
    var out = [];
    try {
      var list = app.effects, n = list.length;
      for (var i = 0; i < n; i++) {
        var e = list[i];
        if (/twixtor/i.test(e.displayName) || /twixtor/i.test(e.matchName)) out.push({ name: e.displayName, matchName: e.matchName });
      }
    } catch (x) {}
    twixtorCache = out;
    return { effects: out };
  };

  /** a = { index, matchName, keys: [{t, v (speed %)}] } */
  F.twixtorApply = function (a) {
    var comp = H.comp();
    var l = layerAt(comp, a.index);
    return H.undo("Twixtor speed ramp", function () {
      var parade = l.property("ADBE Effect Parade"), fx = null;
      for (var i = 1; i <= parade.numProperties; i++) if (parade.property(i).matchName === a.matchName) { fx = parade.property(i); break; }
      var added = false;
      if (!fx) { fx = parade.addProperty(a.matchName); added = true; }
      var speed = null;
      for (var j = 1; j <= fx.numProperties; j++) {
        var p = fx.property(j);
        if (p.propertyType === PropertyType.PROPERTY && /^speed/i.test(p.name) && p.propertyValueType === PropertyValueType.OneD) { speed = p; break; }
      }
      if (!speed) {
        if (added) { try { fx.remove(); } catch (e) {} }
        H.fail("NO_SPEED", "DPtoolkit couldn\u2019t find Twixtor\u2019s Speed setting. Use Time Remap instead.");
      }
      for (var k = speed.numKeys; k >= 1; k--) speed.removeKey(k);
      writeKeys(speed, a.keys, 0, "linear");
      return { effect: fx.name, keys: speed.numKeys };
    });
  };

  /* ------------------------------------------------------------ beat markers */
  var BEAT = /^(Beat|Bar|Hit) \d+$/;
  /** a = { target: layer|comp, index, times: [comp seconds], word: Beat|Bar|Hit, clear } */
  F.beatMarkers = function (a) {
    var comp = H.comp();
    var mk;
    if (a.target === "comp") {
      try { mk = comp.markerProperty; } catch (e) {}
      if (!mk) H.fail("NO_COMP_MARKERS", "This After Effects version can\u2019t add composition markers from scripts. Choose \u201cOn the layer\u201d.");
    } else mk = layerAt(comp, a.index).property("ADBE Marker");
    return H.undo("Beat markers", function () {
      var removed = 0;
      if (a.clear) {
        for (var k = mk.numKeys; k >= 1; k--) {
          var c = "";
          try { c = mk.keyValue(k).comment; } catch (e1) {}
          if (BEAT.test(c)) { mk.removeKey(k); removed++; }
        }
      }
      for (var i = 0; i < a.times.length; i++) {
        var mv = new MarkerValue((a.word || "Beat") + " " + (i + 1));
        try { mv.label = a.word === "Bar" ? 9 : a.word === "Hit" ? 11 : 13; } catch (e2) {}
        mk.setValueAtTime(a.times[i], mv);
      }
      return { added: a.times.length, removed: removed };
    });
  };

  /* ------------------------------------------------------------ reframe */
  /** a = { aspect: "9:16" | "1:1" | "4:5" | "16:9", fit: cover|contain } */
  F.reframe = function (a) {
    var comp = H.comp();
    var parts = String(a.aspect).split(":"), aw = +parts[0], ah = +parts[1];
    if (!(aw > 0 && ah > 0)) H.fail("BAD_ASPECT", "Unknown format: " + a.aspect);
    var shortSide = Math.min(comp.width, comp.height);
    shortSide = Math.max(shortSide, 720);
    var w, h;
    if (aw >= ah) { h = shortSide; w = Math.round(shortSide * aw / ah / 2) * 2; }
    else { w = shortSide; h = Math.round(shortSide * ah / aw / 2) * 2; }
    return H.undo("Reframe " + a.aspect, function () {
      var name = comp.name + " " + aw + "x" + ah;
      var nc = app.project.items.addComp(name, w, h, 1, comp.duration, comp.frameRate);
      try { nc.parentFolder = comp.parentFolder; } catch (e) {}
      try { nc.bgColor = comp.bgColor; } catch (e2) {}
      try { nc.displayStartTime = comp.displayStartTime; } catch (e3) {}
      var L = nc.layers.add(comp);
      var srcW = comp.width * comp.pixelAspect, sx = w / srcW * 100, sy = h / comp.height * 100;
      var s = a.fit === "contain" ? Math.min(sx, sy) : Math.max(sx, sy);
      L.transform.scale.setValue([s, s]);
      L.transform.position.setValue([w / 2, h / 2]);
      try { nc.time = comp.time; } catch (e4) {}
      try { nc.openInViewer(); } catch (e5) {}
      return { name: nc.name, width: w, height: h, scale: Math.round(s * 10) / 10 };
    });
  };

  /* ------------------------------------------------------------ titles */
  function textDocOf(l) { return l.property("ADBE Text Properties").property("ADBE Text Document"); }
  function styleDoc(doc, a) {
    if (a.text !== undefined && a.text !== null) doc.text = a.text;
    if (a.size) doc.fontSize = a.size;
    if (a.color) { doc.applyFill = true; doc.fillColor = a.color; }
    if (a.font) { try { doc.font = a.font; } catch (e) {} }
    try { doc.justification = ParagraphJustification.CENTER_JUSTIFY; } catch (e2) {}
    if (a.stroke) {
      try { doc.applyStroke = true; doc.strokeColor = [0, 0, 0]; doc.strokeWidth = Math.max(2, Math.round((a.size || doc.fontSize) * 0.09)); doc.strokeOverFill = false; } catch (e3) {}
    }
    return doc;
  }
  function centreAnchor(l, t) {
    var r = l.sourceRectAtTime(t, false);
    l.transform.anchorPoint.setValue([r.left + r.width / 2, r.top + r.height / 2]);
  }
  function animateTitle(l, style, t0, t1, comp, y) {
    var tr = l.property("ADBE Transform Group");
    var op = tr.property("ADBE Opacity"), sc = tr.property("ADBE Scale"), pos = tr.property("ADBE Position");
    var x = comp.width / 2, dur = t1 - t0, outLen = Math.min(0.3, dur / 4);
    if (style === "pop") {
      writeKeys(sc, [{ t: 0, v: [0, 0, 100] }, { t: 0.22, v: [110, 110, 100] }, { t: 0.38, v: [100, 100, 100] }], t0, "smooth");
      writeKeys(op, [{ t: 0, v: 0 }, { t: 0.1, v: 100 }], t0, "linear");
    } else if (style === "bounce") {
      writeKeys(sc, [{ t: 0, v: [0, 0, 100] }, { t: 0.2, v: [118, 118, 100] }, { t: 0.32, v: [92, 92, 100] }, { t: 0.42, v: [104, 104, 100] }, { t: 0.52, v: [100, 100, 100] }], t0, "smooth");
      writeKeys(op, [{ t: 0, v: 0 }, { t: 0.08, v: 100 }], t0, "linear");
    } else if (style === "slide") {
      var off = Math.max(40, comp.height * 0.06);
      writeKeys(pos, [{ t: 0, v: [x, y + off] }, { t: 0.45, v: [x, y] }], t0, "smooth");
      writeKeys(op, [{ t: 0, v: 0 }, { t: 0.25, v: 100 }], t0, "linear");
    } else if (style === "typewriter") {
      var ok = false;
      try {
        var an = l.property("ADBE Text Properties").property("ADBE Text Animators").addProperty("ADBE Text Animator");
        an.name = "DPtoolkit Typewriter";
        an.property("ADBE Text Animator Properties").addProperty("ADBE Text Opacity").setValue(0);
        var sel = an.property("ADBE Text Selectors").addProperty("ADBE Text Selector");
        try { sel.property("ADBE Text Range Advanced").property("ADBE Text Selector Smoothness").setValue(0); } catch (e0) {}
        var chars = String(textDocOf(l).value.text).length;
        var typeLen = Math.min(dur * 0.6, Math.max(0.3, chars * 0.045));
        writeKeys(sel.property("ADBE Text Percent Start"), [{ t: 0, v: 0 }, { t: typeLen, v: 100 }], t0, "linear");
        ok = true;
      } catch (e1) {}
      if (!ok) writeKeys(op, [{ t: 0, v: 0 }, { t: 0.4, v: 100 }], t0, "smooth");
    } else if (style === "subtitle") {
      writeKeys(op, [{ t: 0, v: 0 }, { t: 0.08, v: 100 }], t0, "linear");
    } else {
      writeKeys(op, [{ t: 0, v: 0 }, { t: 0.4, v: 100 }], t0, "smooth");
    }
    if (style !== "subtitle" && dur > 0.8) writeKeys(op, [{ t: 0, v: 100 }, { t: outLen, v: 0 }], t1 - outLen, "smooth");
  }

  /** a = { text, style, size, color:[r,g,b], place: center|lower|bottom, duration, font } */
  F.textAdd = function (a) {
    var comp = H.comp();
    var refs = H.selectedLayers(comp, false);
    var style = a.style || "pop";
    var lines = style === "subtitle" ? String(a.text || "").split(/\r?\n/) : [String(a.text || "")];
    var clean = [];
    for (var i = 0; i < lines.length; i++) if (strip(lines[i]) !== "") clean.push(style === "subtitle" ? strip(lines[i]) : lines[i]);
    if (!clean.length) H.fail("NO_TEXT", "Type the text first.");
    var dur = Math.max(0.3, +a.duration || 3);
    var y = a.place === "bottom" ? comp.height * 0.86 : a.place === "lower" ? comp.height * 0.76 : comp.height / 2;
    if (style === "subtitle" && a.place === "center") y = comp.height * 0.86;
    return H.undo(style === "subtitle" ? "Add subtitles" : "Add title", function () {
      var made = [], t = comp.time;
      for (var j = 0; j < clean.length; j++) {
        var t0 = t + j * dur, t1 = Math.min(comp.duration, t0 + dur);
        if (t1 - t0 < comp.frameDuration) break;
        var l = comp.layers.addText(clean[j]);
        var src = textDocOf(l);
        src.setValue(styleDoc(src.value, { text: clean[j], size: a.size, color: a.color, font: a.font, stroke: style === "subtitle" }));
        l.startTime = 0; l.inPoint = t0; l.outPoint = t1;
        centreAnchor(l, t0);
        l.transform.position.setValue([comp.width / 2, y]);
        l.comment = "lumo-text:" + style;
        try { l.name = (style === "subtitle" ? "Subtitle " + (j + 1) : clean[j].replace(/[\r\n]+/g, " ").substring(0, 40)); } catch (en) {}
        animateTitle(l, style, t0, t1, comp, y);
        placeAbove(l, refs);
        made.push(l);
      }
      deselectAll(comp);
      for (var m = 0; m < made.length; m++) made[m].selected = true;
      return { added: made.length, style: style };
    });
  };

  function selectedText(comp) {
    var sel = H.selectedLayers(comp), out = [];
    for (var i = 0; i < sel.length; i++) if (sel[i] instanceof TextLayer) out.push(sel[i]);
    if (!out.length) H.fail("NO_TEXT_LAYER", "Select a text layer first.");
    return out;
  }
  F.textRead = function () {
    var comp = H.comp();
    var l = selectedText(comp)[0];
    var d = textDocOf(l).value, style = null;
    try { var m = /^lumo-text:(\w+)/.exec(l.comment); if (m) style = m[1]; } catch (e) {}
    var col = null;
    try { col = d.fillColor; } catch (e2) {}
    return { text: d.text, size: d.fontSize, color: col, font: d.font, style: style, name: l.name };
  };
  /** a = { text?, size?, color? } applied to every selected text layer */
  F.textUpdate = function (a) {
    var comp = H.comp();
    var layers = selectedText(comp);
    return H.undo("Update text", function () {
      for (var i = 0; i < layers.length; i++) {
        var l = layers[i], src = textDocOf(l);
        var isSub = false;
        try { isSub = /^lumo-text:subtitle/.test(l.comment); } catch (e0) {}
        src.setValue(styleDoc(src.value, { text: layers.length > 1 ? null : a.text, size: a.size, color: a.color, stroke: isSub }));
        var pos = l.transform.position, ap = l.transform.anchorPoint;
        if (!pos.numKeys && !ap.numKeys && !pos.expressionEnabled) {
          var r = l.sourceRectAtTime(comp.time, false);
          var oldA = ap.value, newA = [r.left + r.width / 2, r.top + r.height / 2];
          var s = l.transform.scale.value, p = pos.value;
          var na = oldA.slice(0), np = p.slice(0);
          na[0] = newA[0]; na[1] = newA[1];
          np[0] = p[0] + (newA[0] - oldA[0]) * s[0] / 100; np[1] = p[1] + (newA[1] - oldA[1]) * s[1] / 100;
          ap.setValue(na);
          pos.setValue(np);
        }
      }
      return { updated: layers.length };
    });
  };
})();
