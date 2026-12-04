'use strict';

const fields = Object.keys(IAS_SETTINGS.DEFAULTS);
const $ = (id) => document.getElementById(id);

async function init() {
  const s = await IAS_SETTINGS.load();
  for (const k of fields) {
    const el = $(k);
    if (el.type === 'checkbox') el.checked = !!s[k];
    else el.value = s[k];
  }
}

$('save').addEventListener('click', async () => {
  const out = {};
  for (const k of fields) {
    const el = $(k);
    if (el.type === 'checkbox') out[k] = el.checked;
    else if (el.type === 'number') out[k] = Math.max(0, parseInt(el.value, 10) || 0);
    else out[k] = el.value;
  }
  await browser.storage.local.set(out);
  $('status').textContent = 'Gespeichert ✓';
  setTimeout(() => { $('status').textContent = ''; }, 2000);
});

const setStatus = (text, cls) => {
  const el = $('targetStatus');
  el.textContent = text;
  el.className = 'hint ' + (cls || '');
};

$('pick').addEventListener('click', async () => {
  setStatus('Ordnerdialog geöffnet …');
  try {
    const r = await IAS_NATIVE.call({ type: 'pick', initial: $('targetDir').value });
    if (r.cancelled) { setStatus(''); return; }
    $('targetDir').value = r.path;
    setStatus('Ordner übernommen – zum Festhalten unten „Speichern“ klicken.', 'ok');
  } catch (e) {
    setStatus(e.message, 'err');
  }
});

$('check').addEventListener('click', async () => {
  try {
    const ping = await IAS_NATIVE.call({ type: 'ping' });
    const dir = $('targetDir').value.trim();
    if (!dir) { setStatus(`Helper erreichbar (v${ping.version}, ${ping.platform}). Kein Zielordner gesetzt.`, 'ok'); return; }
    const r = await IAS_NATIVE.call({ type: 'check', root: dir });
    setStatus(`OK – Helper v${ping.version} (${ping.platform}) kann nach „${r.resolved}“ schreiben.`, 'ok');
  } catch (e) {
    setStatus(e.message, 'err');
  }
});

init();
