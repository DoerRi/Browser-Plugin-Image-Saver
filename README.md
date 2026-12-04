# Image Saver (Firefox)

Ein Klick auf den Toolbar-Button speichert die aktuelle Seite (z. B. eine Kleinanzeigen-Anzeige) als
`page.html` samt allen Bildern in einen festen Ordner – wie beim Zotero-Connector.

## Installation

- **Zum Ausprobieren:** `about:debugging` → „Dieses Firefox“ → „Temporäres Add-on laden…“ → `manifest.json` wählen.
  (Gilt nur bis zum Neustart von Firefox.)
- **Dauerhaft:** Firefox Release lädt nur signierte Add-ons. Entweder das Add-on kostenlos bei addons.mozilla.org
  als „nicht gelistet“ signieren lassen (`npm run sign`, braucht AMO-API-Keys; der Helper-Ordner `native-host/` wird dabei nicht mit eingepackt),
  oder Firefox Developer Edition / Nightly mit `xpinstall.signatures.required = false` verwenden.

## Was gespeichert wird

```
<Zielordner>/2026-12-04 10.21.12 Titel der Seite/
├── page.html      Seite, Bilder zeigen auf die lokalen Dateien, CSS eingebettet, Scripts entfernt
├── meta.json      URL, Zeitpunkt, pro Bild: Quelle, Auflösung, Größe
└── images/img_001.jpg, img_002.jpg, …
```

## Zielordner (beliebiger Pfad, Linux & Windows)

Firefox-Add-ons dürfen von sich aus nur unterhalb des Download-Ordners schreiben. Für einen **beliebigen
absoluten Pfad** (z. B. `/home/name/Anzeigen` oder `D:\Anzeigen`) gibt es den kleinen Helper
[`native-host/image_saver_host.py`](native-host/image_saver_host.py) (nur Python 3, keine weiteren Pakete).
Er wird einmal installiert; danach trägst du den Pfad in den Add-on-Einstellungen ein
(Button „Ordner wählen…“ öffnet einen Ordnerdialog, „Prüfen“ testet die Verbindung).

### Ohne Helper

Es geht auch ohne Helper, mit zwei Alternativen:

- **Ordner per Dialog wählen:** In den Einstellungen „Ordner bei jedem Speichern per Dialog auswählen“ aktivieren (Zielordner-Feld leer lassen).
  Firefox öffnet dann bei jedem Klick den Speichern-Dialog deines Systems, dort wählst du einen beliebigen Ordner.
  Pro Seite entsteht **ein ZIP** (HTML, Bilder, meta.json), das du entpackst – ein ZIP, damit der Dialog nur einmal erscheint.
- **Download-Ordner von Firefox ändern:** Einstellungen → Allgemein → Dateien und Anwendungen → „Dateien speichern in“ auf den
  gewünschten Ordner setzen. Das Add-on legt darin seinen Unterordner an (gilt aber für alle Downloads von Firefox).

**Linux / macOS** (Python 3 muss installiert sein):

```bash
cd native-host
./install.sh            # entfernen: ./install.sh --uninstall
```

**Windows** (Python 3 von python.org, Haken bei „Add python.exe to PATH“):

```
native-host\install.bat       (Doppelklick)
```
oder `powershell -ExecutionPolicy Bypass -File native-host\install.ps1`. Entfernen: `... install.ps1 -Uninstall`.

Danach Firefox neu starten. Beachte:
- Der Ordner `native-host/` muss an seinem Platz bleiben (die Installation verweist darauf). Nach dem Verschieben das Skript erneut ausführen.
- **Snap-Firefox (Ubuntu):** Der Helper läuft über das XDG-Portal. Beim ersten Speichern fragt Ubuntu evtl. per Dialog, ob das Add-on
  den Helper starten darf – erlauben. Flatpak-Firefox wird nicht unterstützt.
- Der Helper nimmt nur Nachrichten von diesem Add-on an (`allowed_extensions`), schreibt ausschließlich in den eingestellten Zielordner und
  weist Pfade mit `..` oder absoluten Pfaden ab.

## Große Bilder statt Vorschaubilder

Für jedes Bild werden mehrere Kandidaten-URLs gesammelt und geladen. **Gespeichert wird die Variante mit den
meisten Pixeln.** Kandidaten stammen aus:

- `srcset` / `<picture>` (größter Eintrag), `data-src`/`data-zoom`/… (Lazy-Loading)
- einem Link um das Bild, der auf eine Bilddatei zeigt
- URL-Regeln für bekannte Muster (`src/upgrade.js`):
  - Kleinanzeigen: `?rule=$_59.AUTO` → `$_57.AUTO` (1600 px statt 960 px, geprüft)
  - eBay: `s-l64.jpg` → `s-l1600.jpg`
  - Amazon `._AC_SX300_`, WordPress `-150x150`, Shopify, Cloudinary, Google, `?w=…&h=…` u. a.
- `og:image` und JSON-LD der Seite

Für Seiten, die nicht erkannt werden, gibt es in den Einstellungen **eigene Regeln** (`regex => ersetzung`, pro Zeile).

## Tipps

- Firefox öffnet bei jedem Download das Download-Panel. Abschalten: `about:config` → `browser.download.alwaysOpenPanel = false`.
- Zu viele Nebenbilder (z. B. „Ähnliche Anzeigen“)? Mindestgröße in den Einstellungen erhöhen.
- Der Button zeigt `…` beim Speichern, danach `✓` bzw. `!`; zusätzlich kommt eine Benachrichtigung.

## Grenzen

- `blob:`-Bilder und Bilder in Iframes/Shadow-DOM werden nicht erfasst.
- Auf `about:`-Seiten und addons.mozilla.org darf Firefox keine Scripts einschleusen – dort geht Speichern nicht.
- Der Regel für eBay (`s-l1600`) konnte ich nicht an einer echten Seite prüfen (eBay blockt Skripte); die Auswahl
  „größtes Bild gewinnt“ fängt falsche Treffer aber ab.
