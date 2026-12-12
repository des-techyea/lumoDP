// Voice isolation core: the processing recipe (command lines), file naming, preview window and project tag.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const V = require("../app/js/services/voice-core.js");

test("three strengths, each a real setting of the speech model; unknown values fall back to Medium", () => {
  assert.deepEqual(Object.keys(V.STRENGTHS), ["low", "medium", "high"]);
  assert.ok(V.STRENGTHS.low.atten < V.STRENGTHS.medium.atten && V.STRENGTHS.medium.atten < V.STRENGTHS.high.atten);
  assert.equal(V.strengthOf("nope"), "medium");
  assert.equal(V.strengthOf("high"), "high");
});

test("decode: first audio stream only, 48 kHz float, padded to the container start (keeps the A/V offset)", () => {
  const a = V.decodeArgs("/in/talk.mp4", "/w/in.wav", { channels: 1 });
  assert.deepEqual(a.slice(a.indexOf("-map"), a.indexOf("-map") + 2), ["-map", "0:a:0"]);
  assert.ok(a.includes("-vn"));
  assert.equal(a[a.indexOf("-af") + 1], "aresample=48000:async=1:first_pts=0");
  assert.equal(a[a.indexOf("-c:a") + 1], "pcm_f32le");
  assert.equal(a[a.indexOf("-ac") + 1], "1");
  assert.equal(a[a.length - 1], "/w/in.wav");
  assert.ok(!a.includes("-ss"), "full file unless a start is given");
  const p = V.decodeArgs("/in/a.wav", "/w/in.wav", { start: 12.3456, duration: 8, channels: 6 });
  assert.equal(p[p.indexOf("-ss") + 1], "12.346");
  assert.ok(p.indexOf("-ss") < p.indexOf("-i"), "fast seek before the input");
  assert.equal(p[p.indexOf("-t") + 1], "8.000");
  assert.equal(p[p.indexOf("-ac") + 1], "2", "surround is folded to stereo");
});

test("model: delay compensated, attenuation limit per strength, post-filter only on High", () => {
  const low = V.engineArgs("/w/in.wav", "/w/out", "low"), high = V.engineArgs("/w/in.wav", "/w/out", "high");
  assert.ok(low.includes("--compensate-delay") && high.includes("--compensate-delay"));
  assert.equal(low[low.indexOf("--atten-lim-db") + 1], String(V.STRENGTHS.low.atten));
  assert.equal(high[high.indexOf("--atten-lim-db") + 1], String(V.STRENGTHS.high.atten));
  assert.ok(!low.includes("--pf") && high.includes("--pf"));
  assert.deepEqual(low.slice(-3), ["--output-dir", "/w/out", "/w/in.wav"]);
});

test("encode: video stream copied bit for bit, never cut short; audio back at the source rate, 24-bit", () => {
  const v = V.encodeArgs({ video: true, src: "/in/talk.mp4", clean: "/w/out/in.wav", out: "/o/x.mov.part", sampleRate: 44100, channels: 2 });
  assert.deepEqual(v.slice(v.indexOf("-map"), v.indexOf("-map") + 4), ["-map", "0:v:0", "-map", "1:a:0"]);
  assert.equal(v[v.indexOf("-c:v") + 1], "copy");
  assert.ok(!v.includes("-shortest"), "-shortest would drop the last video frames");
  assert.equal(v[v.indexOf("-af") + 1], "aresample=44100");
  assert.equal(v[v.indexOf("-c:a") + 1], "pcm_s24le");
  assert.equal(v[v.indexOf("-f") + 1], "mov");
  const a = V.encodeArgs({ video: false, clean: "/w/out/in.wav", out: "/o/x.wav.part", sampleRate: 0, channels: 1 });
  assert.ok(!a.includes("-c:v"));
  assert.equal(a[a.indexOf("-af") + 1], "aresample=48000");
  assert.equal(a[a.indexOf("-f") + 1], "wav");
  assert.equal(a[a.indexOf("-ac") + 1], "1");
});

test("probe: audio facts; cover art is not a video track; bad input gives null", () => {
  const p = V.parseProbe({ streams: [{ codec_type: "video", codec_name: "mjpeg" }, { codec_type: "audio", sample_rate: "44100", channels: 2, duration: "61.5" }], format: { duration: "61.6", format_name: "mp3" } });
  assert.deepEqual([p.hasAudio, p.hasVideo, p.sampleRate, p.channels, p.duration], [true, false, 44100, 2, 61.5]);
  const v = V.parseProbe(JSON.stringify({ streams: [{ codec_type: "video", codec_name: "h264" }], format: {} }));
  assert.deepEqual([v.hasAudio, v.hasVideo], [false, true]);
  assert.equal(V.parseProbe("not json"), null);
});

