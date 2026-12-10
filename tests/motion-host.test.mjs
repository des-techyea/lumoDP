// Motion & workflow host functions, run against the AE DOM mock (extended here with what they use).
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const M = require("./ae-mock.cjs");
const { makeContext, CompItem, Layer, Property, PropertyGroup, PVT, PT, EFFECT_FACTORY } = M;

Property.prototype.setValuesAtTimes = function (ts, vs) { ts.forEach((t, i) => this.setValueAtTime(t, vs[i])); };
EFFECT_FACTORY["ADBE Geometry2"] = () => {
  const g = new PropertyGroup("Transform", "ADBE Geometry2", PT.INDEXED_GROUP);
  [["Anchor Point", "-0001", PVT.TwoD_SPATIAL, [960, 540]], ["Position", "-0002", PVT.TwoD_SPATIAL, [960, 540]], ["Uniform Scale", "-0011", PVT.OneD, 1],
    ["Scale", "-0003", PVT.OneD, 100], ["Scale Width", "-0004", PVT.OneD, 100], ["Skew", "-0005", PVT.OneD, 0], ["Skew Axis", "-0006", PVT.OneD, 0],
    ["Rotation", "-0007", PVT.OneD, 0], ["Opacity", "-0008", PVT.OneD, 100], ["Use Composition's Shutter Angle", "-0009", PVT.OneD, 1], ["Shutter Angle", "-0010", PVT.OneD, 0]]
    .forEach(([n, m, t, v]) => g.add(new Property(n, "ADBE Geometry2" + m, t, v, { spatial: t === PVT.TwoD_SPATIAL })));
  return g;
};
class MarkerValue { constructor(c) { this.comment = c; this.label = 0; } }

function setup(opts = {}) {
  const env = makeContext();
  Object.assign(env.ctx, { MarkerValue, BlendingMode: { ADD: "add", NORMAL: "normal", SCREEN: "screen" }, FrameBlendingType: { PIXEL_MOTION: "pixel" }, ParagraphJustification: { CENTER_JUSTIFY: 1 } });
  const comp = new CompItem({ fps: 25, duration: 20 });
  comp.pixelAspect = 1;
  comp.markerProperty = new Property("Marker", "ADBE Marker", PVT.MARKER, null);
  const layers = comp.layers;
  layers.addSolid = (color, name) => { const l = new Layer(comp, name, { outPoint: comp.duration }); l.adjustmentLayer = false; l.blendingMode = "normal"; layers.unshift(l); return l; };
  Layer.prototype.moveBefore = function (other) { const a = comp.layers; a.splice(a.indexOf(this), 1); a.splice(a.indexOf(other), 0, this); };
  env.app.project.activeItem = comp;
  env.ctx.app.project.activeItem = comp;
  return Object.assign(env, { comp });
}

test("speed ramp writes Time Remap keys, trims the layer and turns on Pixel Motion", () => {
  const { comp, call, undo } = setup();
  const l = comp.addLayer("Clip", { outPoint: 10 });
  l.canSetTimeRemapEnabled = true;
  Object.defineProperty(l, "timeRemapEnabled", { get() { return !!this._tr; }, set(v) { if (v && !this._tr) { this._tr = this.add(new Property("Time Remap", "ADBE Time Remapping", PVT.OneD, 0)); this._tr.setValueAtTime(0, 0); this._tr.setValueAtTime(10, 10);
    // like After Effects: removing the last Time Remap key switches Time Remap off and hides the property
    const tr = this._tr, rm = tr.removeKey.bind(tr); tr.removeKey = (i) => { if (tr.numKeys <= 1) throw new Error("Time Remap switched off: the property is hidden"); rm(i); }; } } });
  const r = call("speedRampApply", { index: 1, keys: [{ t: 1, v: 0 }, { t: 5, v: 5 }, { t: 6, v: 5.25 }, { t: 9, v: 11 }], inPoint: 1, outPoint: 9, smooth: "pixel" });
  assert.equal(r.ok, true, r.error);
  assert.equal(l._tr.numKeys, 4, "old keys replaced");
  assert.deepEqual(l._tr.keys.map((k) => k.t), [1, 5, 6, 9], "only the new keys are left");
  assert.deepEqual([l.inPoint, l.outPoint], [1, 9]);
  assert.equal(l.frameBlendingType, "pixel");
  assert.equal(comp.frameBlending, true);
  assert.deepEqual(undo.groups, ["DPtoolkit: Speed ramp"]);
});

