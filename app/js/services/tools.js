/* DPtoolkit — external tools (FFmpeg, FFprobe, yt-dlp): discovery, versions and one-click verified installs. */
(function () {
  "use strict";
  const L = window.DPtoolkit;
  const { fs, path, os } = L.node;
  const { fsx } = L;

  const DEFS = {
    ffmpeg: { bin: "ffmpeg", label: "FFmpeg", versionArgs: ["-hide_banner", "-version"], purpose: "conversion, WAV export, bad-frame analysis" },
    ffprobe: { bin: "ffprobe", label: "FFprobe", versionArgs: ["-hide_banner", "-version"], purpose: "media inspection" },
    ytdlp: { bin: "yt-dlp", label: "yt-dlp", versionArgs: ["--version"], purpose: "retrieving media from supported sites" }
  };
  const SEARCH = () => [L.paths.bin, "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/opt/local/bin"];
  const cache = {};

  function isExec(p) { try { fs.accessSync(p, fs.constants.X_OK); return fs.statSync(p).isFile(); } catch (e) { return false; } }

  function find(name) {
    const def = DEFS[name];
    const custom = L.store.get("tools." + name);
    if (custom && isExec(custom)) return custom;
    for (const dir of SEARCH()) { const p = path.join(dir, def.bin); if (isExec(p)) return p; }
    return null;
  }

  async function version(name) {
    const p = find(name);
    if (!p) return null;
    if (cache[p]) return cache[p];
    try {
      const r = await L.run(p, DEFS[name].versionArgs);
      const line = (r.stdout || r.stderr || "").split("\n")[0].trim();
      const v = name === "ytdlp" ? line : (line.match(/version\s+(\S+)/) || [])[1] || line;
      cache[p] = { path: p, version: v, ok: r.code === 0 };
      return cache[p];
    } catch (e) { return { path: p, version: null, ok: false, error: e.message }; }
  }

  async function status() {
    const out = {};
    for (const n of Object.keys(DEFS)) out[n] = Object.assign({ name: n, label: DEFS[n].label, purpose: DEFS[n].purpose }, (await version(n)) || { path: null });
    return out;
  }

  function require_(name) {
    const p = find(name);
    if (!p) throw Object.assign(new Error(`${DEFS[name].label} isn’t installed. Open Settings › Advanced › Dependencies to install it with one click.`), { code: "MISSING_" + name.toUpperCase(), dependency: name });
    return p;
  }

  let encodersCache = null;
  async function encoders() {
    if (encodersCache) return encodersCache;
    const r = await L.run(require_("ffmpeg"), ["-hide_banner", "-encoders"]);
    const set = new Set();
    for (const line of r.stdout.split("\n")) { const m = line.match(/^\s*[VAS][\w.]{5}\s+(\S+)/); if (m) set.add(m[1]); }
    encodersCache = set;
    return set;
  }
  async function ffmpegMajor() {
    const v = await version("ffmpeg");
    const m = v && v.version && String(v.version).match(/(\d+)\./);
    return m ? +m[1] : 6;
  }

  /* ------------------------------------------------------------ installs (verified) */
  async function download(url, dest, onProgress) {
    const job = L.httpGet(url, { toFile: dest, onProgress: (p) => onProgress && onProgress(p.total ? p.received / p.total : null, p) , timeout: 60000 });
    return job.promise;
  }

  async function installYtDlp(onProgress) {
    if (!L.isMac) throw new Error("One-click install is available on macOS only.");
    fsx.ensureDir(L.paths.bin);
    const base = "https://github.com/yt-dlp/yt-dlp/releases/latest/download/";
    const tmp = path.join(L.paths.bin, "yt-dlp.download");
    const sums = await L.httpGet(base + "SHA2-256SUMS").promise;
    const line = sums.body.toString().split("\n").find((l) => /\syt-dlp_macos$/.test(l.trim()));
    if (!line) throw new Error("Couldn’t find the official checksum for yt-dlp.");
    const expected = line.trim().split(/\s+/)[0].toLowerCase();
    await download(base + "yt-dlp_macos", tmp, onProgress);
    const got = await fsx.sha256File(tmp);
    if (got !== expected) { fsx.rm(tmp); throw new Error("Checksum mismatch for yt-dlp — the download was discarded."); }
    fs.chmodSync(tmp, 0o755);
    fs.renameSync(tmp, path.join(L.paths.bin, "yt-dlp"));
    Object.keys(cache).forEach((k) => delete cache[k]);
    L.log.info("yt-dlp installed", got);
    return find("ytdlp");
  }

  /** Signed, checksummed static builds linked from ffmpeg.org (ffmpeg.martin-riedl.de). Native arm64 on Apple Silicon. */
  async function installFfmpeg(onProgress) {
    if (!L.isMac) throw new Error("One-click install is available on macOS only.");
    fsx.ensureDir(L.paths.bin);
    const arch = os.arch() === "arm64" ? "arm64" : "amd64";
    const names = ["ffmpeg", "ffprobe"];
    for (let i = 0; i < names.length; i++) {
      const name = names[i];
      const zip = path.join(L.paths.cache, name + "-" + Date.now() + ".zip");
      fsx.ensureDir(L.paths.cache);
      const res = await download(`https://ffmpeg.martin-riedl.de/redirect/latest/macos/${arch}/release/${name}.zip`, zip,
        (f) => onProgress && onProgress(f == null ? null : (i + f) / names.length, name));
      const sumRes = await L.httpGet(res.url + ".sha256").promise;
      const expected = (sumRes.body.toString().match(/[a-f0-9]{64}/i) || [])[0];
      const got = await fsx.sha256File(zip);
      if (!expected || expected.toLowerCase() !== got) { fsx.rm(zip); throw new Error(`Checksum mismatch for ${name} — the download was discarded.`); }
      const out = path.join(L.paths.cache, name + "-x-" + Date.now());
      await L.archive.unzip(zip, out);
      const bin = fsx.walk(out, (p) => path.basename(p) === name)[0];
      if (!bin) throw new Error(`The ${name} download didn’t contain the program.`);
      const dest = path.join(L.paths.bin, name);
      fsx.rm(dest);
      fs.renameSync(bin, dest);
      fs.chmodSync(dest, 0o755);
      fsx.rm(zip); fsx.rm(out);
    }
    Object.keys(cache).forEach((k) => delete cache[k]);
    encodersCache = null;
    return find("ffmpeg");
  }

  L.tools = { DEFS, find, version, status, require: require_, encoders, ffmpegMajor, installYtDlp, installFfmpeg, isExec };
})();
