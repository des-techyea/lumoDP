// Graph (temporal ease) application and reading — verified against the AE DOM mock.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const M = require("./ae-mock.cjs");
const { KIT } = M;

function setup() {
  const h = M.makeContext();
  const comp = new M.CompItem({ fps: 30 });
  h.app.project.activeItem = comp;
  const L = comp.addLayer("L");
  return { ...h, comp, L };
}
const tr = (L, n) => L.property("ADBE Transform Group").property(n);

/** Evaluate AE's 1D bezier segment the way AE builds it from speed/influence, as normalized (x,y) points. */
function aeCurve(p, k, dim = 0) {
  const a = p.keys[k - 1], b = p.keys[k];
  const dt = b.t - a.t;
  const v1 = Array.isArray(a.v) ? a.v[dim] : a.v, v2 = Array.isArray(b.v) ? b.v[dim] : b.v;
  const dv = v2 - v1;
  const io = a.outE[dim].influence / 100, ii = b.inE[dim].influence / 100;
  const P1 = [io, (a.outE[dim].speed * io * dt) / dv];
  const P2 = [1 - ii, 1 - (b.inE[dim].speed * ii * dt) / dv];
  return [P1, P2];
}

test("applies cubic-bezier(.42,0,.58,1) exactly to a 1D property", () => {
  const { comp, call, L, undo } = setup();
  const op = tr(L, "ADBE Opacity");
  op.setValueAtTime(0, 0); op.setValueAtTime(1.5, 100);
  op.selectedKeys = [1, 2]; comp._selectedProps = [op];
  const r = call("graphApply", { x1: 0.42, y1: 0, x2: 0.58, y2: 1 });
  assert.equal(r.ok, true, r.error); assert.equal(r.data.applied, 1); assert.equal(undo.groups.length, 1);
  assert.equal(op.keyOutInterpolationType(1), KIT.BEZIER); assert.equal(op.keyInInterpolationType(2), KIT.BEZIER);
  const [P1, P2] = aeCurve(op, 1);
  assert.ok(Math.abs(P1[0] - 0.42) < 1e-9 && Math.abs(P1[1] - 0) < 1e-9);
  assert.ok(Math.abs(P2[0] - 0.58) < 1e-9 && Math.abs(P2[1] - 1) < 1e-9);
  assert.deepEqual(op.keys.map((k) => k.t), [0, 1.5], "times preserved");
  assert.deepEqual(op.keys.map((k) => k.v), [0, 100], "values preserved");
});

test("overshoot curves work on 1D values and round-trip through Read", () => {
  const { comp, call, L } = setup();
  const rot = tr(L, "ADBE Rotate Z");
  rot.setValueAtTime(1, 90); rot.setValueAtTime(2, -45);
  rot.selectedKeys = [1, 2]; comp._selectedProps = [rot];
  const c = { x1: 0.3, y1: 1.4, x2: 0.6, y2: 1.1 };
  assert.equal(call("graphApply", c).data.applied, 1);
  const read = call("graphRead").data;
  for (const k of ["x1", "y1", "x2", "y2"]) assert.ok(Math.abs(read[k] - c[k]) < 1e-9, k);
});

test("multi-dimensional properties get per-dimension speeds (opposite directions)", () => {
  const { comp, call, L } = setup();
  const sc = tr(L, "ADBE Scale");
  sc.setValueAtTime(0, [100, 100, 100]); sc.setValueAtTime(1, [50, 200, 100]);
  sc.selectedKeys = [1, 2]; comp._selectedProps = [sc];
  call("graphApply", { x1: 0.25, y1: 0.1, x2: 0.25, y2: 1 });
  const out = sc.keyOutTemporalEase(1);
  assert.ok(Math.abs(out[0].speed - (0.1 / 0.25) * -50) < 1e-9);
  assert.ok(Math.abs(out[1].speed - (0.1 / 0.25) * 100) < 1e-9);
  assert.equal(out[2].speed, 0);
  for (const d of [0, 1]) {
    const [P1, P2] = aeCurve(sc, 1, d);
    assert.ok(Math.abs(P1[1] - 0.1) < 1e-9 && Math.abs(P2[1] - 1) < 1e-9);
  }
});

