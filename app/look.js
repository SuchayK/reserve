'use strict';
// R1 look (issue #7): the reps-in-reserve gauge, the AI coach and the section rail.
// Reads the dashboard's own state (rc, S, SET, REST, history, VOICE, NATIVE) and never writes it.
// Loaded after the page's inline script, inside an IIFE, so no name here can clash with it.
(function () {
  const el = id => document.getElementById(id);
  let REPLAY = !!window.RESERVE_REPLAY;   // also turned on when the Android app's Demo mode starts a replay (status 'replay')

  /* ---------- gauge: R1's tick ring, filled by rep slowdown (0 to 50%) ---------- */
  const N = 61, CX = 150, CY = 138, RI = 100, RO = 118, A0 = -210, SPAN = 240;
  const ticks = [];
  for (let i = 0; i < N; i++) {
    const a = (A0 + SPAN * i / (N - 1)) * Math.PI / 180, long = i % 5 === 0;
    const l = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    l.setAttribute('x1', (CX + (long ? RI - 6 : RI) * Math.cos(a)).toFixed(1)); l.setAttribute('y1', (CY + (long ? RI - 6 : RI) * Math.sin(a)).toFixed(1));
    l.setAttribute('x2', (CX + RO * Math.cos(a)).toFixed(1)); l.setAttribute('y2', (CY + RO * Math.sin(a)).toFixed(1));
    el('gsvg').appendChild(l); ticks.push(l);
  }
  // numbers on the ring: slowdown of 10/20/30/40/50% is 4+/3/2/1/0 reps left (the same mapping the page uses)
  const tickAt = vl => Math.round(Math.min(vl / 0.5, 1) * (N - 1));
  ['4+', '3', '2', '1', '0'].forEach((txt, k) => {
    const a = (A0 + SPAN * tickAt(0.1 * (k + 1)) / (N - 1)) * Math.PI / 180, t = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    t.setAttribute('x', (CX + (RI - 22) * Math.cos(a)).toFixed(1)); t.setAttribute('y', (CY + (RI - 22) * Math.sin(a) + 4).toFixed(1));
    t.setAttribute('text-anchor', 'middle'); t.textContent = txt; el('gsvg').appendChild(t);
  });
  let gaugeKey = '';
  function drawGauge() {
    const sm = rc.phase === 'waiting' ? null : rc.summary();
    const vl = sm && sm.vl != null ? sm.vl : null, rir = sm && sm.rir != null ? String(sm.rir) : null;
    const key = [rc.phase, vl == null ? '' : vl.toFixed(3), rir, S.target, SET.n].join('|');
    if (key === gaugeKey) return;
    gaugeKey = key;
    const lit = vl == null ? 0 : Math.round(Math.min(vl / 0.5, 1) * (N - 1));
    const tg = S.target >= 0 ? tickAt(0.1 * (5 - S.target)) : -1;
    ticks.forEach((t, i) => t.setAttribute('class', (i < lit - 2 ? 'on' : i < lit ? 'hot' : '') + (i === tg ? ' tgt' : '')));
    el('gval').textContent = rir ?? '–';
    const now = rir == null ? null : rir === '4+' ? 4 : +rir;
    el('gscale').querySelectorAll('span').forEach(s => { s.classList.toggle('now', +s.dataset.v === now); s.classList.toggle('tgt', +s.dataset.v === S.target); });
    el('gcap').textContent = vl == null ? (rc.phase === 'active' ? 'Measuring your first reps' : 'Waiting for a set')
      : `Reps ${Math.round(vl * 100)}% slower than your first`;
    el('gsub').textContent = rc.phase === 'done' ? `Set ${SET.n} ended with ${rir ?? '–'} in reserve.`
      : S.target >= 0 ? `The band buzzes at ${S.target} left (the bright tick).` : 'Buzz is off.';
  }

  /* ---------- per-set snapshot: speeds and the buzz rep aren't kept in history ---------- */
  const snaps = {};
  function snapshot() {
    if (rc.phase !== 'active') return;
    const sm = rc.summary(), s = snaps[SET.n] || (snaps[SET.n] = { speeds: null, buzzedAtRep: null });
    if (sm.ref) s.speeds = sm.speeds.slice(-40).map(v => Math.round(v / sm.ref * 100) / 100);
    if (SET.buzzed && s.buzzedAtRep == null) s.buzzedAtRep = rc.reps.length;
  }

  /* ---------- AI coach ---------- */
  const HAS_AGENT = typeof Agent !== 'undefined';
  const url = HAS_AGENT ? Agent.endpoint(location, NATIVE) : null;
  const isOn = () => REPLAY || localStorage.getItem('reserve.coach') === 'on';
  const LABEL = { keep: 'Keep it up.', raise_target: 'Stop a little earlier.', lower_target: 'Push a little closer.', rest_longer: 'Rest longer.', rest_less: 'Rest less.', stop: 'Call it there today.' };
  const cache = new Map();
  let lastAdvice = null, busy = false, seenTop = null, recorded = null, queued = null;

  function rawState(question) {
    const drift = el('drift').className.includes('warn') ? 'warn' : el('drift').textContent ? 'watch' : null;
    return {
      mode: REPLAY ? 'replay' : 'live', question, goal: S.goal, target: S.target,
      history: history.slice(0, 4).map(h => Object.assign({}, h, { recovPct: h.recov }, snaps[h.n] || {})),
      now: { hr: S.hr, hrv: S.rmssd ?? null, breaths: parseFloat(el('rr').textContent) || null, trust: S.trust },
      previous: question === 'set' && history.length > 1 ? lastAdvice : null,
      stopAllowed: S.trust === 'poor' || drift === 'warn',
    };
  }
  function show(res, question) {
    const out = res.out;
    el('coachhead').textContent = out.headline;
    el('coachtext').textContent = out.feedback;
    el('coachsrc').textContent = res.source === 'live' ? 'live answer' : res.source === 'recorded' ? 'recorded answer' : 'offline coach';
    const nx = out.next || {};
    el('coachaction').textContent = LABEL[nx.action] || '';
    el('coachdetail').textContent = nx.detail || '';
    el('coachnext').hidden = !nx.action;
    const t = nx.target, ap = el('coachapply');
    ap.hidden = !((nx.action === 'raise_target' || nx.action === 'lower_target') && t != null && t !== S.target);
    if (!ap.hidden) { ap.textContent = `Set the buzz to ${t} left`; ap.onclick = () => { const b = document.querySelector(`#target button[data-v="${t}"]`); if (b) b.click(); ap.hidden = true; }; }
    if (question === 'set') {
      lastAdvice = nx.action ? { action: nx.action, target: t ?? null } : null;
    }
    if (question === 'workout') {
      const box = document.querySelector('#summary .coachtake') || document.querySelector('#summary .sumcard').insertBefore(document.createElement('div'), el('sumtiles'));
      box.className = 'coachtake';
      box.textContent = '';
      const h = document.createElement('b'); h.textContent = `Coach's take: ${out.headline} `;
      box.append(h, document.createTextNode(out.feedback));
    }
  }
  async function ask(question) {
    if (!HAS_AGENT) return;
    if (busy) { if (question === 'set' || question === 'workout') queued = question; return; }
    if (!isOn()) { el('coachoptin').hidden = false; return; }
    if (!history.length) { el('coachhead').textContent = 'Finish a set first, then ask me.'; el('coachtext').textContent = 'I need at least one set to compare against.'; return; }
    const payload = Agent.buildPayload(rawState(question));
    const key = JSON.stringify(payload);
    if (cache.has(key)) return show(cache.get(key), question);
    busy = true; el('coach').classList.add('thinking'); el('coachchips').querySelectorAll('button').forEach(b => { b.disabled = true; });
    // Only the opt-in sends anything off the device. The web replay holds nothing but the recorded set, so it may call the
    // model; the Android Demo mode may still hold live sets from earlier in the session, so without the opt-in it stays offline.
    const remoteOK = localStorage.getItem('reserve.coach') === 'on' || !!window.RESERVE_REPLAY;
    let res = await Agent.ask(payload, { url: remoteOK ? url : null });
    if (res.source !== 'live' && REPLAY) res = (await recordedFor(payload)) || res;
    busy = false; el('coach').classList.remove('thinking'); el('coachchips').querySelectorAll('button').forEach(b => { b.disabled = false; });
    if (res.source !== 'offline') cache.set(key, res);   // an offline answer (rate limit, timeout) may go live on a retry
    show(res, question);
    if (queued) { const q = queued; queued = null; ask(q); }
  }
  // replay only: answers the real model gave for the demo sets, saved at build time (scripts/record_coach.mjs)
  async function recordedFor(payload) {
    try {
      if (!recorded) recorded = window.RESERVE_COACH_RECORDED || await (await fetch('coach_recorded.json')).json();   // the .js copy loads from file:// in the Android WebView, fetch does not
      const hit = recorded[Agent.recordKey(payload)];
      return hit ? { source: 'recorded', out: hit } : null;
    } catch (e) { return null; }
  }

  el('coachchips').addEventListener('click', e => { const q = e.target.dataset && e.target.dataset.q; if (q) ask(q); });
  el('coachon').onclick = () => { localStorage.setItem('reserve.coach', 'on'); el('coachoptin').hidden = true; if (history.length) ask('set'); };
  if (!url && !REPLAY) el('coachoptin').querySelector('span').textContent = 'The AI coach is off. Here it runs on this device: nothing is sent anywhere.';
  if (!isOn()) el('coachoptin').hidden = false;
  el('finish').addEventListener('click', () => { if (history.length) setTimeout(() => ask('workout'), 50); });

  /* ---------- spoken cues in a recorded human voice (Qwen3-TTS, speaker Ryan), not the system voice ----------
     Every cue the page says is a short fixed sentence, so each one is pre-recorded in assets/voice/. A sentence with
     no recording stays silent rather than falling back to the robotic system voice. */
  let voiceMap = null, voiceQ = [], voiceEl = null;
  { const cr = document.createElement('script'); cr.src = 'coach_recorded.js'; document.head.appendChild(cr); }
  { const vs = document.createElement('script'); vs.src = 'assets/voice/manifest.js'; vs.onload = () => { voiceMap = window.RESERVE_VOICE_MAP || null; }; document.head.appendChild(vs); }   // a script, not fetch: works from file:// in the Android WebView
  const voiceKey = sentence => sentence.toLowerCase().replace(/[.!?]+$/, '').trim();
  function playNext() {
    if (voiceEl || !voiceQ.length) return;
    voiceEl = new Audio(voiceQ.shift());
    voiceEl.onended = voiceEl.onerror = () => { voiceEl = null; playNext(); };
    voiceEl.play().catch(() => { voiceEl = null; playNext(); });
  }
  function humanSpeak(text) {
    if (!voiceMap) return;
    const files = String(text).split(/(?<=[.!?])\s+/).map(s => voiceMap[voiceKey(s)]);
    if (!files.length || files.some(f => !f)) { console.warn('no recorded voice for:', text); return; }
    if (voiceEl) { voiceEl.pause(); voiceEl = null; }   // a new cue replaces one still playing, like speechSynthesis.cancel()
    voiceQ = files.map(f => `assets/voice/${f}`); playNext();
  }
  if (typeof cues !== 'undefined' && cues) cues.out = humanSpeak;
  if (typeof window.speak === 'function') window.speak = humanSpeak;

  /* ---------- message bus for the add-on cards (#24-#26): the page's onMessage calls the global handle(), so wrap it once ---------- */
  if (typeof window.handle === 'function') {
    const pageHandle = window.handle;
    window.handle = m => { pageHandle(m); window.dispatchEvent(new CustomEvent('reserve:msg', { detail: m })); };
  }
  for (const name of ['setcard', 'fingerprint', 'signaldeck', 'bholdmode', 'exhale', 'debrief', 'spotter', 'workoutlog']) {
    const s = document.createElement('script'); s.src = `${name}.js`; s.defer = true; s.onerror = () => {}; document.body.appendChild(s);
    const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = `${name}.css`; document.head.appendChild(l);
  }

  /* ---------- judge tour (#21): replay only, eight steps, one sentence each ---------- */
  const STEPS = [
    ['#progress', 'Your workout', 'Each set lands in today\'s workout with your split, and past sessions chart your progress.'],
    ['.m-gauge', 'Reps in reserve', 'Each rep is timed against your first three. Under 10% slower means 4 or more left, 40% slower or more means 0.'],
    ['#setopts', 'The buzz', 'Pick how many reps you want left. The band vibrates your wrist at that number, so you rack the bar without looking.'],
    ['.m-rest', 'Recovery', 'Between sets it times your rest and buzzes when your heart rate has come back down for your goal: strength, muscle or endurance.'],
    ['.m-hr', 'Trust the reading', 'The bars under your heart rate say how far to trust it while your wrist moves.'],
    ['#movetile', 'Breath-hold check', 'An experimental check watches for a held breath while you are still. It is not a medical alarm.'],
    ['.m-rest', 'Fatigue drift', 'If a set has 30% fewer reps than set 1, or twice the recovery time, the log marks it as fatigue.'],
    ['#coach', 'AI coach', 'After every set it compares you with your earlier sets and suggests the next move. Pick a question from its menu to ask more.'],
  ];
  let step = -1, box = null;
  function tourShow(i) {
    document.querySelectorAll('.tour-on').forEach(e => e.classList.remove('tour-on'));
    if (i < 0 || i >= STEPS.length) { step = -1; if (box) box.hidden = true; return; }
    step = i;
    const [sel, title, text] = STEPS[i], t = document.querySelector(sel);
    if (t) { const d = t.closest('details'); if (d) d.open = true; t.classList.add('tour-on'); t.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
    box.querySelector('.tc').textContent = `${i + 1} of ${STEPS.length}`;
    box.querySelector('b').textContent = title;
    box.querySelector('p').textContent = text;
    box.querySelector('.tn').textContent = i === STEPS.length - 1 ? 'Done' : 'Next';
    box.hidden = false;
  }
  function mountTour() {
    if (box) return;
    box = document.createElement('div'); box.id = 'tour'; box.hidden = true; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Tour');
    box.innerHTML = '<span class="tc"></span><b></b><p></p><div><button class="ts">Skip</button><button class="tn">Next</button></div>';   // fixed markup, text set with textContent
    document.body.appendChild(box);
    box.querySelector('.tn').onclick = () => tourShow(step + 1);
    box.querySelector('.ts').onclick = () => tourShow(-1);
    document.addEventListener('keydown', e => { if (step >= 0 && e.key === 'Escape') tourShow(-1); });
    const go = document.createElement('button'); go.id = 'tourgo'; go.textContent = 'Take the 60-second tour';
    go.onclick = () => tourShow(0);
    el('coach').querySelector('.coachtitle').appendChild(go);
  }
  if (REPLAY) mountTour();
  // Android Demo mode replays the same recording natively and says so with a status message: treat it like the web replay
  // Android: Demo mode replays natively and says so with status 'replay'; 'Use band' switches back without a reload,
  // so any other status turns replay mode off again and live sets need the opt-in before anything is sent.
  window.addEventListener('reserve:msg', e => {
    const m = e.detail;
    if (!m || m.k !== 'status' || window.RESERVE_REPLAY) return;
    if (m.s === 'replay' && !REPLAY) { REPLAY = true; el('coachoptin').hidden = true; mountTour(); if (history.length) ask('set'); }
    else if (m.s !== 'replay' && REPLAY) {
      REPLAY = false; tourShow(-1);
      const go = el('tourgo'); if (go) go.remove();
      if (box) { box.remove(); box = null; }
      if (!isOn()) el('coachoptin').hidden = false;
    }
  });

  /* ---------- menus: one open at a time, closed by a click elsewhere or Escape; the options summary shows the current choice ---------- */
  const menus = [...document.querySelectorAll('details.menu')];
  menus.forEach(d => d.addEventListener('toggle', () => { if (d.open) menus.forEach(o => { if (o !== d) o.open = false; }); }));
  document.addEventListener('click', e => { menus.forEach(d => { if (d.open && !d.contains(e.target)) d.open = false; }); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') menus.forEach(d => { d.open = false; }); });
  const optsum = document.querySelector('#setopts summary');
  setInterval(() => {
    const g = document.querySelector('#goal button.on'), t = document.querySelector('#target button.on');
    const txt = `${g ? g.textContent : 'Goal'} · ${t ? (t.dataset.v === '-1' ? 'no buzz' : 'buzz ' + t.textContent) : ''}`;
    if (optsum.textContent !== txt) optsum.textContent = txt;
  }, 400);

  /* ---------- rail and replay end ---------- */
  document.querySelectorAll('.rail a[data-go]').forEach(a => { a.onclick = e => { e.preventDefault(); const t = document.querySelector(a.dataset.go); if (t) t.scrollIntoView({ behavior: 'smooth', block: 'start' }); }; });
  el('railfinish').onclick = e => { e.preventDefault(); el('finish').click(); };
  window.addEventListener('reserve:replay-end', () => { el('replayagain').hidden = false; });
  el('replayagain').onclick = () => location.reload();

  /* ---------- status line: set and exercise in small bold, the live rep call in large light type ---------- */
  const WORDS = { '4+': 'Four or more reps', 4: 'Four reps', 3: 'Three reps', 2: 'Two reps', 1: 'One rep', 0: 'No reps' };
  const SHORT = { '4+': 'Four or more', 4: 'Four', 3: 'Three', 2: 'Two', 1: 'One', 0: 'None' };
  let statusKey = '';
  function drawStatus() {
    const sm = rc.phase === 'waiting' ? null : rc.summary(), n = rc.reps.length, last = history[0];
    const ex = document.querySelector('.wlexb.now .wlexn'), exName = ex ? ex.textContent.trim() : '';
    const W = matchMedia('(max-width: 700px)').matches ? SHORT : WORDS;   // shorter on a phone so it stays on one line
    let top = 'Live set', main = 'Waiting for your first rep.';
    if (rc.phase === 'active' || (rc.phase === 'done' && !last)) {
      top = SET.n ? `Set ${SET.n}${exName ? ' · ' + exName : ''}` : 'Live set';
      const rir = sm && sm.rir != null ? String(sm.rir) : null;
      main = rir != null && W[rir] ? `Rep ${n}. ${W[rir]} left.` : `Rep ${n}.`;
    } else if (last) {
      top = `Set ${last.n} done${exName ? ' · ' + exName : ''}`;
      main = `${last.reps} reps.${last.rir != null && W[last.rir] ? ' ' + W[last.rir] + ' left.' : ''}`;
    }
    const key = top + '|' + main;
    if (key === statusKey) return;
    statusKey = key;
    el('sl-top').textContent = top; el('sl-main').textContent = main;
  }
  window.addEventListener('reserve:msg', drawStatus);

  /* ---------- rail: the section in view lights its button ---------- */
  const railLinks = [...document.querySelectorAll('.rail a.r')];
  const railTarget = a => document.querySelector(a.dataset.go || (a.getAttribute('href') !== '#' ? a.getAttribute('href') : '#top'));
  let railBusy = false;
  window.addEventListener('scroll', () => {
    if (railBusy) return; railBusy = true;
    requestAnimationFrame(() => {
      railBusy = false;
      let cur = railLinks[0];
      for (const a of railLinks) { const t = a.id === 'railfinish' ? null : railTarget(a); if (t && t.getBoundingClientRect().top <= innerHeight * 0.4) cur = a; }
      railLinks.forEach(a => a.classList.toggle('on', a === cur));
    });
  }, { passive: true });

  setInterval(() => {
    snapshot(); drawGauge(); drawStatus();
    if (history[0] && history[0] !== seenTop) { seenTop = history[0]; ask('set'); }
  }, 250);
  drawGauge(); drawStatus();
})();
