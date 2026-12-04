// Media import pipeline with real FFmpeg: link detection, VFR detection, WAV and CFR conversion,
// no re-encode for compatible media, direct HTTP download, cancel; bad frame analysis.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { pipeline } from "node:stream";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { loadPanel } = require("./harness.cjs");
const plain = (x) => JSON.parse(JSON.stringify(x)); // values from the sandbox realm

const HAS_FFMPEG = (() => { try { execFileSync("ffmpeg", ["-version"], { stdio: "ignore" }); return true; } catch (e) { return false; } })();
const panel = () => loadPanel(["core/env.js", "services/tools.js", "services/media.js", "services/badframes.js"]);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "lumo-media-"));
const ff = (args) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args]);
const probe = (f) => JSON.parse(execFileSync("ffprobe", ["-v", "error", "-print_format", "json", "-show_streams", f]).toString()).streams;

test("detects platforms and direct links", () => {
  const { L } = panel();
  const d = L.media.detect;
  assert.equal(d("https://www.tiktok.com/@a/video/123").platform, "tiktok");
  assert.equal(d("vm.tiktok.com/ZMabc/").platform, "tiktok");
  assert.equal(d("https://youtu.be/dQw4w9WgXcQ").platform, "youtube");
  assert.equal(d("https://m.youtube.com/watch?v=x").platform, "youtube");
  assert.equal(d("https://www.instagram.com/reel/abc/").platform, "instagram");
  assert.equal(d("https://pin.it/xyz").platform, "pinterest");
  assert.equal(d("https://x.com/u/status/1").platform, "x");
  assert.equal(d("https://twitter.com/u/status/1").platform, "x");
  assert.equal(d("https://cdn.example.com/a/clip.MP4?sig=1").kind, "video");
  assert.equal(d("https://cdn.example.com/song.wav").kind, "audio");
  assert.equal(d("ftp://x.com/a.mp4").valid, false);
  assert.equal(d("not a link").valid, false);
  assert.equal(d("").valid, false);
  assert.equal(L.media.nearestStandard(29.9).join("/"), "30000/1001");
  assert.equal(L.media.nearestStandard(24.2).join("/"), "24/1");
});

test("variable frame rate is detected from real timestamps", { skip: !HAS_FFMPEG }, async () => {
  const { L } = panel(); const d = tmp();
  const cfr = path.join(d, "cfr.mp4"), vfr = path.join(d, "vfr.mp4");
  ff(["-f", "lavfi", "-i", "testsrc2=s=160x120:r=30:d=3", "-c:v", "libx264", "-pix_fmt", "yuv420p", cfr]);
  // drop irregular frames and keep timestamps → genuine VFR like phone footage
  ff(["-i", cfr, "-vf", "select='not(mod(n\\,3))+not(mod(n\\,7))'", "-fps_mode", "vfr", "-c:v", "libx264", "-pix_fmt", "yuv420p", vfr]);
  assert.equal((await L.media.detectVFR(cfr, await L.media.probe(cfr))).vfr, false);
  assert.equal((await L.media.detectVFR(vfr, await L.media.probe(vfr))).vfr, true);
});

