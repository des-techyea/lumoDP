/* DPtoolkit — media import: link detection, retrieval (yt-dlp or direct HTTP), conversion, timeline placement. */
(function () {
  "use strict";
  const L = window.Lumo;
  const { fs, path } = L.node;
  const { fsx } = L;

  const PLATFORMS = [
    { id: "tiktok", label: "TikTok", icon: "tiktok", re: /(^|\.)tiktok\.com$|^vm\.tiktok\.com$/i },
    { id: "youtube", label: "YouTube", icon: "youtube", re: /(^|\.)youtube\.com$|^youtu\.be$|(^|\.)youtube-nocookie\.com$/i },
    { id: "instagram", label: "Instagram", icon: "instagram", re: /(^|\.)instagram\.com$/i },
    { id: "pinterest", label: "Pinterest", icon: "pinterest", re: /(^|\.)pinterest\.[a-z.]+$|^pin\.it$/i },
    { id: "x", label: "X", icon: "x", re: /(^|\.)(x|twitter)\.com$/i }
  ];
  const VIDEO_EXT = /\.(mp4|mov|m4v|webm|mkv|avi)$/i;
  const AUDIO_EXT = /\.(mp3|wav|m4a|aac|flac|ogg|opus|aif|aiff)$/i;
  const AE_VIDEO = ["h264", "hevc", "prores", "mjpeg", "dnxhd", "png", "qtrle", "rawvideo"];
  const AE_AUDIO = ["aac", "mp3", "pcm_s16le", "pcm_s24le", "pcm_s32le", "pcm_f32le", "alac", "pcm_s16be", "pcm_s24be"];
  const AE_AUDIO_FILES = /\.(mp3|wav|aif|aiff|m4a|aac)$/i;

  function detect(raw) {
    const s = String(raw || "").trim();
    if (!s) return { valid: false, reason: "empty" };
    let u;
    try { u = new URL(/^[a-z]+:\/\//i.test(s) ? s : "https://" + s); } catch (e) { return { valid: false, reason: "That doesn’t look like a link." }; }
    if (!/^https?:$/.test(u.protocol)) return { valid: false, reason: "Only http and https links are supported." };
    if (!u.hostname || !u.hostname.includes(".")) return { valid: false, reason: "That doesn’t look like a link." };
    const host = u.hostname.replace(/^www\.|^m\./, "");
    const p = PLATFORMS.find((x) => x.re.test(host));
    if (p) return { valid: true, url: u.toString(), platform: p.id, label: p.label, icon: p.icon, direct: false };
    const file = decodeURIComponent(u.pathname.split("/").pop() || "");
    if (VIDEO_EXT.test(file)) return { valid: true, url: u.toString(), platform: "direct", label: "Direct video", icon: "film", direct: true, kind: "video", file };
    if (AUDIO_EXT.test(file)) return { valid: true, url: u.toString(), platform: "direct", label: "Direct audio", icon: "music", direct: true, kind: "audio", file };
    return { valid: true, url: u.toString(), platform: "generic", label: host, icon: "globe", direct: false };
  }

  /* ------------------------------------------------------------ probing */
  async function probe(file) {
    const r = await L.run(L.tools.require("ffprobe"), ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", file]);
    if (r.code !== 0) throw new Error("Couldn’t read the downloaded media: " + (r.stderr || "").trim().split("\n").pop());
    const j = JSON.parse(r.stdout || "{}");
    const streams = j.streams || [];
    const v = streams.find((s) => s.codec_type === "video" && !(s.disposition && s.disposition.attached_pic));
    const a = streams.find((s) => s.codec_type === "audio");
    return { format: j.format || {}, video: v || null, audio: a || null, duration: parseFloat((j.format || {}).duration) || parseFloat(v && v.duration) || 0 };
  }
  const rate = (s) => { if (!s) return 0; const [n, d] = String(s).split("/").map(Number); return d ? n / d : n || 0; };

  /** Variable frame rate detection from real packet timestamps (first ~20 s). */
  async function detectVFR(file, info) {
    const r = await L.run(L.tools.require("ffprobe"), ["-v", "error", "-select_streams", "v:0", "-read_intervals", "%+20",
      "-show_entries", "packet=pts_time", "-of", "csv=p=0", file]);
    const pts = r.stdout.split("\n").map(parseFloat).filter((x) => isFinite(x)).sort((a, b) => a - b);
    const avg = rate(info.video.avg_frame_rate), nominal = rate(info.video.r_frame_rate);
    if (pts.length < 10) return { vfr: Math.abs(avg - nominal) > 0.05 * Math.max(avg, 1), fps: avg || nominal, reason: "header" };
    const d = [];
    for (let i = 1; i < pts.length; i++) d.push(pts[i] - pts[i - 1]);
    const sorted = d.slice().sort((a, b) => a - b), med = sorted[Math.floor(sorted.length / 2)] || 0;
    const irregular = d.filter((x) => Math.abs(x - med) > med * 0.25).length / d.length;
    const vfr = irregular > 0.02 || (avg && nominal && Math.abs(avg - nominal) / nominal > 0.02);
    return { vfr, fps: avg || (med ? 1 / med : nominal), irregular, reason: "packets" };
  }

  const STANDARD = [[24000, 1001], [24, 1], [25, 1], [30000, 1001], [30, 1], [48, 1], [50, 1], [60000, 1001], [60, 1], [120, 1]];
  function nearestStandard(fps) {
    let best = STANDARD[4], d = Infinity;
    for (const s of STANDARD) { const e = Math.abs(s[0] / s[1] - fps); if (e < d) { d = e; best = s; } }
    return best;
  }

  /* ------------------------------------------------------------ ffmpeg runner with progress */
  function ffmpeg(args, duration, onProgress, job) {
    const p = L.spawn(L.tools.require("ffmpeg"), ["-hide_banner", "-nostdin", "-y", "-progress", "pipe:1", "-nostats", ...args], {
      onLine: (stream, line) => {
        if (stream !== "stdout") return;
        const m = line.match(/^out_time_(?:us|ms)=(\d+)/);
        if (m && duration > 0 && onProgress) onProgress(Math.min(1, +m[1] / 1e6 / duration));
      }
    });
    if (job) job._kill = p.kill;
    return p.promise.then((r) => {
      if (r.killed) throw Object.assign(new Error("Cancelled"), { cancelled: true });
      if (r.code !== 0) throw new Error("Conversion failed: " + (r.stderr || "").trim().split("\n").slice(-2).join(" "));
      return r;
    });
  }

  /* ------------------------------------------------------------ job */
  class ImportJob {
    constructor(opts) {
      this.opts = Object.assign({ quality: "best", soundOnly: false, smooth: true, editCodec: "h264", place: true }, opts);
      this.cancelled = false;
      this.listeners = [];
      this.tmpDir = null;
      this._kill = null;
    }
    on(fn) { this.listeners.push(fn); return this; }
    emit(stage, fraction, text, extra) { for (const f of this.listeners) { try { f({ stage, fraction, text, extra }); } catch (e) {} } }
    cancel() {
      this.cancelled = true;
      if (this._kill) this._kill();
      if (this._http) this._http.cancel();
    }
    check() { if (this.cancelled) throw Object.assign(new Error("Cancelled"), { cancelled: true }); }

    async run() {
      const o = this.opts;
      const info = detect(o.url);
      if (!info.valid) throw Object.assign(new Error(info.reason === "empty" ? "Paste a link first." : info.reason), { code: "BAD_URL" });
      this.emit("validate", 1, `Link recognised: ${info.label}`);
      const folder = o.folder || L.paths.downloads;
      fsx.ensureDir(folder);
      this.tmpDir = path.join(folder, ".lumo-tmp-" + L.uid());
      fsx.ensureDir(this.tmpDir);
      try {
        L.tools.require("ffprobe");
        let file = info.direct ? await this.direct(info) : await this.ytdlp(info);
        this.check();
        const final = await this.convert(file, folder);
        this.check();
        let placed = null;
        if (o.import !== false) {
          this.emit("import", null, "Importing into After Effects…");
          placed = await L.host.call("importAndPlace", { path: final, folder: L.store.get("media.projectFolder") || "DPtoolkit Imports", place: o.place !== false });
        }
        this.emit("done", 1, "Done");
        return { file: final, placed, source: info };
      } finally {
        fsx.rm(this.tmpDir);
      }
    }

    async direct(info) {
      this.emit("download", null, "Connecting…");
      const name = fsx.safeName(info.file || "download");
      const dest = path.join(this.tmpDir, name);
      const t0 = Date.now();
      this._http = L.httpGet(info.url, {
        toFile: dest, timeout: 45000,
        onProgress: (p) => {
          const sec = (Date.now() - t0) / 1000, speed = p.received / Math.max(sec, 0.001);
          this.emit("download", p.total ? p.received / p.total : null, "Downloading",
            { received: p.received, total: p.total, speed, eta: p.total ? (p.total - p.received) / Math.max(speed, 1) : null });
        }
      });
      try { await this._http.promise; }
      catch (e) {
        if (e.cancelled) throw e;
        if (e.status === 401 || e.status === 403) throw new Error("The server refused access to this file (it may be private or require signing in).");
        if (e.status === 404) throw new Error("The file wasn’t found at this link (404).");
        throw new Error("Download failed: " + e.message);
      }
      return dest;
    }

    async ytdlp(info) {
      const bin = L.tools.require("ytdlp");
      const ff = L.tools.require("ffmpeg");
      const o = this.opts;
      const caps = { "4k": 2160, "1080": 1080, "720": 720 };
      const H = caps[o.quality] || 0;
      const args = ["--no-playlist", "--newline", "--no-colors", "--no-mtime", "--no-part", "--no-config",
        "--trim-filenames", "120", "-o", path.join(this.tmpDir, "%(title).90B [%(id)s].%(ext)s"),
        "--print", "after_move:LUMOFILE %(filepath)s",
        "--progress-template", "download:LUMOPROG %(progress.downloaded_bytes)s %(progress.total_bytes)s %(progress.total_bytes_estimate)s %(progress.speed)s %(progress.eta)s",
        "--ffmpeg-location", path.dirname(ff)];
      if (o.soundOnly) args.push("-f", "bestaudio/best");
      else {
        // prefer the best resolution up to the cap, never upscale; prefer H.264/AAC when equal
        args.push("-f", "bv*+ba/b", "-S", (H ? `res:${H}` : "res") + ",fps,vcodec:h264,acodec:aac", "--merge-output-format", "mp4/mkv");
      }
      args.push("--", info.url);

      let parts = 1, part = 0, finalFile = null, lastErr = "";
      this.emit("download", null, "Contacting " + info.label + "…");
      const proc = L.spawn(bin, args, {
        onLine: (stream, line) => {
          if (line.startsWith("LUMOFILE ")) { finalFile = line.slice(9).trim(); return; }
          const fm = line.match(/Downloading (\d+) format\(s\): (\S+)/);
          if (fm) { parts = fm[2].split("+").length; return; }
          if (/\[download\] Destination:/.test(line)) { part++; return; }
          if (line.startsWith("LUMOPROG ")) {
            const [, got, total, est, speed, eta] = line.split(/\s+/);
            const t = parseFloat(total) || parseFloat(est) || 0, g = parseFloat(got) || 0;
            const p = Math.max(part, 1);
            const label = parts > 1 ? (p === 1 ? "Downloading video" : "Downloading audio") + ` (${p}/${parts})` : "Downloading";
            this.emit("download", t ? (p - 1 + g / t) / parts : null, label, { received: g, total: t, speed: parseFloat(speed) || null, eta: parseFloat(eta) || null });
            return;
          }
          if (/\[Merger\]|\[ExtractAudio\]|\[FixupM3u8\]|\[VideoConvertor\]/.test(line)) this.emit("download", 1, "Merging streams…");
          if (/^ERROR:/.test(line)) lastErr = line.replace(/^ERROR:\s*/, "");
        }
      });
      this._kill = proc.kill;
      const r = await proc.promise;
      if (r.killed) throw Object.assign(new Error("Cancelled"), { cancelled: true });
      if (r.code !== 0) throw new Error(friendlyYtdlpError(lastErr || (r.stderr || "").trim().split("\n").pop(), info));
      if (!finalFile || !fsx.exists(finalFile)) {
        const files = fsx.walk(this.tmpDir);
        finalFile = files.sort((a, b) => fs.statSync(b).size - fs.statSync(a).size)[0];
      }
      if (!finalFile) throw new Error("The download finished but no media file was produced.");
      return finalFile;
    }

    async convert(file, folder) {
      const o = this.opts;
      this.emit("convert", null, "Inspecting media…");
      const info = await probe(file);
      const base = path.basename(file).replace(/\.[^.]+$/, "").replace(/\s*\[[^\]]+\]$/, "");
      const dur = info.duration;
      const progress = (txt) => (f) => this.emit("convert", f, txt);

      if (o.soundOnly || !info.video) {
        if (!info.audio) throw new Error("This media has no audio track.");
        if (!o.soundOnly && AE_AUDIO_FILES.test(file) && AE_AUDIO.includes(info.audio.codec_name)) {
          return this.finish(file, path.join(folder, base + path.extname(file)));
        }
        const sr = +info.audio.sample_rate;
        const rateOut = [44100, 48000, 88200, 96000].includes(sr) ? sr : 48000;
        const out = fsx.uniquePath(path.join(folder, base + ".wav"));
        await ffmpeg(["-i", file, "-map", "0:a:0", "-vn", "-c:a", "pcm_s24le", "-ar", String(rateOut), out], dur, progress("Converting to WAV (24-bit)"), this);
        return out;
      }

      const v = info.video, a = info.audio;
      const ext = path.extname(file).toLowerCase();
      const compatV = AE_VIDEO.includes(v.codec_name);
      const compatA = !a || AE_AUDIO.includes(a.codec_name);
      const containerOk = [".mp4", ".mov", ".m4v"].includes(ext);
      let vfr = { vfr: false, fps: rate(v.avg_frame_rate) };
      if (o.smooth) { this.emit("convert", null, "Checking frame rate…"); vfr = await detectVFR(file, info); }
      this.check();

      if (!compatV || (o.smooth && vfr.vfr)) {
        const [num, den] = nearestStandard(vfr.fps || rate(v.avg_frame_rate) || 30);
        const fpsStr = `${num}/${den}`;
        const enc = await L.tools.encoders();
        const major = await L.tools.ffmpegMajor();
        const cfr = major >= 5 ? ["-fps_mode", "cfr"] : ["-vsync", "cfr"];
        const prores = o.editCodec === "prores";
        let vArgs;
        if (prores) vArgs = enc.has("prores_videotoolbox") ? ["-c:v", "prores_videotoolbox", "-profile:v", "2"] : ["-c:v", "prores_ks", "-profile:v", "2", "-pix_fmt", "yuv422p10le"];
        else if (enc.has("libx264")) vArgs = ["-c:v", "libx264", "-preset", "medium", "-crf", "16", "-pix_fmt", "yuv420p", "-g", String(Math.round(num / den)), "-movflags", "+faststart"];
        else if (enc.has("h264_videotoolbox")) vArgs = ["-c:v", "h264_videotoolbox", "-q:v", "70", "-pix_fmt", "yuv420p", "-movflags", "+faststart"];
        else throw new Error("Your FFmpeg build has no H.264 encoder. Choose ProRes in Settings › Media.");
        const aArgs = a ? (prores ? ["-c:a", "pcm_s24le"] : ["-c:a", "aac", "-b:a", "320k"]) : ["-an"];
        const out = fsx.uniquePath(path.join(folder, base + (prores ? ".mov" : ".mp4")));
        const why = !compatV ? `${v.codec_name.toUpperCase()} isn’t supported by After Effects` : "variable frame rate";
        await ffmpeg(["-i", file, "-map", "0:v:0", ...(a ? ["-map", "0:a:0"] : []), ...cfr, "-r", fpsStr, ...vArgs, ...aArgs, out],
          dur, progress(`Converting (${why}) → ${prores ? "ProRes 422" : "H.264"} ${(num / den).toFixed(3).replace(/\.?0+$/, "")} fps`), this);
        return out;
      }
      if (!compatA || !containerOk) {
        const out = fsx.uniquePath(path.join(folder, base + (v.codec_name === "prores" ? ".mov" : ".mp4")));
        await ffmpeg(["-i", file, "-map", "0:v:0", ...(a ? ["-map", "0:a:0"] : []), "-c:v", "copy", ...(a ? (compatA ? ["-c:a", "copy"] : ["-c:a", "aac", "-b:a", "320k"]) : []), "-movflags", "+faststart", out],
          dur, progress(compatA ? "Repackaging (no re-encode)" : "Converting audio to AAC (video untouched)"), this);
        return out;
      }
      this.emit("convert", 1, "Already edit-ready — no conversion needed");
      return this.finish(file, path.join(folder, base + ext));
    }

    finish(src, dest) {
      dest = fsx.uniquePath(dest);
      try { fs.renameSync(src, dest); } catch (e) { fs.copyFileSync(src, dest); }
      return dest;
    }
  }

  function friendlyYtdlpError(msg, info) {
    const m = String(msg || "");
    if (/private|login|sign in|logged-in|authentication|cookies/i.test(m)) return `${info.label}: this content is private or requires signing in, so it can’t be retrieved.`;
    if (/DRM/i.test(m)) return `${info.label}: this content is DRM-protected and can’t be retrieved.`;
    if (/unavailable|removed|not available|does not exist|404/i.test(m)) return `${info.label}: the media is unavailable (removed, region-locked or the link is wrong).`;
    if (/Unsupported URL/i.test(m)) return "This link isn’t supported. Paste a direct link to a video or audio file, or a supported platform link.";
    if (/HTTP Error 429|rate/i.test(m)) return `${info.label} is rate-limiting requests. Try again in a few minutes.`;
    if (/ffmpeg/i.test(m) && /not found|not installed/i.test(m)) return "FFmpeg is required to merge video and audio. Install it in Settings › Advanced.";
    return m ? `${info.label}: ${m}` : "The download failed.";
  }

  L.media = { detect, probe, detectVFR, nearestStandard, ImportJob, PLATFORMS, friendlyYtdlpError };
})();
