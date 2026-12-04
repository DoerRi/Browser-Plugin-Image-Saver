'use strict';

const FETCH_TIMEOUT_MS = 30000;
const IMAGE_CONCURRENCY = 3;
const DOWNLOAD_CONCURRENCY = 4;

let queue = Promise.resolve();
let currentReferer = null;

// ------------------------------------------------------------------ Referer
// Viele Bild-Server prüfen den Referer (Hotlink-Schutz). Anfragen, die vom
// Add-on selbst kommen (tabId -1), bekommen die Seiten-URL als Referer.
browser.webRequest.onBeforeSendHeaders.addListener(
  (details) => {
    if (!currentReferer || details.tabId !== -1) return undefined;
    const headers = details.requestHeaders.filter((h) => h.name.toLowerCase() !== 'referer');
    headers.push({ name: 'Referer', value: currentReferer });
    return { requestHeaders: headers };
  },
  { urls: ['http://*/*', 'https://*/*'] },
  ['blocking', 'requestHeaders']
);

// ------------------------------------------------------------------ Klick
browser.browserAction.onClicked.addListener((tab) => {
  queue = queue.then(() => saveTab(tab)).catch((e) => console.error(e));
});

async function badge(tabId, text, color) {
  try {
    await browser.browserAction.setBadgeText({ text, tabId });
    if (color) await browser.browserAction.setBadgeBackgroundColor({ color, tabId });
  } catch (e) { /* Tab evtl. schon zu */ }
}

async function notify(settings, title, message) {
  if (!settings.notify) return;
  try {
    await browser.notifications.create({
      type: 'basic',
      iconUrl: browser.runtime.getURL('icons/icon-96.png'),
      title,
      message,
    });
  } catch (e) { /* ignorieren */ }
}

async function saveTab(tab) {
  const settings = await IAS_SETTINGS.load();
  await badge(tab.id, '…', '#2f6fed');
  try {
    const result = await savePage(tab, settings);
    if (result.cancelled) { await badge(tab.id, ''); return; }
    await badge(tab.id, '✓', '#1a9d4a');
    await notify(
      settings,
      'Seite gespeichert',
      `${result.saved} Bilder${result.failed ? `, ${result.failed} fehlgeschlagen` : ''}${result.skipped ? `, ${result.skipped} zu klein/Icons übersprungen` : ''}\n${result.folder}`
    );
  } catch (e) {
    console.error(e);
    await badge(tab.id, '!', '#d93025');
    await notify(settings, 'Speichern fehlgeschlagen', String(e && e.message ? e.message : e));
  } finally {
    currentReferer = null;
    setTimeout(() => badge(tab.id, ''), 4000);
  }
}

