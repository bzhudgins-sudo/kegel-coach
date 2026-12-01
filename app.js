/* Kegel Coach — static, offline, private pelvic floor trainer. */
(() => {
'use strict';
const D = window.KC_DATA;
const KEY = 'kegel-coach-v1';
const params = new URLSearchParams(location.search);
// Fast mode for testing/demo: ?speed=20 runs timers 20x faster.
const SPEED = Math.max(1, Math.min(500, Number(params.get('speed')) || 1));
const TOTAL_LEVELS = 30;
const KEGEL_TYPES = ['plan', 'custom', 'quick'];
const DOW = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const ICS_DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

/* ---------- utils ---------- */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
const dayKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseDay = k => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (k, n) => { const d = parseDay(k); d.setDate(d.getDate() + n); return dayKey(d); };
const today = () => dayKey();
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const fmtDur = s => { s = Math.round(s); const m = Math.floor(s / 60), r = s % 60; return m ? `${m}m ${pad(r)}s` : `${r}s`; };
const fmtMin = s => { const m = Math.round(s / 60); return m < 1 ? '<1 min' : `${m} min`; };
const uid = () => Math.random().toString(36).slice(2, 10);
const hashStr = s => { let h = 2166136261; for (const c of s) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };

/* ---------- state ---------- */
const defaults = () => ({
  v: 1,
  profile: { onboarded: false, program: 'male', goal: 'general' },
  settings: { difficulty: 1, sound: true, volume: 0.6, ticks: true, vibrate: true, voice: false, leadIn: 3, restBetween: 8,
    theme: 'auto', wakeLock: true, discreet: false, fastTrack: false, installTipHidden: false },
  plan: { unlocked: 1, adapt: 1, completions: {}, lastAdvance: '' },
  history: [], measurements: [],
  reminders: { enabled: false, times: ['08:00'], days: [0, 1, 2, 3, 4, 5, 6], snoozeUntil: 0, fired: {} },
  vacations: [], custom: [], challenges: {}, journal: [], read: []
});
function load() {
  const base = defaults();
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (raw && typeof raw === 'object') return merge(base, raw);
  } catch (e) { /* corrupted: start fresh */ }
  return base;
}
function merge(base, raw) {
  const out = { ...base };
  for (const k of Object.keys(raw)) {
    if (base[k] && typeof base[k] === 'object' && !Array.isArray(base[k]) && raw[k] && typeof raw[k] === 'object' && !Array.isArray(raw[k])) out[k] = { ...base[k], ...raw[k] };
    else out[k] = raw[k];
  }
  return out;
}
let S = load();
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { toast('Could not save: storage is full or blocked.'); } };

/* ---------- plan generation ---------- */
const stageOf = L => D.stages.find(s => L >= s.from && L <= s.to) || D.stages[0];
function levelBlocks(L, program) {
  const fem = program === 'female';
  const b = [];
  b.push({ type: 'breathe', reps: 2, on: 4, off: 5 });
  const sq = Math.min(10, 3 + Math.floor((L - 1) / 3));
  b.push({ type: 'squeeze', reps: Math.min(15, 6 + Math.floor(L / 3)), on: sq, off: sq });
  b.push({ type: 'quick', reps: Math.min(30, (fem ? 8 : 10) + L), on: 1, off: 1 });
  if (L >= (fem ? 3 : 4)) b.push({ type: 'hold', reps: 2 + Math.floor(L / 10), on: Math.min(30, (fem ? 8 : 6) + Math.round(L * 0.8)), off: 10 });
  if (L >= 10) b.push({ type: 'elevator', reps: 1 + Math.floor(L / 12), on: 2, off: 6 });
  if (L >= 16) b.push({ type: 'quick', reps: Math.min(25, 6 + Math.floor(L / 2)), on: 1, off: 1 });
  b.push({ type: 'push', reps: 3 + Math.floor(L / 6), on: Math.min(6, 3 + Math.floor(L / 8)), off: 5 });
  return b;
}
function scaleBlocks(blocks, k) {
  return blocks.map(b => {
    const c = { ...b };
    if (['squeeze', 'hold', 'push', 'elevator'].includes(b.type)) {
      c.on = Math.max(1, Math.round(b.on * k));
      c.off = Math.max(2, Math.round(b.off * k));
    } else if (b.type === 'quick') c.reps = Math.max(4, Math.round(b.reps * k));
    return c;
  });
}
const planK = () => clamp(S.settings.difficulty * S.plan.adapt, 0.5, 2);
const planBlocks = L => scaleBlocks(levelBlocks(L, S.profile.program), planK());
function blockText(b) {
  const n = D.exercises[b.type]?.name || b.type;
  if (b.type === 'elevator') return `${n}: ${b.reps} × 3 floors up and down, ${b.on}s per floor`;
  if (b.type === 'breathe') return `${n}: ${b.reps} slow breaths`;
  return `${n}: ${b.reps} × ${b.on}s ${b.type === 'push' ? 'release' : 'squeeze'}, ${b.off}s relax`;
}
function buildPhases(blocks, opt = {}) {
  const lead = opt.leadIn ?? S.settings.leadIn, rest = opt.restBetween ?? S.settings.restBetween;
  const cues = D.cues[S.profile.program] || D.cues.male;
  const P = [];
  if (lead > 0) P.push({ kind: 'ready', dur: lead, label: 'Get ready', cue: blocks[0] ? D.exercises[blocks[0].type]?.desc : '', scale: 0.9, block: 0 });
  blocks.forEach((b, bi) => {
    const ex = D.exercises[b.type] || { name: b.type, desc: '' };
    const base = { block: bi, blockName: ex.name };
    if (bi > 0 && rest > 0) P.push({ ...base, kind: 'rest', dur: rest, label: 'Rest', cue: `Next: ${ex.name}. ${ex.desc}`, scale: 0.88 });
    for (let r = 1; r <= b.reps; r++) {
      const rb = { ...base, rep: r, reps: b.reps };
      if (b.type === 'breathe') {
        P.push({ ...rb, kind: 'inhale', dur: b.on, label: 'Breathe in', cue: 'Belly rises, pelvic floor softens and drops.', scale: 1.08 });
        P.push({ ...rb, kind: 'exhale', dur: b.off, label: 'Breathe out', cue: 'Slow exhale, everything stays relaxed.', scale: 0.74 });
      } else if (b.type === 'push') {
        P.push({ ...rb, kind: 'push', dur: b.on, label: 'Release', cue: cues.push, scale: 1.12 });
        P.push({ ...rb, kind: 'release', dur: b.off, label: 'Relax', cue: cues.release, scale: 1 });
      } else if (b.type === 'elevator') {
        [0.86, 0.74, 0.62].forEach((s, f) => P.push({ ...rb, kind: 'contract', dur: b.on, label: `Floor ${f + 1}`, cue: f === 2 ? 'Top floor: full squeeze.' : 'Lift a little more.', scale: s }));
        [0.74, 0.86].forEach((s, f) => P.push({ ...rb, kind: 'contract', dur: b.on, label: `Down to ${2 - f}`, cue: 'Lower slowly, keep control.', scale: s }));
        P.push({ ...rb, kind: 'release', dur: b.off, label: 'Relax', cue: cues.release, scale: 1 });
      } else {
        const lbl = b.type === 'hold' ? 'Hold' : b.type === 'quick' ? 'Squeeze!' : 'Squeeze';
        P.push({ ...rb, kind: 'contract', dur: b.on, label: lbl, cue: b.type === 'hold' ? 'Steady, about half effort. Keep breathing.' : cues.contract, scale: 0.62 });
        P.push({ ...rb, kind: 'release', dur: b.off, label: 'Relax', cue: cues.release, scale: 1 });
      }
    }
  });
  return P;
}
const totalSec = P => P.reduce((a, p) => a + p.dur, 0);
function intervalPhases(list, restSec) {
  const P = [{ kind: 'ready', dur: S.settings.leadIn || 3, label: 'Get ready', cue: `First: ${list[0].name}. ${list[0].desc}`, scale: 0.9, block: 0 }];
  list.forEach((x, i) => {
    if (i > 0 && restSec) P.push({ kind: 'rest', dur: restSec, label: 'Rest', cue: `Next: ${x.name}. ${x.desc}`, scale: 0.88, block: i, blockName: x.name });
    P.push({ kind: 'work', dur: x.sec, label: x.name, cue: x.desc, scale: 1, block: i, blockName: x.name, rep: i + 1, reps: list.length });
  });
  return P;
}
function breathePhases(style, minutes) {
  const pat = style === 'box' ? [['inhale', 4, 'Breathe in', 1.08], ['holdb', 4, 'Hold', 1.08], ['exhale', 4, 'Breathe out', 0.74], ['holdb', 4, 'Hold', 0.74]]
    : [['inhale', 4, 'Breathe in', 1.08], ['exhale', 6, 'Breathe out', 0.74]];
  const cyc = pat.reduce((a, p) => a + p[1], 0);
  const n = Math.max(1, Math.round(minutes * 60 / cyc));
  const P = [{ kind: 'ready', dur: 3, label: 'Get ready', cue: 'Get comfortable. Let your shoulders and jaw soften.', scale: 0.9, block: 0 }];
  for (let i = 1; i <= n; i++) pat.forEach(([k, d, l, s]) => P.push({ kind: k, dur: d, label: l, scale: s, block: 0, blockName: 'Breathing', rep: i, reps: n,
    cue: k === 'inhale' ? 'Fill your belly. Let the pelvic floor drop.' : k === 'exhale' ? 'Long, slow breath out.' : 'Stay soft and still.' }));
  return P;
}

