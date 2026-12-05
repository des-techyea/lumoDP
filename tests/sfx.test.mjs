// Sound FX generator: every sound renders cleanly, its "hit" is where the panel says it is,
// the controls do what they say, the WAV is valid, and placement lines the hit up with the playhead.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const S = require("../app/js/services/sfx-core.js");
const M = require("./ae-mock.cjs");

const TYPES = Object.keys(S.SOUNDS);
const loudest = (r, win = 0.02) => {
  const W = Math.round(win * S.SR); let best = 0, at = 0;
  for (let i = 0; i + W <= r.L.length; i += W) { let s = 0; for (let k = 0; k < W; k++) s += r.L[i + k] ** 2 + r.R[i + k] ** 2; if (s > best) { best = s; at = i; } }
  return at / S.SR;
};
const centroid = (r) => { // rough brightness: zero-crossing rate of the mid signal
  let z = 0; for (let i = 1; i < r.L.length; i++) if ((r.L[i - 1] + r.R[i - 1] >= 0) !== (r.L[i] + r.R[i] >= 0)) z++;
  return z / r.duration;
};
const rms = (a, from = 0, to = a.length) => { let s = 0; for (let i = from; i < to; i++) s += a[i] * a[i]; return Math.sqrt(s / Math.max(1, to - from)); };

test("all 9 sounds render: finite, -1 dBFS peak, no click at the end, quick", () => {
  assert.deepEqual(TYPES, ["whoosh", "swoosh", "riser", "reverse", "swipe", "pop", "click", "typing", "ding"]);
  for (const type of TYPES) {
    const t0 = Date.now();
    const r = S.render({ type, seed: 3 });
    assert.ok(Date.now() - t0 < 8000, type + " renders in reasonable time (slow test machines too)");
    let peak = 0;
    for (let i = 0; i < r.L.length; i++) { assert.ok(Number.isFinite(r.L[i]) && Number.isFinite(r.R[i]), type + " finite"); peak = Math.max(peak, Math.abs(r.L[i]), Math.abs(r.R[i])); }
    assert.ok(Math.abs(peak - 0.891) < 0.002, `${type} peak ${peak}`);
    assert.ok(Math.abs(r.duration - S.SOUNDS[type].len) < 0.01, `${type} length without reverb`);
    assert.ok(Math.abs(r.L[r.L.length - 1]) < 1e-3 && Math.abs(r.R[r.R.length - 1]) < 1e-3, type + " ends at silence");
    assert.ok(rms(r.L) > 0.01, type + " is audible");
  }
});

test("the hit (sync point) is where the sound is loudest, or the start / end", () => {
  for (const type of ["whoosh", "swoosh", "swipe"]) { const r = S.render({ type, seed: 5 }); assert.ok(Math.abs(loudest(r) - r.sync) < 0.08, `${type}: loudest ${loudest(r)} vs sync ${r.sync}`); }
  const riser = S.render({ type: "riser", seed: 5 });
  assert.equal(riser.sync, riser.duration); assert.ok(loudest(riser) > riser.duration * 0.85, "a riser builds up to its end");
  const rev = S.render({ type: "reverse", seed: 5, reverb: 0.5 });
  assert.equal(rev.sync, rev.duration, "reverse ends on the hit, reverb included"); assert.ok(loudest(rev) > rev.duration * 0.9);
  for (const type of ["pop", "click", "ding"]) { const r = S.render({ type, seed: 5 }); assert.equal(r.sync, 0); assert.ok(loudest(r) < 0.03, type + " hits at once"); }
});