test("beat markers replace only earlier beat markers", () => {
  const { comp, call } = setup();
  const l = comp.addLayer("Song");
  const mk = l.property("ADBE Marker");
  mk.setValueAtTime(1, new MarkerValue("Beat 1"));
  mk.setValueAtTime(2, new MarkerValue("Chorus"));
  const r = call("beatMarkers", { target: "layer", index: 1, times: [0.5, 1, 1.5], word: "Bar", clear: true });
  assert.equal(r.ok, true, r.error);
  const comments = mk.keys.map((k) => k.v.comment);
  assert.deepEqual(comments, ["Bar 1", "Bar 2", "Bar 3", "Chorus"]);
  assert.equal(r.data.removed, 1);
  const rc = call("beatMarkers", { target: "comp", times: [3], word: "Beat", clear: true });
  assert.equal(rc.ok, true, rc.error);
  assert.equal(comp.markerProperty.numKeys, 1);
});

test("shake goes on a new adjustment layer above the selection, keys start at the playhead", () => {
  const { comp, call } = setup();
  const a = comp.addLayer("A"), b = comp.addLayer("B");
  b.selected = true;
  comp.time = 4;
  const r = call("impactApply", { kind: "shake", duration: 0.5, motionBlur: true, keys: { position: [{ t: 0, v: [970, 530] }, { t: 0.5, v: [960, 540] }], rotation: [{ t: 0, v: 2 }, { t: 0.5, v: 0 }], scale: [{ t: 0, v: 106 }, { t: 0.5, v: 100 }] } });
  assert.equal(r.ok, true, r.error);
  const fxL = comp.layers[comp.layers.indexOf(b) - 1];
  assert.equal(fxL.name, "DPtoolkit Shake");
  assert.equal(fxL.adjustmentLayer, true);
  assert.deepEqual([fxL.inPoint, fxL.outPoint], [4, 4.5]);
  const fx = fxL.property("ADBE Effect Parade").property(1);
  assert.equal(fx.property("ADBE Geometry2-0002").keyTime(1), 4);
  assert.deepEqual(Array.from(fx.property("ADBE Geometry2-0002").keyValue(1)), [970, 530]);
  assert.equal(fx.property("ADBE Geometry2-0003").keyValue(1), 106);
  assert.equal(fx.property("ADBE Geometry2-0010").value, 180);
  assert.equal(fx.property("ADBE Geometry2-0009").value, 0);
  void a;
});

test("flash is an Add-mode solid with opacity keys", () => {
  const { comp, call } = setup();
  comp.time = 2;
  const r = call("impactApply", { kind: "flash", duration: 0.3, keys: { opacity: [{ t: 0, v: 0 }, { t: 0.04, v: 80 }, { t: 0.3, v: 0 }] } });
  assert.equal(r.ok, true, r.error);
  const l = comp.layers[0];
  assert.equal(l.blendingMode, "add");
  assert.equal(l.transform.opacity.numKeys, 3);
  assert.equal(l.transform.opacity.keyTime(2), 2.04);
});

