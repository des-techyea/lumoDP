// Preset library persistence, organisation and import/export; graph library.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { loadPanel } = require("./harness.cjs");
const plain = (x) => JSON.parse(JSON.stringify(x)); // values from the sandbox realm

function fixtures() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-ffx-"));
  fs.mkdirSync(path.join(dir, "Pack/Zooms"), { recursive: true });
  const w = (p, c = "FFX") => { fs.writeFileSync(path.join(dir, p), c); return path.join(dir, p); };
  return {
    dir,
    single: [w("Glow.ffx"), w("Slide In.ae22.ffx"), w("notes.txt", "x")],
    pack: (w("Pack/Shake.ffx"), w("Pack/Shake.png", "PNG"), w("Pack/Zooms/Zoom In.ffx"), w("Pack/Zooms/Zoom Out.ffx"), path.join(dir, "Pack"))
  };
}
const panel = (dataPath) => loadPanel(["core/env.js", "services/library.js", "services/graphs.js"], { dataPath });

test("imports files and folders into permanent storage", () => {
  const fx = fixtures();
  const { L, data } = panel();
  L.library.load();
  const r1 = L.library.importPaths(fx.single, null);
  assert.equal(r1.added, 2);
  assert.deepEqual(plain(r1.skipped), ["notes.txt"]);
  const r2 = L.library.importPaths([fx.pack], null);
  assert.equal(r2.added, 3); assert.equal(r2.folders, 2);
  const names = plain(L.library.data.items.map((i) => i.name)).sort();
  assert.deepEqual(names, ["Glow", "Shake", "Slide In", "Zoom In", "Zoom Out"]);
  const shake = L.library.data.items.find((i) => i.name === "Shake");
  assert.ok(shake.preview, "adjacent PNG becomes the preview");
  for (const it of L.library.data.items) assert.ok(fs.existsSync(L.library.abs(it.file)), "copied into the library folder");
  // originals can disappear — the library keeps its own copies
  fs.rmSync(fx.dir, { recursive: true });
  L.store.flush();
  const again = panel(data);
  again.L.library.load();
  assert.equal(again.L.library.data.items.length, 5, "persisted across restarts");
  assert.ok(again.L.library.data.items.every((i) => fs.existsSync(again.L.library.abs(i.file))));
});

test("folders, rename, move, favorites, duplicate, reorder, search, delete", () => {
  const fx = fixtures();
  const { L } = panel(); const lib = L.library; lib.load();
  lib.importPaths(fx.single, null);
  const cat = lib.createFolder("Transitions");
  const sub = lib.createFolder("Whips", cat.id);
  const [a, b] = lib.data.items;
  lib.rename(a.id, "Glow Soft");
  lib.move([a.id, b.id], sub.id);
  assert.equal(lib.countIn(cat.id), 2);
  assert.deepEqual(plain(lib.breadcrumb(sub.id).map((f) => f.name)), ["Transitions", "Whips"]);
  assert.equal(lib.toggleFav(a.id), true);
  assert.equal(lib.favorites().length, 1);
  const copy = lib.duplicate(a.id);
  assert.equal(copy.name, "Glow Soft copy");
  assert.ok(fs.existsSync(lib.abs(copy.file)));
  lib.reorder(b.id, a.id);
  assert.deepEqual(plain(lib.children(sub.id).items.map((i) => i.name)), ["Slide In", "Glow Soft", "Glow Soft copy"]);
  assert.deepEqual(plain(lib.search("whips glow").map((i) => i.name)), ["Glow Soft", "Glow Soft copy"], "search matches folder names too");
  assert.throws(() => lib.moveFolder(cat.id, sub.id), /itself/);
  const file = lib.abs(copy.file);
  lib.remove(copy.id);
  assert.ok(!fs.existsSync(file));
  lib.deleteFolder(cat.id);
  assert.equal(lib.data.items.length, 0); assert.equal(lib.data.folders.length, 0);
});

