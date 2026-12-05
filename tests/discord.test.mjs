// Discord Rich Presence against a fake Discord IPC socket (same framing as the real Discord desktop app).
import test from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { loadPanel } = require("./harness.cjs");

function fakeDiscord(dir) {
  const got = [];
  const server = net.createServer((s) => {
    s.on("error", () => {}); // DPtoolkit may hang up first
    let buf = Buffer.alloc(0);
    s.on("data", (d) => {
      buf = Buffer.concat([buf, d]);
      while (buf.length >= 8) {
        const op = buf.readInt32LE(0), len = buf.readInt32LE(4);
        if (buf.length < 8 + len) break;
        const msg = JSON.parse(buf.slice(8, 8 + len).toString());
        buf = buf.slice(8 + len);
        got.push({ op, msg });
        const reply = (o) => { const j = Buffer.from(JSON.stringify(o)); const b = Buffer.alloc(8 + j.length); b.writeInt32LE(1, 0); b.writeInt32LE(j.length, 4); j.copy(b, 8); s.write(b); };
        if (op === 0) reply({ cmd: "DISPATCH", evt: "READY", data: { v: 1 } });
        else if (msg.cmd === "SET_ACTIVITY") reply({ cmd: "SET_ACTIVITY", evt: null, nonce: msg.nonce, data: {} });
      }
    });
  });
  const sockPath = path.join(dir, "discord-ipc-0");
  return { got, start: () => new Promise((r) => server.listen(sockPath, r)), stop: () => new Promise((r) => server.close(r)) };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 10000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return true; await wait(20); } return false; }

const CONFIG = { discord: { clientId: "1234567890", largeImage: "lumo", largeText: "DPtoolkit Toolkit", state: "All-in-one After Effects toolkit", buttonLabel: "Get DPtoolkit", buttonUrl: "https://example.com/lumo" } };

test("connects, says hello with the app ID and shows the activity", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dc-"));
  process.env.TMPDIR = dir;
  const d = fakeDiscord(dir); await d.start();
  const { L } = loadPanel(["config.js", "core/env.js", "services/discord.js"].filter((f) => f !== "config.js"), { config: CONFIG });
  L.discord.init();
  assert.ok(await until(() => d.got.some((g) => g.msg.cmd === "SET_ACTIVITY")), "activity sent");
  assert.deepEqual(d.got[0], { op: 0, msg: { v: 1, client_id: "1234567890" } });
  const a = d.got.find((g) => g.msg.cmd === "SET_ACTIVITY").msg.args.activity;
  assert.equal(a.state, "All-in-one After Effects toolkit");
  assert.match(a.details, /After Effects|layers/);
  assert.equal(a.assets.large_image, "lumo");
  assert.deepEqual(a.buttons, [{ label: "Get DPtoolkit", url: "https://example.com/lumo" }]);
  assert.ok(Math.abs(a.timestamps.start * 1000 - Date.now()) < 10000);
  assert.equal(L.discord.state.status, "connected");
  // switching it off clears the activity
  L.store.set("discord.enabled", false);
  assert.ok(await until(() => d.got.some((g) => g.msg.cmd === "SET_ACTIVITY" && !g.msg.args.activity)), "cleared");
  L.discord.stop();
  await d.stop();
});

test("waits quietly when Discord isn't running and connects when it starts", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dc-"));
  process.env.TMPDIR = dir;
  const { L } = loadPanel(["core/env.js", "services/discord.js"], { config: CONFIG });
  L.discord.init();
  assert.ok(await until(() => L.discord.state.status === "waiting"), "waiting");
  const d = fakeDiscord(dir); await d.start();
  L.discord.apply(); // what the 30 s retry does
  assert.ok(await until(() => L.discord.state.status === "connected"), "connected later");
  L.discord.stop();
  await d.stop();
});

test("does nothing without a Discord application ID", () => {
  const { L } = loadPanel(["core/env.js", "services/discord.js"], { config: {} });
  L.discord.init();
  assert.equal(L.discord.configured, false);
  assert.equal(L.discord.state.status, "unconfigured");
});

test("the activity never contains project or comp names", () => {
  const { L } = loadPanel(["core/env.js", "services/discord.js"], { config: CONFIG });
  L.status = { comp: { name: "Secret Client Comp" } };
  const text = JSON.stringify(L.discord.payload());
  assert.ok(!text.includes("Secret"));
});
