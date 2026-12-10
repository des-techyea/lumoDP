#!/bin/bash
# DPtoolkit update helper — replaces the extension shell folder AFTER After Effects has quit.
# It never closes After Effects and never touches projects. Usage:
#   dptoolkit-update-helper.sh <staged-shell-dir> <installed-extension-dir> <backup-dir> <log-file>
STAGED="$1"; DEST="$2"; BACKUP="$3"; LOG="$4"
mkdir -p "$(dirname "$LOG")"
exec >>"$LOG" 2>&1
echo "$(date '+%F %T') helper started (pid $$): waiting for After Effects to quit"

# Wait up to 7 days, checking every 3 seconds.
for _ in $(seq 1 201600); do
  if ! pgrep -x "After Effects" >/dev/null 2>&1; then break; fi
  sleep 3
done
if pgrep -x "After Effects" >/dev/null 2>&1; then echo "After Effects still running; giving up (will retry next time the panel opens)"; exit 0; fi
sleep 2

if [ ! -f "$STAGED/CSXS/manifest.xml" ]; then echo "staged shell is invalid: $STAGED"; exit 1; fi
if [ ! -d "$DEST" ]; then echo "installed extension not found: $DEST"; exit 1; fi

rm -rf "$BACKUP"; mkdir -p "$(dirname "$BACKUP")"
cp -R "$DEST" "$BACKUP" || { echo "backup failed"; exit 1; }

NEW="$DEST.dp-new"; OLD="$DEST.dp-old"
rm -rf "$NEW" "$OLD"
cp -R "$STAGED" "$NEW" || { echo "copy failed"; rm -rf "$NEW"; exit 1; }
if mv "$DEST" "$OLD" && mv "$NEW" "$DEST"; then
  rm -rf "$OLD"
  xattr -dr com.apple.quarantine "$DEST" 2>/dev/null
  rm -rf "$STAGED"
  rm -f "$(dirname "$(dirname "$STAGED")")/staging/shell-pending.json" 2>/dev/null
  echo "$(date '+%F %T') shell updated successfully"
else
  echo "swap failed; restoring previous shell"
  rm -rf "$DEST"; [ -d "$OLD" ] && mv "$OLD" "$DEST"
  [ -d "$DEST" ] || cp -R "$BACKUP" "$DEST"
  exit 1
fi
