// Măsura — interfață
import { Store, SECTION_TYPES, PALETTE, colorFor, baseName, uid, newSong, newSetlist, songStats, fmtDuration, clamp } from './store.js';
import { ClickEngine, Player } from './engine.js';
import { PlayView } from './play.js';
import { Broadcaster, newCode } from './share.js';
import * as trupa from './trupa.js';
import { MetroView, makeTapper, tapTime } from './metro.js';

export const APP_VERSION = '1.15.0';
const store = new Store();
const S = store.data.settings;
const engine = new ClickEngine(S.vol);
const app = document.getElementById('app');
let current = null; // view activ (cu destroy opțional)

// ---------- monitor pentru colegi: transmisie ----------
if (!S.share) S.share = { enabled: false, code: '' };
let broadcaster = null;
let shareOnline = false;
function setLinkDot() {
  const d = document.getElementById('linkdot');
  if (!d) return;
  d.hidden = !broadcaster;
  d.className = 'link-dot ' + (shareOnline ? 'on' : 'off');
  d.title = shareOnline ? 'Monitor: transmite' : 'Monitor: fără internet';
}
function updateShare() {
  const want = S.share.enabled && S.share.code;
  if (want && (!broadcaster || broadcaster.code !== S.share.code)) {
    if (broadcaster) broadcaster.close({ type: 'idle' });
    broadcaster = new Broadcaster(S.share.code, ok => { shareOnline = ok; setLinkDot(); if (current && current.onShareStatus) current.onShareStatus(); });
    broadcaster.code = S.share.code;
    broadcaster.send({ type: 'idle', setlist: '' });
  } else if (!want && broadcaster) {
    broadcaster.close({ type: 'idle' });
    broadcaster = null; shareOnline = false;
  }
  setLinkDot();
}
const monitorUrl = code => new URL('monitor.html#' + code, location.href.split('#')[0]).href;

// ---------- Trupa: Măsura trimite piesele (titlu, BPM, structură cu măsuri) ----------
S.trupa = { ...structuredClone(trupa.DEFAULT_TRUPA), ...(S.trupa || {}) };
let trupaBusy = false, trupaPending = [], trupaTimer = null;
async function trupaRun(opts = {}) {
  if (trupaBusy) return null;
  trupaBusy = true; refreshTrupaCard();
  try {
    const r = await trupa.sync(S.trupa, store.data.songs, { ...opts, setlists: store.data.setlists });
    trupaPending = r.pending;
    S.trupa.lastError = r.errors.join(' · ');
    if (!r.errors.length) S.trupa.lastSync = Date.now();
    return r;
  } catch (e) {
    S.trupa.lastError = e.message || String(e);
    return null;
  } finally {
    store.save(); trupaBusy = false; refreshTrupaCard();
  }
}
// sincronizare automată: niciodată pe ecranul de scenă, doar cu internet
function trupaSchedule(ms = 4000) {
  if (!S.trupa.enabled) return;
  clearTimeout(trupaTimer);
  trupaTimer = setTimeout(() => {
    if (location.hash.startsWith('#/scena') || (current && current.busy) || navigator.onLine === false) return;
    trupaRun({ auto: true });
  }, ms);
}
function refreshTrupaCard() { if (current && current.onTrupa) current.onTrupa(); }
{ // orice salvare/ștergere de piesă sau de concert programează o sincronizare (ordinea din concert ajunge în Trupa)
  const up = store.upsertSong.bind(store), del = store.deleteSong.bind(store);
  const upS = store.upsertSetlist.bind(store), delS = store.deleteSetlist.bind(store);
  store.upsertSong = s => { up(s); trupaSchedule(); };
  store.deleteSong = id => { del(id); trupaSchedule(); };
  store.upsertSetlist = sl => { upS(sl); trupaSchedule(); };
  store.deleteSetlist = id => { delS(id); trupaSchedule(); };
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') trupaSchedule(2000); });
window.addEventListener('online', () => trupaSchedule(2000));
window.addEventListener('hashchange', () => { if (!location.hash.startsWith('#/scena')) trupaSchedule(3000); });

// ---------- utilitare ----------
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (sel, root = document) => root.querySelector(sel);
const go = h => { location.hash = h; };
let toastTimer;
function toast(msg, action) {
  const t = document.getElementById('toast');
  t.innerHTML = `<span>${esc(msg)}</span>` + (action ? `<button>${esc(action.label)}</button>` : '');
  t.hidden = false;
  if (action) t.querySelector('button').onclick = () => { t.hidden = true; action.fn(); };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, action ? 9000 : 2600);
}
function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

const ICON = {
  setlist: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 6h11M4 12h11M4 18h7"/><path d="M18 15v-9l3 1.5"/><circle cx="16.5" cy="17" r="2.5"/></svg>',
  songs: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="5" width="4" height="14" rx="1"/><rect x="9" y="5" width="6" height="14" rx="1"/><rect x="17" y="5" width="4" height="14" rx="1"/></svg>',
  settings: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/></svg>',
  metro: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 3h6l4 18H5L9 3z"/><path d="M12 16l5-10"/><path d="M7 16h10"/></svg>',
};

function tabs(on) {
  const t = (h, k, label) => `<a href="#${h}" class="${on === k ? 'on' : ''}">${ICON[k]}${label}</a>`;
  return `<nav class="tabs">${t('/concerte', 'setlist', 'Concerte')}${t('/piese', 'songs', 'Piese')}${t('/metronom', 'metro', 'Metronom')}${t('/setari', 'settings', 'Setări')}</nav>`;
}

function structChips(song) {
  const tot = song.sections.reduce((a, s) => a + (s.open ? 4 : s.bars), 0) || 1;
  return `<div class="chips">${song.sections.map(s => `<span style="flex:${(s.open ? 4 : s.bars) / tot};background:${colorFor(s)}"></span>`).join('')}</div>`;
}
function songSub(song) {
  const st = songStats(song);
  const key = String(song.key || '').trim();
  return `${key ? esc(key) + ' · ' : ''}${song.bpm} BPM · ${song.num}/${song.den} · ${fmtDuration(st.secs)}${st.openCount ? ' + deschis' : ''}`;
}

