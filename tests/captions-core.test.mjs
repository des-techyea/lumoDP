// Auto Captions core: whisper.cpp JSON → words → captions, editing with real word timestamps, comp audio maths.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const C = require("../app/js/services/captions-core.js");

// shaped exactly like whisper-cli --output-json-full (tokens with offsets in ms and DTW times in 10 ms).
// As in the real whisper.cpp, t_dtw marks where the alignment leaves a token: about 70% into the word, not its start.
function tok(text, from, to, dtw, p = 0.9) { return { text, timestamps: { from: "", to: "" }, offsets: { from, to }, id: 1, p, t_dtw: dtw == null ? -1 : dtw }; }
const JSON1 = {
  result: { language: "nl" },
  transcription: [
    { offsets: { from: 0, to: 4200 }, text: " Hallo allemaal, welkom terug. Vandaag gaan we editen.",
      // spoken: Hallo 0.12-0.42, allemaal 0.44-0.90, welkom 1.00-1.35, terug 1.36-1.70 | pause | Vandaag 2.60-3.00, gaan 3.01-3.20, we 3.21-3.30, editen 3.31-3.80
      tokens: [tok("[_BEG_]", 0, 0), tok(" Hall", 120, 300, 30), tok("o", 300, 420, 33), tok(" allemaal", 440, 900, 76), tok(",", 900, 920, 95),
        tok(" welkom", 1000, 1350, 125), tok(" terug", 1360, 1700, 160), tok(".", 1700, 1720, 180), tok(" Vandaag", 2600, 3000, 288), tok(" gaan", 3010, 3200, 315),
        tok(" we", 3210, 3300, 328), tok(" edit", 3310, 3600, 352), tok("en", 3600, 3800, 366), tok(".", 3800, 3820, 390), tok("[_TT_210]", 4200, 4200)] },
    { offsets: { from: 5000, to: 6000 }, text: " [Muziek]", tokens: [tok(" [", 5000, 5100), tok("Muziek", 5100, 5600), tok("]", 5600, 5700)] }
  ]
};

test("whisper tokens become words: punctuation attached, non-speech dropped, and words start BEFORE their DTW time", () => {
  const w = C.parseWhisper(JSON1, 10);
  assert.deepEqual(w.map((x) => x.text), ["Hallo", "allemaal,", "welkom", "terug.", "Vandaag", "gaan", "we", "editen."]);
  assert.deepEqual([w[0].d0, w[0].d1, w[7].d0, w[7].d1], [10.3, 10.33, 13.52, 13.66], "DTW of the first and last token, plus the span offset");
  for (const x of w) { assert.ok(x.start < x.d0, `${x.text} starts before its DTW time`); assert.ok(x.end >= x.d1 - 1e-9 || x.end === w[w.indexOf(x) + 1].start); }
  // continuous speech: a word starts a little after the previous word's DTW time
  assert.ok(w[1].start > w[0].d1 && w[1].start <= w[0].d1 + 0.15 + 1e-9);
  // after the pause: about its spoken length before its own DTW time, not at the end of "terug."
  assert.ok(Math.abs(w[4].start - (w[4].d1 - C.spokenLength("Vandaag"))) < 1e-9);
  assert.ok(Math.abs(w[4].start - 12.6) < 0.25, "close to where Vandaag is spoken (12.6)");
  for (let i = 1; i < w.length; i++) assert.ok(w[i].start >= w[i - 1].start && w[i - 1].end <= w[i].start + 1e-9);
});

test("old whisper builds without DTW: the token times are used as they are", () => {
  const j = { transcription: [{ offsets: { from: 0, to: 2000 }, text: " Hoi daar", tokens: [tok(" Hoi", 200, 500), tok(" daar", 600, 1000)] }] };
  const w = C.parseWhisper(j, 1);
  assert.deepEqual(w.map((x) => [x.text, x.start, x.end]), [["Hoi", 1.2, 1.5], ["daar", 1.6, 2]]);
  assert.equal(w[0].d0, undefined);
});

