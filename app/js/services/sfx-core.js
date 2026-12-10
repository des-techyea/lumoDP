/* DPtoolkit — Sound FX generator core. Every sound is synthesised from scratch (noise, oscillators,
   filters, envelopes, reverb), so it is original and free to use anywhere. Pure JavaScript: no DOM,
   no Node APIs; runs in the panel and in tests. Output: 48 kHz stereo floats + a 24-bit WAV writer. */
(function (root) {
  "use strict";

  const SR = 48000;
  const TAU = Math.PI * 2;

  /* ------------------------------------------------------------ building blocks */
  function rng(seed) { // mulberry32: same seed → same sound
    let a = (seed >>> 0) || 1;
    return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const smooth = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };

  /** RBJ biquad; set() may be called often for sweeps (coefficients are cheap). */
  function biquad(type) {
    let b0 = 1, b1 = 0, b2 = 0, a1 = 0, a2 = 0, x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    return {
      set(freq, q) {
        const f = clamp(freq, 10, SR * 0.45), w = TAU * f / SR, c = Math.cos(w), s = Math.sin(w), al = s / (2 * Math.max(0.05, q));
        let n0, n1, n2;
        if (type === "lp") { n0 = (1 - c) / 2; n1 = 1 - c; n2 = n0; }
        else if (type === "hp") { n0 = (1 + c) / 2; n1 = -(1 + c); n2 = n0; }
        else { n0 = al; n1 = 0; n2 = -al; } // band-pass, 0 dB peak
        const d0 = 1 + al;
        b0 = n0 / d0; b1 = n1 / d0; b2 = n2 / d0; a1 = (-2 * c) / d0; a2 = (1 - al) / d0;
      },
      run(x) { const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x; y2 = y1; y1 = y; return y; }
    };
  }
  /** Run a filter whose cutoff follows f(t) (updated every 16 samples). */
  function sweep(buf, type, freqAt, q) {
    const f = biquad(type), out = new Float32Array(buf.length);
    for (let i = 0; i < buf.length; i++) {
      if ((i & 15) === 0) f.set(freqAt(i / SR), typeof q === "function" ? q(i / SR) : q);
      out[i] = f.run(buf[i]);
    }
    return out;
  }
  function noise(n, rand) { const b = new Float32Array(n); for (let i = 0; i < n; i++) b[i] = rand() * 2 - 1; return b; }

  /* ------------------------------------------------------------ the sounds
     Each returns { mono: Float32Array, pan: (t) → -1…1 (optional), sync, reverse? }.
     sync = the moment that should land on the playhead (the "hit"). */
  const SOUNDS = {
    whoosh: {
      label: "Whoosh", group: "transition", len: 0.9, min: 0.3, max: 3, syncLabel: "loudest point",
      make(p, rand) {
        const n = Math.round(p.length * SR), peak = 0.56, bright = Math.pow(2, p.tone);
        const shape = (t) => { const x = t / p.length; return smooth(x < peak ? x / peak : (1 - x) / (1 - peak)); };
        const air = sweep(noise(n, rand), "bp", (t) => (260 + 2600 * Math.pow(shape(t), 1.4)) * p.pm * bright, 1.1);
        const body = sweep(noise(n, rand), "lp", (t) => (140 + 700 * shape(t)) * p.pm, 0.7);
        const out = new Float32Array(n);
        for (let i = 0; i < n; i++) { const e = Math.pow(shape(i / SR), 1.7); out[i] = (air[i] * 1.6 + body[i] * 0.9) * e; }
        return { mono: out, pan: (t) => (t / p.length * 2 - 1) * 0.85, sync: peak * p.length };
      }
    },
    swoosh: {
      label: "Swoosh", group: "transition", len: 0.4, min: 0.15, max: 1.5, syncLabel: "loudest point",
      make(p, rand) {
        const n = Math.round(p.length * SR), peak = 0.34, bright = Math.pow(2, p.tone);
        const shape = (t) => { const x = t / p.length; return smooth(x < peak ? x / peak : (1 - x) / (1 - peak)); };
        const air = sweep(noise(n, rand), "bp", (t) => (900 + 6200 * Math.pow(shape(t), 1.2)) * p.pm * bright, 0.9);
        const out = new Float32Array(n);
        for (let i = 0; i < n; i++) out[i] = air[i] * Math.pow(shape(i / SR), 1.4) * 1.8;
        return { mono: out, pan: (t) => (1 - t / p.length * 2) * 0.7, sync: peak * p.length };
      }
    },
    riser: {
      label: "Riser", group: "transition", len: 2, min: 0.5, max: 8, syncLabel: "end",
      make(p, rand) {
        const n = Math.round(p.length * SR), bright = Math.pow(2, p.tone);
        const air = sweep(noise(n, rand), "bp", (t) => (220 * Math.pow(30, Math.pow(t / p.length, 1.6))) * p.pm * bright, 1.6);
        const out = new Float32Array(n);
        let ph1 = 0, ph2 = 0;
        const lp = biquad("lp");
        for (let i = 0; i < n; i++) {
          const x = i / n, f = 110 * Math.pow(8, Math.pow(x, 1.3)) * p.pm;
          ph1 = (ph1 + f / SR) % 1; ph2 = (ph2 + f * 1.007 / SR) % 1;
          if ((i & 15) === 0) lp.set((400 + 7000 * x * x) * bright, 0.9);
          const saw = lp.run((ph1 * 2 - 1) * 0.5 + (ph2 * 2 - 1) * 0.5);
          const e = Math.pow(x, 1.8) * (x > 0.985 ? (1 - x) / 0.015 : 1);
          out[i] = (air[i] * 1.5 + saw * 0.35) * e;
        }
        return { mono: out, pan: (t) => Math.sin(t * 5.5) * 0.25 * (t / p.length), sync: p.length };
      }
    },
    reverse: {
      label: "Reverse", group: "transition", len: 1.5, min: 0.4, max: 5, syncLabel: "end",
      make(p, rand) {
        // a cymbal-like crash (metallic square partials + bright noise) that decays … then played backwards
        const n = Math.round(p.length * SR), bright = Math.pow(2, p.tone);
        const parts = [205.3, 304.4, 369.6, 522.7, 540, 800].map((f) => f * 2.2 * p.pm);
        const ph = parts.map(() => rand());
        const hp = biquad("hp"); hp.set(5200 * bright, 0.7);
        const bp = biquad("bp"); bp.set(8000 * bright, 0.8);
        const out = new Float32Array(n);
        for (let i = 0; i < n; i++) {
          const t = i / SR;
          let m = 0;
          for (let k = 0; k < parts.length; k++) { ph[k] = (ph[k] + parts[k] / SR) % 1; m += ph[k] < 0.5 ? 1 : -1; }
          const e = Math.exp(-t * 4.2 / p.length) * Math.min(1, t / 0.002);
          out[i] = (hp.run(m / parts.length) * 0.8 + bp.run(rand() * 2 - 1) * 1.2) * e;
        }
        return { mono: out, pan: () => 0, sync: p.length, reverse: true };
      }
    },
    swipe: {
      label: "Swipe", group: "ui", len: 0.28, min: 0.1, max: 1, syncLabel: "loudest point",
      make(p, rand) {
        const n = Math.round(p.length * SR), bright = Math.pow(2, p.tone), peak = 0.22;
        const shape = (t) => { const x = t / p.length; return x < peak ? smooth(x / peak) : Math.pow(1 - (x - peak) / (1 - peak), 2.2); };
        const air = sweep(noise(n, rand), "bp", (t) => (5200 - 3800 * (t / p.length)) * p.pm * bright, 1.4);
        const out = new Float32Array(n);
        for (let i = 0; i < n; i++) out[i] = air[i] * shape(i / SR) * 2;
        return { mono: out, pan: (t) => 0.5 - (t / p.length), sync: peak * p.length };
      }
    },
    pop: {
      label: "Pop", group: "ui", len: 0.15, min: 0.06, max: 0.6, syncLabel: "start",
      make(p, rand) {
        const n = Math.round(p.length * SR);
        const out = new Float32Array(n);
        let ph = 0;
        const bp = biquad("bp"); bp.set(4200 * Math.pow(2, p.tone), 1.5);
        const dec = p.length * 0.22;
        for (let i = 0; i < n; i++) {
          const t = i / SR, f = (380 + 1100 * Math.exp(-t / 0.012)) * p.pm;
          ph = (ph + f / SR) % 1;
          const e = Math.min(1, t / 0.0008) * Math.exp(-t / dec);
          const tick = bp.run(rand() * 2 - 1) * Math.exp(-t / 0.0015);
          out[i] = Math.sin(ph * TAU) * e + tick * 0.6;
        }
        return { mono: out, pan: () => 0, sync: 0 };
      }
    },
    click: {
      label: "Click", group: "ui", len: 0.06, min: 0.02, max: 0.3, syncLabel: "start",
      make(p, rand) {
        const n = Math.round(p.length * SR), bright = Math.pow(2, p.tone);
        const bp = biquad("bp"); bp.set(3400 * bright * p.pm, 2.2);
        const out = new Float32Array(n);
        let ph = 0;
        const dec = Math.max(0.003, p.length * 0.08);
        for (let i = 0; i < n; i++) {
          const t = i / SR;
          ph = (ph + 2600 * p.pm / SR) % 1;
          out[i] = bp.run(rand() * 2 - 1) * Math.exp(-t / dec) * 1.4 + Math.sin(ph * TAU) * Math.exp(-t / 0.006) * 0.5;
        }
        return { mono: out, pan: () => 0, sync: 0 };
      }
    },
    typing: {
      label: "Typing", group: "ui", len: 2, min: 0.4, max: 10, syncLabel: "start",
      make(p, rand) {
        const n = Math.round(p.length * SR), bright = Math.pow(2, p.tone);
        const out = new Float32Array(n), panBuf = new Float32Array(n);
        let t = 0.02, keys = 0;
        while (t < p.length - 0.08) {
          const space = keys > 2 && rand() < 0.12;
          const f0 = (space ? 900 : 1800 + rand() * 1500) * bright * p.pm;
          const vol = 0.55 + rand() * 0.45, pan = (rand() * 2 - 1) * 0.35;
          const strike = (start, level, len, freq, thock) => {
            const bp = biquad("bp"); bp.set(freq, 1.6);
            let ph = 0;
            const i0 = Math.round(start * SR), m = Math.min(n - i0, Math.round(len * SR));
            for (let k = 0; k < m; k++) {
              const tt = k / SR;
              ph = (ph + thock / SR) % 1;
              const v = (bp.run(rand() * 2 - 1) * Math.exp(-tt / (space ? 0.016 : 0.007)) * 1.6 + Math.sin(ph * TAU) * Math.exp(-tt / 0.014) * 0.35) * level;
              out[i0 + k] += v; panBuf[i0 + k] = pan;
            }
          };
          strike(t, vol, 0.07, f0, (space ? 150 : 210 + rand() * 60) * p.pm);
          strike(t + 0.045 + rand() * 0.03, vol * 0.35, 0.03, f0 * 1.3, 0); // key release
          keys++;
          t += 0.075 + rand() * 0.11 + (rand() < 0.08 ? 0.22 : 0);
        }
        return { mono: out, pan: (tt) => panBuf[Math.min(n - 1, Math.round(tt * SR))], sync: 0 };
      }
    },
    ding: {
      label: "Ding", group: "ui", len: 1.6, min: 0.3, max: 5, syncLabel: "start",
      make(p, rand) {
        const n = Math.round(p.length * SR), base = 1320 * p.pm;
        const partials = [[1, 1, 1], [2.0, 0.32, 1.8], [2.76, 0.45, 2.4], [4.07, 0.18, 3.6], [5.4, 0.12 * Math.pow(2, p.tone), 5]];
        const out = new Float32Array(n);
        const ph = partials.map(() => rand());
        for (let i = 0; i < n; i++) {
          const t = i / SR, att = Math.min(1, t / 0.0015);
          let v = 0;
          for (let k = 0; k < partials.length; k++) {
            const [r, a, d] = partials[k];
            ph[k] = (ph[k] + base * r / SR) % 1;
            v += Math.sin(ph[k] * TAU) * a * Math.exp(-t * d * 4 / p.length);
          }
          out[i] = v * att;
        }
        return { mono: out, pan: () => 0, sync: 0, shimmer: true };
      }
    }
  };

  /* ------------------------------------------------------------ space */
  /** Small stereo room (Freeverb-style combs + all-passes). Returns [L, R] with the tail added. */
  function reverb(L, R, amount, tail) {
    const n = L.length + Math.round(tail * SR);
    const outL = new Float32Array(n), outR = new Float32Array(n);
    const scale = SR / 44100, combs = [1116, 1188, 1277, 1356, 1422, 1491], aps = [556, 441, 341];
    const fb = 0.72 + 0.22 * amount, damp = 0.28, wet = 0.5 * amount, pre = Math.round(0.012 * SR);
    const chan = (src, out, spread) => {
      const cs = combs.map((d) => ({ buf: new Float32Array(Math.round((d + spread) * scale)), i: 0, f: 0 }));
      const as = aps.map((d) => ({ buf: new Float32Array(Math.round((d + spread) * scale)), i: 0 }));
      for (let k = 0; k < n; k++) {
        const x = k - pre >= 0 && k - pre < src.length ? src[k - pre] * 0.18 : 0;
        let y = 0;
        for (const c of cs) {
          const o = c.buf[c.i];
          c.f = o * (1 - damp) + c.f * damp;
          c.buf[c.i] = x + c.f * fb;
          c.i = (c.i + 1) % c.buf.length;
          y += o;
        }
        for (const a of as) {
          const o = a.buf[a.i];
          a.buf[a.i] = y + o * 0.5;
          a.i = (a.i + 1) % a.buf.length;
          y = o - y * 0.5;
        }
        out[k] = (k < src.length ? src[k] : 0) + y * wet;
      }
    };
    chan(L, outL, 0); chan(R, outR, 23);
    return [outL, outR];
  }

  /* ------------------------------------------------------------ render */
  /**
   * opts: { type, length (s), pitch (semitones), tone (-1 dark … 1 bright), reverb (0…1), width (0…1), seed }
   * → { L, R, sampleRate, duration, sync }  (peak at -1 dBFS)
   */
  function render(opts) {
    const def = SOUNDS[opts.type];
    if (!def) throw new Error("Unknown sound: " + opts.type);
    const p = {
      length: clamp(+opts.length || def.len, def.min, def.max),
      pm: Math.pow(2, clamp(+opts.pitch || 0, -24, 24) / 12),
      tone: clamp(+opts.tone || 0, -1, 1),
      reverb: clamp(+opts.reverb || 0, 0, 1),
      width: opts.width == null ? 1 : clamp(+opts.width, 0, 1)
    };
    const rand = rng((opts.seed >>> 0) || 1);
    const s = def.make(p, rand);
    const n = s.mono.length;
    // the dry sound always ends softly (a bell or pop cut mid-ring would click, also inside the reverb)
    const fd = Math.min(Math.round(0.015 * SR), Math.floor(n / 8));
    for (let i = 0; i < fd; i++) s.mono[n - 1 - i] *= i / fd;
    let L = new Float32Array(n), R = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const pan = clamp((s.pan ? s.pan(i / SR) : 0) * p.width, -1, 1), a = (pan + 1) * Math.PI / 4;
      L[i] = s.mono[i] * Math.cos(a) * Math.SQRT2;
      R[i] = s.mono[i] * Math.sin(a) * Math.SQRT2;
    }
    if (s.shimmer) { // tiny stereo detune for bells
      const d = Math.round(0.00035 * SR);
      for (let i = n - 1; i >= d; i--) R[i] = R[i] * 0.7 + R[i - d] * 0.3;
    }
    let sync = s.sync;
    const tail = p.reverb > 0 ? 0.25 + p.reverb * 1.6 : 0;
    if (tail) [L, R] = reverb(L, R, p.reverb, tail);
    if (s.reverse) { L.reverse(); R.reverse(); sync = L.length / SR; }
    // DC / rumble out, then gentle fades so nothing clicks
    for (const ch of [L, R]) {
      const hp = biquad("hp"); hp.set(28, 0.7);
      for (let i = 0; i < ch.length; i++) ch[i] = hp.run(ch[i]);
    }
    const fin = Math.round(0.0006 * SR), fout = Math.round(0.008 * SR), m = L.length;
    for (let i = 0; i < Math.min(fin, m); i++) { const g = i / fin; L[i] *= g; R[i] *= g; }
    for (let i = 0; i < Math.min(fout, m); i++) { const g = i / fout; L[m - 1 - i] *= g; R[m - 1 - i] *= g; }
    let peak = 0;
    for (let i = 0; i < m; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
    const gain = peak > 0 ? 0.891 / peak : 0; // -1 dBFS
    for (let i = 0; i < m; i++) { L[i] *= gain; R[i] *= gain; }
    return { L, R, sampleRate: SR, duration: m / SR, sync: Math.round(sync * 1000) / 1000 };
  }

  /** 24-bit stereo PCM WAV. */
  function wav(r) {
    const n = r.L.length, bytes = n * 6, buf = new ArrayBuffer(44 + bytes), v = new DataView(buf);
    const s = (o, str) => { for (let i = 0; i < str.length; i++) v.setUint8(o + i, str.charCodeAt(i)); };
    s(0, "RIFF"); v.setUint32(4, 36 + bytes, true); s(8, "WAVE"); s(12, "fmt "); v.setUint32(16, 16, true);
    v.setUint16(20, 1, true); v.setUint16(22, 2, true); v.setUint32(24, r.sampleRate, true); v.setUint32(28, r.sampleRate * 6, true);
    v.setUint16(32, 6, true); v.setUint16(34, 24, true); s(36, "data"); v.setUint32(40, bytes, true);
    let o = 44;
    for (let i = 0; i < n; i++) {
      for (const ch of [r.L, r.R]) {
        const x = Math.round(clamp(ch[i], -1, 1) * 8388607);
        v.setUint8(o, x & 255); v.setUint8(o + 1, (x >> 8) & 255); v.setUint8(o + 2, (x >> 16) & 255);
        o += 3;
      }
    }
    return new Uint8Array(buf);
  }

  /** Min/max per column, for drawing the waveform. */
  function peaks(r, cols) {
    const n = r.L.length, out = new Float32Array(cols * 2);
    for (let c = 0; c < cols; c++) {
      const a = Math.floor(c * n / cols), b = Math.max(a + 1, Math.floor((c + 1) * n / cols));
      let lo = 0, hi = 0;
      for (let i = a; i < b && i < n; i++) { const x = (r.L[i] + r.R[i]) / 2; if (x < lo) lo = x; if (x > hi) hi = x; }
      out[c * 2] = lo; out[c * 2 + 1] = hi;
    }
    return out;
  }

  const api = { SR, SOUNDS, render, wav, peaks, rng };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root && root.DPtoolkit) root.DPtoolkit.sfxCore = api;
})(typeof window !== "undefined" ? window : null);