// ---------- router ----------
function route() {
  if (current && current.destroy) current.destroy();
  current = null;
  window.scrollTo(0, 0);
  const parts = (location.hash.slice(1) || '/concerte').split('/').filter(Boolean);
  const [a, b, c] = parts;
  if (a === 'piese') current = SongsView();
  else if (a === 'piesa') current = SongEditView(b);
  else if (a === 'concert') current = SetlistEditView(b);
  else if (a === 'scena') { current = PlayView(b, c, { app, store, S, engine, $, esc, toast, go, broadcast: broadcaster }); setLinkDot(); }
  else if (a === 'metronom') current = MetroView({ app, store, S, engine, $, toast, tabs });
  else if (a === 'setari') current = SettingsView();
  else if (a === 'trupa') current = TrupaLinkView();
  else current = SetlistsView();
}
window.addEventListener('hashchange', route);

// ================= CONCERTE =================
function SetlistsView() {
  const render = () => {
    const sls = [...store.data.setlists].sort((x, y) => (y.date || '').localeCompare(x.date || '') || y.updatedAt - x.updatedAt);
    app.innerHTML = `<div class="shell"><div class="page">
      <div class="page-head"><h1>Concerte</h1><button class="btn primary" data-a="new">+ Concert nou</button></div>
      ${sls.length ? sls.map(sl => {
        const songs = sl.songIds.map(id => store.song(id)).filter(Boolean);
        const dur = songs.reduce((a, s) => a + songStats(s).secs, 0);
        return `<div class="card list-item">
          <div class="main" data-a="edit" data-id="${sl.id}">
            <div class="t">${esc(sl.name)}</div>
            <div class="s">${sl.date ? esc(fmtDate(sl.date)) + ' · ' : ''}${songs.length} piese · ~${fmtDuration(dur)}</div>
          </div>
          <button class="btn primary" data-a="play" data-id="${sl.id}" ${songs.length ? '' : 'disabled'}>▶ Scenă</button>
        </div>`;
      }).join('') : `<div class="empty">Niciun concert încă.<br>Adaugă întâi piesele, apoi creează un concert.</div>`}
    </div>${tabs('setlist')}</div>`;
  };
  render();
  app.onclick = e => {
    const el = e.target.closest('[data-a]'); if (!el) return;
    const a = el.dataset.a;
    if (a === 'new') { const sl = newSetlist(); store.upsertSetlist(sl); go('/concert/' + sl.id); }
    if (a === 'edit') go('/concert/' + el.dataset.id);
    if (a === 'play') { engine.unlock(); go('/scena/' + el.dataset.id); }
  };
  return {};
}
function fmtDate(d) {
  try { return new Date(d + 'T12:00:00').toLocaleDateString('ro-RO', { day: 'numeric', month: 'long', year: 'numeric' }); } catch { return d; }
}

// ================= PIESE =================
function SongsView() {
  let q = '';
  const render = () => {
    const songs = store.data.songs
      .filter(s => !q || s.title.toLowerCase().includes(q.toLowerCase()))
      .sort((a, b) => a.title.localeCompare(b.title, 'ro'));
    $('#list').innerHTML = songs.length ? songs.map(s => `
      <div class="card list-item">
        <div class="main" data-a="edit" data-id="${s.id}">
          <div class="t">${esc(s.title)}</div>
          <div class="s num">${songSub(s)} · ${s.sections.length} secțiuni</div>
          ${structChips(s)}
        </div>
        <button class="icon-btn" data-a="test" data-id="${s.id}" title="Testează pe scenă">▶</button>
      </div>`).join('') : `<div class="empty">${q ? 'Nicio piesă găsită.' : 'Nicio piesă încă. Apasă „+ Piesă nouă”.'}</div>`;
  };
  app.innerHTML = `<div class="shell"><div class="page">
    <div class="page-head"><h1>Piese</h1><button class="btn primary" data-a="new">+ Piesă nouă</button></div>
    <input class="search" type="search" placeholder="Caută piesa…" id="q">
    <div id="list"></div>
  </div>${tabs('songs')}</div>`;
  $('#q').oninput = e => { q = e.target.value; render(); };
  render();
  app.onclick = e => {
    const el = e.target.closest('[data-a]'); if (!el) return;
    const a = el.dataset.a;
    if (a === 'new') { const s = newSong(); store.upsertSong(s); go('/piesa/' + s.id); }
    if (a === 'edit') go('/piesa/' + el.dataset.id);
    if (a === 'test') { engine.unlock(); go('/scena/piesa/' + el.dataset.id); }
  };
  return {};
}

