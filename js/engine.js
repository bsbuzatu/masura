// Măsura — motor audio (Web Audio) + secvențiator de piesă
// Click-urile sunt programate pe ceasul audio (precis la sample), nu pe timere JS.

const LOOKAHEAD_MS = 25;     // cât de des rulează programatorul
const SCHEDULE_AHEAD = 0.12; // cât de departe în viitor programăm (secunde)
// Nivel: fiecare sunet e normalizat la vârf (0,98 = −0,2 dBFS), iar volumele doar îl coboară.
// Nu există amplificare sau limitator după el: la „Volum general” 100% ieșirea atinge exact vârful, niciodată peste.
const PEAK = 0.98;
// Ieșirea audio (iOS, DAC pe USB, AirPods) pornește „în rampă”: primele ~0,3 s după pornire se aud înăbușit.
// Clickurile care ar cădea în fereastra asta nu se cântă (grila de timp rămâne aceeași, doar se aud de după ea).
const WARM = 0.35;
// Dacă aplicația a stat ascunsă (ecran stins, altă aplicație) mai mult de atât, contextul audio e considerat
// „suspect” și se reface la următoarea atingere: după o întrerupere iOS îl poate lăsa „running”, dar mut.
const HIDDEN_RESET_MS = 1500;

export class ClickEngine {
  constructor(vol) {
    this.vol = vol; // obiect partajat cu setările: {master, accent, beat, sub}
    this.ctx = null;
    this.stalled = false;  // contextul zice „running”, dar ceasul audio stă pe loc
    this._downAt = 0;      // de când nu mai avansează ceasul (0 = merge)
    this._advAt = 0;       // ultima dată când l-am văzut avansând
    this._lastT = -1;
    this._alive = true;    // ieșirea e ținută trează cât timp aplicația e deschisă
    this._ka = null;
    this.suspect = false;  // contextul trebuie refăcut la următorul gest
    this._hiddenAt = null;
    this._runT0 = 0;       // ora audio la care contextul a început (din nou) să ruleze
    this.active = new Set(); // secvențiatoarele care rulează acum (nu refacem contextul sub ele)
    setInterval(() => this._watch(), 300);
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => this._vis());
  }

  _vis() {
    const now = performance.now();
    if (document.visibilityState !== 'visible') { if (this._hiddenAt == null) this._hiddenAt = now; return; }
    if (this._hiddenAt != null && now - this._hiddenAt > HIDDEN_RESET_MS && this.ctx) this.suspect = true;
    this._hiddenAt = null;
    if (this.ctx && !this.suspect && this.ctx.state !== 'running') { try { this.ctx.resume(); } catch (e) { /* ignore */ } }
  }

  // un secvențiator (piesă, metronom, probă) anunță că rulează / s-a oprit
  markActive(who, on) { if (on) this.active.add(who); else this.active.delete(who); }

  // Din orice atingere: pregătește sunetul dacă nu e gata (sau dacă trebuie refăcut după ecran stins).
  wake() { if (!this.ctx || this.suspect || !this.ready) this.unlock(); }

  // Ora audio de la care ieșirea e „caldă” (clickurile se aud plin).
  warmAt() { return this.ctx ? this._runT0 + WARM : 0; }

  // „gata” = contextul rulează ȘI ceasul audio chiar avansează
  get ready() { return !!this.ctx && this.ctx.state === 'running' && !this.stalled; }

  // Pe iOS (mai ales cu DAC pe USB, după o pauză de liniște) contextul poate rămâne „running”
  // cu ceasul înghețat, sau „interrupted”. Urmărim ceasul ca să știm asta ÎNAINTE de START.
  _watch() {
    const c = this.ctx, now = performance.now();
    if (!c || c.state === 'closed') { this.stalled = false; this._downAt = 0; return; }
    // în fundal nu numărăm: la revenire contextul are timp să pornească din nou
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') { this._downAt = 0; this._lastT = -1; return; }
    const t = c.currentTime;
    if (c.state === 'running' && t !== this._lastT) { this._advAt = now; this._downAt = 0; this.stalled = false; }
    else {
      if (!this._downAt) this._downAt = now;
      if (c.state === 'running' && now - this._downAt > 700) this.stalled = true;
    }
    this._lastT = t;
  }
  // sunetul e pierdut de peste 2 s (ceas blocat sau context întrerupt)
  get lost() { return !!this._downAt && performance.now() - this._downAt > 2000; }

  _create() {
    const AC = window.AudioContext || window.webkitAudioContext;
    // Buffer mare ('playback'), nu minim ('interactive'): pe scenă telefonul se încălzește (încărcare, ecran
    // aprins, lumini) și iOS încetinește procesorul; cu un buffer de câteva ms Safari nu mai pregătește sunetul
    // la timp și clickul devine granulat/pârâit după zeci de minute. Latența mai mare e compensată vizual
    // de audibleNow(), iar clickurile sunt oricum programate pe ceasul audio, deci rămân precise.
    // Rata fixată la cea a plăcii (M-Track Duo = 48 kHz) ca iOS să nu mai convertească în timp real.
    this.ctxInfo = '';
    const tries = [
      [{ latencyHint: 'playback', sampleRate: 48000 }, 'playback@48k'],
      [{ latencyHint: 'playback' }, 'playback'],
      [undefined, 'implicit'],
    ];
    for (const [opts, label] of tries) {
      try { this.ctx = opts ? new AC(opts) : new AC(); this.ctxInfo = label; break; }
      catch (e) { console.warn('AudioContext', label, e && e.name); this.ctx = null; }
    }
    this.createdAt = performance.now();
    this.stalled = false; this._downAt = 0; this._advAt = 0; this._lastT = -1;
    this.suspect = false; this._runT0 = 0; // un context nou pornește de la ora 0
    const c = this.ctx;
    c.onstatechange = () => {
      if (c !== this.ctx) return;
      if (c.state === 'running') this._runT0 = c.currentTime;          // repornit → încă o rampă de încălzire
      else if (c.state !== 'closed') this.suspect = true; // întrerupt de sistem (ecran stins, apel, Siri)
    };
    this.out = this.ctx.createGain();
    this.out.gain.value = curve(this.vol.master);
    this.merger = null;
    this._route();
    // count-in: trei registre diferite, ca să se audă clar în ce fază ești
    //   pregătire = „tok” grav, de lemn (wood block)   — toți timpii identici
    //   bețe      = „clac” mediu, sec, de rim-click     — toți timpii identici
    //   piesa     = tick-urile înalte (cu accent pe timpul 1)
    this.buffers = {
      // „Clasic”: tick fin și scurt (~30 ms). Curat, dar cu puțină energie: se pierde ușor sub trupă.
      classic: {
        accent: this._tone(1760, 0.038, 0.12, 0.35),
        beat: this._tone(1320, 0.030, 0.10, 0.28),
        sub: this._tone(990, 0.018, 0.06, 0.20),
        ciPrep: this._wood(300, 0.035, 0.12, 0.25, 600),
        ciStick: this._wood(760, 0.022, 0.10, 0.9, 2600),
      },
      // „Scenă”: același vârf (−0,2 dBFS), dar sună de ~2,5× mai mult și e saturat ușor (tanh),
      // deci duce mult mai multă energie: ~9 dB mai tare la ureche decât „Clasic”, la aceleași volume.
      stage: {
        accent: this._sat(this._tone(1760, 0.08, 0.15, 0.2), 3),
        beat: this._sat(this._tone(1320, 0.07, 0.13, 0.2), 3),
        sub: this._sat(this._tone(990, 0.04, 0.09, 0.15), 2.5),
        ciPrep: this._sat(this._wood(300, 0.07, 0.16, 0.25, 600), 3),
        ciStick: this._sat(this._wood(760, 0.045, 0.13, 0.9, 2600), 3),
      },
    };
    this._applyAlive();
  }

  // Ține ieșirea audio trează cât timp aplicația e deschisă: un zgomot la −80 dB (inaudibil).
  // Fără el, după o pauză de liniște telefonul, DAC-ul sau AirPods adorm ieșirea, iar primul click
  // de după START se aude înăbușit (rampa de trezire) sau deloc.
  keepAlive(on) { this._alive = !!on; this._applyAlive(); }
  _applyAlive() {
    if (this._ka) { try { this._ka.stop(); } catch (e) { /* ignore */ } try { this._ka.disconnect(); } catch (e) { /* ignore */ } this._ka = null; }
    if (!this._alive || !this.ctx) return;
    try {
      const sr = this.ctx.sampleRate, buf = this.ctx.createBuffer(1, sr, sr), d = buf.getChannelData(0);
      let seed = 777;
      for (let i = 0; i < sr; i++) { seed = (seed * 16807) % 2147483647; d[i] = (seed / 1073741823.5 - 1) * 0.0001; }
      const src = this.ctx.createBufferSource();
      src.buffer = buf; src.loop = true; src.connect(this.ctx.destination); src.start(0);
      this._ka = src;
    } catch (e) { /* ignore */ }
  }

  // Saturație moale: ridică energia sunetului fără să depășească vârful (re-normalizat la PEAK).
  _sat(buf, drive) {
    const d = buf.getChannelData(0);
    let peak = 0;
    for (let i = 0; i < d.length; i++) { d[i] = Math.tanh(d[i] * drive); peak = Math.max(peak, Math.abs(d[i])); }
    if (peak > 0) for (let i = 0; i < d.length; i++) d[i] *= PEAK / peak;
    return buf;
  }

  // Sunet „de lemn”: ton scurt cu atac instant + un pocnet de zgomot filtrat (noise) în jurul lui `nz` Hz.
  // `noise` = cât de mult pocnet față de ton (0 = doar ton). Normalizat la vârf, ca tick-urile.
  _wood(freq, decay, dur, noise, nz) {
    const sr = this.ctx.sampleRate;
    const n = Math.floor(sr * dur);
    const buf = this.ctx.createBuffer(1, n, sr);
    const d = buf.getChannelData(0);
    let seed = 4242;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 1073741823.5 - 1; };
    // rezonator simplu (filtru trece-bandă pe zgomot) → pocnetul are o culoare, nu e sâsâit
    const w = 2 * Math.PI * nz / sr, r = 0.985;
    let y1 = 0, y2 = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const att = Math.min(1, t / 0.0008);
      const tone = (Math.sin(2 * Math.PI * freq * t) * 0.85 + Math.sin(2 * Math.PI * freq * 2.76 * t) * 0.15) * Math.exp(-t / decay);
      const x = rnd() * Math.exp(-t / 0.004);
      const y = x + 2 * r * Math.cos(w) * y1 - r * r * y2;
      y2 = y1; y1 = y;
      d[i] = (tone + y * 0.12 * noise) * att;
    }
    let peak = 0;
    for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(d[i]));
    if (peak > 0) for (let i = 0; i < n; i++) d[i] *= PEAK / peak;
    const f = Math.min(n, Math.floor(sr * 0.006));
    for (let i = 0; i < f; i++) d[n - 1 - i] *= i / f;
    return buf;
  }

  // Ton moale: sinus pur, atac lent (4 ms), fără armonici înalte
  _soft(freq, decay, dur) {
    const sr = this.ctx.sampleRate;
    const n = Math.floor(sr * dur);
    const buf = this.ctx.createBuffer(1, n, sr);
    const d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const att = Math.min(1, t / 0.004);
      d[i] = Math.sin(2 * Math.PI * freq * t) * att * Math.exp(-t / decay) * 0.8;
    }
    const f = Math.min(n, Math.floor(sr * 0.01));
    for (let i = 0; i < f; i++) d[n - 1 - i] *= i / f;
    return buf;
  }

  // Trebuie apelat dintr-un gest al utilizatorului (tap / tastă).
  // Pe iOS, după o pauză contextul audio poate rămâne „suspended”/„interrupted”
  // și resume() nu se mai rezolvă — atunci îl refacem, tot în gestul curent.
  async unlock() {
    // iOS 17+: ignoră comutatorul de silențios pentru sunetul aplicației
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) { /* ignore */ }
    if (!this.ctx || this.ctx.state === 'closed') this._create();
    else if (this.stalled || (this.suspect && !this.active.size) || (this.ctx.state !== 'running' && performance.now() - this.createdAt > 1500)) {
      // ceas înghețat, context care nu mai pornește sau revenire după ecran stins: îl refacem, tot în gestul curent
      const old = this.ctx;
      this._create();
      try { old.close(); } catch (e) { /* ignore */ }
    }
    if (this.ctx.state !== 'running') {
      try { this.ctx.resume(); } catch (e) { /* ignore */ }
    }
    // buffer mut — deblochează ieșirea audio pe iOS
    try {
      const b = this.ctx.createBuffer(1, 1, this.ctx.sampleRate);
      const s = this.ctx.createBufferSource();
      s.buffer = b; s.connect(this.ctx.destination); s.start(0);
    } catch (e) { /* ignore */ }
    // așteptăm pornirea, dar niciodată la nesfârșit
    if (this.ctx.state !== 'running') {
      const ctx = this.ctx;
      await new Promise(res => {
        const t = setTimeout(res, 600);
        ctx.addEventListener('statechange', function h() { if (ctx.state === 'running') { clearTimeout(t); ctx.removeEventListener('statechange', h); res(); } });
      });
    }
    return this._ticking();
  }

  // Confirmă că ceasul audio chiar avansează (nu doar că starea e „running”).
  async _ticking() {
    const c = this.ctx;
    if (!c || c.state !== 'running') return false;
    if (!this.stalled && performance.now() - this._advAt < 900) return true; // văzut mergând adineauri
    const t = c.currentTime;
    for (let i = 0; i < 8; i++) {
      await new Promise(res => setTimeout(res, 25));
      if (c !== this.ctx) return this.ready;
      if (c.currentTime > t) { this.stalled = false; this._downAt = 0; this._advAt = performance.now(); return true; }
    }
    this.stalled = true;
    return false;
  }

  // Pe ce canal iese clickul: 'both' (implicit), 'left' sau 'right'.
  // Un singur canal ajută când intri cu un cablu stereo într-o intrare balansată
  // (acolo semnalul identic pe stânga și dreapta se anulează).
  _route() {
    if (!this.ctx) return;
    try { this.out.disconnect(); } catch (e) { /* ignore */ }
    if (this.merger) { try { this.merger.disconnect(); } catch (e) { /* ignore */ } this.merger = null; }
    const ch = this.vol.ch;
    if (ch === 'left' || ch === 'right') {
      this.merger = this.ctx.createChannelMerger(2);
      this.out.connect(this.merger, 0, ch === 'left' ? 0 : 1);
      this.merger.connect(this.ctx.destination);
    } else this.out.connect(this.ctx.destination);
  }
  setChannel(ch) {
    this.vol.ch = ch === 'left' || ch === 'right' ? ch : 'both';
    this._route();
  }

  setMaster(v) {
    this.vol.master = v;
    if (this.out) this.out.gain.setTargetAtTime(curve(v), this.ctx.currentTime, 0.02);
  }

  // Ton scurt, curat (sinus + armonica 2 + un transient fin) — tip „tick” Ableton, nu agresiv
  _tone(freq, decay, dur, transient) {
    const sr = this.ctx.sampleRate;
    const n = Math.floor(sr * dur);
    const buf = this.ctx.createBuffer(1, n, sr);
    const d = buf.getChannelData(0);
    let seed = 12345;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 1073741823.5 - 1; };
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const att = Math.min(1, t / 0.0006);
      const env = att * Math.exp(-t / decay);
      const tone = Math.sin(2 * Math.PI * freq * t) * 0.82 + Math.sin(2 * Math.PI * freq * 2 * t) * 0.18;
      const click = rnd() * Math.exp(-t / 0.0012) * transient;
      d[i] = tone * env + click * att;
    }
    // normalizăm la vârf: fiecare click pleacă de la nivelul maxim, volumele îl coboară de acolo
    let peak = 0;
    for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(d[i]));
    if (peak > 0) for (let i = 0; i < n; i++) d[i] *= PEAK / peak;
    // fade-out final ca să nu pocnească
    const f = Math.min(n, Math.floor(sr * 0.005));
    for (let i = 0; i < f; i++) d[n - 1 - i] *= i / f;
    return buf;
  }

  play(kind, time, level) {
    if (!this.ctx || level <= 0.0001) return;
    const set = this.buffers[this.vol.tone === 'classic' ? 'classic' : 'stage'];
    const src = this.ctx.createBufferSource();
    src.buffer = set[kind];
    const g = this.ctx.createGain();
    g.gain.value = curve(level);
    src.connect(g); g.connect(this.out);
    src.start(Math.max(time, this.ctx.currentTime));
    return src;
  }

  // Diagnostic (ce a negociat iOS cu placa): rată, latență de bază, latență de ieșire.
  diag() {
    const c = this.ctx;
    if (!c) return 'Audio: contextul nu e creat încă (apasă „Probează” întâi)';
    const ms = v => v == null ? '—' : (v * 1000).toFixed(1) + ' ms';
    return `Audio: ${c.sampleRate} Hz · ${this.ctxInfo || '?'} · stare ${c.state}\nbaseLatency ${ms(c.baseLatency)} · outputLatency ${ms(c.outputLatency)}`;
  }

  now() { return this.ctx ? this.ctx.currentTime : 0; }
  // momentul care se AUDE acum (compensat cu latența ieșirii)
  audibleNow() {
    if (!this.ctx) return 0;
    const lat = (this.ctx.outputLatency || 0) || (this.ctx.baseLatency || 0);
    return this.ctx.currentTime - lat;
  }
}

