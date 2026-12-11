/*
 * DPtoolkit host engine \u2014 overlays (light leaks, grain, dust, transitions) and project (.aep) import.
 * ExtendScript (ES3): no Array.prototype.indexOf/map/forEach, no JSON, no String.trim.
 */
(function () {
  var H = DPHost, U = H.util, F = H.fns;

  function blendModeOf(name) {
    switch (name) {
      case "screen": return BlendingMode.SCREEN;
      case "add": return BlendingMode.ADD;
      case "lighten": return BlendingMode.LIGHTEN;
      case "overlay": return BlendingMode.OVERLAY;
      case "softLight": return BlendingMode.SOFT_LIGHT;
      case "multiply": return BlendingMode.MULTIPLY;
      default: return BlendingMode.NORMAL;
    }
  }

  function findOrCreateFolder(name) {
    for (var i = 1; i <= app.project.numItems; i++) {
      var it = app.project.item(i);
      if (it instanceof FolderItem && it.name === name && it.parentFolder === app.project.rootFolder) return it;
    }
    return app.project.items.addFolder(name);
  }

  /** An overlay that is already in the project is reused instead of being imported again. */
  function findFootage(file) {
    var want = file.fsName;
    for (var i = 1; i <= app.project.numItems; i++) {
      var it = app.project.item(i);
      if (!(it instanceof FootageItem)) continue;
      try { if (!it.footageMissing && it.file && it.file.fsName === want) return it; } catch (e) {}
    }
    return null;
  }

  /**
   * a = { path, blend: normal|screen|add|lighten|overlay|softLight|multiply, fit: cover|contain|stretch, folder }
   * Adds the file as a layer directly above the (topmost) selected layer, starting at the playhead,
   * scaled to the composition size and set to the blend mode. One undo step.
   */
  F.overlayAdd = function (a) {
    var comp = H.comp();
    var f = new File(a.path);
    if (!f.exists) H.fail("NO_FILE", "Overlay file not found: " + a.path);
    var refs = H.targetClips(comp, H.selectedLayers(comp, false)).refs;
    var top = refs.length ? H.sortByIndex(refs)[0] : null;
    var t = comp.time;

    return H.undo("Add overlay " + f.displayName, function () {
      var item = findFootage(f), reused = !!item;
      if (!item) {
        var io = new ImportOptions(f);
        if (!io.canImportAs(ImportAsType.FOOTAGE)) H.fail("CANT_IMPORT", "After Effects can\u2019t import this file type: " + f.displayName);
        io.importAs = ImportAsType.FOOTAGE;
        try { io.sequence = false; } catch (e0) {}
        item = app.project.importFile(io);
        if (a.folder) { try { item.parentFolder = findOrCreateFolder(a.folder); } catch (e1) {} }
      }

      var layer = comp.layers.add(item);
      if (top) { try { layer.moveBefore(top); } catch (e2) {} }

      var still = false;
      try { still = !!(item.mainSource && item.mainSource.isStill); } catch (e3) {}
      layer.startTime = t;
      if (still) {
        // A still has no length of its own: cover the selected clip, or the rest of the comp.
        var span = H.spanOf(refs);
        var end = span ? span.outP : comp.duration;
        if (end <= t + comp.frameDuration) end = comp.duration;
        try { layer.outPoint = end; } catch (e4) {}
      }

      // scale to the composition (in comp pixels, pixel aspect ratios included)
      var srcW = item.width * (item.pixelAspect || 1) / (comp.pixelAspect || 1), srcH = item.height;
      var sx = srcW > 0 ? comp.width / srcW * 100 : 100, sy = srcH > 0 ? comp.height / srcH * 100 : 100;
      var scale;
      if (a.fit === "stretch") scale = [sx, sy];
      else {
        var s = a.fit === "contain" ? Math.min(sx, sy) : Math.max(sx, sy);
        scale = [s, s];
      }
      try { layer.transform.scale.setValue(scale); } catch (e5) { try { layer.transform.scale.setValue([scale[0], scale[1], 100]); } catch (e6) {} }
      try { layer.transform.position.setValue([comp.width / 2, comp.height / 2]); } catch (e7) {}
      try { layer.transform.anchorPoint.setValue([item.width / 2, item.height / 2]); } catch (e8) {}

      layer.blendingMode = blendModeOf(a.blend);

      for (var i = 1; i <= comp.numLayers; i++) { try { comp.layer(i).selected = false; } catch (e9) {} }
      layer.selected = true;
      return {
        layer: layer.name, comp: comp.name, blend: a.blend || "normal", still: still, reused: reused,
        above: top ? top.name : null, scale: Math.round(scale[0] * 10) / 10, start: t
      };
    });
  };

  /* ------------------------------------------------------------------ project import */
  function uniqueRootFolderName(base, except) {
    var names = {}, root = app.project.rootFolder;
    for (var i = 1; i <= root.numItems; i++) { var it = root.item(i); if (it !== except) names[it.name] = true; }
    if (!names[base]) return base;
    var n = 2;
    while (names[base + " " + n]) n++;
    return base + " " + n;
  }

  function missingPathOf(item) {
    try { if (item.mainSource && item.mainSource.missingFootagePath) return item.mainSource.missingFootagePath; } catch (e) {}
    try { if (item.file) return item.file.fsName; } catch (e2) {}
    return "";
  }

  /**
   * a = { path }  Imports an .aep/.aepx/.aet into the open project as one folder named after the file,
   * then reports missing footage, effects that aren\u2019t installed and substituted fonts.
   */
  F.importProject = function (a) {
    var f = new File(a.path);
    if (!f.exists) H.fail("NO_FILE", "File not found: " + a.path);
    var display = f.displayName;
    if (!/\.(aep|aepx|aet)$/i.test(display)) H.fail("BAD_TYPE", "Choose an After Effects project file (.aep, .aepx or .aet).");
    if (!app.project) app.newProject();
    var base = display.replace(/\.(aep|aepx|aet)$/i, "");

    var highest = 0;
    for (var h = 1; h <= app.project.numItems; h++) { try { if (app.project.item(h).id > highest) highest = app.project.item(h).id; } catch (eh) {} }

    return H.undo("Import project " + base, function () {
      var root = null, suppressed = false;
      try { app.beginSuppressDialogs(); suppressed = true; } catch (es) {}
      try {
        var io = new ImportOptions(f);
        try { if (!io.canImportAs(ImportAsType.PROJECT)) H.fail("CANT_IMPORT", "After Effects can\u2019t import \u201c" + display + "\u201d as a project."); } catch (ec) { if (ec.dpCode) throw ec; }
        io.importAs = ImportAsType.PROJECT;
        root = app.project.importFile(io);
      } catch (e) {
        if (e.dpCode) throw e;
        H.fail("IMPORT_FAILED", "After Effects couldn\u2019t import \u201c" + display + "\u201d: " + (e && e.message ? e.message : e) +
          ". The file may be damaged or saved with a newer version of After Effects.");
      } finally {
        if (suppressed) { try { app.endSuppressDialogs(false); } catch (ee) {} }
      }

      // importFile returns the new folder; fall back to the newest top-level folder if it doesn't.
      if (!(root instanceof FolderItem)) {
        root = null;
        var rf = app.project.rootFolder;
        for (var r = 1; r <= rf.numItems; r++) {
          var cand = rf.item(r);
          if (cand instanceof FolderItem && cand.id > highest && (!root || cand.id > root.id)) root = cand;
        }
      }
      if (!root) H.fail("IMPORT_FAILED", "The project was imported, but DPtoolkit couldn\u2019t find its folder in the Project panel.");
      try { if (root.parentFolder !== app.project.rootFolder) root.parentFolder = app.project.rootFolder; } catch (ep) {}
      root.name = uniqueRootFolderName(base, root);

      var installed = null;
      try {
        installed = {};
        var fxList = app.effects, fxN = fxList.length; // read once: app.effects rebuilds the whole list on every read
        for (var k = 0; k < fxN; k++) installed[fxList[k].matchName] = true;
      } catch (ex) { installed = null; }

      var stats = { comps: 0, footage: 0, items: 0, layers: 0 };
      var missing = [], effects = {}, effectList = [], fonts = {}, fontList = [], fontsChecked = false;

      function scanComp(comp) {
        for (var li = 1; li <= comp.numLayers; li++) {
          var layer = comp.layer(li);
          stats.layers++;
          if (installed) {
            var parade = null;
            try { parade = layer.property("ADBE Effect Parade"); } catch (ep1) {}
            if (parade) {
              for (var j = 1; j <= parade.numProperties; j++) {
                var fx = null;
                try { fx = parade.property(j); } catch (ep2) { continue; }
                if (!fx) continue;
                var mn = fx.matchName;
                if (mn && !installed[mn]) {
                  if (!effects[mn]) { effects[mn] = { name: fx.name, matchName: mn, uses: 0, comps: [] }; effectList.push(effects[mn]); }
                  effects[mn].uses++;
                  if (U.indexOf(effects[mn].comps, comp.name) < 0 && effects[mn].comps.length < 5) effects[mn].comps.push(comp.name);
                }
              }
            }
          }
          if (layer instanceof TextLayer) {
            try {
              var doc = layer.property("ADBE Text Properties").property("ADBE Text Document").value;
              if (doc.fontObject !== undefined && doc.fontObject !== null) {
                fontsChecked = true;
                if (doc.fontObject.isSubstitute && !fonts[doc.font]) { fonts[doc.font] = true; fontList.push(doc.font); }
              }
            } catch (ef) {}
          }
        }
      }

      function walk(folder) {
        for (var i = 1; i <= folder.numItems; i++) {
          var it = folder.item(i);
          stats.items++;
          if (it instanceof FolderItem) walk(it);
          else if (it instanceof CompItem) { stats.comps++; scanComp(it); }
          else if (it instanceof FootageItem) {
            var miss = false;
            try { miss = it.footageMissing; } catch (em) {}
            if (miss) missing.push({ name: it.name, path: missingPathOf(it) });
            else stats.footage++;
          }
        }
      }
      walk(root);
      try { root.selected = true; } catch (esel) {}

      return {
        folder: root.name, stats: stats,
        missingFootage: missing.slice(0, 200), missingFootageCount: missing.length,
        missingEffects: effectList.slice(0, 100), effectsChecked: installed !== null,
        missingFonts: fontList.slice(0, 100), fontsChecked: fontsChecked
      };
    });
  };
})();
