#!/usr/bin/env bash
# Registriert den Native-Messaging-Helper für Firefox (Linux & macOS).
#   ./install.sh              installieren
#   ./install.sh --uninstall  wieder entfernen
set -euo pipefail

NAME="image_saver_host"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HOST="$HERE/image_saver_host.py"

if [ "$(uname -s)" = "Darwin" ]; then
  DIR="$HOME/Library/Application Support/Mozilla/NativeMessagingHosts"
else
  # Gilt auch für den Snap-Firefox (Ubuntu): dort liest das XDG-Portal diesen Ordner.
  DIR="$HOME/.mozilla/native-messaging-hosts"
fi
FILE="$DIR/$NAME.json"

if [ "${1:-}" = "--uninstall" ]; then
  rm -f "$FILE"
  echo "Entfernt: $FILE"
  exit 0
fi

if ! command -v python3 >/dev/null 2>&1; then
  echo "Fehler: python3 wurde nicht gefunden. Bitte installieren (z. B. 'sudo apt install python3')." >&2
  exit 1
fi

chmod +x "$HOST"
mkdir -p "$DIR"

# Add-on-ID aus der manifest.json lesen, damit sie nur an einer Stelle steht
python3 - "$HERE/../manifest.json" "$HOST" "$NAME" > "$FILE" <<'PY'
import json, sys
manifest, host, name = sys.argv[1:4]
ext_id = json.load(open(manifest, encoding="utf-8"))["browser_specific_settings"]["gecko"]["id"]
print(json.dumps({
    "name": name,
    "description": "Image Saver: schreibt Seiten und Bilder in einen beliebigen Ordner",
    "path": host,
    "type": "stdio",
    "allowed_extensions": [ext_id],
}, indent=2))
PY

echo "Installiert: $FILE"
echo "Helper:      $HOST"
echo
echo "Firefox einmal neu starten. Beim ersten Speichern fragt der Snap-Firefox"
echo "(Ubuntu) eventuell per Dialog, ob das Add-on den Helper starten darf – erlauben."
echo "Prüfen: Add-on-Einstellungen → Zielordner eintragen → „Prüfen“."
