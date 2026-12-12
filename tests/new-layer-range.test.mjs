// Every "New layer" tool (Text, Adjust, Solid, Null, Shape, Camera, Light, Clipboard) uses one rule:
// selected clip(s) -> exactly their start and end; nothing selected -> the whole comp (frame 0 to the end).
// The layers here behave like After Effects: an impossible in/out point throws instead of being accepted.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const M = require("./ae-mock.cjs");
const { CompItem, Layer } = M;

const COMP_DUR = 20;

/** AE rules: in < out, in >= startTime, out <= startTime + source length (layers with a source); startTime moves both. */
function strict(layer, srcDur) {
  let i = layer.inPoint, o = layer.outPoint, st = layer.startTime;
  Object.defineProperty(layer, "inPoint", { configurable: true, get: () => i, set(v) {
    if (v >= o - 1e-9) throw new Error("in point after out point");
    if (v < st - 1e-9) throw new Error("in point before the layer starts");
    i = v; } });
  Object.defineProperty(layer, "outPoint", { configurable: true, get: () => o, set(v) {
    if (v <= i + 1e-9) throw new Error("out point before in point");
    if (srcDur != null && v > st + srcDur + 1e-9) throw new Error("out point past the end of the source");
    o = v; } });
  Object.defineProperty(layer, "startTime", { configurable: true, get: () => st, set(v) { const d = v - st; st = v; i += d; o += d; } });
  return layer;
}

function setup() {
  const env = M.makeContext();
  const comp = new CompItem({ fps: 25, duration: COMP_DUR });
  env.ctx.app.project.activeItem = comp;
  Layer.prototype.moveBefore = function (o) { const a = this.containingComp.layers; a.splice(a.indexOf(this), 1); a.splice(a.indexOf(o), 0, this); };
  const make = (name, srcDur) => { const l = strict(new Layer(comp, name, { inPoint: 0, outPoint: COMP_DUR }), srcDur); comp.layers.unshift(l); return l; };
  comp.layers.addSolid = (color, name) => make(name, COMP_DUR);
  comp.layers.addNull = () => { const l = make("Null", COMP_DUR); l.nullLayer = true; return l; };
  comp.layers.addText = () => make("Text", null);
  comp.layers.addShape = () => make("Shape Layer", null);
  comp.layers.addCamera = (name) => make(name, null);
  comp.layers.addLight = (name) => make(name, null);
  // clipboard image: AE gives a still a default length (here 5 s); a still can be stretched to any length
  class File { constructor(p) { this.fsName = p; this.exists = true; this.displayName = p.split("/").pop(); } }
  env.ctx.File = File;
  env.ctx.ImportOptions = class { constructor(f) { this.file = f; } canImportAs() { return true; } };
  env.ctx.ImportAsType = { FOOTAGE: 1 };
  env.ctx.app.project.importFile = (io) => ({ name: io.file.displayName, mainSource: { isStill: true } });
  comp.layers.add = (item) => { const l = strict(new Layer(comp, item.name, { inPoint: 0, outPoint: 5 }), null); comp.layers.unshift(l); return l; };

  // the timeline: A is the FIRST clip and sits under the playhead; B and C start and end elsewhere
  const clip = (name, inPoint, outPoint) => {
    const l = comp.addLayer(name, { inPoint, outPoint });
    l.source = { mainSource: {} }; l.enabled = true;
    return l;
  };
  const A = clip("Clip A", 0, 5), B = clip("Clip B", 7, 13), C = clip("Clip C", 12.4, 19.6);
  comp.time = 3; // playhead over clip A
  return { env, comp, A, B, C };
}

const TOOLS = {
  Text: (env) => env.call("newLayer", { kind: "text" }),
  Adjust: (env) => env.call("newLayer", { kind: "adjustment" }),
  Solid: (env) => env.call("newLayer", { kind: "solid", color: [1, 1, 1] }),
  Null: (env) => env.call("newLayer", { kind: "null" }),
  Shape: (env) => env.call("newLayer", { kind: "shape", shape: "empty" }),
  Camera: (env) => env.call("newLayer", { kind: "camera" }),
  Light: (env) => env.call("newLayer", { kind: "light", lightType: "point" }),
  Clipboard: (env) => env.call("importAndPlace", { path: "/x/Clipboard " + Math.random().toString(36).slice(2) + ".png", fit: true })
};

