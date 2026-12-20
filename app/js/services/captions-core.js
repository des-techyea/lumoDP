/* DPtoolkit — Auto Captions core: whisper.cpp output → words → caption blocks, plus the editing helpers
   (keep real word timestamps when a caption is corrected, split, merge, re-split).
   Pure JavaScript, no DOM and no Node APIs, so it runs in the panel and in tests. */
(function (root) {
  "use strict";

  const SR = 16000;

  /* ------------------------------------------------------------ whisper JSON → words */
  const SPECIAL = /^\s*\[_[A-Z]+_?[^\]]*\]\s*$|^\s*<\|[^|]*\|>\s*$/;
  // whole-word annotations Whisper sometimes writes for non-speech: [Music], (applause), *laughs*, ♪
  const NON_SPEECH = /^[\[(*♪].*[\])*♪]$|^♪+$/;

  const PUNCT_ONLY = /^\s*[.,!?;:%)\]}"”’'…]+$/;

  /** Rough time a word takes to say (s), from its letters. Errs on the long side: a caption a moment early reads as in sync, a late one doesn't. */
  function spokenLength(text) {
    const s = String(text), n = (s.match(/\p{L}/gu) || []).length + 3 * (s.match(/\p{N}/gu) || []).length; // a digit is said as a whole word
    return Math.min(1.1, Math.max(0.2, 0.1 + 0.06 * n));
  }

  /**
   * Turn whisper-cli --output-json-full into words [{ text, start, end, p, d0, d1 }], times in seconds + offset.
   * Timing comes from the DTW alignment (-dtw). whisper.cpp stores on each token the moment the alignment
   * moves on to the next token, so t_dtw marks the END of a token, not its start (taking it as the start
   * made every caption late: 0.3 s on average, up to 0.7 s on long words). A word therefore starts where
   * the previous one ended (continuous speech) or, after a pause, about its own length before its DTW
   * time; refineWords() then puts it exactly where the voice comes in. d0/d1: DTW time of the word's
   * first and last token. Without DTW times (old builds) the token timestamps are used as they are.
   */
  function parseWhisper(json, offset) {
    const off = offset || 0;
    const words = [];
    const segs = (json && json.transcription) || [];
    for (const seg of segs) {
      const segFrom = seg.offsets ? seg.offsets.from / 1000 : 0, segTo = seg.offsets ? seg.offsets.to / 1000 : segFrom;
      const toks = (seg.tokens || []).filter((t) => t && typeof t.text === "string" && !SPECIAL.test(t.text) && t.text !== "");
      let cur = null;
      const flush = () => { if (cur && cur.text.trim()) words.push(cur); cur = null; };
      for (const t of toks) {
        const from = t.offsets ? t.offsets.from / 1000 : segFrom, to = t.offsets ? t.offsets.to / 1000 : segTo;
        const dtw = typeof t.t_dtw === "number" && t.t_dtw >= 0 ? t.t_dtw / 100 : null;
        const startsWord = /^\s/.test(t.text) || !cur;
        const piece = t.text;
        const punct = PUNCT_ONLY.test(piece);
        const attachPunct = !startsWord || (punct && cur);
        if (!attachPunct) {
          flush();
          cur = { text: piece.replace(/^\s+/, ""), start: from, end: to, p: typeof t.p === "number" ? t.p : 1, n: 1, d0: punct ? null : dtw, d1: punct ? null : dtw };
        } else {
          cur.text += piece.replace(/^\s+/, "");
          cur.end = Math.max(cur.end, to);
          if (!punct && dtw != null) { if (cur.d0 == null) cur.d0 = dtw; cur.d1 = dtw; } // punctuation is aligned into the pause after the word
          if (typeof t.p === "number") { cur.p = Math.min(cur.p, t.p); }
          cur.n++;
        }
      }
      flush();
      // Older whisper.cpp builds can split multi-byte characters across tokens (shows as U+FFFD).
      // The segment text is always intact, so take the spelling from there when the word count matches.
      if (typeof seg.text === "string") {
        const segWords = seg.text.trim().split(/\s+/).filter(Boolean);
        const mine = words.slice(words.length - countSince(words, segFrom));
        if (mine.some((w) => w.text.indexOf("�") >= 0) && segWords.length === mine.length) mine.forEach((w, i) => { w.text = segWords[i]; });
      }
    }
    const out = words.filter((w) => !NON_SPEECH.test(w.text.trim()));
    // DTW timing (see above). The DTW time sits about 70% into a word, so in continuous speech the next
    // word starts a little after the previous word's DTW time; after a pause, about its length before its own.
    for (let i = 0; i < out.length; i++) {
      const w = out[i];
      if (w.d1 == null) continue;
      if (w.d0 == null) w.d0 = w.d1;
      const prev = i ? out[i - 1] : null;
      let s = w.d1 - spokenLength(w.text);
      if (prev && prev.d1 != null) { const b = prev.d1 + Math.min(0.15, 0.25 * Math.max(0, w.d1 - prev.d1)); if (b > s) s = b; }
      if (s > w.d0 - 0.04) s = w.d0 - 0.04;
      w.start = Math.max(0, s);
      w.end = w.d1 + Math.min(0.35, Math.max(0.06, 0.4 * (w.d1 - w.start)));
    }
    // timing clean-up: monotonic starts, end ≥ start, ends don't run past the next start
    for (let i = 0; i < out.length; i++) {
      const w = out[i];
      if (i && w.start < out[i - 1].start) w.start = out[i - 1].start;
      if (w.end < w.start + 0.05) w.end = w.start + 0.05;
    }
    for (let i = 0; i < out.length - 1; i++) if (out[i].end > out[i + 1].start) out[i].end = Math.max(out[i].start + 0.05, out[i + 1].start);
    return out.map((w) => {
      const o = { text: w.text.trim(), start: round(w.start + off), end: round(w.end + off), p: round(w.p) };
      if (w.d1 != null) { o.d0 = round(w.d0 + off); o.d1 = round(w.d1 + off); }
      return o;
    });
  }
  function countSince(words, t) { let n = 0; for (let i = words.length - 1; i >= 0 && words[i].start >= t - 0.5; i--) n++; return n; }
  function round(x) { return Math.round(x * 1000) / 1000; }

  /* ------------------------------------------------------------ words → the voice in the audio */
  const HOP = 0.01; // analysis step: 10 ms

  /**
   * Loudness of the audio in 10 ms frames (dB): `speech` = the voice band (about 150 Hz to 4 kHz, so hum,
   * rumble and kick drums count little), `full` = everything above 150 Hz (also the hiss of s, f, sh, th).
   */
  function frameLevels(audio, sr) {
    const rate = sr || SR, hop = Math.max(1, Math.round(rate * HOP)), n = Math.floor(audio.length / hop);
    const aHP = Math.exp(-2 * Math.PI * 150 / rate), aLP = Math.exp(-2 * Math.PI * 4000 / rate);
    let px = 0, hp = 0, lp = 0;
    const speech = new Float32Array(n), full = new Float32Array(n);
    for (let f = 0; f < n; f++) {
      let e = 0, ef = 0;
      for (let i = f * hop, end = i + hop; i < end; i++) {
        const x = audio[i];
        hp = aHP * (hp + x - px); px = x;
        lp = (1 - aLP) * hp + aLP * lp;
        e += lp * lp; ef += hp * hp;
      }
      speech[f] = 10 * Math.log10(e / hop + 1e-12);
      full[f] = 10 * Math.log10(ef / hop + 1e-12);
    }
    // 20 ms smoothing
    const smooth = (d) => { const o = new Float32Array(n); for (let f = 0; f < n; f++) o[f] = f + 1 < n ? 10 * Math.log10((Math.pow(10, d[f] / 10) + Math.pow(10, d[f + 1] / 10)) / 2) : d[f]; return o; };
    return { n, speech: smooth(speech), full: smooth(full) };
  }
  function percentile(d, q) { const s = Array.from(d).sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.floor(q * (s.length - 1))))]; }

  /** Speech regions from frame levels: [[startFrame, endFrame), ...] or null when there is too little contrast. */
  function regionsOf(lv) {
    const n = lv.n, sm = lv.speech;
    if (n < 10) return null;
    const floor = Math.max(percentile(sm, 0.1), -100), peak = percentile(sm, 0.98);
    if (peak - floor < 15) return null;
    const thr = floor + Math.max(10, 0.25 * (peak - floor));
    // bridge gaps shorter than 60 ms, drop bursts shorter than 40 ms
    const runs = [];
    for (let f = 0; f < n;) {
      if (!(sm[f] > thr)) { f++; continue; }
      let g = f; while (g < n && sm[g] > thr) g++;
      runs.push([f, g]); f = g;
    }
    const merged = [];
    for (const r of runs) {
      const last = merged[merged.length - 1];
      if (last && r[0] - last[1] < 6) last[1] = r[1]; else merged.push(r.slice());
    }
    return merged.filter((r) => r[1] - r[0] >= 4);
  }

  /**
   * Where someone is speaking in `audio` (mono floats): [[start, end], ...] in seconds from the start of
   * the buffer, or null when the audio has too little contrast to tell (e.g. loud music all the way).
   */
  function voiceRegions(audio, sr) {
    const r = regionsOf(frameLevels(audio, sr));
    return r ? r.map((x) => [x[0] * HOP, x[1] * HOP]) : null;
  }

  /**
   * Put each word on the voice. words: from parseWhisper (absolute times), audio: the very audio that was
   * transcribed, starting at time t0. A word that follows a pause starts exactly where the voice comes back
   * in (including a soft s, f or h); inside continuous speech the DTW timing stays. Never moves a word far
   * (music or noise before the speech can't drag a caption early), never past the moment the word is
   * surely being said, and keeps the order of the words. Returns new words { text, start, end, p }.
   */
  function refineWords(words, audio, t0, sr) {
    const off = t0 || 0;
    const out = words.map((w) => Object.assign({}, w));
    const lv = audio && audio.length ? frameLevels(audio, sr) : null;
    const regs = lv ? regionsOf(lv) : null;
    if (regs && regs.length) {
      const R = regs.map((r) => [r[0] * HOP + off, r[1] * HOP + off]);
      const fullThr = Math.max(percentile(lv.full, 0.1), -100) + 8;
      const frameOf = (t) => Math.round((t - off) / HOP);
      const at = (t, slack) => { // region containing t, else the nearest one within `slack`
        let best = -1, bestD = slack;
        for (let k = 0; k < R.length; k++) {
          if (t >= R[k][0] && t <= R[k][1]) return k;
          const d = t < R[k][0] ? R[k][0] - t : t - R[k][1];
          if (d < bestD) { best = k; bestD = d; }
        }
        return best;
      };
      for (let i = 0; i < out.length; i++) {
        const w = out[i], prev = i ? words[i - 1] : null;
        const last = w.d1 != null ? w.d1 : w.end, first = w.d0 != null ? w.d0 : (w.start + w.end) / 2;
        // the word starts after the end of the previous word, before the moment it is surely being said
        const lo = Math.max(prev ? (prev.d1 != null ? prev.d1 : prev.end) : -Infinity, last - (spokenLength(w.text) * 1.6 + 0.1));
        const hi = first - 0.03, est = w.start;
        let k = -1;
        for (let j = 0; j < R.length; j++) if (est >= R[j][0] && est < R[j][1]) { k = j; break; }
        let pause = k < 0;
        if (k >= 0 && R[k][0] < lo - 0.02) {                   // the estimate is inside the previous word's voice:
          if (R[k][1] - est < 0.06) pause = true;               //   at its very end = the pause comes right after
          k = -1;                                               //   else continuous speech: keep the DTW timing
        }
        if (pause) for (let j = 0; j < R.length; j++) if (R[j][0] > est) { k = R[j][0] <= hi ? j : -1; break; } // the word starts where the voice comes back in
        if (k >= 0) {
          // a stop consonant can split one word in two bursts: step back over short gaps, never into the previous word
          while (k > 0 && R[k][0] - R[k - 1][1] < 0.12 && R[k - 1][0] >= lo - 0.02) k--;
          let f = frameOf(R[k][0]);
          // a soft onset (s, f, h, th) is quieter in the voice band but audible above it
          const fMin = Math.max(0, frameOf(Math.max(lo, R[k][0] - 0.15)));
          while (f - 1 >= fMin && (lv.full[f - 1] > fullThr || (f - 2 >= fMin && lv.full[f - 2] > fullThr))) f--;
          w.start = f * HOP + off;
        }
        // the word ends where its voice stops, when that is just after its last DTW time
        const re = at(last - 0.03, 0.08);
        if (re >= 0 && R[re][1] >= last - 0.05 && R[re][1] <= last + 0.5) w.end = R[re][1];
      }
    }
    for (let i = 0; i < out.length; i++) {
      const w = out[i];
      if (i && w.start < out[i - 1].start + 0.02) w.start = out[i - 1].start + 0.02;
      if (w.end < w.start + 0.05) w.end = w.start + 0.05;
    }
    for (let i = 0; i < out.length - 1; i++) if (out[i].end > out[i + 1].start) out[i].end = Math.max(out[i].start + 0.05, out[i + 1].start);
    return out.map((w) => ({ text: w.text, start: round(w.start), end: round(w.end), p: w.p }));
  }

  /* ------------------------------------------------------------ words → caption blocks */
  const SENTENCE_END = /[.!?…]["”’)]*$/;
  const CLAUSE_END = /[,;:–—]["”’)]*$/;

  /** Rough width of a text in "characters", so wide letters count a bit more. */
  function textWidth(s) { let w = 0; for (const c of s) w += /[MW@]/.test(c) ? 1.35 : /[A-Z0-9mw]/.test(c) ? 1.1 : /[iljtf.,:;'!| ]/.test(c) ? 0.55 : 1; return w; }

  /**
   * Split words into lines: at most maxLines lines of at most maxChars (approx.) each, balanced.
   * Returns array of word arrays, or null if it doesn't fit.
   */
  function layoutLines(words, maxLines, maxChars) {
    const texts = words.map((w) => w.text);
    const total = textWidth(texts.join(" "));
    if (maxLines <= 1 || total <= maxChars) return total <= maxChars || words.length === 1 ? [words.slice()] : null;
    // two lines: choose the break that keeps both lines within maxChars and closest in width (top line may be a bit shorter)
    let best = null;
    for (let k = 1; k < words.length; k++) {
      const a = textWidth(texts.slice(0, k).join(" ")), b = textWidth(texts.slice(k).join(" "));
      if (a > maxChars || b > maxChars) continue;
      const score = Math.abs(a - b) + (a > b ? 0.5 : 0);
      if (!best || score < best.score) best = { k, score };
    }
    if (!best) return null;
    return [words.slice(0, best.k), words.slice(best.k)];
  }

  /**
   * Group words into captions. opts: { maxWords (1..), maxLines (1|2), maxChars (per line), pause (s) }
   * Returns [{ words: [...] }]. Breaks at sentence ends, pauses and when a block is full.
   */
  function buildCaptions(words, opts) {
    const o = Object.assign({ maxWords: 6, maxLines: 2, maxChars: 32, pause: 0.7 }, opts || {});
    const caps = [];
    let cur = [];
    const fits = (ws) => ws.length <= o.maxWords && !!layoutLines(ws, o.maxLines, o.maxChars);
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      if (cur.length) {
        const prev = cur[cur.length - 1];
        const gap = w.start - prev.end;
        if (gap >= o.pause || !fits(cur.concat([w]))) { caps.push(cur); cur = []; }
        else if (SENTENCE_END.test(prev.text) && cur.length >= Math.min(2, o.maxWords)) { caps.push(cur); cur = []; }
        else if (CLAUSE_END.test(prev.text) && cur.length >= Math.ceil(o.maxWords * 0.6)) { caps.push(cur); cur = []; }
      }
      cur.push(w);
    }
    if (cur.length) caps.push(cur);
    // avoid a lonely last word when it fits on the previous block
    for (let i = caps.length - 1; i > 0; i--) {
      if (caps[i].length === 1 && caps[i][0].start - caps[i - 1][caps[i - 1].length - 1].end < o.pause && !SENTENCE_END.test(caps[i - 1][caps[i - 1].length - 1].text)) {
        const merged = caps[i - 1].concat(caps[i]);
        if (fits(merged)) { caps[i - 1] = merged; caps.splice(i, 1); }
      }
    }
    return caps.map((ws) => ({ words: ws.map((w) => Object.assign({}, w)) }));
  }

  /** Every caption's display data: text with line breaks, start/end, words with their line. */
  function finalize(caps, opts) {
    const o = Object.assign({ maxLines: 2, maxChars: 32, minDur: 0.4, hold: 0.25 }, opts || {});
    const out = [];
    for (let i = 0; i < caps.length; i++) {
      const ws = caps[i].words;
      if (!ws.length) continue;
      const lines = layoutLines(ws, o.maxLines, o.maxChars) || layoutLines(ws, 2, Infinity) || [ws];
      const text = lines.map((l) => l.map((w) => w.text).join(" ")).join("\r");
      const next = caps[i + 1] && caps[i + 1].words.length ? caps[i + 1].words[0].start : Infinity;
      const start = ws[0].start;
      let end = Math.max(ws[ws.length - 1].end + o.hold, start + o.minDur);
      if (end > next) end = Math.max(next, Math.min(ws[ws.length - 1].end, next));
      if (end <= start) end = start + 0.05;
      out.push({ start: round(start), end: round(end), text, lines: lines.length, words: ws.map((w) => ({ text: w.text, start: round(w.start), end: round(w.end) })) });
    }
    return out;
  }

  /* ------------------------------------------------------------ editing */
  const norm = (s) => String(s).toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^\p{L}\p{N}]+/gu, "");

  /**
   * The user retyped a caption. Keep the real timing: unchanged words keep theirs, a corrected word
   * takes the time of the word it replaced, inserted words share the time of their neighbours.
   */
  function alignEdit(oldWords, newText) {
    const nw = String(newText).replace(/[\r\n]+/g, " ").trim().split(/\s+/).filter(Boolean);
    if (!nw.length) return [];
    if (!oldWords.length) return nw.map((t) => ({ text: t, start: 0, end: 0.3 }));
    const a = oldWords.map((w) => norm(w.text)), b = nw.map(norm);
    // LCS table
    const n = a.length, m = b.length, L = [];
    for (let i = 0; i <= n; i++) L.push(new Array(m + 1).fill(0));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = a[i] && a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    const pairs = [];
    for (let i = 0, j = 0; i < n && j < m;) {
      if (a[i] && a[i] === b[j]) { pairs.push([i, j]); i++; j++; }
      else if (L[i + 1][j] >= L[i][j + 1]) i++; else j++;
    }
    pairs.push([n, m]);
    const out = new Array(m);
    let pi = 0, pj = 0;
    for (const [i, j] of pairs) {
      // unmatched runs: old[pi..i) and new[pj..j)
      const ro = oldWords.slice(pi, i), rn = nw.slice(pj, j);
      if (rn.length) {
        if (ro.length === rn.length) rn.forEach((t, k) => { out[pj + k] = { text: t, start: ro[k].start, end: ro[k].end }; });
        else {
          const prevEnd = pi > 0 ? oldWords[pi - 1].end : oldWords[0].start;
          const t0 = ro.length ? ro[0].start : prevEnd;
          const t1 = ro.length ? ro[ro.length - 1].end : (i < n ? oldWords[i].start : prevEnd);
          let span = Math.max(0, t1 - t0);
          if (span < 0.05 * rn.length) span = 0.15 * rn.length; // inserted where there was no time: give each word a short slot
          const lens = rn.map((t) => Math.max(1, t.length)), tot = lens.reduce((x, y) => x + y, 0);
          let acc = t0;
          rn.forEach((t, k) => { const d = span * lens[k] / tot; out[pj + k] = { text: t, start: round(acc), end: round(acc + d) }; acc += d; });
        }
      }
      if (i < n && j < m) out[j] = { text: nw[j], start: oldWords[i].start, end: oldWords[i].end };
      pi = i + 1; pj = j + 1;
    }
    // zero-length inserted words at the edges get a tiny slot so the highlight still shows them
    for (let k = 0; k < out.length; k++) if (out[k].end - out[k].start < 0.02) out[k].end = out[k].start + 0.02;
    for (let k = 1; k < out.length; k++) if (out[k].start < out[k - 1].start) out[k].start = out[k - 1].start;
    return out;
  }

  /** Split caption caps[i] before word k (k in 1..len-1). Returns a new array. */
  function splitAt(caps, i, k) {
    const ws = caps[i].words;
    if (k <= 0 || k >= ws.length) return caps;
    const c = caps.slice();
    c.splice(i, 1, { words: ws.slice(0, k) }, { words: ws.slice(k) });
    return c;
  }
  /** Which word a character position in the caption text falls on (for "split here"). */
  function wordAtChar(words, pos) {
    let acc = 0;
    for (let k = 0; k < words.length; k++) {
      const end = acc + words[k].text.length;
      if (pos <= end) return pos - acc > words[k].text.length / 2 ? k + 1 : k;
      acc = end + 1;
    }
    return words.length;
  }
  function mergeNext(caps, i) {
    if (i < 0 || i >= caps.length - 1) return caps;
    const c = caps.slice();
    c.splice(i, 2, { words: caps[i].words.concat(caps[i + 1].words) });
    return c;
  }
  function allWords(caps) { const out = []; for (const c of caps) for (const w of c.words) out.push(w); return out; }

  /** Lines a caption is allowed: from font size (fraction of comp height) and comp width. */
  function maxCharsFor(compWidth, fontPx) { return Math.max(8, Math.floor((compWidth * 0.86) / Math.max(1, fontPx * 0.56))); }

  /* ------------------------------------------------------------ comp audio */
  /**
   * Build the audio of one span of the comp (as it sounds: trims, offsets, stretch, time remap).
   * pieces: [{ src: Float32Array (16 kHz mono of the source from srcStart), srcStart, map, active: [[t0,t1]] }]
   * map: { type: "lin", a, b } (source = a·t + b) or { type: "knots", t0, dt, v: [...] } (sampled).
   */
  function mapAt(map, t) {
    if (map.type === "lin") return map.a * t + map.b;
    const x = (t - map.t0) / map.dt, n = map.v.length;
    if (x <= 0) return map.v[0];
    if (x >= n - 1) return map.v[n - 1];
    const i = Math.floor(x), f = x - i;
    return map.v[i] + (map.v[i + 1] - map.v[i]) * f;
  }
  function renderSpan(pieces, t0, t1, sr) {
    const rate = sr || SR, len = Math.max(0, Math.round((t1 - t0) * rate));
    const out = new Float32Array(len);
    for (const p of pieces) {
      if (!p.src || !p.src.length) continue;
      for (const r of p.active) {
        const a = Math.max(r[0], t0), b = Math.min(r[1], t1);
        if (b <= a) continue;
        const i0 = Math.round((a - t0) * rate), i1 = Math.min(len, Math.round((b - t0) * rate));
        for (let i = i0; i < i1; i++) {
          const st = mapAt(p.map, t0 + i / rate);
          const x = (st - p.srcStart) * rate;
          if (x < 0 || x >= p.src.length - 1) continue;
          const k = Math.floor(x), f = x - k;
          out[i] += p.src[k] + (p.src[k + 1] - p.src[k]) * f;
        }
      }
    }
    let peak = 0;
    for (let i = 0; i < len; i++) { const v = Math.abs(out[i]); if (v > peak) peak = v; }
    if (peak > 1) for (let i = 0; i < len; i++) out[i] /= peak;
    return out;
  }
  /** Union of all active ranges, merged when the gap is shorter than `join` seconds. */
  function spans(pieces, join, pad, limit) {
    const rs = [];
    for (const p of pieces) for (const r of p.active) if (r[1] > r[0]) rs.push([r[0], r[1]]);
    rs.sort((x, y) => x[0] - y[0]);
    const out = [];
    for (const r of rs) {
      const last = out[out.length - 1];
      if (last && r[0] - last[1] < (join == null ? 1 : join)) last[1] = Math.max(last[1], r[1]);
      else out.push(r.slice());
    }
    const pd = pad || 0;
    return out.map((r) => [Math.max(0, r[0] - pd), limit ? Math.min(limit, r[1] + pd) : r[1] + pd]);
  }
  /** Source-time range a piece needs (to decode only that part of the file). */
  function sourceRange(p) {
    let lo = Infinity, hi = -Infinity;
    for (const r of p.active) {
      if (p.map.type === "lin") { const x = mapAt(p.map, r[0]), y = mapAt(p.map, r[1]); lo = Math.min(lo, x, y); hi = Math.max(hi, x, y); }
      else for (let t = r[0]; t <= r[1] + 1e-9; t += p.map.dt / 2) { const s = mapAt(p.map, t); if (s < lo) lo = s; if (s > hi) hi = s; }
    }
    return lo === Infinity ? null : [Math.max(0, lo), Math.max(0, hi)];
  }
  function rms(buf) { let s = 0; for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i]; return buf.length ? Math.sqrt(s / buf.length) : 0; }
  /** 16-bit PCM WAV, mono. */
  function wav(samples, sr) {
    const rate = sr || SR, n = samples.length, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
    const s = (o, str) => { for (let i = 0; i < str.length; i++) v.setUint8(o + i, str.charCodeAt(i)); };
    s(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); s(8, "WAVE"); s(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); s(36, "data"); v.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) { const x = Math.max(-1, Math.min(1, samples[i])); v.setInt16(44 + i * 2, x < 0 ? x * 32768 : x * 32767, true); }
    return new Uint8Array(buf);
  }

  const api = { SR, parseWhisper, voiceRegions, refineWords, spokenLength, buildCaptions, finalize, layoutLines, alignEdit, splitAt, mergeNext, wordAtChar, allWords, maxCharsFor, mapAt, renderSpan, spans, sourceRange, rms, wav, textWidth };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root && root.DPtoolkit) root.DPtoolkit.captionsCore = api;
})(typeof window !== "undefined" ? window : null);
