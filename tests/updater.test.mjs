// Update system: boot state machine, signed manifests, download + verify + stage, rollback.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { pipeline } from "node:stream";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const BS = require("../shell/boot-state.js");
const { loadPanel } = require("./harness.cjs");

test("semver compare", () => {
  assert.equal(BS.compare("1.10.0", "1.9.9"), 1);
  assert.equal(BS.compare("1.0.0", "1.0.0-beta.2"), 1);
  assert.equal(BS.compare("1.0.0-beta.10", "1.0.0-beta.2"), 1);
  assert.equal(BS.compare("v2.0.0", "2.0.0"), 0);
  assert.equal(BS.compare("1.2.3", "1.3.0"), -1);
});

test("boot: pending activates, healthy resets, failed starts roll back", () => {
  const has = (v) => ["1.1.0", "1.2.0"].includes(v);
  let d = BS.decide({}, { builtinVersion: "1.0.0", hasVersion: has });
  assert.equal(d.load.source, "builtin");
  d = BS.decide(BS.requestVersion(d.state, "1.1.0"), { builtinVersion: "1.0.0", hasVersion: has });
  assert.deepEqual(d.load, { source: "installed", version: "1.1.0" });
  assert.equal(d.events[0].type, "activated");
  let s = BS.markHealthy(d.state, "1.1.0");
  assert.equal(s.attempts, 0);
  // 1.2.0 gets staged but never reports healthy
  s = BS.requestVersion(s, "1.2.0");
  d = BS.decide(s, { builtinVersion: "1.0.0", hasVersion: has }); assert.equal(d.load.version, "1.2.0");
  d = BS.decide(d.state, { builtinVersion: "1.0.0", hasVersion: has }); assert.equal(d.load.version, "1.2.0");
  d = BS.decide(d.state, { builtinVersion: "1.0.0", hasVersion: has });
  assert.equal(d.load.version, "1.1.0", "rolled back to previous");
  assert.equal(d.events[0].type, "rolled-back");
  assert.deepEqual(d.state.failed, ["1.2.0"]);
});

test("boot: missing files fall back; newer installer wins", () => {
  let d = BS.decide({ active: "1.5.0" }, { builtinVersion: "1.0.0", hasVersion: () => false });
  assert.equal(d.load.source, "builtin");
  d = BS.decide({ active: "1.1.0" }, { builtinVersion: "1.3.0", hasVersion: () => true });
  assert.equal(d.load.source, "builtin");
  assert.equal(d.events[0].type, "builtin-newer");
  d = BS.decide({ active: "1.1.0", pending: "builtin" }, { builtinVersion: "1.0.0", hasVersion: () => true });
  assert.equal(d.load.source, "builtin", "restore to built-in");
});

/* ---------------------------------------------------------------- end-to-end against a fake GitHub */
function makeRelease(dir, version, key, tamper = {}) {
  const payload = path.join(dir, "payload-src");
  fs.mkdirSync(path.join(payload, "js"), { recursive: true });
  fs.writeFileSync(path.join(payload, "payload.json"), JSON.stringify({ version, scripts: ["js/a.js"], styles: [], host: [] }));
  fs.writeFileSync(path.join(payload, "js/a.js"), "/* new */");
  const zip = path.join(dir, `dptoolkit-payload-${version}.zip`);
  execFileSync("zip", ["-r", "-q", zip, "."], { cwd: payload });
  const sha = crypto.createHash("sha256").update(fs.readFileSync(zip)).digest("hex");
  const size = fs.statSync(zip).size;
  if (tamper.zip) fs.appendFileSync(zip, "x"); // corrupt after signing
  const m = { schema: 1, name: "DPtoolkit", bundleId: "com.dptoolkit.toolkit", version, notes: "### Added\n- thing",
    payload: { asset: path.basename(zip), sha256: sha, size },
    shell: { version: "1.0.0", asset: "dptoolkit-shell-1.0.0.zip", sha256: "1".repeat(64), size: 1 } };
  const text = JSON.stringify(m, null, 2);
  fs.writeFileSync(path.join(dir, "update-manifest.json"), tamper.manifest ? text.replace("thing", "evil") : text);
  fs.writeFileSync(path.join(dir, "update-manifest.json.sig"), crypto.sign(null, Buffer.from(text), key).toString("base64"));
  fs.writeFileSync(path.join(dir, "dptoolkit-shell-1.0.0.zip"), "x");
}

