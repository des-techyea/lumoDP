/*
 * DPtoolkit host engine - Auto Captions.
 * captionsSources: describes how the selected layers sound in the comp (which file, which part, how
 *   comp time maps to source time through trims, offsets, stretch, Time Remap and precomps).
 *   The panel decodes and transcribes; this file never touches audio.
 * captionsAdd: writes the caption text layers in one undo group.
 * ExtendScript (ES3), ASCII only.
 */
(function () {
  var H = DPHost, F = H.fns;
  var TAG = "dp-caption:";

  function r5(x) { return Math.round(x * 100000) / 100000; }
  function layerKey(l) {
    var id = null;
    try { id = l.id; } catch (e) {}
    return (id !== null && id !== undefined) ? "L" + id : "I" + l.index + "-" + l.name;
  }
  function compKey(c) { var id = null; try { id = c.id; } catch (e) {} return id !== null && id !== undefined ? "C" + id : "N" + c.name; }

  /** Why a layer can't be heard, or null. */
  function silentReason(l) {
    if (!(l instanceof AVLayer)) return "isn't an audio or video layer";
    var has = false;
    try { has = l.hasAudio; } catch (e) {}
    if (!has) return "has no audio";
    var on = true;
    try { on = l.audioEnabled; } catch (e2) {}
    if (!on) return "has its audio switched off";
    if (!l.source) return "has no source";
    try { if (l.source.footageMissing) return "has missing footage"; } catch (e3) {}
    return null;
  }

  /* ---------------- time maps: { type: "lin", a, b } or { type: "knots", t0, dt, v[] } (top comp time -> this time) */
  function mapAt(m, t) {
    if (m.type === "lin") return m.a * t + m.b;
    var x = (t - m.t0) / m.dt, n = m.v.length;
    if (x <= 0) return m.v[0];
    if (x >= n - 1) return m.v[n - 1];
    var i = Math.floor(x), f = x - i;
    return m.v[i] + (m.v[i + 1] - m.v[i]) * f;
  }
  function intersect(ranges, lo, hi) {
    var out = [];
    for (var i = 0; i < ranges.length; i++) {
      var a = Math.max(ranges[i][0], lo), b = Math.min(ranges[i][1], hi);
      if (b - a > 1e-6) out.push([a, b]);
    }
    return out;
  }
  /** Top-comp ranges (within `ranges`) where map(t) lies in [lo, hi]. */
  function inverseRanges(m, ranges, lo, hi, dt) {
    if (m.type === "lin") {
      if (Math.abs(m.a) < 1e-9) { var c = m.b; return (c >= lo && c <= hi) ? ranges.slice(0) : []; }
      var x = (lo - m.b) / m.a, y = (hi - m.b) / m.a;
      return intersect(ranges, Math.min(x, y), Math.max(x, y));
    }
    var out = [];
    for (var i = 0; i < ranges.length; i++) {
      var start = null, t;
      for (t = ranges[i][0]; t <= ranges[i][1] + 1e-9; t += dt) {
        var v = mapAt(m, t), inside = v >= lo - 1e-6 && v <= hi + 1e-6;
        if (inside && start === null) start = t;
        if (!inside && start !== null) { out.push([start, t]); start = null; }
      }
      if (start !== null) out.push([start, Math.min(t, ranges[i][1])]);
    }
    return out;
  }
  function bounds(ranges) {
    var lo = Infinity, hi = -Infinity;
    for (var i = 0; i < ranges.length; i++) { if (ranges[i][0] < lo) lo = ranges[i][0]; if (ranges[i][1] > hi) hi = ranges[i][1]; }
    return [lo, hi];
  }

  /** comp time (of the layer's comp) -> layer source time */
  function innerMap(l) {
    var remap = false;
    try { remap = l.timeRemapEnabled; } catch (e) {}
    if (remap) return { remap: l.property("ADBE Time Remapping") };
    var k = 100 / (l.stretch || 100);
    return { lin: { a: k, b: -l.startTime * k } };
  }
  function compose(outer, inner, active, dt) {
    if (outer.type === "lin" && inner.lin) return { type: "lin", a: r5(outer.a * inner.lin.a), b: r5(inner.lin.a * outer.b + inner.lin.b) };
    var bb = bounds(active), n = Math.ceil((bb[1] - bb[0]) / dt) + 2;
    while (n > 120000) { dt *= 2; n = Math.ceil((bb[1] - bb[0]) / dt) + 2; }
    var v = [];
    for (var i = 0; i < n; i++) {
      var ct = mapAt(outer, bb[0] + i * dt);
      v.push(r5(inner.lin ? inner.lin.a * ct + inner.lin.b : inner.remap.valueAtTime(ct, false)));
    }
    return { type: "knots", t0: r5(bb[0]), dt: dt, v: v };
  }

  function collect(l, outer, ranges, comp, out, depth, label, dt) {
    var lo = Math.max(l.inPoint, 0), hi = Math.min(l.outPoint, comp.duration);
    if (hi <= lo) return;
    var active = inverseRanges(outer, ranges, lo, hi, dt);
    if (!active.length) return;
    var m = compose(outer, innerMap(l), active, dt);
    var src = l.source;
    if (src instanceof CompItem) {
      if (depth > 8) { out.skipped.push({ name: label, reason: "is nested too deeply" }); return; }
      var solo = false, j;
      for (j = 1; j <= src.numLayers; j++) { try { if (src.layer(j).solo && src.layer(j).hasAudio) solo = true; } catch (e0) {} }
      for (j = 1; j <= src.numLayers; j++) {
        var lj = src.layer(j);
        if (silentReason(lj)) continue;
        try { if (lj.guideLayer) continue; } catch (e1) {}
        if (solo) { try { if (!lj.solo) continue; } catch (e2) {} }
        collect(lj, m, active, src, out, depth + 1, label + " > " + lj.name, dt);
      }
      return;
    }
    var path = null;
    try { if (src.file) path = src.file.fsName; } catch (e3) {}
    if (!path) { out.skipped.push({ name: label, reason: "has no file DPtoolkit can read" }); return; }
    var act = [];
    for (var i = 0; i < active.length; i++) act.push([r5(active[i][0]), r5(active[i][1])]);
    out.pieces.push({ path: path, name: label, map: m, active: act, srcDuration: src.duration });
  }

  /** The selected layers, as they sound in the active comp. */
  F.captionsSources = function () {
    var comp = H.comp();
    var sel = H.sortByIndex(H.selectedLayers(comp));
    var dt = 1 / Math.max(25, Math.min(60, comp.frameRate));
    var out = { pieces: [], skipped: [] }, ids = [];
    for (var i = 0; i < sel.length; i++) {
      var l = sel[i];
      ids.push(layerKey(l));
      var why = silentReason(l);
      if (why) { out.skipped.push({ name: l.name, reason: why }); continue; }
      collect(l, { type: "lin", a: 1, b: 0 }, [[0, comp.duration]], comp, out, 0, l.name, dt);
    }
    ids.sort();
    var dst = 0;
    try { dst = comp.displayStartTime; } catch (e) {}
    return {
      comp: { name: comp.name, width: comp.width, height: comp.height, fps: comp.frameRate, duration: comp.duration, displayStart: dst },
      key: compKey(comp) + ":" + ids.join(","), layers: sel.length, pieces: out.pieces, skipped: out.skipped
    };
  };

  function tagged(comp, key) {
    var out = [];
    for (var i = 1; i <= comp.numLayers; i++) {
      var l = comp.layer(i);
      if (!(l instanceof TextLayer)) continue;
      var c = "";
      try { c = l.comment; } catch (e) {}
      if (c === TAG + key) out.push(l);
    }
    return out;
  }
  /** How many captions DPtoolkit made earlier for this selection (key from captionsSources). */
  F.captionsCount = function (a) {
    var comp = H.comp(false);
    return { count: comp ? tagged(comp, a.key || "").length : 0 };
  };

  F.captionsFonts = function () {
    var out = [];
    try {
      var all = app.fonts.allFonts;
      for (var i = 0; i < all.length && out.length < 4000; i++) {
        var fam = all[i];
        for (var j = 0; j < fam.length && out.length < 4000; j++) {
          var f = fam[j];
          out.push({ ps: f.postScriptName, name: f.familyName + " " + f.styleName });
        }
      }
    } catch (e) { return { fonts: null }; }
    return { fonts: out };
  };

  /* ---------------- writing */
  function setColor(p, c) {
    try { p.setValue([c[0], c[1], c[2], 1]); } catch (e) { p.setValue([c[0], c[1], c[2]]); }
  }
  function keys(p, list, ease) {
    for (var i = 0; i < list.length; i++) p.setValueAtTime(list[i][0], list[i][1]);
    for (var k = 1; k <= p.numKeys; k++) {
      try {
        if (ease === "hold") p.setInterpolationTypeAtKey(k, KeyframeInterpolationType.HOLD, KeyframeInterpolationType.HOLD);
        else if (ease === "linear") p.setInterpolationTypeAtKey(k, KeyframeInterpolationType.LINEAR, KeyframeInterpolationType.LINEAR);
        else {
          p.setInterpolationTypeAtKey(k, KeyframeInterpolationType.BEZIER, KeyframeInterpolationType.BEZIER);
          var n = p.propertyValueType === PropertyValueType.ThreeD ? 3 : p.propertyValueType === PropertyValueType.TwoD ? 2 : 1, e = [];
          for (var d = 0; d < n; d++) e.push(new KeyframeEase(0, 60));
          p.setTemporalEaseAtKey(k, e, e);
        }
      } catch (x) {}
    }
  }
  function styleDoc(doc, s, text) {
    doc.text = text;
    if (s.font) { try { doc.font = s.font; } catch (e) {} }
    doc.fontSize = s.size;
    doc.applyFill = true;
    doc.fillColor = s.fill;
    try { doc.justification = ParagraphJustification.CENTER_JUSTIFY; } catch (e2) {}
    try { doc.autoLeading = true; } catch (e3) {}
    if (s.strokeWidth > 0) {
      try { doc.applyStroke = true; doc.strokeColor = s.strokeColor; doc.strokeWidth = s.strokeWidth; doc.strokeOverFill = false; } catch (e4) {}
      try { doc.lineJoinType = LineJoinType.LINE_JOIN_ROUND; } catch (e5) {}
    } else { try { doc.applyStroke = false; } catch (e6) {} }
    return doc;
  }
  function addShadow(l, size) {
    var fx = l.property("ADBE Effect Parade").addProperty("ADBE Drop Shadow");
    try { setColor(fx.property("ADBE Drop Shadow-0001"), [0, 0, 0]); } catch (e) {}
    var op = fx.property("ADBE Drop Shadow-0002");
    try { op.setValue(140); } catch (e1) { try { op.setValue(55); } catch (e2) {} }
    try { fx.property("ADBE Drop Shadow-0004").setValue(Math.max(2, Math.round(size * 0.05))); } catch (e3) {}
    try { fx.property("ADBE Drop Shadow-0005").setValue(Math.max(4, Math.round(size * 0.22))); } catch (e4) {}
  }
  /** Word Highlight: one animator, a range selector based on words, its offset jumps (hold keys) to the word being spoken. */
  function addHighlight(l, cap, color) {
    var an = l.property("ADBE Text Properties").property("ADBE Text Animators").addProperty("ADBE Text Animator");
    try { an.name = "DPtoolkit Highlight"; } catch (e) {}
    setColor(an.property("ADBE Text Animator Properties").addProperty("ADBE Text Fill Color"), color);
    var sel = an.property("ADBE Text Selectors").addProperty("ADBE Text Selector");
    var adv = sel.property("ADBE Text Range Advanced");
    adv.property("ADBE Text Range Type2").setValue(3); // based on words
    var ws = cap.words, list = [], k;
    var useIndex = true;
    try {
      adv.property("ADBE Text Range Units").setValue(2); // index
      sel.property("ADBE Text Index Start").setValue(0);
      sel.property("ADBE Text Index End").setValue(1);
    } catch (e1) { useIndex = false; }
    if (useIndex) {
      if (ws[0].start > cap.start + 0.001) list.push([cap.start, -1]);
      for (k = 0; k < ws.length; k++) list.push([Math.max(cap.start, ws[k].start), k]);
      keys(sel.property("ADBE Text Index Offset"), dedupe(list), "hold");
    } else {
      var n = ws.length, ls = [], le = [];
      if (ws[0].start > cap.start + 0.001) { ls.push([cap.start, 0]); le.push([cap.start, 0]); }
      for (k = 0; k < n; k++) { var t = Math.max(cap.start, ws[k].start); ls.push([t, k / n * 100]); le.push([t, (k + 1) / n * 100]); }
      keys(sel.property("ADBE Text Percent Start"), dedupe(ls), "hold");
      keys(sel.property("ADBE Text Percent End"), dedupe(le), "hold");
    }
  }
  /** Keys at the same frame: keep the last one. */
  function dedupe(list) {
    var out = [];
    for (var i = 0; i < list.length; i++) {
      if (out.length && Math.abs(out[out.length - 1][0] - list[i][0]) < 0.004) out[out.length - 1] = list[i];
      else out.push(list[i]);
    }
    return out;
  }
  /** Apple: clean words that rise, sharpen and fade in one after another as they are spoken, then the caption fades away.
      One animator (opacity 0, a little lower, blurred) on the words not yet spoken; its Start moves word by word with a soft ease. */
  var LEAD = 0.05; // seconds captions and Apple words appear before they are heard (a frame or two: reads as exactly in sync)

  function addApple(l, cap, size, t1) {
    var an = l.property("ADBE Text Properties").property("ADBE Text Animators").addProperty("ADBE Text Animator");
    try { an.name = "DPtoolkit Apple"; } catch (e) {}
    var props = an.property("ADBE Text Animator Properties");
    try { props.addProperty("ADBE Text Opacity").setValue(0); } catch (e1) {}
    try { props.addProperty("ADBE Text Position 3D").setValue([0, Math.round(size * 0.28), 0]); } catch (e2) {}
    try { var b = Math.max(4, Math.round(size * 0.18)); props.addProperty("ADBE Text Blur").setValue([b, b]); } catch (e3) {}
    try { props.addProperty("ADBE Text Scale 3D").setValue([94, 94, 100]); } catch (e4) {}
    var sel = an.property("ADBE Text Selectors").addProperty("ADBE Text Selector");
    try { sel.property("ADBE Text Range Advanced").property("ADBE Text Range Type2").setValue(3); } catch (e5) {} // based on words
    var ws = cap.words || [], n = ws.length, list = [], k, fd = cap.fd;
    if (!n) list = [[cap.start, 0], [cap.start + 0.36, 100]];
    else {
      for (k = 0; k < n; k++) {
        // each word finishes arriving as it is spoken, not after
        var t = Math.max(cap.start, ws[k].start - LEAD), next = k + 1 < n ? Math.max(t, ws[k + 1].start - LEAD) : t1;
        var d = Math.max(fd, Math.min(0.32, next - t));
        list.push([t, k / n * 100]);
        list.push([t + d, (k + 1) / n * 100]);
      }
    }
    keys(sel.property("ADBE Text Percent Start"), dedupe(list), "smooth");
    var op = l.property("ADBE Transform Group").property("ADBE Opacity");
    if (t1 - cap.start > 0.5) keys(op, [[t1 - 0.14, 100], [t1, 0]], "smooth");
  }

  function addPop(l, t0) {
    var tr = l.property("ADBE Transform Group");
    keys(tr.property("ADBE Scale"), [[t0, [72, 72, 100]], [t0 + 0.12, [108, 108, 100]], [t0 + 0.22, [100, 100, 100]]], "smooth");
    keys(tr.property("ADBE Opacity"), [[t0, 0], [t0 + 0.06, 100]], "linear");
  }

  /* ------------------------------------------------------------ text templates */
  function eachComp(cb) {
    var n = 0;
    try { n = app.project.numItems; } catch (e) { return; }
    for (var i = 1; i <= n; i++) { var it = app.project.item(i); if (it instanceof CompItem) cb(it); }
  }
  function findTemplate(t) {
    var hit = null;
    if (!t) return null;
    eachComp(function (c) {
      if (hit || c.name !== t.comp) return;
      for (var j = 1; j <= c.numLayers; j++) {
        var l = c.layer(j);
        if (l instanceof TextLayer && l.name === t.layer && String(l.comment || "").indexOf(TAG) !== 0) { hit = l; return; }
      }
    });
    return hit;
  }

  /** a = { folder? } -> text layers in the project (only comps inside the folder when given), for choosing a template. */
  F.captionTemplateLayers = function (a) {
    var out = [];
    eachComp(function (c) {
      if (a && a.folder) { var f = c.parentFolder, inside = false; while (f) { if (f.name === a.folder) { inside = true; break; } try { f = f.parentFolder; } catch (e) { f = null; } if (f === app.project.rootFolder) break; } if (!inside) return; }
      for (var j = 1; j <= c.numLayers; j++) {
        var l = c.layer(j);
        if (!(l instanceof TextLayer) || String(l.comment || "").indexOf(TAG) === 0) continue;
        out.push({ comp: c.name, layer: l.name });
      }
    });
    return { layers: out };
  };
  /** The text layer selected in the active comp, to use as caption template. */
  F.captionTemplateSelected = function () {
    var comp = H.comp(), sel = comp.selectedLayers;
    for (var i = 0; i < sel.length; i++) if (sel[i] instanceof TextLayer) return { comp: comp.name, layer: sel[i].name };
    H.fail("NO_TEXT", "Select the text layer with your animation first (in any comp), then try again.");
  };
  F.captionTemplateFind = function (a) { return { found: !!findTemplate(a) }; };

  // move every key (and layer marker) of l: the intro stays at the start, the outro follows the end; shorter captions squeeze both
  function retimeCopy(l, t0, dur, t1) {
    var cd = t1 - t0, k = dur > 0 ? Math.min(1, cd / dur) : 1;
    if (dur <= 0 || Math.abs(cd - dur) < 1e-4) return;
    function map(t) { var rel = t - t0; return rel <= dur / 2 ? t0 + rel * k : t1 - (dur - rel) * k; }
    var props = [];
    H.walk(l, "", function (p) { if (p.numKeys > 0) props.push(p); });
    for (var i = 0; i < props.length; i++) {
      var p = props[i], keys = [], j;
      if (p.matchName === "ADBE Marker") {
        for (j = 1; j <= p.numKeys; j++) keys.push({ t: p.keyTime(j), v: p.keyValue(j) });
        for (j = p.numKeys; j >= 1; j--) p.removeKey(j);
        for (j = 0; j < keys.length; j++) p.setValueAtTime(map(keys[j].t), keys[j].v);
        continue;
      }
      for (j = 1; j <= p.numKeys; j++) keys.push(H.keyIO.read(p, j));
      for (j = p.numKeys; j >= 1; j--) p.removeKey(j);
      for (j = 0; j < keys.length; j++) H.keyIO.write(p, map(keys[j].t), keys[j], k);
    }
  }
  function setText(tp, text) {
    if (tp.numKeys > 0) {
      for (var i = 1; i <= tp.numKeys; i++) { var d = tp.keyValue(i); d.text = text; tp.setValueAtKey(i, d); }
    } else { var doc = tp.value; doc.text = text; tp.setValue(doc); }
  }
  function layerIds(comp) {
    var ids = {}, id;
    for (var i = 1; i <= comp.numLayers; i++) {
      id = null;
      try { id = comp.layer(i).id; } catch (e) {}
      if (id === null || id === undefined) return null; // After Effects before 2022: no layer ids
      ids["L" + id] = true;
    }
    return ids;
  }
  /** Copy the template layer into comp and return the copy. copyToComp puts it above the selected layer,
      not always on top, so the copy is the layer that wasn't there before. */
  function copyTemplate(comp, tpl) {
    var before = layerIds(comp), i, l, id;
    if (!before) { for (i = 1; i <= comp.numLayers; i++) { try { comp.layer(i).selected = false; } catch (e) {} } } // nothing selected: the copy goes on top
    tpl.copyToComp(comp);
    if (before) {
      for (i = 1; i <= comp.numLayers; i++) {
        l = comp.layer(i); id = null;
        try { id = l.id; } catch (e2) {}
        if (!before["L" + id]) return l;
      }
    }
    return comp.layer(1);
  }
  function fromTemplate(comp, tpl, text, t0, t1) {
    var tIn = tpl.inPoint, dur = tpl.outPoint - tpl.inPoint;
    var l = copyTemplate(comp, tpl), tp = null;
    try { tp = l.property("ADBE Text Properties"); } catch (e) {}
    if (!tp) H.fail("TEMPLATE_COPY", "Couldn\u2019t place the template text layer \u201c" + tpl.name + "\u201d in this comp. Choose it again under Animation.");
    l.startTime = tpl.startTime + (t0 - tIn); // everything (keys, markers) moves along
    l.inPoint = t0; l.outPoint = t0 + Math.max(dur, t1 - t0);
    retimeCopy(l, t0, dur, t1);
    l.outPoint = t1;
    setText(tp.property("ADBE Text Document"), text);
    return l;
  }

  /**
   * a = { key, replace, style: { look: clean|apple|tiktok|highlight|pop, font, size, fill[3], strokeWidth, strokeColor[3], highlight[3], y (0..1) },
   *       captions: [{ start, end, text ("\r" between lines), words: [{ start, end }] }] }
   */
  F.captionsAdd = function (a) {
    var comp = H.comp();
    var caps = a.captions || [], s = a.style || {};
    if (!caps.length) H.fail("NO_CAPTIONS", "There are no captions to add.");
    var tag = TAG + (a.key || "");
    var refs = H.selectedLayers(comp, false);
    var fd = comp.frameDuration;
    var tpl = null;
    if (s.template) {
      tpl = findTemplate(s.template);
      if (!tpl) H.fail("NO_TEMPLATE", "The template text layer \u201c" + s.template.layer + "\u201d in \u201c" + s.template.comp + "\u201d isn\u2019t in this project. Choose it again under Animation.");
    }
    return H.undo("Add captions", function () {
      var removed = 0, i;
      if (a.replace) {
        var old = tagged(comp, a.key || "");
        for (i = 0; i < old.length; i++) { old[i].remove(); removed++; }
        var keep = [];
        for (i = 0; i < refs.length; i++) { try { if (refs[i].index) keep.push(refs[i]); } catch (eGone) {} }
        refs = keep;
      }
      var top = refs.length ? H.sortByIndex(refs)[0] : null;
      var made = [], prevEnd = 0;
      for (i = 0; i < caps.length; i++) {
        var c = caps[i];
        // show each caption a frame or two before the voice (the eye needs a moment), never over the one before
        var t0 = Math.round(Math.max(prevEnd, c.start - LEAD) / fd) * fd, t1 = Math.round(c.end / fd) * fd;
        if (t1 > comp.duration) t1 = comp.duration;
        if (t0 >= comp.duration) continue;
        if (t1 - t0 < fd) t1 = t0 + fd;
        prevEnd = t1;
        if (tpl) {
          var lt = fromTemplate(comp, tpl, c.text, t0, t1);
          lt.comment = tag;
          try { lt.name = "Caption " + (i + 1) + " - " + c.text.replace(/[\r\n]+/g, " ").substring(0, 36); } catch (eTn) {}
          if (top) { try { lt.moveBefore(top); } catch (eTm) {} }
          made.push(lt);
          continue;
        }
        var l = comp.layers.addText(c.text);
        var tp = l.property("ADBE Text Properties").property("ADBE Text Document");
        tp.setValue(styleDoc(tp.value, s, c.text));
        l.startTime = 0;
        l.inPoint = t0;
        l.outPoint = t1;
        // anchor at the bottom centre of the text, so one- and two-line captions share the same baseline
        var r = l.sourceRectAtTime(t0, false);
        l.transform.anchorPoint.setValue([r.left + r.width / 2, r.top + r.height]);
        l.transform.position.setValue([comp.width / 2, comp.height * (s.y || 0.8)]);
        if (s.look === "clean") addShadow(l, s.size);
        if (s.look === "highlight" && c.words && c.words.length) addHighlight(l, { start: t0, words: c.words }, s.highlight || [1, 0.84, 0]);
        if (s.look === "pop") addPop(l, t0);
        if (s.look === "apple") { addShadow(l, s.size); addApple(l, { start: t0, words: c.words, fd: fd }, s.size, t1); }
        l.comment = tag;
        try { l.name = "Caption " + (i + 1) + " - " + c.text.replace(/[\r\n]+/g, " ").substring(0, 36); } catch (eN) {}
        if (top) { try { l.moveBefore(top); } catch (eM) {} }
        made.push(l);
      }
      for (i = 1; i <= comp.numLayers; i++) { try { comp.layer(i).selected = false; } catch (eS) {} }
      for (i = 0; i < made.length; i++) made[i].selected = true;
      return { added: made.length, removed: removed };
    });
  };
})();
