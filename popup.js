const DEFAULTS = {
  enabled: true,
  showEnglish: true,
  fontSize: 18,
  hideNative: false,
  autoCaptions: true,
  ignoreSelf: false,
  engine: 'auto',
  saveTranscripts: true,
};

const $ = (id) => document.getElementById(id);

async function loadSettings() {
  const s = await chrome.storage.sync.get(DEFAULTS);
  for (const key of Object.keys(DEFAULTS)) {
    const el = $(key);
    if (!el) continue;
    if (el.type === 'checkbox') el.checked = !!s[key];
    else el.value = s[key];
  }
  $('fontSizeVal').textContent = `${s.fontSize}px`;
}

function bindSettings() {
  for (const key of Object.keys(DEFAULTS)) {
    const el = $(key);
    if (!el) continue;
    const evt = el.type === 'range' ? 'input' : 'change';
    el.addEventListener(evt, () => {
      let value = el.type === 'checkbox' ? el.checked : el.value;
      if (el.type === 'range') {
        value = Number(value);
        $('fontSizeVal').textContent = `${value}px`;
      }
      chrome.storage.sync.set({ [key]: value });
    });
  }
}

const fmtDate = (ts) =>
  new Date(ts).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' });
const fmtTime = (ts) => new Date(ts).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

function toText(s) {
  const head = [
    `Réunion : ${s.title}`,
    `Code Meet : ${s.code}`,
    `Date : ${fmtDate(s.startedAt)}`,
    '',
  ];
  const body = s.entries.map(
    (e) => `[${fmtTime(e.t)}] ${e.speaker || 'Intervenant'}\n  FR : ${e.fr || '(non traduit)'}\n  EN : ${e.en}\n`
  );
  return head.concat(body).join('\n');
}

function download(s) {
  const blob = new Blob([toText(s)], { type: 'text/plain;charset=utf-8' });
  const a = document.createElement('a');
  const d = new Date(s.startedAt);
  const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  a.href = URL.createObjectURL(blob);
  a.download = `reunion_${s.code}_${stamp}.txt`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function loadSessions() {
  const all = await chrome.storage.local.get(null);
  const sessions = Object.entries(all)
    .filter(([k]) => k.startsWith('session:'))
    .map(([, v]) => v)
    .sort((a, b) => b.startedAt - a.startedAt);

  const box = $('sessions');
  box.textContent = '';
  if (!sessions.length) {
    box.innerHTML = '<div class="none">Aucune réunion enregistrée pour l’instant.</div>';
    return;
  }
  for (const s of sessions) {
    const row = document.createElement('div');
    row.className = 'session';
    const info = document.createElement('div');
    info.className = 'info';
    const name = document.createElement('div');
    name.className = 'name';
    name.textContent = s.title || s.code;
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = `${fmtDate(s.startedAt)} · ${s.entries.length} répliques`;
    info.append(name, meta);

    const dl = document.createElement('button');
    dl.textContent = 'Télécharger';
    dl.onclick = () => download(s);

    const del = document.createElement('button');
    del.className = 'del';
    del.textContent = 'Suppr.';
    del.title = 'Supprimer cette transcription';
    del.onclick = async () => {
      if (del.dataset.confirm) {
        await chrome.storage.local.remove(s.id);
        loadSessions();
      } else {
        del.dataset.confirm = '1';
        del.textContent = 'Sûr ?';
        setTimeout(() => {
          delete del.dataset.confirm;
          del.textContent = 'Suppr.';
        }, 2500);
      }
    };

    row.append(info, dl, del);
    box.appendChild(row);
  }
}

loadSettings().then(bindSettings);
loadSessions();