/* ---------- audio, vibration, voice, wake lock ---------- */
let actx = null;
function audio() {
  if (!actx) { const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return null; try { actx = new AC(); } catch (e) { return null; } }
  if (actx.state === 'suspended') actx.resume().catch(() => {});
  return actx;
}
function tone(freq, dur = 0.18, type = 'sine', delay = 0, volMul = 1) {
  if (!S.settings.sound) return;
  const a = audio(); if (!a) return;
  const vol = clamp(S.settings.volume * volMul, 0.0002, 1);
  const o = a.createOscillator(), g = a.createGain();
  o.type = type; o.frequency.value = freq;
  const t = a.currentTime + delay;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g); g.connect(a.destination);
  o.start(t); o.stop(t + dur + 0.05);
}
const canVibrate = () => typeof navigator.vibrate === 'function';
function buzz(p) { if (S.settings.vibrate && canVibrate()) try { navigator.vibrate(p); } catch (e) {} }
function speak(text) {
  if (!S.settings.voice || !('speechSynthesis' in window)) return;
  try { speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text); u.rate = 1; u.volume = clamp(S.settings.volume * 1.4, 0, 1); speechSynthesis.speak(u); } catch (e) {}
}
function phaseCue(p) {
  switch (p.kind) {
    case 'contract': tone(660, 0.16); tone(880, 0.2, 'sine', 0.12); buzz(p.dur <= 1 ? 120 : 350); break;
    case 'release': tone(440, 0.35); buzz([60, 80, 60]); break;
    case 'push': tone(330, 0.35, 'triangle'); buzz([200, 100, 200]); break;
    case 'inhale': tone(520, 0.4, 'sine', 0, 0.6); buzz(80); break;
    case 'exhale': tone(390, 0.5, 'sine', 0, 0.6); buzz([40, 60, 40]); break;
    case 'work': tone(700, 0.2); tone(940, 0.25, 'sine', 0.15); buzz(400); break;
    case 'rest': case 'holdb': tone(500, 0.15, 'sine', 0, 0.6); buzz(60); break;
    default: break;
  }
  if (p.kind !== 'ready' && !(p.dur <= 1 && p.kind !== 'contract')) speak(p.label.replace('!', ''));
}
const doneSound = () => { [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.3, 'sine', i * 0.13)); buzz([100, 60, 100, 60, 300]); };
let wakeLock = null;
async function lockScreen() {
  if (!S.settings.wakeLock || !('wakeLock' in navigator)) return;
  try { wakeLock = await navigator.wakeLock.request('screen'); } catch (e) { wakeLock = null; }
}
function unlockScreen() { try { wakeLock && wakeLock.release(); } catch (e) {} wakeLock = null; }

/* ---------- player ---------- */
const PL = { on: false };
window.__kcLog = [];
function startSession(spec) {
  audio();
  Object.assign(PL, { on: true, spec, phases: spec.phases, i: -1, el: 0, paused: false, autoPaused: false, last: performance.now(), total: totalSec(spec.phases) });
  window.__kcLog = [];
  $('#player').classList.remove('hidden');
  $('#player').classList.toggle('discreet', !!S.settings.discreet);
  $('#pTitle').textContent = spec.title;
  $('#pPause').textContent = 'Pause';
  $('#pSound').textContent = S.settings.sound ? '🔔' : '🔕';
  $('#banner').innerHTML = '';
  document.body.style.overflow = 'hidden';
  lockScreen();
  enterPhase(0);
  clearInterval(PL.timer);
  PL.timer = setInterval(tick, 40);
}
function enterPhase(i) {
  PL.i = i; PL.el = 0;
  const p = PL.phases[i];
  window.__kcLog.push({ i, kind: p.kind, dur: p.dur, label: p.label, real: performance.now() });
  const orb = $('#pOrb');
  const tr = p.dur <= 1 ? 0.3 : Math.min(1.2, p.dur * 0.35);
  orb.style.transitionDuration = `${tr / Math.min(SPEED, 4)}s, .6s`;
  orb.style.transform = `translate(-50%,-50%) scale(${p.scale ?? 1})`;
  orb.className = 'orb ' + ({ contract: 'contract', push: 'push', rest: 'rest', ready: 'rest', exhale: 'contract', work: 'contract' }[p.kind] || '');
  $('#pPhase').textContent = p.label;
  $('#pCue').textContent = p.cue || '';
  $('#pMeta').textContent = p.blockName ? `${p.blockName}${p.reps ? ` · ${p.rep} of ${p.reps}` : ''}` : '';
  const nx = PL.phases.slice(i + 1).find(q => q.blockName && q.blockName !== p.blockName);
  $('#pNext').textContent = nx ? `Up next: ${nx.blockName}` : 'Last exercise';
  $('#pPrev').disabled = i === 0;
  phaseCue(p);
  paint();
}
function tick() {
  if (!PL.on) return;
  const n = performance.now();
  const d = (n - PL.last) * SPEED; PL.last = n;
  if (PL.paused) return;
  let p = PL.phases[PL.i];
  const prevLeft = Math.ceil((p.dur * 1000 - PL.el) / 1000);
  PL.el += d;
  while (PL.el >= p.dur * 1000) {
    const carry = PL.el - p.dur * 1000;
    if (PL.i + 1 >= PL.phases.length) { finishSession(); return; }
    enterPhase(PL.i + 1); PL.el = carry; p = PL.phases[PL.i];
  }
  const left = Math.ceil((p.dur * 1000 - PL.el) / 1000);
  if (left !== prevLeft && left >= 1 && left <= 3) {
    if (p.kind === 'ready') tone(800, 0.06, 'sine', 0, 0.4);
    else if (S.settings.ticks && p.dur >= 5) tone(1200, 0.05, 'square', 0, 0.25);
  }
  paint();
}
function paint() {
  const p = PL.phases[PL.i]; if (!p) return;
  const left = Math.max(0, Math.ceil((p.dur * 1000 - PL.el) / 1000));
  $('#pCount').textContent = left;
  $('#pArc').style.strokeDashoffset = String(578 * (1 - clamp(PL.el / (p.dur * 1000), 0, 1)));
  const doneBefore = PL.phases.slice(0, PL.i).reduce((a, q) => a + q.dur, 0) + PL.el / 1000;
  $('#pBar').style.width = `${clamp(doneBefore / PL.total * 100, 0, 100)}%`;
}
function stopPlayer() {
  PL.on = false; clearInterval(PL.timer);
  $('#player').classList.add('hidden');
  document.body.style.overflow = '';
  unlockScreen();
  try { speechSynthesis.cancel(); } catch (e) {}
}
function finishSession() {
  const spec = PL.spec; const secs = PL.total;
  stopPlayer(); doneSound();
  const entry = { id: uid(), ts: Date.now(), date: today(), type: spec.type, name: spec.title, sec: Math.round(secs), done: true };
  if (spec.level) entry.level = spec.level;
  S.history.push(entry);
  let unlockedMsg = '';
  if (spec.type === 'plan') {
    const L = spec.level;
    S.plan.completions[L] = (S.plan.completions[L] || 0) + 1;
    if (L === S.plan.unlocked && L < TOTAL_LEVELS) {
      if (S.settings.fastTrack || S.plan.lastAdvance !== today()) {
        S.plan.unlocked = L + 1; S.plan.lastAdvance = today();
        unlockedMsg = `<p class="chip" id="unlockMsg">Level ${L + 1} unlocked</p>`;
      } else unlockedMsg = `<p class="muted small" id="unlockMsg">Level ${L + 1} unlocks with your next workout tomorrow. Rest days help muscles adapt. (Turn on Fast track in Settings to skip the wait.)</p>`;
    } else if (L === TOTAL_LEVELS) unlockedMsg = `<p class="chip">You've completed the whole plan. Keep training at Level 30 to maintain your strength.</p>`;
  }
  save();
  const st = streak();
  const fb = spec.type === 'plan' ? `<h3 style="margin-top:16px">How did that feel?</h3>
    <div class="grid3"><button class="btn" data-fb="easy" data-id="${entry.id}">Too easy</button><button class="btn" data-fb="right" data-id="${entry.id}">Just right</button><button class="btn" data-fb="hard" data-id="${entry.id}">Too hard</button></div>
    <p class="muted small">Your answer fine-tunes the length of future workouts.</p>` : `<button class="btn primary block" data-close>Done</button>`;
  openModal(`<div id="doneSheet" style="text-align:center"><div style="font-size:44px;color:var(--accent)">✓</div><h2 style="margin:4px 0">Session complete</h2>
    <p class="muted">${esc(spec.title)} · ${fmtDur(secs)}</p>
    <div class="grid2" style="margin:14px 0"><div class="stat"><b id="doneStreak">${st}</b><span>day streak</span></div><div class="stat"><b>${S.history.filter(h => h.done).length}</b><span>total sessions</span></div></div>
    ${unlockedMsg}${fb}</div>`);
  render();
}
function endEarly() {
  PL.paused = true; $('#pPause').textContent = 'Resume';
  openModal(`<h2>End this session?</h2><p class="muted">This session won't count toward your streak or plan.</p>
    <div class="grid2"><button class="btn" data-close data-act="resume">Keep going</button><button class="btn danger" data-act="endnow">End</button></div>`);
}
function bindPlayer() {
  $('#pPause').onclick = () => { PL.paused = !PL.paused; PL.last = performance.now(); $('#pPause').textContent = PL.paused ? 'Resume' : 'Pause'; if (!PL.paused) audio(); };
  $('#pSkip').onclick = () => { if (PL.i + 1 >= PL.phases.length) finishSession(); else enterPhase(PL.i + 1); };
  $('#pPrev').onclick = () => { if (PL.el > 1500 || PL.i === 0) { PL.el = 0; paint(); } else enterPhase(PL.i - 1); };
  $('#pClose').onclick = endEarly;
  $('#pSound').onclick = () => { S.settings.sound = !S.settings.sound; save(); $('#pSound').textContent = S.settings.sound ? '🔔' : '🔕'; };
  $('#pDiscreet').onclick = () => { $('#player').classList.toggle('discreet'); };
  document.addEventListener('visibilitychange', () => {
    if (!PL.on) return;
    if (document.hidden) { if (!PL.paused) { PL.paused = true; PL.autoPaused = true; $('#pPause').textContent = 'Resume'; } }
    else { lockScreen(); if (PL.autoPaused) { PL.autoPaused = false; toast('Paused while the app was in the background. Tap Resume.'); } }
  });
}

