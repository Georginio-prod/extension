// Service worker : traduction de secours via Google Translate (point d'accès public "gtx").
// Utilisé quand le traducteur intégré de Chrome (hors-ligne) n'est pas disponible.

const cache = new Map();
const MAX_CACHE = 2000;

async function translateGtx(text, sl = 'en', tl = 'fr') {
  const key = `${sl}|${tl}|${text}`;
  if (cache.has(key)) return cache.get(key);

  const url =
    'https://translate.googleapis.com/translate_a/single?client=gtx&dt=t' +
    `&sl=${encodeURIComponent(sl)}&tl=${encodeURIComponent(tl)}&q=${encodeURIComponent(text)}`;

  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  const out = (data?.[0] || []).map((part) => part?.[0] || '').join('');

  if (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value);
  cache.set(key, out);
  return out;
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'translate') {
    translateGtx(msg.text, msg.sl, msg.tl)
      .then((text) => sendResponse({ ok: true, text }))
      .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
    return true; // réponse asynchrone
  }
  return false;
});
