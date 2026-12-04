// Gemeinsame Einstellungen (Background + Optionsseite)
(function (root) {
  'use strict';

  const DEFAULTS = {
    targetDir: '',              // Absoluter Zielordner (benötigt den Native-Helper). Leer = Download-Ordner
    askFolder: false,           // Ordner bei jedem Speichern per Datei-Dialog wählen (ein ZIP, kein Helper nötig)
    baseFolder: 'ImageSaver',   // Fallback: Unterordner im Download-Verzeichnis von Firefox
    minSize: 100,               // Mindestkantenlänge (px), damit ein Bild gespeichert wird
    minSavedSize: 700,          // längste Kante (px) nach dem Laden; kleinere Bilder werden verworfen
    saveBackgrounds: true,      // CSS-Hintergrundbilder mitspeichern
    saveExtraImages: true,      // og:image / JSON-LD-Bilder mitspeichern
    inlineCss: true,            // Stylesheets in die HTML-Datei einbetten
    removeScripts: true,        // <script> aus der gespeicherten HTML entfernen
    clearDownloadHistory: true, // Einträge der Einzeldateien aus der Download-Liste entfernen
    notify: true,               // Desktop-Benachrichtigung am Ende
    excludePatterns: [
      '# URLs, die zu diesen regulären Ausdrücken passen, werden nie gespeichert (eine pro Zeile)',
      'maps\\.googleapis\\.com/maps/vt|/tiles?/|mapbox|openstreetmap',
      '/(?:logo|icon|icons|sprite|favicon|avatar|emoji|placeholder|spacer|badge)[^/]*\\.(?:png|webp|svg|jpe?g|gif|avif)',
      '/static/graphics/|/_next/static/media/|/assets/icons?/',
      'gravatar\\.com|doubleclick|googlesyndication|facebook\\.com/tr',
    ].join('\n'),
    customRules: [
      '# Eigene URL-Regeln, eine pro Zeile:  regex => ersetzung',
      '# Beispiel:  /thumbs/(\\d+)/ => /full/$1/',
    ].join('\n'),
  };

  async function load() {
    const stored = await browser.storage.local.get(DEFAULTS);
    return Object.assign({}, DEFAULTS, stored);
  }

  const api = { DEFAULTS, load };
  root.IAS_SETTINGS = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
