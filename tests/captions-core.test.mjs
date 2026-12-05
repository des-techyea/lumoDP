// Auto Captions core: whisper.cpp JSON → words → captions, editing with real word timestamps, comp audio maths.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const C = require("../app/js/services/captions-core.js");

// shaped exactly like whisper-cli --output-json-full (tokens with offsets in ms and DTW times in 10 ms)
function tok(text, from, to, dtw, p = 0.9) { return { text, timestamps: { from: "", to: "" }, offsets: { from, to }, id: 1, p, t_dtw_start: -1, t_dtw: dtw == null ? -1 : dtw }; }
const JSON1 = {
  result: { language: "nl" },
  transcription: [
    { offsets: { from: 0, to: 4200 }, text: " Hallo allemaal, welkom terug. Vandaag gaan we editen.",
      tokens: [tok("[_BEG_]", 0, 0), tok(" Hall", 120, 300, 14), tok("o", 300, 420), tok(" allemaal", 440, 900, 46), tok(",", 900, 920),
        tok(" welkom", 1000, 1350, 101), tok(" terug", 1360, 1700, 137), tok(".", 1700, 1720), tok(" Vandaag", 2600, 3000, 262), tok(" gaan", 3010, 3200, 302),
        tok(" we", 3210, 3300, 322), tok(" edit", 3310, 3600, 332), tok("en", 3600, 3800), tok(".", 3800, 3820), tok("[_TT_210]", 4200, 4200)] },
    { offsets: { from: 5000, to: 6000 }, text: " [Muziek]", tokens: [tok(" [", 5000, 5100), tok("Muziek", 5100, 5600), tok("]", 5600, 5700)] }
  ]
};

test("whisper tokens become words with DTW start times, punctuation attached, non-speech dropped", () => {
  const w = C.parseWhisper(JSON1, 10);
  assert.deepEqual(w.map((x) => x.text), ["Hallo", "allemaal,", "welkom", "terug.", "Vandaag", "gaan", "we", "editen."]);
  assert.equal(w[0].start, 10.14, "DTW time + span offset");
  assert.equal(w[1].start, 10.46);
  assert.ok(w[7].end >= 13.8 - 1e-9);
  for (let i = 1; i < w.length; i++) assert.ok(w[i].start >= w[i - 1].start && w[i - 1].end <= w[i].start + 1e-9);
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