// ------------------------------------------------------------------ Hauptablauf
async function savePage(tab, settings) {
  const opts = {
    minSize: Number(settings.minSize) || 0,
    excludePatterns: settings.excludePatterns,
    saveBackgrounds: settings.saveBackgrounds,
    saveExtraImages: settings.saveExtraImages,
    inlineCss: settings.inlineCss,
    removeScripts: settings.removeScripts,
    customRules: settings.customRules,
  };

  await browser.tabs.executeScript(tab.id, { file: 'src/upgrade.js' });
  await browser.tabs.executeScript(tab.id, { code: 'globalThis.__IAS_OPTIONS = ' + JSON.stringify(opts) + ';' });
  const injected = await browser.tabs.executeScript(tab.id, { file: 'src/extract.js' });
  const page = injected && injected[0];
  if (!page || !page.html) throw new Error('Die Seite konnte nicht gelesen werden.');

  currentReferer = page.url;

  // Zielordner: absoluter Pfad über den Native-Helper, sonst Unterordner im Download-Verzeichnis
  const folderName = `${stamp(new Date())} ${safeName(page.title || hostOf(page.url), 70)}`;
  const targetDir = (settings.targetDir || '').trim();
  const zipMode = !targetDir && !!settings.askFolder;
  const session = targetDir ? IAS_NATIVE.openSession() : null;

  try {
    let folder;
    let writeFile; // f = {rel, blob}
    if (session) {
      // legt den Ordner an (bei Namenskollision mit Zusatz „ (2)“) und prüft so gleich, ob der Helper läuft
      const prepared = await session.call({ type: 'prepare', root: targetDir, folder: folderName });
      folder = prepared.folder;
      writeFile = async (f) => {
        const data = await IAS_NATIVE.blobToBase64(f.blob);
        await session.call({ type: 'write', root: targetDir, path: `${folder}/${f.rel}`, data });
        return true;
      };
    } else if (zipMode) {
      folder = folderName;
      writeFile = null; // alles wird am Ende in ein ZIP gepackt
    } else {
      const base = (settings.baseFolder || '').split(/[\\/]+/).filter((s) => s.trim()).map((s) => safeName(s, 60));
      folder = base.concat(folderName).join('/');
      writeFile = (f) => saveBlob(f.blob, `${folder}/${f.rel}`, settings);
    }

    // Bilder laden (jeweils die größte Variante wählen)
    const resolved = await pool(page.images, IMAGE_CONCURRENCY, resolveImage);

    const files = [];     // {rel, blob}
    const meta = [];
    const replacements = new Map(); // index -> relativer Pfad
    let n = 0;
    const usedUrls = new Map();     // finale URL -> Pfad (Dubletten zusammenführen)
    const failed = [];
    let skipped = 0;
    const minSaved = Number(settings.minSavedSize) || 0;

    for (let i = 0; i < resolved.length; i++) {
      const r = resolved[i];
      const src = page.images[i];
      if (!r) { failed.push(src.fallback); continue; }
      // Icons/Grafiken/zu kleine Bilder verwerfen; das HTML zeigt dann weiter auf die Online-Quelle
      if (/svg/i.test(r.blob.type) || Math.max(r.w, r.h) < minSaved) { skipped++; continue; }
      if (usedUrls.has(r.url)) { replacements.set(i, usedUrls.get(r.url)); continue; }
      n++;
      const ext = await sniffExt(r.blob, r.url);
      const rel = `images/img_${String(n).padStart(3, '0')}.${ext}`;
      usedUrls.set(r.url, rel);
      replacements.set(i, rel);
      files.push({ rel, blob: r.blob });
      meta.push({
        file: rel, source: r.url, width: r.w, height: r.h, bytes: r.blob.size,
        extra: src.extra, triedCandidates: src.candidates.length,
      });
    }

    // Platzhalter im HTML ersetzen; nicht ladbare Bilder zeigen weiter auf die Quelle.
    let html = page.html;
    for (let i = 0; i < page.images.length; i++) {
      const rel = replacements.get(i) || page.images[i].fallback;
      html = html.split(`__IAS_${i}__`).join(rel);
    }

    files.push({ rel: 'page.html', blob: new Blob([html], { type: 'text/html;charset=utf-8' }) });
    const metaJson = {
      url: page.url, title: page.title, savedAt: page.savedAt,
      images: meta, failed, skippedSmallOrIcons: skipped,
    };
    files.push({ rel: 'meta.json', blob: new Blob([JSON.stringify(metaJson, null, 2)], { type: 'application/json' }) });

    if (zipMode) {
      // Ein ZIP, dessen Speicherort man im Datei-Dialog des Systems frei wählt
      const zip = await IAS_ZIP.make(files.map((f) => ({ path: `${folderName}/${f.rel}`, blob: f.blob })), new Date());
      const savedAs = await saveWithDialog(zip, `${folderName}.zip`);
      if (!savedAs) return { cancelled: true };
      return { saved: meta.length, failed: failed.length, skipped, folder: savedAs };
    }

    const ok = await pool(files, DOWNLOAD_CONCURRENCY, writeFile);
    if (ok.some((x) => !x)) throw new Error('Mindestens eine Datei konnte nicht geschrieben werden.');

    return { saved: meta.length, failed: failed.length, skipped, folder: session ? `${targetDir} → ${folder}` : folder };
  } finally {
    if (session) session.close();
  }
}

// ------------------------------------------------------------------ Bilder laden
async function resolveImage(img) {
  const results = await Promise.all(img.candidates.map(fetchCandidate));
  let best = null;
  for (const r of results) {
    if (!r) continue;
    if (!best || r.area > best.area || (r.area === best.area && r.blob.size > best.blob.size * 1.25)) best = r;
  }
  return best;
}

