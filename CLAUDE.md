# Working on DPtoolkit (instructions for Claude)

DPtoolkit is an After Effects CEP extension. Read `docs/DEVELOPER.md` first. When the owner asks for a feature, design change or bug fix:

1. **Inspect** the relevant code (`app/jsx` for After Effects operations, `app/js` for the panel, `shell/` only if the bootstrap/manifest must change).
2. **Implement** the change in the existing style: ES3 + ASCII in `.jsx`; one undo group per operation; `DPtoolkit.ui` components; every visible button must do real work and show real errors.
3. **Preserve** existing behaviour and user data (`~/Library/Application Support/Lumo` — never move or rewrite it without a migration).
4. **Test:** `npm test` (must stay green; add tests for new logic), `npm run build`, and `python3 tests/ui/run_ui.py` for visual changes — look at the screenshots. Never claim something works *inside After Effects* unless it was tested there; list unverified parts.
5. **Version:** add notes under `## [Unreleased]` in `CHANGELOG.md`, then `npm run bump -- patch|minor|major` (`--shell` if `shell/` changed).
6. **Build** the release locally (`npm run build`) and report what changed.
7. **Publish only after the owner approves:** `git commit -am "Release vX.Y.Z" && git tag vX.Y.Z && git push --follow-tags`. GitHub Actions tests, signs (secret `LUMO_SIGNING_KEY`) and publishes; installed copies then show *Update available*.

Never commit `*.pem` files, tokens or credentials. Never put tokens into the extension.
