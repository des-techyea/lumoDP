"""Render the DPtoolkit panel in Chromium with mocked Node/AE, click through every tab and screenshot it.
Usage: python3 tests/ui/run_ui.py [outdir] [--html-only]   (run `node scripts/build.mjs` first)
--html-only writes outdir/harness.html without needing Playwright; with --http its scripts load from the
repo root (serve it: python3 -m http.server -d . -b 127.0.0.1) instead of file:// URLs."""
import json, os, sys, pathlib, shutil, time

ROOT = pathlib.Path(__file__).resolve().parents[2]
BUNDLE = json.loads((ROOT / "dptoolkit.config.json").read_text())["bundleId"]
EXT = ROOT / "dist/extension" / BUNDLE
ARGS = [a for a in sys.argv[1:] if not a.startswith("--")]
OUT = pathlib.Path(ARGS[0] if ARGS else "/tmp/dp-ui")
EXTV = f"/dist/extension/{BUNDLE}" if "--http" in sys.argv else str(EXT)
TABS = ["Edit", "Motion", "Presets", "Graphs", "Import", "Captions"]
OUT.mkdir(parents=True, exist_ok=True)
DATA = "/Users/test/Library/Application Support/Lumo"

names = ["Zoom In Punch", "Smooth Slide Left", "Glitch RGB", "Shake Hard", "Blur Fade In", "Whip Pan", "Flash White", "Velocity Ramp", "Wiggle Cam", "Spin 360", "Lens Flare Sweep", "Pop Scale"]
folders = [{"id": "f1", "name": "Transitions", "parent": None, "order": 1}, {"id": "f2", "name": "Shakes", "parent": None, "order": 2}, {"id": "f3", "name": "Color", "parent": None, "order": 3}]
items = [{"id": f"i{i}", "name": n, "file": f"files/i{i}.ffx", "folder": None, "order": i, "fav": i in (1, 4), "preview": None, "added": 0} for i, n in enumerate(names)]
items += [{"id": f"t{i}", "name": f"Transition {i}", "file": f"files/t{i}.ffx", "folder": "f1", "order": i, "fav": False, "preview": None, "added": 0} for i in range(5)]
files = {
    f"{EXTV}/shell.json": (EXT / "shell.json").read_text(),
    f"{EXTV}/payload/payload.json": (EXT / "payload/payload.json").read_text(),
    f"{EXTV}/payload/CHANGELOG.md": (EXT / "payload/CHANGELOG.md").read_text(),
    f"{DATA}/presets/library.json": json.dumps({"version": 1, "folders": folders, "items": items}),
    f"{DATA}/prefs.json": json.dumps({"media": {"recent": []}}),
}
for it in items:
    files[f"{DATA}/presets/{it['file']}"] = "x"

host_mock = r"""
window.__DP_HOST_MOCK__ = async (name, a) => {
  const ok = (data) => ({ ok: true, data });
  switch (name) {
    case 'status': return ok({ comp: { name: 'Main Edit', fps: 30, time: 2, duration: 30, width: 1080, height: 1920 }, selected: 2, selectedProps: 1, selectedKeys: 2, firstType: 'footage' });
    case 'ping': return ok({ ae: '25.0' });
    case 'userPresetFolders': return ok([]);
    case 'graphRead': return ok({ x1: .33, y1: 0, x2: .12, y2: 1, property: 'Clip 1 › Scale', segments: 1, notes: [] });
    case 'graphApply': return ok({ applied: 2, skipped: 0, problems: [], notes: [], total: 2 });
    case 'presetCheck': return ok({ conflicts: [{ layer: 'Clip 2', props: ['Transform › Scale'] }] });
    default: return ok({ count: 2, created: ['Precomp 1'], layers: ['Clip 1'], stretch: [], skipped: [], keys: 0, collisions: 0, unsupported: 0, name: 'Text' });
  }
};
"""

