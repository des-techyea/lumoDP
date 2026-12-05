// Clip Finder core: picture hashes and clip matching (mirror, zoom, speed, reverse) and audio landmarks.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const C = require("../app/js/services/finder-core.js");

function rnd(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
/** A synthetic 64×64 "film" frame: per-scene background and blobs, slowly moving with time. */
function frame(sceneSeed, t, o = {}) {
  const r = rnd(sceneSeed), px = new Float64Array(64 * 64);
  const blobs = Array.from({ length: 5 }, () => ({ x: r() * 64, y: r() * 64, rad: 6 + r() * 14, v: 40 + r() * 200, vx: (r() - 0.5) * 3, vy: (r() - 0.5) * 3 }));
  const g = r() * 120, gx = (r() - 0.5) * 3;
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
    let v = g + gx * x;
    for (const b of blobs) { const dx = x - (b.x + b.vx * t), dy = y - (b.y + b.vy * t); if (dx * dx + dy * dy < b.rad * b.rad) v = b.v; }
    px[y * 64 + x] = v;
  }
  if (o.zoom) { const z = new Float64Array(64 * 64), m = 64 * 0.1, w = 64 - 2 * m; for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) z[y * 64 + x] = px[Math.floor(m + (y * w) / 64) * 64 + Math.floor(m + (x * w) / 64)]; return z; }
  if (o.noise) { const n = rnd(o.noise); for (let i = 0; i < px.length; i++) px[i] = px[i] * (o.gain || 1) + (n() - 0.5) * 18; }
  return px;
}
// a 3-minute "episode": a new scene every 8 seconds
const sceneAt = (t) => 1000 + Math.floor(t / 8);
const frameAt = (t, o) => frame(sceneAt(t), t % 8, o);
const INDEX = (() => { const n = 180 * C.FPS, out = new Uint32Array(n * 4); for (let j = 0; j < n; j++) out.set(C.frameHashes(frameAt(j / C.FPS)), 4 * j); return out; })();
const clipQuery = (t0, seconds, speed, o = {}) => {
  const q = [];
  for (let k = 0; k * (1 / C.FPS) <= seconds; k++) {
    const qt = k / C.FPS, st = t0 + speed * qt;
    q.push({ t: qt, h: C.frameHashes(frameAt(st, o), !!o.mirrorBack) });
  }
  return q;
};

test("the same picture with noise and a brightness change hashes almost the same; other scenes don't", () => {
  const a = C.frameHashes(frameAt(41)), b = C.frameHashes(frameAt(41, { noise: 7, gain: 1.15 })), c = C.frameHashes(frameAt(97));
  assert.ok(C.ham(a[0], a[1], b[0], b[1]) <= 8, "near: " + C.ham(a[0], a[1], b[0], b[1]));
  assert.ok(C.ham(a[0], a[1], c[0], c[1]) >= 18, "far: " + C.ham(a[0], a[1], c[0], c[1]));
});

test("a screenshot is found at the right moment", () => {
  const r = C.matchClip([{ t: 0, h: C.frameHashes(frameAt(73.25, { noise: 3 })) }], INDEX);
  assert.ok(r && Math.abs(r.start - 73.25) <= 0.5, JSON.stringify(r));
});

test("a 5-second clip is found at normal speed", () => {
  const r = C.matchClip(clipQuery(52.5, 5, 1, { noise: 5 }), INDEX);
  assert.ok(r && Math.abs(r.start - 52.5) < 0.5 && Math.abs(r.speed - 1) < 0.15, JSON.stringify(r));
});

test("sped up, slowed down and reversed clips are found with their speed", () => {
  for (const sp of [2, 0.5, -1]) {
    const t0 = sp < 0 ? 130 : 20;
    const r = C.matchClip(clipQuery(t0, 4, sp, { noise: 9 }), INDEX);
    assert.ok(r, "found at speed " + sp);
    const lo = Math.min(t0, t0 + sp * 4), hi = Math.max(t0, t0 + sp * 4);
    assert.ok(Math.abs(r.start - lo) < 0.6 && Math.abs(r.end - hi) < 0.6, `speed ${sp}: ${JSON.stringify(r)}`);
    assert.ok(Math.abs(r.speed - sp) < 0.2, `speed ${sp} → ${r.speed}`);
  }
});

