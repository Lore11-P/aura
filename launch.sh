#!/usr/bin/env bash
# =============================================================================
#  AURA — Living Lyrics Wallpaper · launcher
#
#  Usage:
#    ./launch.sh                  build if needed, serve locally, open fullscreen app
#    ./launch.sh --install        install + enable the NATIVE GNOME lyrics widget extension
#    ./launch.sh --uninstall      remove the native GNOME widget extension
#    ./launch.sh --install-shortcut   add a regular app shortcut (app menu + Desktop)
#    AURA_PORT=4180 ./launch.sh   use a custom port
#    AURA_BROWSER=firefox ./launch.sh   force a specific browser
# =============================================================================
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"
APP_DIR="$(pwd)"
PORT="${AURA_PORT:-4173}"

MODE="normal"
case "${1:-}" in
  --install|--install-widget) MODE="install" ;;
  --uninstall|--uninstall-widget) MODE="uninstall" ;;
  --install-shortcut) MODE="shortcut" ;;
esac

# ---- native GNOME lyrics widget: delegate to scripts/install-widget.sh --------
if [ "$MODE" = "install" ]; then
  exec "${APP_DIR}/scripts/install-widget.sh"
fi
if [ "$MODE" = "uninstall" ]; then
  exec "${APP_DIR}/scripts/install-widget.sh" --uninstall
fi

if [ "$MODE" = "shortcut" ]; then
  mkdir -p "$HOME/.local/share/applications" "$HOME/Desktop"
  DESKTOP_FILE="$HOME/.local/share/applications/aura-wallpaper.desktop"
  cat > "$DESKTOP_FILE" <<EOF
[Desktop Entry]
Type=Application
Version=1.0
Name=AURA — Living Lyrics Wallpaper
GenericName=Music Visualizer
Comment=Audio-reactive living lyrics wallpaper
Exec=${APP_DIR}/launch.sh
Icon=${APP_DIR}/public/icons/icon-512.png
Terminal=false
Categories=AudioVideo;Audio;Player;Graphics;
StartupNotify=true
EOF
  chmod +x "$DESKTOP_FILE"
  cp "$DESKTOP_FILE" "$HOME/Desktop/aura-wallpaper.desktop"
  chmod +x "$HOME/Desktop/aura-wallpaper.desktop"
  gio set "$HOME/Desktop/aura-wallpaper.desktop" metadata::trusted true 2>/dev/null || true
  update-desktop-database "$HOME/.local/share/applications" >/dev/null 2>&1 || true
  echo "✓ Scorciatoia app installata: menu Applicazioni + Desktop (aura-wallpaper.desktop)"
  exit 0
fi

# ---- 1. build if missing or stale --------------------------------------------
NEED_BUILD=0
if [ ! -f dist/index.html ]; then
  NEED_BUILD=1
elif [ -n "$(find src public index.html -newer dist/index.html -print -quit 2>/dev/null || true)" ]; then
  NEED_BUILD=1
fi
if [ "$NEED_BUILD" = "1" ]; then
  echo "▸ Building AURA…"
  if [ ! -d node_modules ]; then npm install --no-audit --no-fund >/dev/null; fi
  npm run build >/dev/null
  echo "  build ok"
fi

# ---- 2. local server (reuse if already running) -------------------------------
BASE_URL="http://127.0.0.1:${PORT}/"
if ! curl -fsS "$BASE_URL" >/dev/null 2>&1; then
  echo "▸ Starting local server on ${BASE_URL}…"
  VITE_BIN="${APP_DIR}/node_modules/.bin/vite"
  nohup "$VITE_BIN" preview --host 127.0.0.1 --port "$PORT" --strictPort --bypass-lock >/tmp/aura-preview.log 2>&1 &
  for _ in $(seq 1 60); do
    if curl -fsS "$BASE_URL" >/dev/null 2>&1; then break; fi
    sleep 0.25
  done
fi
if ! curl -fsS "$BASE_URL" >/dev/null 2>&1; then
  echo "✗ Server non avviato. Controlla /tmp/aura-preview.log" >&2
  exit 1
fi

# ---- 3. pick the URL + browser flags ------------------------------------------
if [ "$MODE" = "wallpaper" ]; then
  APP_URL="${BASE_URL}?wallpaper=1"
  CHROME_ARGS=(--app="$APP_URL" --start-fullscreen --autoplay-policy=no-user-gesture-required --class=aura-wallpaper --ozone-platform-hint=auto)
else
  APP_URL="$BASE_URL"
  CHROME_ARGS=(--app="$APP_URL" --start-fullscreen --autoplay-policy=no-user-gesture-required)
fi

launch_chrome() {
  echo "▸ Launching AURA${MODE/wallpaper/ (wallpaper) } in $1"
  exec "$1" "${CHROME_ARGS[@]}"
}

if [ -n "${AURA_BROWSER:-}" ]; then
  case "$AURA_BROWSER" in
    *firefox*) exec "$AURA_BROWSER" --kiosk "$APP_URL" ;;
    *) launch_chrome "$AURA_BROWSER" ;;
  esac
fi

for b in google-chrome google-chrome-stable chromium chromium-browser brave-browser microsoft-edge microsoft-edge-stable; do
  if command -v "$b" >/dev/null 2>&1; then
    launch_chrome "$(command -v "$b")"
  fi
done

# Playwright's bundled Chromium (if installed) works as a Chrome-class fallback
PW_CHROME="$(ls -d "$HOME"/.cache/ms-playwright/chromium-*/chrome-linux*/chrome 2>/dev/null | head -1 || true)"
if [ -n "$PW_CHROME" ] && [ -x "$PW_CHROME" ]; then
  echo "▸ Chrome/Chromium non trovato — uso il Chromium incluso (Playwright)"
  exec "$PW_CHROME" "${CHROME_ARGS[@]}" --no-sandbox --enable-unsafe-swiftshader --ignore-gpu-blocklist
fi

if command -v firefox >/dev/null 2>&1; then
  echo "▸ Chrome/Chromium non trovato — avvio Firefox in modalità kiosk"
  exec firefox --kiosk "$APP_URL"
fi

echo "▸ Apro nel browser predefinito: $APP_URL"
xdg-open "$APP_URL" >/dev/null 2>&1 || true
