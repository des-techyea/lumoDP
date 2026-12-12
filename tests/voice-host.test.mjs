// Voice isolation in the host (mock AE): which layers qualify, and swapping a layer between the original
// and the cleaned file without touching its timing.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { makeContext, CompItem } = require("./ae-mock.cjs");

/** A mock project with footage items, folders, import and replaceSource. */
function setup() {
  const env = makeContext();
  const { ctx, app } = env;
  const FI = ctx.FootageItem, Folder = ctx.FolderItem;
  const items = [];
  let nextId = 100;
  const files = new Set();
  const footage = (o) => {
    const it = Object.assign(new FI(), { id: nextId++, name: o.name, comment: "", hasVideo: !!o.video, hasAudio: o.audio !== false, duration: o.duration || 30,
      footageMissing: false, parentFolder: null, pixelAspect: 1, mainSource: { isStill: false, conformFrameRate: o.video ? 25 : 0 } });
    it.file = o.file ? { fsName: o.file } : null;
    items.push(it);
    return it;
  };
  const root = Object.assign(new Folder(), { id: 1, name: "Root", get numItems() { return items.filter((i) => i.parentFolder === root || (!i.parentFolder && i !== root)).length; },
    item(i) { return items.filter((x) => x.parentFolder === root || (!x.parentFolder && x !== root))[i - 1]; } });
  app.project = {
    activeItem: null, rootFolder: root,
    get numItems() { return items.length; }, item(i) { return items[i - 1]; },
    itemByID(id) { const it = items.find((x) => x.id === id); if (!it) throw new Error("no item " + id); return it; },
    items: { addFolder(n) { const f = Object.assign(new Folder(), { id: nextId++, name: n }); items.push(f); return f; } },
    importFile(io) { return footage({ name: io.file.fsName.split("/").pop(), file: io.file.fsName, video: /\.mov$/.test(io.file.fsName) }); }
  };
  ctx.File = class { constructor(p) { this.fsName = p; } get exists() { return files.has(this.fsName); } };
  ctx.ImportOptions = class { constructor(f) { this.file = f; } };
  ctx.ImportAsType = { FOOTAGE: 1 };
  const comp = new CompItem({ duration: 60, fps: 25 });
  app.project.activeItem = comp;
  const layer = (name, src, o = {}) => {
    const l = comp.addLayer(name, { inPoint: o.inPoint ?? 2, outPoint: o.outPoint ?? 12, startTime: o.startTime ?? -3 });
    l.source = src; l.hasAudio = src ? src.hasAudio : false; l.stretch = o.stretch || 100;
    l.replaceSource = function (item, fix) { assert.equal(fix, false, "fixExpressions must be false"); this.source = item; this.hasAudio = item.hasAudio; };
    return l;
  };
  return Object.assign(env, { comp, footage, layer, files, items, select: (...ls) => { comp.layers.forEach((x) => { x.selected = ls.includes(x); }); } });
}
const timing = (l) => [l.inPoint, l.outPoint, l.startTime, l.stretch];

test("lists the selected clips with audio and explains the others", () => {
  const s = setup();
  const vo = s.footage({ name: "vo.wav", file: "/m/vo.wav" });
  const clip = s.footage({ name: "talk.mp4", file: "/m/talk.mp4", video: true, duration: 40 });
  const silent = s.footage({ name: "b-roll.mp4", file: "/m/b-roll.mp4", video: true, audio: false });
  const a = s.layer("VO", vo), b = s.layer("Talk", clip, { stretch: 200 }), c = s.layer("B-roll", silent), d = s.layer("Null", null);
  s.select(a, b, c, d);
  s.comp.time = 7;
  const r = s.call("voiceLayers").data;
  assert.deepEqual(r.layers.map((l) => l.name), ["VO", "Talk"]);
  assert.deepEqual(r.skipped.map((x) => x.reason), ["has no audio", "is not an audio or video file layer"]);
  const [L1, L2] = r.layers;
  assert.equal(L1.path, "/m/vo.wav"); assert.equal(L1.hasVideo, false); assert.equal(L1.isolated, false);
  assert.equal(L2.hasVideo, true);
  assert.equal(L1.sourceTime, 10, "playhead 7 s, layer starts at -3 s → 10 s into the file");
  assert.equal(L2.sourceTime, 5, "stretch 200 % halves the source time");
  assert.equal(L2.sourceDuration, 40);
  s.comp.time = 30; // outside the layer → its in point
  assert.equal(s.call("voiceLayers").data.layers[0].sourceTime, 5);
});