/* ------------------------------------------------------------ on the voice */
// 16 kHz test audio: voiced bursts (harmonics 150 Hz - 3 kHz) and a soft "s" (hiss 4-7 kHz) at exactly known times
function voice(len, bursts, hiss = []) {
  const sr = 16000, a = new Float32Array(Math.round(len * sr));
  let seed = 3; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 * 2 - 1; };
  for (const [t0, t1] of bursts) for (let i = Math.round(t0 * sr); i < Math.round(t1 * sr); i++) {
    const t = i / sr, env = Math.min(1, (t - t0) / 0.01, (t1 - t) / 0.01);
    let v = 0; for (let h = 1; h <= 15; h++) v += Math.sin(2 * Math.PI * 180 * h * t + h) / h;
    a[i] += 0.3 * env * v;
  }
  let lp = 0;
  for (const [t0, t1] of hiss) for (let i = Math.round(t0 * sr); i < Math.round(t1 * sr); i++) { const x = rnd(); const hp = x - lp; lp = x; a[i] += 0.05 * hp; }
  return a;
}
function dtwWords(list) { // [text, firstTokenDtw, lastTokenDtw] → whisper JSON → parseWhisper
  const tokens = list.map(([text, d0, d1]) => [tok(" " + text, 0, 0, Math.round(d0 * 100))].concat(d1 !== d0 ? [tok("x", 0, 0, Math.round(d1 * 100))] : [])).flat();
  return C.parseWhisper({ transcription: [{ offsets: { from: 0, to: 0 }, text: "", tokens }] }, 0);
}

test("refineWords: after a pause a word starts exactly where the voice comes in; continuous speech keeps the DTW timing", () => {
  // Hallo 0.50-0.90 and allemaal 0.90-1.40 run together; kapot 2.00-2.70 has a stop (gap 2.25-2.33) inside; samen starts with a soft s at 3.40
  const audio = voice(4.5, [[0.5, 0.9], [0.9, 1.4], [2.0, 2.25], [2.33, 2.7], [3.5, 3.9]], [[3.4, 3.5]]);
  const parsed = dtwWords([["Hallo", 0.78, 0.78], ["allemaal", 1.25, 1.25], ["kapot", 2.5, 2.5], ["samen", 3.78, 3.78]]);
  const w = C.refineWords(parsed, audio, 0);
  const near = (got, want, tol, msg) => assert.ok(Math.abs(got - want) <= tol, `${msg}: ${got} vs ${want}`);
  near(w[0].start, 0.5, 0.02, "Hallo starts with the voice, not at its DTW-based guess");
  assert.equal(w[1].start, parsed[1].start, "allemaal follows Hallo without a pause: no onset to snap to, DTW timing kept");
  near(w[1].start, 0.9, 0.06, "and that timing is close");
  near(w[2].start, 2.0, 0.02, "kapot: the stop inside the word doesn't move its start");
  near(w[3].start, 3.4, 0.03, "samen: starts with the soft s");
  near(w[2].end, 2.7, 0.03, "a word ends where its voice stops");
  for (const x of w) assert.deepEqual(Object.keys(x).sort(), ["end", "p", "start", "text"]);
  // the same audio placed later in the comp: everything shifts along
  const later = C.refineWords(dtwWords([["Hallo", 10.78, 10.78], ["allemaal", 11.25, 11.25], ["kapot", 12.5, 12.5], ["samen", 13.78, 13.78]]), audio, 10);
  later.forEach((x, i) => near(x.start, w[i].start + 10, 0.011, "offset"));
});

test("refineWords never drags a word early onto unrelated sound, and leaves audio without contrast alone", () => {
  // a burst long before the word (music, another sound) must not become its start
  const audio = voice(4, [[0.3, 0.6], [2.4, 2.9]]);
  const parsed = dtwWords([["ja", 2.75, 2.75]]);
  const w = C.refineWords(parsed, audio, 0);
  assert.ok(Math.abs(w[0].start - 2.4) <= 0.02, "starts at its own voice: " + w[0].start);
  // loud noise all the way: nothing to go by, the DTW timing stays
  const noisy = new Float32Array(16000 * 3); let seed = 9;
  for (let i = 0; i < noisy.length; i++) { seed = (seed * 16807) % 2147483647; noisy[i] = (seed / 2147483647 - 0.5) * 0.5; }
  const p2 = dtwWords([["hallo", 1.5, 1.5], ["daar", 2.0, 2.0]]);
  assert.deepEqual(C.refineWords(p2, noisy, 0).map((x) => x.start), p2.map((x) => x.start));
  assert.equal(C.voiceRegions(noisy), null);
});

