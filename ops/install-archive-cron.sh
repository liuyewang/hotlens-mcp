#!/usr/bin/env bash
# Install (or reinstall) the daily archive job as a macOS LaunchAgent.
#
# launchd is used rather than cron because cron on macOS needs Full Disk Access
# granted to /usr/sbin/cron, which fails silently when it has not been granted.
#
# Re-run this after moving the project, changing Node versions, or upgrading
# the package: the plist embeds absolute paths.
set -euo pipefail

LABEL="ai.hotlens.archive"
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/.hotlens/archive.log"

# Prefer a real system Node. A Node that lives inside an app bundle belongs to
# that app and disappears when it updates.
pick_node() {
  for candidate in /opt/homebrew/bin/node /usr/local/bin/node "$(command -v node 2>/dev/null || true)"; do
    if [[ -n "$candidate" && -x "$candidate" ]]; then
      echo "$candidate"
      return 0
    fi
  done
  return 1
}

NODE_BIN="$(pick_node)" || {
  echo "No Node.js found. Install it first (brew install node)." >&2
  exit 1
}

if [[ ! -f "$APP_DIR/dist/archive/cli.js" ]]; then
  echo "dist/archive/cli.js missing. Run 'npm run build' first." >&2
  exit 1
fi

mkdir -p "$HOME/Library/LaunchAgents" "$HOME/.hotlens"

# 09:10 local time: after the Chinese morning peak has formed, before the day
# starts in earnest. launchd runs a missed job on wake, so a sleeping laptop
# is not a gap.
cat > "$PLIST" <<PLIST_EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$NODE_BIN</string>
    <string>$APP_DIR/dist/archive/cli.js</string>
    <string>--from-api</string>
  </array>
  <key>WorkingDirectory</key><string>$APP_DIR</string>
  <key>StartCalendarInterval</key>
  <dict>
    <key>Hour</key><integer>9</integer>
    <key>Minute</key><integer>10</integer>
  </dict>
  <key>RunAtLoad</key><false/>
  <key>StandardOutPath</key><string>$LOG</string>
  <key>StandardErrorPath</key><string>$LOG</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string>
  </dict>
</dict>
</plist>
PLIST_EOF

launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST" 2>/dev/null || launchctl load -w "$PLIST"
launchctl enable "gui/$(id -u)/$LABEL" 2>/dev/null || true

echo "Installed $LABEL"
echo "  node:  $NODE_BIN"
echo "  app:   $APP_DIR"
echo "  plist: $PLIST"
echo "  log:   $LOG"
echo "  runs:  daily at 09:10 local time"
echo
echo "Run it now:  launchctl kickstart -k gui/$(id -u)/$LABEL && tail -5 $LOG"
echo "Remove it:   launchctl bootout gui/$(id -u)/$LABEL && rm $PLIST"
