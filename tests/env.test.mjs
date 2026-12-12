// Shared panel helpers: downloads and the clipboard.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { loadPanel } = require("./harness.cjs");

function server(handler) {
  return new Promise((resolve) => {
    const s = http.createServer(handler).listen(0, "127.0.0.1", () => resolve({ s, url: `http://127.0.0.1:${s.address().port}` }));
  });
}

test("httpGet: a complete download resolves, a cut-off one is rejected and never passed on", async () => {
  const { L } = loadPanel(["core/env.js"]);
  const { s, url } = await server((req, res) => {
    if (req.url === "/ok") { res.writeHead(200, { "Content-Length": 5 }); res.end("hello"); return; }
    res.writeHead(200, { "Content-Length": 1000 });
    res.write("only a part");
    setTimeout(() => res.socket.destroy(), 30);
  });
  try {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-http-"));
    const ok = await L.httpGet(url + "/ok", { toFile: path.join(dir, "ok.bin") }).promise;
    assert.equal(ok.size, 5);
    assert.equal(fs.readFileSync(path.join(dir, "ok.bin"), "utf8"), "hello");
    await assert.rejects(L.httpGet(url + "/cut", { toFile: path.join(dir, "cut.bin") }).promise, /interrupted|incomplete|socket hang up|aborted|ECONNRESET/i);
    await assert.rejects(L.httpGet(url + "/cut").promise, /interrupted|incomplete|socket hang up|aborted|ECONNRESET/i);
  } finally { s.close(); }
});

test("httpGet: refuses a redirect from https to plain http", async () => {
  const { L } = loadPanel(["core/env.js"]);
  // Fake the first hop: an https request whose redirect points at http.
  const https = require("node:https");
  const orig = https.get;
  https.get = (u, o, cb) => {
    const { EventEmitter } = require("node:events");
    const req = new EventEmitter(); req.destroy = () => {};
    const res = new EventEmitter(); res.statusCode = 302; res.headers = { location: "http://example.invalid/file" }; res.resume = () => {};
    setImmediate(() => cb(res));
    return req;
  };
  try { await assert.rejects(L.httpGet("https://example.invalid/start").promise, /unencrypted/); }
  finally { https.get = orig; }
});

test("clipboard: text round-trips through the system clipboard unchanged", { skip: process.platform !== "darwin" && "macOS only" }, async () => {
  const { L } = loadPanel(["core/env.js"]);
  const before = await L.clipboard.readText();
  const sample = "cubic-bezier(0.4, 0, 0.2, 1) „Ümlaut“ — ✓";
  try {
    await L.clipboard.writeText(sample);
    assert.equal(await L.clipboard.readText(), sample);
  } finally { await L.clipboard.writeText(before); }
});