/* ---------- stats ---------- */
const kegelDays = () => new Set(S.history.filter(h => h.done && KEGEL_TYPES.includes(h.type)).map(h => h.date));
const isVac = k => S.vacations.some(v => k >= v.from && (!v.to || k <= v.to));
function streak() {
  const days = kegelDays(); let k = today(), n = 0;
  if (!days.has(k)) k = addDays(k, -1);
  for (let g = 0; g < 4000; g++) {
    if (days.has(k)) n++; else if (!isVac(k)) break;
    k = addDays(k, -1);
  }
  return n;
}
function bestStreak() {
  const days = kegelDays(); const sorted = [...days].sort(); if (!sorted.length) return 0;
  let best = 0, cur = 0, k = sorted[0]; const end = today();
  for (let g = 0; g < 4000 && k <= end; g++) {
    if (days.has(k)) { cur++; best = Math.max(best, cur); } else if (!isVac(k) && k !== end) cur = 0;
    k = addDays(k, 1);
  }
  return best;
}
const doneToday = () => kegelDays().has(today());
const weekCount = () => { const from = addDays(today(), -6); return S.history.filter(h => h.done && h.date >= from).length; };
const totalMinutes = () => S.history.filter(h => h.done).reduce((a, h) => a + (h.sec || 0), 0) / 60;

