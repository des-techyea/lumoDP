// Copy keyframes, then paste them onto another clip with the timing adapted — verified against the AE DOM mock.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const M = require("./ae-mock.cjs");
const { KIT } = M;

function setup() {
  const h = M.makeContext();
  const comp = new M.CompItem({ fps: 30, duration: 60 });
  h.app.project.activeItem = comp;
  return { ...h, comp };
}
const tr = (L, n) => L.property("ADBE Transform Group").property(n);
const times = (p) => p.keys.map((k) => k.t);
const vals = (p) => p.keys.map((k) => k.v);
function selectOnly(comp, layer) { comp.layers.forEach((l) => (l.selected = false)); layer.selected = true; }

test("copies the selected keyframes and reports the span", () => {
  const { comp, call } = setup();
  const src = comp.addLayer("src");
  const op = tr(src, "ADBE Opacity");
  op.setValueAtTime(0, 0); op.setValueAtTime(1, 100);
  op.selectedKeys = [1, 2]; comp._selectedProps = [op];
  const c = call("keysCopy", {});
  assert.equal(c.ok, true, c.error);
  assert.equal(c.data.count, 2);
  assert.equal(c.data.span, 1);
  assert.equal(c.data.props.length, 1);
  assert.deepEqual(c.data.props[0].keys.map((k) => k.rt), [0, 1], "times are stored relative to the first key");
});

test("fit: stretches the animation to the whole target clip", () => {
  const { comp, call } = setup();
  const src = comp.addLayer("src");
  const op = tr(src, "ADBE Opacity");
  op.setValueAtTime(0, 0); op.setValueAtTime(1, 100);
  op.selectedKeys = [1, 2]; comp._selectedProps = [op];
  const c = call("keysCopy", {});

  const dst = comp.addLayer("dst", { inPoint: 2, outPoint: 7 });
  selectOnly(comp, dst);
  const r = call("keysPaste", { data: c.data, mode: "fit" });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.data.applied, 1);
  assert.equal(r.data.scale, 5, "1 s animation stretched onto a 5 s clip");
  const dop = tr(dst, "ADBE Opacity");
  assert.deepEqual(times(dop), [2, 7], "keys span the clip from in to out");
  assert.deepEqual(vals(dop), [0, 100], "values preserved");
});

test("at start: keeps the original timing from the clip's in point", () => {
  const { comp, call } = setup();
  const src = comp.addLayer("src");
  const op = tr(src, "ADBE Opacity");
  op.setValueAtTime(0, 0); op.setValueAtTime(1, 100);
  op.selectedKeys = [1, 2]; comp._selectedProps = [op];
  const c = call("keysCopy", {});

  const dst = comp.addLayer("dst", { inPoint: 3, outPoint: 9 });
  selectOnly(comp, dst);
  const r = call("keysPaste", { data: c.data, mode: "start" });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.data.scale, 1, "no stretching");
  assert.deepEqual(times(tr(dst, "ADBE Opacity")), [3, 4], "original 1 s spacing kept, offset to the in point");
});

test("playhead: keeps the original timing from the playhead", () => {
  const { comp, call } = setup();
  const src = comp.addLayer("src");
  const op = tr(src, "ADBE Opacity");
  op.setValueAtTime(0, 0); op.setValueAtTime(1, 100);
  op.selectedKeys = [1, 2]; comp._selectedProps = [op];
  const c = call("keysCopy", {});

  comp.time = 10;
  const dst = comp.addLayer("dst", { inPoint: 2, outPoint: 7 });
  selectOnly(comp, dst);
  const r = call("keysPaste", { data: c.data, mode: "playhead" });
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(times(tr(dst, "ADBE Opacity")), [10, 11], "starts at the playhead, spacing kept");
});

