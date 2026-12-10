/* DPtoolkit — bad frame detection with real frame analysis (FFmpeg: per-frame checksum, luma/chroma stats,
   scene-difference score and decoder errors). Results are reported; footage is never modified. */
(function () {
  "use strict";
  const L = window.DPtoolkit;

  const lerp = (a, b, t) => a + (b - a) * t;

  /** Parse FFmpeg stderr from the analysis filter graph into per-frame records. */
  function parse(stderr) {
    const frames = [];
    const errors = [];
    let pendingScene = null, pendingMetaFrame = null;
    const lines = stderr.split(/\r?\n/);
    for (const line of lines) {
      let m = line.match(/Parsed_metadata_\d+ @ [^\]]+\] frame:(\d+)\s+pts:\S+\s+pts_time:(\S+)/);
      if (m) { pendingMetaFrame = +m[1]; continue; }
      m = line.match(/Parsed_metadata_\d+ @ [^\]]+\] lavfi\.scene_score=([\d.]+)/);
      if (m) { pendingScene = { frame: pendingMetaFrame, score: +m[1] }; continue; }
      m = line.match(/Parsed_showinfo_\d+ @ [^\]]+\] n:\s*(\d+) pts:\s*\S+\s+pts_time:(\S+).*?checksum:([0-9A-Fa-f]+).*?mean:\[([^\]]+)\].*?stdev:\[([^\]]+)\]/);
      if (m) {
        const n = +m[1];
        const mean = m[4].trim().split(/\s+/).map(Number), stdev = m[5].trim().split(/\s+/).map(Number);
        frames.push({ n, t: parseFloat(m[2]), checksum: m[3], meanY: mean[0], meanU: mean[1], meanV: mean[2], stdevY: stdev[0],
          scene: pendingScene && pendingScene.frame === n ? pendingScene.score : null });
        pendingScene = null;
        continue;
      }
      if (/^\[(h264|hevc|mpeg4|vp9|av1|prores|mjpeg|dnxhd|mov,mp4[^\]]*) @/i.test(line) && /(error|corrupt|concealing|invalid|missing|decode_slice)/i.test(line)) {
        errors.push({ afterFrame: frames.length ? frames[frames.length - 1].n : -1, message: line.replace(/^\[[^\]]+\]\s*/, "") });
      }
    }
    return { frames, errors };
  }

  /**
   * Classify frames. sensitivity 0..100 (higher = more findings).
   * Returns [{type, n, t, frames, detail}] in source time.
   */
  function classify(parsed, sensitivity) {
    const s = Math.max(0, Math.min(100, sensitivity)) / 100;
    const { frames, errors } = parsed;
    const out = [];
    if (!frames.length) return out;
    const t0 = frames[0].t;
    // adaptive: genuinely repeated frames score near zero, far below the clip's typical frame-to-frame change
    const scores = frames.map((f) => f.scene).filter((x) => x != null).sort((a, b) => a - b);
    const median = scores.length ? scores[Math.floor(scores.length / 2)] : 0;
    const dupScene = Math.min(lerp(0.000002, 0.00004, s), Math.max(median * lerp(0.005, 0.05, s), 0.000001));
    const freezeMin = Math.round(lerp(14, 4, s));
    const blackMean = lerp(17, 30, s), blackStd = lerp(2.5, 9, s);
    const glitchScene = lerp(0.7, 0.32, s);

    const black = (f) => f.meanY < blackMean && f.stdevY < blackStd;
    const isDup = frames.map((f, i) => i > 0 && !black(f) && (f.checksum === frames[i - 1].checksum || (f.scene != null && f.scene < dupScene)));
    // duplicate runs → frozen (long) or duplicate (short)
    for (let i = 1; i < frames.length; i++) {
      if (!isDup[i]) continue;
      let j = i;
      while (j + 1 < frames.length && isDup[j + 1]) j++;
      const count = j - i + 1;
      if (count + 1 >= freezeMin) out.push({ type: "frozen", n: frames[i - 1].n, t: frames[i - 1].t - t0, frames: count + 1, detail: `${count + 1} identical frames` });
      else for (let k = i; k <= j; k++) out.push({ type: "duplicate", n: frames[k].n, t: frames[k].t - t0, frames: 1, detail: "Repeats the previous frame" });
      i = j;
    }
    // black and corrupted-looking frames
    for (let i = 0; i < frames.length; i++) {
      const f = frames[i];
      const green = f.meanU < 40 && f.meanV < 40 && f.meanY < 90;
      if (green) { out.push({ type: "corrupt", n: f.n, t: f.t - t0, frames: 1, detail: "Green/empty frame (typical decode damage)" }); continue; }
      if (f.meanY < blackMean && f.stdevY < blackStd) {
        let j = i;
        while (j + 1 < frames.length && frames[j + 1].meanY < blackMean && frames[j + 1].stdevY < blackStd) j++;
        out.push({ type: "black", n: f.n, t: f.t - t0, frames: j - i + 1, detail: j > i ? `${j - i + 1} black frames` : "Black frame" });
        i = j;
        continue;
      }
      // isolated glitch: very different from previous AND next, while not a hard cut
      if (i > 0 && i + 1 < frames.length && f.scene != null && frames[i + 1].scene != null &&
          f.scene > glitchScene && frames[i + 1].scene > glitchScene && !isDup[i]) {
        out.push({ type: "corrupt", n: f.n, t: f.t - t0, frames: 1, detail: "Single-frame glitch (differs from both neighbours)" });
      }
    }
    // decoder errors
    const seen = new Set();
    for (const e of errors) {
      const idx = frames.findIndex((f) => f.n > e.afterFrame);
      const f = frames[idx >= 0 ? idx : frames.length - 1];
      if (seen.has(f.n)) continue;
      seen.add(f.n);
      out.push({ type: "corrupt", n: f.n, t: f.t - t0, frames: 1, detail: "Decoder error: " + e.message.slice(0, 90) });
    }
    out.sort((a, b) => a.t - b.t);
    return out;
  }

  /** Run the analysis. Returns { results, frames, duration, job }. */
  function analyze(file, o = {}) {
    const ff = L.tools.require("ffmpeg");
    const args = ["-hide_banner", "-nostdin", "-nostats", "-loglevel", "info", "-i", file, "-map", "0:v:0", "-an", "-sn",
      "-vf", "scale=320:-2:flags=bilinear,select='gte(scene\\,0)',metadata=print:key=lavfi.scene_score,showinfo", "-f", "null", "-"];
    let killFn = null;
    const promise = (async () => {
      let duration = o.duration || 0;
      const proc = L.spawn(ff, args, {
        onLine: (stream, line) => {
          if (!duration) { const d = line.match(/Duration: (\d+):(\d+):([\d.]+)/); if (d) duration = +d[1] * 3600 + +d[2] * 60 + +d[3]; }
          const m = o.onProgress && line.match(/Parsed_showinfo_\d+ .* pts_time:(\S+)/);
          if (m && duration) o.onProgress(Math.min(1, parseFloat(m[1]) / duration));
        }
      });
      killFn = proc.kill;
      const r = await proc.promise;
      if (r.killed) throw Object.assign(new Error("Cancelled"), { cancelled: true });
      if (r.code !== 0) throw new Error("Analysis failed: " + r.stderr.trim().split("\n").pop());
      const parsed = parse(r.stderr);
      return { parsed, results: classify(parsed, o.sensitivity == null ? 50 : o.sensitivity), frames: parsed.frames.length, duration };
    })();
    return { promise, cancel: () => killFn && killFn() };
  }

  /** Convert a source-time result into composition time for the analysed layer. */
  function toCompTime(r, layer) {
    if (layer.timeRemap) return null;
    const t = layer.startTime + r.t * (layer.stretch / 100);
    if (t < layer.inPoint - 1e-6 || t >= layer.outPoint - 1e-6) return null;
    return t;
  }

  const LABELS = { duplicate: "Duplicate", frozen: "Frozen", black: "Black", corrupt: "Corrupted" };
  const MARKER_COLORS = { duplicate: 2, frozen: 11, black: 16, corrupt: 1 };

  L.badframes = { parse, classify, analyze, toCompTime, LABELS, MARKER_COLORS };
})();
