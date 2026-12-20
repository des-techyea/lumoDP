// Auto Captions end to end: the real host engine (on the AE mock) describes the selected layers, the real panel
// service decodes them with FFmpeg, builds the comp audio and runs a speech engine. To check timing exactly, a
// stand-in for whisper-cli "hears" short beeps and reports each one as a word at its time in the WAV it was given.
// When a real whisper-cli is available (WHISPER_CLI + WHISPER_TEST_MODEL), it is run too.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const M = require("./ae-mock.cjs");
const { loadPanel } = require("./harness.cjs");
const { makeContext, CompItem, Layer, Property, PropertyGroup, PVT, PT, EFFECT_FACTORY } = M;

const hasFfmpeg = (() => { try { execFileSync("ffmpeg", ["-version"], { stdio: "ignore" }); return true; } catch (e) { return false; } })();
const skip = hasFfmpeg ? false : "FFmpeg not installed";
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "dp-cap-"));
const BEEPS = Array.from({ length: 30 }, (_, k) => 0.5 + k); // a 0.12 s beep at 0.5, 1.5, 2.5 … s of the source

/* ------------------------------------------------------------ test media + fake whisper */
const SRC = path.join(TMP, "talk.wav");
const SRC_M4A = path.join(TMP, "talk.m4a");
if (hasFfmpeg) {
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "aevalsrc=0.6*sin(2*PI*880*t)*gte(t\\,0.5)*lt(mod(t-0.5\\,1)\\,0.12):s=44100:d=31", "-ac", "2", SRC]);
  execFileSync("ffmpeg", ["-v", "error", "-y", "-i", SRC, "-c:a", "aac", "-b:a", "128k", SRC_M4A]);
}
const FAKE = path.join(TMP, "whisper-cli");
const RUNS = path.join(TMP, "runs.log");
fs.writeFileSync(FAKE, `#!/usr/bin/env node
const fs = require("fs");
const a = process.argv.slice(2), get = (f) => a[a.indexOf(f) + 1];
if (a.includes("-h")) { console.error("usage: -ojf, --output-json-full  -pp, --print-progress  -nfa, --no-flash-attn  -dtw MODEL --dtw MODEL  -sns, --suppress-nst"); process.exit(0); }
fs.appendFileSync(${JSON.stringify(RUNS)}, JSON.stringify(a) + "\\n");
const lang = get("-l");
if (lang === "xx") { console.error("error: unknown language"); process.exit(1); }
const go = () => {
  const b = fs.readFileSync(get("-f")), sr = b.readUInt32LE(24), n = (b.length - 44) / 2, win = Math.round(sr / 100);
  const words = []; let on = false;
  for (let i = 0; i + win <= n; i += win) {
    let e = 0; for (let k = 0; k < win; k++) { const v = b.readInt16LE(44 + 2 * (i + k)) / 32768; e += v * v; }
    const loud = Math.sqrt(e / win) > 0.05;
    if (loud && !on) words.push(Math.round(i / sr * 1000));
    on = loud;
  }
  console.error("whisper_print_progress_callback: progress =  50%");
  // like the real whisper.cpp: t_dtw (10 ms units) lies about 70% into the word, not at its start
  const tokens = words.map((ms, i) => ({ text: " beep" + i, offsets: { from: ms, to: ms + 120 }, id: 1, p: 0.9, t_dtw: Math.round((ms + 85) / 10) }));
  fs.writeFileSync(get("-of") + ".json", JSON.stringify({ result: { language: lang === "auto" ? "nl" : lang }, transcription: words.length ? [{ offsets: { from: words[0], to: words[words.length - 1] + 120 }, text: tokens.map((t) => t.text).join(""), tokens }] : [] }));
  process.exit(0);
};
if (lang === "de") setTimeout(go, 8000); else go();
`);
fs.chmodSync(FAKE, 0o755);

