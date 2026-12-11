// Edit › New layer: solids are white with a Fill effect; a null created with clips selected sits on them and they are parented to it.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const M = require("./ae-mock.cjs");
const { CompItem, Layer, Property, PropertyGroup, PVT, PT, EFFECT_FACTORY } = M;

function setup() {
  const env = M.makeContext();
  const comp = new CompItem({ fps: 25, duration: 20 });
  comp.time = 3;
  env.ctx.app.project.activeItem = comp;
  Layer.prototype.moveBefore = function (o) { const a = this.containingComp.layers; a.splice(a.indexOf(this), 1); a.splice(a.indexOf(o), 0, this); };
  let solidColor = null;
  comp.layers.addSolid = (color, name) => { solidColor = color; const l = new Layer(comp, name, { outPoint: 20 }); comp.layers.unshift(l); return l; };
  comp.layers.addNull = () => { const l = new Layer(comp, "Null", { outPoint: 20 }); l.nullLayer = true; comp.layers.unshift(l); return l; };
  EFFECT_FACTORY["ADBE Fill"] = () => {
    const g = new PropertyGroup("Fill", "ADBE Fill", PT.INDEXED_GROUP);
    g.add(new Property("Fill Mask", "ADBE Fill-0010", PVT.OneD, 0));
    g.add(new Property("All Masks", "ADBE Fill-0007", PVT.OneD, 0));
    g.add(new Property("Color", "ADBE Fill-0002", PVT.COLOR, [1, 0, 0, 1]));
    return g;
  };
  return { env, comp, solid: () => solidColor };
}

test("Solid: white, with a Fill effect in the chosen colour (white by default)", () => {
  const { env, comp, solid } = setup();
  const r = env.call("newLayer", { kind: "solid", color: [1, 1, 1] });
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(Array.from(solid()), [1, 1, 1], "the solid itself is white, not grey");
  const l = comp.layers.find((x) => x.name.startsWith("Solid"));
  const fx = l.property("ADBE Effect Parade").property(1);
  assert.equal(fx.matchName, "ADBE Fill");
  assert.deepEqual(Array.from(fx.property("ADBE Fill-0002").value).slice(0, 3), [1, 1, 1]);
  const r2 = env.call("newLayer", { kind: "solid", color: [0.2, 0.4, 1] });
  const l2 = comp.layers.find((x) => x.name === r2.data.name);
  assert.deepEqual(Array.from(l2.property("ADBE Effect Parade").property(1).property("ADBE Fill-0002").value).slice(0, 3), [0.2, 0.4, 1], "a chosen colour goes into Fill");
});

test("Null with a clip selected: placed on the clip, the clip is parented to it, same timing", () => {
  const { env, comp } = setup();
  const clip = comp.addLayer("Clip A", { inPoint: 2, outPoint: 8 });
  clip.transform.position.setValue([300, 400]);
  clip.selected = true;
  const r = env.call("newLayer", { kind: "null" });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.data.linked, 1);
  const nul = comp.layers.find((l) => l.nullLayer);
  assert.equal(clip.parent, nul, "clip is linked to the null");
  assert.deepEqual(Array.from(nul.transform.position.value).slice(0, 2), [300, 400], "null sits on the clip");
  assert.deepEqual([nul.inPoint, nul.outPoint], [2, 8]);
  assert.equal(nul.name, "Clip A Null");
  assert.ok(comp.layers.indexOf(nul) < comp.layers.indexOf(clip), "above the clip");
});

test("Null with several clips: centre of them, all linked; an existing parent is kept through the null", () => {
  const { env, comp } = setup();
  const rig = comp.addLayer("Rig", { outPoint: 20 });
  const a = comp.addLayer("A", { inPoint: 0, outPoint: 5 }), b = comp.addLayer("B", { inPoint: 4, outPoint: 10 });
  a.parent = rig; b.parent = rig;
  a.transform.position.setValue([100, 100]); b.transform.position.setValue([300, 500]);
  a.selected = b.selected = true;
  const r = env.call("newLayer", { kind: "null" });
  assert.equal(r.data.linked, 2);
  const nul = comp.layers.find((l) => l.nullLayer);
  assert.equal(a.parent, nul); assert.equal(b.parent, nul);
  assert.equal(nul.parent, rig, "the old parent is still in the chain");
  assert.deepEqual(Array.from(nul.transform.position.value).slice(0, 2), [200, 300]);
  assert.deepEqual([nul.inPoint, nul.outPoint], [0, 10]);
});