test("apply, switch off, switch on again — timing untouched, original kept, nothing imported twice", () => {
  const s = setup();
  const orig = s.footage({ name: "talk.mp4", file: "/m/talk.mp4", video: true });
  const l = s.layer("Talk", orig, { inPoint: 4, outPoint: 9.5, startTime: 1.25, stretch: 80 });
  s.select(l);
  const before = timing(l);
  const info = s.call("voiceLayers").data.layers[0];
  s.files.add("/out/talk (voice medium abc123).mov");
  const r = s.call("voiceUse", { uses: [{ key: info.key, name: info.name, expectId: info.currentId, file: "/out/talk (voice medium abc123).mov", origId: info.origId, strength: "medium" }] });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.data.done, 1);
  assert.notEqual(l.source, orig);
  assert.equal(l.source.file.fsName, "/out/talk (voice medium abc123).mov");
  assert.equal(l.source.parentFolder.name, "DPtoolkit Voice");
  assert.equal(l.source.mainSource.conformFrameRate, 25, "same interpretation as the original");
  assert.deepEqual(timing(l), before);
  assert.ok(s.items.includes(orig), "original stays in the project");
  assert.deepEqual(s.undo.groups, ["DPtoolkit: Voice isolation"], "one undo step");

  const on = s.call("voiceLayers").data.layers[0];
  assert.equal(on.isolated, true); assert.equal(on.strength, "medium");
  assert.equal(on.origId, orig.id); assert.equal(on.path, "/m/talk.mp4", "always processes the original file");
  assert.equal(on.versions.medium, l.source.id);

  s.call("voiceUse", { uses: [{ key: on.key, name: on.name, expectId: on.currentId, itemId: on.origId }], label: "Voice isolation off" });
  assert.equal(l.source, orig);
  assert.deepEqual(timing(l), before);
  const off = s.call("voiceLayers").data.layers[0];
  assert.equal(off.isolated, false); assert.equal(off.versions.medium, on.currentId, "the cleaned version is remembered");

  const count = s.items.length;
  s.call("voiceUse", { uses: [{ key: off.key, name: off.name, expectId: off.currentId, itemId: off.versions.medium }] });
  assert.equal(l.source.id, on.currentId);
  assert.equal(s.items.length, count, "no new import");
  assert.deepEqual(timing(l), before);
});

test("a cleaned file already in the project is reused; folder created once", () => {
  const s = setup();
  const vo = s.footage({ name: "vo.wav", file: "/m/vo.wav" });
  const a = s.layer("VO 1", vo), b = s.layer("VO 2", vo);
  s.select(a, b);
  s.files.add("/out/vo (voice high 111111).wav");
  const ls = s.call("voiceLayers").data.layers;
  const uses = ls.map((x) => ({ key: x.key, name: x.name, expectId: x.currentId, file: "/out/vo (voice high 111111).wav", origId: x.origId, strength: "high" }));
  const r = s.call("voiceUse", { uses }).data;
  assert.equal(r.done, 2);
  assert.equal(a.source, b.source, "both layers share one cleaned item");
  assert.equal(s.items.filter((i) => i.name === "DPtoolkit Voice").length, 1);
});

test("guards: changed layer, missing file, deleted layer", () => {
  const s = setup();
  const vo = s.footage({ name: "vo.wav", file: "/m/vo.wav" }), other = s.footage({ name: "x.wav", file: "/m/x.wav" });
  const l = s.layer("VO", vo);
  s.select(l);
  const info = s.call("voiceLayers").data.layers[0];
  l.source = other; // the user swapped the clip while processing ran
  let r = s.call("voiceUse", { uses: [{ key: info.key, name: info.name, expectId: info.currentId, file: "/out/a.wav", origId: info.origId }] }).data;
  assert.equal(r.done, 0); assert.match(r.skipped[0].reason, /changed/);
  l.source = vo;
  r = s.call("voiceUse", { uses: [{ key: info.key, name: info.name, expectId: info.currentId, file: "/out/not-there.wav", origId: info.origId }] }).data;
  assert.equal(r.done, 0); assert.match(r.skipped[0].reason, /missing/);
  assert.equal(l.source, vo, "nothing changed");
  r = s.call("voiceUse", { uses: [{ key: "I99-gone", name: "Gone", expectId: 1, itemId: vo.id }] }).data;
  assert.match(r.skipped[0].reason, /no longer/);
});

test("the original removed from the project: still usable, processed from the cleaned file", () => {
  const s = setup();
  const vo = s.footage({ name: "vo.wav", file: "/m/vo.wav" });
  const l = s.layer("VO", vo);
  s.select(l);
  s.files.add("/out/vo (voice low 222222).wav");
  const info = s.call("voiceLayers").data.layers[0];
  s.call("voiceUse", { uses: [{ key: info.key, name: info.name, expectId: info.currentId, file: "/out/vo (voice low 222222).wav", origId: info.origId, strength: "low" }] });
  s.items.splice(s.items.indexOf(vo), 1);
  const r = s.call("voiceLayers").data.layers[0];
  assert.equal(r.origMissing, true); assert.equal(r.isolated, false);
  assert.equal(r.path, "/out/vo (voice low 222222).wav");
});

test("status reports a selection key that changes with the selection and the source", () => {
  const s = setup();
  const a = s.footage({ name: "a.wav", file: "/m/a.wav" }), b = s.footage({ name: "b.wav", file: "/m/b.wav" });
  const l = s.layer("A", a);
  s.select(l);
  const k1 = s.call("status").data.selKey;
  l.source = b;
  const k2 = s.call("status").data.selKey;
  s.select();
  const k3 = s.call("status").data.selKey;
  assert.ok(k1 && k2 && k1 !== k2); assert.equal(k3, "");
});
