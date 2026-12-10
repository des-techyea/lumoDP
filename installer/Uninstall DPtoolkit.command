#!/bin/bash
# {{PRODUCT_NAME}} — uninstaller for macOS.
EXT="$HOME/Library/Application Support/Adobe/CEP/extensions/{{BUNDLE_ID}}"
DATA="$HOME/Library/Application Support/{{DATA_FOLDER}}"
finish() { echo; read -n 1 -s -r -p "Press any key to close this window."; echo; exit "$1"; }
clear
printf "\033[1m%s\033[0m\n\n" "{{PRODUCT_NAME}} — Uninstall"

while pgrep -x "After Effects" >/dev/null 2>&1; do
  echo "Please quit After Effects first (⌘Q)."
  read -r -p "Press Return when it's closed (or type q to cancel): " ans
  [ "$ans" = "q" ] && finish 1
done

pkill -f "dptoolkit-update-helper.sh" 2>/dev/null
if [ -d "$EXT" ]; then rm -rf "$EXT" && echo "  Removed the panel."; else echo "  The panel wasn't installed."; fi

if [ -d "$DATA" ]; then
  # program files (updates, tools, caches) always go
  rm -rf "$DATA/versions" "$DATA/staging" "$DATA/cache" "$DATA/bin" "$DATA/state"
  echo
  read -r -p "Also delete your presets, overlays, graphs and settings? This can't be undone. [y/N] " ans
  if [ "$ans" = "y" ] || [ "$ans" = "Y" ]; then
    rm -rf "$DATA" && echo "  Removed all DPtoolkit data."
  else
    echo "  Kept your presets, overlays, graphs and settings in: $DATA"
  fi
fi
echo
echo "DPtoolkit has been uninstalled. (Downloaded media in your Movies folder was not touched.)"
finish 0
