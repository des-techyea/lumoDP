/* DPtoolkit — Sound FX: render with sfx-core, preview in the panel, save as WAV, place at the playhead. */
(function () {
  "use strict";
  const L = window.DPtoolkit;
  const { fs, path, os } = L.node;
  const core = () => L.sfxCore;

  let ctx = null, playing = null;
  /** Play a rendered sound in the panel. Returns { stop, ended (promise) }. */
  function preview(r) {
    stop();
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) throw new Error("This panel can’t play audio.");
    if (!ctx) ctx = new AC();
    if (ctx.state === "suspended") ctx.resume();
    const buf = ctx.createBuffer(2, r.L.length, r.sampleRate);
    buf.copyToChannel(r.L, 0); buf.copyToChannel(r.R, 1);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    const startedAt = ctx.currentTime;
    const ended = new Promise((res) => { src.onended = res; });
    src.start();
    playing = { src, startedAt, duration: r.duration };
    ended.then(() => { if (playing && playing.src === src) playing = null; });
    return { stop, ended };
  }
  function stop() { if (playing) { try { playing.src.stop(); } catch (e) {} playing = null; } }
  /** 0…1 position of the sound playing now, or null. */
  function position() { return playing && ctx ? Math.min(1, (ctx.currentTime - playing.startedAt) / playing.duration) : null; }

  function folder() {
    const custom = L.store.get("sfx.folder");
    return custom || path.join(os.homedir(), "Movies", "DPtoolkit Sounds");
  }
  /** Write the sound as a 24-bit WAV with a readable, unique name. */
  function save(r, o) {
    const dir = o.folder || folder();
    L.fsx.ensureDir(dir);
    const def = core().SOUNDS[o.type];
    const base = `${def.label} ${o.length.toFixed(2).replace(/\.?0+$/, "")}s`;
    let file, k = 1;
    do { file = path.join(dir, `${base}${k > 1 ? " " + k : ""}.wav`); k++; } while (fs.existsSync(file) && k < 1000);
    fs.writeFileSync(file, core().wav(r)); // a Uint8Array: written as-is
    return file;
  }
  /** Save and put it in the comp so the hit (sync point) lands on the playhead. */
  async function addToComp(r, o) {
    const file = save(r, o);
    const res = await L.host.call("importAndPlace", { path: file, folder: "DPtoolkit Sounds", offset: o.lineUp ? r.sync : 0 }, { label: "Adding sound" });
    return Object.assign({ file }, res);
  }

  L.sfx = { preview, stop, position, folder, save, addToComp };
})();
