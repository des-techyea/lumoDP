#!/usr/bin/env node
/*
 * Generate a new Ed25519 update-signing key pair.
 *   node scripts/keygen.mjs [output-dir]
 * The PRIVATE key is written outside the repository (default: ~/lumo-signing-key.pem) — store it as the
 * GitHub Actions secret LUMO_SIGNING_KEY and keep a backup offline. It must never be committed.
 * The PUBLIC key is appended to lumo.config.json "publicKeys" (keep old keys there during a rotation so
 * installed copies trust the next release).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const out = path.resolve(process.argv[2] || os.homedir(), "lumo-signing-key.pem");
if (fs.existsSync(out)) { console.error(`${out} already exists — refusing to overwrite.`); process.exit(1); }
if (out.startsWith(ROOT + path.sep)) { console.error("Write the private key outside the repository."); process.exit(1); }
const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
fs.writeFileSync(out, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
const pub = publicKey.export({ type: "spki", format: "pem" }).toString();
const cfgFile = path.join(ROOT, "lumo.config.json");
const cfg = JSON.parse(fs.readFileSync(cfgFile, "utf8"));
cfg.publicKeys = [...(cfg.publicKeys || []), pub];
fs.writeFileSync(cfgFile, JSON.stringify(cfg, null, 2) + "\n");
console.log("Private key:", out);
console.log("Public key added to lumo.config.json");
console.log("Now: GitHub repo → Settings → Secrets and variables → Actions → New secret LUMO_SIGNING_KEY = contents of the private key file.");
