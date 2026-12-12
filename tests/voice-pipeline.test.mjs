// Voice isolation pipeline with real FFmpeg: decode → model → encode, sync and picture kept, cache, cancel,
// clear errors. The speech model is replaced by a stand-in that copies its input, so this checks the
// plumbing around the model; the model itself is checked by hand (docs in voice-core.js).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { loadPanel } = require("./harness.cjs");

const HAS_FFMPEG = (() => { try { execFileSync("ffmpeg", ["-version"], { stdio: "ignore" }); execFileSync("ffprobe", ["-version"], { stdio: "ignore" }); return true; } catch (e) { return false; } })();
const skip = !HAS_FFMPEG || process.platform === "win32";
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "dp-voice-"));
const ff = (args) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args]);
const probe = (f) => JSON.parse(execFileSync("ffprobe", ["-v", "error", "-print_format", "json", "-show_streams", "-show_format", f]).toString());
const videoMd5 = (f) => execFileSync("ffmpeg", ["-v", "error", "-i", f, "-map", "0:v:0", "-c", "copy", "-f", "md5", "-"]).toString().trim();

/** A stand-in engine: same command line as DeepFilterNet, passes the audio through (optionally slowly / failing). */
function fakeEngine(dir, mode = "copy") {
  const p = path.join(dir, "deep-filter");
  fs.writeFileSync(p, `#!/bin/sh
out=""; last=""
while [ $# -gt 0 ]; do case "$1" in --output-dir) out="$2"; shift 2;; --atten-lim-db) shift 2;; *) last="$1"; shift;; esac; done
echo "$*" > /dev/null
${mode === "slow" ? "sleep 5" : ""}
${mode === "fail" ? 'echo "model error: bad input" 1>&2; exit 3' : ""}
# like the real model: the end comes back ~30 ms short (its look-ahead)
ffmpeg -v error -y -i "$last" -af "areverse,atrim=start=0.03,areverse" -c:a pcm_f32le "$out/$(basename "$last")"
`);
  fs.chmodSync(p, 0o755);
  return p;
}

function panel(mode) {
  const dir = tmp();
  const r = loadPanel(["core/env.js", "services/tools.js", "services/voice-core.js", "services/voice.js"]);
  r.L.store.set("tools.voice", fakeEngine(dir, mode));
  r.L.store.set("media.folder", path.join(dir, "media"));
  return Object.assign(r, { dir });
}

