# Testing report — DPtoolkit 1.0.0

**Important:** this build was developed in a Linux environment without After Effects or macOS. Everything below marked *automated* was really executed; everything marked *needs AE* has **not** been run inside After Effects yet and must be checked with the checklist at the end before you rely on it.

## Automated (34 tests, `npm test`, all passing)

| Area | How it was tested | Result |
| --- | --- | --- |
| **Preset stretching engine** (`20-presets.jsx`) | Real host code executed against a behaviour-faithful AE DOM mock (`tests/ae-mock.cjs`): 2 s preset into 0.5 s clip, 1 s into 4 s clip, temporal speed scaled by 1/s with influence unchanged, spatial tangents, HOLD keys, cross-property relative timing, frame snapping, fit/start/end/CTI/original modes, Auto Stretch off, multiple clips each with their own duration, static (effects-only) presets, conflict detection, merge (overwritten keys restored, unrelated keys untouched), replace, skip, exactly **one undo group**, CTI + selection restored | ✅ 9 tests |
| **Graph easing** (`30-graphs.jsx`) | Same mock; resulting AE ease re-evaluated as AE's (time,value) bezier and compared to the requested curve: exact for 1D, per-dimension for Scale (opposite directions), arc-length for Position; overshoot on spatial paths refused *before* changing anything; linear → LINEAR interpolation; multi-segment/multi-property in one undo; read-back round-trip; 0.1 % influence clamp reported | ✅ 7 tests |
| **Bad frame detection** | Real FFmpeg analysis of a generated clip with 6 black frames, a 16-frame freeze, a green decode-damage frame and a real duplicate pair: finds exactly those, no false positives at 50 %; source→comp time mapping incl. trims and time-stretch | ✅ |
| **Media pipeline** | Real FFmpeg/FFprobe + local HTTP server: link detection for all platforms, VFR detection on genuine VFR footage, compatible MP4 kept **byte-identical** (no re-encode), Opus/WebM → 24-bit WAV, VP9/Opus WebM → H.264/AAC CFR without upscaling, 403/404 messages, cancel mid-download removes partial files | ✅ 6 tests |
| **Preset library** | Real filesystem: import files + nested folders, adjacent preview images, persistence across restarts after the originals are deleted, rename/move/favorite/duplicate/reorder/search/delete, export → import (merge and replace with backup), corrupt library kept aside | ✅ 5 tests |
| **Update system** | Fake GitHub API + redirecting asset host: signed manifest verified (Ed25519), download → SHA-256 + size check → staged into `versions/` → pending → boot state machine activates it; tampered manifest, foreign key, corrupted payload and tag/manifest mismatch all rejected with nothing staged; semver; automatic rollback after two failed starts; newer installer wins; restore built-in | ✅ 6 tests |
| **ExtendScript compatibility** | `scripts/check-jsx.mjs`: syntax, ES3-only constructs, ASCII-only, no trailing commas | ✅ |
| **Build & signing** | `scripts/build.mjs` produces extension folder, installer ZIP, payload/shell ZIPs, signed manifest; refuses keys that don't match `dptoolkit.config.json` | ✅ |
| **UI** | `tests/ui/run_ui.py` renders the real panel in Chromium with mocked Node/AE, clicks through every tab, dialog, graph handle drag, settings, light theme, narrow width, update card — **no console errors** | ✅ screenshots |

## Needs verification inside After Effects (macOS)

| Feature | Why it can't be verified here |
| --- | --- |
| Panel loading in AE 2024 / 2025 / 2026 (CEP 11/12), Apple Silicon | needs AE |
| `Layer.applyPreset` behaviour with real `.ffx` files (keyframe placement at the CTI, selection requirement) | AE's preset engine can't be mocked faithfully |
| Key times for time-stretched / time-remapped layers during stretching | AE reports these in comp time; confirm |
| New layers, precompose, decompose, duplicate, rename, sequence, fit, center, split, trim, freeze, remove effects, purge | straightforward AE DOM calls, not executed |
| Anchor point compensation (uses AE's own `toWorld`/`fromWorld` via a temporary expression) | needs AE's expression engine |
| Graph easing on Color properties (one ease vs. per channel) | AE detail to confirm |
| Native *Save Animation Preset…* command lookup (`findMenuCommandId`, fallback id 3075) | needs AE |
| Clipboard image import (`osascript`), Finder drag & drop paths | needs macOS |
| yt-dlp downloads from TikTok/YouTube/Instagram/Pinterest/X | no network to those sites here; logic for yt-dlp output parsing is untested against a live run |
| One-click FFmpeg / yt-dlp install from the official URLs | network blocked here |
| GitHub update check against the real API, shell update helper waiting for AE to quit | needs your repo + macOS |
| Installer / uninstaller `.command` scripts and Gatekeeper prompts | needs macOS |

## Manual checklist (≈ 20 minutes)

Run `npm run dev:link` on your Mac (or install the ZIP), open AE, **Window › Extensions › DPtoolkit**. Open DevTools at `http://localhost:8092` (dev-link only) to see logs; also **Settings › Advanced › Error logs**.

1. **Panel**: status bar shows a green dot and "No layers selected"; select layers → count updates. Resize/dock the panel; switch tabs.
2. **Edit › New layer**: with a clip selected, click each tile → new layer appears above it, trimmed to it. Right-click Shape/Light for variants. Copy a screenshot (⌃⇧⌘4) → Clipboard.
3. **Layers**: run each tool once on 2 clips; ⌘Z must undo each in **one** step. Decompose a plain precomp (works) and a scaled one (explains why not).
4. **Anchor**: rotate + scale + parent a layer, click each of the 9 dots — the layer must not move. Repeat with animated position.
5. **Bad frames**: select a footage layer, Find → click a result (CTI jumps), Add markers, Clear markers.
6. **Presets**: import a few `.ffx` (files, folder, drag from Finder). Select a 0.5 s clip → click a 2 s preset → animation fits exactly in/out, ⌘Z removes it in one step. Try a clip that already has keyframes (conflict dialog), multiple clips, a precomp, text and shape layers, each timing mode. Quit AE, reopen → library intact.
7. **Graphs**: keyframe Position and Scale, select keys, click "Ease In Out" → open AE's Graph Editor and compare. Read selected. Try Overshoot on Position (should explain), then on Scale (works).
8. **Import**: install tools when prompted; import a direct MP4 link, a link you're authorised to download from one platform, Sound Only (WAV), and no open comp (goes to the Project panel only). Cancel one mid-way.
9. **Updates**: after the first GitHub release (docs/GITHUB-SETUP.md), set the update source, publish `v1.0.1`, click Check now → Install Update → Reload panel/restart → version shows 1.0.1. Settings › Updates › Restore previous version → back to 1.0.0. Presets/graphs/settings unchanged throughout.

Report anything that fails with the log (Settings › Advanced › Copy log) and it can be fixed in the next release.
