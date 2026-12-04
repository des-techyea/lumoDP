# Changelog

All notable changes to Lumo are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/) and Lumo uses [Semantic Versioning](https://semver.org/).

## [1.2.2] - 2026-12-04
### Added
- Trial keys: a key that works for a limited time (30 minutes by default) from its first activation. Lumo shows when the trial ends and locks right when it’s over. Each Mac can use one trial.

## [1.2.1] - 2026-12-04
### Fixed
- Activation failed inside After Effects with an error about the “listener” argument. Lumo now talks to the license server in a way every After Effects version accepts.
- Updates can be installed straight from the activation screen.

## [1.2.0] - 2026-12-04
### Added
- Lifetime license keys (DP-XXXX-XXXX-XXXX-XXXX): activation screen, one Mac at a time, works offline for 30 days, Settings › License with "Deactivate this Mac".
- License server for Cloudflare Workers + D1 with a private admin page (see docs/LICENSING.md).

## [1.1.0] - 2026-12-04

### Added
- 🎄 **Christmas theme**: gentle snowfall, festive red/green colours, twinkling lights and a little hat on the logo. Switch it off (and the snow separately) in Settings › Appearance; your previous colours come right back.
- 🫧 **Liquid Glass look** for the whole panel: translucent glass panels and pill-shaped buttons with soft highlights over a gently moving colour backdrop. Turn it off in Settings › Appearance for the classic solid look.

## [1.0.4] - 2026-12-04

### Fixed
- **"After Effects not connected" on After Effects 2026**: the host engine was loaded into a private scope and could not be reached. It is now loaded at the top level and registered globally.

## [1.0.3] - 2026-12-04

### Added
- Connection diagnostics: when After Effects gives an empty or unreadable reply, the error now lists step-by-step checks of the engine.

## [1.0.2] - 2026-12-04

### Fixed
- "After Effects connection failed — Unexpected response": replies from the After Effects engine are now encoded without regular expressions that ExtendScript misreads.
- Graph editor: handles couldn't be dragged and graph presets didn't load into the editor inside After Effects. Dragging now uses mouse events that After Effects' embedded browser supports.
- Unexpected errors are now shown as a message and written to the log instead of failing silently.
- Connection errors now include the raw reply from After Effects, so any remaining problem can be diagnosed from the message.

## [1.0.1] - 2026-12-04

### Fixed
- Graphs tab and preset thumbnails failed to load inside After Effects (Node-enabled panels expose `module`, which was mistaken for a test environment). The same issue disabled the update/rollback state machine.

### Added
- Click "After Effects not connected" in the status bar to see the exact connection error.

## [1.0.0] - 2026-12-04

### Added
- **Edit** — one-click new layers (text, adjustment, solid, null, shape, camera, light, clipboard image, media from a link) placed above the selection at the playhead; precompose together / individually, safe decompose, duplicate, batch rename, sequence, fit to comp / width / height, center, split, trim start / end, freeze frame, remove effects, purge cache.
- **Anchor point** — 3×3 controller that moves the anchor to the layer bounds without moving the layer (scale, rotation, 3D and parenting compensated).
- **Bad frames** — real frame analysis (FFmpeg) for duplicate, frozen, black and corrupted frames, with sensitivity, a clickable results list and optional layer markers.
- **Presets** — permanent preset library with folders, favorites, search, grid/list views, previews, drag & drop, reorder, export/import.
- **Automatic preset stretching** — presets fit each selected clip (fit / start / end / current time / original), easing preserved, only preset keyframes retimed, conflict detection, one undo.
- **Graphs** — interactive bezier editor, animated preview, built-in and custom graph presets, apply to real keyframes and read existing easing.
- **Import** — import from TikTok, YouTube, Instagram, Pinterest, X and direct links with real progress, Sound Only (WAV), Smooth for Editing (constant frame rate) and automatic timeline placement.
- **Updates** — signed automatic updates from GitHub Releases with staged activation and rollback.
