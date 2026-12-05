// Clip Finder end to end with real FFmpeg: index a generated "episode", then find clips, a screenshot and a sound.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { loadPanel } = require("./harness.cjs");

let ffmpeg = null;
for (const p of ["/usr/local/bin/ffmpeg", "/usr/bin/ffmpeg", "/opt/homebrew/bin/ffmpeg"]) if (fs.existsSync(p)) { ffmpeg = p; break; }
const skip = !ffmpeg && "FFmpeg is not installed";
const ff = (...a) => execFileSync(ffmpeg, ["-hide_banner", "-v", "error", "-y", ...a]);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "finder-"));
const vids = path.join(dir, "Show"); fs.mkdirSync(vids);
const episode = path.join(vids, "Episode 01.mp4");
const other = path.join(vids, "Other film.mp4");
if (!skip) {
  // 6 visually different 15-second scenes with a seeded noise soundtrack
  const scenes = ["testsrc2=size=640x360:rate=25", "mandelbrot=size=640x360:rate=25", "life=size=640x360:rate=25:seed=7:mold=10", "cellauto=size=640x360:rate=25:rule=110", "smptehdbars=size=640x360:rate=25", "rgbtestsrc=size=640x360:rate=25"];
  const inputs = [], filters = [];
  scenes.forEach((s, i) => { inputs.push("-f", "lavfi", "-t", "15", "-i", s); filters.push(`[${i}:v]format=yuv420p,hue=h=${i * 50},rotate=${i}*0.02*t:fillcolor=black[v${i}]`); });
  inputs.push("-f", "lavfi", "-t", "90", "-i", "anoisesrc=c=pink:seed=1234:a=0.5,tremolo=f=3:d=0.8,aecho=0.8:0.6:120:0.3");
  ff(...inputs, "-filter_complex", filters.join(";") + ";" + scenes.map((_, i) => `[v${i}]`).join("") + `concat=n=${scenes.length}:v=1:a=0[v]`, "-map", "[v]", "-map", `${scenes.length}:a`, "-c:v", "libx264", "-preset", "ultrafast", "-crf", "23", "-c:a", "aac", "-shortest", episode);
  ff("-f", "lavfi", "-t", "40", "-i", "mandelbrot=size=640x360:rate=25:start_scale=0.5:inner=period", "-f", "lavfi", "-t", "40", "-i", "anoisesrc=c=brown:seed=99:a=0.5", "-vf", "hue=h=200,negate", "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", "-shortest", other);
}

function panel() {
  const { L } = loadPanel(["core/env.js", "services/tools.js", "services/finder-core.js", "services/finder.js"], { dataPath: fs.mkdtempSync(path.join(os.tmpdir(), "finder-data-")) });
  L.isMac = false;
  return L;
}

test("index a group, then find a re-encoded, smaller clip and a screenshot", { skip, timeout: 240000 }, async () => {
  const L = panel();
  const g = L.finder.addGroup("Show", vids);
  const r = await L.finder.indexGroup(g.id);
  assert.equal(r.indexed, 2, JSON.stringify(r));
  assert.ok(L.finder.isIndexed(episode));
  // renaming keeps the index
  const renamed = path.join(vids, "Episode 01 (renamed).mp4"); fs.renameSync(episode, renamed);
  assert.ok(L.finder.isIndexed(renamed), "renamed file is still indexed");
  fs.renameSync(renamed, episode);

  const clip = path.join(dir, "clip.mp4");
  ff("-ss", "47", "-i", episode, "-t", "4", "-vf", "scale=1280:720", "-c:v", "libx264", "-crf", "28", "-c:a", "aac", clip);
  let res = L.finder.searchDecoded({ decoded: await L.finder.decodeQuery(clip), kind: "both" });
  assert.ok(res.length, "found something");
  assert.equal(path.basename(res[0].file), "Episode 01.mp4");
  assert.ok(Math.abs(res[0].start - 47) < 0.6, JSON.stringify(res[0]));
  assert.equal(res[0].by, "both", "picture and sound agree");

  const shot = path.join(dir, "shot.png");
  ff("-ss", "63.2", "-i", episode, "-frames:v", "1", "-vf", "scale=1920:1080", shot);
  res = L.finder.searchDecoded({ decoded: await L.finder.decodeQuery(shot), kind: "picture" });
  assert.ok(res.length && path.basename(res[0].file) === "Episode 01.mp4" && Math.abs(res[0].start - 63.2) < 0.6, JSON.stringify(res[0]));
});

