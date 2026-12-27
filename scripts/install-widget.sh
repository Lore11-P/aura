#!/usr/bin/env bash
# =============================================================================
#  AURA Lyrics Widget — install / uninstall the native GNOME Shell extension
#
#    ./scripts/install-widget.sh              install + enable (logout/login to load) + mini app
#    ./scripts/install-widget.sh --uninstall  remove extension, fonts, config entry and mini app
# =============================================================================
set -euo pipefail

ROOT="$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)"
SRC="$ROOT/gnome-extension/aura-widget@local"
UUID="aura-widget@local"
DST="${HOME}/.local/share/gnome-shell/extensions/${UUID}"
FONTS_DIR="${HOME}/.local/share/fonts"
CFG_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/aura-widget"
MOVER_SRC="${ROOT}/tools/widget-mover"
MOVER_APP_ID="io.github.aura.WidgetMover"
MOVER_BIN="${HOME}/.local/bin/aura-widget-mover"
APPS_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
ICONS_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/icons/hicolor"
DESKTOP_DIR="$(xdg-user-dir DESKTOP 2>/dev/null || true)"
[ -n "${DESKTOP_DIR}" ] || DESKTOP_DIR="${HOME}/Desktop"
MOVER_DESKTOP="${APPS_DIR}/${MOVER_APP_ID}.desktop"
MOVER_SHORTCUT="${DESKTOP_DIR}/aura-widget-mover.desktop"

gsettings_set() { # $1 = add | remove
  python3 - "$UUID" "$1" <<'PY'
import subprocess, sys, ast
uuid, mode = sys.argv[1], sys.argv[2]
cur = subprocess.run(['gsettings', 'get', 'org.gnome.shell', 'enabled-extensions'], capture_output=True, text=True).stdout.strip()
try:
    items = ast.literal_eval(cur)
    if not isinstance(items, list):
        items = []
except Exception:
    items = []
if mode == 'add' and uuid not in items:
    items.append(uuid)
elif mode == 'remove':
    items = [i for i in items if i != uuid]
else:
    print('enabled-extensions:', items)
    raise SystemExit(0)
out = '[' + ', '.join("'" + i + "'" for i in items) + ']'
subprocess.run(['gsettings', 'set', 'org.gnome.shell', 'enabled-extensions', out], check=False)
print('enabled-extensions:', out)
PY
}

if [ "${1:-}" = "--uninstall" ]; then
  gnome-extensions disable "${UUID}" >/dev/null 2>&1 || true
  rm -rf "${DST}"
  rm -f "${FONTS_DIR}/Outfit-Medium.ttf" "${FONTS_DIR}/Outfit-SemiBold.ttf" "${FONTS_DIR}/Inter-Medium.ttf"
  fc-cache -f "${FONTS_DIR}" >/dev/null 2>&1 || true
  gsettings_set remove
  # mini app "Sposta widget testi" + launcher + icone
  rm -f "${MOVER_BIN}" "${MOVER_DESKTOP}" "${MOVER_SHORTCUT}"
  rm -f "${ICONS_DIR}/scalable/apps/${MOVER_APP_ID}.svg"
  rm -f "${ICONS_DIR}/128x128/apps/${MOVER_APP_ID}.png" "${ICONS_DIR}/256x256/apps/${MOVER_APP_ID}.png" "${ICONS_DIR}/512x512/apps/${MOVER_APP_ID}.png"
  update-desktop-database "${APPS_DIR}" >/dev/null 2>&1 || true
  gtk-update-icon-cache -f -t "${ICONS_DIR}" >/dev/null 2>&1 || true
  echo "✓ AURA Lyrics Widget rimosso. Esci e rientra per applicare."
  exit 0
fi

if [ ! -f "${SRC}/extension.js" ]; then
  echo "✗ Estensione non trovata in ${SRC}" >&2
  exit 1
fi

# 1. extension files (copy in place: the installed hot-reload loader watches this folder,
# so updating files applies live without logging out)
mkdir -p "$(dirname "${DST}")" "${DST}"
for f in metadata.json extension.js stylesheet.css lrc.js lrclib.js mpris.js model.js view.js app.js; do
  [ -f "${SRC}/${f}" ] && cp "${SRC}/${f}" "${DST}/${f}"
done
echo "▸ Estensione copiata in ${DST}"

