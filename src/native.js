// Kommunikation mit dem Native-Messaging-Helper (native-host/image_saver_host.py).
// Der Helper darf – anders als das Add-on selbst – in beliebige Ordner schreiben.
(function (root) {
  'use strict';

  const HOST = 'image_saver_host';

  function friendly(err) {
    const m = String((err && err.message) || err || '');
    if (/no such native application|not found|Permission denied|access/i.test(m) || /native/i.test(m)) {
      return new Error('Der Helper ist nicht installiert oder nicht erreichbar (' + m + '). ' +
        'Bitte native-host/install.sh (Linux/macOS) bzw. native-host\\install.ps1 (Windows) ausführen.');
    }
    return err instanceof Error ? err : new Error(m);
  }

  // Einzelne Anfrage (Optionsseite: Ping, Pfad prüfen, Ordnerdialog).
  async function call(msg) {
    let reply;
    try {
      reply = await browser.runtime.sendNativeMessage(HOST, Object.assign({ id: 1 }, msg));
    } catch (e) {
      throw friendly(e);
    }
    if (!reply) throw friendly('keine Antwort vom Helper');
    if (!reply.ok) throw new Error(reply.error || 'Unbekannter Fehler im Helper');
    return reply;
  }

  // Dauerhafte Verbindung für viele Dateien (ein Prozess pro Speichervorgang).
  function openSession() {
    const port = browser.runtime.connectNative(HOST);
    const pending = new Map();
    let nextId = 1;
    let dead = null;

    port.onMessage.addListener((reply) => {
      const p = pending.get(reply && reply.id);
      if (!p) return;
      pending.delete(reply.id);
      if (reply.ok) p.resolve(reply);
      else p.reject(new Error(reply.error || 'Unbekannter Fehler im Helper'));
    });
    port.onDisconnect.addListener(() => {
      dead = friendly(port.error || 'Verbindung zum Helper getrennt');
      for (const p of pending.values()) p.reject(dead);
      pending.clear();
    });

    return {
      call(msg) {
        if (dead) return Promise.reject(dead);
        return new Promise((resolve, reject) => {
          const id = nextId++;
          pending.set(id, { resolve, reject });
          try { port.postMessage(Object.assign({ id }, msg)); } catch (e) { pending.delete(id); reject(friendly(e)); }
        });
      },
      close() { try { port.disconnect(); } catch (e) { /* schon zu */ } },
    };
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result).split(',', 2)[1] || '');
      fr.onerror = () => reject(fr.error);
      fr.readAsDataURL(blob);
    });
  }

  root.IAS_NATIVE = { call, openSession, blobToBase64 };
})(typeof globalThis !== 'undefined' ? globalThis : window);