SRC = "" if "--http" in sys.argv else f"file://{ROOT}"
EXT_SRC = f"/dist/extension/{BUNDLE}" if "--http" in sys.argv else f"file://{EXT}"
# the UI test runs without a licence: the page drops the licence server from the config before the panel reads it
NO_LICENSE = """<script>Object.defineProperty(window, 'DP_CONFIG', { configurable: true, get() { return this.__cfg; }, set(v) { this.__cfg = Object.assign({}, v, { license: {} }); } });</script>"""
# --http: the panel builds file:// URLs for its own scripts and styles; map them back to the http server
HTTP_SHIM = """<script>for (const [C, attr] of [[HTMLScriptElement, 'src'], [HTMLLinkElement, 'href']]) { const d = Object.getOwnPropertyDescriptor(C.prototype, attr); Object.defineProperty(C.prototype, attr, { get() { return d.get.call(this); }, set(v) { d.set.call(this, String(v).replace(/^file:\\/\\//, '')); } }); }</script>""" if "--http" in sys.argv else ""
html = f"""<!doctype html><html><head><meta charset="utf-8"></head><body>
<div id="dp-boot"></div><div id="app"></div>
<script>window.__MOCK_FILES__ = {json.dumps(files)}; window.__DP_EXT_PATH__ = {json.dumps(EXTV)}; window.__DP_DATA_PATH__ = {json.dumps(DATA)};</script>
{HTTP_SHIM}{NO_LICENSE}<script src="{SRC}/tests/ui/mock-node.js"></script>
<script>{host_mock}</script>
<script src="{EXT_SRC}/boot-state.js"></script>
<script src="{EXT_SRC}/boot.js"></script>
</body></html>"""
page_file = OUT / "harness.html"
page_file.write_text(html)
if "--html-only" in sys.argv:
    print(page_file)
    sys.exit(0)
from playwright.sync_api import sync_playwright
CHROME = next((c for c in ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", shutil.which("chromium") or ""] if c and os.path.exists(c)), None)

errors = []
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, args=["--allow-file-access-from-files"])
    pg = b.new_page(viewport={"width": 380, "height": 760}, device_scale_factor=2)
    pg.on("console", lambda m: errors.append(f"console.{m.type}: {m.text}") if m.type in ("error", "warning") else None)
    pg.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
    pg.goto(f"file://{page_file}")
    pg.wait_for_selector(".topbar", timeout=10000)
    time.sleep(1.5)
    shots = []
    def shot(name):
        f = OUT / f"{name}.png"; pg.screenshot(path=str(f)); shots.append(str(f))
    for tab in TABS:
        pg.click(f".tab[aria-label='{tab}']"); time.sleep(0.6); shot(tab.lower())
    # interactions
    pg.click(".tab[aria-label='Edit']"); time.sleep(0.4)
    pg.click(".tile >> nth=0"); time.sleep(0.5); shot("edit-toast")
    pg.click(".tab[aria-label='Presets']"); time.sleep(0.4)
    pg.click(".preset >> nth=0"); time.sleep(0.6); shot("presets-conflict")
    pg.keyboard.press("Escape"); time.sleep(0.3)
    pg.click(".folder-tile >> nth=0"); time.sleep(0.4); shot("presets-folder")
    pg.click(".tab[aria-label='Graphs']"); time.sleep(0.4)
    box = pg.locator(".graph-svg .hit >> nth=0").bounding_box()
    pg.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2); pg.mouse.down(); pg.mouse.move(box["x"] + 60, box["y"] - 40, steps=8); pg.mouse.up()
    time.sleep(0.4); shot("graphs-drag")
    pg.click(".tab[aria-label='Import']"); time.sleep(0.3)
    pg.fill(".url-box input", "https://www.tiktok.com/@creator/video/7312345678901234567"); time.sleep(0.3); shot("import-url")
    pg.click("button[aria-label='Settings']"); time.sleep(0.6); shot("settings")
    pg.click(".settings-nav .chip >> nth=4"); time.sleep(0.6); shot("settings-updates")
    pg.evaluate("DPtoolkit.store.set('theme','light'); DPtoolkit.store.set('accent','#4CC2FF')"); pg.click(".settings-head button"); time.sleep(0.5)
    pg.click(".tab[aria-label='Presets']"); time.sleep(0.5); shot("presets-light")
    pg.evaluate("DPtoolkit.store.set('theme','dark'); DPtoolkit.store.set('accent','#FF7A45')")
    pg.set_viewport_size({"width": 300, "height": 640}); time.sleep(0.4)
    pg.click(".tab[aria-label='Edit']"); time.sleep(0.5); shot("narrow-edit")
    pg.evaluate("DPtoolkit.showUpdateCard({version:'1.1.0', current:'1.0.0', notes:'### Added\\n- Faster preset search\\n- New Elastic graphs\\n### Fixed\\n- Anchor point on parented layers'})"); time.sleep(0.6); shot("update-card")
    b.close()
print("\n".join(errors) or "no console errors")
print("\n".join(shots))