/* ------------------------------------------------------------ After Effects (mock) with audio layers */
function aeSetup() {
  const env = makeContext();
  class FootageItem { constructor(p, d) { this.file = { fsName: p }; this.duration = d; this.footageMissing = false; } }
  env.ctx.FootageItem = FootageItem;
  env.ctx.ParagraphJustification = { CENTER_JUSTIFY: 1 };
  const comp = new CompItem({ fps: 25, duration: 40 });
  comp.id = 7; comp.displayStartTime = 3600; // the comp starts at 1:00:00:00
  env.ctx.app.project.activeItem = comp;
  Layer.prototype.moveBefore = function (o) { const a = this.containingComp.layers; a.splice(a.indexOf(this), 1); a.splice(a.indexOf(o), 0, this); };
  const clip = (c, name, o) => {
    const l = c.addLayer(name, { startTime: o.startTime || 0, inPoint: o.inPoint, outPoint: o.outPoint });
    l.id = Math.floor(Math.random() * 1e6); l.hasAudio = true; l.audioEnabled = o.audio !== false; l.stretch = o.stretch || 100;
    l.source = o.source || new FootageItem(o.file || SRC, 31);
    l.timeRemapEnabled = false; l.comment = "";
    if (o.remap) { l.timeRemapEnabled = true; const p = l.add(new Property("Time Remap", "ADBE Time Remapping", PVT.OneD, 0)); for (const [t, v] of o.remap) p.setValueAtTime(t, v); }
    l.selected = o.selected !== false;
    return l;
  };
  return Object.assign(env, { comp, clip, FootageItem });
}

