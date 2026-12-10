/* DPtoolkit — maths for the Motion tab: beat detection, speed ramps and shake/impact keyframes.
   Everything here is pure and testable; the After Effects side only writes the keys it is given. */
(function (root) {
  "use strict";

  /* ------------------------------------------------------------ FFT (radix-2, in place) */
  function fft(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
      for (let i = 0; i < n; i += len) {
        let cr = 1, ci = 0;
        for (let k = 0; k < len / 2; k++) {
          const a = i + k, b = a + len / 2;
          const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
          re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
          const ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr;
        }
      }
    }
  }

  /* ------------------------------------------------------------ beats */
  /**
   * Onset strength envelope (spectral flux on a log-magnitude spectrum, low frequencies weighted up
   * so kicks and bass hits count most). Returns { env, low, fps } with one value per hop.
   */
  function onsetEnvelope(samples, sr, opts = {}) {
    const N = opts.win || 1024, hop = opts.hop || 256;
    const frames = Math.max(0, Math.floor((samples.length - N) / hop) + 1);
    const bins = N / 2, hz = sr / N;
    // ~mel-like bands: wide at the top, narrow at the bottom, so hi-hats don't outweigh the kick and bass
    const NB = 24, fLo = 30, fHi = sr / 2;
    const edges = [];
    for (let b = 0; b <= NB; b++) edges.push(Math.min(bins, Math.max(1, Math.round(fLo * Math.pow(fHi / fLo, b / NB) / hz))));
    const lowBands = edges.filter((e) => e * hz <= 170).length - 1;
    const win = new Float32Array(N);
    for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
    const re = new Float64Array(N), im = new Float64Array(N);
    let prev = new Float64Array(NB), cur = new Float64Array(NB);
    const env = new Float64Array(frames), low = new Float64Array(frames), lowE = new Float64Array(frames);
    for (let f = 0; f < frames; f++) {
      const o = f * hop;
      for (let i = 0; i < N; i++) { re[i] = samples[o + i] * win[i]; im[i] = 0; }
      fft(re, im);
      let flux = 0, lflux = 0;
      for (let b = 0; b < NB; b++) {
        let e = 0;
        const a0 = edges[b], a1 = Math.max(edges[b] + 1, edges[b + 1]);
        for (let k = a0; k < a1 && k < bins; k++) e += re[k] * re[k] + im[k] * im[k];
        const m = Math.log(1 + 1000 * e / (a1 - a0));
        cur[b] = m;
        if (b < lowBands) lowE[f] += e;
        const d = m - prev[b];
        if (d > 0) { flux += d; if (b < lowBands) lflux += d; }
      }
      env[f] = f ? flux + 2 * lflux : 0;
      low[f] = f ? lflux : 0;
      const t = prev; prev = cur; cur = t;
    }
    // remove the slowly moving local average and keep only rises
    const w = Math.max(1, Math.round(0.4 * sr / hop));
    const pre = new Float64Array(frames + 1);
    for (let i = 0; i < frames; i++) pre[i + 1] = pre[i] + env[i];
    const out = new Float64Array(frames);
    for (let i = 0; i < frames; i++) {
      const lo = Math.max(0, i - w), hi = Math.min(frames, i + w + 1);
      out[i] = Math.max(0, env[i] - (pre[hi] - pre[lo]) / (hi - lo));
    }
    let mean = 0, sq = 0;
    for (const v of out) { mean += v; sq += v * v; }
    mean /= frames || 1;
    const sd = Math.sqrt(Math.max(1e-12, sq / (frames || 1) - mean * mean));
    for (let i = 0; i < frames; i++) out[i] /= sd;
    // calibrated: a sharp attack peaks the flux when it is ~0.78 of a window into the frame (measured on synthetic kicks)
    return { env: out, low, lowE, fps: sr / hop, offset: (0.78 * N) / sr };
  }

  /** Tempo in envelope frames per beat (autocorrelation with a preference around 120 BPM). */
  function estimatePeriod(env, fps, minBpm = 60, maxBpm = 200) {
    const lo = Math.floor(60 * fps / maxBpm), hi = Math.ceil(60 * fps / minBpm);
    const ac = new Float64Array(hi + 2);
    const n = env.length;
    for (let lag = lo - 1; lag <= hi + 1; lag++) {
      let s = 0;
      for (let i = lag; i < n; i++) s += env[i] * env[i - lag];
      ac[lag] = s / (n - lag || 1);
    }
    let best = lo, bestScore = -Infinity;
    for (let lag = lo; lag <= hi; lag++) {
      const bpm = 60 * fps / lag;
      const wgt = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 120) / 0.9, 2));
      const sc = ac[lag] * wgt;
      if (sc > bestScore) { bestScore = sc; best = lag; }
    }
    // parabolic refinement
    const a = ac[best - 1], b = ac[best], c = ac[best + 1];
    const den = a - 2 * b + c;
    const shift = den ? Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / den)) : 0;
    return best + shift;
  }

  /** Dynamic-programming beat tracker (Ellis 2007). Returns beat positions in envelope frames. */
  function trackBeats(env, period, tightness = 100) {
    const n = env.length;
    if (!n) return [];
    const score = new Float64Array(n), back = new Int32Array(n).fill(-1);
    const pMin = Math.max(1, Math.round(period / 2)), pMax = Math.round(period * 2);
    for (let t = 0; t < n; t++) {
      let best = 0, arg = -1;
      for (let p = t - pMax; p <= t - pMin; p++) {
        if (p < 0) continue;
        const d = Math.log((t - p) / period);
        const s = score[p] - tightness * d * d;
        if (arg < 0 || s > best) { best = s; arg = p; }
      }
      score[t] = env[t] + (arg >= 0 ? Math.max(0, best) : 0);
      back[t] = arg >= 0 && best > 0 ? arg : -1;
    }
    // best end point within the last period
    let end = n - 1, bestEnd = -Infinity;
    for (let t = Math.max(0, n - Math.round(period)); t < n; t++) if (score[t] > bestEnd) { bestEnd = score[t]; end = t; }
    const beats = [];
    for (let t = end; t >= 0; t = back[t]) { beats.push(t); if (back[t] < 0) break; }
    return beats.reverse();
  }

  /** Simple peak picking for "every hit" mode. sensitivity 0..100. */
  function pickOnsets(env, fps, sensitivity = 50) {
    const thr = 2.6 - (sensitivity / 100) * 2.1; // in standard deviations
    const gap = Math.round(0.09 * fps), out = [];
    let last = -Infinity;
    for (let i = 1; i < env.length - 1; i++) {
      if (env[i] >= thr && env[i] >= env[i - 1] && env[i] > env[i + 1] && i - last >= gap) { out.push(i); last = i; }
    }
    return out;
  }

  /**
   * Full analysis. samples: Float32Array mono, sr: sample rate.
   * Returns { bpm, beats:[s], bars:[s], onsets:[s] } in seconds of the audio.
   */
  function analyzeBeats(samples, sr, opts = {}) {
    const { env, lowE, fps, offset } = onsetEnvelope(samples, sr, opts);
    if (env.length < fps * 2) throw new Error("The audio is too short to find a beat (at least 2 seconds are needed).");
    const period = estimatePeriod(env, fps);
    const beatsF = trackBeats(env, period);
    const toSec = (f) => Math.max(0, f / fps + offset);
    // the bar starts on the beat phase with the strongest bass (linear energy, peak just after the beat)
    let phase = 0, bestLow = -1;
    for (let ph = 0; ph < 4; ph++) {
      let s = 0;
      for (let k = ph; k < beatsF.length; k += 4) { let m = 0; for (let d = -1; d <= 4; d++) m = Math.max(m, lowE[beatsF[k] + d] || 0); s += m; }
      if (s > bestLow) { bestLow = s; phase = ph; }
    }
    const beats = beatsF.map(toSec);
    // tempo from the tracked beats (least-squares fit of beat number → time) is finer than the frame grid
    let bpm = 60 * fps / period;
    if (beats.length >= 4) {
      const n = beats.length, mi = (n - 1) / 2, mt = beats.reduce((a, b) => a + b, 0) / n;
      let num = 0, den = 0;
      for (let i = 0; i < n; i++) { num += (i - mi) * (beats[i] - mt); den += (i - mi) * (i - mi); }
      if (num > 0) bpm = 60 / (num / den);
    }
    bpm = Math.abs(bpm - Math.round(bpm)) < 0.35 ? Math.round(bpm) : Math.round(bpm * 10) / 10;
    return {
      bpm,
      beats,
      bars: beats.filter((_, i) => i >= phase && (i - phase) % 4 === 0),
      onsets: pickOnsets(env, fps, opts.sensitivity).map(toSec)
    };
  }

  /** Map audio (source) times to comp times for a layer; drops times outside the visible range. */
  function toCompTimes(times, layer) {
    const out = [];
    for (const t of times) {
      const c = layer.startTime + t * (layer.stretch / 100);
      if (c >= layer.inPoint - 1e-6 && c < layer.outPoint - 1e-6) out.push(c);
    }
    return out;
  }

  /* ------------------------------------------------------------ easing */
  function easer(curve) {
    const B = root.DPBezier;
    if (!curve || !B) return (u) => u * u * (3 - 2 * u);
    return (u) => B.yAt(curve, Math.max(0, Math.min(1, u)));
  }

  /* ------------------------------------------------------------ speed ramps */
  /**
   * Speed (1 = 100 %) at dt seconds from the playhead.
   * patterns: velocity (fast → slow at the playhead → fast), slowdown (normal → slow), speedup (normal → fast)
   */
  function speedAt(dt, o, ease) {
    const fast = o.fast, slow = o.slow, ramp = Math.max(1e-3, o.ramp), hold = Math.max(0, o.hold || 0);
    if (o.pattern === "slowdown") {
      if (dt <= 0) return 1;
      return dt >= ramp ? slow : 1 + (slow - 1) * ease(dt / ramp);
    }
    if (o.pattern === "speedup") {
      if (dt <= 0) return 1;
      return dt >= ramp ? fast : 1 + (fast - 1) * ease(dt / ramp);
    }
    const a = Math.abs(dt) - hold / 2;
    if (a <= 0) return slow;
    if (a >= ramp) return fast;
    return slow + (fast - slow) * ease(a / ramp);
  }

  /**
   * Time Remap keys for a speed ramp anchored at the playhead: the frame under the playhead stays put.
   * o = { pattern, fast, slow, ramp, hold, curve, playhead, fps, inPoint, outPoint, srcAtPlayhead, srcDuration }
   * Returns { keys: [{t, v}], inPoint, outPoint }.
   */
  function rampKeys(o) {
    const ease = easer(o.curve);
    const fd = 1 / o.fps, step = fd / 8;
    const srcMax = Math.max(0, o.srcDuration - fd);
    const P = o.playhead;
    const integrate = (from, to, v0, dir) => {
      const pts = [];
      let t = from, v = v0;
      pts.push({ t, v });
      while (dir > 0 ? t < to - 1e-9 : t > to + 1e-9) {
        const nt = dir > 0 ? Math.min(to, t + step) : Math.max(to, t - step);
        const s = speedAt(((t + nt) / 2) - P, o, ease);
        const nv = v + (nt - t) * s;
        if (nv > srcMax || nv < 0) {
          const lim = nv > srcMax ? srcMax : 0;
          const frac = (lim - v) / (nv - v || 1);
          pts.push({ t: t + (nt - t) * frac, v: lim, end: true });
          return pts;
        }
        t = nt; v = nv;
        pts.push({ t, v });
      }
      return pts;
    };
    const fwd = integrate(P, o.outPoint, o.srcAtPlayhead, 1);
    const bwd = integrate(P, o.inPoint, o.srcAtPlayhead, -1); // time runs backwards, so the source time decreases
    const all = bwd.slice(1).reverse().concat(fwd);
    const snap = (t) => (Math.abs(t * o.fps - Math.round(t * o.fps)) < 1e-6 ? Math.round(t * o.fps) / o.fps : t);
    let inPoint = snap(all[0].t), outPoint = snap(all[all.length - 1].t);
    if (all[all.length - 1].end) outPoint += fd; // show the last available frame for one frame
    // keep a key on every frame where the speed changes, and at the edges
    const changing = (t) => {
      const s0 = speedAt(t - fd - P, o, ease), s1 = speedAt(t + fd - P, o, ease);
      return Math.abs(s1 - s0) > 1e-6;
    };
    const keys = [];
    const firstFrame = Math.ceil(inPoint * o.fps - 1e-6), lastFrame = Math.floor(outPoint * o.fps + 1e-6);
    const valueAt = (t) => {
      // linear interpolation in the integrated samples
      let lo = 0, hi = all.length - 1;
      if (t <= all[0].t) return all[0].v;
      if (t >= all[hi].t) return all[hi].v;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (all[m].t <= t) lo = m; else hi = m; }
      const a = all[lo], b = all[hi], u = (t - a.t) / ((b.t - a.t) || 1);
      return a.v + (b.v - a.v) * u;
    };
    keys.push({ t: inPoint, v: valueAt(inPoint) });
    for (let f = firstFrame; f <= lastFrame; f++) {
      const t = f / o.fps;
      if (t <= inPoint + 1e-6 || t >= outPoint - 1e-6) continue;
      if (changing(t) || Math.abs(t - P) < fd / 2) keys.push({ t, v: valueAt(t) });
    }
    keys.push({ t: outPoint, v: valueAt(Math.min(outPoint, all[all.length - 1].t)) });
    return { keys: dedupe(keys), inPoint, outPoint };
  }

  /** Speed % keys (for Twixtor) between in and out, one per frame where the speed changes. */
  function speedKeys(o) {
    const ease = easer(o.curve), fd = 1 / o.fps, out = [];
    for (let t = o.inPoint; t <= o.outPoint + 1e-9; t += fd) {
      const s = speedAt(t - o.playhead, o, ease);
      const prev = out.length ? out[out.length - 1].v : null;
      const next = speedAt(t + fd - o.playhead, o, ease) * 100;
      if (prev === null || Math.abs(prev - s * 100) > 1e-6 || Math.abs(next - s * 100) > 1e-6 || t + fd > o.outPoint) out.push({ t, v: Math.round(s * 10000) / 100 });
    }
    return dedupe(out);
  }

  function dedupe(keys) {
    const out = [];
    for (const k of keys) if (!out.length || Math.abs(out[out.length - 1].t - k.t) > 1e-6) out.push(k);
    return out;
  }

  /* ------------------------------------------------------------ shake & impact */
  function rng(seed) {
    let s = seed >>> 0 || 1;
    return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  }
  /**
   * Keys for an impact effect starting at time 0 (relative), one key per frame.
   * kind: shake | punch | flash. strength 0..100. Returns { position?, rotation?, scale?, opacity?, duration }.
   */
  function impactKeys(o) {
    const fps = o.fps, frames = Math.max(2, Math.round(o.duration * fps)), fd = 1 / fps;
    const s = Math.max(0, Math.min(100, o.strength)) / 100;
    const cx = o.width / 2, cy = o.height / 2, minSide = Math.min(o.width, o.height);
    const res = { duration: frames * fd };
    if (o.kind === "shake") {
      const r = rng(o.seed || 7);
      const amp = s * 0.045 * minSide, rot = s * 3.2;
      const freq = Math.max(1, Math.round((o.speed || 2)));
      const pos = [], rt = [], sc = [];
      const cover = 100 + (2 * amp / minSide) * 100 * 1.15 + rot * 0.6;
      for (let f = 0; f <= frames; f++) {
        const u = f / frames, decay = Math.pow(1 - u, o.decay === false ? 0 : 1.6);
        const on = f % freq === 0 && f < frames;
        const dx = on ? (r() * 2 - 1) * amp * decay : 0, dy = on ? (r() * 2 - 1) * amp * decay : 0, dr = on ? (r() * 2 - 1) * rot * decay : 0;
        if (on || f === frames) {
          pos.push({ t: f * fd, v: [cx + dx, cy + dy] });
          rt.push({ t: f * fd, v: dr });
        }
      }
      sc.push({ t: 0, v: cover }, { t: Math.max(fd, (frames - Math.round(fps * 0.1)) * fd), v: cover }, { t: frames * fd, v: 100 });
      res.position = pos; res.rotation = rt; res.scale = sc;
    } else if (o.kind === "punch") {
      const peak = 100 + s * 30, hit = Math.max(1, Math.round(fps * 0.05));
      const ease = easer(o.curve || [0.16, 1, 0.3, 1]);
      const sc = [{ t: 0, v: 100 }, { t: hit * fd, v: peak }];
      for (let f = hit + 1; f <= frames; f++) sc.push({ t: f * fd, v: peak + (100 - peak) * ease((f - hit) / (frames - hit)) });
      res.scale = sc;
    } else if (o.kind === "flash") {
      const peak = Math.round(s * 100), ease = easer([0.2, 0.6, 0.35, 1]);
      const op = [{ t: 0, v: 0 }, { t: fd, v: peak }];
      for (let f = 2; f <= frames; f++) op.push({ t: f * fd, v: peak * (1 - ease((f - 1) / (frames - 1))) });
      res.opacity = op;
    } else throw new Error("Unknown impact: " + o.kind);
    return res;
  }

  const api = { fft, onsetEnvelope, estimatePeriod, trackBeats, pickOnsets, analyzeBeats, toCompTimes, speedAt, rampKeys, speedKeys, impactKeys };
  if (typeof window !== "undefined" && window.DPtoolkit) {
    window.DPtoolkit.fx = api;
    window.DPtoolkit.fx.decodeAudio = decodeAudio;
  }
  if (typeof module !== "undefined" && module.exports && !(typeof window !== "undefined" && window.DPtoolkit)) module.exports = api;

  /** Decode a media file's audio to mono float samples with FFmpeg (panel only). */
  async function decodeAudio(file, sr = 11025) {
    const L = window.DPtoolkit;
    const out = L.fsx.tmpFile(".f32");
    try {
      const r = await L.run(L.tools.require("ffmpeg"), ["-hide_banner", "-nostdin", "-y", "-v", "error", "-i", file, "-vn", "-ac", "1", "-ar", String(sr), "-f", "f32le", out]);
      if (r.code !== 0 || !L.fsx.exists(out)) throw new Error("Couldn’t read the audio: " + ((r.stderr || "").trim().split("\n").pop() || "FFmpeg failed"));
      const buf = L.node.fs.readFileSync(out);
      if (buf.length < 4) throw new Error("This layer has no audio.");
      const copy = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length - (buf.length % 4));
      return { samples: new Float32Array(copy), sr };
    } finally { L.fsx.rm(out); }
  }
})(typeof window !== "undefined" ? window : globalThis);