test("old whisper builds that split characters: spelling comes from the segment text", () => {
  const j = { transcription: [{ offsets: { from: 0, to: 2000 }, text: " Één café", tokens: [tok(" �", 0, 200, 2), tok("�én", 200, 500), tok(" caf", 600, 900, 60), tok("�", 900, 1000)] }] };
  assert.deepEqual(C.parseWhisper(j, 0).map((w) => w.text), ["Één", "café"]);
});

test("captions break at sentence ends, pauses and the word limit, and fit two lines", () => {
  const words = C.parseWhisper(JSON1, 0);
  const caps = C.buildCaptions(words, { maxWords: 3, maxLines: 2, maxChars: 20 });
  const texts = caps.map((c) => c.words.map((w) => w.text).join(" "));
  assert.deepEqual(texts, ["Hallo allemaal,", "welkom terug.", "Vandaag gaan we", "editen."]);
  assert.ok(texts.every((t) => t.split(" ").length <= 3));
  assert.ok(!texts.some((t) => /terug\. Vandaag/.test(t)), "a pause/sentence end splits");
  const fin = C.finalize(caps, { maxLines: 2, maxChars: 8 });
  for (const c of fin) { assert.ok(c.text.split("\r").length <= 2); assert.ok(c.end > c.start); }
  for (let i = 1; i < fin.length; i++) assert.ok(fin[i - 1].end <= fin[i].start + 1e-9, "no overlap");
});

test("one line only when asked; long words still go somewhere", () => {
  const words = "dit is een behoorlijk lange zin met heel veel woorden erin".split(" ").map((t, i) => ({ text: t, start: i * 0.3, end: i * 0.3 + 0.25 }));
  const caps = C.buildCaptions(words, { maxWords: 12, maxLines: 1, maxChars: 18 });
  for (const c of C.finalize(caps, { maxLines: 1, maxChars: 18 })) assert.equal(c.text.indexOf("\r"), -1);
  assert.equal(C.allWords(caps).length, words.length, "no word lost");
});

test("correcting a word keeps the real timestamps (also for Word Highlight)", () => {
  const old = [{ text: "welkom", start: 1, end: 1.3 }, { text: "terug", start: 1.36, end: 1.7 }, { text: "bij", start: 1.8, end: 1.9 }, { text: "lumo", start: 2, end: 2.4 }];
  const fixed = C.alignEdit(old, "Welkom terug bij DPtoolkit!");
  assert.deepEqual(fixed.map((w) => [w.text, w.start, w.end]), [["Welkom", 1, 1.3], ["terug", 1.36, 1.7], ["bij", 1.8, 1.9], ["DPtoolkit!", 2, 2.4]]);
  const typo = C.alignEdit(old, "welkom terug bij Luumo");
  assert.deepEqual([typo[3].text, typo[3].start, typo[3].end], ["Luumo", 2, 2.4], "a misheard word takes the time of the word it replaces");
  const more = C.alignEdit(old, "welkom allemaal terug bij lumo");
  assert.equal(more.length, 5);
  assert.equal(more[2].start, 1.36);
  assert.ok(more[1].start >= 1.3 && more[1].start <= 1.36, "inserted word sits between its neighbours");
  const fewer = C.alignEdit(old, "welkom lumo");
  assert.deepEqual(fewer.map((w) => w.start), [1, 2]);
  const merged = C.alignEdit(old, "welkom terugbij lumo");
  assert.equal(merged[1].start, 1.36); assert.equal(merged[1].end, 1.9, "two words typed as one span both times");
  assert.deepEqual(C.alignEdit(old, "   "), []);
});