test("trim comp to selection shifts layers and markers and shortens the comp", () => {
  const { comp, call } = setup();
  const a = comp.addLayer("A", { inPoint: 3, outPoint: 8, startTime: 3 }), b = comp.addLayer("B", { inPoint: 0, outPoint: 20 });
  a.selected = true;
  b.locked = true;
  comp.markerProperty.setValueAtTime(1, new MarkerValue("intro"));
  comp.markerProperty.setValueAtTime(4, new MarkerValue("drop"));
  comp.markerProperty.setValueAtTime(5, new MarkerValue("hit"));
  const r = call("trimCompToSelection", {});
  assert.equal(r.ok, true, r.error);
  assert.equal(comp.duration, 5);
  assert.equal(a.startTime, 0);
  assert.equal(b.startTime, -3);
  assert.equal(b.locked, true, "locked layers stay locked");
  assert.deepEqual(comp.markerProperty.keys.map((k) => [k.t, k.v.comment]), [[1, "drop"], [2, "hit"]]);
});

test("organize project moves top-level items into folders and never deletes", () => {
  const { ctx, call } = setup();
  class FolderItem { constructor(name, parent) { this.name = name; this.parentFolder = parent; } get numItems() { return all.filter((i) => i.parentFolder === this).length; } item(i) { return all.filter((x) => x.parentFolder === this)[i - 1]; } }
  class FootageItem { constructor(o) { Object.assign(this, o); } }
  class SolidSource {}
  const root = new FolderItem("root", null), all = [];
  const add = (it) => { all.push(it); return it; };
  ctx.FolderItem = FolderItem; ctx.FootageItem = FootageItem; ctx.SolidSource = SolidSource;
  const mainComp = add(Object.assign(new ctx.CompItem({ name: "Main" }), { parentFolder: root, usedIn: [] }));
  const pre = add(Object.assign(new ctx.CompItem({ name: "Pre" }), { parentFolder: root, usedIn: [mainComp] }));
  add(new FootageItem({ name: "a.mov", parentFolder: root, usedIn: [pre], mainSource: { isStill: false }, hasVideo: true, hasAudio: true }));
  add(new FootageItem({ name: "b.wav", parentFolder: root, usedIn: [mainComp], mainSource: { isStill: false }, hasVideo: false, hasAudio: true }));
  add(new FootageItem({ name: "c.png", parentFolder: root, usedIn: [], mainSource: { isStill: true }, hasVideo: true }));
  add(new FootageItem({ name: "gone.mov", parentFolder: root, usedIn: [mainComp], footageMissing: true, mainSource: {} }));
  const mine = add(new FolderItem("My stuff", root));
  const kept = add(new FootageItem({ name: "keep.mov", parentFolder: mine, usedIn: [mainComp], mainSource: { isStill: false }, hasVideo: true }));
  ctx.app.project = Object.assign(ctx.app.project, {
    rootFolder: root, get numItems() { return all.length; }, item: (i) => all[i - 1],
    items: { addFolder: (n) => add(new FolderItem(n, root)) }
  });
  const n0 = all.length;
  const plan = call("organizePlan", { all: false });
  assert.equal(plan.ok, true, plan.error);
  assert.equal(plan.data.total, 6);
  const r = call("organizeApply", { all: false });
  assert.equal(r.data.moved, 6);
  const where = (name) => { const it = all.find((x) => x.name === name); const p = []; let f = it.parentFolder; while (f && f !== root) { p.unshift(f.name); f = f.parentFolder; } return p.join("/"); };
  assert.equal(where("Main"), "Comps");
  assert.equal(where("Pre"), "Precomps");
  assert.equal(where("a.mov"), "Footage/Video");
  assert.equal(where("b.wav"), "Footage/Audio");
  assert.equal(where("c.png"), "Unused footage");
  assert.equal(where("gone.mov"), "Missing footage");
  assert.equal(kept.parentFolder, mine, "items in your own folders stay where they are");
  assert.equal(all.length, n0 + 7, "only folders were added, nothing removed");
  assert.equal(call("organizePlan", { all: false }).data.total, 0, "running it again changes nothing");
});