/* ---------- ui helpers ---------- */
function toast(msg, ms = 2600) { const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.add('hidden'), ms); }
function openModal(html) { $('#modalSheet').innerHTML = html; $('#modal').classList.remove('hidden'); }
function closeModal() { $('#modal').classList.add('hidden'); $('#modalSheet').innerHTML = ''; }
function applyTheme() {
  const t = S.settings.theme === 'auto' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : S.settings.theme;
  document.documentElement.dataset.theme = t;
  document.querySelector('meta[name=theme-color]').content = t === 'dark' ? '#0f1a1a' : '#1f6f78';
}
const sw = (name, on) => `<label class="switch"><input type="checkbox" data-set="${name}" ${on ? 'checked' : ''} aria-label="${name}"><i></i></label>`;
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/* ---------- views ---------- */
let calOffset = 0, onbStep = 0, onbData = {};
function setTop(title, back) {
  $('#title').textContent = title;
  $('#topActions').innerHTML = back ? `<a class="btn sm ghost" href="${back}">‹ Back</a>` : '';
}
const parentTab = r => ({ custom: 'explore', insights: 'explore', groin: 'explore', stretch: 'explore', breathe: 'explore', journal: 'explore', challenges: 'explore', check: 'progress', history: 'progress' }[r] || r);
function render() {
  applyTheme();
  const [r, a] = (location.hash.replace(/^#\/?/, '') || 'today').split('/');
  document.querySelectorAll('.tabbar a').forEach(x => x.classList.toggle('on', x.dataset.tab === parentTab(r)));
  const v = $('#view');
  if (!S.profile.onboarded) { $('#tabbar').classList.add('hidden'); setTop('Kegel Coach'); v.innerHTML = onboardingView(); renderBanner(true); return; }
  $('#tabbar').classList.remove('hidden');
  const views = { today: todayView, plan: planView, explore: exploreView, progress: progressView, settings: settingsView,
    custom: () => a ? customEditView(a) : customListView(), insights: () => a ? articleView(a) : insightsView(),
    groin: () => routineView('groin'), stretch: () => routineView('stretch'), breathe: breatheView,
    journal: journalView, challenges: challengesView, check: checkView, history: historyView };
  v.innerHTML = (views[r] || todayView)();
  renderBanner();
  if (r === 'check') bindCheck();
}

function onboardingView() {
  const choice = (k, id, l, s) => `<button class="choice ${onbData[k] === id ? 'on' : ''}" data-act="onb-pick" data-k="${k}" data-v="${id}">${l}<small>${s}</small></button>`;
  const steps = [
    () => `<div class="onb"><div style="font-size:60px;text-align:center;color:var(--accent)">◎</div><h2 style="text-align:center;font-size:24px">Welcome to Kegel Coach</h2>
      <p class="muted" style="text-align:center">A few guided minutes a day to train your pelvic floor. Private and offline: everything stays on this device.</p>
      <div class="card small muted">Kegel Coach is for general wellness and education, not medical advice. If you have pelvic pain, are pregnant, recently gave birth or had surgery, check with your healthcare provider first.</div>
      <button class="btn primary big block" data-act="onb-next" id="onbStart">Get started</button></div>`,
    () => `<div class="onb"><h2>Which program fits you?</h2><p class="muted">This adjusts the exercise mix and the cues you see.</p>
      ${choice('program', 'male', 'Men\u2019s program', 'More quick pulses for control, plus release work')}
      ${choice('program', 'female', 'Women\u2019s program', 'Earlier endurance holds and lift, plus release work')}
      <button class="btn primary big block" data-act="onb-next" ${onbData.program ? '' : 'disabled'}>Continue</button></div>`,
    () => `<div class="onb"><h2>What's your main goal?</h2>${D.goals.map(g => choice('goal', g.id, g.label, g.sub)).join('')}
      <button class="btn primary big block" data-act="onb-next" ${onbData.goal ? '' : 'disabled'}>Continue</button></div>`,
    () => `<div class="onb"><h2>Find the right muscles</h2><div class="card"><p>${esc((D.cues[onbData.program] || D.cues.male).find)}</p>
      <p class="muted small">Breathe normally the whole time. The relax after each squeeze matters as much as the squeeze.</p></div>
      <button class="btn primary big block" data-act="onb-next">Got it</button></div>`,
    () => `<div class="onb"><h2>Where should you start?</h2>
      ${choice('start', 1, 'I\u2019m new to this', 'Start at Level 1')}${choice('start', 4, 'I\u2019ve done kegels before', 'Start at Level 4')}${choice('start', 8, 'I train regularly', 'Start at Level 8')}
      <button class="btn primary big block" data-act="onb-finish" ${onbData.start ? '' : 'disabled'}>Start training</button></div>`
  ];
  return steps[onbStep]();
}

function todaysChallenges() {
  const h = hashStr(today()), n = D.challenges.length, out = [];
  for (let i = 0; out.length < 3 && i < 30; i++) { const c = D.challenges[(h + i * 7919) % n]; if (!out.includes(c)) out.push(c); }
  return out;
}
const chalList = () => { const cd = S.challenges[today()] || [];
  return `<ul class="list">${todaysChallenges().map((c, i) => `<li><button class="check ${cd.includes(i) ? 'on' : ''}" data-act="chal" data-i="${i}" aria-label="Mark done">${cd.includes(i) ? '✓' : ''}</button><span class="grow">${esc(c)}</span></li>`).join('')}</ul>`; };
function todayView() {
  setTop('Today');
  const L = S.plan.unlocked, st = stageOf(L), blocks = planBlocks(L), P = buildPhases(blocks), done = doneToday();
  const cd = S.challenges[today()] || [];
  const art = D.articles[hashStr(today()) % D.articles.length];
  return `
  <div class="card hero" id="todayCard">
    <div class="row between"><span class="chip">Level ${L} · ${st.name}</span><span class="small muted">${st.position}</span></div>
    <h2 style="margin:12px 0 4px;font-size:22px">${done ? 'Done for today ✓' : 'Today\u2019s workout'}</h2>
    <p class="muted">${fmtMin(totalSec(P))} · ${blocks.map(b => D.exercises[b.type].name).filter((x, i, a) => a.indexOf(x) === i).join(', ')}</p>
    <button class="btn primary big block" style="margin-top:12px" data-act="start-plan" data-level="${L}" id="startToday">${done ? 'Train again' : 'Start workout'}</button>
  </div>
  <div class="grid3">
    <div class="stat"><b id="streakNum">${streak()}</b><span>day streak${S.vacations.some(v => !v.to) ? ' 🌴' : ''}</span></div>
    <div class="stat"><b>${weekCount()}</b><span>this week</span></div>
    <div class="stat"><b>${Math.round(totalMinutes())}</b><span>total min</span></div>
  </div>
  <div class="card"><div class="row between"><h3>Daily challenges</h3><span class="small muted">${cd.length}/3</span></div>${chalList()}</div>
  <div class="card"><h3>Quick sessions</h3>
    <div class="grid2" style="margin-top:8px">
      <button class="btn" data-act="quick" data-kind="2">2-min quick</button>
      <button class="btn" data-act="quick" data-kind="release">Release only</button>
      <a class="btn" style="text-align:center;text-decoration:none" href="#/breathe">Breathe</a>
      <a class="btn" style="text-align:center;text-decoration:none" href="#/custom">My workouts</a>
    </div></div>
  <a class="card tile" href="#/insights/${art.id}"><div class="ico">💡</div><div class="grow"><div class="small muted">Read of the day</div><b>${esc(art.title)}</b></div><span class="muted">›</span></a>
  <p class="small muted" style="text-align:center">${esc(st.position)}: ${esc(st.tip)}</p>`;
}

function planView() {
  setTop('Training plan');
  const U = S.plan.unlocked, k = planK();
  return `<div class="card"><div class="row between"><div><h3>Workout length</h3><p class="small muted">Difficulty ${Math.round(S.settings.difficulty * 100)}% · auto-adjust ${Math.round(S.plan.adapt * 100)}%</p></div>
      <div class="row"><button class="btn sm" data-act="diff" data-d="-0.1" aria-label="Shorter">−</button><b id="planK">${Math.round(k * 100)}%</b><button class="btn sm" data-act="diff" data-d="0.1" aria-label="Longer">+</button></div></div>
    <p class="small muted">Finish a level to unlock the next${S.settings.fastTrack ? '' : ' (one new level per day)'}. Your feedback after each workout fine-tunes the length.</p></div>
  ${D.stages.map(s => `<div class="stage-head"><h2 style="margin:0">${s.name}</h2><span class="small muted">${s.position}</span></div>
    <div class="levels">${Array.from({ length: s.to - s.from + 1 }, (_, i) => s.from + i).map(L => {
      const cls = L > U ? 'locked' : L === U ? 'cur' : 'done';
      return `<button class="lvl ${cls}" data-act="level" data-level="${L}" id="lvl${L}" aria-label="Level ${L}${L > U ? ' (locked)' : ''}">${L}</button>`; }).join('')}</div>`).join('')}
  <p class="small muted" style="margin-top:18px">Reverse (release) exercises are part of every level from day one.</p>`;
}
function levelSheet(L) {
  const blocks = planBlocks(L), P = buildPhases(blocks), st = stageOf(L);
  openModal(`<h2 style="margin-top:0">Level ${L}</h2><p class="muted">${st.name} stage · ${st.position} · ${fmtMin(totalSec(P))}</p>
    <ul class="list">${blocks.map(b => `<li><span style="font-size:20px;width:26px;text-align:center">${D.exercises[b.type].icon}</span><span class="grow">${esc(blockText(b))}</span></li>`).join('')}</ul>
    <p class="small muted">${esc(st.tip)}</p>
    <div class="grid2" style="margin-top:12px"><button class="btn" data-close>Close</button><button class="btn primary" data-act="start-plan" data-level="${L}" id="sheetStart">Start</button></div>`);
}
function startPlan(L) { closeModal(); startSession({ title: `Level ${L}`, type: 'plan', level: L, phases: buildPhases(planBlocks(L)) }); }

function exploreView() {
  setTop('Explore');
  const tiles = [
    ['#/custom', '🛠', 'My workouts', 'Build and save your own routines'],
    ['#/groin', '🏋', 'Groin & hip fitness', 'Bodyweight moves that back up your pelvic floor'],
    ['#/stretch', '🧘', 'Pelvic stretches', 'Release tension in the hips and pelvis'],
    ['#/breathe', '〰', 'Breathe', 'Guided breathing to relax and reset'],
    ['#/journal', '📝', 'Brain dump', 'Write out stress, then keep it or let it go'],
    ['#/challenges', '✅', 'Daily challenges', 'Small healthy habits, new ones every day'],
    ['#/insights', '💡', 'Insights', `${D.articles.length} short reads on pelvic health`],
    ['#/check', '📏', 'Strength check', 'Measure your hold time and quick pulses']
  ];
  return tiles.map(([h, i, t, s]) => `<a class="card tile" href="${h}"><div class="ico">${i}</div><div class="grow"><b>${t}</b><div class="small muted">${s}</div></div><span class="muted">›</span></a>`).join('');
}
function routineView(kind) {
  const g = kind === 'groin', list = g ? D.groin : D.stretches;
  setTop(g ? 'Groin & hip fitness' : 'Pelvic stretches', '#/explore');
  const P = intervalPhases(list, g ? 15 : 8);
  return `<div class="card"><p class="muted">${g ? 'Stronger glutes, hips and core take load off the pelvic floor and boost blood flow to the area. Move slowly and stop if anything hurts.' : 'Gentle stretches to release tension. Breathe slowly and let your pelvic floor soften.'}</p>
    <p><b>${list.length} moves · ${fmtMin(totalSec(P))}</b></p><button class="btn primary block big" data-act="routine" data-kind="${kind}">Start</button></div>
    <div class="card"><ul class="list">${list.map(x => `<li><div class="grow"><b>${esc(x.name)}</b> <span class="small muted">${x.sec}s</span><div class="small muted">${esc(x.desc)}</div></div></li>`).join('')}</ul></div>`;
}
function breatheView() {
  setTop('Breathe', '#/explore');
  const row = st => `<div class="grid3">${[2, 5, 10].map(m => `<button class="btn" data-act="breathe" data-style="${st}" data-min="${m}">${m} min</button>`).join('')}</div>`;
  return `<div class="card"><h3>Calm breathing</h3><p class="muted small">In for 4, out for 6. Slows your heart rate and relaxes the pelvic floor.</p>${row('calm')}</div>
    <div class="card"><h3>Box breathing</h3><p class="muted small">In 4, hold 4, out 4, hold 4. Steadies your mind under stress.</p>${row('box')}</div>`;
}
function journalView() {
  setTop('Brain dump', '#/explore');
  return `<div class="card"><p class="muted small">Write whatever is on your mind for a few minutes without editing. When you're done, keep it in your private journal or let it go. Nothing leaves this device.</p>
    <textarea id="jText" placeholder="Start typing..."></textarea>
    <div class="grid2" style="margin-top:10px"><button class="btn" data-act="j-release">Let it go</button><button class="btn primary" data-act="j-keep">Keep in journal</button></div></div>
    ${S.journal.length ? `<h2>Journal</h2>${S.journal.slice().reverse().map(j => `<div class="card"><div class="row between"><span class="small muted">${new Date(j.ts).toLocaleString()}</span><button class="btn sm ghost" data-act="j-del" data-id="${j.id}">Delete</button></div><p style="white-space:pre-wrap">${esc(j.text)}</p></div>`).join('')}` : ''}`;
}
function challengesView() {
  setTop('Daily challenges', '#/explore');
  const total = Object.values(S.challenges).reduce((a, x) => a + x.length, 0);
  return `<div class="card"><p class="muted small">Three new habits each day. Small changes add up for your pelvic floor and overall health.</p>${chalList()}</div>
    <div class="grid2"><div class="stat"><b>${total}</b><span>challenges completed</span></div><div class="stat"><b>${Object.values(S.challenges).filter(x => x.length >= 3).length}</b><span>perfect days</span></div></div>`;
}
function insightsView() {
  setTop('Insights', '#/explore');
  return D.articles.map(a => `<a class="card tile" href="#/insights/${a.id}"><div class="ico">${S.read.includes(a.id) ? '✓' : '💡'}</div><div class="grow"><b>${esc(a.title)}</b><div class="small muted">${a.mins} min read</div></div><span class="muted">›</span></a>`).join('');
}
function articleView(id) {
  const a = D.articles.find(x => x.id === id); if (!a) return insightsView();
  setTop('Insights', '#/insights');
  if (!S.read.includes(id)) { S.read.push(id); save(); }
  return `<div class="card article"><h2 style="margin-top:0">${esc(a.title)}</h2>${a.body.map(([t, x]) => t === 'h' ? `<h3>${esc(x)}</h3>` : `<p>${esc(x)}</p>`).join('')}</div>`;
}

function customListView() {
  setTop('My workouts', '#/explore');
  return `<button class="btn primary block" data-act="c-new" id="cNew">＋ New workout</button>
    ${S.custom.length ? '' : '<p class="muted" style="text-align:center;margin-top:24px">No custom workouts yet. Build one with any mix of squeezes, long holds, quick pulses, elevators, releases and breathing.</p>'}
    ${S.custom.map(c => `<div class="card"><div class="row between"><div class="grow"><b>${esc(c.name)}</b><div class="small muted">${c.blocks.length} exercises · ${fmtMin(totalSec(buildPhases(c.blocks)))}</div></div>
      <a class="btn sm ghost" href="#/custom/${c.id}">Edit</a> <button class="btn sm primary" data-act="c-start" data-id="${c.id}">Start</button></div></div>`).join('')}`;
}
let draft = null;
function customEditView(id) {
  const exists = S.custom.some(c => c.id === id);
  setTop(exists ? 'Edit workout' : 'New workout', '#/custom');
  if (!draft || draft.id !== id) {
    const ex = S.custom.find(c => c.id === id);
    draft = ex ? JSON.parse(JSON.stringify(ex)) : { id, name: 'My workout', blocks: [{ type: 'squeeze', reps: 10, on: 5, off: 5 }] };
  }
  const types = Object.keys(D.exercises);
  const onLbl = t => t === 'breathe' ? 'In (s)' : t === 'elevator' ? 'Per floor (s)' : t === 'push' ? 'Release (s)' : 'Squeeze (s)';
  return `<label class="field"><span>Name</span><input type="text" id="cName" maxlength="40" value="${esc(draft.name)}" data-draft="name"></label>
    ${draft.blocks.map((b, i) => `<div class="block">
      <select data-b="type" data-bi="${i}" aria-label="Exercise type">${types.map(t => `<option value="${t}" ${t === b.type ? 'selected' : ''}>${D.exercises[t].name}</option>`).join('')}</select>
      <div class="grid3"><label class="field"><span>Reps</span><input type="number" inputmode="numeric" min="1" max="100" value="${b.reps}" data-b="reps" data-bi="${i}"></label>
      <label class="field"><span>${onLbl(b.type)}</span><input type="number" inputmode="numeric" min="1" max="120" value="${b.on}" data-b="on" data-bi="${i}"></label>
      <label class="field"><span>${b.type === 'breathe' ? 'Out (s)' : 'Relax (s)'}</span><input type="number" inputmode="numeric" min="1" max="120" value="${b.off}" data-b="off" data-bi="${i}"></label></div>
      <div class="row"><button class="btn sm ghost" data-act="b-up" data-bi="${i}" ${i === 0 ? 'disabled' : ''} aria-label="Move up">↑</button><button class="btn sm ghost" data-act="b-down" data-bi="${i}" ${i === draft.blocks.length - 1 ? 'disabled' : ''} aria-label="Move down">↓</button><span class="grow"></span><button class="btn sm danger" data-act="b-del" data-bi="${i}" ${draft.blocks.length < 2 ? 'disabled' : ''}>Remove</button></div></div>`).join('')}
    <button class="btn block ghost" data-act="b-add" id="bAdd">＋ Add exercise</button>
    <p class="muted small" id="cTotal" style="text-align:center">Total: ${fmtMin(totalSec(buildPhases(draft.blocks)))}</p>
    <div class="grid2"><button class="btn primary" data-act="c-save" id="cSave">Save</button><button class="btn" data-act="c-saverun">Save & start</button></div>
    ${exists ? `<button class="btn danger block" style="margin-top:10px" data-act="c-del" data-id="${id}">Delete workout</button>` : ''}`;
}

function progressView() {
  setTop('Progress');
  const d14 = Array.from({ length: 14 }, (_, i) => addDays(today(), i - 13));
  const mins = d14.map(k => S.history.filter(h => h.done && h.date === k).reduce((a, h) => a + h.sec, 0) / 60);
  const mx = Math.max(5, ...mins);
  const bars = d14.map((k, i) => { const h = mins[i] / mx * 90; return `<rect x="${i * 24 + 4}" y="${100 - Math.max(h, 2)}" width="16" height="${Math.max(h, 2)}" rx="4" fill="${mins[i] ? 'var(--accent)' : 'var(--line)'}"/><text x="${i * 24 + 12}" y="114" text-anchor="middle">${parseDay(k).getDate()}</text>`; }).join('');
  return `<div class="grid3">
    <div class="stat"><b id="pStreak">${streak()}</b><span>current streak</span></div><div class="stat"><b id="pBest">${bestStreak()}</b><span>best streak</span></div><div class="stat"><b id="pTotal">${S.history.filter(h => h.done).length}</b><span>sessions</span></div>
    <div class="stat"><b>${Math.round(totalMinutes())}</b><span>minutes</span></div><div class="stat"><b>${S.plan.unlocked}</b><span>current level</span></div><div class="stat"><b>${Object.keys(S.plan.completions).length}</b><span>levels done</span></div></div>
  <div class="card"><h3>Last 14 days (minutes)</h3><svg class="chart" viewBox="0 0 340 118" role="img" aria-label="Minutes per day">${bars}</svg></div>
  <div class="card">${calendarHTML()}</div>
  <div class="card"><div class="row between"><h3>Strength check</h3><a class="btn sm primary" href="#/check">New check</a></div>${measureChart()}</div>
  <div class="card"><div class="row between"><div><h3>Vacation mode</h3><p class="small muted">Pause reminders and protect your streak while you're away or sick.</p></div>${sw('vacation', S.vacations.some(v => !v.to))}</div></div>
  <a class="card tile" href="#/history"><div class="ico">🗂</div><div class="grow"><b>Workout history</b><div class="small muted">${S.history.length} entries</div></div><span class="muted">›</span></a>`;
}
function calendarHTML() {
  const base = new Date(); base.setDate(1); base.setMonth(base.getMonth() + calOffset);
  const y = base.getFullYear(), m = base.getMonth(), first = new Date(y, m, 1).getDay(), n = new Date(y, m + 1, 0).getDate();
  const all = new Set(S.history.filter(h => h.done).map(h => h.date)), t = today();
  let cells = DOW.map(d => `<div class="dow">${d}</div>`).join('') + '<div></div>'.repeat(first);
  for (let d = 1; d <= n; d++) { const k = `${y}-${pad(m + 1)}-${pad(d)}`; cells += `<div class="d ${all.has(k) ? 'has' : isVac(k) ? 'vac' : ''} ${k === t ? 'today' : ''}" data-day="${k}">${d}</div>`; }
  return `<div class="row between" style="margin-bottom:8px"><button class="btn sm ghost" data-act="cal" data-d="-1" aria-label="Previous month">‹</button><b>${base.toLocaleString('en-US', { month: 'long', year: 'numeric' })}</b><button class="btn sm ghost" data-act="cal" data-d="1" aria-label="Next month" ${calOffset >= 0 ? 'disabled' : ''}>›</button></div><div class="cal" id="cal">${cells}</div>`;
}
function measureChart() {
  const M = S.measurements.slice(-12);
  if (!M.length) return '<p class="muted small">No checks yet. Measure every week or two to see your progress.</p>';
  const W = 320, H = 110, mxH = Math.max(10, ...M.map(x => x.hold)), mxQ = Math.max(10, ...M.map(x => x.quick));
  const pt = (v, mxv, i) => [M.length === 1 ? W / 2 : 10 + i * (W - 20) / (M.length - 1), H - 10 - v / mxv * (H - 25)];
  const line = (key, mxv, col) => `<polyline fill="none" stroke="${col}" stroke-width="2.5" points="${M.map((x, i) => pt(x[key], mxv, i).join(',')).join(' ')}"/>` + M.map((x, i) => { const [cx, cy] = pt(x[key], mxv, i); return `<circle cx="${cx}" cy="${cy}" r="3.5" fill="${col}"/>`; }).join('');
  const last = M[M.length - 1], first = M[0], dh = Math.round((last.hold - first.hold) * 10) / 10;
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Strength check trend">${line('hold', mxH, 'var(--accent)')}${line('quick', mxQ, 'var(--push)')}</svg>
    <p class="small"><span style="color:var(--accent)">● Max hold ${last.hold}s</span>${M.length > 1 ? ` (${dh >= 0 ? '+' : ''}${dh}s)` : ''} &nbsp; <span style="color:var(--push)">● Quick pulses ${last.quick} in 10s</span></p>`;
}
function historyView() {
  setTop('History', '#/progress');
  const H = S.history.slice().reverse().slice(0, 300);
  const fbt = { easy: 'too easy', right: 'just right', hard: 'too hard' };
  return H.length ? `<div class="card"><ul class="list">${H.map(h => `<li><div class="grow"><b>${esc(h.name)}</b><div class="small muted">${new Date(h.ts).toLocaleString()} · ${fmtDur(h.sec)}${h.feedback ? ` · felt ${fbt[h.feedback]}` : ''}</div></div><button class="btn sm ghost" data-act="h-del" data-id="${h.id}">Delete</button></li>`).join('')}</ul></div>`
    : '<p class="muted" style="text-align:center">No sessions yet.</p>';
}
let checkState = null;
function checkView() { setTop('Strength check', '#/progress'); checkState = { step: 0, hold: 0, quick: 0, feel: 0 }; return `<div id="checkBox"></div>`; }
function bindCheck() {
  const box = $('#checkBox'), cs = checkState;
  const draw = () => {
    if (cs.step === 0) box.innerHTML = `<div class="card"><h3>1. Max hold</h3><p class="muted small">Tap Start, squeeze as firmly as you comfortably can and hold. Tap Let go the moment you can't hold it any more. Keep breathing.</p>
      <div class="bignum" id="chkNum">0.0s</div><button class="btn primary big block" id="chkBtn">Start squeeze</button></div>`;
    else if (cs.step === 1) box.innerHTML = `<div class="card"><h3>2. Quick pulses</h3><p class="muted small">Tap Start, then tap the button each time you do a full quick squeeze and release. You have 10 seconds.</p>
      <p class="muted small">Max hold recorded: <b>${cs.hold}s</b></p><div class="bignum" id="chkNum">0</div><div class="small muted" id="chkTime" style="text-align:center">10s</div><button class="btn primary big block" id="chkBtn">Start</button></div>`;
    else box.innerHTML = `<div class="card"><h3>3. How has your control been this week?</h3>
      <div class="grid3" style="grid-template-columns:repeat(5,1fr)">${[1, 2, 3, 4, 5].map(n => `<button class="btn ${cs.feel === n ? 'primary' : ''}" data-feel="${n}">${n}</button>`).join('')}</div><p class="small muted">1 = poor, 5 = excellent (optional)</p>
      <p>Hold <b>${cs.hold}s</b> · Quick pulses <b>${cs.quick}</b> in 10s</p><button class="btn primary block big" id="chkSave">Save result</button></div>`;
    bindStep();
  };
  const bindStep = () => {
    const btn = $('#chkBtn');
    if (cs.step === 0) {
      let t0 = 0, iv = 0;
      btn.onclick = () => {
        if (!t0) { t0 = performance.now(); btn.textContent = 'Let go'; tone(660, 0.15); iv = setInterval(() => { const el = $('#chkNum'); if (!el) return clearInterval(iv); el.textContent = `${((performance.now() - t0) * SPEED / 1000).toFixed(1)}s`; }, 100); }
        else { clearInterval(iv); cs.hold = Math.round((performance.now() - t0) * SPEED / 100) / 10; tone(440, 0.3); cs.step = 1; draw(); }
      };
    } else if (cs.step === 1) {
      let started = false, end = 0;
      btn.onclick = () => {
        if (!started) {
          started = true; end = performance.now() + 10000 / SPEED; btn.textContent = 'Tap each squeeze'; tone(660, 0.15);
          const iv = setInterval(() => { const el = $('#chkTime'); if (!el) return clearInterval(iv); el.textContent = `${Math.max(0, Math.ceil((end - performance.now()) * SPEED / 1000))}s`;
            if (performance.now() >= end) { clearInterval(iv); doneSound(); cs.step = 2; draw(); } }, 50);
        } else if (performance.now() < end) { cs.quick++; $('#chkNum').textContent = cs.quick; buzz(30); }
      };
    } else {
      box.querySelectorAll('[data-feel]').forEach(b => { b.onclick = () => { cs.feel = Number(b.dataset.feel); draw(); }; });
      $('#chkSave').onclick = () => { S.measurements.push({ date: today(), ts: Date.now(), hold: cs.hold, quick: cs.quick, feel: cs.feel || null }); save(); toast('Strength check saved'); location.hash = '#/progress'; };
    }
  };
  draw();
}

function settingsView() {
  setTop('Settings');
  const s = S.settings, r = S.reminders;
  const notif = 'Notification' in window ? Notification.permission : 'not supported here';
  return `
  <h2>Program</h2><div class="card">
    <div class="seg" id="progSeg"><button class="${S.profile.program === 'male' ? 'on' : ''}" data-act="prog" data-v="male">Men's</button><button class="${S.profile.program === 'female' ? 'on' : ''}" data-act="prog" data-v="female">Women's</button></div>
    <label class="field"><span>Goal</span><select data-set="goal">${D.goals.map(g => `<option value="${g.id}" ${S.profile.goal === g.id ? 'selected' : ''}>${g.label}</option>`).join('')}</select></label>
    <label class="field"><span>Difficulty (workout length): <b id="diffVal">${Math.round(s.difficulty * 100)}%</b></span><input type="range" min="0.6" max="1.6" step="0.1" value="${s.difficulty}" data-set="difficulty" id="diffRange"></label>
    <div class="row between"><div><b>Fast track</b><div class="small muted">Unlock more than one level per day</div></div>${sw('fastTrack', s.fastTrack)}</div>
    <div class="row between" style="margin-top:10px"><div><b>Auto-adjust</b><div class="small muted">Set by your feedback: ${Math.round(S.plan.adapt * 100)}%</div></div><button class="btn sm ghost" data-act="adapt-reset">Reset</button></div>
  </div>
  <h2>Timing</h2><div class="card">
    <label class="field"><span>Get-ready countdown (seconds)</span><input type="number" inputmode="numeric" min="0" max="15" value="${s.leadIn}" data-set="leadIn" id="leadIn"></label>
    <label class="field"><span>Rest between exercises (seconds)</span><input type="number" inputmode="numeric" min="0" max="60" value="${s.restBetween}" data-set="restBetween" id="restBetween"></label>
    <p class="small muted">Squeeze and relax lengths come from your level and difficulty. For full control over every phase, build a workout in Explore → My workouts.</p>
  </div>
  <h2>Cues</h2><div class="card"><ul class="list">
    <li><div class="grow"><b>Sound</b><div class="small muted">Tones for squeeze, relax and release</div></div>${sw('sound', s.sound)}</li>
    <li><div class="grow"><label class="field" style="margin:0"><span>Volume</span><input type="range" min="0.05" max="1" step="0.05" value="${s.volume}" data-set="volume"></label></div><button class="btn sm" data-act="test-sound">Test</button></li>
    <li><div class="grow"><b>Countdown ticks</b><div class="small muted">Soft tick in the last 3 seconds</div></div>${sw('ticks', s.ticks)}</li>
    <li><div class="grow"><b>Vibration</b><div class="small muted">${canVibrate() ? 'Feel each phase change' : 'Not available in this browser (iPhone Safari does not allow web vibration)'}</div></div>${sw('vibrate', s.vibrate)}</li>
    <li><div class="grow"><b>Voice coach</b><div class="small muted">Says "Squeeze", "Relax" and more out loud</div></div>${sw('voice', s.voice)}</li>
    <li><div class="grow"><b>Keep screen on</b><div class="small muted">${'wakeLock' in navigator ? 'During workouts' : 'Not available in this browser'}</div></div>${sw('wakeLock', s.wakeLock)}</li>
    <li><div class="grow"><b>Start in discreet mode</b><div class="small muted">Dim, minimal player for public places</div></div>${sw('discreet', s.discreet)}</li>
  </ul></div>
  <h2>Reminders</h2><div class="card">
    <div class="row between"><div><b>Daily reminders</b><div class="small muted" id="notifState">Notifications: ${notif}</div></div>${sw('remind', r.enabled)}</div>
    <div id="remTimes">${r.times.map((t, i) => `<div class="row" style="margin-top:10px"><input type="time" value="${t}" data-rtime="${i}" aria-label="Reminder time ${i + 1}"><button class="btn sm ghost" data-act="r-del" data-i="${i}" ${r.times.length < 2 ? 'disabled' : ''}>Remove</button></div>`).join('')}</div>
    <button class="btn sm ghost" style="margin-top:10px" data-act="r-add" ${r.times.length >= 5 ? 'disabled' : ''}>＋ Add time</button>
    <div class="days" style="margin-top:12px">${DOW.map((d, i) => `<button class="${r.days.includes(i) ? 'on' : ''}" data-act="r-day" data-i="${i}" aria-label="${d}">${d}</button>`).join('')}</div>
    <div class="grid2" style="margin-top:12px"><button class="btn" data-act="r-test">Test notification</button><button class="btn" data-act="r-ics">Add to Calendar</button></div>
    <p class="small muted">Web apps can only show a reminder while they are open or were used recently (on iPhone, only after adding to the Home Screen). For a reminder that always fires, tap Add to Calendar: it creates repeating calendar events with alerts on the days and times above.</p>
  </div>
  <h2>Appearance</h2><div class="card"><div class="seg">${['auto', 'light', 'dark'].map(t => `<button class="${s.theme === t ? 'on' : ''}" data-act="theme" data-v="${t}">${t[0].toUpperCase() + t.slice(1)}</button>`).join('')}</div></div>
  <h2>Your data</h2><div class="card">
    <p class="small muted">Everything is stored only in this browser on this device. Export a backup to move to a new phone or keep it safe.</p>
    <div class="grid2"><button class="btn" data-act="export" id="exportBtn">Export backup</button><button class="btn" data-act="import">Import backup</button></div>
    <input type="file" id="importFile" accept="application/json,.json" class="hidden">
    <button class="btn danger block" style="margin-top:10px" data-act="reset">Reset all data</button>
  </div>
  ${isIOS() && !isStandalone() ? '<div class="card"><h3>Install on iPhone</h3><p class="small muted">In Safari, tap the Share button, then "Add to Home Screen". It opens full screen and works offline.</p></div>' : ''}
  <div class="card small muted"><b>About</b><p>Kegel Coach 1.0. For general wellness and education only, not medical advice. Stop if you feel pain and talk to a healthcare provider about any symptoms.</p></div>`;
}

/* ---------- reminders ---------- */
function reminderDue() {
  const r = S.reminders; if (!r.enabled || S.vacations.some(v => !v.to)) return null;
  const now = new Date();
  if (!r.days.includes(now.getDay()) || doneToday() || Date.now() < r.snoozeUntil) return null;
  const hm = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const due = r.times.filter(t => t <= hm).sort().pop();
  return due ? { key: `${today()} ${due}`, time: due } : null;
}
async function notify(title, body) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return false;
  try {
    const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration();
    if (reg) await reg.showNotification(title, { body, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', tag: 'kegel-reminder', data: { url: './#/today' } });
    else new Notification(title, { body, icon: 'icons/icon-192.png' });
    return true;
  } catch (e) { return false; }
}
function checkReminders() {
  const d = reminderDue(); if (!d) return;
  if (!S.reminders.fired[d.key]) {
    S.reminders.fired = { [d.key]: true }; save();
    notify('Time for your Kegel Coach workout', `Level ${S.plan.unlocked} is ready. It takes about ${fmtMin(totalSec(buildPhases(planBlocks(S.plan.unlocked))))}.`);
  }
  if (!PL.on) renderBanner();
}
function renderBanner(hide) {
  const b = $('#banner'); if (hide || PL.on) { b.innerHTML = ''; return; }
  if (reminderDue()) { b.innerHTML = `<div class="banner" id="remBanner"><span class="grow">⏰ Time for today's workout</span><button class="btn sm primary" data-act="start-plan" data-level="${S.plan.unlocked}">Start</button><button class="btn sm ghost" data-act="snooze">Snooze</button></div>`; return; }
  if (isIOS() && !isStandalone() && !S.settings.installTipHidden) { b.innerHTML = `<div class="banner"><span class="grow">Install: tap Share, then "Add to Home Screen" for full screen, offline use and reminders.</span><button class="btn sm ghost" data-act="hide-tip" aria-label="Dismiss">✕</button></div>`; return; }
  b.innerHTML = '';
}
function makeICS() {
  const r = S.reminders, now = new Date();
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const byday = r.days.map(i => ICS_DAYS[i]).join(',');
  const ev = r.times.map((t, i) => {
    const [hh, mm] = t.split(':');
    return ['BEGIN:VEVENT', `UID:kegel-coach-${i}-${hh}${mm}@kegel-coach.app`, `DTSTAMP:${stamp}`, `DTSTART:${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}T${hh}${mm}00`, 'DURATION:PT10M',
      `RRULE:FREQ=WEEKLY;BYDAY=${byday || 'MO'}`, 'SUMMARY:Kegel Coach workout', 'DESCRIPTION:Open Kegel Coach for today\'s workout.',
      'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Kegel Coach workout', 'TRIGGER:PT0M', 'END:VALARM', 'END:VEVENT'].join('\r\n');
  });
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Kegel Coach//EN', 'CALSCALE:GREGORIAN', ...ev, 'END:VCALENDAR'].join('\r\n') + '\r\n';
}
function download(name, text, type) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

/* ---------- actions ---------- */
const actions = {
  'onb-next': () => { onbStep++; render(); },
  'onb-pick': el => { onbData[el.dataset.k] = el.dataset.k === 'start' ? Number(el.dataset.v) : el.dataset.v; render(); },
  'onb-finish': () => { S.profile = { ...S.profile, onboarded: true, program: onbData.program, goal: onbData.goal }; S.plan.unlocked = onbData.start || 1; save(); location.hash = '#/today'; render(); },
  'start-plan': el => startPlan(Number(el.dataset.level)),
  level: el => { const L = Number(el.dataset.level); if (L <= S.plan.unlocked) levelSheet(L); else toast(`Finish level ${S.plan.unlocked} to unlock more`); },
  diff: el => { S.settings.difficulty = clamp(Math.round((S.settings.difficulty + Number(el.dataset.d)) * 10) / 10, 0.6, 1.6); save(); render(); },
  quick: el => {
    const rel = el.dataset.kind === 'release';
    const blocks = rel ? [{ type: 'breathe', reps: 3, on: 4, off: 6 }, { type: 'push', reps: 8, on: 4, off: 6 }] : [{ type: 'squeeze', reps: 6, on: 5, off: 5 }, { type: 'quick', reps: 12, on: 1, off: 1 }];
    startSession({ title: rel ? 'Release session' : 'Quick session', type: 'quick', phases: buildPhases(blocks, { restBetween: 5 }) });
  },
  chal: el => { const k = today(), i = Number(el.dataset.i), cur = S.challenges[k] || []; S.challenges[k] = cur.includes(i) ? cur.filter(x => x !== i) : [...cur, i]; save(); render(); },
  routine: el => { const g = el.dataset.kind === 'groin'; startSession({ title: g ? 'Groin & hip fitness' : 'Pelvic stretches', type: g ? 'groin' : 'stretch', phases: intervalPhases(g ? D.groin : D.stretches, g ? 15 : 8) }); },
  breathe: el => startSession({ title: el.dataset.style === 'box' ? 'Box breathing' : 'Calm breathing', type: 'breathe', phases: breathePhases(el.dataset.style, Number(el.dataset.min)) }),
  'j-keep': () => { const t = $('#jText').value.trim(); if (!t) return toast('Write something first'); S.journal.push({ id: uid(), ts: Date.now(), text: t }); save(); toast('Saved to your journal'); render(); },
  'j-release': () => { const el = $('#jText'); if (!el.value.trim()) return; el.value = ''; toast('Let go. Nothing was saved.'); },
  'j-del': el => { S.journal = S.journal.filter(j => j.id !== el.dataset.id); save(); render(); },
  'c-new': () => { draft = null; location.hash = `#/custom/new-${uid()}`; },
  'c-start': el => { const c = S.custom.find(x => x.id === el.dataset.id); if (c) startSession({ title: c.name, type: 'custom', phases: buildPhases(c.blocks) }); },
  'b-add': () => { draft.blocks.push({ type: 'hold', reps: 3, on: 10, off: 10 }); render(); },
  'b-del': el => { draft.blocks.splice(Number(el.dataset.bi), 1); render(); },
  'b-up': el => { const i = Number(el.dataset.bi); [draft.blocks[i - 1], draft.blocks[i]] = [draft.blocks[i], draft.blocks[i - 1]]; render(); },
  'b-down': el => { const i = Number(el.dataset.bi); [draft.blocks[i + 1], draft.blocks[i]] = [draft.blocks[i], draft.blocks[i + 1]]; render(); },
  'c-save': () => saveDraft(false),
  'c-saverun': () => saveDraft(true),
  'c-del': el => { S.custom = S.custom.filter(c => c.id !== el.dataset.id); draft = null; save(); location.hash = '#/custom'; },
  cal: el => { calOffset = Math.min(0, calOffset + Number(el.dataset.d)); render(); },
  'h-del': el => { S.history = S.history.filter(h => h.id !== el.dataset.id); save(); render(); },
  prog: el => { S.profile.program = el.dataset.v; save(); render(); },
  theme: el => { S.settings.theme = el.dataset.v; save(); render(); },
  'adapt-reset': () => { S.plan.adapt = 1; save(); render(); },
  'test-sound': () => { const was = S.settings.sound; S.settings.sound = true; phaseCue({ kind: 'contract', dur: 3, label: 'Squeeze' }); setTimeout(() => { phaseCue({ kind: 'release', dur: 3, label: 'Relax' }); S.settings.sound = was; }, 700); },
  'r-add': () => { S.reminders.times.push('20:00'); save(); render(); },
  'r-del': el => { S.reminders.times.splice(Number(el.dataset.i), 1); save(); render(); },
  'r-day': el => { const i = Number(el.dataset.i), d = S.reminders.days; S.reminders.days = d.includes(i) ? d.filter(x => x !== i) : [...d, i].sort(); save(); render(); },
  'r-test': async () => {
    if ('Notification' in window && Notification.permission === 'default') { try { await Notification.requestPermission(); } catch (e) {} }
    const ok = await notify('Kegel Coach', 'Reminders are working.');
    toast(ok ? 'Test notification sent' : (isIOS() && !isStandalone() ? 'Add to Home Screen first, then allow notifications' : 'Notifications are blocked or not supported here. Use Add to Calendar instead.')); render();
  },
  'r-ics': () => { download('kegel-coach-reminders.ics', makeICS(), 'text/calendar'); toast('Open the file to add the reminders to your calendar'); },
  snooze: () => openModal(`<h2>Snooze reminder</h2><div class="grid3">${[[15, '15 min'], [60, '1 hour'], [180, '3 hours']].map(([m, l]) => `<button class="btn" data-act="snooze-for" data-m="${m}">${l}</button>`).join('')}</div><button class="btn block ghost" style="margin-top:10px" data-act="snooze-for" data-m="tomorrow">Skip today</button>`),
  'snooze-for': el => { const m = el.dataset.m; if (m === 'tomorrow') { const t = new Date(); t.setHours(24, 0, 0, 0); S.reminders.snoozeUntil = t.getTime(); } else S.reminders.snoozeUntil = Date.now() + Number(m) * 60000; save(); closeModal(); renderBanner(); toast('Snoozed'); },
  'hide-tip': () => { S.settings.installTipHidden = true; save(); renderBanner(); },
  export: () => download(`kegel-coach-backup-${today()}.json`, JSON.stringify(S, null, 2), 'application/json'),
  import: () => $('#importFile').click(),
  reset: () => openModal(`<h2>Reset everything?</h2><p class="muted">This deletes your plan progress, history, journal and settings on this device. Export a backup first if you might want it.</p><div class="grid2"><button class="btn" data-close>Cancel</button><button class="btn danger" data-act="reset-yes">Delete all</button></div>`),
  'reset-yes': () => { localStorage.removeItem(KEY); S = defaults(); onbStep = 0; onbData = {}; closeModal(); location.hash = '#/today'; render(); },
  resume: () => { PL.paused = false; PL.last = performance.now(); $('#pPause').textContent = 'Pause'; },
  endnow: () => { closeModal(); stopPlayer(); render(); }
};
function saveDraft(run) {
  draft.name = ($('#cName').value || 'My workout').trim().slice(0, 40) || 'My workout';
  const c = { ...draft, id: draft.id.startsWith('new-') ? draft.id.slice(4) : draft.id };
  const i = S.custom.findIndex(x => x.id === c.id);
  if (i >= 0) S.custom[i] = c; else S.custom.push(c);
  save(); draft = null; toast('Workout saved');
  location.hash = '#/custom';
  if (run) startSession({ title: c.name, type: 'custom', phases: buildPhases(c.blocks) });
}
function onFeedback(el) {
  const f = el.dataset.fb, h = S.history.find(x => x.id === el.dataset.id);
  if (h) h.feedback = f;
  if (f === 'easy') S.plan.adapt = clamp(Math.round((S.plan.adapt + 0.1) * 10) / 10, 0.7, 1.5);
  if (f === 'hard') S.plan.adapt = clamp(Math.round((S.plan.adapt - 0.1) * 10) / 10, 0.7, 1.5);
  save(); closeModal();
  toast(f === 'right' ? 'Great, keeping it steady' : f === 'easy' ? 'Next workouts will be a bit longer' : 'Next workouts will be a bit easier');
  render();
}
function onSet(el) {
  const k = el.dataset.set, v = el.type === 'checkbox' ? el.checked : el.value;
  if (k === 'goal') S.profile.goal = v;
  else if (k === 'vacation') {
    if (v) S.vacations.push({ from: today(), to: null });
    else { const o = S.vacations.find(x => !x.to); if (o) { const y = addDays(today(), -1); if (y < o.from) S.vacations = S.vacations.filter(x => x !== o); else o.to = y; } }
    toast(v ? 'Vacation mode on: your streak is safe' : 'Welcome back!');
  } else if (k === 'remind') {
    S.reminders.enabled = v;
    if (v && 'Notification' in window && Notification.permission === 'default') Notification.requestPermission().then(() => render()).catch(() => {});
  } else if (k === 'difficulty' || k === 'volume') S.settings[k] = Number(v);
  else if (k === 'leadIn' || k === 'restBetween') S.settings[k] = clamp(Math.round(Number(v) || 0), 0, k === 'leadIn' ? 15 : 60);
  else S.settings[k] = v;
  save();
  if (el.type !== 'range') render();
}

/* ---------- boot ---------- */
function bind() {
  document.addEventListener('click', e => {
    const fb = e.target.closest('[data-fb]'); if (fb) return onFeedback(fb);
    const a = e.target.closest('[data-act]');
    if (a && !a.disabled && actions[a.dataset.act]) { e.preventDefault(); actions[a.dataset.act](a); }
    if (e.target.closest('[data-close]')) closeModal();
    if (e.target.id === 'modal' && !PL.on) closeModal();
  });
  document.addEventListener('change', e => {
    const el = e.target;
    if (el.dataset.set) onSet(el);
    else if (el.dataset.rtime !== undefined) { S.reminders.times[Number(el.dataset.rtime)] = el.value || '08:00'; S.reminders.fired = {}; save(); }
    else if (el.dataset.b && draft) {
      const b = draft.blocks[Number(el.dataset.bi)];
      if (el.dataset.b === 'type') { b.type = el.value; if (b.type === 'quick') { b.on = 1; b.off = 1; } render(); }
      else { b[el.dataset.b] = clamp(Math.round(Number(el.value) || 1), 1, el.dataset.b === 'reps' ? 100 : 120); el.value = b[el.dataset.b]; const t = $('#cTotal'); if (t) t.textContent = `Total: ${fmtMin(totalSec(buildPhases(draft.blocks)))}`; }
    } else if (el.id === 'importFile' && el.files[0]) {
      const fr = new FileReader();
      fr.onload = () => {
        try {
          const data = JSON.parse(fr.result);
          if (!data || data.v !== 1 || !Array.isArray(data.history) || !data.plan) throw new Error('bad');
          S = merge(defaults(), data); save(); toast('Backup restored'); render();
        } catch (err) { toast('That file is not a Kegel Coach backup'); }
        el.value = '';
      };
      fr.readAsText(el.files[0]);
    }
  });
  document.addEventListener('input', e => {
    if (e.target.dataset.draft === 'name' && draft) draft.name = e.target.value;
    if (e.target.dataset.set === 'difficulty') { const d = $('#diffVal'); if (d) d.textContent = `${Math.round(Number(e.target.value) * 100)}%`; }
  });
  window.addEventListener('hashchange', () => { window.scrollTo(0, 0); closeModal(); render(); });
  const mq = matchMedia('(prefers-color-scheme: dark)'); if (mq.addEventListener) mq.addEventListener('change', applyTheme);
  bindPlayer();
}
bind(); render();
setInterval(checkReminders, 30000); checkReminders();
if ('serviceWorker' in navigator && !params.has('nosw')) navigator.serviceWorker.register('sw.js').catch(() => {});
// test/debug hooks
window.KC = { get state() { return S; }, buildPhases, planBlocks, levelBlocks, streak, bestStreak, startSession, makeICS, SPEED, player: PL };
})();
