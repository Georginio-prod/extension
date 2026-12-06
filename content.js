// Meet Traducteur EN → FR — script injecté dans Google Meet.
// 1. repère la zone des sous-titres de Meet,
// 2. lit chaque bloc (intervenant + texte anglais),
// 3. traduit phrase par phrase (traducteur intégré de Chrome, sinon Google Traduction),
// 4. affiche le résultat dans un panneau flottant et garde la transcription.

(() => {
  if (window.__meetTradLoaded) return;
  window.__meetTradLoaded = true;

  // ---------------------------------------------------------------- Réglages
  const DEFAULTS = {
    enabled: true,
    showEnglish: true,
    fontSize: 18,
    hideNative: false,
    autoCaptions: true,
    ignoreSelf: false,
    engine: 'auto', // 'auto' | 'builtin' | 'google'
    saveTranscripts: true,
  };
  let settings = { ...DEFAULTS };
  let paused = false;

  const SELF_NAMES = new Set(['you', 'vous', 'toi', 'moi', 'me']);

  function alive() {
    try {
      return !!chrome.runtime?.id;
    } catch {
      return false;
    }
  }

  // --------------------------------------------------------------- Traduction
  const engine = {
    translator: null,
    state: 'unknown', // unknown | available | downloadable | downloading | unavailable | ready | error
    progress: 0,

    async init() {
      if (!('Translator' in self)) {
        this.state = 'unavailable';
        return;
      }
      try {
        const a = await self.Translator.availability({ sourceLanguage: 'en', targetLanguage: 'fr' });
        this.state = a;
        if (a === 'available') await this.create();
      } catch {
        this.state = 'unavailable';
      }
    },

    // Doit être appelé depuis un clic quand le modèle n'est pas encore téléchargé.
    async create() {
      try {
        this.translator = await self.Translator.create({
          sourceLanguage: 'en',
          targetLanguage: 'fr',
          monitor: (m) => {
            m.addEventListener('downloadprogress', (e) => {
              this.state = 'downloading';
              this.progress = Math.round((e.loaded || 0) * 100);
              ui.refreshStatus();
            });
          },
        });
        this.state = 'ready';
      } catch (err) {
        this.state = 'error';
        console.warn('[Meet Trad] traducteur intégré indisponible :', err);
      }
      ui.refreshStatus();
    },

    label() {
      if (settings.engine === 'google') return 'Google Traduction';
      if (this.translator) return 'Chrome (hors-ligne)';
      if (settings.engine === 'builtin') return 'Chrome (non prêt)';
      return 'Google Traduction';
    },

    async translate(text) {
      if (settings.engine !== 'google' && this.translator) {
        try {
          return await this.translator.translate(text);
        } catch (err) {
          if (settings.engine === 'builtin') throw err;
        }
      }
      if (settings.engine === 'builtin') throw new Error('Traducteur Chrome pas encore activé');
      return viaBackground(text);
    },
  };

  function viaBackground(text) {
    return new Promise((resolve, reject) => {
      if (!alive()) return reject(new Error('Extension rechargée : actualise la page Meet'));
      chrome.runtime.sendMessage({ type: 'translate', text, sl: 'en', tl: 'fr' }, (res) => {
        if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
        if (!res?.ok) return reject(new Error(res?.error || 'échec'));
        resolve(res.text);
      });
    });
  }

  // Cache par phrase : quand un bloc grandit, seules les nouvelles phrases sont traduites.
  const sentenceCache = new Map();
  function translateSentence(s) {
    if (sentenceCache.has(s)) return sentenceCache.get(s);
    const p = engine.translate(s).catch((err) => {
      sentenceCache.delete(s);
      throw err;
    });
    sentenceCache.set(s, p);
    if (sentenceCache.size > 3000) sentenceCache.delete(sentenceCache.keys().next().value);
    return p;
  }

  function splitSentences(text) {
    const m = text.match(/[^.!?…]+(?:[.!?…]+["')\]]*)?\s*/g) || [];
    return m.map((s) => s.trim()).filter(Boolean);
  }

  // --------------------------------------------------------- Lecture de Meet
  // Meet change souvent ses noms de classes : on essaie d'abord des repères stables
  // (role/aria-label), puis des classes connues en secours.
  const REGION_SELECTORS = [
    '[role="region"][aria-label*="aption" i]',
    '[role="region"][aria-label*="ous-titres" i]',
    '[role="region"][aria-label*="ubtítulos" i]',
    '[role="region"][aria-label*="egenda" i]',
    'div[jsname="dsyhDe"]',
    '.a4cQT',
  ];
  const ITEM_CLASSES = '.nMcdL, .TBMuR';
  const SPEAKER_CLASSES = '.NWpY1d, .zs7s8d, .KcIKyf';
  const TEXT_CLASSES = '.ygicle, .iTTPOb, .bh44bd';

  function findRegion() {
    for (const sel of REGION_SELECTORS) {
      const el = document.querySelector(sel);
      if (el && !el.closest('#meet-trad-root')) return el;
    }
    return null;
  }

  function cleanText(t) {
    return (t || '').replace(/\s+/g, ' ').trim();
  }

  function readItem(item) {
    let speaker = cleanText(item.querySelector(SPEAKER_CLASSES)?.innerText);
    if (!speaker) {
      const span = [...item.querySelectorAll('span')].find((s) => {
        const t = cleanText(s.innerText);
        return t && t.length < 60;
      });
      speaker = cleanText(span?.innerText);
    }
    let text = cleanText(item.querySelector(TEXT_CLASSES)?.innerText);
    if (!text) {
      text = cleanText(item.innerText);
      if (speaker && text.startsWith(speaker)) text = text.slice(speaker.length).trim();
    }
    return { el: item, speaker, text };
  }

  function readItems(region) {
    let items = [...region.querySelectorAll(ITEM_CLASSES)];
    if (!items.length) {
      // Repère structurel : chaque bloc contient l'avatar (img) de l'intervenant.
      const set = new Set();
      for (const img of region.querySelectorAll('img')) {
        let node = img;
        while (
          node.parentElement &&
          node.parentElement !== region &&
          node.parentElement.querySelectorAll('img').length === 1
        ) {
          node = node.parentElement;
        }
        set.add(node);
      }
      items = [...set];
    }
    if (!items.length) {
      const t = cleanText(region.innerText);
      return t ? [{ el: region, speaker: '', text: t }] : [];
    }
    return items.map(readItem).filter((it) => it.text);
  }

  // ---------------------------------------------------------- Suivi des blocs
  const tracked = new WeakMap(); // élément Meet -> ligne
  const lines = []; // { id, speaker, en, fr, ver, applied, t, timer, firstPending }
  let lineSeq = 0;

  function newLine(el, speaker, text) {
    const line = { id: ++lineSeq, speaker, en: text, raw: text, fr: '', ver: 0, applied: 0, t: Date.now(), timer: null, firstPending: 0 };
    lines.push(line);
    if (el) tracked.set(el, line);
    ui.addLine(line);
    scheduleTranslate(line);
    return line;
  }

  // Meet coupe parfois le début d'un long bloc : on recolle les morceaux.
  function mergeText(oldText, newText) {
    if (newText.startsWith(oldText.slice(0, 20))) return newText;
    const probe = newText.slice(0, 25);
    const idx = probe.length >= 10 ? oldText.indexOf(probe) : -1;
    if (idx > 0) return oldText.slice(0, idx) + newText;
    return null; // texte sans rapport : nouvelle prise de parole
  }

  function processItems(items) {
    for (const { el, speaker, text } of items) {
      if (settings.ignoreSelf && SELF_NAMES.has(speaker.toLowerCase())) continue;
      const line = tracked.get(el);
      if (!line) {
        newLine(el, speaker, text);
        continue;
      }
      if (text === line.raw) continue; // rien n'a changé depuis le dernier passage
      line.raw = text;
      const merged = line.en.length > 30 ? mergeText(line.en, text) : text;
      if (merged === null) {
        newLine(el, speaker, text);
      } else if (merged !== line.en) {
        line.en = merged;
        if (speaker) line.speaker = speaker;
        scheduleTranslate(line);
        ui.updateLine(line);
      }
    }
  }

  function scheduleTranslate(line) {
    line.ver++;
    const now = Date.now();
    if (!line.firstPending) line.firstPending = now;
    clearTimeout(line.timer);
    // 350 ms après la dernière modification, ou au plus tard 1,2 s après la première.
    const wait = Math.max(0, Math.min(350, 1200 - (now - line.firstPending)));
    line.timer = setTimeout(() => translateLine(line), wait);
  }

  async function translateLine(line) {
    line.firstPending = 0;
    const ver = line.ver;
    const src = line.en;
    try {
      const parts = await Promise.all(splitSentences(src).map(translateSentence));
      if (ver < line.applied) return; // une version plus récente est déjà affichée
      line.applied = ver;
      line.fr = parts.join(' ');
      ui.updateLine(line);
      ui.setError('');
      persist();
    } catch (err) {
      ui.setError(String(err?.message || err));
    }
  }

  // ------------------------------------------------------ Sauvegarde locale
  const session = {
    id: null,
    code: location.pathname.replace(/^\//, '').split('/')[0] || 'reunion',
    startedAt: null,
  };
  let saveTimer = null;

  function persist() {
    if (!settings.saveTranscripts || !alive()) return;
    if (!session.id) {
      session.startedAt = Date.now();
      session.id = `session:${session.code}_${session.startedAt}`;
    }
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      if (!alive()) return;
      const data = {
        id: session.id,
        code: session.code,
        title: document.title.replace(/^Meet\s*[-–]\s*/i, '') || session.code,
        startedAt: session.startedAt,
        updatedAt: Date.now(),
        entries: lines
          .filter((l) => l.en)
          .map((l) => ({ t: l.t, speaker: l.speaker, en: l.en, fr: l.fr })),
      };
      try {
        chrome.storage.local.set({ [session.id]: data });
      } catch {}
    }, 2000);
  }

  // ------------------------------------------------------------ Panneau (UI)
  const ui = (() => {
    const host = document.createElement('div');
    host.id = 'meet-trad-root';
    host.style.cssText = 'position:fixed;z-index:2147483646;left:50%;bottom:110px;transform:translateX(-50%);';
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `
      <style>
        :host { all: initial; }
        * { box-sizing: border-box; font-family: "Google Sans", Roboto, system-ui, sans-serif; }
        .panel {
          width: 560px; height: 260px; min-width: 300px; min-height: 120px;
          max-width: 95vw; max-height: 85vh;
          display: flex; flex-direction: column;
          background: rgba(24, 26, 31, 0.94); color: #f1f3f4;
          border: 1px solid rgba(255,255,255,0.12); border-radius: 14px;
          box-shadow: 0 10px 30px rgba(0,0,0,0.45);
          resize: both; overflow: hidden;
          backdrop-filter: blur(6px);
        }
        .panel.min { height: auto !important; min-height: 0; resize: none; }
        .panel.min .body, .panel.min .foot { display: none; }
        .head {
          display: flex; align-items: center; gap: 8px;
          padding: 8px 10px; cursor: move; user-select: none;
          border-bottom: 1px solid rgba(255,255,255,0.08);
        }
        .dot { width: 9px; height: 9px; border-radius: 50%; background: #9aa0a6; flex: none; }
        .dot.on { background: #34a853; box-shadow: 0 0 0 3px rgba(52,168,83,0.25); }
        .dot.pause { background: #fbbc04; }
        .title { font-size: 13px; font-weight: 600; white-space: nowrap; }
        .status { font-size: 12px; color: #9aa0a6; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        button {
          all: unset; cursor: pointer; font-size: 12px; line-height: 1;
          padding: 5px 7px; border-radius: 6px; color: #e8eaed;
          background: rgba(255,255,255,0.07);
        }
        button:hover { background: rgba(255,255,255,0.16); }
        button.active { background: #8ab4f8; color: #202124; }
        .body { flex: 1; overflow-y: auto; padding: 10px 14px 6px; scroll-behavior: smooth; }
        .empty { color: #9aa0a6; font-size: 14px; line-height: 1.5; }
        .empty b { color: #e8eaed; }
        .line { margin: 0 0 12px; }
        .who { font-size: 12px; font-weight: 600; margin-bottom: 2px; }
        .fr { line-height: 1.35; }
        .fr.pending { color: #bdc1c6; font-style: italic; }
        .en { color: #9aa0a6; line-height: 1.3; margin-top: 2px; }
        .hide-en .en { display: none; }
        .foot {
          display: flex; gap: 8px; align-items: center; padding: 6px 10px;
          border-top: 1px solid rgba(255,255,255,0.08); font-size: 12px; color: #9aa0a6;
        }
        .foot .err { color: #f28b82; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .foot .spacer { flex: 1; }
        .jump { display: none; }
        .jump.show { display: inline-block; }
      </style>
      <div class="panel" part="panel">
        <div class="head">
          <span class="dot"></span>
          <span class="title">EN → FR</span>
          <span class="status"></span>
          <button data-act="en" title="Afficher / masquer l'anglais">EN</button>
          <button data-act="smaller" title="Texte plus petit">A−</button>
          <button data-act="bigger" title="Texte plus grand">A+</button>
          <button data-act="pause" title="Pause / reprise">II</button>
          <button data-act="clear" title="Vider le panneau">⌫</button>
          <button data-act="min" title="Réduire">—</button>
        </div>
        <div class="body">
          <div class="empty">
            En attente des sous-titres…<br>
            Active les sous-titres de Meet avec la touche <b>C</b> (ou le bouton <b>CC</b>)
            et choisis <b>English</b> comme langue des sous-titres.
          </div>
        </div>
        <div class="foot">
          <span class="err"></span>
          <span class="spacer"></span>
          <button data-act="jump" class="jump">↓ Dernières phrases</button>
          <button data-act="offline" style="display:none">Activer la traduction hors-ligne</button>
        </div>
      </div>`;

    const $ = (s) => root.querySelector(s);
    const panel = $('.panel');
    const body = $('.body');
    const statusEl = $('.status');
    const dot = $('.dot');
    const errEl = $('.err');
    const offlineBtn = $('[data-act="offline"]');
    const jumpBtn = $('[data-act="jump"]');
    const nodes = new Map(); // line.id -> {wrap, who, fr, en}
    let regionFound = false;
    let stickToBottom = true;

    const COLORS = ['#8ab4f8', '#81c995', '#fdd663', '#f28b82', '#c58af9', '#78d9ec', '#fcad70', '#ff8bcb'];
    const colorFor = (name) => {
      let h = 0;
      for (const c of name || '?') h = (h * 31 + c.charCodeAt(0)) >>> 0;
      return COLORS[h % COLORS.length];
    };

    function mount() {
      if (!document.body.contains(host)) document.body.appendChild(host);
    }

    function applySettings() {
      body.style.fontSize = `${settings.fontSize}px`;
      root.querySelectorAll('.en').forEach((e) => (e.style.fontSize = `${Math.round(settings.fontSize * 0.72)}px`));
      panel.classList.toggle('hide-en', !settings.showEnglish);
      $('[data-act="en"]').classList.toggle('active', settings.showEnglish);
      host.style.display = settings.enabled ? '' : 'none';
      refreshStatus();
    }

    function refreshStatus() {
      dot.className = 'dot' + (paused ? ' pause' : regionFound ? ' on' : '');
      const where = paused ? 'En pause' : regionFound ? 'À l’écoute' : 'Sous-titres Meet désactivés';
      let eng = engine.label();
      if (engine.state === 'downloading') eng = `Téléchargement du modèle ${engine.progress}%`;
      statusEl.textContent = `${where} · ${eng}`;
      $('[data-act="pause"]').textContent = paused ? '▶' : 'II';
      const canOffline =
        settings.engine !== 'google' && !engine.translator && ['downloadable', 'downloading'].includes(engine.state);
      offlineBtn.style.display = canOffline ? '' : 'none';
    }

    function setRegionFound(v) {
      if (v !== regionFound) {
        regionFound = v;
        refreshStatus();
      }
    }

    function setError(msg) {
      errEl.textContent = msg ? `⚠ ${msg}` : '';
      errEl.title = msg || '';
    }

    function addLine(line) {
      $('.empty')?.remove();
      const wrap = document.createElement('div');
      wrap.className = 'line';
      const who = document.createElement('div');
      who.className = 'who';
      const fr = document.createElement('div');
      fr.className = 'fr pending';
      const en = document.createElement('div');
      en.className = 'en';
      en.style.fontSize = `${Math.round(settings.fontSize * 0.72)}px`;
      wrap.append(who, fr, en);
      body.appendChild(wrap);
      nodes.set(line.id, { wrap, who, fr, en });
      // Limite l'affichage aux 60 dernières lignes (la transcription complète reste sauvegardée).
      while (nodes.size > 60) {
        const [firstId, n] = nodes.entries().next().value;
        n.wrap.remove();
        nodes.delete(firstId);
      }
      updateLine(line);
    }

    function updateLine(line) {
      const n = nodes.get(line.id);
      if (!n) return;
      n.who.textContent = line.speaker || 'Intervenant';
      n.who.style.color = colorFor(line.speaker);
      n.fr.textContent = line.fr || 'traduction…';
      n.fr.classList.toggle('pending', !line.fr);
      n.en.textContent = line.en;
      if (stickToBottom) body.scrollTop = body.scrollHeight;
    }

    function clear() {
      nodes.forEach((n) => n.wrap.remove());
      nodes.clear();
    }

    body.addEventListener('scroll', () => {
      stickToBottom = body.scrollHeight - body.scrollTop - body.clientHeight < 40;
      jumpBtn.classList.toggle('show', !stickToBottom);
    });

    root.addEventListener('click', (e) => {
      const act = e.target.closest('button')?.dataset.act;
      if (!act) return;
      if (act === 'en') saveSetting({ showEnglish: !settings.showEnglish });
      if (act === 'smaller') saveSetting({ fontSize: Math.max(12, settings.fontSize - 2) });
      if (act === 'bigger') saveSetting({ fontSize: Math.min(40, settings.fontSize + 2) });
      if (act === 'pause') {
        paused = !paused;
        refreshStatus();
      }
      if (act === 'clear') clear();
      if (act === 'min') panel.classList.toggle('min');
      if (act === 'jump') {
        stickToBottom = true;
        body.scrollTop = body.scrollHeight;
      }
      if (act === 'offline') engine.create(); // clic = geste utilisateur requis par Chrome
    });

    // Déplacement du panneau par l'en-tête
    const head = $('.head');
    head.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      const r = host.getBoundingClientRect();
      const dx = e.clientX - r.left;
      const dy = e.clientY - r.top;
      head.setPointerCapture(e.pointerId);
      const move = (ev) => {
        const x = Math.min(Math.max(0, ev.clientX - dx), innerWidth - 80);
        const y = Math.min(Math.max(0, ev.clientY - dy), innerHeight - 40);
        host.style.left = `${x}px`;
        host.style.top = `${y}px`;
        host.style.bottom = 'auto';
        host.style.transform = 'none';
      };
      const up = () => {
        head.removeEventListener('pointermove', move);
        head.removeEventListener('pointerup', up);
        try {
          chrome.storage.local.set({ panelPos: { left: host.style.left, top: host.style.top } });
        } catch {}
      };
      head.addEventListener('pointermove', move);
      head.addEventListener('pointerup', up);
    });

    function restorePos(pos) {
      if (!pos?.left) return;
      host.style.left = pos.left;
      host.style.top = pos.top;
      host.style.bottom = 'auto';
      host.style.transform = 'none';
    }

    return { mount, applySettings, refreshStatus, setRegionFound, setError, addLine, updateLine, restorePos };
  })();

  function saveSetting(patch) {
    settings = { ...settings, ...patch };
    ui.applySettings();
    try {
      chrome.storage.sync.set(patch);
    } catch {}
  }

  // ------------------------------------------- Masquer les sous-titres de Meet
  const hideStyle = document.createElement('style');
  hideStyle.textContent =
    '[data-meet-trad-hidden="1"]{opacity:0!important;pointer-events:none!important;}';
  document.documentElement.appendChild(hideStyle);

  // ---------------------------------------------- Activation auto des sous-titres
  let autoClicked = false;
  function tryEnableCaptions() {
    if (autoClicked || !settings.autoCaptions) return;
    const btn = [...document.querySelectorAll('button[aria-label]')].find((b) =>
      /turn on captions|activer les sous-titres|afficher les sous-titres/i.test(b.getAttribute('aria-label'))
    );
    if (btn) {
      autoClicked = true; // une seule fois : si tu les coupes ensuite, on ne les réactive pas
      btn.click();
    }
  }

  // ------------------------------------------------------------ Boucle principale
  let scanQueued = false;
  function scan() {
    scanQueued = false;
    if (!settings.enabled) return;
    const region = findRegion();
    // Le panneau n'apparaît que dans une salle de réunion (ex. /abc-defg-hij), pas sur l'accueil de Meet.
    const inMeeting = /^\/[a-z]{3,4}-[a-z]{4}-[a-z]{3}\b/i.test(location.pathname);
    if (!inMeeting && !region) return;
    ui.mount();
    ui.setRegionFound(!!region);
    if (!region) {
      tryEnableCaptions();
      return;
    }
    region.dataset.meetTradHidden = settings.hideNative ? '1' : '0';
    if (paused) return;
    processItems(readItems(region));
  }

  function queueScan() {
    if (scanQueued) return;
    scanQueued = true;
    setTimeout(scan, 120);
  }

  const observer = new MutationObserver(queueScan);

  async function start() {
    try {
      const [sync, local] = await Promise.all([
        chrome.storage.sync.get(DEFAULTS),
        chrome.storage.local.get('panelPos'),
      ]);
      settings = { ...DEFAULTS, ...sync };
      ui.restorePos(local.panelPos);
    } catch {}

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'sync') return;
      for (const [k, { newValue }] of Object.entries(changes)) settings[k] = newValue;
      ui.applySettings();
      queueScan();
    });

    await engine.init();
    ui.applySettings();
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    setInterval(queueScan, 1500); // filet de sécurité
    scan();
  }

  start();
})();
