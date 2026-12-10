# Developer guide

## Architecture

```
After Effects ── CEP panel (Chromium + Node) ─────────────────────────────────────────────
   │            shell/  (installed once; rarely changes)
   │              index.html → boot.js: picks a payload version (built-in or an update in
   │              ~/Library/Application Support/Lumo/versions/<v>), loads its CSS/JS,
   │              counts failed starts and rolls back automatically (boot-state.js)
   │            app/    (the payload — everything that updates)
   │              js/core      env (paths, prefs, logs, processes, HTTP), host bridge, UI kit, icons
   │              js/services  library, graphs, tools, media, badframes, updater
   │              js/tabs      edit, presets, graphs, import, settings; app.js = shell UI
   └── ExtendScript ←── DPHost.run(name, args) ── app/jsx/*.jsx (ES3)
```

* **Panel ↔ AE:** `DPtoolkit.host.call("fnName", {args})` → `DPHost.run` → `DPHost.fns.fnName(args)` → JSON `{ok,data}` / `{ok:false,code,error}`. Every mutating host function wraps its work in exactly one `app.beginUndoGroup` (`DPHost.undo`).
* **Selection state:** `app.js` polls `status` (~1 s) and toggles every element with `data-requires="comp|layer|layers2|keys|host"`.
* **User data** lives in `~/Library/Application Support/Lumo` and is never inside the extension folder.

### Preset stretching (`app/jsx/20-presets.jsx`)
1. If the layer already has keyframes, the preset is first applied to a key-stripped duplicate. Everything keyed there came from the preset → exact list of properties and key times (*signature*).
2. Apply to the real layer with only that layer selected and the CTI at its in-point.
3. Only signature keys are removed and re-created at `inPoint + (t − t0) · s` (fit) where `s = (outPoint − 1 frame − inPoint) / (t1 − t0)`; temporal speeds are divided by `s`, influence kept; interpolation, continuity, auto-bezier, spatial tangents, roving and labels restored. Keys can snap to frames unless that would merge two keys.
4. Conflicts (existing keys on a property the preset animates): ask / keep both (overwritten keys are restored) / replace / skip.

### Graph easing (`app/jsx/30-graphs.jsx`)
`cubic-bezier(x1,y1,x2,y2)` ↔ AE ease: `outInfluence = x1`, `outSpeed = (y1/x1)·Δv/Δt`, `inInfluence = 1−x2`, `inSpeed = ((1−y2)/(1−x2))·Δv/Δt`. Δv is per dimension for non-spatial properties and the motion-path arc length for spatial ones. Overshoot on spatial paths, non-numeric properties and influence < 0.1 % are reported instead of approximated.

## Everyday workflow
```bash
npm test                     # all suites
npm run lint:jsx             # ExtendScript ES3 checks (also part of build)
npm run build                # dist/
npm run dev:link             # macOS: build + symlink into AE + enable DevTools (.debug, port 8092)
python3 tests/ui/run_ui.py   # renders every tab in Chromium with mocks → /tmp/dp-ui/*.png
```
After `dev:link`, change code → `npm run build` → in AE close and reopen the panel (or right-click › Reload in DevTools at http://localhost:8092).

## Adding a feature
1. **Host side:** add `DPHost.fns.myThing = function (a) { ... }` in a `app/jsx/*.jsx` file. ES3 only (no `let`, arrows, `JSON`, `Array.prototype.indexOf/map/forEach`, `trim`), ASCII only — `npm run lint:jsx` enforces it. Mutations go through `DPHost.undo("Label", fn)`; user errors through `DPHost.fail("CODE", "message")`.
2. **Panel side:** call `await DPtoolkit.host.call("myThing", args, { label: "Doing my thing" })`; build UI with `DPtoolkit.ui` (`button`, `section`, `toast`, `dialog`, `menu`, …). Use `requires: "layer"` etc. so buttons disable when they can't work.
3. New panel script files must be added to `SCRIPTS` in `scripts/build.mjs`; new `.jsx` files are picked up automatically.
4. Add tests: host logic → `tests/*.test.mjs` with `tests/ae-mock.cjs`; services → `tests/harness.cjs`.
5. Add a line under `## [Unreleased]` in `CHANGELOG.md`.

## Shell vs payload
Anything in `app/` ships as an automatic update. Files in `shell/` (manifest, bootstrap) are replaced only by the update helper after AE quits; change them rarely and bump with `npm run bump -- patch --shell`. Keep `boot.js` backwards compatible with older payloads.

## Known platform constraints
* `.ffx` files saved in a newer AE version may not load in an older one (AE limitation). DPtoolkit shows AE's error.
* `Layer.applyPreset` uses AE's own preset engine; presets that depend on missing third-party effects fail the same way they do in AE.
* Saving presets has no scripting API; DPtoolkit opens AE's native *Save Animation Preset…* dialog and then imports the new file.
