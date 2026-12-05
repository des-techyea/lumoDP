/* Lumo — Find tab (Clip Finder): find any moment of your series, films and YouTube videos from a
   screenshot, a clip, a whole edit or a sound, then save it or drop it straight into the comp. */
(function () {
  "use strict";
  const L = window.Lumo;
  const { h, ico, button, toast, section, select, segmented, slider, dialog, prompt, confirm, menu, progress, empty } = L.ui;
  const S = L.store;
  const F = () => L.finder;
  const { path } = L.node;
  const fileUrl = (p) => "file://" + encodeURI(p).replace(/#/g, "%23").replace(/\?/g, "%3F");
  const plural = (n, w) => `${n} ${n === 1 ? w : /(ch|sh|s|x)$/.test(w) ? w + "es" : w + "s"}`;
  const tc = (t) => { const s = Math.max(0, t), hh = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = (s % 60); return (hh ? hh + ":" + String(m).padStart(2, "0") : m) + ":" + sec.toFixed(1).padStart(4, "0"); };

  let root, groupsEl, resultsEl, statusEl, groupSel, prog;
  let indexing = null; // { groupId, n, of, file, fraction }

  async function needFfmpeg() {
    if (L.tools.find("ffmpeg") && L.tools.find("ffprobe")) return true;
    if (!(await confirm("FFmpeg is needed", "The Clip Finder reads your videos with FFmpeg. Install it now? (about 30 MB, verified download)", { ok: "Install FFmpeg" }))) return false;
    await L.settings.installTool("ffmpeg");
    return true;
  }

  /* ------------------------------------------------------------ groups */
  function renderGroups() {
    if (!groupsEl) return;
    L.ui.clear(groupsEl);
    const gs = F().groups();
    if (!gs.length) {
      groupsEl.appendChild(empty("folder", "Add your videos", "Make a group for a series, your films or a YouTube channel and pick the folder with the videos. Lumo reads each video once; after that, searching takes seconds. Nothing is uploaded.",
        [button({ icon: "folderPlus", label: "New group…", kind: "primary", class: "btn-sm", onClick: newGroup })]));
      return;
    }
    for (const g of gs) {
      const st = F().groupStatus(g);
      const busy = indexing && indexing.groupId === g.id;
      const meta = h("div", { class: "fd-meta" }, st.videos ? `${plural(st.videos, "video")} · ${st.indexed === st.videos ? "all indexed" : `${st.indexed} indexed`}${st.hours ? ` · ${st.hours < 1 ? Math.round(st.hours * 60) + " min" : st.hours.toFixed(1) + " h"}` : ""}` : "No videos found in its folders yet");
      const p = progress({ label: "" });
      p.style.display = busy ? "" : "none";
      if (busy) p.set(indexing.fraction, `Reading ${indexing.n} of ${indexing.of}: ${path.basename(indexing.file || "")}`);
      const more = button({ icon: "more", kind: "ghost", class: "btn-sm", tip: "More", onClick: () => menu(more, [
        { label: "Add folder…", icon: "folderPlus", fn: () => { const d = L.dialogs.openFolder("Add a folder with videos"); if (d) { F().addFolder(g.id, d); renderGroups(); } } },
        { label: "Add YouTube link…", icon: "youtube", fn: () => addLink(g) },
        { label: "Rename…", icon: "rename", fn: async () => { const n = await prompt("Rename group", { value: g.name }); if (n) { F().renameGroup(g.id, n); renderGroups(); renderGroupSel(); } } },
        { label: "Show in Finder", icon: "reveal", fn: () => g.folders[0] && L.openPath(g.folders[0]), disabled: !g.folders.length },
        { divider: true },
        { label: "Remove group", icon: "trash", danger: true, fn: async () => { if (await confirm("Remove group?", `“${g.name}” is removed from Lumo. Your video files stay where they are.`, { danger: true, ok: "Remove" })) { F().removeGroup(g.id); renderGroups(); renderGroupSel(); } } }
      ]) });
      const act = busy
        ? button({ label: "Cancel", kind: "ghost", class: "btn-sm", onClick: () => F().cancelIndexing() })
        : st.indexed < st.videos ? button({ icon: "scan", label: st.indexed ? "Index new" : "Index", kind: "primary", class: "btn-sm", tip: "Read the videos once so they can be searched", onClick: () => runIndex(g) }) : null;
      groupsEl.appendChild(h("div", { class: "fd-group" },
        h("div", { class: "row" }, ico("folder", 15), h("div", { class: "grow", style: { minWidth: 0 } }, h("div", { class: "fd-name" }, g.name), meta), act, more), p));
    }
    groupsEl.appendChild(h("div", { class: "row", style: { marginTop: "8px" } }, button({ icon: "folderPlus", label: "New group…", class: "btn-sm", onClick: newGroup }),
      h("span", { class: "hint grow" }, "Series, films, YouTube downloads — anything on this Mac.")));
  }
  async function newGroup() {
    const d = L.dialogs.openFolder("Choose the folder with your videos");
    if (!d) return;
    const name = await prompt("Name this group", { value: path.basename(d), hint: "For example the name of the series or channel." });
    if (!name) return;
    const g = F().addGroup(name, d);
    renderGroups(); renderGroupSel();
    if (F().videosIn(g).length) runIndex(g);
  }
  async function runIndex(g) {
    if (!(await needFfmpeg())) return;
    indexing = { groupId: g.id, n: 1, of: 1, fraction: 0, file: "" };
    renderGroups();
    L.bus.emit("op:start", "Indexing videos");
    let last = 0;
    try {
      const r = await F().indexGroup(g.id, (p) => { indexing = Object.assign(indexing, p); if (Date.now() - last > 300) { last = Date.now(); renderGroups(); } });
      if (r.cancelled) toast(`Stopped. ${plural(r.indexed, "video")} indexed so far.`, { type: "info" });
      else toast(`${plural(r.indexed, "video")} indexed in “${g.name}”.`, { type: "success", detail: r.failed.length ? `Couldn’t read: ${r.failed.map((f) => path.basename(f.file)).slice(0, 3).join(", ")}` : "You can search them now." });
    } catch (e) { toast(e.message, { type: "error", title: "Indexing failed" }); }
    finally { indexing = null; L.bus.emit("op:end", "Indexing videos"); renderGroups(); }
  }
  async function addLink(g) {
    const url = await prompt("Add a YouTube video", { placeholder: "https://www.youtube.com/watch?v=…", hint: "Only download videos you have permission to use. The video is saved in the group’s folder and indexed.", ok: "Download" });
    if (!url) return;
    const d = L.media.detect(url);
    if (!d.valid) throw new Error(d.reason === "empty" ? "Paste a link first." : d.reason);
    if (!(await needFfmpeg())) return;
    if (!d.direct && !L.tools.find("ytdlp")) {
      if (!(await confirm("yt-dlp is needed", "Downloading from YouTube needs yt-dlp. Install it now? (official release, verified)", { ok: "Install" }))) return;
      await L.settings.installTool("ytdlp");
    }
    const folder = F().downloadFolder(g);
    if (!g.folders.includes(folder)) F().addFolder(g.id, folder);
    const job = new L.media.ImportJob({ url: d.url, folder, place: false, smooth: false, soundOnly: false, quality: S.get("media.quality"), editCodec: "h264" });
    const p = progress({ label: "Downloading…" });
    const dlg = dialog({ title: "Downloading", icon: "download", dismissable: false, body: p, actions: [{ label: "Cancel", value: "cancel" }] });
    dlg.then((v) => { if (v === "cancel") job.cancel(); });
    job.on((st) => p.set(st.fraction, st.text));
    try { const r = await job.run(); dlg.close(true); toast(`Downloaded “${path.basename(r.file)}”.`, { type: "success" }); runIndex(g); }
    catch (e) { dlg.close(true); if (!e.cancelled) throw e; }
  }

  /* ------------------------------------------------------------ searching */
  function renderGroupSel() {
    if (!groupSel) return;
    const opts = [{ value: "", label: "All my videos" }].concat(F().groups().map((g) => ({ value: g.id, label: g.name })));
    const cur = S.get("finder.group") || "";
    const wrap = select(opts, opts.some((o) => o.value === cur) ? cur : "", (v) => S.set("finder.group", v), { tip: "Where to look" });
    groupSel.replaceWith(wrap); groupSel = wrap;
  }
  function status(text, busy) { statusEl.textContent = text || ""; statusEl.classList.toggle("busy", !!busy); }

  async function search(file, o = {}) {
    if (!(await needFfmpeg())) return;
    const mode = S.get("finder.mode");
    const group = S.get("finder.group") || "";
    L.ui.clear(resultsEl);
    prog.style.display = ""; prog.set(null, "Reading what you dropped…");
    L.bus.emit("op:start", "Finding the clip");
    try {
      if (mode === "edit" && !F().IMAGE.test(file) && !F().AUDIO.test(file)) {
        const shots = await F().searchEdit(file, group, (f) => prog.set(f, "Tracing every shot…"));
        renderEdit(shots);
        return;
      }
      const kind = F().AUDIO.test(file) || mode === "sound" ? "sound" : F().IMAGE.test(file) ? "picture" : "both";
      const decoded = await F().decodeQuery(file, { start: o.start, duration: o.duration, mode: kind === "sound" ? "sound" : undefined });
      prog.set(null, "Searching…");
      await new Promise((r) => setTimeout(r, 20));
      const res = F().searchDecoded({ decoded, kind, groupId: group, clipLength: decoded.seconds });
      renderResults(res, decoded.image ? 4 : decoded.seconds);
    } finally { prog.style.display = "none"; L.bus.emit("op:end", "Finding the clip"); }
  }

  function badge(text, cls) { return h("span", { class: "fd-badge " + (cls || "") }, text); }
  function resultRow(r, clipLen) {
    const img = h("div", { class: "fd-thumb" });
    F().thumb(r.file, r.start + Math.min(0.5, (r.end - r.start) / 2)).then((p) => { if (p) img.appendChild(h("img", { src: fileUrl(p), alt: "" })); }).catch(() => {});
    const speed = Math.abs(r.speed);
    const badges = [];
    if (r.by === "both") badges.push(badge("picture + sound", "ok")); else if (r.by === "sound") badges.push(badge("sound"));
    if (r.speed < 0) badges.push(badge("reversed"));
    if (speed && Math.abs(speed - 1) > 0.1) badges.push(badge(speed > 1 ? `${+speed.toFixed(1)}× faster` : `${+(1 / speed).toFixed(1)}× slower`));
    if (r.mirrored) badges.push(badge("mirrored"));
    const end = r.end > r.start + 0.05 ? r.end : r.start + (clipLen || 3);
    const row = h("div", { class: "fd-result" }, img,
      h("div", { class: "grow", style: { minWidth: 0 } },
        h("div", { class: "fd-name", tip: r.file }, r.name),
        h("div", { class: "fd-meta" }, `${tc(r.start)} – ${tc(end)} · ${r.group} · ${Math.round(r.confidence * 100)}% match`),
        badges.length ? h("div", { class: "fd-badges" }, badges) : null),
      h("div", { class: "fd-actions" },
        button({ icon: "plus", label: "Add", kind: "primary", class: "btn-sm", requires: "comp", tip: "Save this moment and place it at the playhead, above the selected layer", onClick: () => saveAndPlace(r, end, true) }),
        button({ icon: "download", kind: "ghost", class: "btn-sm", tip: "Save as a video file", onClick: () => saveAndPlace(r, end, false) }),
        (() => { const m = button({ icon: "more", kind: "ghost", class: "btn-sm", tip: "More", onClick: () => menu(m, [
          { label: "Trim…", icon: "trimStart", fn: () => trim(r, end) },
          { label: "Save the full shot", icon: "film", fn: async () => { const s = await F().shotAround(r.file, (r.start + end) / 2); return saveRange(r, s.start, s.end, false); } },
          { label: "Show video in Finder", icon: "reveal", fn: () => L.revealPath(r.file) }
        ]) }); return m; })()));
    return row;
  }
  function renderResults(res, clipLen) {
    L.ui.clear(resultsEl);
    if (!res.length) {
      resultsEl.appendChild(empty("search", "Not found", "None of your indexed videos contain this. Check that the right group is indexed, or try a longer clip or a clearer screenshot."));
      status("");
      return;
    }
    status(`${plural(res.length, "match")} — best first`);
    for (const r of res) resultsEl.appendChild(resultRow(r, clipLen));
  }
  function renderEdit(shots) {
    L.ui.clear(resultsEl);
    const found = shots.filter((s) => s.results.length).length;
    status(`${found} of ${plural(shots.length, "shot")} traced back`);
    shots.forEach((s, i) => {
      resultsEl.appendChild(h("div", { class: "fd-shot" }, `Shot ${i + 1} · ${tc(s.at)} (${s.length.toFixed(1)} s)`));
      if (s.results.length) resultsEl.appendChild(resultRow(s.results[0], s.length));
      else resultsEl.appendChild(h("div", { class: "hint", style: { padding: "4px 8px 8px" } }, "Not found in your videos."));
    });
  }

  /* ------------------------------------------------------------ saving */
  function range(r, end) {
    const pad = S.get("finder.mode2") === "shot" ? 0 : +S.get("finder.pad") || 0;
    return { start: Math.max(0, r.start - pad), end: end + pad };
  }
  async function saveAndPlace(r, end, place) {
    if (S.get("finder.mode2") === "shot") { const s = await F().shotAround(r.file, (r.start + end) / 2); return saveRange(r, s.start, s.end, place); }
    const x = range(r, end);
    return saveRange(r, x.start, x.end, place);
  }
  async function saveRange(r, start, end, place) {
    const fmt = S.get("finder.format");
    const p = progress({ label: `Saving ${F().FORMATS[fmt].label}…` });
    const dlg = dialog({ title: "Saving clip", icon: "download", dismissable: false, body: p, actions: [] });
    let out;
    try { out = await F().exportClip(r.file, start, end, fmt, (f) => p.set(f)); }
    finally { dlg.close(true); }
    if (place) {
      if (!L.status.comp) { toast("Saved. Open a composition to place clips automatically.", { type: "info", action: { label: "Show file", fn: () => L.revealPath(out) } }); return; }
      const pl = await L.host.call("importAndPlace", { path: out, folder: "Lumo Clips" }, { label: "Placing clip" });
      toast(pl.placed ? `Added “${pl.item}” at the playhead.` : "Imported into the Project panel.", { type: "success", detail: `${tc(start)} – ${tc(end)} from ${r.name}` });
    } else toast(`Saved ${(end - start).toFixed(1)} s from “${r.name}”.`, { type: "success", action: { label: "Show in Finder", fn: () => L.revealPath(out) } });
  }
  async function trim(r, end) {
    let a = Math.max(0, r.start), b = end;
    const step = 1 / 25;
    const tA = h("div", { class: "fd-thumb big" }), tB = h("div", { class: "fd-thumb big" });
    const lA = h("div", { class: "fd-tc" }), lB = h("div", { class: "fd-tc" });
    let timer = null;
    const paint = () => {
      lA.textContent = "In " + tc(a); lB.textContent = "Out " + tc(b) + ` · ${(b - a).toFixed(2)} s`;
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const [pa, pb] = await Promise.all([F().thumb(r.file, a), F().thumb(r.file, Math.max(a, b - step))]);
        L.ui.clear(tA); L.ui.clear(tB);
        if (pa) tA.appendChild(h("img", { src: fileUrl(pa), alt: "" }));
        if (pb) tB.appendChild(h("img", { src: fileUrl(pb), alt: "" }));
      }, 150);
    };
    const nudge = (which, d) => h("button", { class: "btn btn-sm", type: "button", onClick: () => { if (which === "a") a = Math.max(0, Math.min(b - step, a + d)); else b = Math.max(a + step, b + d); paint(); } }, (d > 0 ? "+" : "−") + (Math.abs(d) >= 1 ? "1 s" : "1 f"));
    const ctrl = (which) => h("div", { class: "row", style: { gap: "4px" } }, nudge(which, -1), nudge(which, -step), nudge(which, step), nudge(which, 1));
    const fullShot = button({ icon: "film", label: "Full shot", class: "btn-sm", onClick: async () => { const s = await F().shotAround(r.file, (a + b) / 2); a = s.start; b = s.end; paint(); } });
    const body = h("div", { class: "fd-trim" },
      h("div", { class: "fd-trim-col" }, tA, lA, ctrl("a")), h("div", { class: "fd-trim-col" }, tB, lB, ctrl("b")),
      h("div", { class: "row", style: { gridColumn: "1 / -1" } }, fullShot, h("span", { class: "hint grow" }, "1 f = one frame")));
    paint();
    const v = await dialog({ title: "Trim — " + r.name, icon: "trimStart", class: "wide", body, actions: [{ label: "Cancel", value: null }, { label: "Save file", value: "save" }, { label: "Add to comp", primary: true, value: "place" }] });
    if (v) await saveRange(r, a, b, v === "place");
  }

  /* ------------------------------------------------------------ query sources */
  async function fromLayer() {
    const info = await L.host.call("motionInfo", {}, { label: "Reading layer" });
    if (!info.path) throw new Error("Select a video or audio layer that comes from a file.");
    if (info.timeRemap) throw new Error("This layer is time-remapped. Select the original clip, or drop the file here instead.");
    const st = (info.inPoint - info.startTime) * 100 / (info.stretch || 100);
    const len = (info.outPoint - info.inPoint) * 100 / Math.abs(info.stretch || 100);
    return search(info.path, { start: Math.max(0, st), duration: Math.max(0.5, Math.min(30, len)) });
  }
  async function fromClipboard() {
    if (!L.isMac) throw new Error("Pasting screenshots works on macOS.");
    const out = L.fsx.tmpFile(".png");
    const script = ["on run argv", "set p to item 1 of argv", "try", "set img to the clipboard as «class PNGf»", "on error", "return \"NOIMAGE\"", "end try",
      "set f to open for access (POSIX file p) with write permission", "set eof f to 0", "write img to f", "close access f", "return p", "end run"];
    const args = []; for (const l of script) args.push("-e", l);
    const r = await L.run("/usr/bin/osascript", [...args, out]);
    if (r.code !== 0 || (r.stdout || "").trim() === "NOIMAGE") throw new Error("There’s no image on the clipboard. Take a screenshot with ⌃⇧⌘4 (it goes to the clipboard), then try again.");
    try { await search(out); } finally { L.fsx.rm(out); }
  }

  /* ------------------------------------------------------------ mount */
  function mount(el) {
    root = el;
    statusEl = h("span", { class: "hint grow" });
    resultsEl = h("div", { class: "fd-results" });
    prog = progress({ label: "" }); prog.style.display = "none";
    groupSel = h("span");
    const mode = segmented([{ label: "Clip or screenshot", value: "clip" }, { label: "Whole edit", value: "edit", tip: "Traces every shot of an edit back to its source" }, { label: "Sound", value: "sound", tip: "Find a spoken line or sound — the picture is ignored" }],
      S.get("finder.mode"), (v) => S.set("finder.mode", v), { class: "mo-seg" });
    const drop = h("div", { class: "fd-drop" }, ico("search", 22), h("div", { class: "fd-drop-title" }, "Drop a screenshot, clip, edit or sound"), h("div", { class: "hint" }, "Lumo finds the moment in your videos — mirrored, sped up, slowed down or reversed too."),
      h("div", { class: "row wrap", style: { justifyContent: "center", marginTop: "8px" } },
        button({ icon: "upload", label: "Choose file…", class: "btn-sm", onClick: () => { const f = L.dialogs.openFiles({ multiple: false, title: "What should Lumo find?" })[0]; if (f) return search(f); } }),
        button({ icon: "paste", label: "Paste screenshot", class: "btn-sm", onClick: fromClipboard }),
        button({ icon: "film", label: "Selected layer", class: "btn-sm", requires: "layer", tip: "Find where the selected clip in your comp comes from", onClick: fromLayer })));
    const isFiles = (e) => Array.from(e.dataTransfer.types || []).includes("Files");
    drop.addEventListener("dragover", (e) => { if (isFiles(e)) { e.preventDefault(); drop.classList.add("over"); } });
    drop.addEventListener("dragleave", () => drop.classList.remove("over"));
    drop.addEventListener("drop", (e) => {
      drop.classList.remove("over");
      if (!isFiles(e)) return;
      e.preventDefault();
      const f = Array.from(e.dataTransfer.files || []).map((x) => x.path).filter(Boolean)[0] || decodeURIComponent(((e.dataTransfer.getData("text/uri-list") || "").split(/\r?\n/)[0] || "").replace(/^file:\/\//, ""));
      if (f) L.ui.action(null, "Finding the clip", () => search(f));
    });

    const fmt = select(Object.keys(F().FORMATS).map((k) => ({ value: k, label: F().FORMATS[k].label })), S.get("finder.format"), (v) => S.set("finder.format", v));
    const pad = slider({ label: "Extra", min: 0, max: 5, step: 0.5, value: S.get("finder.pad"), format: (v) => `${v} s before & after`, onChange: (v) => S.set("finder.pad", v) });
    const what = segmented([{ label: "Moment + extra", value: "pad" }, { label: "Full shot", value: "shot", tip: "From the cut before to the cut after" }], S.get("finder.mode2"), (v) => { S.set("finder.mode2", v); pad.style.display = v === "pad" ? "" : "none"; });
    pad.style.display = S.get("finder.mode2") === "pad" ? "" : "none";
    const folderText = h("span", { class: "p" }, F().outFolder());
    const folderRow = h("div", { class: "path-row" }, ico("folder", 14), folderText,
      button({ label: "Change", kind: "ghost", class: "btn-sm", onClick: () => { const d = L.dialogs.openFolder("Where should clips be saved?", F().outFolder()); if (d) { S.set("finder.folder", d); folderText.textContent = d; } } }),
      button({ icon: "reveal", kind: "ghost", class: "btn-sm", tip: "Show in Finder", onClick: () => L.openPath(F().outFolder()) }));

    groupsEl = h("div");
    el.append(
      section("Find a clip", { icon: "search" }, mode, h("div", { style: { height: "10px" } }), drop,
        h("div", { class: "row", style: { marginTop: "10px" } }, h("span", { class: "hint" }, "Search in"), groupSel), h("div", { style: { marginTop: "10px" } }, prog),
        h("div", { class: "row", style: { marginTop: "6px" } }, statusEl), resultsEl),
      section("Your videos", { icon: "folder", collapsible: "finder-groups" }, groupsEl),
      section("Saving clips", { icon: "download", collapsible: "finder-save" }, what, h("div", { style: { marginTop: "8px" } }, pad),
        h("div", { class: "row", style: { marginTop: "8px" } }, h("span", { class: "hint" }, "Format"), fmt), h("div", { style: { marginTop: "8px" } }, folderRow)));
    renderGroupSel();
    renderGroups();
    L.bus.on("finder:changed", () => { if (!indexing) { renderGroups(); renderGroupSel(); } });
    L.applyRequirements && L.applyRequirements();
  }

  L.tabs.find = { mount, onShow: () => { if (!indexing) renderGroups(); }, search };
})();
