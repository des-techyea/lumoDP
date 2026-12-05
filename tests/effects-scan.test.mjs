// After Effects builds the whole effects list every time app.effects is read. The Twixtor check used
// to read it twice per effect (minutes with many plug-ins). It must read it once, and only once per session.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const M = require("./ae-mock.cjs");

test("twixtorInfo reads app.effects once and remembers the answer", () => {
  const env = M.makeContext();
  let reads = 0;
  const N = 3000;
  Object.defineProperty(env.ctx.app, "effects", { configurable: true, get() {
    reads++;
    const list = [];
    for (let i = 0; i < N; i++) list.push({ displayName: "Effect " + i, matchName: "ADBE Fx " + i });
    list.push({ displayName: "Twixtor Pro", matchName: "REVisionEffects TwixtorPro" });
    return list;
  } });
  const t0 = Date.now();
  const r = env.call("twixtorInfo", {});
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.data.effects, [{ name: "Twixtor Pro", matchName: "REVisionEffects TwixtorPro" }]);
  assert.equal(reads, 1, "the list is built once (it was 6001 times)");
  assert.ok(Date.now() - t0 < 8000, "no long scan");
  const again = env.call("twixtorInfo", {});
  assert.equal(again.data.cached, true);
  assert.equal(reads, 1, "second time: no scan at all");
});
