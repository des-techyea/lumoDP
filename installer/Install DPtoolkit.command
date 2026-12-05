#!/bin/bash
# {{PRODUCT_NAME}} {{VERSION}} — installer for macOS (Apple Silicon and Intel, no Rosetta needed).
#  • copies the panel to ~/Library/Application Support/Adobe/CEP/extensions/{{BUNDLE_ID}}
#  • lets After Effects 2024–2026 load it (CEP PlayerDebugMode, per user, no admin password)
#  • never touches your presets, graphs and settings in ~/Library/Application Support/{{DATA_FOLDER}}
cd "$(dirname "$0")" || exit 1
BUNDLE="{{BUNDLE_ID}}"
SRC="$(pwd)/$BUNDLE"
EXT_DIR="$HOME/Library/Application Support/Adobe/CEP/extensions"
DEST="$EXT_DIR/$BUNDLE"
DATA="$HOME/Library/Application Support/{{DATA_FOLDER}}"

bold() { printf "\033[1m%s\033[0m\n" "$1"; }
finish() { echo; read -n 1 -s -r -p "Press any key to close this window."; echo; exit "$1"; }

clear
bold "{{PRODUCT_NAME}} {{VERSION}} — Installer"
echo

if [ ! -f "$SRC/CSXS/manifest.xml" ]; then
  echo "The folder \"$BUNDLE\" must be next to this installer. Unzip the whole download first."
  finish 1
fi

while pgrep -x "After Effects" >/dev/null 2>&1; do
  echo "After Effects is running. Please save your work and quit After Effects (⌘Q)."
  read -r -p "Press Return when After Effects is closed (or type q to cancel): " ans
  [ "$ans" = "q" ] && finish 1
done

mkdir -p "$EXT_DIR" "$DATA/backups" || { echo "Couldn't create $EXT_DIR"; finish 1; }
if [ -d "$DEST" ]; then
  B="$DATA/backups/extension-before-install-$(date +%Y%m%d-%H%M%S)"
  cp -R "$DEST" "$B" 2>/dev/null && echo "  Previous version backed up to: $B"
  rm -rf "$DEST"
fi
cp -R "$SRC" "$DEST" || { echo "Copying failed."; finish 1; }
xattr -dr com.apple.quarantine "$DEST" 2>/dev/null
chmod +x "$DEST/payload/helper/"*.sh 2>/dev/null
echo "  Installed to: $DEST"

# CEP 11 (AE 2024) and CEP 12+ (AE 2025/2026) — allow this unsigned panel to load.
for v in 10 11 12 13 14 15 16; do defaults write "com.adobe.CSXS.$v" PlayerDebugMode 1; done
killall cfprefsd 2>/dev/null
echo "  After Effects is allowed to load the panel"

echo
bold "Done!"
echo "Open After Effects, then choose  Window › Extensions › {{PRODUCT_NAME}}."
echo "Future updates install from inside the panel — you won't need this installer again."
finish 0
