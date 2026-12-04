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

init();
