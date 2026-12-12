/*
 * DPtoolkit host engine \u2014 media import, timeline placement and bad-frame markers.
 */
(function () {
  var H = DPHost, U = H.util, F = H.fns;

  function findOrCreateFolder(name) {
    for (var i = 1; i <= app.project.numItems; i++) {
      var it = app.project.item(i);
      if (it instanceof FolderItem && it.name === name && it.parentFolder === app.project.rootFolder) return it;
    }
    return app.project.items.addFolder(name);
  }

  /**
   * a = { path, folder: "DPtoolkit Imports", place: true, name }
   * Imports a file into the Project panel and, when a composition is active, places it at the CTI
   * directly above the selected layer (or at the top).
   */
  F.importAndPlace = function (a) {
    var f = new File(a.path);
    if (!f.exists) H.fail("NO_FILE", "File not found: " + a.path);
    return H.undo("Import " + f.displayName, function () {
      var io = new ImportOptions(f);
      if (!io.canImportAs(ImportAsType.FOOTAGE)) H.fail("CANT_IMPORT", "After Effects can\u2019t import this file type: " + f.displayName);
      io.importAs = ImportAsType.FOOTAGE;
      var item = app.project.importFile(io);
      if (a.folder) { try { item.parentFolder = findOrCreateFolder(a.folder); } catch (e) {} }
      if (a.name) { try { item.name = a.name; } catch (e2) {} }
      var comp = H.comp(false);
      if (!comp || a.place === false) return { imported: true, placed: false, item: item.name };
      var isStill = false;
      try { isStill = !!(item.mainSource && item.mainSource.isStill); } catch (es0) {}
      if (a.fit && isStill) {
        // the shared new-layer rule (Edit > New layer > Clipboard): selected clip(s) -> their range, else the whole comp
        var range = H.newLayerRange(comp); // read before the layer is added
        var FL = comp.layers.add(item);
        if (range.refs.length) FL.moveBefore(H.sortByIndex(range.refs)[0]);
        H.applyRange(FL, range);
        for (var k = 1; k <= comp.numLayers; k++) comp.layer(k).selected = false;
        FL.selected = true;
        return { imported: true, placed: true, item: item.name, layer: FL.name, comp: comp.name, start: FL.inPoint, still: true,
          clips: range.refs.length, clip: range.refs.length === 1 ? range.refs[0].name : null, length: FL.outPoint - FL.inPoint };
      }
      var tc = H.targetClips(comp, H.selectedLayers(comp, false)), refs = tc.refs;
      var L = comp.layers.add(item);
      L.startTime = comp.time - (a.offset > 0 ? a.offset : 0); // e.g. a riser: its end lands on the playhead
      if (refs.length) L.moveBefore(H.sortByIndex(refs)[0]);
      var still = false;
      try { still = !!(item.mainSource && item.mainSource.isStill); } catch (es) {}
      if (still) {
        // an image has no length of its own: cover the clip it sits on (or the rest of the comp)
        var span = H.spanOf(refs);
        var inP = span ? span.inP : comp.time, outP = span ? span.outP : comp.duration;
        L.startTime = 0;
        // never let the in point pass the out point while moving: set the side that keeps the bar valid first
        try { if (inP >= L.outPoint) { L.outPoint = outP; L.inPoint = inP; } else { L.inPoint = inP; L.outPoint = outP; } } catch (et) {}
      }
      for (var i = 1; i <= comp.numLayers; i++) comp.layer(i).selected = false;
      L.selected = true;
      return { imported: true, placed: true, item: item.name, layer: L.name, comp: comp.name, start: L.inPoint, still: still, clip: tc.auto ? tc.auto.name : (refs.length ? refs[0].name : null) };
    });
  };

  /** Information the panel needs to analyse the selected footage layer with FFmpeg. */
  F.footageInfo = function () {
    var comp = H.comp();
    var layers = H.selectedLayers(comp);
    var l = layers[0];
    if (!(l instanceof AVLayer) || !l.source || !(l.source instanceof FootageItem)) H.fail("NOT_FOOTAGE", "Select a video footage layer (not a precomp, solid or text layer).");
    var src = l.source;
    if (!src.file) H.fail("NOT_FILE", "This layer\u2019s footage isn\u2019t a file on disk.");
    if (src.footageMissing) H.fail("MISSING", "The footage file is missing: " + src.file.fsName);
    if (!src.hasVideo) H.fail("NO_VIDEO", "This footage has no video.");
    if (src.mainSource && src.mainSource.isStill) H.fail("STILL", "This is a still image.");
    return {
      path: src.file.fsName,
      layerIndex: l.index,
      layerName: l.name,
      startTime: l.startTime,
      stretch: l.stretch,
      inPoint: l.inPoint,
      outPoint: l.outPoint,
      timeRemap: l.timeRemapEnabled,
      sourceFps: src.frameRate,
      compFps: comp.frameRate,
      sourceDuration: src.duration
    };
  };

  /** a = { layerIndex, markers: [{time, label, comment}], clear: bool } (times are comp times) */
  F.addMarkers = function (a) {
    var comp = H.comp();
    var l = comp.layer(a.layerIndex);
    if (!l) H.fail("NO_LAYER", "The analysed layer no longer exists.");
    return H.undo("Mark bad frames", function () {
      var mk = l.property("ADBE Marker");
      if (a.clear) {
        for (var k = mk.numKeys; k >= 1; k--) {
          var c = mk.keyValue(k).comment;
          if (c && c.indexOf("DPtoolkit:") === 0) mk.removeKey(k);
        }
      }
      var n = 0;
      for (var i = 0; i < a.markers.length; i++) {
        var m = a.markers[i];
        var mv = new MarkerValue("DPtoolkit: " + m.comment);
        try { if (m.label) mv.label = m.label; } catch (e) {}
        mk.setValueAtTime(m.time, mv);
        n++;
      }
      return { added: n };
    });
  };

  F.clearMarkers = function () {
    var comp = H.comp();
    var layers = H.selectedLayers(comp);
    return H.undo("Clear bad-frame markers", function () {
      var n = 0;
      for (var i = 0; i < layers.length; i++) {
        var mk = layers[i].property("ADBE Marker");
        for (var k = mk.numKeys; k >= 1; k--) {
          var c = mk.keyValue(k).comment;
          if (c && c.indexOf("DPtoolkit:") === 0) { mk.removeKey(k); n++; }
        }
      }
      return { removed: n };
    });
  };
})();