test("keeps interpolation and eases, scaling ease speed by the stretch", () => {
  const { comp, call } = setup();
  const src = comp.addLayer("src");
  const op = tr(src, "ADBE Opacity");
  op.setValueAtTime(0, 0); op.setValueAtTime(1, 100);
  op.setInterpolationTypeAtKey(1, KIT.BEZIER, KIT.BEZIER);
  op.setInterpolationTypeAtKey(2, KIT.BEZIER, KIT.BEZIER);
  op.setTemporalEaseAtKey(1, [new M.KeyframeEase(0, 40)], [new M.KeyframeEase(20, 60)]);
  op.setTemporalEaseAtKey(2, [new M.KeyframeEase(20, 60)], [new M.KeyframeEase(0, 40)]);
  op.selectedKeys = [1, 2]; comp._selectedProps = [op];
  const c = call("keysCopy", {});

  const dst = comp.addLayer("dst", { inPoint: 0, outPoint: 5 }); // stretch x5
  selectOnly(comp, dst);
  const r = call("keysPaste", { data: c.data, mode: "fit" });
  assert.equal(r.ok, true, r.error);
  const dop = tr(dst, "ADBE Opacity");
  assert.equal(dop.keyOutInterpolationType(1), KIT.BEZIER, "bezier kept");
  assert.equal(dop.keyInInterpolationType(2), KIT.BEZIER);
  const out1 = dop.keyOutTemporalEase(1)[0], in2 = dop.keyInTemporalEase(2)[0];
  assert.ok(Math.abs(out1.influence - 60) < 1e-6, "influence (a percentage) is unchanged");
  assert.ok(Math.abs(out1.speed - 20 / 5) < 1e-6, "speed divided by the 5x stretch keeps the curve shape");
  assert.ok(Math.abs(in2.speed - 20 / 5) < 1e-6);
});

test("fit: several properties keep their relative timing (common origin)", () => {
  const { comp, call } = setup();
  const src = comp.addLayer("src");
  const op = tr(src, "ADBE Opacity");
  const sc = tr(src, "ADBE Scale");
  op.setValueAtTime(0, 0); op.setValueAtTime(1, 100);        // 0..1 s
  sc.setValueAtTime(0, [0, 0, 100]); sc.setValueAtTime(2, [100, 100, 100]); // 0..2 s
  op.selectedKeys = [1, 2]; sc.selectedKeys = [1, 2]; comp._selectedProps = [op, sc];
  const c = call("keysCopy", {});
  assert.equal(c.data.span, 2, "span is the longest property");

  const dst = comp.addLayer("dst", { inPoint: 0, outPoint: 4 }); // stretch x2
  selectOnly(comp, dst);
  const r = call("keysPaste", { data: c.data, mode: "fit" });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.data.applied, 2);
  assert.deepEqual(times(tr(dst, "ADBE Opacity")), [0, 2], "opacity (half the span) ends at the midpoint");
  assert.deepEqual(times(tr(dst, "ADBE Scale")), [0, 4], "scale (full span) ends at the clip out");
});

test("paste replaces whatever keyframes were already on the target property", () => {
  const { comp, call } = setup();
  const src = comp.addLayer("src");
  const op = tr(src, "ADBE Opacity");
  op.setValueAtTime(0, 0); op.setValueAtTime(1, 100);
  op.selectedKeys = [1, 2]; comp._selectedProps = [op];
  const c = call("keysCopy", {});

  const dst = comp.addLayer("dst", { inPoint: 0, outPoint: 2 });
  tr(dst, "ADBE Opacity").setValueAtTime(50, 25); // stray existing key
  selectOnly(comp, dst);
  call("keysPaste", { data: c.data, mode: "fit" });
  assert.deepEqual(times(tr(dst, "ADBE Opacity")), [0, 2], "old key gone, only the pasted ones remain");
});

test("refuses to copy when nothing is selected", () => {
  const { comp, call } = setup();
  comp.addLayer("src");
  comp._selectedProps = [];
  const c = call("keysCopy", {});
  assert.equal(c.ok, false);
  assert.equal(c.code, "NO_KEYS");
});

test("refuses to paste with no copied data", () => {
  const { comp, call } = setup();
  const dst = comp.addLayer("dst");
  selectOnly(comp, dst);
  const r = call("keysPaste", { data: null, mode: "fit" });
  assert.equal(r.ok, false);
  assert.equal(r.code, "NO_DATA");
});

