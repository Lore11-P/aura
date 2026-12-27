#!/usr/bin/env bash
# =============================================================================
#  Aura 2.2.0 (GNOME Shell 51) — fix della panoramica (tasto Super)
#
#  L'estensione Aura aggancia il Clutter.Clone del video-wallpaper anche agli
#  sfondi WorkspaceBackground della panoramica; su GNOME 51 questo manda in tilt
#  l'allocazione (strisce colorate / panoramica vuota, migliaia di warning
#  "Can't update stage views" e "clutter_actor_allocate").
#  Questa patch limita il layer video allo sfondo del desktop: il video resta
#  sul desktop, la panoramica torna funzionante (con sfondo statico).
#
#  Uso: ./scripts/patch-aura-overview.sh        (idempotente; backup .orig-*)
#       AURA_EXT_DIR=/percorso ./scripts/patch-aura-overview.sh
# =============================================================================
set -euo pipefail

EXT="${AURA_EXT_DIR:-$HOME/.local/share/gnome-shell/extensions/aura-wallpaper@antwny.github.io}"
MAIN="$EXT/extension.js"

if [ ! -f "$MAIN" ]; then
  echo "▸ Aura non installata: patch panoramica saltata"
  exit 0
fi
if grep -q "isDesktopBackground" "$MAIN"; then
  echo "▸ Patch panoramica Aura già presente"
  exit 0
fi
if ! grep -q "    trackWorkspaceBackground(backgroundActor) {" "$MAIN"; then
  echo "▸ Versione di Aura non riconosciuta: patch panoramica non applicata" >&2
  exit 0
fi

BACKUP="${MAIN}.orig-$(date +%Y%m%d-%H%M%S)"
cp -a "$MAIN" "$BACKUP"

python3 - "$MAIN" <<'PY'
import sys

p = sys.argv[1]
with open(p, encoding='utf-8') as f:
    s = f.read()
old = """    trackWorkspaceBackground(backgroundActor) {
        if (this.backgroundActors.has(backgroundActor)) return;
"""
new = """    isDesktopBackground(backgroundActor) {
        const bgGroup = Main.layoutManager._backgroundGroup;
        for (let actor = backgroundActor; actor; actor = actor.get_parent?.()) {
            if (actor === bgGroup) return true;
        }
        return false;
    }

    trackWorkspaceBackground(backgroundActor) {
        // Only the desktop background group: attaching the renderer clone to the
        // overview WorkspaceBackground actors breaks the GNOME 51 overview allocation.
        if (!this.isDesktopBackground(backgroundActor)) return;
        if (this.backgroundActors.has(backgroundActor)) return;
"""
if old not in s:
    sys.exit(3)
with open(p, 'w', encoding='utf-8') as f:
    f.write(s.replace(old, new, 1))
PY

echo "▸ Patch panoramica Aura applicata (backup: $(basename "$BACKUP")); serve logout/login per caricarla"