function select(comp, ...layers) {
  for (const l of comp.layers) l.selected = false;
  for (const l of layers) l.selected = true;
}
function created(comp, before) { return comp.layers.find((l) => !before.includes(l)); }
function run(tool, env, comp) {
  const before = comp.layers.slice();
  const r = TOOLS[tool](env);
  assert.equal(r.ok, true, `${tool}: ${r.error}`);
  return created(comp, before);
}
const range = (l) => [+l.inPoint.toFixed(6), +l.outPoint.toFixed(6)];

for (const tool of Object.keys(TOOLS)) {
  test(`${tool}: a selected clip that is not the first one -> exactly that clip's start and length`, () => {
    const { env, comp, B } = setup();
    select(comp, B);
    const l = run(tool, env, comp);
    assert.deepEqual(range(l), [7, 13], "start and end of Clip B, not of the first clip");
    assert.equal(l.startTime, 0);
    assert.ok(comp.layers.indexOf(l) < comp.layers.indexOf(B), "stacked above the clip");
  });

  test(`${tool}: switching to another clip uses the new clip, nothing stale`, () => {
    const { env, comp, B, C } = setup();
    select(comp, B);
    assert.deepEqual(range(run(tool, env, comp)), [7, 13]);
    select(comp, C); // the user clicks another clip
    assert.deepEqual(range(run(tool, env, comp)), [12.4, 19.6], "Clip C's own start and length");
    select(comp, B); // and back again
    assert.deepEqual(range(run(tool, env, comp)), [7, 13]);
  });

  test(`${tool}: nothing selected -> the whole composition (frame 0 to the end), not the clip under the playhead`, () => {
    const { env, comp } = setup();
    select(comp);
    const l = run(tool, env, comp);
    assert.deepEqual(range(l), [0, COMP_DUR]);
  });

  test(`${tool}: after creating one layer, deselecting everything again gives the whole comp`, () => {
    const { env, comp, B } = setup();
    select(comp, B);
    run(tool, env, comp); // the new layer is now selected
    select(comp); // the user clicks into empty space
    assert.deepEqual(range(run(tool, env, comp)), [0, COMP_DUR]);
  });

  test(`${tool}: several clips selected -> from the earliest start to the latest end`, () => {
    const { env, comp, A, C } = setup();
    select(comp, C, A);
    assert.deepEqual(range(run(tool, env, comp)), [0, 19.6]);
  });

  test(`${tool}: a clip that sticks out of the comp is clamped to the comp instead of being ignored`, () => {
    const { env, comp } = setup();
    const early = comp.addLayer("Early", { inPoint: -3, outPoint: 6 }), late = comp.addLayer("Late", { inPoint: 15, outPoint: 30 });
    select(comp, early);
    assert.deepEqual(range(run(tool, env, comp)), [0, 6]);
    select(comp, late);
    assert.deepEqual(range(run(tool, env, comp)), [15, COMP_DUR]);
  });

  test(`${tool}: a reversed clip (in point after out point) still gives its real range`, () => {
    const { env, comp } = setup();
    const rev = comp.addLayer("Reversed", { inPoint: 11, outPoint: 4 });
    select(comp, rev);
    assert.deepEqual(range(run(tool, env, comp)), [4, 11]);
  });
}

test("Toast data: newLayer reports the clips and the real length", () => {
  const { env, comp, B } = setup();
  select(comp, B);
  const r = env.call("newLayer", { kind: "adjustment" });
  assert.equal(r.data.clips, 1); assert.equal(r.data.length, 6);
  select(comp);
  const r2 = env.call("newLayer", { kind: "camera" });
  assert.equal(r2.data.clips, 0); assert.equal(r2.data.length, COMP_DUR);
});

test("Clipboard reports the clip it covers", () => {
  const { env, comp, B } = setup();
  select(comp, B);
  const r = TOOLS.Clipboard(env);
  assert.equal(r.data.clips, 1); assert.equal(r.data.clip, "Clip B"); assert.equal(r.data.length, 6);
});