async function withServer(dir, tag, fn) {
  const srv = http.createServer((req, res) => {
    const base = `http://127.0.0.1:${srv.address().port}`;
    if (req.url === "/repos/me/lumo/releases/latest") {
      res.setHeader("content-type", "application/json");
      return res.end(JSON.stringify({ tag_name: tag, html_url: base, body: "notes", assets: fs.readdirSync(dir).filter((n) => !fs.statSync(path.join(dir, n)).isDirectory()).map((n) => ({ name: n, browser_download_url: `${base}/dl/${n}` })) }));
    }
    if (req.url.startsWith("/dl/")) {
      // emulate GitHub's redirect to object storage
      if (!req.url.includes("?r")) { res.writeHead(302, { location: req.url + "?r" }); return res.end(); }
      const f = path.join(dir, decodeURIComponent(req.url.slice(4).replace("?r", "")));
      if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
      res.setHeader("content-length", fs.statSync(f).size);
      return pipeline(fs.createReadStream(f), res, () => {});
    }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  try { return await fn(`http://127.0.0.1:${srv.address().port}`); } finally { srv.close(); }
}

function panel(pub, api) {
  return loadPanel(["core/env.js", "services/updater.js"], { config: { publicKeys: [pub], githubApi: api, updateRepo: "me/lumo" }, version: "1.0.0" });
}

test("check + install a signed update, then activate it", async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const pub = publicKey.export({ type: "spki", format: "pem" }).toString();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-rel-"));
  makeRelease(dir, "1.1.0", privateKey);
  await withServer(dir, "v1.1.0", async (api) => {
    const { L, window } = panel(pub, api);
    window.DP_BOOT.shell.bundleId = "com.dptoolkit.toolkit";
    let announced = null;
    L.bus.on("update:available", (i) => { announced = i; });
    const info = await L.updater.check({ manual: true });
    assert.equal(info.version, "1.1.0");
    assert.ok(announced, "update:available emitted");
    assert.equal(info.shellUrl, null, "shell not newer → not downloaded");
    await L.updater.install(info);
    assert.equal(L.updater.state.status, "ready");
    assert.ok(fs.existsSync(path.join(L.paths.versions, "1.1.0", "payload.json")));
    const st = L.boot.readState();
    assert.equal(st.pending, "1.1.0");
    const d = BS.decide(st, { builtinVersion: "1.0.0", hasVersion: (v) => fs.existsSync(path.join(L.paths.versions, v, "payload.json")) });
    assert.deepEqual(d.load, { source: "installed", version: "1.1.0" });
  });
});

test("rejects bad signatures, wrong keys and corrupted downloads", async () => {
  const good = crypto.generateKeyPairSync("ed25519"), evil = crypto.generateKeyPairSync("ed25519");
  const pub = good.publicKey.export({ type: "spki", format: "pem" }).toString();
  for (const [label, key, tamper, re] of [
    ["tampered manifest", good.privateKey, { manifest: true }, /signature/i],
    ["signed by another key", evil.privateKey, {}, /signature/i],
    ["corrupted payload", good.privateKey, { zip: true }, /checksum|size/i]
  ]) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-rel-"));
    makeRelease(dir, "1.2.0", key, tamper);
    await withServer(dir, "v1.2.0", async (api) => {
      const { L, window } = panel(pub, api);
      window.DP_BOOT.shell.bundleId = "com.dptoolkit.toolkit";
      if (tamper.zip) {
        const info = await L.updater.check({ manual: true });
        await assert.rejects(L.updater.install(info), re, label);
        assert.ok(!fs.existsSync(path.join(L.paths.versions, "1.2.0")), "nothing staged");
        assert.equal(L.boot.readState().pending, undefined);
      } else {
        await assert.rejects(L.updater.check({ manual: true }), re, label);
      }
    });
  }
});

test("already up to date and tag/manifest mismatch", async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const pub = publicKey.export({ type: "spki", format: "pem" }).toString();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-rel-"));
  makeRelease(dir, "1.0.0", privateKey);
  await withServer(dir, "v1.0.0", async (api) => {
    const { L, window } = panel(pub, api);
    window.DP_BOOT.shell.bundleId = "com.dptoolkit.toolkit";
    assert.equal(await L.updater.check({ manual: true }), null);
    assert.equal(L.updater.state.status, "uptodate");
  });
  await withServer(dir, "v9.9.9", async (api) => {
    const { L, window } = panel(pub, api);
    window.DP_BOOT.shell.bundleId = "com.dptoolkit.toolkit";
    await assert.rejects(L.updater.check({ manual: true }), /disagree/);
  });
});
