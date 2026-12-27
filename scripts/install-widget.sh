#!/usr/bin/env bash
# =============================================================================
#  AURA Lyrics Widget — install / uninstall the native GNOME Shell extension
#
#    ./scripts/install-widget.sh              install + enable (logout/login to load)
#    ./scripts/install-widget.sh --uninstall  remove extension + fonts + gsettings entry
# =============================================================================
set -euo pipefail

ROOT="$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)"
SRC="$ROOT/gnome-extension/aura-widget@local"
UUID="aura-widget@local"
DST="${HOME}/.local/share/gnome-shell/extensions/${UUID}"
FONTS_DIR="${HOME}/.local/share/fonts"
CFG_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/aura-widget"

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
  echo "✓ AURA Lyrics Widget rimosso. Esci e rientra per applicare."
  exit 0
fi

if [ ! -f "${SRC}/extension.js" ]; then
  echo "✗ Estensione non trovata in ${SRC}" >&2
  exit 1
fi

# 1. extension files
mkdir -p "$(dirname "${DST}")"
rm -rf "${DST}"
mkdir -p "${DST}"
for f in metadata.json extension.js stylesheet.css lrc.js lrclib.js mpris.js model.js view.js; do
  cp "${SRC}/${f}" "${DST}/${f}"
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
  "max_width": 0.72
}
JSON
  echo "▸ Config creata: ${CFG_DIR}/config.json"
fi

# 4. enable at next login
gsettings_set add
gnome-extensions enable "${UUID}" >/dev/null 2>&1 || true

echo "✓ AURA Lyrics Widget installato."
echo "  ▸ Esci e rientra (logout/login) una volta: su GNOME Wayland le nuove estensioni"
echo "    vengono caricate al login. Il widget disegna i testi sopra lo sfondo attuale"
echo "    (immagine o wallpaper animato dell'app Aura), sotto finestre, icone e top bar."
echo "  ▸ Config: ${CFG_DIR}/config.json   Test: gjs -m ${SRC}/tests/test-lrc.mjs"
