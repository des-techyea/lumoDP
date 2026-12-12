/* DPtoolkit — Voice isolation core. Pure JavaScript (no DOM, no Node APIs): the processing recipe,
   the command lines for FFmpeg and the speech model, file naming and the project tag. Runs in the
   panel and in tests.

   How a clip is cleaned (see voice.js):
     1. FFmpeg decodes the clip's first audio stream to 48 kHz float WAV. aresample's first_pts=0 pads
        the start, so an audio track that starts a few ms after the picture keeps that offset.
     2. DeepFilterNet 3, a neural speech-enhancement model, separates speech from noise. It works on
        the spectrum frame by frame and predicts how much of each band is voice; noise (fans, hum,
        traffic, room tone, hiss) is removed, the voice is rebuilt, not filtered. --compensate-delay
        removes the model's look-ahead so the result lines up sample-exactly with the original.
     3. FFmpeg writes the result at the source's sample rate and channel count: a 24-bit WAV for an
        audio file, or a MOV with the original video stream copied bit for bit for a video file.
   The original file is never touched. */
(function (root) {
  "use strict";

  const SR = 48000;
  const ENGINE = { name: "DeepFilterNet", version: "0.5.6" };

  /** atten = how far noise may be pushed down (dB): the model's output is mixed with the original so
      the noise floor drops by at most this much. pf = DeepFilterNet's post-filter (extra suppression
      in noisy bands, for very noisy recordings). */
  const STRENGTHS = {
    low: { label: "Low", atten: 12, pf: false, tip: "Gentle: lowers the noise and keeps a little room sound" },
    medium: { label: "Medium", atten: 30, pf: false, tip: "Clean dialogue for most recordings" },
    high: { label: "High", atten: 100, pf: true, tip: "Maximum: removes as much noise as possible" }
  };
  const strengthOf = (s) => (STRENGTHS[s] ? s : "medium");

  /** FFmpeg: the clip's first audio stream → 48 kHz float WAV, padded to the container start. */
  function decodeArgs(src, out, o = {}) {
    const a = ["-hide_banner", "-nostdin", "-v", "error", "-y"];
    if (o.start > 0) a.push("-ss", o.start.toFixed(3));
    a.push("-i", src);
    if (o.duration > 0) a.push("-t", o.duration.toFixed(3));
    a.push("-map", "0:a:0", "-vn", "-af", `aresample=${SR}:async=1:first_pts=0`, "-ac", String(channelsFor(o.channels)), "-c:a", "pcm_f32le", out);
    return a;
  }

  /** DeepFilterNet command line. It writes <outDir>/<same file name>. */
  function engineArgs(inWav, outDir, strength) {
    const s = STRENGTHS[strengthOf(strength)];
    const a = ["--compensate-delay", "--atten-lim-db", String(s.atten)];
    if (s.pf) a.push("--pf");
    a.push("--output-dir", outDir, inWav);
    return a;
  }

  /** FFmpeg: cleaned 48 kHz WAV → final file. Video: the original video stream is copied untouched. */
  function encodeArgs(o) {
    const a = ["-hide_banner", "-nostdin", "-v", "error", "-y"];
    const rate = o.sampleRate > 0 ? o.sampleRate : SR;
    if (o.video) {
      a.push("-i", o.src, "-i", o.clean, "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy");
    } else {
      a.push("-i", o.clean, "-map", "0:a:0");
    }
    // The model's look-ahead leaves the cleaned audio ~30 ms short at the end; it is padded with silence
    // back to the decoded length, so the cleaned file is exactly as long as the original (no lost frame).
    const pad = o.duration > 0 ? `,apad=whole_dur=${o.duration.toFixed(6)}` : "";
    // the format is named explicitly: the file is written under a temporary name first
    a.push("-af", `aresample=${rate}${pad}`, "-ac", String(channelsFor(o.channels)), "-c:a", "pcm_s24le", "-f", o.video ? "mov" : "wav", o.out);
    return a;
  }

  /** Length in seconds of a PCM WAV from its header (the fmt and data chunks); null if it can't be read. */
  function wavSeconds(buf) {
    if (!buf || buf.length < 12 || buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") return null;
    let rate = 0, blockAlign = 0;
    for (let i = 12; i + 8 <= buf.length;) {
      const id = buf.toString("ascii", i, i + 4), size = buf.readUInt32LE(i + 4);
      if (id === "fmt ") { rate = buf.readUInt32LE(i + 12); blockAlign = buf.readUInt16LE(i + 20); }
      if (id === "data") return rate && blockAlign ? size / blockAlign / rate : null;
      i += 8 + size + (size % 2);
    }
    return null;
  }

  /** The speech model handles mono and stereo; anything wider (5.1, 8-track recorders) is folded to stereo. */
  function channelsFor(n) { n = Math.round(+n || 0); return n === 1 ? 1 : 2; }

  /** ffprobe → what the file holds. */
  const probeArgs = (src) => ["-v", "error", "-show_entries", "stream=index,codec_type,codec_name,sample_rate,channels,duration:format=duration,format_name", "-of", "json", src];
  function parseProbe(json) {
    let j;
    try { j = typeof json === "string" ? JSON.parse(json) : json; } catch (e) { return null; }
    if (!j || !Array.isArray(j.streams)) return null;
    const audio = j.streams.find((s) => s.codec_type === "audio");
    const video = j.streams.find((s) => s.codec_type === "video" && !/^(png|mjpeg|bmp|gif)$/i.test(s.codec_name || "")); // cover art is not a picture track
    const dur = parseFloat((audio && audio.duration) || (j.format && j.format.duration)) || 0;
    return {
      hasAudio: !!audio, hasVideo: !!video,
      sampleRate: audio ? parseInt(audio.sample_rate, 10) || SR : SR,
      channels: audio ? parseInt(audio.channels, 10) || 2 : 2,
      duration: dur, format: (j.format && j.format.format_name) || ""
    };
  }

  /** Name of the cleaned file. The key (from path, size, date and strength) keeps versions apart and lets a file be reused. */
  function outputName(srcPath, strength, key, video) {
    const base = String(srcPath).split(/[\\/]/).pop().replace(/\.[^.]+$/, "").replace(/[\\/:*?"<>|]/g, "_");
    return `${base} (voice ${strengthOf(strength)} ${String(key).slice(0, 6)})${video ? ".mov" : ".wav"}`;
  }
  /** Stable short hash for a cache key (FNV-1a, 32 bit, hex). */
  function hash(s) {
    let h = 0x811c9dc5;
    s = String(s);
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return ("00000000" + h.toString(16)).slice(-8);
  }
  const cacheKey = (srcPath, size, mtimeMs, strength) => hash([srcPath, size, Math.round(mtimeMs), strengthOf(strength), ENGINE.version].join("|"));

  /** The part of the source to preview: `len` seconds around the playhead's source time, inside the file. */
  function previewWindow(sourceTime, sourceDuration, len = 8) {
    const dur = Math.max(0, +sourceDuration || 0);
    const l = Math.min(len, dur || len);
    let start = (+sourceTime || 0) - 1;
    start = Math.max(0, Math.min(start, dur - l));
    return { start: Math.max(0, start), duration: l };
  }

  /** Progress of the whole job: decode 0–8 %, model 8–92 % (estimated from the audio length), write 92–100 %. */
  function stageFraction(stage, f) {
    f = Math.max(0, Math.min(1, +f || 0));
    if (stage === "decode") return 0.08 * f;
    if (stage === "model") return 0.08 + 0.84 * f;
    if (stage === "encode") return 0.92 + 0.08 * f;
    return 1;
  }
  /** The model runs at roughly 1/8 of real time on a laptop; the bar eases towards 95 % of the stage and never stalls at 100 %. */
  function modelEstimate(elapsedSec, audioSec) {
    const expected = Math.max(2, audioSec * 0.12);
    return 0.95 * (1 - Math.exp(-elapsedSec / expected));
  }

  /** Tag written to the AE project item of a cleaned file, so it can be switched off/on and found again. */
  const TAG = "DPtoolkit voice isolation";
  const tagFor = (origId, strength) => `${TAG}|orig=${origId}|strength=${strengthOf(strength)}`;
  function parseTag(comment) {
    const m = String(comment || "").match(/^DPtoolkit voice isolation\|orig=(\d+)\|strength=(\w+)/);
    return m ? { origId: +m[1], strength: m[2] } : null;
  }

  const api = { SR, ENGINE, STRENGTHS, strengthOf, decodeArgs, engineArgs, encodeArgs, wavSeconds, channelsFor, probeArgs, parseProbe, outputName, hash, cacheKey, previewWindow, stageFraction, modelEstimate, TAG, tagFor, parseTag };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root && root.DPtoolkit) root.DPtoolkit.voiceCore = api;
})(typeof window !== "undefined" ? window : null);
