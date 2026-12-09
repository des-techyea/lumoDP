/*
 * DPtoolkit host engine \u2014 Anchor point controller.
 * Moves the anchor to one of 9 positions of the layer's bounds without moving the layer.
 * The compensating position is computed by After Effects itself (toWorld/fromWorld through a
 * temporary expression), so scale, rotation, orientation, 3D and parenting are all honoured.
 */
(function () {
  var H = LumoHost, F = H.fns;

  function newPositionAt(layer, anchor, t) {
    var parade = layer.property("ADBE Effect Parade");
    var fx = parade.addProperty("ADBE Point3D Control");
    fx.name = "__lumo_anchor_tmp";
    var p = fx.property(1);
    try {
      p.expression =
        "var L = thisLayer;" +
        "var w = L.toWorld([" + anchor[0] + "," + anchor[1] + "," + (anchor.length > 2 ? anchor[2] : 0) + "]);" +
        "var r = L.hasParent ? L.parent.fromWorld(w) : w;" +
        "[r[0], r[1], r.length > 2 ? r[2] : 0];";
      var err = "";
      try { err = p.expressionError; } catch (e0) {}
      if (err) LumoHost.fail("EXPR", "After Effects couldn\u2019t evaluate the layer transform (" + err + ").");
      var out = [];
      for (var i = 0; i < t.length; i++) out.push(p.valueAtTime(t[i], false));
      return out;
    } finally {
      fx.remove();
    }
  }


  F.anchorMove = function (a) {
    var comp = H.comp(), t = comp.time;
    var layers = H.selectedLayers(comp);
    var fx = a.x, fy = a.y; // 0, 0.5, 1
    return H.undo("Move anchor point", function () {
      var moved = 0, skipped = [];
      for (var i = 0; i < layers.length; i++) {
        var l = layers[i];
        if (l instanceof CameraLayer || l instanceof LightLayer) { skipped.push({ name: l.name, reason: "cameras and lights have no anchor bounds" }); continue; }
        var tr = l.transform, ap = tr.anchorPoint, pos = tr.position;
        if (ap.numKeys > 0) { skipped.push({ name: l.name, reason: "the anchor point is animated" }); continue; }
        if (ap.expressionEnabled && ap.expression) { skipped.push({ name: l.name, reason: "the anchor point has an expression" }); continue; }
        var r = l.sourceRectAtTime(t, false);
        if (!(r.width > 0 && r.height > 0)) { skipped.push({ name: l.name, reason: "the layer has no visible bounds" }); continue; }
        var cur = ap.value;
        var na = [r.left + fx * r.width, r.top + fy * r.height];
        if (cur.length > 2) na.push(cur[2]);

        var sep = pos.dimensionsSeparated;
        var px = sep ? tr.xPosition : pos, py = sep ? tr.yPosition : null, pz = sep && l.threeDLayer ? tr.zPosition : null;
        var animated = sep ? (px.numKeys > 0 || py.numKeys > 0 || (pz && pz.numKeys > 0)) : pos.numKeys > 0;

        if (!animated) {
          var np = newPositionAt(l, na, [t])[0];
          ap.setValue(na);
          if (sep) {
            tr.xPosition.setValue(np[0]); tr.yPosition.setValue(np[1]);
            if (pz) pz.setValue(np[2]);
          } else {
            var v = pos.value.length > 2 ? [np[0], np[1], np[2]] : [np[0], np[1]];
            pos.setValue(v);
          }
        } else {
          // Shift every position keyframe by the compensation needed at that keyframe's time.
          var groups = sep ? [[tr.xPosition, 0], [tr.yPosition, 1]].concat(pz ? [[pz, 2]] : []) : [[pos, -1]];
          var plan = [];
          for (var g = 0; g < groups.length; g++) {
            var prop = groups[g][0], dim = groups[g][1], times = [];
            for (var k = 1; k <= prop.numKeys; k++) times.push(prop.keyTime(k));
            var newPos = newPositionAt(l, na, times);
            var vals = [];
            for (var k2 = 1; k2 <= prop.numKeys; k2++) {
              var oldV = prop.keyValue(k2);
              var curP = pos.valueAtTime(times[k2 - 1], true);
              if (dim < 0) {
                var nv = [];
                for (var d = 0; d < oldV.length; d++) nv.push(oldV[d] + (newPos[k2 - 1][d] - curP[d]));
                vals.push(nv);
              } else {
                vals.push(oldV + (newPos[k2 - 1][dim] - curP[dim]));
              }
            }
            plan.push([prop, vals]);
          }
          ap.setValue(na);
          for (var pi = 0; pi < plan.length; pi++) {
            for (var k3 = 1; k3 <= plan[pi][0].numKeys; k3++) plan[pi][0].setValueAtKey(k3, plan[pi][1][k3 - 1]);
          }
        }
        moved++;
      }
      return { moved: moved, skipped: skipped };
    });
  };
})();
