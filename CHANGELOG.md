# Changelog

All notable changes to DPtoolkit are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/) and DPtoolkit uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [1.19.3] - 2026-12-20

### Fixed
- Auto Captions are timed on the voice: captions and highlighted words now appear exactly when a word is spoken instead of up to half a second late, and no longer linger after the sentence ends. The word times from whisper.cpp marked the end of each word, not its start; DPtoolkit now places every word that follows a pause exactly where the voice comes in (including soft starts like s, f or h) and keeps the speech timing inside sentences. Captions appear a frame or two before the voice, so they read as in sync.
- Auto Captions › Add to Timeline with a text template no longer fails with “null is not an object” when a clip is selected. After Effects places the copied template above the selected clip, not on top, and DPtoolkit filled in the wrong layer.
- Copy keyframes › Paste on clip finds each property by name instead of by position: keyframes land on the same effect and control even when the target clip has other effects, effects in another order, or is another layer type (before, they could end up on the wrong control). If the target lacks the effect (for example after precomposing), it is added with the copied effect's settings, as After Effects does. Time Remap keyframes switch Time Remapping on. When nothing on the clip can take the keys, the message names the properties and nothing is changed.

## [1.19.2] - 2026-12-18

### Fixed
- Windows: DPtoolkit no longer stops with “No valid DPtoolkit payload was found” when the panel opens. The shell read the extension folder After Effects reports on Windows (file:///C:/…) as an invalid path, so it found none of its files. Preset previews and overlay thumbnails load on Windows too. Windows users need to run the new installer once.

## [1.19.1] - 2026-12-12

### Fixed
- Copy and paste (curves, links, the error log, the whisper.cpp install command, the missing-items list) keep accented and special characters like „Ü“, — or ✓ intact, work on Windows too, and show an error instead of “Copied” when copying really failed.
- Clipboard image (Edit › New layer): now also works on Windows (screenshots and image files copied in Explorer).
- Voice isolation: clicking Voice Isolation or Preview right after changing the selection always uses the clips that are selected now, never the previous selection.
- Moving the preset library into a folder inside the library itself is refused, instead of copying the library into itself over and over.
- Downloads: a connection that drops part-way is reported as an error and the partial file is never used, and a download is never switched from https to an unencrypted connection.
- Developer tooling: `npm run dev:link` no longer crashes (it creates its DevTools file itself) and moves an existing install and the update state aside instead of deleting them.

## [1.19.0] - 2026-12-12

### Added
- Voice isolation (Edit tab): removes background noise (fans, hum, traffic, room noise) from speech on the selected audio or video clips with the DeepFilterNet 3 speech model, running on your computer. Strength Low / Medium / High, an 8-second before/after preview at the playhead, and an On/Off switch that flips between the cleaned and the original audio instantly. Timing, effects, keyframes and the picture stay exactly as they were; the original file is never changed. The model (about 28 MB) is downloaded once on first use and checked against a pinned checksum.

## [1.18.2] - 2026-12-12

### Fixed
- New layers (Text, Adjust, Solid, Null, Shape, Camera, Light, Clipboard) now all follow one rule: with a clip selected they take exactly that clip's start and length (several clips: earliest start to latest end); with nothing selected they cover the whole composition from frame 0. Before, an unselected comp used the first clip under the playhead, and clips reaching past the start or end of the comp were silently ignored.

## [1.18.1] - 2026-12-12

### Fixed
- Restored the extension bundle id to `com.lumo.toolkit` so existing installs can auto-update again. The 1.18.0 release had renamed it, which made the updater reject the update with “it belongs to a different extension”.

## [1.18.0] - 2026-12-12

### Added
- **Copy keyframes (Motion tab):** copy the selected keyframes and paste them onto another clip. The timing adapts to the target clip — stretched to the clip’s length (default), placed at its in point, or dropped at the playhead. Interpolation, eases and spatial tangents are kept.
- **Windows support:** the panel now runs on Windows (After Effects 2024–2026) with its own installer (`Install DPtoolkit.bat`). Opening folders and links, extracting archives, and automatic updates (both payload and shell) now work on Windows.
- **Auto Captions on Windows:** the one-click setup now installs whisper.cpp (official Windows build, SHA-256 verified) and FFmpeg (from gyan.dev) on Windows too, so Auto Captions and media import work on both platforms.

## [1.17.0] - 2026-12-11

### Security
- **Copy protection:** published releases are now obfuscated, so the licence check can't simply be read and removed from the files.
- **Tamper lock:** a signed integrity manifest ships with each release. If any panel file is changed or removed (for example to strip out the licence check), DPtoolkit detects it and locks itself with a “this copy was modified, please reinstall” screen. The signing key stays on the server and is never inside the extension.

## [1.16.0] - 2026-12-11

### Fixed
- **Every new layer now matches the clip**, not only Adjust: Null, Clipboard image and images from a link (and Overlays stills) take the length of the selected clip, or of the clip under the playhead, and sit right above it.
- **Presets with Time Remap keys** (velocity edits) failed with “property or a parent property is hidden”. Time Remap now never loses its last key while the preset is fitted to the clip.
- **Trim comp to selection, Precompose & trim and Precompose** measured reversed clips wrong.

## [1.15.1] - 2026-12-10

### Changed
- **Captions › text templates** are now easy to find: two buttons below Animation preset instead of entries hidden at the end of the list.

## [1.15.0] - 2026-12-10

### Added
- **Captions › text templates:** use an animated text layer from any project (.aep) or the selected text layer as template. Each caption becomes a copy of it, with its font, effects, text animators, keyframes and markers; intros stay at the caption start and outros follow its end.

## [1.14.3] - 2026-12-10

### Fixed
- **Captions** appeared a few frames after the words were spoken. They now come in just before the voice (0.12 s), and with the Apple look each word has finished arriving when it is heard.

## [1.14.2] - 2026-12-10

### Changed
- **Captions › Animation preset** looks tidier: the choice uses the full width and **Import your own preset** sits on its own line below it.

## [1.14.1] - 2026-12-10

### Added
- **Captions › Import preset:** add your own .ffx presets right next to Animation preset. They are saved in DPtoolkit and the first one is used for the captions.

## [1.14.0] - 2026-12-10

### Added
- **Captions › Animation preset:** pick one of your own presets (from the Presets tab or any .ffx file). It is put on every caption automatically, starting where each caption starts.

## [1.13.2] - 2026-12-10

### Fixed
- **Speed ramp** and **Freeze frame** failed with “the property or a parent property is hidden” on clips that already had Time Remap keys. They work again.

## [1.13.1] - 2026-12-10

### Fixed
- **Adjust** (and Solid, Text, Shape) with no clip selected now takes the length of the clip under the playhead instead of running to the end of the comp.

## [1.13.0] - 2026-12-10

### Added
- **Captions › Apple** look: clean white words that rise, sharpen and fade in one after another as they are spoken, and the caption fades away softly at the end.

## [1.12.1] - 2026-12-10

### Fixed
- Clicking a tab (like **Graphs**) while Settings is open now closes Settings and opens that tab.

## [1.12.0] - 2026-12-10

### Added
- **Apple-style animations:** a new tab glides in from the side of its tab and its sections follow one after another, sections fold open and closed smoothly, switches stretch like on iPhone, Settings slides in like a sheet, and messages open over a frosted background. Turn them off in Settings › Appearance › Animations (macOS "Reduce motion" is respected too).

## [1.11.2] - 2026-12-10

### Changed
- Files and names inside the extension now say DPtoolkit. Your presets, settings and licence stay as they are.

## [1.11.1] - 2026-12-10

### Fixed
- **Adjust** (also Solid, Null, Text, Shape) takes the length of the selected clip, including reversed clips. The message says where the length came from.
- A saved **Twixtor** choice no longer disappears after reopening the panel.
- **Captions:** deleting all text of a line and pressing Return no longer splits or merges the wrong line.

## [1.11.0] - 2026-12-09

### Changed
- New **DP** logo in the panel, on the activation screen and as the panel icon.
- Exported preset libraries now end in `.dplib`. Older library files can still be imported.

## [1.10.3] - 2026-12-09

### Fixed
- **Report a problem** can send directly again: click **Send to DPtoolkit**.

## [1.10.2] - 2026-12-09

### Changed
- **Report a problem** no longer sends directly. Click **Make the report** and send us the file on Discord.

## [1.10.1] - 2026-12-09

### Changed
- **Solid** is now white and comes with a **Fill** effect. **Null** with clips selected sits on them and links them to it.

### Fixed
- **Report a problem** said “not activated” for every Mac. It now shows the real licence state (activated, trial, or why not).
- Update notes were empty in the update card and on the release page. They show the changes again.
- Developers: building now works when the project folder’s path contains spaces (no change to DPtoolkit itself).

## [1.10.0] - 2026-12-06

### Changed
- **No way back to versions without the licence check.** Versions before 1.2.0 (the first with licence keys) are never started again: not via Settings › Restore previous version, not via “Use previous version” after a failed start, and not as an automatic fallback — DPtoolkit starts the newest allowed version on this Mac instead. If only such an old version is left, it shows “no longer supported” and asks to install the newest DPtoolkit. Restoring between licensed versions (1.2.0 and newer) works as before.
- Comes with a small update of the panel’s start-up part (shell 1.3.0), installed automatically with this update.

## [1.9.3] - 2026-12-05

### Fixed
- Release checks: tests with time limits now allow for slower build machines (no change to DPtoolkit itself; same fixes as 1.9.2).

## [1.9.2] - 2026-12-05

### Fixed
- **The big freeze (found with a lag report):** checking whether Twixtor is installed blocked After Effects and the panel for up to **104 seconds**. After Effects rebuilds its full list of installed effects every time that list is read, and the check read it twice for every single effect — with many plug-ins that is millions of steps. It now reads the list once (a fraction of a second), remembers the answer, and only checks at all when you open “Smooth slow motion” in Motion › Speed ramp — never automatically in the background.
- The same slow list reading in the missing-effects check of **Import › After Effects project** is fixed too.

## [1.9.1] - 2026-12-05

### Fixed
- **Lag after switching tabs (e.g. another tab → Edit):** the curve preview of the Graphs tab kept running forever once you had opened Graphs — on every tab, also while you worked in After Effects — and forced the panel to re-measure everything about 60 times a second. On the long Edit tab that is the most work of all. The preview now only runs while you can see it, and moves its dots without any re-measuring.
- **Snow running twice:** with the Christmas theme the snow was drawn by two loops at once from the start (double the work). Now there is exactly one.
- Edit › Find bad frames: the button could be clicked again while an analysis was already running.

### Improved
- Panes that are scrolled out of view are no longer drawn until they come close (the Edit tab gets lighter).
- **Lag recorder:** whenever the panel freezes (a task over 0.15 s, a slow tab switch, a slow answer from After Effects), it writes what happened, on which tab and with which effects into the log. **Report a problem** sends this along, so a lag can be traced exactly. If the panel freezes repeatedly while you use it, Effects quality “Auto” switches to the light effects by itself.

## [1.9.0] - 2026-12-05

### Added
- **Sound FX generator** (Motion tab › Sound FX): make your own sound effects right in the panel — **Whoosh, Swoosh, Riser, Reverse** for transitions and **Swipe, Pop, Click, Typing, Ding** for UI and text. Shape each one with **Length, Pitch, Tone** (dark ↔ bright) and **Space** (reverb), listen by clicking the waveform, and roll a **New variation** of the same sound. Every sound is synthesised from scratch on your Mac, so it is original and free to use anywhere.
- **Add to comp** saves a 48 kHz / 24-bit WAV (in Movies › DPtoolkit Sounds) and puts it in your comp so its hit lands on the playhead: a riser or reverse ends exactly on your cut, a whoosh peaks on it, a pop starts on it. The dashed line on the waveform shows the hit. **Save WAV** just saves the file.

### Fixed
- Captions: the text of the “Replace … captions” option replaced the check mark inside its box.

## [1.8.1] - 2026-12-05

### Fixed
- **Option buttons that wrap onto two rows** (for example the title styles Pop · Slide · Fade · Type · Bounce · Subtitles in a narrow panel) were drawn inside a pill shape: the corners cut into the first and last option and the edge ran through “Pop”. They now become a neat rounded box, with the options spread evenly over the rows (3 + 3 instead of 4 + 2). The same fix applies to every option row in DPtoolkit, including the caption styles.
- In very narrow panels, rows of buttons (Graphs › Apply to keyframes, Motion › Motion blur, Edit › Anchor point) stuck out of their pane. They now move to a new line; buttons never get narrower than their label.
- A harmless browser notice (“ResizeObserver loop…”) could show up as a “Something went wrong” message. It is no longer shown.
- Buttons inside messages (like **Report**) now report their own errors properly.
- Motion: the Twixtor check could run several times at once right after connecting; it now runs once.
- Captions: the speech-engine box is no longer rebuilt every time you open the tab when nothing changed.

### Added
- **Settings › Appearance › Effects quality**: Auto, Full or Light (fastest). Auto watches how smoothly the panel redraws while you use it; if this Mac keeps dropping frames, DPtoolkit switches to light effects by itself (no live blur, no pointer light, still snow) and tells you once. Light uses about half the CPU while you move over the panel.

## [1.8.0] - 2026-12-05

### Changed
- **DPtoolkit is now called DPtoolkit.** The new name shows in the panel, in Window › Extensions (after restarting After Effects), in Undo (“Undo DPtoolkit: …”), in messages and in new folders (DPtoolkit Imports, DPtoolkit Overlays, DPtoolkit Downloads). Your settings, presets, overlays, graphs and activation stay exactly as they are, and updates keep coming as before.

## [1.7.2] - 2026-12-05

### Fixed
- **Lag while working in After Effects**: with the Christmas theme on, the panel kept drawing snow and twinkling 40 lights all the time, even while you were working in the timeline — that could cost a whole CPU core. Now everything decorative rests as soon as you stop using the panel (after a few seconds, or when the pointer leaves it) and comes back the moment you return. At rest the panel uses (almost) no CPU.
- DPtoolkit asks After Effects for the selection less often while you work outside the panel (every 3 seconds instead of every second), and waits longer when After Effects is busy rendering or previewing, so it never interrupts it.
- Moving the pointer over the panel does less work: the glass light under the pointer updates at most 30 times a second and no longer restyles everything inside a pane, and the panes use a lighter blur that looks the same.
- Sliders no longer stick out of a very narrow panel.

## [1.7.1] - 2026-12-05

### Changed
- **Report a problem** can now send reports straight to the DPtoolkit team with **Send to DPtoolkit**.

## [1.7.0] - 2026-12-05

### Added
- **Auto Captions** (new Captions tab): select one or more layers with speech, choose Auto Detect or Dutch, English, French, Spanish or German, and click **Generate Captions**. DPtoolkit listens to the audio as it sounds in your comp — only the trimmed parts, with layer offsets, stretch, Time Remap and precomps taken into account — so the captions land at the right moments, also when the comp doesn’t start at 0:00. Correct the text in the preview, split a caption (button or Return) or merge two, then **Add to Timeline**: editable text layers, and one Undo removes them again.
- Four caption styles: **Clean** (white with a soft shadow), **TikTok** (bold white with a black outline), **Word Highlight** (the word you hear lights up, using the real word timings, also after you correct a word) and **Pop** (each caption pops in). Choose font, size, colours, outline, position, max words and 1 or 2 lines.
- Generating again for the same layers can replace the captions DPtoolkit made before; text layers you made yourself are never touched.
- Speech recognition runs on your Mac with whisper.cpp. DPtoolkit shows the setup status, installs whisper.cpp with Homebrew and downloads the speech model you pick (checked after download). Your audio is never uploaded; temporary audio is removed when done, cancelled or failed.
- **Report a problem** (After Effects panel menu ☰, Settings › Advanced, or **Report** on any error message): describe what went wrong and DPtoolkit adds the versions, comp settings, DPtoolkit settings and recent log — never your licence key and nothing from your files. Sent straight to the DPtoolkit team, or saved as a file.

### Removed
- The Clip Finder (Find tab) is replaced by Auto Captions.

## [1.6.0] - 2026-12-05

### Added
- **Clip Finder** (new Find tab): find any moment of your series, films and YouTube videos from a screenshot, a clip, a whole edit or a sound. It also finds clips that are mirrored, cropped, sped up, slowed down or reversed, and spoken lines or sounds when the picture is different. Organise videos in groups (a series, your films, a channel) and add YouTube links straight into a group. **Add** saves the moment and places it at the playhead; the save button exports it as ProRes HQ, ProRes, H.264 or a small file. Trim frame by frame or take the full shot. Everything runs on your Mac; nothing is uploaded.

### Changed
- With six tabs, narrow panels show icons plus the name of the active tab.

## [1.5.0] - 2026-12-05
### Added
- **DPtoolkit on Discord**: while the panel is open, your Discord profile shows “Playing DPtoolkit” with what you’re doing (for example “Adding motion in After Effects”) and how long you’ve been at it. Project and comp names are never shared. Turn it off, or hide what you’re doing, in Settings › Appearance. Works with the Discord desktop app on the same Mac; nothing is sent over the internet by DPtoolkit.

## [1.4.2] - 2026-12-05
### Improved
- New updates now show up while the panel is open: DPtoolkit looks every 10 minutes, and again when you come back to the panel (at most every 3 minutes). No need to close and reopen the panel or to check in Settings.

## [1.4.1] - 2026-12-05
### Fixed
- **Lag**: the colour backdrop behind the Liquid Glass moved slowly all the time, which made every glass pane re-blur on every frame. In After Effects that used about a whole CPU core, even while you weren’t touching the panel. The backdrop now stays still: the panel uses about 3 % CPU at rest instead of over 100 %, and After Effects has that power back.

## [1.4.0] - 2026-12-05
### Added
- **Motion tab** with five new tools:
  - **Titles & subtitles**: animated titles (Pop, Slide, Fade, Typewriter, Bounce) and subtitles — one line per subtitle, placed one after another. Text, size and colour stay editable in the panel: load a selected title, change it, click Update.
  - **Shake & impact**: camera shake, zoom punch or flash at the playhead, with sliders for strength and length. Shake and zoom go on an adjustment layer with motion blur; nothing in your layers changes.
  - **Speed ramp**: velocity edits (fast → slow → fast), slow-downs and speed-ups centred on the playhead, eased with any curve from your Graphs library. Smooth slow motion with Pixel Motion, or with Twixtor when it’s installed.
  - **Beat markers**: pick a music layer and DPtoolkit puts markers on every beat, every bar or every hit — on the layer or the composition — and shows the tempo.
  - **Reframe**: turns the comp into 9:16 (TikTok, Reels), 1:1, 4:5 or 16:9 (YouTube) in one click; the original stays untouched.
- **Precompose & trim**: precomposes the selected layers into a comp exactly as long as they are. **Trim comp** cuts the current comp to the selected layers.
- **Batch render**: send several comps to the Render Queue or Adobe Media Encoder with your favourite render settings, output module and folder — DPtoolkit remembers them.
- **Organize project**: sorts comps, precomps, video, audio, images, solids, unused and missing footage into folders. It never deletes anything, and one Undo puts everything back.
- **Favourites bar** at the top of Presets: starred presets and pinned overlays, one click away.

## [1.3.2] - 2026-12-05
### Fixed
- In 1.3.1 the panel could be empty, with the status bar right under the tabs, when no update was available. Everything shows again.

### Changed
- Settings › Updates no longer shows where updates come from. Updates keep working automatically; there is nothing to set up.

## [1.3.1] - 2026-12-05
### Improved
- **Updates in one click**: when a new version is out, a “New update” banner appears right under the tabs, on every tab — no need to open Settings. Click **Update now** and DPtoolkit downloads, checks and installs it, then restarts the panel by itself. The × hides it until tomorrow.
- DPtoolkit now looks for updates every time the panel opens.

## [1.3.0] - 2026-12-05
### Added
- **Overlays** in Presets: put videos or images (light leaks, film grain, dust, transitions) into the overlay folder and add them with one click — above the selected layer, at the playhead, scaled to the composition and already set to the right blend mode. The blend mode is picked from the folder or file name (Light Leaks → Screen, Dust → Add, Film Grain → Overlay, Transitions → Normal; “Soft Light”, “Add”, “[Screen]” … in a name win) and can be changed per overlay or per folder. Preview thumbnails, drag & drop from Finder and an “Open Folder” button.
- **Import project files**: drop an .aep, .aepx or .aet on the Import tab. It comes in as one folder named after the file, and DPtoolkit lists missing footage, effects that aren’t installed and missing fonts.
- ☃️ **Snowman** in the Christmas theme: he stands in the snow at the bottom of the panel, waves now and then and hops when you click him. Switch him off in Settings › Appearance.

### Improved
- **Liquid Glass**: glass panes now have a light rim that is brightest at the top-left, a soft inner glow and a light that follows the pointer. The tab indicator glides to the new tab like a drop of liquid, and buttons give way when pressed and spring back.
- **Reduce motion**: when “Animations” is off or macOS “Reduce motion” is on, nothing moves — no springs, no sliding indicator, no snow, no waving.
- Performance: the colour backdrop behind the glass only moves while the pointer is over the panel, and buttons no longer each get their own graphics layer.

### Fixed
- Menus (for example the “+” menu and right-click menus) could appear in the top-left corner instead of next to the button.

## [1.2.2] - 2026-12-04
### Added
- Trial keys: a key that works for a limited time (30 minutes by default) from its first activation. DPtoolkit shows when the trial ends and locks right when it’s over. Each Mac can use one trial.

## [1.2.1] - 2026-12-04
### Fixed
- Activation failed inside After Effects with an error about the “listener” argument. DPtoolkit now talks to the license server in a way every After Effects version accepts.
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