test("controls: length, pitch, tone, space and variation", () => {
  const base = S.render({ type: "whoosh", seed: 9 });
  assert.ok(Math.abs(S.render({ type: "whoosh", seed: 9, length: 2 }).duration - 2) < 0.01);
  assert.ok(Math.abs(S.render({ type: "whoosh", seed: 9, length: 99 }).duration - S.SOUNDS.whoosh.max) < 0.01, "length is limited");
  assert.ok(centroid(S.render({ type: "ding", seed: 9, pitch: 12 })) > centroid(S.render({ type: "ding", seed: 9 })) * 1.6, "an octave up is higher");
  assert.ok(centroid(S.render({ type: "swoosh", seed: 9, tone: 1 })) > centroid(S.render({ type: "swoosh", seed: 9, tone: -1 })) * 1.3, "bright is brighter than dark");
  const wet = S.render({ type: "pop", seed: 9, reverb: 0.8 });
  assert.ok(wet.duration > S.SOUNDS.pop.len + 1, "space adds a tail");
  const tailStart = Math.round((S.SOUNDS.pop.len + 0.05) * S.SR);
  assert.ok(rms(wet.L, tailStart, tailStart + 4800) > 0.002, "the tail rings out");
  const again = S.render({ type: "whoosh", seed: 9 });
  assert.deepEqual(Array.from(again.L.slice(0, 2000)), Array.from(base.L.slice(0, 2000)), "same seed → same sound");
  const other = S.render({ type: "whoosh", seed: 10 });
  assert.notDeepEqual(Array.from(other.L.slice(5000, 5100)), Array.from(base.L.slice(5000, 5100)), "new variation → different sound");
  const w = S.render({ type: "whoosh", seed: 9 }), first = w.L.length * 0.15 | 0;
  assert.ok(rms(w.L, 0, first) > rms(w.R, 0, first) * 1.5, "a whoosh moves from left …");
  assert.ok(rms(w.R, w.L.length - first) > rms(w.L, w.L.length - first) * 1.5, "… to right");
});

test("typing: separate key strokes; WAV is 48 kHz 24-bit stereo", () => {
  const r = S.render({ type: "typing", seed: 4, length: 3 });
  const W = Math.round(0.01 * S.SR); let onsets = 0, prev = 0;
  for (let i = 0; i + W <= r.L.length; i += W) { const e = rms(r.L, i, i + W); if (e > 0.08 && prev <= 0.08) onsets++; prev = e; }
  assert.ok(onsets >= 12 && onsets <= 45, "key strokes: " + onsets);
  const w = S.wav(r), dv = new DataView(w.buffer);
  assert.equal(String.fromCharCode(...w.slice(0, 4)), "RIFF");
  assert.equal(dv.getUint16(22, true), 2); assert.equal(dv.getUint32(24, true), 48000); assert.equal(dv.getUint16(34, true), 24);
  assert.equal(w.length, 44 + r.L.length * 6);
  const p = S.peaks(r, 100); assert.equal(p.length, 200); assert.ok(p[1] > 0 && p[0] < 0);
});

test("placing a sound: its hit lands on the playhead (riser ends on the cut)", () => {
  const env = M.makeContext();
  const comp = new M.CompItem({ fps: 25, duration: 20 }); comp.time = 6;
  env.ctx.app.project.activeItem = comp;
  class File { constructor(p) { this.fsName = p; this.exists = true; this.displayName = p.split("/").pop(); } }
  env.ctx.File = File;
  env.ctx.ImportOptions = class { constructor(f) { this.file = f; } canImportAs() { return true; } };
  env.ctx.ImportAsType = { FOOTAGE: 1 };
  env.ctx.app.project.importFile = (io) => ({ name: io.file.displayName, duration: 2.65 });
  M.Layer.prototype.moveBefore = function (o) { const a = this.containingComp.layers; a.splice(a.indexOf(this), 1); a.splice(a.indexOf(o), 0, this); };
  comp.layers.add = (item) => { const l = comp.addLayer(item.name, { outPoint: 20 }); return l; };
  const r = env.call("importAndPlace", { path: "/x/Riser 2s.wav", offset: 2 });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(comp.layers[0].startTime, 4, "starts 2 s before the playhead");
  const r2 = env.call("importAndPlace", { path: "/x/Pop.wav" });
  assert.equal(r2.ok, true, r2.error);
  assert.equal(comp.layers.find((l) => l.name === "Pop.wav").startTime, 6, "no offset: starts at the playhead");
});
