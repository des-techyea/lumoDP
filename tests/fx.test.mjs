// Motion tab maths: beat detection on synthetic music, speed-ramp time remapping, impact keys.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
globalThis.LumoBezier = require("../app/js/services/graphs.js").Bezier;
const fx = require("../app/js/services/fx.js");

const SR = 11025;
function song({ bpm, seconds = 24, start = 0.37, swing = false, seed = 3 }) {
  const n = Math.round(seconds * SR), x = new Float32Array(n), beat = 60 / bpm;
  let s = seed;
  const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  const kicks = [];
  for (let t = start, i = 0; t < seconds - 0.2; t += beat, i++) {
    kicks.push(t);
    const k0 = Math.round(t * SR), amp = i % 4 === 0 ? 1 : 0.7;
    for (let j = 0; j < SR * 0.25 && k0 + j < n; j++) { const tt = j / SR; x[k0 + j] += amp * Math.sin(2 * Math.PI * (55 + 60 * Math.exp(-tt * 30)) * tt) * Math.exp(-tt * 14); }
    // hi-hat on the off-beat
    const h0 = Math.round((t + beat / 2 + (swing ? beat * 0.08 : 0)) * SR);
    for (let j = 0; j < SR * 0.04 && h0 + j < n; j++) x[h0 + j] += 0.18 * (rnd() * 2 - 1) * Math.exp(-j / SR * 90);
  }
  for (let i = 0; i < n; i++) x[i] += 0.01 * (rnd() * 2 - 1); // a little noise floor
  return { x, kicks };
}
const median = (a) => { const b = a.slice().sort((p, q) => p - q); return b[Math.floor(b.length / 2)]; };
function nearestErr(found, truth) { return found.map((f) => Math.min(...truth.map((t) => Math.abs(t - f)))); }

for (const bpm of [128, 92, 174]) {
  test(`beat detection finds ${bpm} BPM and lands on the kicks`, () => {
    const { x, kicks } = song({ bpm, swing: bpm === 92 });
    const r = fx.analyzeBeats(x, SR);
    // half/double tempo is a valid musical reading for very fast songs
    const ok = Math.abs(r.bpm - bpm) < 2 || (bpm > 150 && Math.abs(r.bpm * 2 - bpm) < 3);
    assert.ok(ok, `bpm ${r.bpm} vs ${bpm}`);
    assert.ok(r.beats.length >= kicks.length * (r.bpm < bpm * 0.75 ? 0.4 : 0.85), `beats ${r.beats.length} of ${kicks.length}`);
    const err = median(nearestErr(r.beats, kicks));
    assert.ok(err < 0.03, `median beat error ${(err * 1000).toFixed(1)} ms`);
    assert.ok(r.bars.length >= Math.floor(r.beats.length / 4) - 1 && r.bars.length <= Math.ceil(r.beats.length / 4) + 1);
    // bars start on the louder (first) kick of each group of four
    const barKicks = kicks.filter((_, i) => i % 4 === 0);
    assert.ok(median(nearestErr(r.bars, barKicks)) < 0.03 || r.bpm < bpm * 0.75, "bars align with the strong kicks");
  });
}

test("onset mode finds every hit; sensitivity changes how many", () => {
  const { x, kicks } = song({ bpm: 120 });
  const lo = fx.analyzeBeats(x, SR, { sensitivity: 10 }).onsets, hi = fx.analyzeBeats(x, SR, { sensitivity: 95 }).onsets;
  assert.ok(lo.length >= kicks.length * 0.9, `low sensitivity onsets ${lo.length}`);
  assert.ok(hi.length >= lo.length, "higher sensitivity never finds fewer");
});

test("too short audio gives a clear error", () => {
  assert.throws(() => fx.analyzeBeats(new Float32Array(SR), SR), /too short/);
});

test("comp time mapping respects start, stretch and trim", () => {
  const layer = { startTime: 2, stretch: 50, inPoint: 2.5, outPoint: 4 };
  assert.deepEqual(fx.toCompTimes([0, 1, 2, 3, 4], layer), [2.5, 3, 3.5]);
});

