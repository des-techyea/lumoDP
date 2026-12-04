/* Lumo — Import tab: import media from a link straight into the timeline. */
(function () {
  "use strict";
  const L = window.Lumo;
  const { h, ico, button, toast, checkbox, select, progress, section, formatBytes, formatTime } = L.ui;
  const { path } = L.node;

  let urlInput, urlBox, platformIco, statusEl, importBtn, cancelBtn, progEl, stagesEl, progCard, depNote, recentEl, pathText;
  let job = null;

  const QUALITIES = [
    { value: "best", label: "Best available" },
    { value: "4k", label: "4K (when available)" },
    { value: "1080", label: "1080p" },
    { value: "720", label: "720p" }
  ];
  const STAGES = [["validate", "Check"], ["download", "Download"], ["convert", "Convert"], ["import", "Import"]];

  function folder() { return L.store.get("media.folder") || L.paths.downloads; }

  function updateDetect() {
    const v = urlInput.value.trim();
    const d = L.media.detect(v);
    urlBox.classList.toggle("valid", !!d.valid);
    platformIco.innerHTML = L.icons.icon(d.valid ? d.icon : "link", 16);
    statusEl.className = "url-status" + (v ? (d.valid ? " ok" : " bad") : "");
    L.ui.clear(statusEl);
    if (!v) statusEl.textContent = "TikTok, YouTube, Instagram, Pinterest, X or a direct video/audio link";
    else if (d.valid) statusEl.append(ico("check", 12), d.platform === "generic" ? `Link to ${d.label} — Lumo will try to find media on it` : `${d.label} link recognised`);
    else statusEl.append(ico("warning", 12), d.reason);
    importBtn.disabled = !d.valid || !!job;
    return d;
  }

  async function paste() {
    let t = "";
    try { t = await navigator.clipboard.readText(); } catch (e) {}
    if (!t && L.isMac) t = (await L.run("/usr/bin/pbpaste", [])).stdout;
    t = (t || "").trim().split(/\s+/)[0] || "";
    if (!t) { toast("The clipboard is empty.", { type: "info" }); return; }
    urlInput.value = t;
    updateDetect();
  }

  function setStage(stage) {
    const idx = STAGES.findIndex((s) => s[0] === stage);
    stagesEl.querySelectorAll(".stage").forEach((el, i) => { el.classList.toggle("done", i < idx || stage === "done"); el.classList.toggle("active", i === idx); });
  }

  async function checkDeps(d) {
    const missing = [];
    if (!L.tools.find("ffmpeg")) missing.push("ffmpeg");
    if (!L.tools.find("ffprobe")) missing.push("ffprobe");
    if (!d.direct && !L.tools.find("ytdlp")) missing.push("ytdlp");
    if (!missing.length) return true;
    const names = missing.map((m) => L.tools.DEFS[m].label).join(" and ");
    const ok = await L.ui.confirm("Install required tools?", `${names} ${missing.length > 1 ? "are" : "is"} needed to retrieve and convert media. Lumo can install ${missing.length > 1 ? "them" : "it"} now from the official sources (checksums are verified). Nothing else on your Mac is changed.`, { ok: "Install" });
    if (!ok) return false;
    if (missing.includes("ffmpeg") || missing.includes("ffprobe")) await L.settings.installTool("ffmpeg");
    if (missing.includes("ytdlp")) await L.settings.installTool("ytdlp");
    renderDeps();
    return true;
  }

  async function start() {
    const d = updateDetect();
    if (!d.valid) throw Object.assign(new Error(d.reason === "empty" ? "Paste a link first." : d.reason), { code: "BAD_URL" });
    if (!(await checkDeps(d))) return;
    const opts = { url: d.url, soundOnly: L.store.get("media.soundOnly"), smooth: L.store.get("media.smooth"), quality: L.store.get("media.quality"),
      folder: folder(), editCodec: L.store.get("media.editCodec"), place: L.store.get("media.autoPlace") };
    job = new L.media.ImportJob(opts);
    progCard.style.display = "";
    importBtn.disabled = true; cancelBtn.style.display = "";
    progEl.set(null, "Starting…");
    setStage("validate");
    job.on((p) => {
      setStage(p.stage);
      let detail = null;
      if (p.extra && p.extra.received) {
        detail = formatBytes(p.extra.received) + (p.extra.total ? " / " + formatBytes(p.extra.total) : "") + (p.extra.speed ? ` · ${formatBytes(p.extra.speed)}/s` : "") + (p.extra.eta ? ` · ${formatTime(p.extra.eta)}` : "");
      }
      progEl.set(p.fraction, p.text, detail);
    });
    L.bus.emit("op:start", "Importing media");
    try {
      const r = await job.run();
      setStage("done");
      progEl.set(1, "Imported", path.basename(r.file));
      addRecent(r);
      if (r.placed && r.placed.placed) toast(`“${r.placed.item}” was added to “${r.placed.comp}” at the playhead.`, { type: "success", title: "Imported", action: { label: "Show file", fn: () => L.revealPath(r.file) } });
      else toast(`“${path.basename(r.file)}” is in the Project panel. Open a composition to place media automatically.`, { type: "info", title: "Imported to project", action: { label: "Show file", fn: () => L.revealPath(r.file) } });
      urlInput.value = ""; updateDetect();
      setTimeout(() => { if (!job) progCard.style.display = "none"; }, 4000);
    } catch (e) {
      if (e.cancelled) { progEl.set(0, "Cancelled"); toast("Import cancelled. Partial files were removed.", { type: "info" }); }
      else { progEl.set(0, "Failed"); throw e; }
    } finally {
      job = null; cancelBtn.style.display = "none"; L.bus.emit("op:end", "Importing media"); updateDetect();
    }
  }

  function addRecent(r) {
    const list = (L.store.get("media.recent") || []).filter((x) => x.file !== r.file);
    list.unshift({ file: r.file, url: r.source.url, platform: r.source.label, at: Date.now() });
    L.store.set("media.recent", list.slice(0, 6));
    renderRecent();
  }
  function renderRecent() {
    const list = (L.store.get("media.recent") || []).filter((x) => L.fsx.exists(x.file));
    L.ui.clear(recentEl);
    recentEl.parentElement.parentElement.style.display = list.length ? "" : "none";
    for (const r of list) {
      recentEl.appendChild(h("div", { class: "recent-row" }, ico(/\.(wav|mp3|m4a|aif)$/i.test(r.file) ? "music" : "film", 14),
        h("div", { class: "grow", style: { minWidth: 0 } }, h("div", { class: "name" }, path.basename(r.file)), h("div", { class: "meta" }, `${r.platform} · ${new Date(r.at).toLocaleString()}`)),
        button({ icon: "plus", kind: "ghost", class: "btn-sm", tip: "Import again at the playhead", requires: "host", onClick: async () => {
          const p = await L.host.call("importAndPlace", { path: r.file, folder: L.store.get("media.projectFolder") }, { label: "Importing" });
          toast(p.placed ? "Placed at the playhead." : "Imported into the Project panel.", { type: "success" });
        } }),
        button({ icon: "reveal", kind: "ghost", class: "btn-sm", tip: "Show in Finder", onClick: () => L.revealPath(r.file) })));
    }
  }

  function renderDeps() {
    const miss = ["ffmpeg", "ytdlp"].filter((n) => !L.tools.find(n));
    depNote.style.display = miss.length ? "" : "none";
    if (!miss.length) return;
    L.ui.clear(depNote).append(ico("info", 14), h("div", { class: "grow" },
      `${miss.map((m) => L.tools.DEFS[m].label).join(" and ")} ${miss.length > 1 ? "aren’t" : "isn’t"} installed yet. ${miss.includes("ytdlp") ? "Platform links need yt-dlp; direct links only need FFmpeg." : ""}`,
      h("div", { style: { marginTop: "6px" } }, button({ icon: "download", label: "Install now", class: "btn-sm", onClick: async () => { for (const m of miss) await L.settings.installTool(m === "ytdlp" ? "ytdlp" : "ffmpeg"); renderDeps(); } }))));
  }

  function mount(el) {
    urlInput = h("input", { type: "url", placeholder: "Paste a video or audio link", spellcheck: "false", autocomplete: "off" });
    urlInput.addEventListener("input", updateDetect);
    urlInput.addEventListener("keydown", (e) => { if (e.key === "Enter" && !importBtn.disabled) importBtn.click(); });
    platformIco = h("span", { class: "platform" });
    urlBox = h("div", { class: "url-box" }, platformIco, urlInput,
      button({ icon: "paste", kind: "ghost", class: "btn-sm", tip: "Paste from clipboard", onClick: paste }),
      button({ icon: "close", kind: "ghost", class: "btn-sm icon-only", tip: "Clear", onClick: () => { urlInput.value = ""; updateDetect(); urlInput.focus(); } }));
    statusEl = h("div", { class: "url-status" });

    const sound = checkbox("Sound Only", L.store.get("media.soundOnly"), (v) => L.store.set("media.soundOnly", v), { tip: "Retrieve only the audio and convert it to a 24-bit WAV" });
    const smooth = checkbox("Smooth for Editing", L.store.get("media.smooth"), (v) => L.store.set("media.smooth", v), { tip: "Convert variable frame rate footage to constant frame rate (only when needed)" });
    L.bus.on("pref:media.soundOnly", (v) => sound.set(v));
    L.bus.on("pref:media.smooth", (v) => smooth.set(v));
    const quality = select(QUALITIES, L.store.get("media.quality"), (v) => L.store.set("media.quality", v), { tip: "Maximum resolution. Footage is never upscaled." });
    quality.style.width = "100%"; quality.querySelector("select").style.width = "100%";
    L.bus.on("pref:media.quality", (v) => { quality.querySelector("select").value = v; });
    pathText = h("span", { class: "p" }, folder());
    L.bus.on("pref:media.folder", () => { pathText.textContent = folder(); });
    const pathRow = h("div", { class: "path-row", tip: folder() }, ico("folder", 14), pathText,
      button({ label: "Change", kind: "ghost", class: "btn-sm", onClick: () => { const d = L.dialogs.openFolder("Choose the download folder", folder()); if (d) L.store.set("media.folder", d); } }),
      button({ icon: "reveal", kind: "ghost", class: "btn-sm", tip: "Show in Finder", onClick: () => { L.fsx.ensureDir(folder()); L.openPath(folder()); } }));

    const options = h("div", { class: "opt-grid" },
      h("div", { class: "opt" }, sound, h("div", { class: "hint" }, "Audio as WAV for sound design")),
      h("div", { class: "opt" }, smooth, h("div", { class: "hint" }, "Constant frame rate when needed")),
      h("div", { class: "opt full" }, h("label", { class: "hint", style: { paddingLeft: 0 } }, "Quality"), quality),
      h("div", { class: "opt full" }, h("label", { class: "hint", style: { paddingLeft: 0 } }, "Download location"), pathRow));

    importBtn = button({ icon: "download", label: "Import", kind: "primary", class: "btn-block", onClick: start });
    importBtn.disabled = true;

    stagesEl = h("div", { class: "stages" }, STAGES.map(([id, label]) => h("div", { class: "stage", dataset: { stage: id } }, label)));
    progEl = progress({ label: "" });
    cancelBtn = button({ label: "Cancel", icon: "close", kind: "ghost", class: "btn-sm", onClick: () => job && job.cancel() });
    progCard = section("Progress", { icon: "clock", actions: [cancelBtn] }, stagesEl, progEl);
    progCard.style.display = "none";

    depNote = h("div", { class: "note" });
    recentEl = h("div");
    const recentSec = section("Recent imports", { icon: "clock", collapsible: "recent" }, recentEl);

    el.append(
      section("Import from a link", { icon: "link" }, urlBox, statusEl, h("div", { style: { height: "12px" } }), options, h("div", { style: { height: "12px" } }), importBtn,
        h("div", { class: "hint", style: { marginTop: "10px", display: "flex", gap: "6px" } }, ico("shield", 13), "Only import media you own or have permission to use. Private, sign-in-only and DRM-protected content is not retrieved.")),
      progCard, depNote, recentSec);
    updateDetect();
    renderDeps();
    renderRecent();
  }

  L.tabs.import = { mount, focus: () => urlInput && urlInput.focus(), onShow: () => { if (depNote) renderDeps(); } };
})();