test("a mirrored clip is found when the query is hashed mirrored", () => {
  // the edit is mirrored; hashing the query mirrored undoes it
  const q = []; for (let k = 0; k <= 16; k++) { const t = 100 + k / C.FPS, px = frameAt(t), m = new Float64Array(px.length); for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) m[y * 64 + x] = px[y * 64 + (63 - x)]; q.push({ t: k / C.FPS, h: C.frameHashes(m, true) }); }
  const r = C.matchClip(q, INDEX);
  assert.ok(r && Math.abs(r.start - 100) < 0.5, JSON.stringify(r));
});

test("a zoomed-in (cropped) clip is found", () => {
  const r = C.matchClip(clipQuery(61, 4, 1, { zoom: true }), INDEX);
  assert.ok(r && Math.abs(r.start - 61) < 0.6, JSON.stringify(r));
});

test("a clip from another film is not found", () => {
  const q = []; for (let k = 0; k <= 16; k++) q.push({ t: k / C.FPS, h: C.frameHashes(frame(55555 + Math.floor(k / 8), k / C.FPS)) });
  const r = C.matchClip(q, INDEX);
  assert.ok(!r || r.matched <= 3, JSON.stringify(r));
});

test("shot cuts are detected in an edit", () => {
  const hs = []; for (let k = 0; k < 40; k++) hs.push(C.frameHashes(frameAt(k < 12 ? 10 + k / 4 : k < 25 ? 81 + k / 4 : 162 + k / 4)));
  assert.deepEqual(C.shotCuts(hs), [12, 25]);
});

/* ------------------------------------------------------------ sound */
function music(seconds, seed) {
  const sr = C.SR, n = Math.round(seconds * sr), x = new Float32Array(n), r = rnd(seed);
  let t = 0;
  while (t < seconds) {
    const len = 0.12 + r() * 0.35, f1 = 200 + r() * 1800, f2 = f1 * (1.5 + r()), a = 0.2 + r() * 0.5;
    const i0 = Math.round(t * sr), i1 = Math.min(n, Math.round((t + len) * sr));
    for (let i = i0; i < i1; i++) { const tt = (i - i0) / sr, env = Math.min(1, tt * 60) * Math.exp(-tt * 4); x[i] += a * env * (Math.sin(2 * Math.PI * f1 * tt) + 0.5 * Math.sin(2 * Math.PI * f2 * tt)); }
    t += len * (0.5 + r());
  }
  return x;
}
test("a sound snippet is found at the right time, even with noise and another volume", () => {
  const song = music(150, 42);
  const lm = C.landmarks(song), packed = C.packLandmarks(lm.hashes, lm.times);
  const at = 61.3, len = 8, r = rnd(5);
  const snippet = song.slice(Math.round(at * C.SR), Math.round((at + len) * C.SR)).map((v) => v * 0.6 + (r() - 0.5) * 0.08);
  const m = C.matchAudio(C.landmarks(snippet), packed);
  const found = (m.offsetHops * C.HOP) / C.SR;
  assert.ok(Math.abs(found - at) < 0.15, `found at ${found.toFixed(2)} s, votes ${m.votes}/${m.of}`);
  assert.ok(m.votes >= 15, "votes " + m.votes);
  const other = C.matchAudio(C.landmarks(music(8, 777)), packed);
  assert.ok(other.votes < m.votes / 4, `unrelated sound: ${other.votes} votes`);
});

test("one hour of audio is fingerprinted in reasonable time and size", () => {
  const t0 = Date.now(), lm = C.landmarks(music(600, 9)), ms = Date.now() - t0;
  const perHourMB = (lm.hashes.length * 8 * 6) / 1e6, perHourSec = (ms * 6) / 1000;
  assert.ok(perHourMB < 8, `index ${perHourMB.toFixed(1)} MB per hour`);
  assert.ok(perHourSec < 60, `${perHourSec.toFixed(1)} s per hour of audio`);
  console.log(`# audio: ${perHourMB.toFixed(1)} MB and ${perHourSec.toFixed(1)} s per hour`);
});
