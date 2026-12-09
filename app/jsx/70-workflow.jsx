/*
 * DPtoolkit host engine - workflow: precompose & trim, trim comp to selection, batch render, project organize.
 * ExtendScript (ES3), ASCII only. Project organize only moves items into folders; it never deletes anything.
 */
(function () {
  var H = LumoHost, U = H.util, F = H.fns;

  function span(layers) {
    var a = 1e12, b = -1e12;
    for (var i = 0; i < layers.length; i++) {
      if (layers[i].inPoint < a) a = layers[i].inPoint;
      if (layers[i].outPoint > b) b = layers[i].outPoint;
    }
    return { start: a, end: b };
  }
  /** Shift every layer of a comp by dt seconds (locked layers are unlocked for the move and locked again). */
  function shiftAll(comp, dt) {
    for (var i = 1; i <= comp.numLayers; i++) {
      var l = comp.layer(i), locked = l.locked;
      if (locked) l.locked = false;
      l.startTime = l.startTime + dt;
      if (locked) l.locked = true;
    }
  }

  /* ------------------------------------------------------------ trim */
  F.trimCompToSelection = function () {
    var comp = H.comp();
    var sel = H.selectedLayers(comp);
    var s = span(sel);
    if (s.end - s.start < comp.frameDuration) H.fail("TOO_SHORT", "The selected layers are shorter than one frame.");
    return H.undo("Trim comp to selection", function () {
      var dt = -s.start, len = s.end - s.start;
      shiftAll(comp, dt);
      var markers = 0;
      try {
        var mk = comp.markerProperty, keep = [];
        for (var k = 1; k <= mk.numKeys; k++) keep.push({ t: mk.keyTime(k), v: mk.keyValue(k) });
        for (var r = mk.numKeys; r >= 1; r--) mk.removeKey(r);
        for (var m = 0; m < keep.length; m++) {
          var nt = keep[m].t + dt;
          if (nt >= 0 && nt <= len) { mk.setValueAtTime(nt, keep[m].v); markers++; }
        }
      } catch (e) {}
      comp.duration = len;
      try { comp.workAreaStart = 0; comp.workAreaDuration = len; } catch (e2) {}
      comp.time = U.clamp(comp.time + dt, 0, Math.max(0, len - comp.frameDuration));
      return { duration: len, removedFront: s.start, name: comp.name, markers: markers };
    });
  };

  F.precomposeTrim = function () {
    var comp = H.comp();
    var sel = H.sortByIndex(H.selectedLayers(comp));
    var s = span(sel);
    return H.undo("Precompose & trim", function () {
      var idx = [];
      for (var i = 0; i < sel.length; i++) idx.push(sel[i].index);
      var name = sel.length === 1 ? sel[0].name + " Comp" : "Precomp " + (app.project.numItems + 1);
      var pc = comp.layers.precompose(idx, name, true);
      var len = s.end - s.start;
      shiftAll(pc, -s.start);
      pc.duration = Math.max(pc.frameDuration, len);
      try { pc.workAreaStart = 0; pc.workAreaDuration = pc.duration; } catch (e) {}
      var nl = comp.layer(idx[0]);
      nl.startTime = s.start;
      try { nl.inPoint = s.start; nl.outPoint = s.end; } catch (e2) {}
      return { name: pc.name, duration: pc.duration };
    });
  };

  /* ------------------------------------------------------------ batch render */
  function allComps() {
    var out = [];
    for (var i = 1; i <= app.project.numItems; i++) { var it = app.project.item(i); if (it instanceof CompItem) out.push(it); }
    return out;
  }
  function compById(id) {
    for (var i = 1; i <= app.project.numItems; i++) { var it = app.project.item(i); if (it.id === id && it instanceof CompItem) return it; }
    return null;
  }
  function folderPath(it) {
    var parts = [], f = it.parentFolder;
    while (f && f !== app.project.rootFolder) { parts.unshift(f.name); f = f.parentFolder; }
    return parts.join(" / ");
  }
  F.listComps = function () {
    var comps = allComps(), out = [], active = H.comp(false);
    for (var i = 0; i < comps.length; i++) {
      var c = comps[i];
      out.push({ id: c.id, name: c.name, width: c.width, height: c.height, fps: c.frameRate, duration: c.duration, folder: folderPath(c), selected: !!c.selected, active: c === active, used: c.usedIn.length > 0 });
    }
    return { comps: out };
  };
  function visible(list) {
    var out = [];
    for (var i = 0; i < list.length; i++) if (String(list[i]).indexOf("_HIDDEN") !== 0) out.push(list[i]);
    return out;
  }
  F.renderTemplates = function () {
    var comps = allComps();
    if (!comps.length) H.fail("NO_COMPS", "This project has no compositions.");
    var rq = app.project.renderQueue, item = rq.items.add(comps[0]), rs = [], om = [];
    try { rs = visible(item.templates); om = visible(item.outputModule(1).templates); }
    finally { try { item.remove(); } catch (e) {} }
    return { render: rs, output: om };
  };
  function safeName(s) { return String(s).replace(/[\/\\:*?"<>|]/g, "_"); }
  /** a = { ids: [], render: template, output: template, folder, ame: bool } */
  F.batchRender = function (a) {
    var rq = app.project.renderQueue, added = [], missing = 0;
    var res = H.undo("Batch render", function () {
      for (var i = 0; i < a.ids.length; i++) {
        var c = compById(a.ids[i]);
        if (!c) { missing++; continue; }
        var item = rq.items.add(c);
        if (a.render) { try { item.applyTemplate(a.render); } catch (e1) {} }
        var om = item.outputModule(1);
        if (a.output) { try { om.applyTemplate(a.output); } catch (e2) {} }
        if (a.folder) {
          var ext = "";
          try { var nm = decodeURI(om.file.name), dot = nm.lastIndexOf("."); if (dot > 0) ext = nm.substring(dot); } catch (e3) {}
          om.file = new File(a.folder + "/" + safeName(c.name) + ext);
        }
        added.push(c.name);
      }
      return { added: added, missing: missing, ame: false };
    });
    if (a.ame && added.length) {
      try { rq.queueInAME(false); res.ame = true; }
      catch (e4) { res.ameError = "Adobe Media Encoder isn\u2019t available (" + (e4 && e4.message ? e4.message : e4) + "). The comps are in the Render Queue."; }
    }
    return res;
  };
  F.startRender = function () {
    var rq = app.project.renderQueue;
    if (!rq.numItems) H.fail("EMPTY_QUEUE", "The Render Queue is empty.");
    rq.render();
    return { done: true };
  };

  /* ------------------------------------------------------------ project organize (never deletes) */
  var TARGETS = ["Comps", "Precomps", "Footage/Video", "Footage/Audio", "Footage/Images", "Solids", "Unused footage", "Missing footage"];
  function rootFolderNamed(name, create) {
    var root = app.project.rootFolder;
    for (var i = 1; i <= root.numItems; i++) { var it = root.item(i); if (it instanceof FolderItem && it.name === name) return it; }
    return create ? app.project.items.addFolder(name) : null;
  }
  function subFolder(parent, name, create) {
    for (var i = 1; i <= parent.numItems; i++) { var it = parent.item(i); if (it instanceof FolderItem && it.name === name) return it; }
    if (!create) return null;
    var f = app.project.items.addFolder(name);
    f.parentFolder = parent;
    return f;
  }
  function targetFolder(path, create) {
    var parts = path.split("/");
    var f = rootFolderNamed(parts[0], create);
    for (var i = 1; f && i < parts.length; i++) f = subFolder(f, parts[i], create);
    return f;
  }
  function kindOf(it) {
    if (it instanceof CompItem) return it.usedIn.length ? "Precomps" : "Comps";
    if (!(it instanceof FootageItem)) return null;
    var src = it.mainSource;
    if (src instanceof SolidSource) return "Solids";
    if (it.footageMissing) return "Missing footage";
    if (!it.usedIn.length) return "Unused footage";
    if (src && src.isStill) return "Footage/Images";
    if (!it.hasVideo && it.hasAudio) return "Footage/Audio";
    return "Footage/Video";
  }
  function isInTargets(it) {
    var f = it.parentFolder;
    while (f && f !== app.project.rootFolder) {
      for (var i = 0; i < TARGETS.length; i++) { var tf = targetFolder(TARGETS[i], false); if (tf && tf === f) return true; }
      f = f.parentFolder;
    }
    return false;
  }
  function plan(all) {
    var moves = [], counts = {}, items = [];
    for (var i = 1; i <= app.project.numItems; i++) items.push(app.project.item(i));
    for (var j = 0; j < items.length; j++) {
      var it = items[j];
      if (it instanceof FolderItem) continue;
      if (!all && it.parentFolder !== app.project.rootFolder) continue;
      if (isInTargets(it)) continue;
      var k = kindOf(it);
      if (!k) continue;
      var existing = targetFolder(k, false);
      if (existing && it.parentFolder === existing) continue;
      moves.push({ item: it, target: k });
      counts[k] = (counts[k] || 0) + 1;
    }
    return { moves: moves, counts: counts };
  }
  /** a = { all: bool } - what would move where */
  F.organizePlan = function (a) {
    var p = plan(!!a.all), list = [];
    for (var i = 0; i < TARGETS.length; i++) if (p.counts[TARGETS[i]]) list.push({ folder: TARGETS[i], count: p.counts[TARGETS[i]] });
    return { total: p.moves.length, folders: list };
  };
  F.organizeApply = function (a) {
    var p = plan(!!a.all);
    if (!p.moves.length) return { moved: 0 };
    return H.undo("Organize project", function () {
      var moved = 0;
      for (var i = 0; i < p.moves.length; i++) {
        try { p.moves[i].item.parentFolder = targetFolder(p.moves[i].target, true); moved++; } catch (e) {}
      }
      return { moved: moved };
    });
  };
})();