async function fetchCandidate(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const resp = await fetch(url, { credentials: 'include', signal: ctrl.signal });
    if (!resp.ok) return null;
    const blob = await resp.blob();
    if (!blob.size) return null;
    const dim = await measure(blob);
    const isImageType = /^image\//i.test(blob.type);
    if (!dim.area && !isImageType) return null; // z. B. HTML-Fehlerseite
    return { url, blob, area: dim.area, w: dim.w, h: dim.h };
  } catch (e) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function measure(blob) {
  return new Promise((resolve) => {
    const objUrl = URL.createObjectURL(blob);
    const im = new Image();
    let finished = false;
    const done = (w, h) => {
      if (finished) return;
      finished = true;
      URL.revokeObjectURL(objUrl);
      resolve({ area: w && h ? w * h : (w || h ? 1 : 0), w, h });
    };
    im.onload = () => done(im.naturalWidth, im.naturalHeight);
    im.onerror = () => done(0, 0);
    setTimeout(() => done(0, 0), 15000);
    im.src = objUrl;
  });
}

async function sniffExt(blob, url) {
  const map = {
    'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/gif': 'gif',
    'image/webp': 'webp', 'image/avif': 'avif', 'image/svg+xml': 'svg', 'image/bmp': 'bmp',
    'image/x-icon': 'ico', 'image/vnd.microsoft.icon': 'ico', 'image/tiff': 'tif',
  };
  const t = (blob.type || '').toLowerCase().split(';')[0];
  if (map[t]) return map[t];
  const b = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
  if (b[0] === 0xff && b[1] === 0xd8) return 'jpg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'gif';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[8] === 0x57 && b[9] === 0x45) return 'webp';
  const m = /\.([a-z0-9]{2,4})(?:$|[?#])/i.exec(url);
  return m ? m[1].toLowerCase() : 'jpg';
}

// ------------------------------------------------------------------ Speichern
async function saveBlob(blob, filename, settings) {
  const objUrl = URL.createObjectURL(blob);
  try {
    const id = await browser.downloads.download({
      url: objUrl, filename, conflictAction: 'uniquify', saveAs: false,
    });
    const complete = await waitForDownload(id);
    if (complete && settings.clearDownloadHistory) {
      try { await browser.downloads.erase({ id }); } catch (e) { /* ignorieren */ }
    }
    return complete;
  } catch (e) {
    console.error('Download fehlgeschlagen', filename, e);
    return false;
  } finally {
    URL.revokeObjectURL(objUrl);
  }
}

// Öffnet den Datei-Dialog des Systems; Rückgabe: gewählter Pfad, oder null bei Abbruch.
async function saveWithDialog(blob, filename) {
  const objUrl = URL.createObjectURL(blob);
  try {
    let id;
    try {
      id = await browser.downloads.download({ url: objUrl, filename, saveAs: true, conflictAction: 'uniquify' });
    } catch (e) {
      if (/cancel/i.test(String(e && e.message))) return null;
      throw e;
    }
    const complete = await waitForDownload(id);
    const [item] = await browser.downloads.search({ id });
    if (!complete) {
      if (item && /USER_CANCELED/i.test(item.error || '')) return null;
      throw new Error('Das ZIP konnte nicht gespeichert werden' + (item && item.error ? ` (${item.error})` : '.'));
    }
    return (item && item.filename) || filename;
  } finally {
    URL.revokeObjectURL(objUrl);
  }
}

function waitForDownload(id) {
  return new Promise((resolve) => {
    const cleanup = () => browser.downloads.onChanged.removeListener(onChanged);
    const onChanged = (d) => {
      if (d.id === id && d.state && d.state.current !== 'in_progress') {
        cleanup();
        resolve(d.state.current === 'complete');
      }
    };
    browser.downloads.onChanged.addListener(onChanged);
    browser.downloads.search({ id }).then(([item]) => {
      if (item && item.state !== 'in_progress') {
        cleanup();
        resolve(item.state === 'complete');
      }
    });
  });
}

// ------------------------------------------------------------------ Helfer
async function pool(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

function safeName(s, max) {
  const cleaned = String(s)
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    .trim()
    .replace(/^\.+|\.+$/g, '')
    .trim();
  // reservierte Windows-Namen (CON, NUL, COM1 …) vermeiden
  return !cleaned ? 'Seite' : /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\..*)?$/i.test(cleaned) ? '_' + cleaned : cleaned;
}

function hostOf(url) {
  try { return new URL(url).hostname; } catch (e) { return 'Seite'; }
}

function stamp(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}.${p(d.getSeconds())}`;
}
