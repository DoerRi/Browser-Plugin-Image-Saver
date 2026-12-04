/*
 * Ermittelt für eine Bild-URL mögliche URLs mit höherer Auflösung.
 *
 * candidatesFor(url) liefert eine Liste von Kandidaten (beste Vermutung zuerst,
 * die Original-URL immer zuletzt). Der Background-Teil lädt alle Kandidaten und
 * behält tatsächlich das Bild mit den meisten Pixeln – die Regeln hier müssen
 * also nur plausibel sein, nicht perfekt.
 *
 * Wird sowohl als Content-Script, als Background-Script und in Node (Tests) geladen.
 */
(function (root) {
  'use strict';

  const IMG_EXT = /\.(?:jpe?g|png|gif|webp|avif|bmp|tiff?)(?:$|[?#])/i;

  // Hosts, bei denen Bild-URLs keine Dateiendung haben müssen.
  const KNOWN_IMAGE_HOSTS = [
    /^img\.(?:ebay-)?kleinanzeigen\.de$/i,
    /^img\.classistatic\.de$/i,
    /(?:^|\.)ebayimg\.com$/i,
    /(?:^|\.)media-amazon\.com$/i,
    /(?:^|\.)ssl-images-amazon\.com$/i,
    /(?:^|\.)googleusercontent\.com$/i,
    /(?:^|\.)ggpht\.com$/i,
    /(?:^|\.)cloudinary\.com$/i,
    /(?:^|\.)imgix\.net$/i,
  ];

  // Query-Parameter, die typischerweise die Bildgröße/-qualität begrenzen.
  const SIZE_PARAMS = new Set([
    'w', 'h', 'width', 'height', 'maxwidth', 'maxheight', 'max_width', 'max_height',
    'resize', 'size', 'sz', 'dpr', 'scale', 'q', 'quality',
  ]);

  const RULES = [
    // eBay Kleinanzeigen: ...?rule=$_59.AUTO  ->  größere Regel bzw. ohne Regel
    function kleinanzeigen(u) {
      if (!/^img\.(?:ebay-)?kleinanzeigen\.de$/i.test(u.hostname)) return null;
      const base = u.origin + u.pathname;
      // $_57 = 1600 px, $_59 = 960 px (geprüft); ohne rule antwortet der Server mit 400.
      return [base + '?rule=$_57.AUTO', base + '?rule=$_59.AUTO'];
    },

    // mobile.de (classistatic): ?rule=mo-160 / mo-640 / mo-1600.jpg -> ?rule=mo-1600 (größte Stufe, geprüft)
    function classistatic(u) {
      if (!/^img\.classistatic\.de$/i.test(u.hostname) || !/[?&]rule=mo-/.test(u.search)) return null;
      return [u.origin + u.pathname + '?rule=mo-1600'];
    },

    // eBay: .../s-l64.jpg -> s-l1600.jpg ; altes Schema $_35.JPG -> $_57.JPG
    function ebay(u) {
      if (!/(?:^|\.)ebayimg\.com$/i.test(u.hostname)) return null;
      const out = [];
      let p = u.pathname.replace(/^\/thumbs(?=\/)/, '');
      if (/\/s-l\d+(?=\.)/i.test(p)) {
        out.push(u.origin + p.replace(/\/s-l\d+(?=\.)/i, '/s-l1600'));
        out.push(u.origin + p.replace(/\/s-l\d+(?=\.)/i, '/s-l1200'));
      }
      if (/\$_\d+\./.test(p)) {
        out.push(u.origin + p.replace(/\$_\d+\./, '$_57.'));
        out.push(u.origin + p.replace(/\$_\d+\./, '$_10.'));
      }
      if (p !== u.pathname) out.push(u.origin + p);
      return out;
    },

    // Amazon: ...._AC_SX300_.jpg -> ....jpg
    function amazon(u) {
      if (!/(?:media-amazon|ssl-images-amazon)\.com$/i.test(u.hostname)) return null;
      const p = u.pathname.replace(/\._[A-Za-z0-9,_\-]+_(?=\.[A-Za-z0-9]+$)/, '');
      return p !== u.pathname ? [u.origin + p] : null;
    },

    // Google User Content: ...=s100-c  ->  =s0 (Original)
    function google(u) {
      if (!/(?:googleusercontent|ggpht)\.com$/i.test(u.hostname)) return null;
      const href = u.origin + u.pathname;
      if (/=[swh]\d+[^/]*$/i.test(href)) return [href.replace(/=[swh]\d+[^/]*$/i, '=s0')];
      return null;
    },

    // Cloudinary: /upload/w_200,h_100,c_fill/ -> /upload/
    function cloudinary(u) {
      if (!/\/upload\/(?:[a-z]{1,3}_[^/,]+,?)+\//.test(u.pathname)) return null;
      return [u.origin + u.pathname.replace(/\/upload\/(?:[a-z]{1,3}_[^/,]+,?)+\//, '/upload/')];
    },

    // Shopify: name_100x100.jpg / name_small.jpg -> name.jpg
    function shopify(u) {
      if (!/cdn\.shopify\.com$|\/cdn\/shop\//i.test(u.hostname + u.pathname)) return null;
      const p = u.pathname.replace(
        /_(?:\d*x\d*|pico|icon|thumb|small|compact|medium|large|grande)(?:@\dx)?(?=\.[A-Za-z0-9]+$)/i, '');
      return p !== u.pathname ? [u.origin + p] : null;
    },

    // WordPress & Co.: name-150x150.jpg -> name.jpg ; name-scaled.jpg bleibt
    function wordpress(u) {
      const p = u.pathname.replace(/-\d{2,4}x\d{2,4}(?=\.[A-Za-z0-9]+$)/, '');
      return p !== u.pathname ? [u.origin + p] : null;
    },

    // Typische Thumbnail-Muster im Pfad / Dateinamen
    function genericTokens(u) {
      const out = [];
      const p1 = u.pathname.replace(/\/(?:thumbs?|thumbnails?|small|tiny|preview)\//i, '/');
      if (p1 !== u.pathname) out.push(u.origin + p1 + u.search);
      const p2 = u.pathname.replace(/[_\-.](?:thumb|thumbnail|small|tn|mini|preview|klein)(?=\.[A-Za-z0-9]+$)/i, '');
      if (p2 !== u.pathname) out.push(u.origin + p2 + u.search);
      return out;
    },

    // Größen-Parameter in der Query entfernen (?w=200&h=200 ...)
    function queryParams(u) {
      if (!u.search) return null;
      let changed = false;
      const kept = [];
      for (const [k, v] of u.searchParams) {
        if (SIZE_PARAMS.has(k.toLowerCase())) changed = true;
        else kept.push(encodeURIComponent(k) + '=' + encodeURIComponent(v));
      }
      if (!changed) return null;
      return [u.origin + u.pathname + (kept.length ? '?' + kept.join('&') : '')];
    },
  ];

  function stripHash(s) {
    const i = s.indexOf('#');
    return i === -1 ? s : s.slice(0, i);
  }

  function parseCustomRules(text) {
    const rules = [];
    for (const line of String(text || '').split(/\r?\n/)) {
      const t = line.trim();
      if (!t || t.startsWith('#')) continue;
      const idx = t.indexOf('=>');
      if (idx === -1) continue;
      const pattern = t.slice(0, idx).trim();
      const replacement = t.slice(idx + 2).trim();
      try {
        rules.push({ re: new RegExp(pattern, 'i'), replacement });
      } catch (e) { /* ungültiger Regex -> ignorieren */ }
    }
    return rules;
  }

  function candidatesFor(raw, customRules) {
    const original = stripHash(raw);
    let u;
    try { u = new URL(original); } catch (e) { return [original]; }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return [original];

    const out = [];
    for (const rule of RULES) {
      try {
        const r = rule(u);
        if (r) out.push(...r);
      } catch (e) { /* Regel kaputt -> überspringen */ }
    }
    for (const cr of customRules || []) {
      const next = original.replace(cr.re, cr.replacement);
      if (next !== original) out.unshift(next); // eigene Regeln haben Vorrang
    }
    out.push(original);
    return Array.from(new Set(out));
  }

  function looksLikeImage(url) {
    if (!url) return false;
    if (/^data:image\//i.test(url)) return true;
    let u;
    try { u = new URL(url); } catch (e) { return false; }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    return IMG_EXT.test(u.pathname + u.search) || KNOWN_IMAGE_HOSTS.some((re) => re.test(u.hostname));
  }

  function isUpgradeable(url, customRules) {
    return candidatesFor(url, customRules)[0] !== stripHash(url);
  }

  // srcset -> [{url, w, x}]
  function parseSrcset(str) {
    const out = [];
    for (const part of String(str || '').split(/,\s+|(?<=\s[\d.]+[wx]),/)) {
      const t = part.trim();
      if (!t) continue;
      const m = /^(\S+)(?:\s+([\d.]+)([wx]))?$/.exec(t);
      if (!m) continue;
      out.push({ url: m[1], w: m[3] === 'w' ? parseFloat(m[2]) : 0, x: m[3] === 'x' ? parseFloat(m[2]) : 1 });
    }
    return out;
  }

  function largestFromSrcset(str) {
    const list = parseSrcset(str);
    if (!list.length) return null;
    list.sort((a, b) => (b.w - a.w) || (b.x - a.x));
    return list[0].url;
  }

  const api = { candidatesFor, looksLikeImage, isUpgradeable, parseCustomRules, parseSrcset, largestFromSrcset };
  root.IAS_UPGRADE = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
