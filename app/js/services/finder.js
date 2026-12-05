/* Lumo — Clip Finder: index your videos (series, films, YouTube downloads) once, then find any moment
   from a screenshot, a clip, a whole edit or a sound. Everything runs on this Mac; nothing is uploaded.
   Index files: <data>/finder/index/<key>.lfi — the key comes from the file's content, so moving or
   renaming a video doesn't need a new index. */
(function () {
  "use strict";
  const L = window.Lumo;
  const C = L.finderCore;
  const { fs, path, crypto, cp } = L.node;
  const { fsx } = L;

  const VIDEO = /\.(mp4|mov|m4v|mkv|webm|avi|mts|m2ts|ts|wmv|flv|mpg|mpeg)$/i;
  const IMAGE = /\.(png|jpe?g|webp|bmp|tiff?|heic)$/i;
  const AUDIO = /\.(wav|mp3|m4a|aac|flac|ogg|opus|aif|aiff)$/i;
  const DIR = () => fsx.ensureDir(path.join(L.paths.data, "finder"));
  const IDX = () => fsx.ensureDir(path.join(DIR(), "index"));
  const LIB = () => path.join(DIR(), "library.json");
  const FRAME_BYTES = C.SIDE * C.SIDE;

  /* ------------------------------------------------------------ library (groups of folders) */
  let lib = null;
  function load() {
    if (lib) return lib;
    lib = fsx.readJSON(LIB(), null) || {};
    lib.groups = lib.groups || [];
    lib.files = lib.files || {};
    return lib;
  }
  function save() { fsx.writeJSON(LIB(), lib); L.bus.emit("finder:changed"); }
  /** Store remembered file keys without telling the UI (avoids re-render loops while counting). */
  function saveQuiet() { try { fsx.writeJSON(LIB(), lib); } catch (e) {} }
  const groups = () => load().groups;
  const groupById = (id) => groups().find((g) => g.id === id);
  function addGroup(name, folder) {
    const g = { id: L.uid(), name: name || path.basename(folder || "Videos"), folders: folder ? [folder] : [], created: Date.now() };
    groups().push(g); save();
    return g;
  }
  function addFolder(id, folder) { const g = groupById(id); if (g && !g.folders.includes(folder)) { g.folders.push(folder); save(); } }
  function removeFolder(id, folder) { const g = groupById(id); if (g) { g.folders = g.folders.filter((f) => f !== folder); save(); } }
  function renameGroup(id, name) { const g = groupById(id); if (g && name) { g.name = name; save(); } }
  function removeGroup(id) { lib.groups = groups().filter((g) => g.id !== id); save(); }
  /** Where YouTube downloads for a group go (inside its first folder). */
  function downloadFolder(g) { return g.folders[0] || fsx.ensureDir(path.join(L.paths.downloads, "Lumo Clip Finder", fsx.safeName(g.name))); }

  function videosIn(g) {
    const out = [];
    for (const f of g.folders) {
      let st; try { st = fs.statSync(f); } catch (e) { continue; }
      if (st.isFile() && VIDEO.test(f)) out.push(f);
      else if (st.isDirectory()) out.push(...fsx.walk(f, (p) => VIDEO.test(p)));
    }
    return Array.from(new Set(out)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }

  /* ------------------------------------------------------------ file keys and index files */
  function readChunk(fd, pos, len) { const b = Buffer.alloc(len); const n = fs.readSync(fd, b, 0, len, pos); return b.slice(0, n); }
  /** Content key: size + first and last 2 MB. Survives moving and renaming. */
  function fileKey(file) {
    const st = fs.statSync(file), rec = load().files[file];
    if (rec && rec.size === st.size && rec.mtime === Math.round(st.mtimeMs)) return rec.key;
    const fd = fs.openSync(file, "r");
    try {
      const h = crypto.createHash("sha1"), part = 2 * 1024 * 1024;
      h.update(String(st.size)); h.update(readChunk(fd, 0, part)); if (st.size > part) h.update(readChunk(fd, Math.max(part, st.size - part), part));
      const key = h.digest("hex").slice(0, 24);
      lib.files[file] = { key, size: st.size, mtime: Math.round(st.mtimeMs) };
      return key;
    } finally { fs.closeSync(fd); }
  }
  const indexPath = (key) => path.join(IDX(), key + ".lfi");
  function writeIndex(key, meta, frames, packed) {
    const head = Buffer.from(JSON.stringify(Object.assign({ v: 1, key }, meta)), "utf8");
    const pad = (4 - ((8 + head.length) % 4)) % 4;
    const pre = Buffer.alloc(8 + head.length + pad);
    pre.write("LFI1", 0, "ascii"); pre.writeUInt32LE(head.length + pad, 4); head.copy(pre, 8); pre.fill(32, 8 + head.length);
    const f = Buffer.from(frames.buffer, frames.byteOffset, frames.byteLength), a = Buffer.from(packed.buffer, packed.byteOffset, packed.byteLength);
    const tmp = indexPath(key) + ".tmp";
    fs.writeFileSync(tmp, Buffer.concat([pre, f, a]));
    fs.renameSync(tmp, indexPath(key));
  }
  const cache = new Map();
  function readIndex(key) {
    if (cache.has(key)) { const v = cache.get(key); cache.delete(key); cache.set(key, v); return v; }
    let b;
    try { b = fs.readFileSync(indexPath(key)); } catch (e) { return null; }
    if (b.toString("ascii", 0, 4) !== "LFI1") return null;
    const hl = b.readUInt32LE(4), meta = JSON.parse(b.toString("utf8", 8, 8 + hl));
    const body = b.buffer.slice(b.byteOffset + 8 + hl, b.byteOffset + b.length);
    const frames = new Uint32Array(body, 0, meta.frames * 4);
    const packed = new Uint32Array(body, meta.frames * 16, meta.landmarks * 2);
    const v = { meta, frames, packed };
    cache.set(key, v);
    while (cache.size > 24) cache.delete(cache.keys().next().value);
    return v;
  }
  function isIndexed(file) { try { return fsx.exists(indexPath(fileKey(file))); } catch (e) { return false; } }
  function groupStatus(g) {
    const vids = videosIn(g);
    let done = 0, hours = 0;
    for (const v of vids) { const k = (() => { try { return fileKey(v); } catch (e) { return null; } })(); if (k && fsx.exists(indexPath(k))) { done++; const i = readIndexMeta(k); if (i) hours += i.duration / 3600; } }
    saveQuiet();
    return { videos: vids.length, indexed: done, hours };
  }
  const metaCache = new Map();
  function readIndexMeta(key) {
    if (metaCache.has(key)) return metaCache.get(key);
    try {
      const fd = fs.openSync(indexPath(key), "r");
      try { const h = readChunk(fd, 0, 8); const hl = h.readUInt32LE(4); const m = JSON.parse(readChunk(fd, 8, hl).toString("utf8")); metaCache.set(key, m); return m; }
      finally { fs.closeSync(fd); }
    } catch (e) { return null; }
  }

  /* ------------------------------------------------------------ decoding (one FFmpeg pass: picture + sound) */
  const nice = () => (L.isMac && fsx.exists("/usr/bin/nice") ? "/usr/bin/nice" : null);
  async function probe(file) {
    const fp = L.tools.find("ffprobe");
    if (!fp) return { duration: 0, video: true, audio: true };
    const r = await L.run(fp, ["-v", "error", "-show_entries", "format=duration:stream=codec_type", "-of", "json", file]);
    try { const j = JSON.parse(r.stdout); const types = (j.streams || []).map((s) => s.codec_type); return { duration: parseFloat(j.format.duration) || 0, video: types.includes("video"), audio: types.includes("audio") }; }
    catch (e) { return { duration: 0, video: true, audio: true }; }
  }
  /**
   * Decode a file (or a part) into picture hashes (4 per second) and audio landmarks.
   * o = { start, duration, video: bool, audio: bool, mirror: bool, onProgress(f), hwaccel }
   * Returns { promise, cancel } resolving to { hashes: Uint32Array (4 per frame), mirrored?, lm: {hashes, times}, seconds }.
   */
  function decode(file, o = {}) {
    let child = null, cancelled = false;
    const promise = (async () => {
      const ff = L.tools.require("ffmpeg");
      const info = await probe(file);
      const total = o.duration || Math.max(0, info.duration - (o.start || 0));
      const wantV = o.video !== false && info.video, wantA = o.audio !== false && info.audio;
      if (!wantV && !wantA) throw new Error("This file has no picture or sound Lumo can read.");
      const args = ["-hide_banner", "-nostdin", "-v", "error", "-stats", "-stats_period", "0.5"];
      if (o.hwaccel !== false && L.isMac && wantV) args.push("-hwaccel", "videotoolbox");
      if (o.start) args.push("-ss", String(o.start));
      if (o.duration) args.push("-t", String(o.duration));
      args.push("-i", file);
      if (wantV) args.push("-map", "0:v:0", "-an", "-vf", `fps=${C.FPS},scale=${C.SIDE}:${C.SIDE}:flags=area,format=gray`, "-f", "rawvideo", "pipe:1");
      if (wantA) args.push("-map", "0:a:0", "-vn", "-ac", "1", "-ar", String(C.SR), "-f", "s16le", "pipe:3");
      const n = nice();
      child = cp.spawn(n || ff, n ? ["-n", "15", ff, ...args] : args, { stdio: ["ignore", "pipe", "pipe", "pipe"], env: Object.assign({}, process.env, { PATH: "/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin" }) });
      const hashes = [], mhashes = [];
      let vbuf = Buffer.alloc(0), frames = 0;
      child.stdio[1].on("data", (d) => {
        vbuf = vbuf.length ? Buffer.concat([vbuf, d]) : d;
        while (vbuf.length >= FRAME_BYTES) {
          const px = new Uint8Array(vbuf.buffer.slice(vbuf.byteOffset, vbuf.byteOffset + FRAME_BYTES));
          hashes.push(...C.frameHashes(px));
          if (o.mirror) mhashes.push(...C.frameHashes(px, true));
          vbuf = vbuf.slice(FRAME_BYTES);
          frames++;
        }
      });
      // audio: landmarks in 60-second blocks with an overlap, so memory stays small for long films
      const HOP = C.HOP, CORE = 937 * HOP, OVER = 48 * HOP;
      let abuf = new Float32Array(0), aOffsetHops = 0;
      const lmH = [], lmT = [];
      const block = (final) => {
        const len = final ? abuf.length : CORE + OVER;
        if (len < C.WIN) { abuf = new Float32Array(0); return; }
        const lm = C.landmarks(abuf.subarray(0, len), aOffsetHops);
        const limit = aOffsetHops + (final ? Infinity : CORE / HOP);
        for (let i = 0; i < lm.hashes.length; i++) if (lm.times[i] < limit) { lmH.push(lm.hashes[i]); lmT.push(lm.times[i]); }
        if (!final) { abuf = abuf.slice(CORE); aOffsetHops += CORE / HOP; }
      };
      let aRest = null;
      if (child.stdio[3]) child.stdio[3].on("data", (d) => {
        if (aRest) { d = Buffer.concat([aRest, d]); aRest = null; }
        if (d.length % 2) { aRest = d.slice(d.length - 1); d = d.slice(0, d.length - 1); }
        const n16 = d.length / 2, f = new Float32Array(abuf.length + n16);
        f.set(abuf);
        for (let i = 0; i < n16; i++) f[abuf.length + i] = d.readInt16LE(2 * i) / 32768;
        abuf = f;
        while (abuf.length >= CORE + OVER) block(false);
      });
      let err = "";
      child.stdio[2].on("data", (d) => {
        const s = d.toString();
        err = (err + s).slice(-4000);
        const m = s.match(/time=(\d+):(\d+):([\d.]+)/g);
        if (m && total && o.onProgress) { const t = m[m.length - 1].match(/(\d+):(\d+):([\d.]+)/); o.onProgress(Math.min(1, (+t[1] * 3600 + +t[2] * 60 + +t[3]) / total)); }
      });
      const code = await new Promise((res) => child.on("close", (c) => res(c)));
      if (cancelled) throw Object.assign(new Error("Cancelled"), { cancelled: true });
      if (code !== 0) {
        if (o.hwaccel !== false && L.isMac && wantV && frames === 0) return decode(file, Object.assign({}, o, { hwaccel: false })).promise;
        throw new Error("FFmpeg couldn’t read “" + path.basename(file) + "”: " + (err.trim().split("\n").filter((l) => !/^frame=|time=/.test(l)).pop() || "error " + code));
      }
      block(true);
      return { hashes: Uint32Array.from(hashes), mirrored: o.mirror ? Uint32Array.from(mhashes) : null, lm: { hashes: Uint32Array.from(lmH), times: Uint32Array.from(lmT) }, seconds: frames / C.FPS || total, hasVideo: wantV, hasAudio: wantA };
    })();
    return { promise, cancel: () => { cancelled = true; try { child && child.kill("SIGTERM"); } catch (e) {} } };
  }

  /* ------------------------------------------------------------ indexing */
  let job = null;
  /** Index every video of a group that isn't indexed yet. onProgress({ file, n, of, fraction }) */
  async function indexGroup(id, onProgress) {
    if (job) throw new Error("Lumo is already indexing. Wait for it to finish or cancel it.");
    const g = groupById(id);
    if (!g) throw new Error("This group no longer exists.");
    L.tools.require("ffmpeg");
    const todo = videosIn(g).filter((v) => !isIndexed(v));
    saveQuiet();
    const state = { cancelled: false, current: null };
    job = { cancel: () => { state.cancelled = true; if (state.current) state.current.cancel(); } };
    let done = 0;
    const failed = [];
    try {
      for (const file of todo) {
        if (state.cancelled) break;
        const report = (f) => onProgress && onProgress({ file, n: done + 1, of: todo.length, fraction: f });
        report(0);
        state.current = decode(file, { onProgress: report });
        try {
          const r = await state.current.promise;
          writeIndex(fileKey(file), { name: path.basename(file), duration: r.seconds, frames: r.hashes.length / 4, landmarks: r.lm.hashes.length, created: Date.now() }, r.hashes, C.packLandmarks(r.lm.hashes, r.lm.times));
          done++;
        } catch (e) {
          if (e.cancelled) break;
          failed.push({ file, error: e.message });
          L.log.warn("clip finder index", file, e.message);
        }
      }
    } finally { job = null; save(); L.bus.emit("finder:changed"); }
    return { indexed: done, of: todo.length, failed, cancelled: state.cancelled };
  }
  const cancelIndexing = () => job && job.cancel();
  const isIndexing = () => !!job;

  /* ------------------------------------------------------------ searching */
  function queryFromDecoded(d, mirror) {
    const n = (mirror ? d.mirrored : d.hashes).length / 4, out = [];
    const src = mirror ? d.mirrored : d.hashes;
    for (let i = 0; i < n; i++) out.push({ t: i / C.FPS, h: [src[4 * i], src[4 * i + 1], src[4 * i + 2], src[4 * i + 3]] });
    return out;
  }
  function candidates(groupId) {
    const gs = groupId ? [groupById(groupId)].filter(Boolean) : groups();
    const out = [], seen = new Set();
    for (const g of gs) for (const v of videosIn(g)) {
      let key; try { key = fileKey(v); } catch (e) { continue; }
      if (seen.has(key) || !fsx.exists(indexPath(key))) continue;
      seen.add(key);
      out.push({ file: v, key, group: g.name });
    }
    return out;
  }
  /**
   * Search one query in the indexed videos.
   * q = { decoded, kind: "picture" | "sound" | "both", groupId, clipLength }
   * Returns results sorted best first: { file, name, group, start, end, speed, mirrored, by, confidence }
   */
  function searchDecoded(q) {
    const list = candidates(q.groupId);
    if (!list.length) throw new Error("No indexed videos yet. Add a group with your videos and let Lumo index it first.");
    const results = [];
    const picQ = q.kind !== "sound" && q.decoded.hashes.length ? queryFromDecoded(q.decoded, false) : null;
    const picM = picQ && q.decoded.mirrored ? queryFromDecoded(q.decoded, true) : null;
    const usable = picQ ? picQ.filter((x) => x.h[0] || x.h[1]).length : 0;
    const sndQ = q.kind !== "picture" && q.decoded.lm.hashes.length >= 8 ? q.decoded.lm : null;
    for (const c of list) {
      const idx = readIndex(c.key);
      if (!idx) continue;
      const len = q.clipLength || q.decoded.seconds || 0;
      if (picQ && usable) {
        for (const [query, mirrored] of [[picQ, false], [picM, true]]) {
          if (!query) continue;
          const m = C.matchClip(query, idx.frames);
          if (!m) continue;
          const conf = m.single ? m.score : (m.matched / Math.max(1, usable)) * Math.min(1, m.score / m.matched + 0.15);
          if ((m.single && m.score < 0.66) || (!m.single && (m.matched < Math.max(2, usable * 0.35)))) continue;
          results.push({ file: c.file, name: idx.meta.name, group: c.group, start: Math.max(0, m.start), end: m.single ? Math.min(idx.meta.duration, m.start + Math.max(len, 0)) : m.end, speed: m.speed, mirrored, by: "picture", confidence: Math.min(1, conf), single: !!m.single });
        }
      }
      if (sndQ) {
        const m = C.matchAudio(sndQ, idx.packed);
        const conf = m.votes / Math.max(20, m.of * 0.25);
        if (m.votes >= 8 && conf >= 0.25) {
          const start = (m.offsetHops * C.HOP) / C.SR;
          results.push({ file: c.file, name: idx.meta.name, group: c.group, start: Math.max(0, start), end: start + (q.decoded.seconds || len || 3), speed: 1, mirrored: false, by: "sound", confidence: Math.min(1, conf), votes: m.votes });
        }
      }
    }
    // picture + sound agreeing on the same moment = one stronger result
    results.sort((a, b) => b.confidence - a.confidence);
    const merged = [];
    for (const r of results) {
      const same = merged.find((m) => m.file === r.file && Math.abs(m.start - r.start) < 1.5);
      if (same) { if (same.by !== r.by) { same.by = "both"; same.confidence = Math.min(1, same.confidence + r.confidence * 0.5); } continue; }
      merged.push(Object.assign({}, r));
    }
    return merged.sort((a, b) => b.confidence - a.confidence).slice(0, 12);
  }

  /** Make a query from a file: image, audio or video (optionally a part). mode: clip | sound */
  async function decodeQuery(file, o = {}) {
    if (IMAGE.test(file)) {
      const ff = L.tools.require("ffmpeg");
      const out = fsx.tmpFile(".gray");
      try {
        const r = await L.run(ff, ["-hide_banner", "-nostdin", "-v", "error", "-y", "-i", file, "-frames:v", "1", "-vf", `scale=${C.SIDE}:${C.SIDE}:flags=area,format=gray`, "-f", "rawvideo", out]);
        if (r.code !== 0) throw new Error("Lumo couldn’t read this image.");
        const px = new Uint8Array(fs.readFileSync(out));
        return { hashes: Uint32Array.from(C.frameHashes(px)), mirrored: Uint32Array.from(C.frameHashes(px, true)), lm: { hashes: new Uint32Array(0), times: new Uint32Array(0) }, seconds: 0, image: true };
      } finally { fsx.rm(out); }
    }
    const max = o.maxSeconds || 30;
    return decode(file, { start: o.start || 0, duration: Math.min(max, o.duration || max), mirror: true, video: !AUDIO.test(file) && o.mode !== "sound", audio: o.mode !== "picture" }).promise;
  }

  /** Whole edit: split into shots and search each one (picture only — edits usually have music over them). */
  async function searchEdit(file, groupId, onProgress) {
    const d = await decode(file, { mirror: true, audio: false, duration: 600 }).promise;
    const n = d.hashes.length / 4;
    const sets = []; for (let i = 0; i < n; i++) sets.push([d.hashes[4 * i], d.hashes[4 * i + 1], d.hashes[4 * i + 2], d.hashes[4 * i + 3]]);
    const cuts = [0, ...C.shotCuts(sets), n];
    const shots = [];
    for (let s = 0; s < cuts.length - 1; s++) {
      const a = cuts[s], b = cuts[s + 1];
      if (b - a < 1) continue;
      const sub = (arr) => (arr ? arr.slice(4 * a, 4 * b) : null);
      const part = { hashes: sub(d.hashes), mirrored: sub(d.mirrored), lm: { hashes: new Uint32Array(0), times: new Uint32Array(0) }, seconds: (b - a) / C.FPS };
      let found = [];
      try { found = searchDecoded({ decoded: part, kind: "picture", groupId, clipLength: part.seconds }); } catch (e) { if (!shots.length) throw e; }
      shots.push({ at: a / C.FPS, length: (b - a) / C.FPS, results: found.slice(0, 3) });
      if (onProgress) onProgress((s + 1) / (cuts.length - 1));
    }
    return shots;
  }

  /* ------------------------------------------------------------ thumbnails, shots and export */
  async function thumb(file, t) {
    const out = path.join(fsx.ensureDir(path.join(L.paths.cache, "finder-thumbs")), crypto.createHash("sha1").update(file + "|" + t.toFixed(2)).digest("hex").slice(0, 20) + ".jpg");
    if (fsx.exists(out)) return out;
    const r = await L.run(L.tools.require("ffmpeg"), ["-hide_banner", "-nostdin", "-v", "error", "-y", "-ss", Math.max(0, t).toFixed(3), "-i", file, "-frames:v", "1", "-vf", "scale=320:-2", "-q:v", "4", out]);
    return r.code === 0 && fsx.exists(out) ? out : null;
  }
  /** The shot (cut to cut) around a moment, from the index, refined to the exact frame with FFmpeg. */
  async function shotAround(file, t) {
    const idx = readIndex(fileKey(file));
    if (!idx) return null;
    const n = idx.frames.length / 4, j = Math.min(n - 1, Math.max(0, Math.round(t * C.FPS)));
    const sets = []; for (let i = 0; i < n; i++) sets.push([idx.frames[4 * i], idx.frames[4 * i + 1]]);
    let a = j, b = j;
    while (a > 0 && C.ham(sets[a - 1][0], sets[a - 1][1], sets[a][0], sets[a][1]) < 22) a--;
    while (b < n - 1 && C.ham(sets[b][0], sets[b][1], sets[b + 1][0], sets[b + 1][1]) < 22) b++;
    const refine = async (approx) => {
      const r = await L.run(L.tools.require("ffmpeg"), ["-hide_banner", "-nostdin", "-ss", Math.max(0, approx - 0.6).toFixed(3), "-t", "1.2", "-i", file, "-an", "-vf", "select='gt(scene,0.25)',showinfo", "-f", "null", "-"]);
      const m = (r.stderr || "").match(/pts_time:([\d.]+)/);
      return m ? Math.max(0, approx - 0.6) + parseFloat(m[1]) : approx;
    };
    const start = a > 0 ? await refine(a / C.FPS) : 0;
    const end = b < n - 1 ? await refine((b + 1) / C.FPS) : idx.meta.duration;
    return { start, end };
  }
  const FORMATS = {
    prores_hq: { label: "ProRes 422 HQ", ext: ".mov", v: ["-c:v", "prores_ks", "-profile:v", "3", "-pix_fmt", "yuv422p10le"], a: ["-c:a", "pcm_s16le"] },
    prores: { label: "ProRes 422", ext: ".mov", v: ["-c:v", "prores_ks", "-profile:v", "2", "-pix_fmt", "yuv422p10le"], a: ["-c:a", "pcm_s16le"] },
    h264: { label: "H.264 (high quality)", ext: ".mp4", v: ["-c:v", "libx264", "-preset", "medium", "-crf", "15", "-pix_fmt", "yuv420p", "-movflags", "+faststart"], a: ["-c:a", "aac", "-b:a", "320k"] },
    small: { label: "Small MP4", ext: ".mp4", v: ["-c:v", "libx264", "-preset", "veryfast", "-crf", "24", "-pix_fmt", "yuv420p", "-vf", "scale='min(1920,iw)':-2", "-movflags", "+faststart"], a: ["-c:a", "aac", "-b:a", "160k"] }
  };
  const fmtTime = (t) => { const s = Math.max(0, t), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = Math.floor(s % 60); return (h ? h + "." : "") + String(m).padStart(2, "0") + "." + String(sec).padStart(2, "0"); };
  function outFolder() { return fsx.ensureDir(L.store.get("finder.folder") || path.join(L.paths.downloads, "..", "Lumo Clips")); }
  /** Save [start, end] of a video as a new file. Returns the file path. */
  async function exportClip(file, start, end, formatId, onProgress) {
    const F = FORMATS[formatId] || FORMATS.h264;
    const ff = L.tools.require("ffmpeg");
    let v = F.v;
    if (v.includes("libx264")) {
      const enc = await L.tools.encoders().catch(() => new Set(["libx264"]));
      if (!enc.has("libx264") && enc.has("h264_videotoolbox")) v = ["-c:v", "h264_videotoolbox", "-q:v", formatId === "small" ? "55" : "75", "-pix_fmt", "yuv420p", "-movflags", "+faststart"];
    }
    const name = fsx.safeName(path.basename(file).replace(/\.[^.]+$/, ""), 60) + " " + fmtTime(start);
    const out = fsx.uniquePath(path.join(outFolder(), name + F.ext));
    const dur = Math.max(1 / 30, end - start);
    const args = ["-hide_banner", "-nostdin", "-y", "-v", "error", "-stats", "-ss", start.toFixed(3), "-i", file, "-t", dur.toFixed(3), "-map", "0:v:0", "-map", "0:a:0?", ...v, ...F.a, out];
    const job = L.spawn(ff, args, { onLine: (s, l) => { const m = l.match(/time=(\d+):(\d+):([\d.]+)/); if (m && onProgress) onProgress(Math.min(1, (+m[1] * 3600 + +m[2] * 60 + +m[3]) / dur)); } });
    const r = await job.promise;
    if (r.code !== 0 || !fsx.exists(out)) { fsx.rm(out); throw new Error("Saving the clip failed: " + ((r.stderr || "").trim().split("\n").pop() || r.code)); }
    return out;
  }

  L.finder = {
    VIDEO, IMAGE, AUDIO, FORMATS, load, groups, groupById, addGroup, addFolder, removeFolder, renameGroup, removeGroup, downloadFolder, videosIn, groupStatus,
    fileKey, isIndexed, indexGroup, cancelIndexing, isIndexing, decode, decodeQuery, searchDecoded, searchEdit, thumb, shotAround, exportClip, outFolder, fmtTime,
    _test: { writeIndex, readIndex, indexPath }
  };
})();
