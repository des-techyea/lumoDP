// Automatic preset stretching — verified against the AE DOM mock.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const M = require("./ae-mock.cjs");
const { KIT, PRESETS, KeyframeEase } = M;

const close = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;

// A 2-second preset: Position (bezier, spatial tangents), Opacity (linear, 1 s), adds a Gaussian Blur with a HOLD key.
PRESETS["/presets/slide.ffx"] = (layer, t) => {
  const pos = layer.property("ADBE Transform Group").property("ADBE Position");
  let i = pos.addKey(t); pos.setValueAtKey(i, [0, 540, 0]);
  pos.setInterpolationTypeAtKey(i, KIT.BEZIER, KIT.BEZIER);
  pos.setTemporalEaseAtKey(i, [new KeyframeEase(0, 33)], [new KeyframeEase(1200, 70)]);
  pos.setSpatialTangentsAtKey(i, [0, 0, 0], [100, -50, 0]);
  i = pos.addKey(t + 2); pos.setValueAtKey(i, [960, 540, 0]);
  pos.setInterpolationTypeAtKey(i, KIT.BEZIER, KIT.BEZIER);
  pos.setTemporalEaseAtKey(i, [new KeyframeEase(0, 85)], [new KeyframeEase(0, 33)]);
  pos.setSpatialTangentsAtKey(i, [-80, 20, 0], [0, 0, 0]);
  const op = layer.property("ADBE Transform Group").property("ADBE Opacity");
  i = op.addKey(t); op.setValueAtKey(i, 0);
  i = op.addKey(t + 1); op.setValueAtKey(i, 100);
  const fx = layer.property("ADBE Effect Parade").addProperty("ADBE Gaussian Blur 2");
  const b = fx.property(1);
  i = b.addKey(t); b.setValueAtKey(i, 40); b.setInterpolationTypeAtKey(i, KIT.HOLD, KIT.HOLD);
  i = b.addKey(t + 0.5); b.setValueAtKey(i, 0);
};
// A 1-second, single-property preset.
PRESETS["/presets/fade.ffx"] = (layer, t) => {
  const op = layer.property("ADBE Transform Group").property("ADBE Opacity");
  let i = op.addKey(t); op.setValueAtKey(i, 0);
  op.setInterpolationTypeAtKey(i, KIT.BEZIER, KIT.BEZIER);
  op.setTemporalEaseAtKey(i, [new KeyframeEase(0, 20)], [new KeyframeEase(50, 60)]);
  i = op.addKey(t + 1); op.setValueAtKey(i, 100);
  op.setInterpolationTypeAtKey(i, KIT.BEZIER, KIT.BEZIER);
  op.setTemporalEaseAtKey(i, [new KeyframeEase(10, 75)], [new KeyframeEase(0, 20)]);
};
PRESETS["/presets/static.ffx"] = (layer) => { layer.property("ADBE Effect Parade").addProperty("ADBE Gaussian Blur 2"); };

function setup(opts = {}) {
  const h = M.makeContext();
  const comp = new M.CompItem({ fps: opts.fps || 30, duration: 30 });
  h.app.project.activeItem = comp;
  return { ...h, comp };
}
const prop = (l, g, n) => l.property(g).property(n);

test("compresses a 2 s preset into a 0.5 s clip, preserving easing shape", () => {
  const { comp, call, undo } = setup();
  const L = comp.addLayer("clip", { inPoint: 1, outPoint: 1.5 });
  L.selected = true; comp.time = 7;
  const r = call("presetApply", { file: "/presets/slide.ffx", mode: "fit" });
  assert.equal(r.ok, true, r.error);
  assert.equal(undo.groups.length, 1, "exactly one undo group");
  const last = 1.5 - 1 / 30, s = (last - 1) / 2;
  const pos = prop(L, "ADBE Transform Group", "ADBE Position");
  assert.equal(pos.numKeys, 2);
  assert.ok(close(pos.keyTime(1), 1)); assert.ok(close(pos.keyTime(2), last));
  assert.deepEqual(pos.keyValue(2), [960, 540, 0]);
  assert.ok(close(pos.keyOutTemporalEase(1)[0].speed, 1200 / s), "speed scaled by 1/s");
  assert.equal(pos.keyOutTemporalEase(1)[0].influence, 70, "influence preserved");
  assert.equal(pos.keyInTemporalEase(2)[0].influence, 85);
  assert.deepEqual(pos.keyOutSpatialTangent(1), [100, -50, 0], "motion path preserved");
  assert.deepEqual(pos.keyInSpatialTangent(2), [-80, 20, 0]);
  // relative timing across properties: opacity ended at 1 s of 2 s -> halfway
  const op = prop(L, "ADBE Transform Group", "ADBE Opacity");
  assert.ok(Math.abs(op.keyTime(2) - (1 + 1 * s)) <= 1 / 30 / 2 + 1e-9, "opacity end keeps relative position (frame-snapped)");
  const blur = L.property("ADBE Effect Parade").property(1).property(1);
  assert.equal(blur.keyInInterpolationType(1), KIT.HOLD, "hold keyframes preserved");
  assert.equal(comp.time, 7, "CTI restored");
  assert.equal(r.data.stretch[0].factor.toFixed(4), s.toFixed(4));
});

