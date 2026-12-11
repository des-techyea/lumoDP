/* DPtoolkit — integrity guard.
 * A signed release ships integrity.json (SHA-256 of every panel/host file) and integrity.json.sig
 * (Ed25519 signature made with the release signing key). This module verifies that signature with the
 * public key built into the app, then re-hashes every listed file on disk. If a file was changed or
 * removed — e.g. the licence code stripped out — the result is marked tampered and DPtoolkit locks itself.
 * Development builds carry no signature and are left alone. The signing key is NEVER in the extension. */
(function () {
  "use strict";
  var L = window.DPtoolkit || {};
  var N = L.node || {}, fs = N.fs, path = N.path, crypto = N.crypto;
  var CFG = L.config || {};
  var dir = (L.paths && L.paths.payload) || "";

  function set(ok, reason) {
    window.DP_INTEGRITY = { ok: !!ok, reason: reason || null };
    L.integrity = window.DP_INTEGRITY;
    return window.DP_INTEGRITY;
  }
  function readBuf(f) { try { return fs.readFileSync(f); } catch (e) { return null; } }

  try {
    var man = readBuf(path.join(dir, "integrity.json"));
    var sig = readBuf(path.join(dir, "integrity.json.sig"));
    // No signature: either a dev build (allowed) or a signed build whose manifest was deleted (tamper).
    if (!man || !sig) return CFG.protected ? set(false, "missing-manifest") : set(true, "dev");

    var keys = CFG.publicKeys || [], good = false, i;
    for (i = 0; i < keys.length; i++) {
      if (!keys[i]) continue;
      try { if (crypto.verify(null, man, crypto.createPublicKey(keys[i]), Buffer.from(String(sig).trim(), "base64"))) { good = true; break; } } catch (e) {}
    }
    if (!good) return set(false, "bad-signature");

    var data; try { data = JSON.parse(man.toString("utf8")); } catch (e) { return set(false, "bad-manifest"); }
    var files = data.files || {};
    for (var rel in files) {
      if (!Object.prototype.hasOwnProperty.call(files, rel)) continue;
      var buf = readBuf(path.join(dir, rel.split("/").join(path.sep)));
      if (buf === null) return set(false, "missing-file:" + rel);
      if (crypto.createHash("sha256").update(buf).digest("hex") !== files[rel]) return set(false, "modified-file:" + rel);
    }
    return set(true, "verified");
  } catch (e) {
    // Never hard-crash the panel on an unexpected error; only lock when tampering was positively detected.
    return CFG.protected ? set(false, "error:" + (e && e.message ? e.message : e)) : set(true, "dev");
  }
})();
