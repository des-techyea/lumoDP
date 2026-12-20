/*
 * A small, behaviour-faithful mock of the After Effects scripting DOM — just enough to run the
 * DPtoolkit host engine (app/jsx/*.jsx) inside Node and verify keyframe maths and bookkeeping.
 * It is NOT a replacement for testing inside After Effects (see docs/TESTING.md).
 */
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const KIT = { LINEAR: 6612, BEZIER: 6613, HOLD: 6614 };
const PT = { PROPERTY: 6212, INDEXED_GROUP: 6213, NAMED_GROUP: 6214 };
const PVT = {
  NO_VALUE: 6412, ThreeD_SPATIAL: 6413, ThreeD: 6414, TwoD_SPATIAL: 6415, TwoD: 6416, OneD: 6417,
  COLOR: 6418, CUSTOM_VALUE: 6419, MARKER: 6420, LAYER_INDEX: 6421, MASK_INDEX: 6422, SHAPE: 6423, TEXT_DOCUMENT: 6424
};
const EPS = 1e-6;

class KeyframeEase { constructor(speed, influence) { this.speed = speed; this.influence = influence; } }

function clone(v) { return Array.isArray(v) ? v.slice() : (v && typeof v === "object" ? JSON.parse(JSON.stringify(v)) : v); }

function easeCount(p) {
  if (p.isSpatial) return 1;
  if (p.propertyValueType === PVT.TwoD) return 2;
  if (p.propertyValueType === PVT.ThreeD) return 3;
  return 1;
}