test("stretches a 1 s preset onto a 4 s clip", () => {
  const { comp, call } = setup();
  const L = comp.addLayer("clip", { inPoint: 2, outPoint: 6 });
  L.selected = true;
  const r = call("presetApply", { file: "/presets/fade.ffx", mode: "fit" });
  assert.equal(r.ok, true, r.error);
  const op = prop(L, "ADBE Transform Group", "ADBE Opacity");
  const last = 6 - 1 / 30, s = last - 2;
  assert.ok(close(op.keyTime(1), 2)); assert.ok(close(op.keyTime(2), last));
  assert.ok(close(op.keyOutTemporalEase(1)[0].speed, 50 / s));
  assert.ok(close(op.keyInTemporalEase(2)[0].speed, 10 / s));
  assert.equal(op.keyOutTemporalEase(1)[0].influence, 60);
  assert.equal(op.keyInTemporalEase(2)[0].influence, 75);
});

test("does not touch unrelated existing keyframes and restores overwritten ones (merge)", () => {
  const { comp, call } = setup();
  const L = comp.addLayer("clip", { inPoint: 1, outPoint: 3 });
  const sc = prop(L, "ADBE Transform Group", "ADBE Scale");
  sc.setValueAtTime(1.2, [50, 50, 100]); sc.setValueAtTime(2.7, [120, 120, 100]);
  sc.setInterpolationTypeAtKey(1, KIT.BEZIER, KIT.BEZIER);
  sc.setTemporalEaseAtKey(1, [0, 1, 2].map(() => new KeyframeEase(3, 44)), [0, 1, 2].map(() => new KeyframeEase(7, 55)));
  const op = prop(L, "ADBE Transform Group", "ADBE Opacity");
  op.setValueAtTime(1, 30);   // same time as the preset's first key -> overwritten by applyPreset
  op.setValueAtTime(2.5, 80); // unrelated key on a property the preset animates
  const scaleBefore = JSON.stringify(sc.keys);
  L.selected = true;

  const check = call("presetCheck", { file: "/presets/fade.ffx" });
  assert.equal(check.data.conflicts.length, 1);
  assert.match(check.data.conflicts[0].props[0], /Opacity/);
  assert.equal(L.containingComp.layers.length, 1, "probe duplicate removed");

  const r = call("presetApply", { file: "/presets/fade.ffx", mode: "fit", conflict: "merge" });
  assert.equal(r.ok, true, r.error);
  assert.equal(JSON.stringify(sc.keys), scaleBefore, "scale keys untouched");
  const times = op.keys.map((k) => +k.t.toFixed(4));
  assert.ok(times.includes(2.5), "unrelated opacity key kept");
  const k25 = op.keys.find((k) => close(k.t, 2.5));
  assert.equal(k25.v, 80);
  assert.ok(op.keys.some((k) => close(k.t, 3 - 1 / 30) && k.v === 100), "preset end key at final frame");
  assert.ok(r.data.collisions >= 1, "overlap at the in-point is reported as a collision");
});

test("skip and replace conflict modes", () => {
  {
    const { comp, call } = setup();
    const L = comp.addLayer("clip", { inPoint: 0, outPoint: 2 });
    prop(L, "ADBE Transform Group", "ADBE Opacity").setValueAtTime(1.5, 42);
    L.selected = true;
    const r = call("presetApply", { file: "/presets/fade.ffx", conflict: "skip" });
    assert.equal(r.data.skipped.length, 1);
    assert.equal(prop(L, "ADBE Transform Group", "ADBE Opacity").numKeys, 1);
  }
  {
    const { comp, call } = setup();
    const L = comp.addLayer("clip", { inPoint: 0, outPoint: 2 });
    prop(L, "ADBE Transform Group", "ADBE Opacity").setValueAtTime(1.5, 42);
    L.selected = true;
    const r = call("presetApply", { file: "/presets/fade.ffx", conflict: "replace" });
    assert.equal(r.ok, true, r.error);
    const op = prop(L, "ADBE Transform Group", "ADBE Opacity");
    assert.equal(op.numKeys, 2);
    assert.ok(!op.keys.some((k) => k.v === 42), "old key replaced");
  }
});