// ================= EDITOR PIESĂ =================
function SongEditView(id) {
  const orig = store.song(id);
  if (!orig) { go('/piese'); return {}; }
  const song = structuredClone(orig);
  // după ștergere nu mai salvăm nimic (altfel salvarea automată ar readuce piesa)
  let deleted = false;
  const save = debounce(() => { if (!deleted) store.upsertSong(structuredClone(song)); }, 300);
  const saveNow = () => { if (!deleted) store.upsertSong(structuredClone(song)); };
  let preview = null;
  const tapper = makeTapper();

  const secRow = (s, i) => `
    <div class="sec-row" data-i="${i}">
      <button class="c" data-a="color" style="background:${colorFor(s)}" title="Culoare" aria-label="Culoarea secțiunii"></button>
      <div class="name"><input class="input" list="sectypes" value="${esc(s.name)}" data-f="name" placeholder="Nume secțiune" autocapitalize="characters"></div>
      <div class="bars"><div class="stepper ${s.open ? 'dis' : ''}">
        <button data-a="bars-" tabindex="-1">−</button>
        <input class="num" inputmode="numeric" value="${s.open ? '∞' : s.bars}" data-f="bars" aria-label="Măsuri">
        <button data-a="bars+" tabindex="-1">+</button>
      </div></div>
      <div class="open"><button class="toggle ${s.open ? 'on' : ''}" data-a="open">${s.open ? '↻ Deschisă' : 'Fixă'}</button></div>
      <div class="note"><input class="input" value="${esc(s.note)}" data-f="note" placeholder="Notă (opțional): ex. doar hi-hat"></div>
      <div class="tools">
        <button class="icon-btn" data-a="up" ${i === 0 ? 'disabled' : ''} title="Sus">↑</button>
        <button class="icon-btn" data-a="down" ${i === song.sections.length - 1 ? 'disabled' : ''} title="Jos">↓</button>
        <button class="icon-btn" data-a="dup" title="Duplică">⧉</button>
        <button class="icon-btn danger" data-a="del" title="Șterge">✕</button>
      </div>
    </div>`;

  const summary = () => {
    const st = songStats(song);
    return `<span>Total: <b class="num">${st.fixedBars}</b> măsuri · <b class="num">${st.beats}</b> bătăi</span>
            <span>Durată: <b class="num">${fmtDuration(st.secs)}</b>${st.openCount ? ` + ${st.openCount} secț. deschise` : ''}</span>
            <span>Count-in: <b class="num">${song.countPrep} + ${song.countSticks}</b></span>`;
  };

  const renderSections = () => {
    $('#secs').innerHTML = song.sections.length ? song.sections.map(secRow).join('') : `<div class="empty">Nicio secțiune. Adaugă din butoanele de mai jos.</div>`;
    $('#sum').innerHTML = summary();
  };

  app.innerHTML = `<div class="shell"><div class="page">
    <div class="page-head"><button class="back" data-a="back">‹ Piese</button><div class="spacer"></div>
      <button class="btn small" data-a="preview" id="pv">▶ Ascultă tempo</button>
      <button class="btn small primary" data-a="test">Testează pe scenă</button></div>
    <input class="input title-input" id="title" value="${esc(song.title)}" placeholder="Titlul piesei">
    <label class="f" for="notes" style="margin-top:12px">Detalii înainte de start</label>
    <textarea class="input" id="notes" placeholder="Ex: începe doar solista · chitara dă intro-ul · 2 măsuri hi-hat">${esc(song.notes)}</textarea>
    <div class="hint">Apar mari în cardul principal, înainte de START și între piese (și pe monitorul colegilor). În timpul piesei dispar.</div>
    <div class="grid">
      <div><label class="f">Tempo (BPM)</label>
        <div class="stepper"><button data-a="bpm-">−</button><input class="num" id="bpm" inputmode="decimal" value="${song.bpm}"><button data-a="bpm+">+</button></div>
        <div class="row" style="margin-top:8px"><button class="btn small" data-a="tap" style="flex:1">Tap tempo</button></div>
      </div>
      <div><label class="f">Măsura</label>
        <div class="sig">
          <select class="input" id="num">${Array.from({ length: 15 }, (_, k) => k + 2).map(n => `<option ${n === song.num ? 'selected' : ''}>${n}</option>`).join('')}</select>
          <span class="muted" style="font-size:22px">/</span>
          <select class="input" id="den">${[2, 4, 8].map(n => `<option ${n === song.den ? 'selected' : ''}>${n}</option>`).join('')}</select>
        </div>
        <div class="hint">BPM-ul se referă la unitatea de jos (pătrimi în x/4, optimi în x/8).</div>
      </div>
      <div><label class="f" for="key">Gamă</label>
        <input class="input" id="key" maxlength="40" value="${esc(song.key || '')}" placeholder="ex. Em, La minor, capo 2" autocomplete="off" autocorrect="off" spellcheck="false">
        <div class="hint">Apare pe scenă și pe monitorul colegilor.</div>
      </div>
      <div><label class="f">Count-in · pregătire</label>
        <div class="stepper"><button data-a="prep-">−</button><input class="num" id="prep" inputmode="numeric" value="${song.countPrep}"><button data-a="prep+">+</button></div>
        <div class="hint">Timpi doar pentru tine.</div>
      </div>
      <div><label class="f">Count-in · bețe</label>
        <div class="stepper"><button data-a="sticks-">−</button><input class="num" id="sticks" inputmode="numeric" value="${song.countSticks}"><button data-a="sticks+">+</button></div>
        <div class="hint">Timpi bătuți pentru band.</div>
      </div>
    </div>
    <h2 class="sec-h">Structură</h2>
    <div id="secs"></div>
    <div class="add-chips">
      ${SECTION_TYPES.map(t => `<button data-a="add" data-t="${t.name}"><i style="background:${t.color}"></i>${t.name}</button>`).join('')}
      <button data-a="add" data-t=""><i style="background:#d0b48a"></i>ALTA…</button>
    </div>
    <div class="summary" id="sum"></div>
    <div class="row" style="margin-top:28px"><button class="btn" data-a="dup-song">Duplică piesa</button><div class="spacer"></div><button class="btn danger" data-a="del-song">Șterge piesa</button></div>
    <datalist id="sectypes">${SECTION_TYPES.map(t => `<option value="${t.name}">`).join('')}</datalist>
  </div></div>`;
  renderSections();

  const setNum = (key, v, min, max, el) => {
    song[key] = clamp(v, min, max);
    if (el) el.value = song[key];
    save(); $('#sum').innerHTML = summary();
    if (key === 'bpm' && preview) { preview.stop(); startPreview(); }
  };

  $('#title').oninput = e => { song.title = e.target.value; save(); };
  $('#notes').oninput = e => { song.notes = e.target.value; save(); };
  $('#key').oninput = e => { song.key = e.target.value; save(); };
  $('#bpm').onchange = e => setNum('bpm', Math.round((parseFloat(e.target.value.replace(',', '.')) || 120) * 10) / 10, 20, 400, e.target);
  $('#num').onchange = e => { song.num = +e.target.value; if (song.countSticks === 4 && song.num !== 4) song.countSticks = song.num; $('#sticks').value = song.countSticks; save(); $('#sum').innerHTML = summary(); };
  $('#den').onchange = e => { song.den = +e.target.value; save(); };
  $('#prep').onchange = e => setNum('countPrep', parseInt(e.target.value) || 0, 0, 16, e.target);
  $('#sticks').onchange = e => setNum('countSticks', parseInt(e.target.value) || 0, 0, 16, e.target);

  // Tap tempo: reacționează chiar la atingere (pointerdown), cu timpul măsurat înainte de orice altceva
  const tapBtn = $('[data-a="tap"]');
  const doTap = t => {
    const r = tapper(t);
    if (!engine.ready) engine.unlock();
    if (r.bpm) setNum('bpm', Math.round(r.bpm), 20, 400, $('#bpm'));
    tapBtn.textContent = r.bpm ? `Tap (${r.n}) → ${song.bpm}` : 'Tap…';
  };
  tapBtn.addEventListener('pointerdown', e => { e.preventDefault(); doTap(tapTime(e)); });

  // editări în rândurile de secțiuni (fără re-randare, ca să nu pierzi focusul)
  $('#secs').addEventListener('input', e => {
    const row = e.target.closest('.sec-row'); if (!row) return;
    const s = song.sections[+row.dataset.i];
    const f = e.target.dataset.f;
    if (f === 'name') { s.name = e.target.value.toUpperCase(); row.querySelector('.c').style.background = colorFor(s); }
    if (f === 'note') s.note = e.target.value;
    if (f === 'bars') { const v = parseInt(e.target.value); if (v > 0) { s.bars = clamp(v, 1, 999); $('#sum').innerHTML = summary(); } }
    save();
  });
  $('#secs').addEventListener('change', e => {
    if (e.target.dataset.f === 'bars') { const row = e.target.closest('.sec-row'); const s = song.sections[+row.dataset.i]; e.target.value = s.open ? '∞' : s.bars; }
    if (e.target.dataset.f === 'name') {
      const row = e.target.closest('.sec-row'); const s = song.sections[+row.dataset.i];
      // dacă ai ales JOC PUBLIC din listă, o facem deschisă automat
      const t = SECTION_TYPES.find(t => t.name === baseName(s.name));
      if (t && t.open && !s.open) { s.open = true; save(); renderSections(); }
    }
  });

  // alegerea culorii unei secțiuni: foaie cu paleta + „Implicit” (după numele secțiunii)
  let colorSheet = null;
  function closeColors() { if (colorSheet) { colorSheet.remove(); colorSheet = null; } }
  function openColors(i) {
    closeColors();
    const s = song.sections[i]; if (!s) return;
    const auto = colorFor({ name: s.name });
    const sheet = document.createElement('div');
    sheet.className = 'modal-bg';
    sheet.innerHTML = `<div class="modal colors">
      <div class="modal-h"><h3>${esc(s.name || 'Secțiune')} · culoare</h3><button class="x" data-c="close" aria-label="Închide">✕</button></div>
      <div class="modal-b">
        <div class="swatches">
          <button class="sw auto ${s.color ? '' : 'on'}" data-c="auto" style="--sw:${auto}"><i></i><span>Implicit</span></button>
          ${PALETTE.map(([c, n]) => `<button class="sw ${s.color === c ? 'on' : ''}" data-c="${c}" style="--sw:${c}"><i></i><span>${n}</span></button>`).join('')}
        </div>
        <div class="hint">„Implicit” = culoarea după tipul secțiunii (INTRO, STROFA, REFREN…); numele proprii primesc nisip. Culoarea aleasă se vede pe scenă și la colegi, în Monitor.</div>
      </div></div>`;
    sheet.onclick = e => {
      const b = e.target.closest('[data-c]');
      if (!b) { if (e.target === sheet) closeColors(); return; }
      const c = b.dataset.c;
      if (c === 'close') { closeColors(); return; }
      if (c === 'auto') delete s.color; else s.color = c;
      save(); closeColors(); renderSections();
    };
    app.appendChild(sheet);
    colorSheet = sheet;
  }

  function startPreview() {
    const p = new Player(engine, {});
    p.load({ bpm: song.bpm, num: song.num, den: song.den, countPrep: 0, countSticks: 0, sections: [{ name: '', bars: 1, open: true }] });
    p.start();
    preview = p;
    $('#pv').textContent = '■ Stop tempo';
  }
  function stopPreview() { if (preview) preview.stop(); preview = null; const b = $('#pv'); if (b) b.textContent = '▶ Ascultă tempo'; }

  app.onclick = async e => {
    const el = e.target.closest('[data-a]'); if (!el) return;
    const a = el.dataset.a;
    const row = el.closest('.sec-row');
    const i = row ? +row.dataset.i : -1;
    const step = { 'bpm-': ['bpm', -1, 20, 400], 'bpm+': ['bpm', 1, 20, 400], 'prep-': ['countPrep', -1, 0, 16], 'prep+': ['countPrep', 1, 0, 16], 'sticks-': ['countSticks', -1, 0, 16], 'sticks+': ['countSticks', 1, 0, 16] }[a];
    if (step) {
      const [k, d, mn, mx] = step;
      const ids = { bpm: 'bpm', countPrep: 'prep', countSticks: 'sticks' };
      setNum(k, Math.round(song[k]) + d, mn, mx, $('#' + ids[k]));
      return;
    }
    switch (a) {
      case 'back': go('/piese'); break;
      case 'test': saveNow(); engine.unlock(); go('/scena/piesa/' + song.id); break;
      case 'preview': await engine.unlock(); if (preview) stopPreview(); else startPreview(); break;
      case 'tap': if (e.detail === 0) doTap(performance.now()); break; // doar de la tastatură; atingerea e tratată la pointerdown
      case 'bars-': case 'bars+': {
        const s = song.sections[i]; s.bars = clamp(s.bars + (a === 'bars+' ? 1 : -1), 1, 999);
        row.querySelector('[data-f=bars]').value = s.bars; save(); $('#sum').innerHTML = summary(); break;
      }
      case 'open': song.sections[i].open = !song.sections[i].open; save(); renderSections(); break;
      case 'color': openColors(i); break;
      case 'up': if (i > 0) { const x = song.sections.splice(i, 1)[0]; song.sections.splice(i - 1, 0, x); save(); renderSections(); } break;
      case 'down': if (i < song.sections.length - 1) { const x = song.sections.splice(i, 1)[0]; song.sections.splice(i + 1, 0, x); save(); renderSections(); } break;
      case 'dup': song.sections.splice(i + 1, 0, { ...structuredClone(song.sections[i]), id: uid() }); save(); renderSections(); break;
      case 'del': song.sections.splice(i, 1); save(); renderSections(); break;
      case 'add': {
        const t = el.dataset.t;
        let name = t;
        if (t) {
          const n = song.sections.filter(s => baseName(s.name) === t).length;
          if (n > 0 && ['STROFA', 'SOLO', 'BRIDGE'].includes(t)) name = `${t} ${n + 1}`;
        }
        const type = SECTION_TYPES.find(x => x.name === t);
        const bars = { INTRO: 4, OUTRO: 4, BREAK: 2, 'PRE-REFREN': 4 }[t] || 8;
        song.sections.push({ id: uid(), name, bars, open: !!(type && type.open), note: '' });
        save(); renderSections();
        if (!t) { const inp = $('#secs').lastElementChild.querySelector('[data-f=name]'); inp && inp.focus(); }
        break;
      }
      case 'dup-song': { saveNow(); const c = { ...structuredClone(song), id: uid(), title: song.title + ' (copie)' }; c.sections.forEach(s => s.id = uid()); store.upsertSong(c); go('/piesa/' + c.id); break; }
      case 'del-song': {
        const used = store.data.setlists.filter(sl => sl.songIds.includes(song.id)).length;
        if (confirm(`Ștergi „${song.title}”?${used ? `\nApare în ${used} concert(e) și va fi scoasă din ele.` : ''}`)) { deleted = true; store.deleteSong(song.id); go('/piese'); }
        break;
      }
    }
  };
  return { destroy() { stopPreview(); closeColors(); saveNow.call(null); } };
}