test("spatial properties use arc length and refuse overshoot instead of approximating", () => {
  const { comp, call, L } = setup();
  const pos = tr(L, "ADBE Position");
  pos.setValueAtTime(0, [0, 0, 0]); pos.setValueAtTime(2, [300, 400, 0]);
  pos.selectedKeys = [1, 2]; comp._selectedProps = [pos];
  call("graphApply", { x1: 0.5, y1: 0, x2: 0.5, y2: 1 });
  assert.equal(pos.keyOutTemporalEase(1)[0].speed, 0);
  assert.equal(pos.keyOutTemporalEase(1)[0].influence, 50);
  call("graphApply", { x1: 0.2, y1: 0.5, x2: 0.8, y2: 1 });
  assert.ok(Math.abs(pos.keyOutTemporalEase(1)[0].speed - (0.5 / 0.2) * 250) < 1e-6, "500 px / 2 s path");
  const before = JSON.stringify(pos.keys);
  const r = call("graphApply", { x1: 0.3, y1: 1.5, x2: 0.7, y2: 1 });
  assert.equal(r.data.needsDecision, true);
  assert.match(r.data.problems[0], /motion path/);
  assert.equal(JSON.stringify(pos.keys), before, "nothing changed until the user decides");
});

test("multiple segments and properties in one undo; linear preset sets LINEAR", () => {
  const { comp, call, L, undo } = setup();
  const op = tr(L, "ADBE Opacity"), rot = tr(L, "ADBE Rotate Z");
  [0, 1, 2].forEach((t, i) => op.setValueAtTime(t, i * 50));
  rot.setValueAtTime(0, 0); rot.setValueAtTime(3, 360);
  op.selectedKeys = [1, 2, 3]; rot.selectedKeys = [1, 2]; comp._selectedProps = [op, rot];
  const r = call("graphApply", { x1: 0, y1: 0, x2: 1, y2: 1 });
  assert.equal(r.data.applied, 3); assert.equal(undo.groups.length, 1);
  assert.equal(op.keyOutInterpolationType(2), KIT.LINEAR);
  assert.equal(rot.keyInInterpolationType(2), KIT.LINEAR);
});

test("handles at x=0 are raised to AE's 0.1% minimum and reported", () => {
  const { comp, call, L } = setup();
  const op = tr(L, "ADBE Opacity");
  op.setValueAtTime(0, 0); op.setValueAtTime(1, 100);
  op.selectedKeys = [1, 2]; comp._selectedProps = [op];
  const r = call("graphApply", { x1: 0, y1: 0.8, x2: 1, y2: 0.2 });
  assert.equal(r.data.applied, 1);
  assert.ok(r.data.notes.length >= 1);
});

test("no adjacent keys selected -> clear error", () => {
  const { comp, call, L } = setup();
  const op = tr(L, "ADBE Opacity");
  op.setValueAtTime(0, 0); op.setValueAtTime(1, 100); op.setValueAtTime(2, 0);
  op.selectedKeys = [1, 3]; comp._selectedProps = [op];
  const r = call("graphApply", { x1: 0.4, y1: 0, x2: 0.6, y2: 1 });
  assert.equal(r.ok, false); assert.equal(r.code, "NO_KEYS");
});

test("host replies are always valid JSON (quotes, control chars, unicode)", () => {
  const { ctx } = M.makeContext();
  const weird = "a\"b\\c\nd\te\u0001f g é › 😀 </script>";
  const raw = require("vm").runInContext(`LumoHost.json.stringify({ s: ${JSON.stringify(weird)}, n: 1.5, b: true, z: null, a: [1, "x"] })`, ctx);
  assert.deepEqual(JSON.parse(raw), { s: weird, n: 1.5, b: true, z: null, a: [1, "x"] });
  assert.ok(/^[\x20-\x7e]*$/.test(raw), "ASCII-only output");
});