/* ------------------------------------------------------------ the right property on any clip */
// a third-party effect as After Effects shows it to scripts (only installed effects can be added)
M.EFFECT_FACTORY["Twixtor 45 Lite"] = () => {
  const g = new M.PropertyGroup("Twixtor 45 Lite", "Twixtor 45 Lite", M.PT.INDEXED_GROUP);
  g.add(new M.Property("Input: Frame Rate", "Twixtor 45 Lite-0001", M.PVT.OneD, 30));
  g.add(new M.Property("Frame Interp", "Twixtor 45 Lite-0002", M.PVT.OneD, 1));
  g.add(new M.Property("Speed %", "Twixtor 45 Lite-0005", M.PVT.OneD, 100));
  return g;
};
const fxOf = (L) => L.property("ADBE Effect Parade");
function twixtorSource(comp) {
  const src = comp.addLayer("src");
  const tw = fxOf(src).addProperty("Twixtor 45 Lite");
  tw.property("Frame Interp").setValue(3);
  tw.property("Input: Frame Rate").setValue(60);
  const sp = tw.property("Speed %");
  sp.setValueAtTime(0, 100); sp.setValueAtTime(0.5, 20); sp.setValueAtTime(1, 100);
  sp.selectedKeys = [1, 2, 3]; comp._selectedProps = [sp];
  return src;
}

test("a clip without the effect (e.g. after precomposing): the effect is added with the copied settings, then the keys", () => {
  const { comp, call, undo } = setup();
  twixtorSource(comp);
  const c = call("keysCopy", {});
  assert.equal(c.ok, true, c.error);
  const dst = comp.addLayer("Precomp 1", { inPoint: 2, outPoint: 4 });
  selectOnly(comp, dst);
  const r = call("keysPaste", { data: c.data, mode: "fit" });
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.data.added, ["Twixtor 45 Lite"]);
  assert.equal(r.data.applied, 1);
  const tw = fxOf(dst).property(1);
  assert.equal(tw.matchName, "Twixtor 45 Lite");
  assert.deepEqual(times(tw.property("Speed %")), [2, 3, 4], "keys stretched onto the clip");
  assert.deepEqual(vals(tw.property("Speed %")), [100, 20, 100]);
  assert.equal(tw.property("Frame Interp").value, 3, "the effect's other settings come along");
  assert.equal(tw.property("Input: Frame Rate").value, 60);
  assert.deepEqual(undo.groups, ["DPtoolkit: Paste keyframes"], "one undo step");
});

test("keyframes copied by an older version (no effect settings, index paths only) still paste, adding the effect", () => {
  const { comp, call } = setup();
  twixtorSource(comp);
  const c = call("keysCopy", {});
  const old = { props: c.data.props.map((p) => ({ path: p.path, name: p.name, spatial: p.spatial, keys: p.keys })), span: c.data.span, count: c.data.count };
  const dst = comp.addLayer("dst", { inPoint: 0, outPoint: 1 });
  selectOnly(comp, dst);
  const r = call("keysPaste", { data: old, mode: "start" });
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.data.added, ["Twixtor 45 Lite"]);
  assert.deepEqual(times(fxOf(dst).property(1).property("Speed %")), [0, 0.5, 1]);
});

test("other effects on the target: the keys land on the same effect, never on whatever sits at the same position", () => {
  const { comp, call } = setup();
  twixtorSource(comp);
  const c = call("keysCopy", {});
  const dst = comp.addLayer("dst", { inPoint: 0, outPoint: 1 });
  const blur = fxOf(dst).addProperty("ADBE Gaussian Blur 2");        // effect #1 on the target
  const tw = fxOf(dst).addProperty("Twixtor 45 Lite");               // the Twixtor is #2 here
  tw.property("Frame Interp").setValue(2);
  selectOnly(comp, dst);
  const r = call("keysPaste", { data: c.data, mode: "start" });
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.data.added, [], "nothing added: it has one");
  assert.equal(blur.property(1).numKeys, 0, "the blur is untouched");
  assert.deepEqual(times(tw.property("Speed %")), [0, 0.5, 1]);
  assert.equal(tw.property("Frame Interp").value, 2, "settings of an effect you already have stay yours");
});