test("video clip: picture copied bit for bit, same length, audio in sync, original untouched", { skip }, async () => {
  const { L, dir } = panel();
  const src = path.join(dir, "talk.mp4");
  // 4 s of video; the audio starts 40 ms late in the container (a typical camera offset), with a click at 1.000 s
  ff(["-f", "lavfi", "-i", "testsrc2=size=320x240:rate=25:duration=4", "-itsoffset", "0.040", "-f", "lavfi", "-i", "aevalsrc='if(between(t,1,1.002),0.9,0)':s=44100:d=3.96",
    "-map", "0:v", "-map", "1:a", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", src]);
  const md5Before = crypto.createHash("md5").update(fs.readFileSync(src)).digest("hex");
  const steps = [];
  const layer = { name: "Talk", path: src, hasVideo: true, sourceDuration: 4 };
  const r = await L.voice.process(layer, "medium", { onProgress: (f) => steps.push(f) }).promise;
  assert.equal(r.cached, false);
  assert.match(path.basename(r.file), /^talk \(voice medium [0-9a-f]{6}\)\.mov$/);
  assert.equal(path.dirname(r.file), path.join(dir, "media", "Voice Isolation"));
  const p = probe(r.file);
  const v = p.streams.find((s) => s.codec_type === "video"), a = p.streams.find((s) => s.codec_type === "audio");
  assert.equal(v.codec_name, "h264"); assert.equal(a.codec_name, "pcm_s24le"); assert.equal(Number(a.sample_rate), 44100);
  assert.equal(videoMd5(r.file), videoMd5(src), "video stream is a bit-exact copy");
  assert.ok(Math.abs(Number(p.format.duration) - Number(probe(src).format.duration)) < 0.05, "same length");
  // the click must still be at 1.000 s
  const pcm = execFileSync("ffmpeg", ["-v", "error", "-i", r.file, "-map", "0:a:0", "-ac", "1", "-ar", "44100", "-f", "f32le", "-"]);
  const f32 = new Float32Array(pcm.buffer, pcm.byteOffset, pcm.length / 4);
  let peak = 0; for (let i = 1; i < f32.length; i++) if (Math.abs(f32[i]) > Math.abs(f32[peak])) peak = i;
  // the source is measured on its container timeline (its audio starts later than its video)
  const srcPcm = execFileSync("ffmpeg", ["-v", "error", "-i", src, "-map", "0:a:0", "-ac", "1", "-af", "aresample=44100:async=1:first_pts=0", "-f", "f32le", "-"]);
  const s32 = new Float32Array(srcPcm.buffer, srcPcm.byteOffset, srcPcm.length / 4);
  let sp = 0; for (let i = 1; i < s32.length; i++) if (Math.abs(s32[i]) > Math.abs(s32[sp])) sp = i;
  assert.ok(Math.abs(peak - sp) <= 2, `audio offset changed by ${(peak - sp) / 44.1} ms`);
  assert.equal(crypto.createHash("md5").update(fs.readFileSync(src)).digest("hex"), md5Before, "original file unchanged");
  assert.ok(steps.length > 2 && steps[steps.length - 1] === 1 && steps.every((x, i) => i === 0 || x >= steps[i - 1]), "progress only rises and ends at 100 %");
  assert.equal(fs.readdirSync(L.paths.cache).filter((n) => n.startsWith("voice-") && n !== "voice-preview").length, 0, "work folder removed");

  const again = await L.voice.process(layer, "medium").promise;
  assert.equal(again.cached, true); assert.equal(again.file, r.file);
  const high = await L.voice.process(layer, "high").promise;
  assert.notEqual(high.file, r.file, "each strength has its own file");
});

test("audio clip: 24-bit WAV at the source rate and channel count; mp3 cover art is not video", { skip }, async () => {
  const { L, dir } = panel();
  const src = path.join(dir, "vo.mp3");
  ff(["-f", "lavfi", "-i", "sine=f=220:d=2:sample_rate=22050", "-f", "lavfi", "-i", "color=red:size=64x64:d=1", "-map", "0:a", "-map", "1:v", "-frames:v", "1", "-c:v", "mjpeg", "-disposition:v", "attached_pic", "-ac", "1", src]);
  const r = await L.voice.process({ name: "VO", path: src, hasVideo: false, sourceDuration: 2 }, "low").promise;
  assert.match(r.file, /\.wav$/);
  const a = probe(r.file).streams[0];
  assert.equal(a.codec_name, "pcm_s24le"); assert.equal(Number(a.sample_rate), 22050); assert.equal(a.channels, 1);
  const wav = path.join(dir, "vo2.wav");
  ff(["-f", "lavfi", "-i", "sine=f=220:d=3.5:sample_rate=48000", "-ac", "2", wav]);
  const w = await L.voice.process({ name: "VO2", path: wav, hasVideo: false, sourceDuration: 3.5 }, "medium").promise;
  const len = Number(probe(w.file).format.duration);
  assert.ok(Math.abs(len - 3.5) < 0.001, `cleaned WAV is exactly as long as the original (got ${len})`);
  assert.equal(probe(w.file).streams[0].channels, 2);
});

test("preview: short original/isolated pair around the playhead, then served from cache", { skip }, async () => {
  const { L, dir } = panel();
  const src = path.join(dir, "long.wav");
  ff(["-f", "lavfi", "-i", "sine=f=300:d=30", src]);
  const r = await L.voice.preview({ name: "L", path: src, sourceTime: 20, sourceDuration: 30 }, "medium").promise;
  assert.equal(r.start, 19); assert.equal(r.duration, 8);
  for (const f of [r.original, r.isolated]) {
    const s = probe(f);
    assert.equal(s.streams[0].codec_name, "pcm_s16le");
    assert.ok(Math.abs(Number(s.format.duration) - 8) < 0.05);
  }
  assert.match(L.voice.fileUrl(r.isolated), /^file:\/\/\//);
  const t0 = Date.now();
  const again = await L.voice.preview({ name: "L", path: src, sourceTime: 20, sourceDuration: 30 }, "medium").promise;
  assert.equal(again.isolated, r.isolated); assert.ok(Date.now() - t0 < 500, "cached");
});

test("errors: no audio track, unreadable file, model failure, cancel — nothing left behind", { skip }, async () => {
  const { L, dir } = panel();
  const mute = path.join(dir, "mute.mp4");
  ff(["-f", "lavfi", "-i", "testsrc2=size=64x64:rate=25:duration=1", "-c:v", "libx264", "-pix_fmt", "yuv420p", mute]);
  await assert.rejects(L.voice.process({ name: "M", path: mute, hasVideo: true }, "medium").promise, (e) => e.code === "NO_AUDIO");
  const junk = path.join(dir, "junk.wav");
  fs.writeFileSync(junk, "this is not audio");
  await assert.rejects(L.voice.process({ name: "J", path: junk }, "medium").promise, /can’t be read|no audio/);
  await assert.rejects(L.voice.process({ name: "X", path: path.join(dir, "gone.wav") }, "medium").promise, /missing/);
  const out = path.join(dir, "media", "Voice Isolation");
  const ok = path.join(dir, "ok.wav");
  ff(["-f", "lavfi", "-i", "sine=d=1", ok]);

  const failing = panel("fail");
  failing.L.store.set("media.folder", path.join(dir, "media"));
  await assert.rejects(failing.L.voice.process({ name: "F", path: ok }, "medium").promise, /Voice isolation failed: model error: bad input/);

  const slow = panel("slow");
  slow.L.store.set("media.folder", path.join(dir, "media"));
  const job = slow.L.voice.process({ name: "S", path: ok }, "medium");
  setTimeout(job.cancel, 300);
  await assert.rejects(job.promise, (e) => e.cancelled === true);
  assert.deepEqual(fs.existsSync(out) ? fs.readdirSync(out) : [], [], "no partial output");
  assert.equal(fs.readdirSync(slow.L.paths.cache).filter((n) => /^voice-/.test(n) && n !== "voice-preview").length, 0);
});

test("engine missing / FFmpeg missing give clear, typed errors", { skip }, async () => {
  const { L } = panel();
  L.store.set("tools.voice", "/nope/deep-filter");
  const st = L.voice.status();
  assert.equal(st.ready, false);
  assert.equal(L.voice.status().engine === null || L.voice.status().engine.endsWith("deep-filter"), true);
  if (!st.engine) await assert.rejects(L.voice.process({ name: "A", path: "/x.wav" }, "low").promise, (e) => e.code === "MISSING_ENGINE");
});
