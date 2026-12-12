/*
 * DPtoolkit host engine - Voice isolation: read the selected audio/video layers, and swap a layer's
 * source between the original file and its cleaned version. replaceSource keeps everything that
 * belongs to the layer (in/out points, start time, stretch, time remap, effects, keyframes, markers),
 * so timing and sync stay exactly as they were. The original footage item stays in the project and
 * its file is never changed, so "off" is always one click away.
 * ExtendScript (ES3), ASCII only.
 */
(function () {
  var H = DPHost, F = H.fns;
  var TAG = "DPtoolkit voice isolation";
  var FOLDER = "DPtoolkit Voice";

  function layerKey(l) {
    var id = null;
    try { id = l.id; } catch (e) {}
    return (id !== null && id !== undefined) ? "L" + id : "I" + l.index + "-" + l.name;
  }

  /** "DPtoolkit voice isolation|orig=12|strength=medium" -> { origId: 12, strength: "medium" } */
  function parseTag(comment) {
    var m = String(comment || "").match(/^DPtoolkit voice isolation\|orig=(\d+)\|strength=(\w+)/);
    return m ? { origId: parseInt(m[1], 10), strength: m[2] } : null;
  }

  function itemById(id) {
    try { return app.project.itemByID(id); } catch (e) { return null; }
  }

  /** Cleaned versions of one original that are already in the project: { low: id, medium: id, high: id } */
  function versionsOf(origId) {
    var out = {}, n = 0;
    try { n = app.project.numItems; } catch (e) { return out; }
    for (var i = 1; i <= n; i++) {
      var it = app.project.item(i);
      if (!(it instanceof FootageItem)) continue;
      var t = parseTag(it.comment);
      if (t && t.origId === origId) {
        var ok = true;
        try { if (it.footageMissing) ok = false; } catch (e2) {}
        if (ok) out[t.strength] = it.id;
      }
    }
    return out;
  }

  /** Source time (seconds into the file) that is heard at the comp's playhead; the in point if the playhead is outside the layer. */
  function sourceTimeAt(l, comp) {
    var t = comp.time;
    var a = Math.min(l.inPoint, l.outPoint), b = Math.max(l.inPoint, l.outPoint);
    if (t < a || t >= b) t = a;
    try { if (l.timeRemapEnabled) return l.timeRemap.valueAtTime(t, false); } catch (e) {}
    var st = l.stretch || 100;
    return (t - l.startTime) * 100 / st;
  }

  function reasonFor(l) {
    if (!(l instanceof AVLayer) || !l.source || !(l.source instanceof FootageItem)) return "is not an audio or video file layer";
    var has = false;
    try { has = l.hasAudio; } catch (e) {}
    if (!has) return "has no audio";
    return null;
  }

  /** The selected layers that can be cleaned, with what the panel needs to process and switch them. */
  F.voiceLayers = function () {
    var comp = H.comp();
    var sel = H.sortByIndex(H.selectedLayers(comp, false));
    var out = { layers: [], skipped: [] };
    for (var i = 0; i < sel.length; i++) {
      var l = sel[i], why = reasonFor(l);
      if (why) { out.skipped.push({ name: l.name, reason: why }); continue; }
      var src = l.source, tag = parseTag(src.comment), orig = src, origMissing = false;
      if (tag) {
        orig = itemById(tag.origId);
        if (!orig || !(orig instanceof FootageItem)) { orig = src; origMissing = true; }
      }
      if (!orig.file) { out.skipped.push({ name: l.name, reason: "isn't a file on disk" }); continue; }
      var missing = false;
      try { missing = orig.footageMissing; } catch (e) {}
      if (missing) { out.skipped.push({ name: l.name, reason: "points to a missing file" }); continue; }
      var hv = false;
      try { hv = orig.hasVideo && !(orig.mainSource && orig.mainSource.isStill); } catch (e2) {}
      out.layers.push({
        key: layerKey(l), index: l.index, name: l.name,
        currentId: src.id, origId: orig.id, path: orig.file.fsName, hasVideo: hv,
        isolated: !!tag && !origMissing, strength: tag ? tag.strength : null, origMissing: origMissing,
        versions: versionsOf(orig.id),
        sourceTime: sourceTimeAt(l, comp), sourceDuration: orig.duration
      });
    }
    return out;
  };

  function findLayer(comp, key) {
    for (var i = 1; i <= comp.numLayers; i++) { var l = comp.layer(i); if (layerKey(l) === key) return l; }
    return null;
  }

  function voiceFolder() {
    var root = app.project.rootFolder;
    for (var i = 1; i <= root.numItems; i++) {
      var it = root.item(i);
      if (it instanceof FolderItem && it.name === FOLDER) return it;
    }
    return app.project.items.addFolder(FOLDER);
  }

  /** A footage item for the cleaned file: reused if that file is already in the project, else imported. */
  function cleanItem(file, orig, strength) {
    var n = app.project.numItems;
    for (var i = 1; i <= n; i++) {
      var it = app.project.item(i);
      if (it instanceof FootageItem && it.file && it.file.fsName === file) { it.comment = TAG + "|orig=" + orig.id + "|strength=" + strength; return it; }
    }
    var f = new File(file);
    if (!f.exists) return null;
    var io = new ImportOptions(f);
    io.importAs = ImportAsType.FOOTAGE;
    var item = app.project.importFile(io);
    try { item.parentFolder = voiceFolder(); } catch (e) {}
    item.comment = TAG + "|orig=" + orig.id + "|strength=" + strength;
    // the same interpretation as the original, so the picture of a video plays exactly as before
    try { if (orig.mainSource.conformFrameRate > 0) item.mainSource.conformFrameRate = orig.mainSource.conformFrameRate; } catch (e2) {}
    try { if (orig.hasVideo) item.pixelAspect = orig.pixelAspect; } catch (e3) {}
    return item;
  }

  /**
   * Point layers at another source. a.uses = [{ key, name, expectId, itemId?, file?, origId, strength? }]
   * itemId: an item already in the project (the original, or a cleaned version); file: a cleaned file to import.
   * expectId guards against a layer that was changed while the audio was being processed.
   */
  F.voiceUse = function (a) {
    var comp = H.comp();
    var uses = a.uses || [];
    return H.undo(a.label || "Voice isolation", function () {
      var done = 0, skipped = [];
      for (var i = 0; i < uses.length; i++) {
        var u = uses[i], l = findLayer(comp, u.key);
        if (!l) { skipped.push({ name: u.name, reason: "is no longer in the composition" }); continue; }
        if (!l.source || l.source.id !== u.expectId) { skipped.push({ name: l.name, reason: "changed while it was being processed" }); continue; }
        var item = null;
        if (u.itemId) item = itemById(u.itemId);
        if (!item && u.file) {
          var orig = itemById(u.origId);
          if (orig) item = cleanItem(u.file, orig, u.strength || "medium");
        }
        if (!item) { skipped.push({ name: l.name, reason: "its audio file is missing" }); continue; }
        if (item !== l.source) l.replaceSource(item, false);
        done++;
      }
      return { done: done, skipped: skipped };
    });
  };
})();