test("export and re-import a library (merge and replace)", async () => {
  const fx = fixtures();
  const A = panel(); A.L.library.load();
  A.L.library.importPaths([fx.pack], null);
  A.L.library.toggleFav(A.L.library.data.items[0].id);
  const out = path.join(os.tmpdir(), `lib-${Date.now()}.lumolib`);
  const r = await A.L.library.exportLibrary(out);
  assert.equal(r.presets, 3);
  const B = panel(); B.L.library.load();
  B.L.library.importPaths(fx.single, null);
  const m = await B.L.library.importLibrary(out, "merge");
  assert.equal(m.added, 3);
  assert.equal(B.L.library.data.items.length, 5);
  assert.equal(B.L.library.favorites().length, 1);
  const rep = await B.L.library.importLibrary(out, "replace");
  assert.equal(rep.added, 3);
  assert.equal(B.L.library.data.items.length, 3);
  assert.ok(fs.readdirSync(B.L.paths.backups).some((f) => f.startsWith("presets-")), "backup created before replace");
});

test("a corrupt library file is kept aside, not overwritten silently", () => {
  const { L } = panel();
  fs.mkdirSync(L.paths.presets, { recursive: true });
  fs.writeFileSync(path.join(L.paths.presets, "library.json"), "{ broken");
  L.library.load();
  assert.ok(fs.readdirSync(L.paths.presets).some((f) => f.startsWith("library.json.corrupt-")));
});

test("graph library: bezier maths, save, favorite, export/import", () => {
  const { L } = panel(); L.graphs.load();
  const B = L.graphs.Bezier;
  assert.ok(Math.abs(B.yAt([0.42, 0, 0.58, 1], 0.5) - 0.5) < 1e-6);
  assert.ok(Math.abs(B.yAt([0, 0, 1, 1], 0.3) - 0.3) < 1e-6);
  assert.ok(B.yAt([0.34, 1.56, 0.64, 1], 0.6) > 1, "overshoot");
  assert.deepEqual(plain(B.round(B.reverse([0.42, 0, 1, 1]))), [0, 0, 0.58, 1]);
  assert.deepEqual(plain(B.parse("cubic-bezier(0.4, 0, 0.2, 1)")), [0.4, 0, 0.2, 1]);
  assert.equal(B.parse("cubic-bezier(1.4, 0, 0.2, 1)"), null, "x outside 0..1 rejected");
  const g = L.graphs.add("Snappy", [0.2, 0.9, 0.1, 1], "Mine");
  assert.ok(L.graphs.categories().includes("Mine"));
  assert.equal(L.graphs.toggleFav(g.id), true);
  assert.equal(L.graphs.toggleFav("b-linear"), true, "built-ins can be favorited");
  const out = path.join(os.tmpdir(), `graphs-${Date.now()}.json`);
  L.graphs.exportTo(out);
  const other = panel(); other.L.graphs.load();
  assert.equal(other.L.graphs.importFrom(out).added, 1);
  assert.throws(() => L.graphs.update("b-linear", { name: "x" }), /Built-in/);
});

test("moving the library: refuses a folder inside itself, keeps every preset when moved elsewhere", () => {
  const fx = fixtures();
  const { L } = panel();
  L.library.load();
  L.library.importPaths(fx.single, null);
  const root = L.library.root;
  assert.throws(() => L.library.relocate(root), /outside the current preset library/);
  assert.throws(() => L.library.relocate(path.join(root, "files")), /outside the current preset library/);
  assert.ok(!fs.existsSync(path.join(root, "DPtoolkit Presets")), "nothing was copied into the library itself");
  const dest = fs.mkdtempSync(path.join(os.tmpdir(), "dp-move-"));
  const target = L.library.relocate(dest);
  assert.equal(target, path.join(dest, "DPtoolkit Presets"));
  assert.equal(L.library.data.items.length, 2);
  for (const it of L.library.data.items) assert.ok(fs.existsSync(L.library.abs(it.file)), it.file);
});