test("Null without a selection: nothing gets linked", () => {
  const { env, comp } = setup();
  const other = comp.addLayer("Other", { outPoint: 20 });
  const r = env.call("newLayer", { kind: "null" });
  assert.equal(r.data.linked, 0);
  assert.equal(other.parent, null);
});

test("Adjust takes the length of the selected clip, also when the clip is reversed", () => {
  for (const [inPoint, outPoint] of [[2, 8], [8, 2]]) {
    const { env, comp } = setup();
    const clip = comp.addLayer("Clip", { inPoint, outPoint });
    clip.selected = true;
    const r = env.call("newLayer", { kind: "adjustment" });
    assert.equal(r.ok, true, r.error);
    const l = comp.layers.find((x) => x.name === r.data.name);
    assert.deepEqual([l.inPoint, l.outPoint], [2, 8]);
    assert.equal(r.data.clips, 1);
    assert.equal(r.data.length, 6);
  }
});

test("Adjust with nothing selected takes the length of the clip under the playhead", () => {
  const { env, comp } = setup();
  const clip = comp.addLayer("Clip", { inPoint: 2, outPoint: 8 });
  Object.setPrototypeOf(clip, env.ctx.AVLayer ? env.ctx.AVLayer.prototype : Object.getPrototypeOf(clip));
  clip.source = { mainSource: {} }; clip.enabled = true;
  comp.time = 3;
  const r = env.call("newLayer", { kind: "adjustment" });
  assert.equal(r.ok, true, r.error);
  const l = comp.layers.find((x) => x.name === r.data.name);
  assert.deepEqual([l.inPoint, l.outPoint], [2, 8]);
  assert.equal(r.data.auto, "Clip");
});

function clipUnderPlayhead(env, comp) {
  const clip = comp.addLayer("Clip", { inPoint: 2, outPoint: 8 });
  Object.setPrototypeOf(clip, env.ctx.AVLayer ? env.ctx.AVLayer.prototype : Object.getPrototypeOf(clip));
  clip.source = { mainSource: {} }; clip.enabled = true;
  comp.time = 3;
  return clip;
}

test("Null with nothing selected also takes the length of the clip under the playhead (nothing linked)", () => {
  const { env, comp } = setup();
  const clip = clipUnderPlayhead(env, comp);
  const r = env.call("newLayer", { kind: "null" });
  assert.equal(r.ok, true, r.error);
  const l = comp.layers.find((x) => x.name === r.data.name);
  assert.deepEqual([l.inPoint, l.outPoint], [2, 8]);
  assert.equal(r.data.linked, 0); assert.equal(clip.parent, null);
});

test("Clipboard image / image from a link: covers the clip under the playhead and sits right above it", () => {
  const { env, comp } = setup();
  const below = comp.addLayer("Background", { inPoint: 0, outPoint: 20 });
  const clip = clipUnderPlayhead(env, comp);
  comp.layers.splice(comp.layers.indexOf(clip), 1); comp.layers.unshift(clip); // the clip is the top layer
  class File { constructor(p) { this.fsName = p; this.exists = true; this.displayName = p.split("/").pop(); } }
  env.ctx.File = File;
  env.ctx.ImportOptions = class { constructor(f) { this.file = f; } canImportAs() { return true; } };
  env.ctx.ImportAsType = { FOOTAGE: 1 };
  env.ctx.app.project.importFile = (io) => ({ name: io.file.displayName, mainSource: { isStill: true } });
  comp.layers.add = (item) => { const l = new Layer(comp, item.name, { inPoint: 0, outPoint: 5 }); comp.layers.push(l); return l; }; // even if AE put it at the bottom
  const r = env.call("importAndPlace", { path: "/x/Clipboard.png" });
  assert.equal(r.ok, true, r.error);
  const img = comp.layers.find((l) => l.name === "Clipboard.png");
  assert.deepEqual([img.inPoint, img.outPoint], [2, 8], "same length as the clip");
  assert.equal(comp.layers.indexOf(img), comp.layers.indexOf(clip) - 1, "directly above the clip");
  assert.equal(r.data.clip, "Clip");
  assert.ok(comp.layers.indexOf(below) > comp.layers.indexOf(img));
});