test("start, end, cti and original modes", () => {
  const run = (mode, cti = 4) => {
    const { comp, call } = setup();
    const L = comp.addLayer("clip", { inPoint: 2, outPoint: 8 });
    L.selected = true; comp.time = cti;
    const r = call("presetApply", { file: "/presets/fade.ffx", mode });
    assert.equal(r.ok, true, r.error);
    return prop(L, "ADBE Transform Group", "ADBE Opacity").keys.map((k) => +k.t.toFixed(5));
  };
  assert.deepEqual(run("start"), [2, 3]);
  const last = +(8 - 1 / 30).toFixed(5);
  assert.deepEqual(run("end"), [+(last - 1).toFixed(5), last]);
  assert.deepEqual(run("cti", 5), [5, 6]);
  assert.deepEqual(run("original", 4), [4, 5]);
});

test("Auto Stretch off falls back to start-of-clip timing", () => {
  const { comp, call } = setup();
  const L = comp.addLayer("clip", { inPoint: 2, outPoint: 8 });
  L.selected = true;
  call("presetApply", { file: "/presets/fade.ffx", mode: "fit", autoStretch: false });
  assert.deepEqual(prop(L, "ADBE Transform Group", "ADBE Opacity").keys.map((k) => k.t), [2, 3]);
});

test("multiple selected clips each fit their own duration, one undo", () => {
  const { comp, call, undo } = setup();
  const A = comp.addLayer("A", { inPoint: 0, outPoint: 1 });
  const B = comp.addLayer("B", { inPoint: 3, outPoint: 7 });
  A.selected = B.selected = true;
  const r = call("presetApply", { file: "/presets/fade.ffx" });
  assert.equal(r.ok, true, r.error);
  assert.equal(undo.groups.length, 1);
  const ta = prop(A, "ADBE Transform Group", "ADBE Opacity").keys.map((k) => k.t);
  const tb = prop(B, "ADBE Transform Group", "ADBE Opacity").keys.map((k) => k.t);
  assert.ok(close(ta[1], 1 - 1 / 30)); assert.ok(close(tb[0], 3)); assert.ok(close(tb[1], 7 - 1 / 30));
  assert.ok(A.selected && B.selected, "selection restored");
});

test("static presets (no keyframes) apply without retiming", () => {
  const { comp, call } = setup();
  const L = comp.addLayer("clip", { inPoint: 0, outPoint: 2 }); L.selected = true;
  const r = call("presetApply", { file: "/presets/static.ffx" });
  assert.equal(r.ok, true, r.error);
  assert.equal(L.property("ADBE Effect Parade").numProperties, 1);
  assert.equal(r.data.keys, 0);
});

test("errors are reported, not thrown", () => {
  const { comp, call } = setup();
  comp.addLayer("clip");
  const r = call("presetApply", { file: "/presets/fade.ffx" });
  assert.equal(r.ok, false); assert.equal(r.code, "NO_SELECTION");
  const r2 = (() => { comp.layers[0].selected = true; return call("presetApply", { file: "/nope.ffx" }); })();
  assert.equal(r2.code, "NO_FILE");
});

// A velocity edit: Time Remap keys over 2 s.
PRESETS["/presets/velocity.ffx"] = (layer, t) => {
  const tr = layer.property("ADBE Time Remapping");
  [[0, 0], [1, 0.4], [2, 2]].forEach(([d, v]) => tr.setValueAtTime(t + d, v));
};
test("a Time Remap (velocity) preset is stretched without After Effects switching Time Remap off", () => {
  const { comp, call } = setup();
  const L = comp.addLayer("clip", { inPoint: 1, outPoint: 5 });
  const tr = L.add(new M.Property("Time Remap", "ADBE Time Remapping", M.PVT.OneD, 0));
  // like After Effects: removing the last Time Remap key hides the property, writing to it then fails
  const rk = tr.removeKey.bind(tr), ak = tr.addKey.bind(tr);
  tr.removeKey = (i) => { if (tr.numKeys === 1) tr.hidden = true; rk(i); };
  tr.addKey = (t) => { if (tr.hidden) throw new Error("property or a parent property is hidden"); return ak(t); };
  L.selected = true;
  const r = call("presetApply", { file: "/presets/velocity.ffx", mode: "fit" });
  assert.equal(r.ok, true, r.error);
  assert.ok(!tr.hidden, "Time Remap stays on");
  const last = 5 - 1 / 30;
  assert.equal(tr.numKeys, 3);
  assert.ok(close(tr.keyTime(1), 1) && close(tr.keyTime(3), last));
  assert.deepEqual([tr.keyValue(1), tr.keyValue(2), tr.keyValue(3)], [0, 0.4, 2]);
});
