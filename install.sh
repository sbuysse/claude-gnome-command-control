#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
EXT_UUID="command-control@akretio.com"
EXT_DIR="$HOME/.local/share/gnome-shell/extensions/$EXT_UUID"
SERVICE_DIR="$HOME/.config/systemd/user"
SERVICE_NAME="command-control.service"

echo "==> Installing Command & Control"

# 1. Install backend dependencies
echo "Installing backend dependencies..."
cd "$SCRIPT_DIR/backend"
npm install --production

# 2. Initialize data directory
echo "Initializing data directory..."
mkdir -p "$SCRIPT_DIR/data/results"
if [ ! -f "$SCRIPT_DIR/data/config.json" ]; then
  cat > "$SCRIPT_DIR/data/config.json" << 'EOF'
{
  "port": 7777,
  "maxConcurrent": 2,
  "retentionDays": 30,
  "defaultTimeout": 300000,
  "pollInterval": 30000
}
EOF
fi
if [ ! -f "$SCRIPT_DIR/data/jobs.json" ]; then
  echo '[]' > "$SCRIPT_DIR/data/jobs.json"
fi

# 3. Symlink GNOME extension
echo "Linking GNOME extension..."
mkdir -p "$(dirname "$EXT_DIR")"
if [ -L "$EXT_DIR" ]; then
  rm "$EXT_DIR"
elif [ -d "$EXT_DIR" ]; then
  echo "Warning: $EXT_DIR exists and is not a symlink. Backing up to ${EXT_DIR}.bak"
  mv "$EXT_DIR" "${EXT_DIR}.bak"
fi
ln -s "$SCRIPT_DIR/extension" "$EXT_DIR"

# 4. Install and start systemd service
echo "Installing systemd service..."
mkdir -p "$SERVICE_DIR"

# Patch WorkingDirectory and PATH to match actual install location
sed -e "s|WorkingDirectory=.*|WorkingDirectory=$SCRIPT_DIR|" \
    -e "s|Environment=PATH=.*|Environment=PATH=$PATH|" \
  "$SCRIPT_DIR/command-control.service" > "$SERVICE_DIR/$SERVICE_NAME"

systemctl --user daemon-reload
systemctl --user enable --now "$SERVICE_NAME"

# 5. Enable GNOME extension
echo "Enabling GNOME extension..."
gnome-extensions enable "$EXT_UUID" 2>/dev/null || \
  echo "Could not auto-enable extension. Enable it manually or restart GNOME Shell (Alt+F2 → r)"

echo ""
echo "==> Installation complete!"
echo "    Backend:   http://127.0.0.1:7777"
echo "    Service:   systemctl --user status command-control"
echo "    Extension: You may need to restart GNOME Shell (log out/in or Alt+F2 → r)"