test("split at the cursor and merge", () => {
  const ws = ["een", "twee", "drie", "vier"].map((t, i) => ({ text: t, start: i, end: i + 0.5 }));
  let caps = [{ words: ws }];
  assert.equal(C.wordAtChar(ws, 9), 2, "cursor after 'twee ' → before 'drie'");
  caps = C.splitAt(caps, 0, C.wordAtChar(ws, 9));
  assert.deepEqual(caps.map((c) => c.words.map((w) => w.text).join(" ")), ["een twee", "drie vier"]);
  caps = C.mergeNext(caps, 0);
  assert.equal(caps.length, 1); assert.equal(caps[0].words.length, 4);
});

test("comp audio: linear, stretched, reversed and remapped pieces land at the right comp time", () => {
  const sr = 1000; // low rate keeps the test fast; the maths is the same at 16 kHz
  const src = new Float32Array(10 * sr); src[3 * sr] = 1; // a click at source 3.0 s
  const at = (buf, t0) => { let best = -1, v = 0; buf.forEach((x, i) => { if (Math.abs(x) > v) { v = Math.abs(x); best = i; } }); return t0 + best / sr; };
  // starts at comp 5 (source 0 at comp 5): click at comp 8
  let out = C.renderSpan([{ src, srcStart: 0, map: { type: "lin", a: 1, b: -5 }, active: [[5, 15]] }], 0, 16, sr);
  assert.ok(Math.abs(at(out, 0) - 8) < 0.002);
  // 200% stretch from comp 1: source = (t-1)/2 → click at comp 7
  out = C.renderSpan([{ src, srcStart: 0, map: { type: "lin", a: 0.5, b: -0.5 }, active: [[1, 21]] }], 0, 21, sr);
  assert.ok(Math.abs(at(out, 0) - 7) < 0.003);
  // reversed (-100%), source = 10 - t → click at comp 7
  out = C.renderSpan([{ src, srcStart: 0, map: { type: "lin", a: -1, b: 10 }, active: [[0, 10]] }], 0, 10, sr);
  assert.ok(Math.abs(at(out, 0) - 7) < 0.002);
  // remapped: knots every 0.04 s, source = t * t / 4 → click (3 s) at t = sqrt(12) = 3.464
  const v = []; for (let t = 0; t <= 6.001; t += 0.04) v.push(t * t / 4);
  out = C.renderSpan([{ src, srcStart: 0, map: { type: "knots", t0: 0, dt: 0.04, v }, active: [[0, 6]] }], 0, 6, sr);
  assert.ok(Math.abs(at(out, 0) - Math.sqrt(12)) < 0.01);
  // trimmed: the click is outside the active range → silence
  out = C.renderSpan([{ src, srcStart: 0, map: { type: "lin", a: 1, b: -5 }, active: [[9, 12]] }], 0, 16, sr);
  assert.equal(C.rms(out), 0);
});

test("spans: a pause of more than a second starts a new part; source ranges are minimal", () => {
  const pieces = [{ active: [[1, 4]], map: { type: "lin", a: 1, b: 0 } }, { active: [[4.5, 6]], map: { type: "lin", a: 1, b: 0 } }, { active: [[12, 16]], map: { type: "lin", a: 1, b: -10 } }];
  assert.deepEqual(C.spans(pieces, 1, 0), [[1, 6], [12, 16]]);
  assert.deepEqual(C.sourceRange(pieces[2]), [2, 6]);
  assert.deepEqual(C.sourceRange({ active: [[0, 4]], map: { type: "lin", a: -1, b: 10 } }), [6, 10]);
});

test("WAV header is a valid 16 kHz mono PCM file", () => {
  const w = C.wav(new Float32Array([0, 0.5, -0.5, 1]));
  const dv = new DataView(w.buffer);
  assert.equal(String.fromCharCode(...w.slice(0, 4)), "RIFF");
  assert.equal(dv.getUint32(24, true), 16000);
  assert.equal(dv.getUint16(22, true), 1);
  assert.equal(dv.getInt16(46, true), 16383);
  assert.equal(w.length, 44 + 8);
});