class Property {
  constructor(name, matchName, pvt, value, opts = {}) {
    this.name = name; this.matchName = matchName; this.propertyType = PT.PROPERTY;
    this.propertyValueType = pvt; this.isSpatial = !!opts.spatial; this._value = clone(value);
    this.keys = []; this.selectedKeys = []; this.expression = ""; this.expressionEnabled = false;
    this.dimensionsSeparated = false; this.canVaryOverTime = true; this.parentProperty = null;
    this._evaluator = null;
  }
  get numKeys() { return this.keys.length; }
  get value() { return this.numKeys ? this.valueAtTime(0, true) : clone(this._value); }
  _k(i) { if (i < 1 || i > this.keys.length) throw new Error(`key index ${i} out of range on ${this.name}`); return this.keys[i - 1]; }
  _sort() { this.keys.sort((a, b) => a.t - b.t); }
  keyTime(i) { return this._k(i).t; }
  keyValue(i) { return clone(this._k(i).v); }
  _defaultEase() { const n = easeCount(this); return Array.from({ length: n }, () => new KeyframeEase(0, 16.666667)); }
  addKey(t) {
    const hit = this.keys.findIndex((k) => Math.abs(k.t - t) < EPS);
    if (hit >= 0) return hit + 1;
    const k = { t, v: this.valueAtTime(t, true), inI: KIT.LINEAR, outI: KIT.LINEAR, inE: this._defaultEase(), outE: this._defaultEase(),
      tc: false, ta: false, sit: this.isSpatial ? [0, 0] : undefined, sot: this.isSpatial ? [0, 0] : undefined, sc: false, sa: false, rv: false, lb: 0 };
    this.keys.push(k); this._sort();
    return this.keys.indexOf(k) + 1;
  }
  setValueAtKey(i, v) { this._k(i).v = clone(v); }
  setValueAtTime(t, v) { const i = this.addKey(t); this.setValueAtKey(i, v); }
  setValuesAtTimes(times, values) { for (let i = 0; i < times.length; i++) { const ki = this.addKey(times[i]); this.setValueAtKey(ki, values[i]); } }
  setValue(v) { if (this.numKeys) throw new Error("setValue on animated property"); this._value = clone(v); }
  removeKey(i) { this._k(i); this.keys.splice(i - 1, 1); }
  nearestKeyIndex(t) { let best = 1, d = Infinity; this.keys.forEach((k, i) => { if (Math.abs(k.t - t) < d) { d = Math.abs(k.t - t); best = i + 1; } }); return best; }
  valueAtTime(t, pre) {
    if (!pre && this._evaluator) return this._evaluator(t);
    if (!this.keys.length) return clone(this._value);
    if (t <= this.keys[0].t) return clone(this.keys[0].v);
    const last = this.keys[this.keys.length - 1];
    if (t >= last.t) return clone(last.v);
    for (let i = 0; i < this.keys.length - 1; i++) {
      const a = this.keys[i], b = this.keys[i + 1];
      if (t >= a.t && t <= b.t) {
        if (a.outI === KIT.HOLD) return clone(a.v);
        const u = (t - a.t) / (b.t - a.t);
        if (Array.isArray(a.v)) return a.v.map((x, d) => x + (b.v[d] - x) * u);
        if (typeof a.v === "number") return a.v + (b.v - a.v) * u;
        return clone(a.v);
      }
    }
  }
  keyInInterpolationType(i) { return this._k(i).inI; }
  keyOutInterpolationType(i) { return this._k(i).outI; }
  setInterpolationTypeAtKey(i, inI, outI) { const k = this._k(i); k.inI = inI; k.outI = outI === undefined ? inI : outI; }
  keyInTemporalEase(i) { return this._k(i).inE.map((e) => new KeyframeEase(e.speed, e.influence)); }
  keyOutTemporalEase(i) { return this._k(i).outE.map((e) => new KeyframeEase(e.speed, e.influence)); }
  setTemporalEaseAtKey(i, inE, outE) {
    const n = easeCount(this);
    if (inE.length !== n || (outE && outE.length !== n)) throw new Error(`ease array length ${inE.length} != ${n} on ${this.name}`);
    for (const e of inE.concat(outE || [])) if (!(e instanceof KeyframeEase)) throw new Error("not a KeyframeEase");
    for (const e of inE.concat(outE || [])) if (e.influence < 0.1 || e.influence > 100) throw new Error("influence out of range " + e.influence);
    const k = this._k(i); k.inE = inE.map((e) => ({ speed: e.speed, influence: e.influence })); k.outE = (outE || inE).map((e) => ({ speed: e.speed, influence: e.influence }));
  }
  keyTemporalContinuous(i) { return this._k(i).tc; }
  keyTemporalAutoBezier(i) { return this._k(i).ta; }
  setTemporalContinuousAtKey(i, v) { this._k(i).tc = v; }
  setTemporalAutoBezierAtKey(i, v) { this._k(i).ta = v; }
  _spatial() { if (!this.isSpatial) throw new Error("not spatial"); }
  keyInSpatialTangent(i) { this._spatial(); return clone(this._k(i).sit); }
  keyOutSpatialTangent(i) { this._spatial(); return clone(this._k(i).sot); }
  setSpatialTangentsAtKey(i, a, b) { this._spatial(); const k = this._k(i); k.sit = clone(a); k.sot = clone(b); }
  keySpatialContinuous(i) { this._spatial(); return this._k(i).sc; }
  keySpatialAutoBezier(i) { this._spatial(); return this._k(i).sa; }
  setSpatialContinuousAtKey(i, v) { this._spatial(); this._k(i).sc = v; }
  setSpatialAutoBezierAtKey(i, v) { this._spatial(); this._k(i).sa = v; }
  keyRoving(i) { this._spatial(); return this._k(i).rv; }
  setRovingAtKey(i, v) { this._spatial(); if (i === 1 || i === this.numKeys) throw new Error("roving not allowed on first/last key"); this._k(i).rv = v; }
  keyLabel(i) { return this._k(i).lb; }
  setLabelAtKey(i, v) { this._k(i).lb = v; }
  propertyGroup(n) { let p = this; for (let i = 0; i < (n || 1); i++) p = p.parentProperty; return p; }
  get propertyDepth() { let d = 0, p = this.parentProperty; while (p) { d++; p = p.parentProperty; } return d; }
  get propertyIndex() { const p = this.parentProperty; if (!p || !p.props) return undefined; const i = p.props.indexOf(this); return i >= 0 ? i + 1 : undefined; }
  _clone() {
    const p = new Property(this.name, this.matchName, this.propertyValueType, this._value, { spatial: this.isSpatial });
    p.keys = JSON.parse(JSON.stringify(this.keys)); return p;
  }
}