# 2. fonts (Outfit + Inter static instances, SIL OFL)
mkdir -p "${FONTS_DIR}"
cp "${SRC}/fonts/Outfit-Medium.ttf" "${SRC}/fonts/Outfit-SemiBold.ttf" "${SRC}/fonts/Inter-Medium.ttf" "${FONTS_DIR}/"
fc-cache -f "${FONTS_DIR}" >/dev/null 2>&1 || true
echo "▸ Font installati in ${FONTS_DIR} (Outfit, Inter)"

# 3. default config (never overwrites an existing one)
if [ ! -f "${CFG_DIR}/config.json" ]; then
  mkdir -p "${CFG_DIR}"
  cat > "${CFG_DIR}/config.json" <<'JSON'
{
  "clock": true,
  "clock_24h": true,
  "offset_ms": 0,
  "size": 1.0,
  "max_width": 0.72,
  "position_x": 0.5,
  "position_y": 0.56
}
JSON
  echo "▸ Config creata: ${CFG_DIR}/config.json"
fi

# 4. enable at next login
gsettings_set add
gnome-extensions enable "${UUID}" >/dev/null 2>&1 || true

# 5. mini app "Sposta widget testi" (GTK4/Adw, GJS): sposta il blocco dei testi in tempo reale
if [ -f "${MOVER_SRC}/mover.js" ]; then
  mkdir -p "${HOME}/.local/bin" "${APPS_DIR}" "${DESKTOP_DIR}" \
           "${ICONS_DIR}/scalable/apps" "${ICONS_DIR}/128x128/apps" "${ICONS_DIR}/256x256/apps" "${ICONS_DIR}/512x512/apps"
  cp "${MOVER_SRC}/mover.js" "${MOVER_BIN}"
  chmod +x "${MOVER_BIN}"
  cp "${MOVER_SRC}/icon.svg" "${ICONS_DIR}/scalable/apps/${MOVER_APP_ID}.svg"
  for sz in 128 256 512; do
    [ -f "${MOVER_SRC}/icon-${sz}.png" ] && cp "${MOVER_SRC}/icon-${sz}.png" "${ICONS_DIR}/${sz}x${sz}/apps/${MOVER_APP_ID}.png"
  done
  # Quote the Exec path for the desktop-entry spec (handles spaces/special chars in $HOME).
  python3 - "${MOVER_SRC}/${MOVER_APP_ID}.desktop.in" "${MOVER_DESKTOP}" "${MOVER_BIN}" <<'PY'
import sys
tpl, out, exe = sys.argv[1:4]
quoted = '"' + exe.replace('\\', '\\\\').replace('"', '\\"').replace('`', '\\`').replace('$', '\\$') + '"'
with open(tpl, encoding='utf-8') as f:
    text = f.read().replace('@EXEC@', quoted)
with open(out, 'w', encoding='utf-8') as f:
    f.write(text)
PY
  chmod +x "${MOVER_DESKTOP}"
  cp "${MOVER_DESKTOP}" "${MOVER_SHORTCUT}"
  chmod +x "${MOVER_SHORTCUT}"
  gio set "${MOVER_SHORTCUT}" metadata::trusted true >/dev/null 2>&1 || true
  update-desktop-database "${APPS_DIR}" >/dev/null 2>&1 || true
  gtk-update-icon-cache -f -t "${ICONS_DIR}" >/dev/null 2>&1 || true
  echo "▸ Mini app installata: ${MOVER_BIN} + scorciatoia sul Desktop (Sposta widget testi)"
fi

# 6. compatibilità Aura 2.2.0 su GNOME 51 (panoramica / tasto Super)
if [ -f "${ROOT}/scripts/patch-aura-overview.sh" ]; then
  bash "${ROOT}/scripts/patch-aura-overview.sh" || true
fi

echo "✓ AURA Lyrics Widget installato."
echo "  ▸ Esci e rientra (logout/login) una volta: su GNOME Wayland le nuove estensioni"
echo "    vengono caricate al login. Il widget disegna i testi sopra lo sfondo attuale"
echo "    (immagine o wallpaper animato dell'app Aura), sotto finestre, icone e top bar."
echo "  ▸ Per spostarlo: apri «Sposta widget testi» (menu Applicazioni o scorciatoia sul"
echo "    Desktop) e trascina le righe nell'anteprima: il widget si muove in tempo reale."
echo "  ▸ Config: ${CFG_DIR}/config.json   Test: gjs -m ${SRC}/tests/test-lrc.mjs"
