# Image Saver (Firefox)

Ein Klick auf den Toolbar-Button speichert die aktuelle Seite (z. B. eine Kleinanzeigen-Anzeige) als
`page.html` samt allen Bildern in einen festen Ordner – wie beim Zotero-Connector.

## Installation

- **Zum Ausprobieren:** `about:debugging` → „Dieses Firefox“ → „Temporäres Add-on laden…“ → `manifest.json` wählen.
  (Gilt nur bis zum Neustart von Firefox.)
- **Dauerhaft:** Firefox Release lädt nur signierte Add-ons. Entweder das Add-on kostenlos bei addons.mozilla.org
  als „nicht gelistet“ signieren lassen (`npx web-ext sign --channel=unlisted`, braucht AMO-API-Keys),
  oder Firefox Developer Edition / Nightly mit `xpinstall.signatures.required = false` verwenden.

## Was gespeichert wird

```
~/Downloads/ImageSaver/2026-12-04 10.21.12 Titel der Seite/
├── page.html      Seite, Bilder zeigen auf die lokalen Dateien, CSS eingebettet, Scripts entfernt
├── meta.json      URL, Zeitpunkt, pro Bild: Quelle, Auflösung, Größe
└── images/img_001.jpg, img_002.jpg, …
```

**Zielordner:** Firefox-Add-ons dürfen nur unterhalb des Download-Verzeichnisses schreiben. Der Unterordner
(`ImageSaver`) ist in den Add-on-Einstellungen änderbar, auch verschachtelt (`Kleinanzeigen/Fahrraeder`).
Soll es woanders landen: einen Symlink anlegen, z. B. `ln -s /Ziel/Ordner ~/Downloads/ImageSaver`.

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