test("two of the same effect: the keys go to the same one by order (the second stays the second)", () => {
  const { comp, call } = setup();
  const src = comp.addLayer("src");
  fxOf(src).addProperty("ADBE Gaussian Blur 2");
  const b2 = fxOf(src).addProperty("ADBE Gaussian Blur 2").property(1);
  b2.setValueAtTime(0, 0); b2.setValueAtTime(1, 50);
  b2.selectedKeys = [1, 2]; comp._selectedProps = [b2];
  const c = call("keysCopy", {});
  const dst = comp.addLayer("dst", { inPoint: 0, outPoint: 1 });
  fxOf(dst).addProperty("Twixtor 45 Lite");
  const d1 = fxOf(dst).addProperty("ADBE Gaussian Blur 2"), d2 = fxOf(dst).addProperty("ADBE Gaussian Blur 2");
  selectOnly(comp, dst);
  const r = call("keysPaste", { data: c.data, mode: "start" });
  assert.equal(r.ok, true, r.error);
  assert.equal(d1.property(1).numKeys, 0);
  assert.deepEqual(times(d2.property(1)), [0, 1]);
});

test("a layer type with the groups in another order still gets the right property", () => {
  const { comp, call } = setup();
  const src = comp.addLayer("src");
  const op = tr(src, "ADBE Opacity");
  op.setValueAtTime(0, 0); op.setValueAtTime(1, 100);
  op.selectedKeys = [1, 2]; comp._selectedProps = [op];
  const c = call("keysCopy", {});
  const dst = comp.addLayer("text", { inPoint: 0, outPoint: 1 });
  dst.props.unshift(new M.PropertyGroup("Text", "ADBE Text Properties")); dst.props[0].parentProperty = dst; // e.g. a text layer
  selectOnly(comp, dst);
  const r = call("keysPaste", { data: c.data, mode: "start" });
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(times(tr(dst, "ADBE Opacity")), [0, 1]);
});

test("Time Remap keys onto a clip with Time Remapping off: it is switched on and gets exactly the copied keys", () => {
  const { comp, call } = setup();
  const remapLayer = (name, o) => {
    const l = comp.addLayer(name, o);
    const p = l.add(new M.Property("Time Remap", "ADBE Time Remapping", M.PVT.OneD, 0));
    let on = false;
    l.canSetTimeRemapEnabled = true;
    Object.defineProperty(l, "timeRemapEnabled", { get: () => on, set: (v) => { on = v; if (v && !p.numKeys) { p.setValueAtTime(l.inPoint, 0); p.setValueAtTime(l.outPoint, l.outPoint - l.inPoint); } } });
    return { l, p };
  };
  const a = remapLayer("src", { inPoint: 0, outPoint: 10 });
  a.l.timeRemapEnabled = true;
  a.p.removeKey(2); a.p.removeKey(1);
  a.p.setValueAtTime(0, 0); a.p.setValueAtTime(1, 3); a.p.setValueAtTime(2, 3.5);
  a.p.selectedKeys = [1, 2, 3]; comp._selectedProps = [a.p];
  const c = call("keysCopy", {});
  const b = remapLayer("dst", { inPoint: 5, outPoint: 9 });
  selectOnly(comp, b.l);
  const r = call("keysPaste", { data: c.data, mode: "start" });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.data.remap, true);
  assert.equal(b.l.timeRemapEnabled, true);
  assert.deepEqual(times(b.p), [5, 6, 7], "only the copied keys, from the in point");
  assert.deepEqual(vals(b.p), [0, 3, 3.5]);
});

test("nothing on the clip can take the keys: a clear error that names them, and nothing changes", () => {
  const { comp, call, undo } = setup();
  const src = comp.addLayer("src");
  const fx = fxOf(src).addProperty("Not Installed FX");
  const p = fx.add(new M.Property("Amount", "Not Installed FX-0001", M.PVT.OneD, 0));
  p.setValueAtTime(0, 0); p.setValueAtTime(1, 1);
  p.selectedKeys = [1, 2]; comp._selectedProps = [p];
  const c = call("keysCopy", {});
  const dst = comp.addLayer("Clip 2", { inPoint: 0, outPoint: 1 });
  selectOnly(comp, dst);
  const r = call("keysPaste", { data: c.data, mode: "fit" });
  assert.equal(r.ok, false);
  assert.equal(r.code, "NO_MATCH");
  assert.match(r.error, /“Clip 2” has none of the copied properties \(Amount\)/);
  assert.equal(fxOf(dst).numProperties, 0);
  assert.deepEqual(undo.groups, [], "no undo step for a paste that didn't happen");
});
