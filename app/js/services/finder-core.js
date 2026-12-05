/* Lumo — Clip Finder core: image and audio fingerprints and matching. Pure maths, no I/O.
   Picture: a 64-bit perceptual hash (DCT of a 32×32 grey image) of every indexed frame (4 per second),
            plus one of the centre 80 % so zoomed-in clips are found too. Mirrored queries are hashed mirrored.
   Sound:   Shazam-style landmarks (pairs of spectrogram peaks) hashed into 32 bits with their time. */
(function (root) {
  "use strict";

  const SIDE = 64;           // indexed frames are decoded to 64×64 grey
  const FPS = 4;             // frames per second that are indexed
  const SR = 8000;           // audio sample rate for fingerprints
  const HOP = 512, WIN = 1024; // audio STFT (64 ms hop)

  /* ------------------------------------------------------------ picture hashes */
  const N = 32;
  const COS = (() => { const t = new Float64Array(N * N); for (let u = 0; u < N; u++) for (let x = 0; x < N; x++) t[u * N + x] = Math.cos(((2 * x + 1) * u * Math.PI) / (2 * N)); return t; })();

  /** Resample a w×h grey region (x0,y0,rw,rh) to 32×32 by box averaging. */
  function to32(px, w, x0, y0, rw, rh, mirror) {
    const out = new Float64Array(N * N);
    for (let y = 0; y < N; y++) {
      const sy0 = y0 + (y * rh) / N, sy1 = y0 + ((y + 1) * rh) / N;
      for (let x = 0; x < N; x++) {
        const xx = mirror ? N - 1 - x : x;
        const sx0 = x0 + (xx * rw) / N, sx1 = x0 + ((xx + 1) * rw) / N;
        let s = 0, c = 0;
        for (let yy = Math.floor(sy0); yy < Math.ceil(sy1); yy++) for (let xi = Math.floor(sx0); xi < Math.ceil(sx1); xi++) { s += px[yy * w + xi]; c++; }
        out[y * N + x] = c ? s / c : 0;
      }
    }
    return out;
  }
  /** 64-bit pHash as two uint32 [hi, lo]. */
  function phash32(img) {
    // 2-D DCT, only the 8×8 low frequencies are needed
    const tmp = new Float64Array(8 * N);
    for (let u = 0; u < 8; u++) for (let y = 0; y < N; y++) { let s = 0; for (let x = 0; x < N; x++) s += img[y * N + x] * COS[u * N + x]; tmp[u * N + y] = s; }
    const c = new Float64Array(64);
    for (let v = 0; v < 8; v++) for (let u = 0; u < 8; u++) { let s = 0; for (let y = 0; y < N; y++) s += tmp[u * N + y] * COS[v * N + y]; c[v * 8 + u] = s; }
    const vals = Array.from(c).slice(1).sort((a, b) => a - b);
    const med = vals[Math.floor(vals.length / 2)];
    let hi = 0, lo = 0;
    for (let i = 0; i < 64; i++) {
      const bit = c[i] > med ? 1 : 0;
      if (i < 32) hi = (hi | (bit << i)) >>> 0; else lo = (lo | (bit << (i - 32))) >>> 0;
    }
    return [hi, lo];
  }
  /** Flatness of a frame (very flat frames — black, white, one colour — match everything and are skipped). */
  function contrast(px) { let m = 0; for (let i = 0; i < px.length; i++) m += px[i]; m /= px.length; let v = 0; for (let i = 0; i < px.length; i++) v += (px[i] - m) * (px[i] - m); return Math.sqrt(v / px.length); }
  /** Hashes for one 64×64 grey frame: [fullHi, fullLo, cropHi, cropLo]. Flat frames get all zeros. */
  function frameHashes(px, mirror) {
    if (contrast(px) < 6) return [0, 0, 0, 0];
    const full = phash32(to32(px, SIDE, 0, 0, SIDE, SIDE, mirror));
    const m = SIDE * 0.1, crop = phash32(to32(px, SIDE, m, m, SIDE - 2 * m, SIDE - 2 * m, mirror));
    return [full[0], full[1], crop[0], crop[1]];
  }
  function popcnt(x) { x -= (x >>> 1) & 0x55555555; x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24; }
  const ham = (a0, a1, b0, b1) => popcnt((a0 ^ b0) >>> 0) + popcnt((a1 ^ b1) >>> 0);

  /* ------------------------------------------------------------ audio landmarks */
  const FFT_RE = new Float64Array(WIN), FFT_IM = new Float64Array(WIN);
  const HANN = (() => { const w = new Float64Array(WIN); for (let i = 0; i < WIN; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / WIN); return w; })();
  function fft(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang);
      for (let i = 0; i < n; i += len) {
        let cr = 1, ci = 0;
        for (let k = 0; k < len / 2; k++) {
          const a = i + k, b = a + len / 2, tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
          re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
          const ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr;
        }
      }
    }
  }
  const BINS = 256; // 0..4 kHz in 256 bins (we keep bins 4..255)
  /** Log spectrogram, one Float32Array(BINS) per hop. */
  function spectrogram(samples) {
    const frames = Math.max(0, Math.floor((samples.length - WIN) / HOP) + 1), out = new Array(frames);
    for (let f = 0; f < frames; f++) {
      const o = f * HOP;
      for (let i = 0; i < WIN; i++) { FFT_RE[i] = samples[o + i] * HANN[i]; FFT_IM[i] = 0; }
      fft(FFT_RE, FFT_IM);
      const s = new Float32Array(BINS);
      for (let k = 0; k < BINS; k++) { const a = FFT_RE[2 * k], b = FFT_IM[2 * k], c = FFT_RE[2 * k + 1], d = FFT_IM[2 * k + 1]; s[k] = Math.log(1e-9 + a * a + b * b + c * c + d * d); }
      out[f] = s;
    }
    return out;
  }
  /** Spectral peaks: local maxima in a ±2 frame × ±8 bin neighbourhood (separable max filter), up to 4 per frame. */
  function peaks(spec) {
    const T = spec.length, DT = 3, DF = 12, out = [];
    const fmax = new Array(T);
    for (let t = 0; t < T; t++) {
      const s = spec[t], m = new Float32Array(BINS);
      for (let k = 4; k < BINS; k++) { let v = -Infinity; for (let d = -DF; d <= DF; d++) { const kk = k + d; if (kk >= 4 && kk < BINS && s[kk] > v) v = s[kk]; } m[k] = v; }
      fmax[t] = m;
    }
    for (let t = 0; t < T; t++) {
      const s = spec[t];
      let mean = 0; for (let k = 4; k < BINS; k++) mean += s[k]; mean /= BINS - 4;
      const cand = [];
      for (let k = 4; k < BINS; k++) {
        const v = s[k];
        if (v < mean + 1.6 || v < fmax[t][k]) continue;
        let isMax = true;
        for (let d = -DT; d <= DT && isMax; d++) { if (!d) continue; const r = fmax[t + d]; if (r && r[k] > v) isMax = false; }
        if (isMax) cand.push({ t, f: k, v });
      }
      cand.sort((a, b) => b.v - a.v);
      for (let i = 0; i < Math.min(4, cand.length); i++) out.push(cand[i]);
    }
    return out;
  }
  /** Landmarks → { hashes: Uint32Array, times: Uint32Array } (times in hops). */
  function landmarks(samples, t0Hops = 0) {
    const pk = peaks(spectrogram(samples));
    const hs = [], ts = [];
    for (let i = 0; i < pk.length; i++) {
      let fan = 0;
      for (let j = i + 1; j < pk.length && fan < 5; j++) {
        const dt = pk[j].t - pk[i].t;
        if (dt < 1) continue;
        if (dt > 30) break;
        if (Math.abs(pk[j].f - pk[i].f) > 80) continue;
        hs.push((((pk[i].f & 255) << 24) | ((pk[j].f & 255) << 16) | ((dt & 63) << 10)) >>> 0);
        ts.push(pk[i].t + t0Hops);
        fan++;
      }
    }
    return { hashes: Uint32Array.from(hs), times: Uint32Array.from(ts) };
  }
  /** Sort landmarks by hash (for binary search in the index). Returns Uint32Array [h0, t0, h1, t1, …]. */
  function packLandmarks(hashes, times) {
    const idx = Array.from(hashes.keys()).sort((a, b) => hashes[a] - hashes[b] || times[a] - times[b]);
    const out = new Uint32Array(idx.length * 2);
    idx.forEach((k, i) => { out[2 * i] = hashes[k]; out[2 * i + 1] = times[k]; });
    return out;
  }
  function lowerBound(packed, h) { let lo = 0, hi = packed.length / 2; while (lo < hi) { const m = (lo + hi) >> 1; if (packed[2 * m] < h) lo = m + 1; else hi = m; } return lo; }

  /** Audio match of query landmarks against one packed index: best offset (in hops) and its vote count. */
  function matchAudio(query, packed) {
    const votes = new Map();
    for (let i = 0; i < query.hashes.length; i++) {
      const h = query.hashes[i];
      for (let k = lowerBound(packed, h); k < packed.length / 2 && packed[2 * k] === h; k++) {
        const off = packed[2 * k + 1] - query.times[i];
        votes.set(off, (votes.get(off) || 0) + 1);
      }
    }
    let best = 0, bestOff = 0;
    for (const [off, n] of votes) { const n2 = n + (votes.get(off - 1) || 0) + (votes.get(off + 1) || 0); if (n2 > best) { best = n2; bestOff = off; } }
    return { offsetHops: bestOff, votes: best, of: query.hashes.length };
  }

  /* ------------------------------------------------------------ picture matching */
  /** Best frames for one query hash set ([h0,h1,c0,c1]) in an index (Uint32Array, 4 per frame). */
  function frameCandidates(q, frames, maxDist, limit = 6) {
    const out = [];
    const n = frames.length / 4;
    for (let j = 0; j < n; j++) {
      const f0 = frames[4 * j], f1 = frames[4 * j + 1];
      if (!f0 && !f1) continue;
      // full↔full, query-full ↔ frame-centre (zoomed-out query), query-centre ↔ frame-full (zoomed-in query)
      const d = Math.min(ham(q[0], q[1], f0, f1), ham(q[0], q[1], frames[4 * j + 2], frames[4 * j + 3]), ham(q[2], q[3], f0, f1));
      if (d <= maxDist) out.push({ j, d });
    }
    out.sort((a, b) => a.d - b.d);
    // keep the best frame of each run of neighbouring frames
    const kept = [];
    for (const c of out) { if (kept.every((k) => Math.abs(k.j - c.j) > 2)) kept.push(c); if (kept.length >= limit) break; }
    return kept;
  }

  /**
   * Match a query clip (hash sets at query times) against one video's frames.
   * Finds the straight line source = a + b·queryTime (b < 0 = reversed, |b| ≠ 1 = speed change) that
   * explains the most frame matches. Returns { start, end, speed, score, matched, of } or null.
   */
  function matchClip(query, frames, opts = {}) {
    const maxDist = opts.maxDist || 13;
    const cands = query.map((q) => (q.h[0] || q.h[1] ? frameCandidates(q.h, frames, maxDist, 6) : []));
    const pts = [];
    cands.forEach((list, i) => list.forEach((c) => pts.push({ i, t: query[i].t, s: c.j / FPS, w: 1 - c.d / 32 })));
    const usable = cands.filter((c) => c.length).length;
    if (!pts.length) return null;
    if (query.length === 1 || usable === 1) {
      const b = pts.reduce((a, p) => (p.w > a.w ? p : a));
      return { start: b.s - b.t, end: b.s - b.t, speed: 1, score: b.w, matched: 1, of: query.length, single: true };
    }
    let best = null;
    const tol = opts.tolerance || 0.6;
    for (let x = 0; x < pts.length; x++) {
      for (let y = 0; y < pts.length; y++) {
        const p = pts[x], q = pts[y];
        if (p.i >= q.i) continue;
        const b = (q.s - p.s) / (q.t - p.t);
        if (!isFinite(b) || Math.abs(b) < 0.2 || Math.abs(b) > 5) continue;
        const a = p.s - b * p.t;
        let score = 0, matched = 0;
        for (let i = 0; i < cands.length; i++) {
          const want = a + b * query[i].t;
          let bw = 0;
          for (const c of cands[i]) if (Math.abs(c.j / FPS - want) <= tol) bw = Math.max(bw, 1 - c.d / 32);
          if (bw) { score += bw; matched++; }
        }
        if (!best || score > best.score) best = { a, b, score, matched };
      }
    }
    if (!best || best.matched < 2) return null;
    const T = query[query.length - 1].t;
    const s0 = best.a, s1 = best.a + best.b * T;
    return { start: Math.min(s0, s1), end: Math.max(s0, s1), speed: Math.round(best.b * 100) / 100, score: best.score, matched: best.matched, of: query.length };
  }

  /** Cut points (scene changes) in a list of hash sets: indices where the picture jumps. */
  function shotCuts(hashSets, jump = 22) {
    const cuts = [];
    for (let i = 1; i < hashSets.length; i++) {
      const a = hashSets[i - 1], b = hashSets[i];
      if ((!a[0] && !a[1]) !== (!b[0] && !b[1]) || ham(a[0], a[1], b[0], b[1]) >= jump) cuts.push(i);
    }
    return cuts;
  }

  const api = { SIDE, FPS, SR, HOP, WIN, frameHashes, phash32, to32, ham, popcnt, spectrogram, peaks, landmarks, packLandmarks, lowerBound, matchAudio, frameCandidates, matchClip, shotCuts, contrast };
  if (typeof window !== "undefined" && window.Lumo) window.Lumo.finderCore = api;
  if (typeof module !== "undefined" && module.exports && !(typeof window !== "undefined" && window.Lumo)) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
