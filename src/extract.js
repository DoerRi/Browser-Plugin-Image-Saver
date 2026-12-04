/*
 * Content-Script: läuft in der Seite, sammelt Bilder samt möglichen
 * Hochauflösungs-URLs und liefert eine bereinigte HTML-Kopie zurück, in der
 * die Bild-Verweise durch Platzhalter __IAS_<n>__ ersetzt sind.
 * Der Background-Teil lädt die Bilder und setzt die lokalen Dateinamen ein.
 *
 * Voraussetzung: src/upgrade.js wurde vorher injiziert, globalThis.__IAS_OPTIONS ist gesetzt.
 */
(function () {
  'use strict';

  const U = globalThis.IAS_UPGRADE;
  const opts = globalThis.__IAS_OPTIONS || {};
  const customRules = U.parseCustomRules(opts.customRules);
  const excludes = String(opts.excludePatterns || '').split(/\r?\n/)
    .map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))
    .map((l) => { try { return new RegExp(l, 'i'); } catch (e) { return null; } })
    .filter(Boolean);
  const isExcluded = (u) => /^data:/i.test(u) || excludes.some((re) => re.test(u));
  const MAX_CANDIDATES = 10;
  const MAX_IMAGES = 200;

  const doc = document;
  const baseURI = doc.baseURI;
  const abs = (u, base) => {
    try { return new URL(u, base || baseURI).href.split('#')[0]; } catch (e) { return null; }
  };

  // ---------------------------------------------------------------- Registry
  const images = [];        // {key, candidates, extra}
  const byKey = new Map();  // key -> index

  function token(i) { return '__IAS_' + i + '__'; }

  function register(sources, fallback, extra) {
    sources = Array.from(new Set(sources.filter(Boolean)));
    if (!sources.length) return -1;
    if (isExcluded(sources[0]) || (fallback && isExcluded(fallback))) return -1;
    const key = U.candidatesFor(sources[0], customRules)[0];
    const cands = [];
    for (const s of sources) {
      for (const c of U.candidatesFor(s, customRules)) if (!cands.includes(c)) cands.push(c);
    }
    let list = cands.slice(0, MAX_CANDIDATES);
    if (fallback && !list.includes(fallback)) {
      if (list.length < MAX_CANDIDATES) list.push(fallback);
      else list[list.length - 1] = fallback;
    }

    if (byKey.has(key)) {
      const img = images[byKey.get(key)];
      for (const c of list) if (!img.candidates.includes(c) && img.candidates.length < MAX_CANDIDATES + 4) img.candidates.push(c);
      if (!extra) img.extra = false;
      return byKey.get(key);
    }
    if (images.length >= MAX_IMAGES) return -1;
    images.push({ key, candidates: list, fallback: fallback || sources[sources.length - 1], extra: !!extra });
    byKey.set(key, images.length - 1);
    return images.length - 1;
  }

  // size = größte bekannte Kantenlänge (natürlich oder dargestellt)
  function eligible(top, size, hasExtraSource) {
    if (/^data:/i.test(top)) return size >= opts.minSize;
    const up = U.isUpgradeable(top, customRules);
    if (size >= opts.minSize) return true;
    if (size >= 48 && up) return true;
    if (size === 0 && (up || hasExtraSource)) return true; // z. B. noch nicht geladenes Lazy-Image
    return false;
  }

  // ---------------------------------------------------------------- CSS-Helfer
  function absolutizeCss(css, base) {
    return css.replace(/url\(\s*(['"]?)(?!data:|#|https?:|\/\/)([^'")]+?)\1\s*\)/gi, (m, q, u) => {
      const a = abs(u, base);
      return a ? 'url("' + a + '")' : m;
    }).replace(/url\(\s*(['"]?)\/\/([^'")]+?)\1\s*\)/gi, (m, q, u) => 'url("' + location.protocol + '//' + u + '")');
  }

  function sheetText(sheet, depth) {
    const base = sheet.href || baseURI;
    let out = '';
    for (const rule of sheet.cssRules) { // wirft bei Cross-Origin ohne CORS
      if (rule.type === 3 && rule.styleSheet && (depth || 0) < 4) {
        out += sheetText(rule.styleSheet, (depth || 0) + 1) + '\n';
      } else {
        out += absolutizeCss(rule.cssText, base) + '\n';
      }
    }
    return out;
  }

  // ---------------------------------------------------------------- Klon der Seite
  const cloneDoc = doc.cloneNode(true);
  const live = Array.from(doc.documentElement.querySelectorAll('*'));
  const cl = Array.from(cloneDoc.documentElement.querySelectorAll('*'));
  if (live.length !== cl.length) throw new Error('DOM-Klon stimmt nicht mit der Seite überein');

  const URL_ATTRS = {
    a: ['href'], area: ['href'], link: ['href'], form: ['action'], iframe: ['src'],
    video: ['src', 'poster'], audio: ['src'], source: ['src'], embed: ['src'],
    object: ['data'], track: ['src'],
  };
  const LAZY_ATTR_NAME = /src|img|image|zoom|large|full|orig|hires|high|big|photo|url|lazy/i;

  function elementSize(el) {
    const r = el.getBoundingClientRect();
    return Math.max(el.naturalWidth || 0, el.naturalHeight || 0, r.width || 0, r.height || 0);
  }

  function handleImg(el, c) {
    const top = [];       // Quellen, höchste Priorität zuerst
    const used = [];      // data-Attribute, die wir ersetzen

    const a = el.closest('a[href]');
    if (a) {
      const h = abs(a.getAttribute('href'));
      if (h && U.looksLikeImage(h)) top.push(h);
    }
    for (const attr of Array.from(el.attributes)) {
      const n = attr.name.toLowerCase();
      if (n === 'src' || n === 'srcset' || n === 'sizes' || !LAZY_ATTR_NAME.test(n) || !attr.value) continue;
      if (/srcset/.test(n)) {
        const big = U.largestFromSrcset(attr.value);
        const u = big && abs(big);
        if (u && U.looksLikeImage(u)) { top.push(u); used.push(n); }
      } else if (!/\s/.test(attr.value.trim())) {
        const u = abs(attr.value.trim());
        if (u && U.looksLikeImage(u)) { top.push(u); used.push(n); }
      }
    }
    const pic = el.parentElement && el.parentElement.localName === 'picture' ? el.parentElement : null;
    const srcsets = [];
    if (pic) for (const s of pic.querySelectorAll('source[srcset]')) srcsets.push(s.getAttribute('srcset'));
    if (el.getAttribute('srcset')) srcsets.push(el.getAttribute('srcset'));
    for (const s of srcsets) {
      const big = U.largestFromSrcset(s);
      const u = big && abs(big);
      if (u) top.push(u);
    }

    let shown = el.currentSrc ? abs(el.currentSrc) : null;
    const attrSrc = el.getAttribute('src') ? abs(el.getAttribute('src')) : null;
    const plain = [shown, attrSrc].filter((u) => u && !(/^data:/i.test(u) && u.length < 1500));

    const sources = top.concat(plain);
    if (!sources.length) return;
    const size = elementSize(el);
    const fallback = plain.length ? plain[0] : sources[sources.length - 1];
    const idx = eligible(sources[0], size, top.length > 0) ? register(sources, fallback, false) : -1;

    if (idx === -1) { // nicht gespeichert: wenigstens die Quelle absolut machen
      if (fallback) c.setAttribute('src', fallback);
      c.removeAttribute('srcset');
      return;
    }
    c.setAttribute('src', token(idx));
    // Link um das Vorschaubild zeigt offline ebenfalls auf die lokale Datei
    const cAnchor = c.closest('a[href]');
    if (a && cAnchor && top[0] === abs(a.getAttribute('href'))) cAnchor.setAttribute('href', token(idx));
    c.removeAttribute('srcset');
    c.removeAttribute('sizes');
    for (const n of used) c.removeAttribute(n);
    if (pic) {
      const cPic = c.parentElement;
      if (cPic) for (const s of Array.from(cPic.querySelectorAll('source'))) s.remove();
    }
  }

  function handleBackground(el, c, value) {
    const size = (() => { const r = el.getBoundingClientRect(); return Math.max(r.width, r.height); })();
    let changed = false;
    const next = value.replace(/url\((["']?)(.*?)\1\)/g, (m, q, u) => {
      const full = abs(u);
      if (!full || !U.looksLikeImage(full)) return m;
      if (!eligible(full, size, false)) return 'url("' + full + '")';
      const idx = register([full], full, false);
      if (idx === -1) return 'url("' + full + '")';
      changed = true;
      return 'url(' + token(idx) + ')';
    });
    if (changed) c.style.setProperty('background-image', next, 'important');
  }

  for (let i = 0; i < live.length; i++) {
    const el = live[i];
    const c = cl[i];
    const tag = el.localName;

    if (tag === 'script') { if (opts.removeScripts) c.remove(); continue; }
    if (tag === 'base') { c.remove(); continue; }
    if (tag === 'meta') {
      const he = (el.getAttribute('http-equiv') || '').toLowerCase();
      if (he === 'content-security-policy' || he === 'refresh' || el.hasAttribute('charset') || he === 'content-type') c.remove();
      continue;
    }
    if (tag === 'link') {
      const rel = (el.getAttribute('rel') || '').toLowerCase();
      if (/\b(preload|prefetch|modulepreload|dns-prefetch|preconnect|prerender)\b/.test(rel)) { c.remove(); continue; }
      if (/\bstylesheet\b/.test(rel) && !/\balternate\b/.test(rel)) {
        if (opts.inlineCss && el.sheet) {
          try {
            const st = cloneDoc.createElement('style');
            st.setAttribute('data-ias-href', el.href);
            if (el.media) st.setAttribute('media', el.media);
            st.textContent = sheetText(el.sheet);
            c.replaceWith(st);
            continue;
          } catch (e) { /* Cross-Origin-CSS: bleibt als absoluter Link */ }
        }
        c.setAttribute('href', el.href);
        continue;
      }
    }
    if (tag === 'style') {
      let text = el.textContent || '';
      if (text.trim()) text = absolutizeCss(text, baseURI);
      else if (el.sheet) { try { text = sheetText(el.sheet); } catch (e) { /* ignorieren */ } }
      c.textContent = text;
      continue;
    }

    if (tag === 'img') {
      handleImg(el, c);
    } else if (URL_ATTRS[tag]) {
      for (const attr of URL_ATTRS[tag]) {
        const raw = el.getAttribute(attr);
        if (!raw || raw.startsWith('#') || /^(?:javascript|data|blob|mailto|tel):/i.test(raw)) continue;
        const val = el[attr];
        if (typeof val === 'string' && val) c.setAttribute(attr, val);
      }
    }

    if (opts.saveBackgrounds) {
      const bg = getComputedStyle(el).backgroundImage;
      if (bg && bg !== 'none' && bg.includes('url(')) handleBackground(el, c, bg);
    }
  }

  // ---------------------------------------------------------------- Zusatzbilder (Meta, JSON-LD)
  if (opts.saveExtraImages) {
    const metaSel = 'meta[property="og:image"],meta[property="og:image:url"],meta[property="og:image:secure_url"],' +
      'meta[name="twitter:image"],meta[name="twitter:image:src"],link[rel="image_src"]';
    for (const m of doc.querySelectorAll(metaSel)) {
      const u = abs(m.getAttribute('content') || m.getAttribute('href') || '');
      if (u) register([u], u, true);
    }
    const walk = (node, depth) => {
      if (!node || depth > 8) return;
      if (Array.isArray(node)) { node.forEach((n) => walk(n, depth + 1)); return; }
      if (typeof node !== 'object') return;
      for (const [k, v] of Object.entries(node)) {
        if (k === 'image' || k === 'contentUrl' || k === 'thumbnailUrl') {
          const vals = Array.isArray(v) ? v : [v];
          for (const x of vals) {
            const s = typeof x === 'string' ? x : x && (x.url || x.contentUrl);
            const u = typeof s === 'string' ? abs(s) : null;
            if (u && U.looksLikeImage(u)) register([u], u, true);
          }
        }
        if (v && typeof v === 'object') walk(v, depth + 1);
      }
    };
    for (const s of doc.querySelectorAll('script[type="application/ld+json"]')) {
      try { walk(JSON.parse(s.textContent), 0); } catch (e) { /* kaputtes JSON-LD */ }
    }
  }

  // ---------------------------------------------------------------- Ausgabe
  const head = cloneDoc.head || cloneDoc.documentElement.insertBefore(cloneDoc.createElement('head'), cloneDoc.documentElement.firstChild);
  const charset = cloneDoc.createElement('meta');
  charset.setAttribute('charset', 'utf-8');
  head.insertBefore(charset, head.firstChild);

  const doctype = doc.doctype ? new XMLSerializer().serializeToString(doc.doctype) : '<!DOCTYPE html>';
  const savedAt = new Date().toISOString();
  const html = doctype + '\n<!-- saved from url=(' + location.href.length + ')' + location.href +
    ' on ' + savedAt + ' by Image Saver -->\n' + cloneDoc.documentElement.outerHTML;

  return {
    url: location.href,
    title: doc.title || '',
    savedAt,
    html,
    images,
  };
})();