class PropertyGroup {
  constructor(name, matchName, type = PT.NAMED_GROUP) { this.name = name; this.matchName = matchName; this.propertyType = type; this.props = []; this.parentProperty = null; }
  get numProperties() { return this.props.length; }
  get propertyIndex() { const p = this.parentProperty; if (!p || !p.props) return undefined; const i = p.props.indexOf(this); return i >= 0 ? i + 1 : undefined; }
  property(x) {
    if (typeof x === "number") return this.props[x - 1] || null;
    return this.props.find((p) => p.name === x || p.matchName === x) || null;
  }
  add(p) { p.parentProperty = this; this.props.push(p); return p; }
  /** Effects: only the ones the mock knows count as installed. */
  canAddProperty(matchName) { return this.matchName === "ADBE Effect Parade" ? !!EFFECT_FACTORY[matchName] : true; }
  addProperty(matchName) {
    const g = EFFECT_FACTORY[matchName] ? EFFECT_FACTORY[matchName]() : new PropertyGroup(matchName, matchName);
    g.remove = () => { const i = this.props.indexOf(g); if (i >= 0) this.props.splice(i, 1); };
    return this.add(g);
  }
  _clone() {
    const g = new PropertyGroup(this.name, this.matchName, this.propertyType);
    for (const p of this.props) { const c = p._clone(); if (p.remove) c.remove = () => { const i = g.props.indexOf(c); if (i >= 0) g.props.splice(i, 1); }; g.add(c); }
    return g;
  }
}

const EFFECT_FACTORY = {
  "ADBE Gaussian Blur 2": () => {
    const g = new PropertyGroup("Gaussian Blur", "ADBE Gaussian Blur 2", PT.INDEXED_GROUP);
    g.add(new Property("Blurriness", "ADBE Gaussian Blur 2-0001", PVT.OneD, 0));
    return g;
  },
  "ADBE Point3D Control": () => {
    const g = new PropertyGroup("3D Point Control", "ADBE Point3D Control", PT.INDEXED_GROUP);
    g.add(new Property("3D Point", "ADBE Point3D Control-0001", PVT.ThreeD_SPATIAL, [0, 0, 0], { spatial: true }));
    return g;
  }
};

class Layer extends PropertyGroup {
  constructor(comp, name, opts = {}) {
    super(name, "ADBE AV Layer");
    this.containingComp = comp;
    this.inPoint = opts.inPoint || 0; this.outPoint = opts.outPoint || comp.duration; this.startTime = opts.startTime || 0;
    this.selected = false; this.stretch = 100; this.parent = null; this.threeDLayer = false;
    const tr = this.add(new PropertyGroup("Transform", "ADBE Transform Group"));
    tr.add(new Property("Anchor Point", "ADBE Anchor Point", PVT.ThreeD_SPATIAL, [960, 540, 0], { spatial: true }));
    tr.add(new Property("Position", "ADBE Position", PVT.ThreeD_SPATIAL, [960, 540, 0], { spatial: true }));
    tr.add(new Property("Scale", "ADBE Scale", PVT.ThreeD, [100, 100, 100]));
    tr.add(new Property("Rotation", "ADBE Rotate Z", PVT.OneD, 0));
    tr.add(new Property("Opacity", "ADBE Opacity", PVT.OneD, 100));
    this.add(new PropertyGroup("Effects", "ADBE Effect Parade", PT.INDEXED_GROUP));
    this.add(new PropertyGroup("Masks", "ADBE Mask Parade", PT.INDEXED_GROUP));
    const mk = new Property("Marker", "ADBE Marker", PVT.MARKER, null);
    this.add(mk);
    this.transform = {
      get anchorPoint() { return tr.property("ADBE Anchor Point"); },
      get position() { return tr.property("ADBE Position"); },
      get scale() { return tr.property("ADBE Scale"); },
      get rotation() { return tr.property("ADBE Rotate Z"); },
      get opacity() { return tr.property("ADBE Opacity"); }
    };
  }
  get index() { return this.containingComp.layers.indexOf(this) + 1; }
  applyPreset(file) {
    const def = PRESETS[file.fsName];
    if (!def) throw new Error("unknown preset " + file.fsName);
    if (!this.selected) throw new Error("applyPreset requires the layer to be selected");
    const others = this.containingComp.layers.filter((l) => l.selected && l !== this);
    if (others.length) throw new Error("applyPreset would also hit other selected layers");
    def(this, this.containingComp.time);
    this.containingComp.log.push(["applyPreset", this.name, this.containingComp.time]);
  }
  duplicate() {
    const d = new Layer(this.containingComp, this.name + " dup", { inPoint: this.inPoint, outPoint: this.outPoint, startTime: this.startTime });
    d.props = []; for (const p of this.props) { const c = p._clone(); d.add(c); }
    const tr = d.property("ADBE Transform Group");
    d.transform = {
      get anchorPoint() { return tr.property("ADBE Anchor Point"); }, get position() { return tr.property("ADBE Position"); },
      get scale() { return tr.property("ADBE Scale"); }, get rotation() { return tr.property("ADBE Rotate Z"); }, get opacity() { return tr.property("ADBE Opacity"); }
    };
    const i = this.containingComp.layers.indexOf(this);
    this.containingComp.layers.splice(i, 0, d);
    return d;
  }
  remove() { const l = this.containingComp.layers; l.splice(l.indexOf(this), 1); }
}

