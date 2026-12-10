# One-time GitHub setup

After this, every release is: *describe the change → bump → tag → push*. GitHub Actions tests, builds, signs and publishes; every installed copy of DPtoolkit then shows **Update available**.

## 1. Create the repository
1. On github.com click **New repository**, name it e.g. `lumo-toolkit`.
2. **Visibility: Public.** Installed copies check `api.github.com/repos/<you>/lumo-toolkit/releases/latest` *without* a token (no credentials are ever embedded in the extension). That only works for public repositories.
   - Want the source private? Keep this repo private and create a second, empty **public** repo (e.g. `lumo-releases`) that only holds releases — see step 4b.
3. Push the source:
   ```bash
   cd lumo
   git init -b main
   git add .
   git commit -m "DPtoolkit 1.0.0"
   git remote add origin https://github.com/<you>/lumo-toolkit.git
   git push -u origin main
   ```

## 2. Add the signing key (secret)
Updates are signed with an Ed25519 private key; installed copies only accept releases signed with it.

- **Repository › Settings › Secrets and variables › Actions › New repository secret**
- Name: `LUMO_SIGNING_KEY`
- Value: the full contents of `lumo-signing-key.pem` (including the `-----BEGIN PRIVATE KEY-----` lines) that came with this delivery.

Then store `lumo-signing-key.pem` somewhere safe and offline (a password manager), and delete other copies. Never commit it (`.gitignore` blocks `*.pem`). Its public half is already in `dptoolkit.config.json`, and built into v1.0.0.

> Lost or leaked key? Run `npm run keygen` to create a new pair, update the secret, ship one release signed with the **old** key that contains the new public key, then remove the old public key in a later release.

## 3. Allow Actions to publish releases
**Settings › Actions › General › Workflow permissions** → select **Read and write permissions** → Save.
(The workflow also declares `contents: write`, which is all it needs.)

## 4. Point DPtoolkit at the repository
- **4a — public source repo:** nothing to do. The release workflow bakes `GITHUB_REPOSITORY` into each build. For the copy you install from this delivery (built locally, no repo known yet), open **Settings › Updates › Update source** in the panel and enter `<you>/lumo-toolkit` once.
- **4b — private source + public release repo:** create the public repo `lumo-releases` (with a README so it isn't empty). In the *private* repo add:
  - Variable `RELEASE_REPO` = `<you>/lumo-releases` (Settings › Secrets and variables › Actions › Variables)
  - Secret `RELEASE_TOKEN` = a fine-grained personal access token with **Contents: Read and write** on `lumo-releases` only.
  Then enter `<you>/lumo-releases` as the update source in the panel.

## 5. Publish 1.0.0
```bash
git tag v1.0.0
git push origin v1.0.0
```
Watch **Actions › Release**. The release gets: the installer ZIP, the update payload, the shell package, `update-manifest.json` and its `.sig`.

## Every release afterwards
```bash
# 1. add notes under "## [Unreleased]" in CHANGELOG.md
npm test
npm run bump -- minor          # or patch / major; add --shell if files in shell/ changed
git commit -am "Release v1.1.0"
git tag v1.1.0
git push --follow-tags
```
That's it — no website, no manual uploads. Installed copies see the update within a few hours (or immediately via **Check now**).

## What the workflow checks before publishing
- tag `vX.Y.Z` equals `package.json` version
- `shell/` changes come with a `shellVersion` bump
- the full test suite passes
- the build is signed with a key whose public half is in `dptoolkit.config.json` (otherwise installed copies would reject it)