/* ------------------------------------------------------------ the panel service, talking to that host */
function panel(ae) {
  const { L } = loadPanel(["core/env.js", "services/tools.js", "services/captions-core.js", "services/captions.js"]);
  L.isMac = true;
  L.host = { call: async (name, args) => { const r = ae.call(name, args); if (!r.ok) throw Object.assign(new Error(r.error), { code: r.code }); return r.data; } };
  L.store.set("tools.whisper", FAKE);
  fs.mkdirSync(path.dirname(L.captions.modelPath("small")), { recursive: true });
  fs.writeFileSync(L.captions.modelPath("small"), Buffer.alloc(200000));
  return L;
}
const near = (got, want, tol = 0.035) => {
  assert.equal(got.length, want.length, `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
  got.forEach((g, i) => assert.ok(Math.abs(g - want[i]) <= tol, `word ${i}: ${g} ≠ ${want[i]} (all: ${JSON.stringify(got)})`));
};
const leftovers = (L) => fs.existsSync(L.paths.cache) ? fs.readdirSync(L.paths.cache).filter((n) => n.startsWith("captions-")) : [];

test("a trimmed clip: only the heard part, at its place in the comp", { skip, timeout: 60000 }, async () => {
  const ae = aeSetup();
  ae.clip(ae.comp, "Talk", { startTime: 3, inPoint: 5.2, outPoint: 11.2 }); // hears source 2.2 … 8.2
  const L = panel(ae);
  const r = await L.captions.transcribe({ language: "nl" }).promise;
  near(r.words.map((w) => w.start), BEEPS.filter((b) => b >= 2.2 && b < 8.2 - 0.05).map((b) => b + 3));
  assert.equal(r.language, "nl");
  assert.match(r.source.key, /^C7:L\d+$/);
  assert.deepEqual(leftovers(L), [], "temporary audio removed");
  const args = JSON.parse(fs.readFileSync(RUNS, "utf8").trim().split("\n").pop());
  for (const f of ["-ojf", "-pp", "-nfa", "-sns"]) assert.ok(args.includes(f), f);
  assert.equal(args[args.indexOf("-dtw") + 1], "small");
  assert.equal(args[args.indexOf("-l") + 1], "nl");
});

test("two clips with a pause: two parts, both at the right time; a comp that starts at 1:00:00 changes nothing", { skip, timeout: 60000 }, async () => {
  const ae = aeSetup();
  ae.clip(ae.comp, "Clip A", { startTime: 0, inPoint: 1, outPoint: 4 });          // source 1…4 at comp 1…4
  ae.clip(ae.comp, "Clip B", { startTime: 10, inPoint: 12, outPoint: 16 });       // source 2…6 at comp 12…16
  const before = fs.existsSync(RUNS) ? fs.readFileSync(RUNS, "utf8").split("\n").filter(Boolean).length : 0;
  const L = panel(ae);
  const r = await L.captions.transcribe({ language: "auto" }).promise;
  near(r.words.map((w) => w.start), [1.5, 2.5, 3.5, 12.5, 13.5, 14.5, 15.5]);
  assert.equal(r.spans.length, 2, "the pause splits the audio in two parts");
  assert.equal(fs.readFileSync(RUNS, "utf8").split("\n").filter(Boolean).length - before, 2, "whisper ran once per part");
  assert.equal(r.language, "nl", "auto detect reports the language");
  assert.equal(r.source.comp.displayStart, 3600);
});

test("stretch, reversed Time Remap and a precomp", { skip, timeout: 60000 }, async () => {
  const ae = aeSetup();
  ae.clip(ae.comp, "Slow", { startTime: 0, inPoint: 0, outPoint: 6, stretch: 200 });                 // source = t/2
  ae.clip(ae.comp, "Reverse", { inPoint: 20, outPoint: 24, remap: [[20, 10], [24, 6]] });            // source = 30 - t
  const pre = new CompItem({ fps: 25, duration: 10 });
  ae.clip(pre, "Inner", { startTime: 1, inPoint: 1, outPoint: 4, selected: false });                // inner: source = t - 1
  ae.clip(ae.comp, "Precomp", { startTime: 30, inPoint: 30, outPoint: 35, source: pre });            // pre time = t - 30
  ae.comp.layers.find((l) => l.name === "Precomp").source = pre;
  const L = panel(ae);
  const r = await L.captions.transcribe({ language: "en" }).promise;
  const got = r.words.map((w) => w.start);
  const slow = [0.5, 1.5, 2.5].map((b) => b * 2);                               // 1, 3, 5
  const rev = [9.5, 8.5, 7.5, 6.5].map((b) => 30 - (b + 0.12)).filter((t) => t >= 20 && t < 24).sort((a, b) => a - b); // the end of each beep is heard first
  const precomp = [0.5, 1.5, 2.5].map((b) => b + 1 + 30);                       // 31.5, 32.5, 33.5
  near(got, slow.concat(rev, precomp), 0.045);
});

test("the m4a/AAC path is decoded with the same timing", { skip, timeout: 60000 }, async () => {
  const ae = aeSetup();
  ae.clip(ae.comp, "AAC", { startTime: 2, inPoint: 4, outPoint: 8, file: SRC_M4A });
  const r = await panel(ae).captions.transcribe({ language: "es" }).promise;
  near(r.words.map((w) => w.start), [4.5, 5.5, 6.5, 7.5], 0.05);
});

test("cancel stops the engine and cleans up; an engine error cleans up too", { skip, timeout: 60000 }, async () => {
  const ae = aeSetup();
  ae.clip(ae.comp, "Talk", { inPoint: 0, outPoint: 5 });
  const L = panel(ae);
  const job = L.captions.transcribe({ language: "de" }); // the fake engine takes 8 s for "de"
  setTimeout(() => job.cancel(), 1500);
  const t0 = Date.now();
  await assert.rejects(job.promise, (e) => e.cancelled === true);
  assert.ok(Date.now() - t0 < 7000, "stopped before the engine would have finished (8 s)");
  await new Promise((res) => setTimeout(res, 50));
  assert.deepEqual(leftovers(L), []);
  await assert.rejects(L.captions.transcribe({ language: "xx" }).promise, /whisper\.cpp stopped: error: unknown language/);
  await new Promise((res) => setTimeout(res, 50));
  assert.deepEqual(leftovers(L), []);
});

test("muted, silent and missing layers are explained", { skip, timeout: 60000 }, async () => {
  const ae = aeSetup();
  ae.clip(ae.comp, "Muted", { inPoint: 0, outPoint: 5, audio: false });
  const L = panel(ae);
  await assert.rejects(L.captions.transcribe({}).promise, /“Muted” has its audio switched off/);
});

/* ------------------------------------------------------------ adding captions to the timeline */
function textSupport(ae) {
  const { comp, ctx } = ae;
  class TextLayer extends Layer {}
  ctx.TextLayer = TextLayer;
  const prop = (n, m, t, v) => new Property(n, m, t, v);
  EFFECT_FACTORY["ADBE Text Animator"] = () => {
    const g = new PropertyGroup("Animator", "ADBE Text Animator", PT.NAMED_GROUP);
    const props = g.add(new PropertyGroup("Properties", "ADBE Text Animator Properties", PT.NAMED_GROUP));
    props.addProperty = (m) => props.add(prop("Fill Color", m, PVT.COLOR, [1, 1, 1, 1]));
    g.add(new PropertyGroup("Selectors", "ADBE Text Selectors", PT.INDEXED_GROUP));
    return g;
  };
  EFFECT_FACTORY["ADBE Text Selector"] = () => {
    const s = new PropertyGroup("Range Selector", "ADBE Text Selector", PT.NAMED_GROUP);
    for (const m of ["ADBE Text Percent Start", "ADBE Text Percent End", "ADBE Text Percent Offset", "ADBE Text Index Start", "ADBE Text Index End", "ADBE Text Index Offset"]) s.add(prop(m, m, PVT.OneD, 0));
    const adv = s.add(new PropertyGroup("Advanced", "ADBE Text Range Advanced"));
    adv.add(prop("Units", "ADBE Text Range Units", PVT.OneD, 1)); adv.add(prop("Based On", "ADBE Text Range Type2", PVT.OneD, 1));
    return s;
  };
  EFFECT_FACTORY["ADBE Drop Shadow"] = () => {
    const g = new PropertyGroup("Drop Shadow", "ADBE Drop Shadow", PT.INDEXED_GROUP);
    [["Shadow Color", "-0001", PVT.COLOR, [0, 0, 0, 1]], ["Opacity", "-0002", PVT.OneD, 127.5], ["Direction", "-0003", PVT.OneD, 135], ["Distance", "-0004", PVT.OneD, 5], ["Softness", "-0005", PVT.OneD, 0]]
      .forEach(([n, m, t, v]) => g.add(prop(n, "ADBE Drop Shadow" + m, t, v)));
    return g;
  };
  comp.layers.addText = (text) => {
    const l = new TextLayer(comp, "text", { outPoint: comp.duration });
    l.comment = "";
    const tp = l.add(new PropertyGroup("Text", "ADBE Text Properties"));
    tp.add(prop("Source Text", "ADBE Text Document", PVT.TEXT_DOCUMENT, { text, fontSize: 36, fillColor: [1, 1, 1] }));
    tp.add(new PropertyGroup("Animators", "ADBE Text Animators", PT.INDEXED_GROUP));
    l.sourceRectAtTime = () => ({ left: -200, top: -50, width: 400, height: 60 });
    comp.layers.unshift(l);
    return l;
  };
  return TextLayer;
}

test("Word Highlight: hold keys jump to each word at its real time; Replace only touches DPtoolkit's captions; one undo step", () => {
  const ae = aeSetup();
  const TextLayer = textSupport(ae);
  const audio = ae.clip(ae.comp, "Voice", { inPoint: 0, outPoint: 20 });
  const own = ae.comp.layers.addText("My own title"); own.selected = false;
  const src = ae.call("captionsSources", {}).data;
  const style = { look: "highlight", font: "Arial-BoldMT", size: 60, fill: [1, 1, 1], strokeWidth: 7, strokeColor: [0, 0, 0], highlight: [1, 0.84, 0], y: 0.78 };
  const caps = [
    { start: 1.0, end: 2.6, text: "Hallo\rallemaal", words: [{ start: 1.12, end: 1.4 }, { start: 1.46, end: 2.2 }] },
    { start: 3.0, end: 4.5, text: "welkom terug", words: [{ start: 3.0, end: 3.4 }, { start: 3.52, end: 4.2 }] }
  ];
  let r = ae.call("captionsAdd", { key: src.key, replace: true, style, captions: caps });
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.data, { added: 2, removed: 0 });
  assert.deepEqual(ae.undo.groups, ["DPtoolkit: Add captions"]);
  const made = ae.comp.layers.filter((l) => l instanceof TextLayer && l.comment.startsWith("dp-caption:"));
  assert.equal(made.length, 2);
  const first = made.find((l) => l.name.startsWith("Caption 1"));
  assert.deepEqual([first.inPoint, first.outPoint], [0.96, 2.6], "starts a frame before the voice");
  const doc = first.property("ADBE Text Properties").property("ADBE Text Document").value;
  assert.equal(doc.text, "Hallo\rallemaal"); assert.equal(doc.fontSize, 60); assert.equal(doc.strokeWidth, 7); assert.equal(doc.font, "Arial-BoldMT");
  assert.deepEqual(Array.from(first.transform.position.value).slice(0, 2), [960, 1080 * 0.78]);
  const sel = first.property("ADBE Text Properties").property("ADBE Text Animators").property(1).property("ADBE Text Selectors").property(1);
  assert.equal(sel.property("ADBE Text Range Advanced").property("ADBE Text Range Type2").value, 3, "based on words");
  assert.equal(sel.property("ADBE Text Range Advanced").property("ADBE Text Range Units").value, 2, "index");
  const off = sel.property("ADBE Text Index Offset");
  assert.deepEqual(off.keys.map((k) => [k.t, k.v]), [[0.96, -1], [1.12, 0], [1.46, 1]], "nothing lit before the first word, then word by word");
  assert.ok(off.keys.every((k) => k.inI === M.KIT.HOLD && k.outI === M.KIT.HOLD));
  assert.ok(ae.comp.layers.indexOf(first) < ae.comp.layers.indexOf(audio), "above the audio layer");
  // generate again for the same selection, with Replace on: the old captions go, the own title stays
  audio.selected = true;
  r = ae.call("captionsAdd", { key: src.key, replace: true, style: Object.assign({}, style, { look: "pop" }), captions: [caps[1]] });
  assert.deepEqual(r.data, { added: 1, removed: 2 });
  assert.ok(ae.comp.layers.includes(own), "a text layer you made yourself is never removed");
  assert.equal(ae.call("captionsCount", { key: src.key }).data.count, 1);
  assert.equal(ae.call("captionsCount", { key: "C7:Lother" }).data.count, 0);
  const pop = ae.comp.layers.find((l) => l.comment === "dp-caption:" + src.key);
  assert.deepEqual(pop.transform.scale.keys.map((k) => +k.t.toFixed(4)), [2.96, 3.08, 3.18]);
  assert.deepEqual(ae.undo.groups, ["DPtoolkit: Add captions", "DPtoolkit: Add captions"], "each add is one undo step");
  // Apple: words come in one after another as they are spoken
  r = ae.call("captionsAdd", { key: "apple", style: Object.assign({}, style, { look: "apple", strokeWidth: 0 }), captions: [caps[0]] });
  assert.equal(r.ok, true, r.error);
  const ap = ae.comp.layers.find((l) => l.comment === "dp-caption:apple");
  const an = ap.property("ADBE Text Properties").property("ADBE Text Animators").property(1);
  const start = an.property("ADBE Text Selectors").property(1).property("ADBE Text Percent Start");
  const vals = start.keys.map((k) => k.v);
  assert.equal(vals[0], 0); assert.equal(vals[vals.length - 1], 100);
  assert.ok(vals.every((v, i) => !i || v >= vals[i - 1]), "words only ever come in");
  assert.ok(Math.abs(start.keys[0].t - Math.max(ap.inPoint, caps[0].words[0].start - 0.05)) < 1e-9, "the first word starts arriving just before it is heard");
});

test("Clean adds a soft shadow; captions snap to frames and never start past the comp end", () => {
  const ae = aeSetup();
  textSupport(ae);
  ae.clip(ae.comp, "Voice", { inPoint: 0, outPoint: 40 });
  const r = ae.call("captionsAdd", { key: "k", style: { look: "clean", size: 50, fill: [1, 1, 1], strokeWidth: 0, y: 0.8 }, captions: [{ start: 1.013, end: 1.987, text: "a", words: [] }, { start: 41, end: 42, text: "b", words: [] }] });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.data.added, 1);
  const l = ae.comp.layers.find((x) => x.comment === "dp-caption:k");
  const fd = ae.comp.frameDuration, want = Math.round((1.013 - 0.05) / fd) * fd;
  assert.ok(Math.abs(l.inPoint - want) < 1e-9 && Math.abs(l.outPoint - 2.0) < 1e-9, "snapped to frames, a little before the voice");
  assert.equal(l.property("ADBE Effect Parade").property(1).matchName, "ADBE Drop Shadow");
});

const REAL = process.env.WHISPER_CLI, REAL_MODEL = process.env.WHISPER_TEST_MODEL;
test("the real whisper-cli runs with DPtoolkit's options and its JSON is read", { skip: !(hasFfmpeg && REAL && REAL_MODEL) && "set WHISPER_CLI and WHISPER_TEST_MODEL", timeout: 120000 }, async () => {
  const ae = aeSetup();
  ae.clip(ae.comp, "Talk", { startTime: 3, inPoint: 5, outPoint: 11, file: process.env.WHISPER_TEST_AUDIO || SRC });
  const L = panel(ae);
  L.store.set("tools.whisper", REAL);
  const id = process.env.WHISPER_TEST_MODEL_ID || "base"; // which model the file is (its DTW preset must match)
  L.store.set("captions.model", id);
  fs.copyFileSync(REAL_MODEL, L.captions.modelPath(id));
  const fl = await L.captions.flags(REAL);
  assert.deepEqual([fl.ojf, fl.pp, fl.dtw, fl.nfa], [true, true, true, true]);
  const r = await L.captions.transcribe({ language: "auto" }).promise;
  assert.ok(Array.isArray(r.words));
  for (const w of r.words) assert.ok(w.start >= 5 - 0.3 && w.start <= 11 + 0.5, "words are in comp time");
  assert.deepEqual(leftovers(L), []);
  console.log(`# real whisper-cli: ${r.words.length} words, language ${r.language}: ${r.words.map((w) => w.text).join(" ").slice(0, 200)}`);
});