async function serve(dir, fn) {
  const srv = http.createServer((req, res) => {
    const f = path.join(dir, decodeURIComponent(req.url.slice(1)));
    if (req.url.startsWith("/private")) { res.writeHead(403); return res.end(); }
    if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    res.setHeader("content-length", fs.statSync(f).size);
    pipeline(fs.createReadStream(f), res, () => {});
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  try { return await fn(`http://127.0.0.1:${srv.address().port}`); } finally { srv.close(); }
}

test("direct link: compatible media is kept without re-encoding", { skip: !HAS_FFMPEG }, async () => {
  const { L } = panel(); const src = tmp(), out = tmp();
  ff(["-f", "lavfi", "-i", "testsrc2=s=320x240:r=25:d=2", "-f", "lavfi", "-i", "sine=f=440:d=2", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", path.join(src, "clip.mp4")]);
  const before = fs.readFileSync(path.join(src, "clip.mp4"));
  await serve(src, async (base) => {
    const stages = new Set();
    const job = new L.media.ImportJob({ url: `${base}/clip.mp4`, folder: out, import: false, smooth: true });
    job.on((p) => stages.add(p.stage));
    const r = await job.run();
    assert.equal(path.basename(r.file), "clip.mp4");
    assert.ok(Buffer.compare(fs.readFileSync(r.file), before) === 0, "byte-identical: no re-encode");
    assert.ok(stages.has("download") && stages.has("convert"));
    assert.deepEqual(fs.readdirSync(out), ["clip.mp4"], "temp folder cleaned up");
  });
});

test("Sound Only produces a 24-bit WAV", { skip: !HAS_FFMPEG }, async () => {
  const { L } = panel(); const src = tmp(), out = tmp();
  ff(["-f", "lavfi", "-i", "sine=f=220:d=2:sample_rate=44100", "-c:a", "libopus", path.join(src, "voice.webm")]);
  await serve(src, async (base) => {
    const r = await new L.media.ImportJob({ url: `${base}/voice.webm`, folder: out, import: false, soundOnly: true }).run();
    assert.ok(r.file.endsWith("voice.wav"));
    const a = probe(r.file)[0];
    assert.equal(a.codec_name, "pcm_s24le");
    assert.ok(["44100", "48000"].includes(a.sample_rate));
  });
});

test("Smooth for Editing converts VFR/unsupported codecs to constant-frame-rate H.264 without upscaling", { skip: !HAS_FFMPEG }, async () => {
  const { L } = panel(); const src = tmp(), out = tmp();
  ff(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=2", "-f", "lavfi", "-i", "sine=d=2", "-c:v", "libvpx-vp9", "-b:v", "300k", "-c:a", "libopus", "-shortest", path.join(src, "web.webm")]);
  await serve(src, async (base) => {
    const r = await new L.media.ImportJob({ url: `${base}/web.webm`, folder: out, import: false, smooth: true, quality: "1080" }).run();
    const [v, a] = [probe(r.file).find((s) => s.codec_type === "video"), probe(r.file).find((s) => s.codec_type === "audio")];
    assert.equal(v.codec_name, "h264"); assert.equal(a.codec_name, "aac");
    assert.equal(v.width, 320, "not upscaled to 1080p");
    assert.ok(["30/1", "30000/1001"].includes(v.r_frame_rate), "constant standard frame rate: " + v.r_frame_rate);
    assert.equal(v.r_frame_rate, v.avg_frame_rate, "constant frame rate");
  });
});

test("clear errors for refused and missing files; cancel cleans up", { skip: !HAS_FFMPEG }, async () => {
  const { L } = panel(); const src = tmp(), out = tmp();
  fs.writeFileSync(path.join(src, "big.mp4"), Buffer.alloc(20 * 1024 * 1024));
  await serve(src, async (base) => {
    await assert.rejects(new L.media.ImportJob({ url: `${base}/private/a.mp4`, folder: out, import: false }).run(), /refused access/);
    await assert.rejects(new L.media.ImportJob({ url: `${base}/nope.mp4`, folder: out, import: false }).run(), /404/);
    const job = new L.media.ImportJob({ url: `${base}/big.mp4`, folder: out, import: false });
    job.on((p) => { if (p.stage === "download" && p.extra && p.extra.received > 1e6) job.cancel(); });
    await assert.rejects(job.run(), (e) => e.cancelled === true);
    assert.deepEqual(fs.readdirSync(out), [], "partial download removed");
  });
});

test("bad frames: finds the planted black, frozen, duplicate and corrupt frames only", { skip: !HAS_FFMPEG }, async () => {
  const { L } = panel();
  const r = await L.badframes.analyze(path.join(path.dirname(new URL(import.meta.url).pathname), "fixtures/bad.mp4"), { sensitivity: 50 }).promise;
  const got = plain(r.results.map((x) => `${x.type}@${x.n}`));
  assert.deepEqual(got, ["black@30", "frozen@66", "corrupt@96", "duplicate@113", "duplicate@114"]);
  assert.equal(r.results.find((x) => x.type === "black").frames, 6);
  assert.equal(r.results.find((x) => x.type === "frozen").frames, 16);
  const layer = { startTime: 10, stretch: 100, inPoint: 10, outPoint: 12, timeRemap: false };
  assert.equal(L.badframes.toCompTime({ t: 1 }, layer), 11);
  assert.equal(L.badframes.toCompTime({ t: 3 }, layer), null, "outside trimmed range");
  assert.equal(L.badframes.toCompTime({ t: 1 }, Object.assign({}, layer, { stretch: 200 })), null);
  assert.equal(L.badframes.toCompTime({ t: 0.5 }, Object.assign({}, layer, { stretch: 200 })), 11);
  const low = L.badframes.classify(r.parsed, 0).map((x) => x.type);
  assert.ok(low.length <= got.length, "lower sensitivity never finds more");
});
