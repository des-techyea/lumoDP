// Report a problem: private data is removed, and the report reaches a Discord webhook as message + .txt file.
import test from "node:test";
import assert from "node:assert/strict";
import https from "node:https";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { loadPanel } = require("./harness.cjs");

function panel(config) {
  const r = loadPanel(["core/env.js", "services/tools.js"], { config, version: "1.7.0" });
  const L = r.L;
  L.ui = { h: () => ({}), ico: () => ({}), toast: () => {}, dialog: async () => null };
  L.host = { call: async () => ({ ae: "25.2", build: "41" }) };
  const ctx = r.window;
  require("vm").runInContext(fs.readFileSync(path.join(import.meta.dirname, "../app/js/services/report.js"), "utf8"), require("vm").createContext(Object.assign(ctx, { window: ctx, Buffer, process, URL, setTimeout })));
  return L;
}

test("the report never contains the licence key, tokens, webhooks or the user's name", async () => {
  const L = panel({});
  L.log.info("activated DP-AB12-CD34-EF56-GH78 for " + os.homedir() + "/Movies/clip.mov");
  L.log.info("token eyJhbGciOiJFZERTQSJ9abcdef.eyJzdWIiOiJ4eXoiLCJleHAiOjF9abcdef.c2lnbmF0dXJlc2lnbmF0dXJl");
  L.log.info("hook https://discord.com/api/webhooks/123/abcDEF");
  L.report.noteError("Making captions failed", "whisper.cpp stopped");
  const rep = await L.report.build({ text: "Second clip got no captions", contact: "jonas#1" });
  assert.match(rep, /Second clip got no captions/);
  assert.match(rep, /DPtoolkit 1\.7\.0/);
  assert.match(rep, /After Effects: 25\.2 build 41/);
  assert.match(rep, /Making captions failed: whisper\.cpp stopped/);
  assert.doesNotMatch(rep, /DP-AB12/);
  assert.doesNotMatch(rep, /eyJhbGciOi/);
  assert.doesNotMatch(rep, /webhooks\/123/);
  assert.ok(!rep.includes(os.homedir()), "home folder replaced by ~");
  assert.match(rep, /~\/Movies\/clip\.mov/);
  const s = L.report.summary({ text: "@everyone help", contact: "jonas#1" }, rep);
  assert.ok(!/@everyone/.test(s.replace("@​everyone", "")), "no mass pings");
  assert.equal(L.report.canSend, false);
});

test("send posts a message and the report file to the webhook", { timeout: 20000 }, async (t) => {
  let key, cert;
  try {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rp-"));
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", path.join(dir, "k.pem"), "-out", path.join(dir, "c.pem"), "-days", "1", "-subj", "/CN=localhost"], { stdio: "ignore" });
    key = fs.readFileSync(path.join(dir, "k.pem")); cert = fs.readFileSync(path.join(dir, "c.pem"));
  } catch (e) { t.skip("openssl not available"); return; }
  const got = [];
  const server = https.createServer({ key, cert }, (req, res) => { let b = ""; req.on("data", (d) => { b += d; }); req.on("end", () => { got.push({ url: req.url, type: req.headers["content-type"], body: b }); res.writeHead(204); res.end(); }); });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const prev = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
  try {
    const L = panel({ report: { webhook: `https://127.0.0.1:${server.address().port}/api/webhooks/1/x` } });
    assert.equal(L.report.canSend, true);
    await L.report.send({ text: "Generate did nothing", contact: "jonas" });
    assert.equal(got.length, 1);
    assert.equal(got[0].url, "/api/webhooks/1/x");
    assert.match(got[0].type, /^multipart\/form-data; boundary=/);
    const json = JSON.parse(/name="payload_json"\r\nContent-Type: application\/json\r\n\r\n(.*)\r\n/.exec(got[0].body)[1]);
    assert.match(json.content, /Problem report.*DPtoolkit 1\.7\.0/);
    assert.match(json.content, /Generate did nothing/);
    assert.deepEqual(json.allowed_mentions, { parse: [] });
    assert.match(got[0].body, /filename="dptoolkit-report.txt"[\s\S]*DPTOOLKIT PROBLEM REPORT/);
    await assert.rejects(L.report.send({ text: "again" }), /Wait a minute/);
  } finally {
    if (prev === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED; else process.env.NODE_TLS_REJECT_UNAUTHORIZED = prev;
    server.close();
  }
});

test("the report shows the real licence state", async () => {
  const L = panel({});
  for (const [info, line] of [
    [{ state: "active", trial: false }, "Licence: activated"],
    [{ state: "active", trial: true }, "Licence: trial"],
    [{ state: "expired", trial: false }, "Licence: not activated (expired)"]
  ]) {
    L.license = { enabled: true, info: () => info };
    assert.ok((await L.report.build({ text: "x" })).split("\n").includes(line), line);
  }
});