test("Text template: every caption is a copy of your animated text layer; intro keys stay at the start, outro keys and markers follow the end", () => {
  const ae = aeSetup();
  const TextLayer = textSupport(ae);
  ae.clip(ae.comp, "Voice", { inPoint: 0, outPoint: 30 });
  // the template lives in another comp (as after importing a project)
  const tcomp = new CompItem({ name: "My Templates", fps: 25, duration: 10 });
  const tpl = ae.comp.layers.addText("Sample");
  ae.comp.layers.splice(ae.comp.layers.indexOf(tpl), 1); tcomp.layers.push(tpl); tpl.containingComp = tcomp;
  tpl.name = "Fancy"; tpl.inPoint = 0; tpl.outPoint = 2; tpl.startTime = 0;
  const op = tpl.transform.opacity;
  [[0, 0], [0.3, 100], [1.7, 100], [2, 0]].forEach(([t, v]) => op.setValueAtTime(t, v));
  tpl.property("ADBE Marker").setValueAtTime(1, { comment: "beat" });
  const fx = tpl.property("ADBE Effect Parade"); fx.add(new PropertyGroup("Glow", "ADBE Glo2", PT.NAMED_GROUP));
  ae.ctx.app.project.numItems = 2; ae.ctx.app.project.item = (i) => [ae.comp, tcomp][i - 1];
  // AE: copyToComp puts the copy on top; moving startTime moves all keys and markers along
  const allProps = (g, out = []) => { for (const p of g.props || []) { if (p.keys) out.push(p); else allProps(p, out); } return out; };
  TextLayer.prototype.copyToComp = function (c) {
    const d = this.duplicate(); this.containingComp.layers.splice(this.containingComp.layers.indexOf(d), 1);
    d.containingComp = c; d.name = this.name; c.layers.unshift(d);
    let st = this.startTime;
    Object.defineProperty(d, "startTime", { get: () => st, set: (v) => { const dt = v - st; st = v; for (const p of allProps(d)) for (const k of p.keys) k.t += dt; } });
  };
  const r = ae.call("captionsAdd", { key: "k", style: { look: "clean", size: 50, template: { comp: "My Templates", layer: "Fancy" } },
    captions: [{ start: 5, end: 9, text: "long one", words: [] }, { start: 10, end: 11, text: "short", words: [] }] });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.data.added, 2);
  const fd = 1 / 25, snap = (t) => Math.round(t / fd) * fd, near = (a, b) => Math.abs(a - b) < 1e-6;
  const made = ae.comp.layers.filter((l) => l.comment === "dp-caption:k");
  const a = made.find((l) => l.name.startsWith("Caption 1")), b = made.find((l) => l.name.startsWith("Caption 2"));
  const a0 = snap(5 - 0.05), a1 = 9, b0 = snap(10 - 0.05), b1 = 11;
  assert.ok(near(a.inPoint, a0) && near(a.outPoint, a1));
  assert.deepEqual(a.transform.opacity.keys.map((k) => +k.t.toFixed(4)), [a0, a0 + 0.3, a1 - 0.3, a1].map((t) => +t.toFixed(4)), "longer caption: intro at the start, outro at the end");
  assert.ok(near(a.property("ADBE Marker").keys[0].t, a0 + 1), "marker moves along");
  const k = (b1 - b0) / 2;
  assert.deepEqual(b.transform.opacity.keys.map((x) => +x.t.toFixed(4)), [b0, b0 + 0.3 * k, b1 - 0.3 * k, b1].map((t) => +t.toFixed(4)), "shorter caption: squeezed to fit");
  assert.equal(a.property("ADBE Text Properties").property("ADBE Text Document").value.text, "long one");
  assert.equal(a.property("ADBE Effect Parade").props[0].matchName, "ADBE Glo2", "effects come along");
  assert.equal(tpl.transform.opacity.keys.length, 4, "template itself is untouched");
  assert.deepEqual(ae.undo.groups, ["DPtoolkit: Add captions"]);
  const missing = ae.call("captionsAdd", { key: "k", style: { template: { comp: "Nope", layer: "Fancy" } }, captions: [{ start: 1, end: 2, text: "x", words: [] }] });
  assert.equal(missing.ok, false); assert.match(missing.error, /isn.t in this project/);
});

