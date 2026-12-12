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
  const EXE = L.isWin ? ".exe" : "";
  const SEARCH = () => L.isWin ? [L.paths.bin] : [L.paths.bin, "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/opt/local/bin"];
  const cache = {};

  function isExec(p) { try { if (L.isWin) return fs.statSync(p).isFile(); fs.accessSync(p, fs.constants.X_OK); return fs.statSync(p).isFile(); } catch (e) { return false; } }

  function find(name) {
    const def = DEFS[name];
    const custom = L.store.get("tools." + name);
    if (custom && isExec(custom)) return custom;
    for (const dir of SEARCH()) { const p = path.join(dir, def.bin + EXE); if (isExec(p)) return p; }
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
    fsx.ensureDir(L.paths.bin);
    const base = "https://github.com/yt-dlp/yt-dlp/releases/latest/download/";
    const asset = L.isWin ? "yt-dlp.exe" : "yt-dlp_macos";
    const re = L.isWin ? /\syt-dlp\.exe$/ : /\syt-dlp_macos$/;
    const tmp = path.join(L.paths.bin, "yt-dlp.download");
    const sums = await L.httpGet(base + "SHA2-256SUMS").promise;
    const line = sums.body.toString().split("\n").find((l) => re.test(l.trim()));
    if (!line) throw new Error("Couldn’t find the official checksum for yt-dlp.");
    const expected = line.trim().split(/\s+/)[0].toLowerCase();
    await download(base + asset, tmp, onProgress);
    const got = await fsx.sha256File(tmp);
    if (got !== expected) { fsx.rm(tmp); throw new Error("Checksum mismatch for yt-dlp — the download was discarded."); }
    if (!L.isWin) fs.chmodSync(tmp, 0o755);
    fs.renameSync(tmp, path.join(L.paths.bin, "yt-dlp" + EXE));
    Object.keys(cache).forEach((k) => delete cache[k]);
    L.log.info("yt-dlp installed", got);
    return find("ytdlp");
  }

  /** Checksummed static builds: macOS from ffmpeg.martin-riedl.de, Windows from gyan.dev — both linked from ffmpeg.org. */
  async function installFfmpeg(onProgress) {
    fsx.ensureDir(L.paths.bin);
    fsx.ensureDir(L.paths.cache);
    if (L.isWin) {
      // gyan.dev ships one zip with both ffmpeg.exe and ffprobe.exe, plus a .sha256 sidecar.
      const url = "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip";
      const zip = path.join(L.paths.cache, "ffmpeg-win-" + Date.now() + ".zip");
      await download(url, zip, (f) => onProgress && onProgress(f, "FFmpeg"));
      const sumRes = await L.httpGet(url + ".sha256").promise;
      const expected = (sumRes.body.toString().match(/[a-f0-9]{64}/i) || [])[0];
      const got = await fsx.sha256File(zip);
      if (!expected || expected.toLowerCase() !== got) { fsx.rm(zip); throw new Error("Checksum mismatch for FFmpeg — the download was discarded."); }
      const out = path.join(L.paths.cache, "ffmpeg-x-" + Date.now());
      await L.archive.unzip(zip, out);
      for (const name of ["ffmpeg", "ffprobe"]) {
        const bin = fsx.walk(out, (p) => path.basename(p).toLowerCase() === name + ".exe")[0];
        if (!bin) { fsx.rm(zip); fsx.rm(out); throw new Error(`The FFmpeg download didn’t contain ${name}.exe.`); }
        const dest = path.join(L.paths.bin, name + ".exe");
        fsx.rm(dest);
        fs.renameSync(bin, dest);
      }
      fsx.rm(zip); fsx.rm(out);
      Object.keys(cache).forEach((k) => delete cache[k]);
      encodersCache = null;
      return find("ffmpeg");
    }
    const arch = os.arch() === "arm64" ? "arm64" : "amd64";
    const names = ["ffmpeg", "ffprobe"];
    for (let i = 0; i < names.length; i++) {
      const name = names[i];
      const zip = path.join(L.paths.cache, name + "-" + Date.now() + ".zip");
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