// ================= EDITOR CONCERT =================
function SetlistEditView(id) {
  const sl = store.setlist(id);
  if (!sl) { go('/concerte'); return {}; }
  const save = () => store.upsertSetlist(sl);

  const renderSongs = () => {
    const songs = sl.songIds.map(sid => store.song(sid));
    const dur = songs.filter(Boolean).reduce((a, s) => a + songStats(s).secs, 0);
    $('#songs').innerHTML = songs.length ? songs.map((s, i) => !s ? '' : `
      <div class="card sl-song" data-i="${i}">
        <div class="n num">${i + 1}</div>
        <div class="main"><div class="t" style="font-weight:700">${esc(s.title)}</div><div class="s muted num" style="font-size:13px">${songSub(s)}</div></div>
        <button class="icon-btn" data-a="up" ${i === 0 ? 'disabled' : ''}>↑</button>
        <button class="icon-btn" data-a="down" ${i === songs.length - 1 ? 'disabled' : ''}>↓</button>
        <button class="icon-btn danger" data-a="rm">✕</button>
      </div>`).join('') : `<div class="empty">Concertul nu are piese. Apasă „+ Adaugă piese”.</div>`;
    $('#dur').textContent = `${songs.length} piese · ~${fmtDuration(dur)}`;
    $('#play').disabled = !songs.length;
  };

  app.innerHTML = `<div class="shell"><div class="page">
    <div class="page-head"><button class="back" data-a="back">‹ Concerte</button><div class="spacer"></div>
      <button class="btn primary" data-a="play" id="play">▶ Scenă</button></div>
    <input class="input title-input" id="name" value="${esc(sl.name)}" placeholder="Numele concertului">
    <div class="grid"><div><label class="f">Data</label><input class="input" type="date" id="date" value="${esc(sl.date)}"></div></div>
    <h2 class="sec-h">Ordinea pieselor <span class="spacer"></span><span id="dur" class="num" style="text-transform:none;letter-spacing:0"></span></h2>
    <div id="songs"></div>
    <button class="btn" data-a="add" style="width:100%">+ Adaugă piese</button>
    <div class="row" style="margin-top:28px"><button class="btn" data-a="dup">Duplică concertul</button><div class="spacer"></div><button class="btn danger" data-a="del">Șterge concertul</button></div>
  </div></div>`;
  renderSongs();
  $('#name').oninput = e => { sl.name = e.target.value; save(); };
  $('#date').onchange = e => { sl.date = e.target.value; save(); };

  const picker = () => {
    const bg = document.createElement('div');
    bg.className = 'modal-bg';
    let q = '';
    const list = () => store.data.songs.filter(s => !q || s.title.toLowerCase().includes(q.toLowerCase())).sort((a, b) => a.title.localeCompare(b.title, 'ro'))
      .map(s => { const n = sl.songIds.filter(x => x === s.id).length; return `<div class="card list-item" style="cursor:pointer" data-pick="${s.id}"><div class="main"><div class="t">${esc(s.title)}</div><div class="s num">${songSub(s)}</div></div><span class="btn small ${n ? '' : 'primary'}">${n ? `✓ ×${n}` : '+ Adaugă'}</span></div>`; }).join('')
      || `<div class="empty">Nicio piesă în bibliotecă. Creează piese în tab-ul „Piese”.</div>`;
    bg.innerHTML = `<div class="modal"><div class="modal-h"><h3>Adaugă piese</h3><button class="btn small primary" data-close>Gata</button></div>
      <div class="modal-b"><input class="search" type="search" placeholder="Caută…"><div class="pl">${list()}</div></div></div>`;
    document.body.appendChild(bg);
    bg.querySelector('.search').oninput = e => { q = e.target.value; bg.querySelector('.pl').innerHTML = list(); };
    bg.onclick = e => {
      if (e.target === bg || e.target.closest('[data-close]')) { bg.remove(); renderSongs(); return; }
      const p = e.target.closest('[data-pick]');
      if (p) { sl.songIds.push(p.dataset.pick); save(); bg.querySelector('.pl').innerHTML = list(); }
    };
  };

  app.onclick = e => {
    const el = e.target.closest('[data-a]'); if (!el) return;
    const a = el.dataset.a;
    const row = el.closest('[data-i]'); const i = row ? +row.dataset.i : -1;
    if (a === 'back') go('/concerte');
    if (a === 'play') { engine.unlock(); go('/scena/' + sl.id); }
    if (a === 'add') picker();
    if (a === 'up' && i > 0) { const x = sl.songIds.splice(i, 1)[0]; sl.songIds.splice(i - 1, 0, x); save(); renderSongs(); }
    if (a === 'down' && i < sl.songIds.length - 1) { const x = sl.songIds.splice(i, 1)[0]; sl.songIds.splice(i + 1, 0, x); save(); renderSongs(); }
    if (a === 'rm') { sl.songIds.splice(i, 1); save(); renderSongs(); }
    if (a === 'dup') { const c = { ...structuredClone(sl), id: uid(), name: sl.name + ' (copie)' }; store.upsertSetlist(c); go('/concert/' + c.id); }
    if (a === 'del' && confirm(`Ștergi concertul „${sl.name}”? Piesele rămân în bibliotecă.`)) { store.deleteSetlist(sl.id); go('/concerte'); }
  };
  return {};
}