test("mirrored, sped up and reversed clips are found", { skip, timeout: 240000 }, async () => {
  const L = panel();
  const g = L.finder.addGroup("Show", vids);
  await L.finder.indexGroup(g.id);
  const cases = [["mirrored", "hflip", 52, 1], ["2x faster", "setpts=0.5*PTS", 33, 2], ["reversed", "reverse", 20, -1]];
  for (const [label, vf, t0, speed] of cases) {
    const clip = path.join(dir, label + ".mp4");
    ff("-ss", String(t0), "-t", String(Math.abs(speed) * 4), "-i", episode, "-an", "-vf", vf, "-c:v", "libx264", "-crf", "26", clip); // -t before -i: reverse must only see these seconds
    const res = L.finder.searchDecoded({ decoded: await L.finder.decodeQuery(clip), kind: "picture" });
    assert.ok(res.length, label + ": nothing found");
    const top = res[0];
    assert.equal(path.basename(top.file), "Episode 01.mp4", label);
    assert.ok(Math.abs(top.start - t0) < 0.8, `${label}: ${JSON.stringify(top)}`);
    if (label === "mirrored") assert.equal(top.mirrored, true);
    else assert.ok(Math.abs(top.speed - speed) < 0.3, `${label} speed ${top.speed}`);
  }
});

test("a sound snippet is found without picture; nothing is found in other audio", { skip, timeout: 240000 }, async () => {
  const L = panel();
  const g = L.finder.addGroup("Show", vids);
  await L.finder.indexGroup(g.id);
  const snd = path.join(dir, "line.wav");
  ff("-ss", "71.5", "-i", episode, "-t", "5", "-vn", "-af", "volume=0.5", snd);
  let res = L.finder.searchDecoded({ decoded: await L.finder.decodeQuery(snd), kind: "sound" });
  assert.ok(res.length && res[0].by === "sound" && Math.abs(res[0].start - 71.5) < 0.2, JSON.stringify(res[0]));
  const noise = path.join(dir, "unrelated.wav");
  ff("-f", "lavfi", "-t", "5", "-i", "anoisesrc=c=white:seed=5:a=0.4", noise);
  res = L.finder.searchDecoded({ decoded: await L.finder.decodeQuery(noise), kind: "sound" });
  assert.equal(res.length, 0, JSON.stringify(res));
});

test("whole edit: every shot is traced back", { skip, timeout: 240000 }, async () => {
  const L = panel();
  const g = L.finder.addGroup("Show", vids);
  await L.finder.indexGroup(g.id);
  const parts = [[5, 2], [50, 2.5], [80, 2]];
  const files = parts.map(([t, d], i) => { const f = path.join(dir, `p${i}.mp4`); ff("-ss", String(t), "-i", episode, "-t", String(d), "-an", "-c:v", "libx264", "-crf", "24", "-r", "25", f); return f; });
  const list = path.join(dir, "list.txt"); fs.writeFileSync(list, files.map((f) => `file '${f}'`).join("\n"));
  const edit = path.join(dir, "edit.mp4"); ff("-f", "concat", "-safe", "0", "-i", list, "-c:v", "libx264", "-crf", "24", edit);
  const shots = await L.finder.searchEdit(edit);
  const found = shots.filter((s) => s.results.length).map((s) => s.results[0].start);
  for (const [t] of parts) assert.ok(found.some((f) => Math.abs(f - t) < 0.8), `shot at ${t}: ${found.map((x) => x.toFixed(2)).join(", ")}`);
});

test("export a found clip and the full shot", { skip, timeout: 240000 }, async () => {
  const L = panel();
  L.store.set("finder.folder", path.join(dir, "out"));
  const g = L.finder.addGroup("Show", vids);
  await L.finder.indexGroup(g.id);
  const shotR = await L.finder.shotAround(episode, 37);
  assert.ok(Math.abs(shotR.start - 30) < 0.1 && Math.abs(shotR.end - 45) < 0.1, JSON.stringify(shotR));
  const out = await L.finder.exportClip(episode, 37, 40, "small");
  assert.ok(fs.existsSync(out));
  const dur = parseFloat(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", out]).toString());
  assert.ok(Math.abs(dur - 3) < 0.15, "duration " + dur);
  const pr = await L.finder.exportClip(episode, 10, 11, "prores_hq");
  assert.match(execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_name,profile", "-of", "csv=p=0", pr]).toString(), /prores,HQ/);
});