// 0…1 → câștig; pătratul dă un slider care se simte liniar la ureche. Niciodată peste 1.
function curve(v) { v = Math.max(0, Math.min(1, v)); return v * v; }

// ---------- Timer în Worker (nu e frânat de randare) ----------
// Un singur Worker pentru toată aplicația, oricâte playere apar (scenă, probă de tempo, metronom).
const tickSubs = new Set();
let tickSrc = null;
function tickAll() { tickSubs.forEach(f => { try { f(); } catch (e) { console.error(e); } }); }
function tickSource() {
  if (tickSrc) return tickSrc;
  try {
    const code = `let t=null;onmessage=e=>{if(e.data==='start'){clearInterval(t);t=setInterval(()=>postMessage(0),${LOOKAHEAD_MS});}else{clearInterval(t);t=null;}}`;
    const w = new Worker(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
    w.onmessage = tickAll;
    tickSrc = { start: () => w.postMessage('start'), stop: () => w.postMessage('stop') };
  } catch (e) {
    let t = null;
    tickSrc = { start: () => { clearInterval(t); t = setInterval(tickAll, LOOKAHEAD_MS); }, stop: () => { clearInterval(t); t = null; } };
  }
  return tickSrc;
}
export function makeTicker(cb) {
  return {
    start() { const was = tickSubs.size; tickSubs.add(cb); if (!was) tickSource().start(); },
    stop() { if (tickSubs.delete(cb) && !tickSubs.size) tickSource().stop(); },
  };
}

/*
  Player — rulează o piesă:
    count-in: `countPrep` timpi de pregătire + `countSticks` timpi bătuți cu bețele
    apoi secțiunile; secțiunile „deschise” se repetă măsură cu măsură până la armare.
  Armare: la apăsare în măsura k a unei secțiuni deschise, măsura k devine ultima
    (se termină măsura curentă, apoi intră secțiunea următoare).

  Evenimente către UI (sincronizate cu ce se aude):
    {kind:'prep', i, total} | {kind:'sticks', i, total} |
    {kind:'beat', sec, bar, beat, downbeat} | {kind:'end'}
*/
export class Player {
  constructor(engine, { onBeat, onEnd } = {}) {
    this.engine = engine;
    this.onBeat = onBeat || (() => {});
    this.onEnd = onEnd || (() => {});
    this.ticker = makeTicker(() => this._schedule());
    this.playing = false;
    this.queue = [];
    this.current = null;     // ultimul eveniment auzit
    this.lastBeatTime = -1;
    this.armed = null;       // {sec, bar}
  }

  load(song) {
    this.stop();
    this.song = song;
  }

  async start() {
    if (!this.song) return false;
    if (!this.engine.ready) await this.engine.unlock();
    const s = this.song;
    this.spb = 60 / s.bpm;
    this.pos = s.countPrep > 0 ? { phase: 'prep', i: 0 }
      : s.countSticks > 0 ? { phase: 'sticks', i: 0 }
      : { phase: 'song', sec: 0, bar: 0, beat: 0 };
    if (this.pos.phase === 'song' && !s.sections.length) return false;
    this.armed = null;
    this.queue = [];
    this.current = null;
    this.lastBeatTime = -1;
    // primul timp nu cade în rampa de pornire a ieșirii (altfel se aude înăbușit)
    this.nextTime = Math.max(this.engine.now() + 0.08, this.engine.warmAt());
    this.playing = true;
    this.engine.markActive(this, true);
    this._schedule();
    this.ticker.start();
    return true;
  }

  stop() {
    this.playing = false;
    this.ticker.stop();
    this.engine.markActive(this, false);
    // clickurile deja programate (până la ~0,1 s înainte) nu mai trebuie să se audă după STOP
    for (const ev of this.queue) (ev.srcs || []).forEach(x => { try { x.stop(); } catch (e) { /* ignore */ } });
    this.queue = [];
    this.armed = null;
  }

  // Apelat de butonul GO. Returnează: 'armed' | 'already' | 'ignored'
  arm() {
    if (!this.playing) return 'ignored';
    const c = this.current;
    if (!c || c.kind !== 'beat') return 'ignored';
    const sec = this.song.sections[c.sec];
    if (!sec || !sec.open) return 'ignored';
    if (this.armed && this.armed.sec === c.sec) return 'already';
    this.armed = { sec: c.sec, bar: c.bar };
    // Dacă programatorul a trecut deja (cu ~0,1 s înainte) în măsura următoare a secțiunii,
    // retragem bătăile acelea încă neauzite și sărim direct la secțiunea următoare.
    const p = this.pos;
    if (this.playing && p.phase === 'song' && p.sec === c.sec && p.bar > c.bar) {
      const keep = [];
      let firstTime = null;
      for (const ev of this.queue) {
        if (ev.kind === 'beat' && ev.sec === c.sec && ev.bar > c.bar) {
          if (firstTime === null) firstTime = ev.time;
          (ev.srcs || []).forEach(x => { try { x.stop(); } catch (e) { /* ignore */ } });
        } else keep.push(ev);
      }
      this.queue = keep;
      if (firstTime !== null) this.nextTime = firstTime;
      p.sec = c.sec + 1; p.bar = 0; p.beat = 0;
      if (p.sec >= this.song.sections.length) p.phase = 'done';
      this._schedule();
    }
    return 'armed';
  }
  disarm() {
    if (!this.armed) return false;
    // nu mai putem anula dacă ultima măsură a început deja
    const c = this.current;
    if (c && c.kind === 'beat' && c.sec === this.armed.sec && c.bar >= this.armed.bar) return false;
    this.armed = null;
    return true;
  }

  _schedule() {
    if (!this.playing) return;
    const horizon = this.engine.now() + SCHEDULE_AHEAD;
    while (this.playing && this.nextTime < horizon) {
      const ev = this._step();
      ev.time = this.nextTime;
      this.queue.push(ev);
      if (ev.kind === 'end') { this.playing = false; this.ticker.stop(); this.engine.markActive(this, false); break; }
      ev.srcs = this._sound(ev);
      this.nextTime += this.spb;
    }
  }

  _sound(ev) {
    const v = this.engine.vol;
    const t = ev.time;
    const out = [];
    const play = (k, tt, l) => { const x = this.engine.play(k, tt, l); if (x) out.push(x); };
    // count-in: mereu la volumul accentului, ca să se audă chiar dacă timpii 2-4 sunt pe 0
    const ci = Math.max(v.accent, v.beat, 0.5);
    // fără accent pe timpul 1 la count-in: toți timpii identici, diferă doar sunetul între pregătire și bețe
    if (ev.kind === 'prep') play('ciPrep', t, ci);
    else if (ev.kind === 'sticks') play('ciStick', t, ci);
    else if (ev.kind === 'beat') {
      if (ev.downbeat) play('accent', t, v.accent);
      else play('beat', t, v.beat);
    }
    if (ev.kind === 'beat' && v.sub > 0) {
      play('sub', t + this.spb / 2, v.sub);
    }
    return out;
  }

  _step() {
    const s = this.song, p = this.pos;
    if (p.phase === 'prep') {
      const ev = { kind: 'prep', i: p.i, total: s.countPrep };
      if (++p.i >= s.countPrep) Object.assign(this.pos, s.countSticks > 0 ? { phase: 'sticks', i: 0 } : { phase: 'song', sec: 0, bar: 0, beat: 0 });
      if (this.pos.phase === 'song' && !s.sections.length) this.pos.phase = 'done';
      return ev;
    }
    if (p.phase === 'sticks') {
      const ev = { kind: 'sticks', i: p.i, total: s.countSticks };
      if (++p.i >= s.countSticks) Object.assign(this.pos, { phase: s.sections.length ? 'song' : 'done', sec: 0, bar: 0, beat: 0 });
      return ev;
    }
    if (p.phase === 'song') {
      const ev = { kind: 'beat', sec: p.sec, bar: p.bar, beat: p.beat, downbeat: p.beat === 0 };
      p.beat++;
      if (p.beat >= s.num) {
        p.beat = 0;
        const sec = s.sections[p.sec];
        let next;
        if (sec.open) next = !!(this.armed && this.armed.sec === p.sec && p.bar >= this.armed.bar);
        else next = p.bar + 1 >= sec.bars;
        if (next) {
          p.sec++; p.bar = 0;
          if (p.sec >= s.sections.length) p.phase = 'done';
        } else p.bar++;
      }
      return ev;
    }
    return { kind: 'end' };
  }

  // Apelat din requestAnimationFrame: livrează evenimentele care se aud acum
  update() {
    const now = this.engine.audibleNow();
    while (this.queue.length && this.queue[0].time <= now) {
      const ev = this.queue.shift();
      if (ev.kind === 'end') {
        this.current = ev;
        this.onEnd();
        return;
      }
      this.current = ev;
      this.lastBeatTime = ev.time;
      this.onBeat(ev);
    }
  }

  get active() { return this.playing || this.queue.length > 0; }
}
