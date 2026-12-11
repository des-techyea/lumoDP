// Integrity guard: a signed payload passes; a modified, removed or re-signed file locks DPtoolkit.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import vm from "node:vm";

const SRC = fs.readFileSync(new URL("../app/js/core/integrity.js", import.meta.url), "utf8");

function signManifest(dir, priv) {
  const files = {};
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const abs = path.join(d, e.name);
      if (e.isDirectory()) walk(abs);
      else if (/\.(js|jsx)$/.test(e.name)) files[path.relative(dir, abs).split(path.sep).join("/")] = crypto.createHash("sha256").update(fs.readFileSync(abs)).digest("hex");
    }
  };
  walk(dir);
  const text = JSON.stringify({ schema: 1, algo: "sha256", files }, null, 2);
  fs.writeFileSync(path.join(dir, "integrity.json"), text);
  fs.writeFileSync(path.join(dir, "integrity.json.sig"), crypto.sign(null, Buffer.from(text, "utf8"), priv).toString("base64") + "\n");
}

// Run the real integrity.js against a payload dir and return window.DP_INTEGRITY.
function evaluate(dir, publicKeys, isProtected) {
  const window = { DPtoolkit: { node: { fs, path, crypto }, paths: { payload: dir }, config: { publicKeys, protected: isProtected } } };
  const ctx = vm.createContext({ window, Buffer, Object, String, JSON });
  vm.runInContext(SRC, ctx, { filename: "integrity.js" });
  return window.DP_INTEGRITY;
}

function freshPayload() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-int-"));
  fs.writeFileSync(path.join(dir, "config.js"), "window.DP_CONFIG={};\n");
  fs.mkdirSync(path.join(dir, "js", "services"), { recursive: true });
  fs.writeFileSync(path.join(dir, "js", "services", "license.js"), "/* licence code */\n");
  fs.mkdirSync(path.join(dir, "jsx"), { recursive: true });
  fs.writeFileSync(path.join(dir, "jsx", "00-core.jsx"), "// host\n");
  return dir;
}

test("a correctly signed payload verifies", () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const pub = publicKey.export({ type: "spki", format: "pem" }).toString();
  const dir = freshPayload();
  signManifest(dir, privateKey);
  const r = evaluate(dir, [pub], true);
  assert.deepEqual([r.ok, r.reason], [true, "verified"]);
});

test("a modified file locks the panel", () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const pub = publicKey.export({ type: "spki", format: "pem" }).toString();
  const dir = freshPayload();
  signManifest(dir, privateKey);
  fs.appendFileSync(path.join(dir, "js", "services", "license.js"), "window.DPtoolkit.license.enabled=true;\n");
  const r = evaluate(dir, [pub], true);
  assert.equal(r.ok, false);
  assert.match(r.reason, /^modified-file:js\/services\/license\.js/);
});

test("a removed file locks the panel", () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const pub = publicKey.export({ type: "spki", format: "pem" }).toString();
  const dir = freshPayload();
  signManifest(dir, privateKey);
  fs.rmSync(path.join(dir, "js", "services", "license.js"));
  const r = evaluate(dir, [pub], true);
  assert.equal(r.ok, false);
  assert.match(r.reason, /^missing-file:/);
});

test("a payload re-signed with a different key is rejected (only our public key is trusted)", () => {
  const ours = crypto.generateKeyPairSync("ed25519");
  const attacker = crypto.generateKeyPairSync("ed25519");
  const dir = freshPayload();
  fs.appendFileSync(path.join(dir, "js", "services", "license.js"), "// cracked\n");
  signManifest(dir, attacker.privateKey); // attacker re-hashes and signs with their own key
  const r = evaluate(dir, [ours.publicKey.export({ type: "spki", format: "pem" }).toString()], true);
  assert.deepEqual([r.ok, r.reason], [false, "bad-signature"]);
});

test("a signed build with the manifest deleted is treated as tampered", () => {
  const dir = freshPayload();
  const r = evaluate(dir, [], true);
  assert.deepEqual([r.ok, r.reason], [false, "missing-manifest"]);
});

test("a dev build (no signature, not protected) is left alone", () => {
  const dir = freshPayload();
  const r = evaluate(dir, [], false);
  assert.deepEqual([r.ok, r.reason], [true, "dev"]);
});
