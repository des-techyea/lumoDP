/* DPtoolkit — Auto Captions service: whisper.cpp setup (program + model), comp audio, transcription.
   Everything runs on this computer. Audio never leaves it. */
(function () {
  "use strict";
  const L = window.DPtoolkit;
  const { fs, path, os, cp, crypto } = L.node;
  const { fsx } = L;
  const C = L.captionsCore;

  /* ------------------------------------------------------------ setup */
  // Official whisper.cpp models (ggml), with the SHA-1 published in whisper.cpp/models/README.md.
  const MODELS = {
    base: { label: "Fast", size: 142e6, sha1: "465707469ff3a37a2b9b8d8f89f2f99de7299dac", dtw: "base", note: "Quick, fine for clear speech" },
    small: { label: "Recommended", size: 466e6, sha1: "55356645c2b361a969dfd0ef2c5a50d530afd8d5", dtw: "small", note: "Good accuracy in Dutch, English, French, Spanish and German" },
    "large-v3-turbo": { label: "Most accurate", size: 1.62e9, sha1: "4af2b29d7ec73d781377bfd1758ca957a807e941", dtw: "large.v3.turbo", note: "Best results, slower on older Macs" }
  };
  const MODEL_URL = (id) => `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-${id}.bin`;
  const modelDir = () => path.join(L.paths.data, "whisper");
  const modelPath = (id) => path.join(modelDir(), `ggml-${id}.bin`);
  const hasModel = (id) => { try { return fs.statSync(modelPath(id)).size > 1e5; } catch (e) { return false; } };

  const EXE = L.isWin ? ".exe" : "";
  const BIN_NAMES = ["whisper-cli", "whisper-cpp"];
  const DIRS = () => L.isWin ? [path.join(L.paths.bin, "whisper"), L.paths.bin] : [L.paths.bin, "/opt/homebrew/bin", "/usr/local/bin", "/opt/local/bin"];
  function findWhisper() {
    const custom = L.store.get("tools.whisper");
    if (custom && L.tools.isExec(custom)) return custom;
    for (const d of DIRS()) for (const n of BIN_NAMES) { const p = path.join(d, n + EXE); if (L.tools.isExec(p)) return p; }
    return null;
  }
  function findBrew() { for (const p of ["/opt/homebrew/bin/brew", "/usr/local/bin/brew"]) if (L.tools.isExec(p)) return p; return null; }

  let flagsCache = null;
  /** Which options this whisper.cpp build understands (older Homebrew builds lack some). */
  async function flags(bin) {
    if (flagsCache && flagsCache.bin === bin) return flagsCache;
    const r = await L.run(bin, ["-h"]).catch(() => ({ stdout: "", stderr: "" }));
    const h = (r.stdout || "") + (r.stderr || "");
    flagsCache = { bin, dtw: /--dtw\b/.test(h), nfa: /--no-flash-attn\b/.test(h), sns: /--suppress-nst\b/.test(h), ojf: /--output-json-full\b/.test(h), pp: /--print-progress\b/.test(h) };
    return flagsCache;
  }

  /** { ready, whisper: path|null, brew: path|null, model: id, models: { id: bool }, problem } */
  function status() {
    const bin = findWhisper(), model = L.store.get("captions.model");
    const models = {};
    for (const id of Object.keys(MODELS)) models[id] = hasModel(id);
    const ff = L.tools.find("ffmpeg");
    let problem = null;
    if (!bin) problem = "whisper";
    else if (!models[model]) problem = "model";
    else if (!ff) problem = "ffmpeg";
    return { ready: !problem, whisper: bin, brew: findBrew(), model, models, ffmpeg: ff, problem };
  }

  // Official whisper.cpp CPU build for Windows x64 (whisper-cli.exe + its DLLs), verified by SHA-256.
  const WIN_WHISPER = { url: "https://github.com/ggml-org/whisper.cpp/releases/download/v1.9.2/whisper-bin-x64.zip", sha256: "49dcc16de826f20bd53d44f947a1ae49dfa81f86cad67a64d80820cb192d674a" };
  function installWhisperWin(onLine) {
    let dl = null, cancelled = false;
    const promise = (async () => {
      fsx.ensureDir(L.paths.cache);
      const zip = path.join(L.paths.cache, "whisper-win-" + Date.now() + ".zip");
      onLine && onLine("Downloading whisper.cpp…");
      dl = L.httpGet(WIN_WHISPER.url, { toFile: zip, timeout: 120000, onProgress: (p) => { if (onLine && p.total) onLine("Downloading… " + Math.round(100 * p.received / p.total) + "%"); } });
      await dl.promise;
      if (cancelled) { fsx.rm(zip); throw Object.assign(new Error("Cancelled"), { cancelled: true }); }
      onLine && onLine("Checking the download…");
      const got = await fsx.sha256File(zip);
      if (got !== WIN_WHISPER.sha256) { fsx.rm(zip); throw new Error("The whisper.cpp download was damaged (checksum mismatch) and was removed. Please try again."); }
      onLine && onLine("Installing…");
      const out = path.join(L.paths.cache, "whisper-x-" + Date.now());
      fsx.rm(out);
      await L.archive.unzip(zip, out);
      const rel = fsx.exists(path.join(out, "Release")) ? path.join(out, "Release") : out;
      const destDir = path.join(L.paths.bin, "whisper");
      fsx.rm(destDir); fsx.ensureDir(destDir);
      for (const f of fs.readdirSync(rel)) fs.renameSync(path.join(rel, f), path.join(destDir, f));
      fsx.rm(zip); fsx.rm(out);
      flagsCache = null;
      const bin = findWhisper();
      if (!bin) throw new Error("whisper.cpp was downloaded but the program wasn’t found.");
      L.log.info("whisper.cpp (windows) installed");
      return bin;
    })();
    return { promise, cancel: () => { cancelled = true; try { dl && dl.cancel(); } catch (e) {} } };
  }

  /** Install whisper.cpp. macOS uses Homebrew, Windows downloads the official prebuilt binary. Returns { promise, cancel }. */
  function installWhisper(onLine) {
    if (L.isWin) return installWhisperWin(onLine);
    const brew = findBrew();
    if (!brew) throw new Error("Homebrew isn’t installed. Install it from brew.sh first, then try again.");
    const job = L.spawn(brew, ["install", "whisper-cpp"], { onLine: (s, l) => onLine && onLine(l) });
    const promise = job.promise.then((r) => {
      if (r.killed) throw Object.assign(new Error("Cancelled"), { cancelled: true });
      flagsCache = null;
      if (r.code !== 0 || !findWhisper()) throw new Error("Homebrew couldn’t install whisper.cpp: " + ((r.stderr || r.stdout || "").trim().split("\n").pop() || "error " + r.code));
      return findWhisper();
    });
    return { promise, cancel: job.kill };
  }

  /** Download a model and check its SHA-1. Returns { promise, cancel }. onProgress(fraction, received, total) */
  function downloadModel(id, onProgress) {
    const m = MODELS[id];
    if (!m) throw new Error("Unknown model " + id);
    fsx.ensureDir(modelDir());
    const tmp = modelPath(id) + ".download";
    const job = L.httpGet(MODEL_URL(id), { toFile: tmp, timeout: 90000, onProgress: (p) => onProgress && onProgress(p.total ? p.received / p.total : p.received / m.size, p.received, p.total || m.size) });
    const promise = job.promise.then(async () => {
      if (onProgress) onProgress(1, m.size, m.size, "Checking…");
      const got = await new Promise((resolve, reject) => {
        const hsh = crypto.createHash("sha1");
        fs.createReadStream(tmp).on("data", (d) => hsh.update(d)).on("end", () => resolve(hsh.digest("hex"))).on("error", reject);
      });
      if (got !== m.sha1) { fsx.rm(tmp); throw new Error("The model download was damaged (checksum mismatch) and was removed. Please try again."); }
      fs.renameSync(tmp, modelPath(id));
      return modelPath(id);
    }, (e) => { fsx.rm(tmp); throw e; });
    return { promise, cancel: () => { job.cancel(); setTimeout(() => fsx.rm(tmp), 300); } };
  }
  function removeModel(id) { fsx.rm(modelPath(id)); }

  /* ------------------------------------------------------------ transcription */
  /** Decode part of a file to 16 kHz mono floats. */
  function decodeAudio(file, start, duration, track) {
    const ff = L.tools.require("ffmpeg");
    const args = ["-hide_banner", "-nostdin", "-v", "error"];
    if (start > 0) args.push("-ss", start.toFixed(3));
    if (duration > 0) args.push("-t", duration.toFixed(3));
    args.push("-i", file, "-map", "0:a:0", "-vn", "-ac", "1", "-ar", String(C.SR), "-f", "f32le", "pipe:1");
    const child = cp.spawn(ff, args, { stdio: ["ignore", "pipe", "pipe"] });
    track(child);
    const chunks = [];
    let err = "", size = 0;
    child.stdout.on("data", (d) => { chunks.push(d); size += d.length; });
    child.stderr.on("data", (d) => { err = (err + d).slice(-2000); });
    return new Promise((resolve, reject) => {
      child.on("error", reject);
      child.on("close", (code) => {
        if (code !== 0 && !size) return reject(new Error(`FFmpeg couldn’t read the audio of “${path.basename(file)}”: ${err.trim().split("\n").pop() || "error " + code}`));
        const buf = Buffer.concat(chunks, size - (size % 4));
        resolve(new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length)));
      });
    });
  }

  const LANGS = { auto: "Auto Detect", nl: "Nederlands", en: "English", fr: "Français", es: "Español", de: "Deutsch" };

  /**
   * Transcribe the selected layers as they sound in the comp.
   * o = { language, onProgress({ fraction, text }) } → { promise, cancel }
   * Resolves to { words, language, source, spans }.
   */
  function transcribe(o = {}) {
    let cancelled = false;
    const kids = new Set();
    const track = (c) => { kids.add(c); c.on("close", () => kids.delete(c)); if (cancelled) c.kill("SIGTERM"); };
    const tmp = path.join(L.paths.cache, "captions-" + Date.now().toString(36));
    const step = (fraction, text) => { if (o.onProgress) o.onProgress({ fraction, text }); };
    const check = () => { if (cancelled) throw Object.assign(new Error("Cancelled"), { cancelled: true }); };

    const promise = (async () => {
      const st = status();
      if (st.problem === "whisper") throw Object.assign(new Error("whisper.cpp isn’t installed yet. Set it up at the top of the Captions tab."), { code: "SETUP" });
      if (st.problem === "model") throw Object.assign(new Error("Download a speech model first (top of the Captions tab)."), { code: "SETUP" });
      if (st.problem === "ffmpeg") throw Object.assign(new Error("FFmpeg is needed to read the audio. Install it in Settings › Dependencies."), { code: "MISSING_FFMPEG", dependency: "ffmpeg" });
      if (st.problem) throw new Error(st.problem);
      step(0.01, "Reading the selected layers…");
      const src = await L.host.call("captionsSources", {}, { label: "Reading layers" });
      check();
      if (!src.pieces.length) {
        const why = src.skipped.length ? src.skipped.map((s) => `“${s.name}” ${s.reason}`).join("; ") : "Nothing audible in the selected layers.";
        throw Object.assign(new Error("No audio to caption. " + why + "."), { code: "NO_AUDIO" });
      }
      fsx.ensureDir(tmp);
      // 1. decode only the source parts that are heard
      const byFile = new Map();
      for (const p of src.pieces) {
        const r = C.sourceRange(p);
        if (!r) continue;
        const cur = byFile.get(p.path);
        byFile.set(p.path, cur ? [Math.min(cur[0], r[0]), Math.max(cur[1], r[1])] : r);
      }
      const decoded = new Map();
      let n = 0;
      for (const [file, r] of byFile) {
        check();
        step(0.02 + 0.1 * (n++ / byFile.size), `Reading audio: ${path.basename(file)}`);
        if (!fsx.exists(file)) throw new Error(`The file of “${path.basename(file)}” is missing.`);
        const s0 = Math.max(0, r[0] - 0.5);
        decoded.set(file, { start: s0, data: await decodeAudio(file, s0, r[1] - r[0] + 1, track) });
      }
      check();
      for (const p of src.pieces) { const d = decoded.get(p.path); p.src = d ? d.data : null; p.srcStart = d ? d.start : 0; }
      // 2. the comp's audio, span by span (a pause of more than a second between clips = a new span)
      const spans = C.spans(src.pieces, 1.0, 0.2, src.comp.duration);
      const total = spans.reduce((s, r) => s + (r[1] - r[0]), 0) || 1;
      const bin = st.whisper, fl = await flags(bin), model = MODELS[st.model];
      const threads = Math.max(2, Math.min(8, (os.cpus() || []).length - 1));
      const words = [];
      let language = o.language && o.language !== "auto" ? o.language : null, done = 0;
      for (let i = 0; i < spans.length; i++) {
        check();
        const [t0, t1] = spans[i], len = t1 - t0;
        const base = 0.13 + 0.85 * (done / total), share = 0.85 * (len / total);
        step(base, spans.length > 1 ? `Listening… part ${i + 1} of ${spans.length}` : "Listening…");
        const audio = C.renderSpan(src.pieces, t0, t1);
        if (C.rms(audio) < 0.0015) { done += len; continue; } // silent part: nothing to caption
        const wavFile = path.join(tmp, `part-${i}.wav`), outBase = path.join(tmp, `part-${i}`);
        fs.writeFileSync(wavFile, Buffer.from(C.wav(audio)));
        const args = ["-m", modelPath(st.model), "-f", wavFile, "-l", o.language || "auto", "-t", String(threads), "-of", outBase, "-np"];
        args.push(fl.ojf ? "-ojf" : "-oj");
        if (fl.pp) args.push("-pp");
        if (fl.sns) args.push("-sns");
        if (fl.dtw && model.dtw && fl.nfa) args.push("-nfa", "-dtw", model.dtw);
        const r = await new Promise((resolve, reject) => {
          const child = cp.spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"], env: Object.assign({}, process.env, { PATH: "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin" }) });
          track(child);
          let err = "";
          child.stderr.on("data", (d) => {
            const s = d.toString();
            err = (err + s).slice(-4000);
            const m = s.match(/progress\s*=\s*(\d+)%/g);
            if (m) { const pc = +m[m.length - 1].match(/(\d+)/)[1]; step(base + share * pc / 100, spans.length > 1 ? `Listening… part ${i + 1} of ${spans.length} (${pc}%)` : `Listening… ${pc}%`); }
          });
          child.stdout.on("data", () => {});
          child.on("error", reject);
          child.on("close", (code) => resolve({ code, err }));
        });
        check();
        if (r.code !== 0) throw new Error("whisper.cpp stopped: " + (r.err.trim().split("\n").filter((l) => !/^whisper_|^ggml_|^main:|progress/.test(l)).pop() || "error " + r.code));
        const json = JSON.parse(fs.readFileSync(outBase + ".json", "utf8"));
        if (!language && json.result && json.result.language) language = json.result.language;
        // word times from the DTW alignment, then put exactly on the voice in this part's own audio
        for (const w of C.refineWords(C.parseWhisper(json, t0), audio, t0)) if (w.start < t1 + 0.5) words.push(w);
        done += len;
      }
      step(1, "Done");
      return { words, language: language || o.language || "auto", source: { key: src.key, comp: src.comp, layers: src.layers, skipped: src.skipped }, spans };
    })();
    const done = promise.finally(() => fsx.rm(tmp));
    return { promise: done, cancel: () => { cancelled = true; for (const c of kids) { try { c.kill("SIGTERM"); } catch (e) {} } } };
  }

  L.captions = { MODELS, LANGS, status, flags, findWhisper, findBrew, installWhisper, downloadModel, removeModel, modelPath, hasModel, transcribe, decodeAudio };
})();