test("file names: readable, per strength, safe characters, extension by kind", () => {
  assert.equal(V.outputName("/a/b/Interview: take 2.mp4", "high", "abcdef1234", true), "Interview_ take 2 (voice high abcdef).mov");
  assert.equal(V.outputName("C:\\clips\\vo.WAV", "low", "123456", false), "vo (voice low 123456).wav");
  const k1 = V.cacheKey("/a.wav", 100, 1000, "low"), k2 = V.cacheKey("/a.wav", 100, 1000, "high"), k3 = V.cacheKey("/a.wav", 101, 1000, "low");
  assert.equal(k1, V.cacheKey("/a.wav", 100, 1000.2, "low"), "stable");
  assert.notEqual(k1, k2); assert.notEqual(k1, k3);
  assert.match(k1, /^[0-9a-f]{8}$/);
});

test("preview window: 8 s from just before the playhead, always inside the file", () => {
  assert.deepEqual(V.previewWindow(10, 60), { start: 9, duration: 8 });
  assert.deepEqual(V.previewWindow(0.3, 60), { start: 0, duration: 8 });
  assert.deepEqual(V.previewWindow(59, 60), { start: 52, duration: 8 });
  assert.deepEqual(V.previewWindow(2, 5), { start: 0, duration: 5 }, "short clip: all of it");
});

test("progress: stages in order, model estimate rises but never reaches the end", () => {
  assert.equal(V.stageFraction("decode", 0), 0);
  assert.ok(V.stageFraction("decode", 1) <= V.stageFraction("model", 0));
  assert.ok(V.stageFraction("model", 1) <= V.stageFraction("encode", 0));
  assert.equal(V.stageFraction("encode", 1), 1);
  const a = V.modelEstimate(1, 60), b = V.modelEstimate(5, 60), c = V.modelEstimate(1e6, 60);
  assert.ok(a < b && b < c && c <= 0.95);
});

test("project tag round-trips and ignores other comments", () => {
  assert.deepEqual(V.parseTag(V.tagFor(42, "high")), { origId: 42, strength: "high" });
  assert.equal(V.parseTag("my own note"), null);
  assert.equal(V.parseTag(""), null);
});

test("encode pads the cleaned audio back to the decoded length; WAV length read from the header", () => {
  const a = V.encodeArgs({ video: false, clean: "/c.wav", out: "/o.wav", sampleRate: 48000, channels: 2, duration: 22.039312 });
  assert.equal(a[a.indexOf("-af") + 1], "aresample=48000,apad=whole_dur=22.039312");
  const n = V.encodeArgs({ video: true, src: "/s.mp4", clean: "/c.wav", out: "/o.mov", sampleRate: 48000, channels: 2 });
  assert.equal(n[n.indexOf("-af") + 1], "aresample=48000", "no padding without a known length");
  const wav = (rate, ch, bytesPerSample, frames, extra) => {
    const fmt = Buffer.alloc(24); fmt.write("fmt ", 0); fmt.writeUInt32LE(16, 4); fmt.writeUInt16LE(3, 8); fmt.writeUInt16LE(ch, 10);
    fmt.writeUInt32LE(rate, 12); fmt.writeUInt32LE(rate * ch * bytesPerSample, 16); fmt.writeUInt16LE(ch * bytesPerSample, 20); fmt.writeUInt16LE(bytesPerSample * 8, 22);
    const data = Buffer.alloc(8); data.write("data", 0); data.writeUInt32LE(frames * ch * bytesPerSample, 4);
    const head = Buffer.alloc(12); head.write("RIFF", 0); head.write("WAVE", 8);
    return Buffer.concat([head, extra || Buffer.alloc(0), fmt, data]);
  };
  assert.equal(V.wavSeconds(wav(48000, 2, 4, 96000)), 2);
  const list = Buffer.alloc(8 + 26); list.write("LIST", 0); list.writeUInt32LE(26, 4);
  assert.equal(V.wavSeconds(wav(44100, 1, 3, 44100 * 3, list)), 3, "skips other chunks");
  assert.equal(V.wavSeconds(Buffer.from("nope")), null);
});