// ================= SETĂRI =================
function SettingsView() {
  const vol = (k, label) => `<div class="slider-row"><span>${label}</span><input type="range" min="0" max="100" value="${Math.round((k === 'flash' ? S.flash : S.vol[k]) * 100)}" data-v="${k}"><span class="num" data-vv="${k}">${Math.round((k === 'flash' ? S.flash : S.vol[k]) * 100)}</span></div>`;
  const shareHtml = () => {
    const on = S.share.enabled && S.share.code;
    if (!on) return `<div class="hint" style="margin:0 0 12px">Colegii văd pe telefonul lor exact ecranul tău de scenă (fără sunet), prin internet mobil. Funcționează pe orice telefon, într-un browser.</div>
      <button class="btn primary" data-a="share-on">Activează monitorul</button>`;
    return `<div class="row" style="align-items:flex-end;margin-bottom:10px">
        <div><label class="f">Codul trupei</label><div class="share-code num">${esc(S.share.code)}</div></div>
        <div class="spacer"></div>
        <div class="share-st ${shareOnline ? 'on' : 'off'}">${shareOnline ? '● conectat' : '● fără internet'}</div>
      </div>
      <div class="hint" style="margin:0 0 12px;word-break:break-all">${esc(monitorUrl(S.share.code))}</div>
      <div class="row">
        <button class="btn primary" data-a="share-send">Trimite linkul</button>
        <button class="btn" data-a="share-copy">Copiază</button>
        <button class="btn ghost" data-a="share-new">Cod nou</button>
        <button class="btn danger" data-a="share-off">Oprește</button>
      </div>
      <div class="hint">Trimite linkul pe grupul trupei. Colegii îl deschid în browser și văd ecranul tău de scenă. Aplicația transmite doar când ai internet (date mobile sau Wi-Fi) — în airplane mode nu. Ca să nu sune telefonul, folosește Do Not Disturb / Focus.</div>`;
  };
  const trupaHtml = () => {
    const T = S.trupa;
    if (!T.enabled) return `<div class="hint" style="margin:0 0 12px">Trimite piesele tale în aplicația Trupa: titlu, BPM, măsură și structura cu numărul de măsuri pe fiecare parte. Măsura rămâne sursa: ce schimbi aici se actualizează în Trupa, nu invers. Calendarele Trupei nu sunt atinse.</div>
      <button class="btn primary" data-a="trupa-link">Leagă piesele de Trupa</button>`;
    const n = Object.keys(T.links).length;
    const when = T.lastSync ? new Date(T.lastSync).toLocaleString('ro-RO', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';
    return `<div class="row" style="align-items:center;margin-bottom:10px">
        <div><b>${n}</b> ${n === 1 ? 'piesă legată' : 'piese legate'}<div class="muted" style="font-size:13px">ultima trimitere: ${esc(when)}</div></div>
        <div class="spacer"></div>
        <div class="share-st ${trupaBusy ? 'on' : T.lastError ? 'off' : 'on'}">${trupaBusy ? '● trimit…' : T.lastError ? '● eroare' : '● la zi'}</div>
      </div>
      ${trupaPending.length ? `<div class="hint" style="color:var(--accent);margin:0 0 10px">${trupaPending.length} ${trupaPending.length === 1 ? 'piesă nouă seamănă' : 'piese noi seamănă'} cu piese din Trupa — confirmă în „Verifică legăturile”.</div>` : ''}
      ${T.lastError ? `<div class="hint" style="color:var(--danger);margin:0 0 10px">${esc(T.lastError)}</div>` : ''}
      <div class="row">
        <button class="btn primary" data-a="trupa-sync" ${trupaBusy ? 'disabled' : ''}>Trimite acum</button>
        <button class="btn" data-a="trupa-link">Verifică legăturile</button>
        <button class="btn danger" data-a="trupa-off">Oprește</button>
      </div>
      <div class="hint">Se trimite automat când ai internet, după ce modifici o piesă (niciodată în timpul unui concert). În Trupa se schimbă doar titlul, BPM-ul, măsura, gama, structura și ordinea (piesele urmează ordinea din concertul cel mai apropiat ca dată, marcate cu numele lui); voturile, linkurile, versurile și calendarele rămân neatinse. Piesele șterse aici nu se șterg din Trupa.</div>`;
  };
  const render = () => {
    app.innerHTML = `<div class="shell"><div class="page">
      <div class="page-head"><h1>Setări</h1></div>

      <h2 class="sec-h">Click</h2>
      <div class="card">
        ${vol('master', 'Volum general')}
        ${vol('accent', 'Timpul 1')}
        ${vol('beat', 'Timpii 2, 3, 4…')}
        ${vol('sub', 'Optimi')}
        ${vol('flash', 'Flash vizual')}
        <div class="slider-row"><span>Sunet click</span><select class="input" id="clicktone">${[['stage', 'Scenă (puternic)'], ['classic', 'Clasic (fin)']].map(([v, l]) => `<option value="${v}" ${(S.vol.tone || 'stage') === v ? 'selected' : ''}>${l}</option>`).join('')}</select><span></span></div>
        <div class="slider-row"><span>Canal click</span><select class="input" id="clickch">${[['both', 'Ambele (stereo)'], ['left', 'Doar stânga'], ['right', 'Doar dreapta']].map(([v, l]) => `<option value="${v}" ${(S.vol.ch || 'both') === v ? 'selected' : ''}>${l}</option>`).join('')}</select><span></span></div>
        <div class="row"><button class="btn small" data-a="testclick" id="tc">▶ Probează (100 BPM)</button></div>
        <div class="hint">„Timpii 2, 3, 4” pe 0 = auzi doar timpul 1. „Optimi” pe 0 = doar pătrimi. Count-in-ul se aude mereu, indiferent de aceste setări. Le poți regla și pe scenă, din butonul 🔊.<br>„Sunet click”: „Scenă” are același vârf ca „Clasic”, dar e mai lung și ușor saturat — se aude cu ~9 dB mai tare peste trupă. Pentru volum maxim pune toate glisoarele pe 100 și reglează nivelul din amplificatorul de căști.<br>„Canal click”: dacă intri cu un singur cablu stereo într-o intrare balansată (mixer, amplificator de căști), clickul identic pe stânga și dreapta se anulează și se aude foarte încet — alege „Doar stânga”.</div>
      </div>

      <h2 class="sec-h">Monitor pentru colegi</h2>
      <div class="card" id="sharecard">${shareHtml()}</div>

      <h2 class="sec-h">Trupa</h2>
      <div class="card" id="trupacard">${trupaHtml()}</div>

      <h2 class="sec-h">Date</h2>
      <div class="card">
        <div class="muted" style="margin-bottom:12px">${store.data.songs.length} piese · ${store.data.setlists.length} concerte · salvate doar pe acest dispozitiv</div>
        <div class="row">
          <button class="btn primary" data-a="export">Exportă (backup)</button>
          <button class="btn" data-a="import-merge">Importă și combină</button>
          <button class="btn ghost" data-a="import-replace">Importă și înlocuiește tot</button>
        </div>
        <input type="file" id="file" accept=".json,application/json" hidden>
        <div class="hint">Ca să muți piesele între laptop și telefon: Exportă pe un dispozitiv, trimite-ți fișierul (AirDrop, WhatsApp, e-mail, Drive), apoi Importă pe celălalt. „Combină” păstrează ce ai și adaugă/actualizează după cea mai nouă versiune.</div>
      </div>

      <h2 class="sec-h">Despre</h2>
      <div class="card"><div class="hint" style="margin:0"><span id="ver" style="-webkit-user-select:none;user-select:none">Măsura v${APP_VERSION}</span> · funcționează complet offline după instalare.<br>
        iPhone: deschide în Safari → Share → „Add to Home Screen”. Folosește apoi mereu iconița de pe ecran (datele aplicației instalate sunt separate de cele din Safari).<br>
        Înainte de concert: Setări iPhone → Display &amp; Brightness → Auto-Lock → Never, și căștile pe fir.</div>
        <div class="hint" id="diag" hidden style="white-space:pre-line"></div></div>
    </div>${tabs('settings')}</div>`;
  };
  render();

  let tester = null;
  const stopTester = () => { if (tester) tester.stop(); tester = null; };

  // Diagnostic audio (doar la cerere): ține apăsat ~0,8 s pe versiune → rata și latențele negociate cu placa
  let diagT = null;
  const showDiag = () => { const d = $('#diag'); if (!d) return; d.hidden = false; d.textContent = engine.diag(); };
  app.addEventListener('pointerdown', e => { if (e.target.id === 'ver') { clearTimeout(diagT); diagT = setTimeout(showDiag, 800); } });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(t => app.addEventListener(t, () => clearTimeout(diagT)));
  app.addEventListener('contextmenu', e => { if (e.target.id === 'ver') e.preventDefault(); });

  app.oninput = e => {
    if (e.target.id === 'clickch') { engine.setChannel(e.target.value); store.save(); return; }
    if (e.target.id === 'clicktone') { S.vol.tone = e.target.value === 'classic' ? 'classic' : 'stage'; store.save(); return; }
    const k = e.target.dataset.v; if (!k) return;
    const v = e.target.value / 100;
    if (k === 'flash') S.flash = v; else if (k === 'master') engine.setMaster(v); else S.vol[k] = v;
    $(`[data-vv="${k}"]`).textContent = e.target.value;
    store.save();
  };
  app.onclick = async e => {
    const el = e.target.closest('[data-a]'); if (!el) return;
    const a = el.dataset.a;
    if (a === 'testclick') {
      await engine.unlock();
      if (tester) { stopTester(); el.textContent = '▶ Probează (100 BPM)'; return; }
      tester = new Player(engine, {});
      tester.load({ bpm: 100, num: 4, den: 4, countPrep: 0, countSticks: 0, sections: [{ name: '', bars: 1, open: true }] });
      tester.start(); el.textContent = '■ Stop';
    }
    if (a === 'export') exportData();
    if (a === 'trupa-link') go('/trupa');
    if (a === 'trupa-off') { if (confirm('Oprești trimiterea automată către Trupa? Piesele deja trimise rămân în Trupa.')) { S.trupa.enabled = false; store.save(); render(); } }
    if (a === 'trupa-sync') {
      const r = await trupaRun({ auto: true, force: true });
      if (r) toast(`Trupa: ${r.updated} actualizate${r.created ? `, ${r.created} adăugate` : ''}${r.errors.length ? `, ${r.errors.length} erori` : ''}`);
      else toast('Nu am putut trimite: ' + S.trupa.lastError);
    }
    if (a === 'share-on') { if (!S.share.code) S.share.code = newCode(); S.share.enabled = true; store.save(); updateShare(); render(); }
    if (a === 'share-off') { S.share.enabled = false; store.save(); updateShare(); render(); }
    if (a === 'share-new') { if (confirm('Generezi un cod nou? Colegii vor avea nevoie de linkul nou.')) { S.share.code = newCode(); store.save(); updateShare(); render(); } }
    if (a === 'share-copy') { try { await navigator.clipboard.writeText(monitorUrl(S.share.code)); toast('Link copiat'); } catch (err) { prompt('Copiază linkul:', monitorUrl(S.share.code)); } }
    if (a === 'share-send') {
      const url = monitorUrl(S.share.code);
      if (navigator.share) { try { await navigator.share({ title: 'Măsura · monitor', text: `Monitor trupă (cod ${S.share.code}):`, url }); } catch (err) { /* anulat */ } }
      else { try { await navigator.clipboard.writeText(url); toast('Link copiat'); } catch (err) { prompt('Copiază linkul:', url); } }
    }
    if (a === 'import-merge' || a === 'import-replace') {
      const f = $('#file');
      f.onchange = async () => {
        const file = f.files[0]; if (!file) return;
        try {
          const text = await file.text();
          const mode = a === 'import-replace' ? 'replace' : 'merge';
          if (mode === 'replace' && !confirm('Înlocuiești TOATE piesele și concertele de pe acest dispozitiv cu cele din fișier?')) return;
          const r = store.importJSON(text, mode);
          S.trupa = { ...structuredClone(trupa.DEFAULT_TRUPA), ...(S.trupa || {}) };
          trupaSchedule();
          toast(`Import reușit: ${r.songs.added} piese noi, ${r.songs.updated} actualizate · ${r.setlists.added} concerte noi`);
          render();
        } catch (err) { alert('Import eșuat: ' + err.message); }
        f.value = '';
      };
      f.click();
    }
  };
  return {
    destroy() { stopTester(); app.oninput = null; },
    onShareStatus() { const c = document.getElementById('sharecard'); if (c) c.innerHTML = shareHtml(); },
    onTrupa() { const c = document.getElementById('trupacard'); if (c) c.innerHTML = trupaHtml(); },
  };
}

// ================= LEGARE CU TRUPA =================
// Pentru fiecare piesă din Măsura alegi: piesa corespunzătoare din Trupa (se actualizează,
// inclusiv titlul), „piesă nouă în Trupa” sau „nu trimite”.
function TrupaLinkView() {
  let remote = null, err = '', busy = false, choice = {};
  const T = S.trupa;
  const songs = [...store.data.songs].sort((a, b) => a.title.localeCompare(b.title, 'ro'));
  const head = `<div class="page-head"><button class="back" data-a="back">‹ Setări</button><h1>Trupa</h1></div>`;
  const render = () => {
    if (!remote) {
      app.innerHTML = `<div class="shell"><div class="page">${head}
        <div class="card">${err ? `<div style="color:var(--danger);margin-bottom:12px">${esc(err)}</div><button class="btn primary" data-a="retry">Încearcă din nou</button>` : '<div class="muted">Mă conectez la Trupa… (e nevoie de internet)</div>'}</div>
      </div></div>`;
      return;
    }
    const used = new Set(Object.values(choice).filter(v => v !== 'new' && v !== 'skip'));
    const rows = songs.map(s => {
      const c = choice[s.id];
      const ranked = [...remote].sort((x, y) => trupa.similarity(y.title, s.title) - trupa.similarity(x.title, s.title) || x.title.localeCompare(y.title, 'ro'));
      const opts = ranked.map(r => `<option value="${esc(r.id)}" ${c === r.id ? 'selected' : ''} ${used.has(r.id) && c !== r.id ? 'disabled' : ''}>↻ ${esc(r.title)}${r.artist ? ' — ' + esc(r.artist) : ''}${r.archived ? ' (arhivată)' : ''}</option>`).join('');
      const p = trupa.payload(s);
      const linked = c && c !== 'new' && c !== 'skip' ? remote.find(r => r.id === c) : null;
      const rename = linked && linked.title !== p.title;
      return `<div class="card" style="padding:12px 14px">
        <div style="font-weight:700">${esc(s.title)}</div>
        <div class="muted" style="font-size:13px;margin:2px 0 8px">${esc(p.bpm ?? '')} BPM · ${esc(p.timeSig)} · ${esc(p.structure.map((x, i) => x + ' ' + (p.structureBars[i] ?? '∞')).join(' · '))}</div>
        <select class="input" data-pick="${esc(s.id)}">
          <option value="new" ${c === 'new' ? 'selected' : ''}>＋ Piesă nouă în Trupa</option>
          <option value="skip" ${c === 'skip' ? 'selected' : ''}>— Nu trimite în Trupa</option>
          <optgroup label="Actualizează piesa din Trupa:">${opts}</optgroup>
        </select>
        ${rename ? `<div class="hint">Titlul din Trupa „${esc(linked.title)}” devine „${esc(p.title)}”.</div>` : ''}
      </div>`;
    }).join('');
    app.innerHTML = `<div class="shell"><div class="page">${head}
      <div class="hint" style="margin:0 0 14px">Pentru fiecare piesă alege perechea ei din Trupa. Piesa din Trupa primește titlul, BPM-ul, măsura și structura de aici; voturile, linkul, versurile și arhiva rămân cum sunt. Calendarele nu sunt atinse.</div>
      ${songs.length ? rows : '<div class="empty">Nu ai piese în Măsura.</div>'}
      <div class="row" style="margin:16px 0 30px"><button class="btn primary" data-a="apply" ${busy ? 'disabled' : ''}>${busy ? 'Trimit…' : 'Trimite în Trupa'}</button><button class="btn ghost" data-a="back">Renunță</button></div>
    </div></div>`;
  };
  const load = async () => {
    err = ''; remote = null; render();
    try {
      remote = await trupa.fetchTrupaSongs();
      const ids = new Set(songs.map(s => s.id));
      const taken = new Set();
      // 1) legături existente / marcaj din Trupa
      for (const s of songs) {
        let tid = T.links[s.id];
        if (!tid || !remote.some(r => r.id === tid)) { const r = remote.find(r => r.masuraId === s.id); tid = r ? r.id : ''; }
        if (T.skip.includes(s.id)) choice[s.id] = 'skip';
        else if (tid && !taken.has(tid)) { choice[s.id] = tid; taken.add(tid); }
      }
      // 2) restul: cea mai bună potrivire de titlu printre piesele încă libere
      for (const s of songs) {
        if (choice[s.id]) continue;
        const free = remote.filter(r => !taken.has(r.id) && !(r.masuraId && ids.has(r.masuraId) && r.masuraId !== s.id));
        let best = null, bs = 0;
        for (const r of free) { const v = trupa.similarity(r.title, s.title); if (v > bs) { bs = v; best = r; } }
        if (best && bs >= 0.5) { choice[s.id] = best.id; taken.add(best.id); } else choice[s.id] = 'new';
      }
    } catch (e) { err = 'Nu mă pot conecta la Trupa: ' + (e.code || e.message); remote = null; }
    render();
  };
  app.onchange = e => {
    const sel = e.target.closest('[data-pick]'); if (!sel) return;
    choice[sel.dataset.pick] = sel.value; render();
  };
  app.onclick = async e => {
    const el = e.target.closest('[data-a]'); if (!el) return;
    const a = el.dataset.a;
    if (a === 'back') go('/setari');
    if (a === 'retry') load();
    if (a === 'apply' && !busy) {
      busy = true; render();
      try {
        const r = await trupa.applyChoices(T, songs, choice, store.data.setlists);
        T.enabled = true;
        T.lastError = r.errors.join(' · ');
        if (!r.errors.length) T.lastSync = Date.now();
        trupaPending = [];
        store.save();
        if (r.errors.length) { busy = false; render(); alert('Unele piese nu s-au trimis:\n' + r.errors.join('\n')); return; }
        toast(`Trupa: ${r.updated} actualizate, ${r.created} adăugate`);
        go('/setari');
      } catch (err2) { busy = false; render(); alert('Nu s-a putut trimite: ' + (err2.code || err2.message)); }
    }
  };
  load();
  return { destroy() { app.onchange = null; app.onclick = null; } };
}

async function exportData() {
  const json = store.exportJSON();
  const d = new Date();
  const name = `masura-backup-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.json`;
  const file = new File([json], name, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'Backup Măsura' }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast('Backup descărcat: ' + name);
}

// ---------- pornire ----------
updateShare();
route();
trupaSchedule(5000);
// Sunetul se (re)pornește la ORICE atingere, nu doar la prima: iOS cere un gest, iar după ecran stins
// contextul audio trebuie refăcut. Așa ieșirea e deja caldă când apeși START.
const wakeAudio = () => engine.wake();
// (și la ridicarea degetului: unele versiuni iOS acceptă deblocarea sunetului doar atunci)
['pointerdown', 'pointerup', 'keydown'].forEach(t => window.addEventListener(t, wakeAudio, true));

// ---------- actualizări ----------
// Versiunea nouă se descarcă în fundal. Se aplică automat (reîncărcare), dar NICIODATĂ
// cât timp ești pe ecranul de scenă sau merge metronomul — atunci așteaptă până ieși de acolo.
let pendingReload = false;
function applyUpdateIfSafe() {
  if (!pendingReload) return;
  const onStage = location.hash.startsWith('#/scena') || !!(current && current.busy); // nici cu metronomul pornit
  if (!onStage) location.reload();
}
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  let hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(reg => {
    const check = () => reg.update().catch(() => {});
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
    setInterval(check, 30 * 60 * 1000);
  }).catch(e => console.warn('SW', e));
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) { hadController = true; return; }
    pendingReload = true;
    applyUpdateIfSafe(); // pe ecranul de scenă nu face nimic (nici mesaje) — se aplică la ieșire
  });
  window.addEventListener('hashchange', applyUpdateIfSafe);
}
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
