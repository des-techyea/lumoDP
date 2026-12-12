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