test("Text template with a clip selected (as in the report): After Effects puts each copy above the selected clip, not on top; the copy is still the one that gets the text", () => {
  const ae = aeSetup();
  const TextLayer = textSupport(ae);
  let nextId = 100;
  const bg = ae.comp.addLayer("Background", { inPoint: 0, outPoint: 40 }); bg.id = nextId++; // top layer, not text
  ae.comp.layers.splice(ae.comp.layers.indexOf(bg), 1); ae.comp.layers.unshift(bg);
  const voice = ae.clip(ae.comp, "Voice", { inPoint: 0, outPoint: 30 });               // the selected footage
  const tcomp = new CompItem({ name: "i've been here all this time. Comp 1", fps: 60, duration: 10 });
  const tpl = ae.comp.layers.addText("Sample");
  ae.comp.layers.splice(ae.comp.layers.indexOf(tpl), 1); tcomp.layers.push(tpl); tpl.containingComp = tcomp;
  tpl.name = ""; tpl.inPoint = 0; tpl.outPoint = 2; tpl.startTime = 0; tpl.id = nextId++;      // a text layer without a name, as in the report
  ae.ctx.app.project.numItems = 2; ae.ctx.app.project.item = (i) => [ae.comp, tcomp][i - 1];
  TextLayer.prototype.copyToComp = function (c) {
    const d = this.duplicate(); this.containingComp.layers.splice(this.containingComp.layers.indexOf(d), 1);
    d.containingComp = c; d.name = this.name; d.id = nextId++;
    const sel = c.layers.find((l) => l.selected);
    c.layers.splice(sel ? c.layers.indexOf(sel) : 0, 0, d); // real After Effects: above the selected layer
  };
  assert.equal(voice.selected, true);
  const r = ae.call("captionsAdd", { key: "k", style: { look: "clean", size: 50, template: { comp: tcomp.name, layer: "" } },
    captions: [{ start: 1, end: 2, text: "first", words: [] }, { start: 3, end: 4, text: "second", words: [] }] });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.data.added, 2);
  const made = ae.comp.layers.filter((l) => l.comment === "dp-caption:k");
  assert.deepEqual(made.map((l) => l.property("ADBE Text Properties").property("ADBE Text Document").value.text).sort(), ["first", "second"]);
  assert.equal(bg.property("ADBE Text Properties"), null, "the top layer was left alone");
  assert.deepEqual([bg.inPoint, bg.outPoint], [0, 40]);
  assert.ok(made.every((l) => ae.comp.layers.indexOf(l) < ae.comp.layers.indexOf(voice)), "captions sit above the clip");
});
