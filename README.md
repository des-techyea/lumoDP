# DPtoolkit — all-in-one toolkit for After Effects

DPtoolkit is a dockable After Effects panel (AE 2024, 2025, 2026 · macOS · native on Apple Silicon) that combines:

| Tab | What it does |
| --- | --- |
| **Edit** | One-click new layers, precompose / decompose, duplicate, batch rename, sequence, fit, center, split, trim, freeze, remove effects, purge cache, a 3×3 anchor-point controller and real bad-frame detection. |
| **Presets** | A permanent `.ffx` library (folders, favorites, search, previews, drag & drop) with **automatic preset stretching** — click a preset and its animation fits the selected clip. |
| **Graphs** | An interactive bezier editor and graph library that writes real temporal easing to the selected keyframes, and reads easing back. |
| **Import** | Paste a TikTok / YouTube / Instagram / Pinterest / X or direct link: retrieve, convert (WAV, constant frame rate) and place it at the playhead. |
| **Settings** | Themes, accent colour, scale, defaults, dependencies, logs, signed automatic updates with rollback. |

## Install
Download `DPtoolkit-<version>-mac.zip`, unzip it and double-click **Install DPtoolkit.command** (details in [docs/INSTALL.md](docs/INSTALL.md)). After that, updates install from inside the panel.

## Repository layout
```
app/            the versioned payload (everything that updates automatically)
  css/            design system
  js/core/        environment, AE bridge, icons, UI kit
  js/services/    preset library, graphs, tools, media import, bad frames, updater
  js/tabs/        Edit, Presets, Graphs, Import, Settings
  jsx/            ExtendScript host engine (ES3) — all After Effects operations
  helper/         macOS helper that swaps the shell after After Effects quits
shell/          the installed CEP extension shell (manifest + bootstrap, rarely changes)
installer/      Install / Uninstall .command scripts and READ ME
scripts/        build, bump, keygen, check-jsx, dev-link
tests/          node:test suites (AE DOM mock, real FFmpeg, fake GitHub) + UI screenshot harness
docs/           install, developer, GitHub setup, testing report
.github/        CI and release workflows
```

## Develop
```bash
npm test               # 34 automated tests (needs ffmpeg + zip on PATH)
npm run build          # dist/ → extension folder, installer ZIP, update payload, manifest
npm run dev:link       # macOS: link the build into After Effects for live testing
```
See [docs/DEVELOPER.md](docs/DEVELOPER.md), [docs/GITHUB-SETUP.md](docs/GITHUB-SETUP.md) and [docs/TESTING.md](docs/TESTING.md).