const base = { fps: 25, inPoint: 0, outPoint: 10, playhead: 5, srcAtPlayhead: 5, srcDuration: 30, curve: [0.42, 0, 0.58, 1] };
const at = (keys, t) => { for (let i = 1; i < keys.length; i++) if (keys[i].t >= t) { const a = keys[i - 1], b = keys[i]; return a.v + (b.v - a.v) * (t - a.t) / ((b.t - a.t) || 1); } return keys[keys.length - 1].v; };

test("velocity ramp keeps the playhead frame in place and changes speed smoothly", () => {
  const r = fx.rampKeys(Object.assign({ pattern: "velocity", fast: 2, slow: 0.25, ramp: 0.6, hold: 0.8 }, base));
  const k = r.keys;
  assert.ok(Math.abs(at(k, 5) - 5) < 1e-6, "source at the playhead unchanged");
  for (let i = 1; i < k.length; i++) { assert.ok(k[i].t > k[i - 1].t); assert.ok(k[i].v >= k[i - 1].v - 1e-9, "time never runs backwards"); }
  const slope = (t) => (at(k, t + 0.02) - at(k, t - 0.02)) / 0.04;
  assert.ok(Math.abs(slope(5) - 0.25) < 0.02, "slow at the playhead: " + slope(5));
  assert.ok(Math.abs(slope(8) - 2) < 0.02, "fast after the ramp: " + slope(8));
  assert.ok(Math.abs(slope(2) - 2) < 0.02, "fast before the ramp: " + slope(2));
  assert.ok(r.inPoint > 0, "fast footage before the playhead runs out of source, so the clip starts later");
  assert.ok(k[0].v >= 0 && k[k.length - 1].v <= 30);
  assert.ok(k.length < 120, "keys only where the speed changes: " + k.length);
});

test("slow-down ramp: normal before, slow after; source end clamps the out point", () => {
  const r = fx.rampKeys(Object.assign({}, base, { pattern: "slowdown", fast: 1, slow: 0.5, ramp: 0.5, srcDuration: 6, outPoint: 20 }));
  assert.equal(r.inPoint, 0);
  assert.ok(Math.abs(at(r.keys, 2) - 2) < 1e-6, "untouched before the playhead");
  assert.ok(r.outPoint < 20 && r.outPoint > 6, "ends when the footage runs out: " + r.outPoint);
  assert.ok(r.keys[r.keys.length - 1].v <= 6 - 1 / 25 + 1e-9);
});

test("speed keys for Twixtor follow the same profile", () => {
  const k = fx.speedKeys(Object.assign({ pattern: "speedup", fast: 3, slow: 1, ramp: 0.4, hold: 0 }, base));
  assert.equal(k[0].v, 100);
  assert.equal(k[k.length - 1].v, 300);
  assert.ok(k.length < 40);
});

test("shake decays, returns to centre and covers the frame edges", () => {
  const r = fx.impactKeys({ kind: "shake", strength: 80, duration: 0.6, fps: 25, width: 1920, height: 1080, seed: 9 });
  const p = r.position, last = p[p.length - 1].v;
  assert.deepEqual(last, [960, 540]);
  const d = p.map((k) => Math.hypot(k.v[0] - 960, k.v[1] - 540));
  const first = Math.max(...d.slice(0, 4)), late = Math.max(...d.slice(-4));
  assert.ok(first > late, "amplitude decays");
  assert.ok(Math.max(...d) <= 0.045 * 1080 * 1.5);
  assert.ok(r.scale[0].v > 100 && r.scale[r.scale.length - 1].v === 100);
  // the scale-up covers the largest offset (no black edges)
  const need = 100 * (1 + 2 * Math.max(...d) / 1080);
  assert.ok(r.scale[0].v >= need - 1, `scale ${r.scale[0].v} vs needed ${need}`);
});

test("zoom punch and flash go up fast and come back", () => {
  const p = fx.impactKeys({ kind: "punch", strength: 50, duration: 0.5, fps: 30, width: 1080, height: 1920 }).scale;
  assert.equal(p[0].v, 100); assert.equal(p[1].v, 115); assert.ok(Math.abs(p[p.length - 1].v - 100) < 1e-9);
  const f = fx.impactKeys({ kind: "flash", strength: 70, duration: 0.3, fps: 30, width: 1, height: 1 }).opacity;
  assert.equal(f[1].v, 70); assert.ok(Math.abs(f[f.length - 1].v) < 1e-9);
});
