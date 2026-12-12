/* DPtoolkit — Voice isolation: removes background noise from speech with DeepFilterNet 3 (a neural
   speech-enhancement model), using FFmpeg to read and write the audio. The recipe and command lines are
   in voice-core.js; this file installs the engine, runs the jobs and keeps the results.

   Results are written next to the other DPtoolkit media (Movies/DPtoolkit Downloads/Voice Isolation,
   or the media folder chosen in Settings) and reused: the same clip at the same strength is only
   processed once. The original file is never changed. */
(function () {
  "use strict";
  const L = window.DPtoolkit;
  const { fs, path, os, cp } = L.node;
  const { fsx } = L;
  const V = L.voiceCore;

  /* ------------------------------------------------------------ engine (one verified program) */
  const BASE = `https://github.com/Rikorose/DeepFilterNet/releases/download/v${V.ENGINE.version}/`;
  const ENGINE_FILES = {
    "darwin-arm64": { asset: `deep-filter-${V.ENGINE.version}-aarch64-apple-darwin`, sha256: "4601e7f4e4c03e59a4c5b5000216ef3add3e808799cfccd95e14e83ea4611081", mb: 28 },
    "darwin-x64": { asset: `deep-filter-${V.ENGINE.version}-x86_64-apple-darwin`, sha256: "d3be84003acb7c23e738ad7f70a158ec779a8d233a82e7fa3e717d112eb5b50f", mb: 30 },
    "win32-x64": { asset: `deep-filter-${V.ENGINE.version}-x86_64-pc-windows-msvc.exe`, sha256: "75e11fa16445f560cb6b021521ddb89e89270d13b83089705d98776f58fd7915", mb: 27 }
  };
  const EXE = L.isWin ? ".exe" : "";
  const platformKey = () => `${process.platform}-${os.arch()}`;
  const enginePath = () => path.join(L.paths.bin, "deep-filter" + EXE);

  function findEngine() {
    const custom = L.store.get("tools.voice");
    if (custom && L.tools.isExec(custom)) return custom;
    return L.tools.isExec(enginePath()) ? enginePath() : null;
  }

  function status() {
    const engine = findEngine(), ffmpeg = L.tools.find("ffmpeg");
    const file = ENGINE_FILES[platformKey()];
    return { ready: !!(engine && ffmpeg), engine, ffmpeg, ffprobe: L.tools.find("ffprobe"), supported: !!file, engineMB: file ? file.mb : 0 };
  }

  /** Download the engine for this computer and check it against the pinned SHA-256 before it is used. */
  async function installEngine(onProgress) {
    const f = ENGINE_FILES[platformKey()];
    if (!f || !f.sha256) throw new Error("The voice engine isn’t available for this computer.");
    fsx.ensureDir(L.paths.bin);
    const tmp = enginePath() + ".download";
    fsx.rm(tmp);
    await L.httpGet(BASE + f.asset, { toFile: tmp, timeout: 60000, onProgress: (p) => onProgress && onProgress(p.total ? p.received / p.total : null) }).promise;
    const got = await fsx.sha256File(tmp);
    if (got !== f.sha256) { fsx.rm(tmp); throw new Error("The voice engine download was damaged (checksum mismatch) and was removed. Please try again."); }
    if (!L.isWin) fs.chmodSync(tmp, 0o755);
    fsx.rm(enginePath());
    fs.renameSync(tmp, enginePath());
    L.log.info("voice engine installed", f.asset, got);
    return enginePath();
  }

  /* ------------------------------------------------------------ process plumbing */
  /** A job: runs programs one after another, can be cancelled, cleans its work folder. */
  function makeJob() {
    const kids = new Set();
    const job = { cancelled: false };
    job.cancel = () => { job.cancelled = true; for (const c of kids) { try { c.kill("SIGTERM"); } catch (e) {} } };
    job.check = () => { if (job.cancelled) throw Object.assign(new Error("Cancelled"), { cancelled: true }); };
    /** Run a program; resolves with stderr, rejects with a readable message. */
    job.exec = (bin, args, what) => new Promise((resolve, reject) => {
      job.check();
      let child;
      try { child = cp.spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true }); }
      catch (e) { reject(new Error(`${what} couldn’t start: ${e.message}`)); return; }
      kids.add(child);
      let err = "";
      child.stdout.on("data", () => {});
      child.stderr.on("data", (d) => { err = (err + d).slice(-4000); });
      child.on("error", (e) => { kids.delete(child); reject(new Error(`${what} couldn’t start: ${e.message}`)); });
      child.on("close", (code) => {
        kids.delete(child);
        if (job.cancelled) return reject(Object.assign(new Error("Cancelled"), { cancelled: true }));
        if (code !== 0) return reject(new Error(`${what} failed: ${lastLine(err) || "error " + code}`));
        resolve(err);
      });
    });
    return job;
  }
  const lastLine = (s) => String(s || "").trim().split(/\r?\n/).filter(Boolean).pop() || "";

  async function probe(job, file, fallback) {
    const fp = L.tools.find("ffprobe");
    if (!fp) return Object.assign({ hasAudio: true, sampleRate: V.SR, channels: 2, duration: 0 }, fallback);
    const out = await new Promise((resolve) => {
      let s = "";
      const c = cp.spawn(fp, V.probeArgs(file), { stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
      c.stdout.on("data", (d) => { s += d; });
      c.on("error", () => resolve(""));
      c.on("close", () => resolve(s));
    });
    job.check();
    return V.parseProbe(out) || Object.assign({ hasAudio: true, sampleRate: V.SR, channels: 2, duration: 0 }, fallback);
  }

  function requireReady() {
    const st = status();
    if (!st.ffmpeg) throw Object.assign(new Error("FFmpeg is needed to read and write the audio. Install it in Settings › Dependencies."), { code: "MISSING_FFMPEG", dependency: "ffmpeg" });
    if (!st.engine) throw Object.assign(new Error("The voice engine isn’t installed yet."), { code: "MISSING_ENGINE" });
    return st;
  }

  /** Decode → model → (caller) — shared by full processing and preview. Returns the cleaned 48 kHz WAV. */
  async function clean(job, st, src, work, o, onStage) {
    const inWav = path.join(work, "in.wav"), outDir = path.join(work, "out");
    fsx.ensureDir(outDir);
    onStage("decode", 0);
    await job.exec(st.ffmpeg, V.decodeArgs(src, inWav, o), "Reading the audio");
    onStage("decode", 1);
    job.check();
    // the model has no progress output: the bar follows an estimate from the audio length
    const t0 = Date.now(), secs = o.duration > 0 ? o.duration : (o.audioSeconds || 60);
    const tick = setInterval(() => onStage("model", V.modelEstimate((Date.now() - t0) / 1000, secs)), 250);
    try { await job.exec(st.engine, V.engineArgs(inWav, outDir, o.strength), "Voice isolation"); }
    finally { clearInterval(tick); }
    const outWav = path.join(outDir, "in.wav");
    if (!fsx.exists(outWav)) throw new Error("The voice engine didn’t produce any audio.");
    onStage("model", 1);
    return outWav;
  }

  /** Length of a WAV the pipeline wrote (only its header is read). */
  function readWavSeconds(file) {
    let fd = null;
    try { fd = fs.openSync(file, "r"); const b = Buffer.alloc(4096); const n = fs.readSync(fd, b, 0, b.length, 0); return V.wavSeconds(b.subarray(0, n)); }
    catch (e) { return null; }
    finally { if (fd !== null) try { fs.closeSync(fd); } catch (e) {} }
  }

  function outputDir() {
    return fsx.ensureDir(path.join(L.store.get("media.folder") || L.paths.downloads, "Voice Isolation"));
  }

  /**
   * Clean one layer's file (from voiceLayers) at a strength.
   * → { promise → { file, cached }, cancel }
   */
  function process_(layer, strength, o = {}) {
    const job = makeJob();
    const step = (stage, f, text) => o.onProgress && o.onProgress(V.stageFraction(stage, f), text);
    const promise = (async () => {
      const st = requireReady();
      strength = V.strengthOf(strength);
      let stat;
      try { stat = fs.statSync(layer.path); } catch (e) { throw new Error(`The file of “${layer.name}” is missing: ${layer.path}`); }
      const info = await probe(job, layer.path, { hasVideo: layer.hasVideo, duration: layer.sourceDuration });
      if (!info.hasAudio) throw Object.assign(new Error(`“${path.basename(layer.path)}” has no audio track FFmpeg can read.`), { code: "NO_AUDIO" });
      const video = !!(layer.hasVideo && info.hasVideo);
      const key = V.cacheKey(layer.path, stat.size, stat.mtimeMs, strength);
      const out = path.join(outputDir(), V.outputName(layer.path, strength, key, video));
      if (fsx.exists(out) && fs.statSync(out).size > 0) { step("done", 1); return { file: out, cached: true }; }
      const work = path.join(L.paths.cache, "voice-" + Date.now().toString(36));
      fsx.ensureDir(work);
      try {
        const name = layer.name;
        const cleaned = await clean(job, st, layer.path, work, { strength, channels: info.channels, audioSeconds: info.duration || layer.sourceDuration },
          (stage, f) => step(stage, f, stage === "decode" ? `Reading “${name}”…` : `Isolating the voice in “${name}”…`));
        step("encode", 0, `Writing “${name}”…`);
        const part = out + ".part";
        const decoded = readWavSeconds(path.join(work, "in.wav"));
        await job.exec(st.ffmpeg, V.encodeArgs({ video, src: layer.path, clean: cleaned, out: part, sampleRate: info.sampleRate, channels: info.channels, duration: decoded }), "Writing the cleaned file");
        fs.renameSync(part, out);
        step("encode", 1);
        L.log.info("voice isolation", path.basename(layer.path), strength, video ? "video" : "audio", out);
        return { file: out, cached: false };
      } catch (e) {
        fsx.rm(out + ".part");
        if (!e.cancelled && /Invalid data|could not find codec|Unsupported|does not contain any stream|matches no streams/i.test(e.message)) {
          throw Object.assign(new Error(`This audio format can’t be read: ${path.basename(layer.path)}. Convert it to WAV, MP3, AAC/M4A, MOV or MP4 and try again.`), { code: "UNSUPPORTED" });
        }
        throw e;
      } finally { fsx.rm(work); }
    })();
    return { promise, cancel: job.cancel };
  }

  /**
   * A short before/after pair around the playhead, for listening in the panel.
   * → { promise → { original, isolated, start, duration }, cancel }
   */
  function preview(layer, strength, o = {}) {
    const job = makeJob();
    const promise = (async () => {
      const st = requireReady();
      strength = V.strengthOf(strength);
      const win = V.previewWindow(layer.sourceTime, layer.sourceDuration, o.length || 8);
      const dir = fsx.ensureDir(path.join(L.paths.cache, "voice-preview"));
      const id = V.hash([layer.path, win.start.toFixed(2), win.duration.toFixed(2), strength, V.ENGINE.version].join("|"));
      const original = path.join(dir, id + "-original.wav"), isolated = path.join(dir, id + "-" + strength + ".wav");
      if (fsx.exists(original) && fsx.exists(isolated)) return { original, isolated, start: win.start, duration: win.duration };
      const work = path.join(L.paths.cache, "voice-p-" + Date.now().toString(36));
      fsx.ensureDir(work);
      try {
        const cleaned = await clean(job, st, layer.path, work, { strength, channels: 2, start: win.start, duration: win.duration },
          (stage, f) => o.onProgress && o.onProgress(V.stageFraction(stage, f)));
        // 16-bit copies for the panel's player
        const play = (src, out) => job.exec(st.ffmpeg, ["-hide_banner", "-nostdin", "-v", "error", "-y", "-i", src, "-c:a", "pcm_s16le", "-f", "wav", out], "Preparing the preview");
        await play(path.join(work, "in.wav"), original + ".part");
        await play(cleaned, isolated + ".part");
        fs.renameSync(original + ".part", original);
        fs.renameSync(isolated + ".part", isolated);
        return { original, isolated, start: win.start, duration: win.duration };
      } finally { fsx.rm(work); }
    })();
    return { promise, cancel: job.cancel };
  }

  /** file:// URL for the panel's audio player (any character in the path is escaped). */
  function fileUrl(p) {
    const parts = String(p).replace(/\\/g, "/").split("/").map((s, i) => (i === 0 && /^[A-Za-z]:$/.test(s) ? s : encodeURIComponent(s)));
    return (L.isWin ? "file:///" : "file://") + parts.join("/");
  }

  /** Remove old previews (they are small, but there can be many). */
  function cleanPreviews(maxAgeMs = 3 * 24 * 3600 * 1000) {
    const dir = path.join(L.paths.cache, "voice-preview");
    for (const f of fsx.walk(dir)) { try { if (Date.now() - fs.statSync(f).mtimeMs > maxAgeMs) fsx.rm(f); } catch (e) {} }
  }

  L.voice = { status, installEngine, process: process_, preview, fileUrl, cleanPreviews, outputDir, ENGINE_FILES, platformKey };
})();
