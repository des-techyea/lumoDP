# Installing Lumo

**Requirements:** macOS 12 or newer (Apple Silicon or Intel — no Rosetta needed) and After Effects 2024, 2025 or 2026.

## First install
1. Quit After Effects.
2. Unzip `Lumo-<version>-mac.zip`.
3. Double-click **Install Lumo.command**.
   - If macOS blocks it ("unidentified developer"):
     - macOS 14 and earlier: Control-click the file › **Open** › **Open**.
     - macOS 15 and later: **System Settings › Privacy & Security**, scroll down, click **Open Anyway** next to *Install Lumo.command*, and confirm.
4. Start After Effects and choose **Window › Extensions › Lumo Toolkit**. Dock it wherever you like.

The installer copies the panel to `~/Library/Application Support/Adobe/CEP/extensions/com.lumo.toolkit` and enables CEP's *PlayerDebugMode* for your user (this is how unsigned panels such as Lumo are allowed to load; no admin password is needed). It never touches your Lumo data.

## Optional tools
Media import and bad-frame detection use **FFmpeg** and **yt-dlp**. The first time you need them, Lumo offers to install them with one click (Settings › Advanced › Dependencies):

- yt-dlp — official release from github.com/yt-dlp (universal binary), SHA-256 verified.
- FFmpeg/FFprobe — native builds for your Mac's architecture from ffmpeg.martin-riedl.de (linked from ffmpeg.org), signed and SHA-256 verified.

They are stored in `~/Library/Application Support/Lumo/bin`. If you already have them via Homebrew (`/opt/homebrew/bin`), Lumo uses those.

## Where your data lives
`~/Library/Application Support/Lumo/`

| Folder | Contents |
| --- | --- |
| `presets/` | your imported presets (`files/`), previews and `library.json` |
| `graphs/` | your custom graphs |
| `prefs.json` | settings |
| `versions/` | installed updates (current + previous for rollback) |
| `logs/` | `lumo.log`, `update-helper.log` |
| `backups/` | backups made before replacing a library or the extension shell |

Updates and reinstalls never modify `presets/`, `graphs/` or `prefs.json`.

## Updating
Lumo checks GitHub when it opens and every few hours. Click **Install Update**, then restart After Effects (or **Reload panel now**). If a new version fails to start twice, Lumo automatically returns to the previous one. You can also roll back in Settings › Updates.

## Uninstalling
Double-click **Uninstall Lumo.command**. It removes the panel and Lumo's program files, and asks whether to keep your presets, graphs and settings.