class CompItem {
  constructor(opts = {}) {
    this.name = opts.name || "Comp 1"; this.frameRate = opts.fps || 30; this.frameDuration = 1 / this.frameRate;
    this.duration = opts.duration || 20; this.width = 1920; this.height = 1080; this._time = 0; this.layers = []; this.log = [];
  }
  get time() { return this._time; }
  set time(t) { if (t < 0) throw new Error("negative comp time"); this._time = t; }
  get numLayers() { return this.layers.length; }
  layer(i) { return this.layers[i - 1]; }
  get selectedLayers() { return this.layers.filter((l) => l.selected); }
  get selectedProperties() { return this._selectedProps || []; }
  addLayer(name, opts) { const l = new Layer(this, name, opts); this.layers.push(l); return l; }
}

const PRESETS = {};

function makeContext() {
  const undo = { open: 0, groups: [] };
  const app = {
    version: "25.0", project: { activeItem: null },
    beginUndoGroup(n) { if (undo.open) throw new Error("nested undo group"); undo.open++; undo.groups.push(n); },
    endUndoGroup() { undo.open--; },
    findMenuCommandId() { return 0; }, executeCommand() {}
  };
  class File { constructor(p) { this.fsName = p; this.displayName = path.basename(p); } get exists() { return !!PRESETS[this.fsName]; } }
  const ctx = {
    app, File, KeyframeEase, KeyframeInterpolationType: KIT, PropertyType: PT, PropertyValueType: PVT, CompItem,
    AVLayer: Layer, CameraLayer: class {}, LightLayer: class {}, TextLayer: class {}, ShapeLayer: class {},
    FootageItem: class {}, SolidSource: class {}, FolderItem: class {}, $: { os: "mock" }, Math
  };
  vm.createContext(ctx);
  ctx.$.global = vm.runInContext("this", ctx);
  const dir = path.join(__dirname, "..", "app", "jsx");
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith(".jsx")).sort()) {
    vm.runInContext(fs.readFileSync(path.join(dir, f), "utf8"), ctx, { filename: f });
  }
  const call = (name, args) => {
    const raw = vm.runInContext(`DPHost.run(${JSON.stringify(name)}, ${JSON.stringify(args || {})})`, ctx);
    const r = JSON.parse(raw);
    if (undo.open) throw new Error("undo group left open");
    return r;
  };
  return { ctx, app, undo, call };
}

module.exports = { makeContext, CompItem, Layer, Property, PropertyGroup, KeyframeEase, KIT, PVT, PT, PRESETS, EFFECT_FACTORY };
