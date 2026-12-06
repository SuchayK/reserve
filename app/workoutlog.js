'use strict';
// Today's workout and progress over time (issues #34, #42). Add-on card #progress, the first card under the coach.
// Reads the page's globals (history, SET, S) and never writes them. Data stays in localStorage on this device.
// The top half is pure and tested in tests/test_workoutlog.js; the bottom half is the card.
(function (root) {
  const SCHEMA = 2, CAP = 200, KEY = 'reserve.workouts', SPLIT_KEY = 'reserve.split', UNIT_KEY = 'reserve.unit';
  const SPLITS = ['Push', 'Pull', 'Legs', 'Upper', 'Lower', 'Full body'];
  const PICKS = ['Curl', 'Bench press', 'Squat', 'Deadlift', 'Overhead press', 'Row', 'Pull-up'];
  const LB = 2.20462, SAMPLE_KG = 12.5;
  const W = { SCHEMA, CAP, KEY, SPLIT_KEY, UNIT_KEY, SPLITS, PICKS, SAMPLE_KG };

  const rirNum = r => r == null || r === '–' ? null : r === '4+' ? 4 : Number.isFinite(+r) ? +r : null;
  const int = v => Number.isFinite(v) ? Math.round(v) : null;
  const label = s => String(s == null ? '' : s).trim().slice(0, 40);
  const nn = (v, max) => v == null ? null : (Number.isFinite(v) && v >= 0 && v <= max ? v : undefined);   // undefined = invalid
  const r1 = v => Math.round(v * 10) / 10;

  // Weights are stored in kg; the unit only changes what the card shows and types.
  W.toKg = (v, unit) => unit === 'lb' ? Math.round(v / LB * 100) / 100 : v;
  // a typed weight outside 0-1000 kg clears that field only; it must never invalidate the whole saved workout
  W.weightKg = (v, unit) => { if (!Number.isFinite(v)) return null; const kg = W.toKg(v, unit); return kg >= 0 && kg <= 1000 ? kg : null; };
  W.show = (kg, unit) => kg == null ? null : r1(unit === 'lb' ? kg * LB : kg);

  W.flat = rec => [].concat(...rec.exercises.map(e => e.sets)).sort((a, b) => a.n - b.n);
  W.volume = sets => r1(sets.reduce((a, s) => a + (s.w || 0) * s.reps, 0));
  W.totals = sets => {
    const last = sets[sets.length - 1];
    return { sets: sets.length, reps: sets.reduce((a, s) => a + s.reps, 0), volume: W.volume(sets), endRir: last ? last.rir : null };
  };

  // One table row from a history entry (hist[0] is the newest). prev is the entry before it: its rest is the rest before this set.
  W.rowFrom = (h, prev, w) => ({
    n: h.n, w: w == null ? null : w, reps: h.reps, rir: rirNum(h.rir),
    slow: h.vl == null ? null : int(h.vl * 100), rest: prev ? int(prev.rest) : null, recov: int(h.recov),
  });

  // The weight a new row starts with: the set before it, else the same set number last session.
  W.prefill = (sets, lastSets) => sets.length ? sets[sets.length - 1].w : lastSets && lastSets[0] ? lastSets[0].w : null;

  // Sets of the newest saved workout that has this exercise (name match ignores case), or null.
  W.lastSets = (recs, name) => {
    const k = label(name).toLowerCase();
    for (let i = recs.length - 1; i >= 0; i--) {
      const e = recs[i].exercises.find(x => x.name.toLowerCase() === k);
      if (e) return e.sets;
    }
    return null;
  };

  // exs: [{ name, sets: [row] }], oldest first. Returns a clean record, or null when nothing was logged.
  W.buildRecord = (exs, split, now) => {
    const have = exs.filter(e => e.sets.length);
    return have.length ? W.validateRecord({ date: new Date(now).toISOString(), split: label(split) || 'Custom', exercises: have }) : null;
  };

  const cleanSet = (s, i) => {
    if (!s || typeof s !== 'object' || !Number.isInteger(s.reps) || s.reps < 0 || s.reps > 1000) return null;
    const w = nn(s.w, 1000), rir = nn(s.rir, 10), slow = nn(s.slow, 1000), rest = nn(s.rest, 86400), recov = nn(s.recov, 86400);
    if ([w, rir, slow, rest, recov].includes(undefined)) return null;
    return { n: Number.isInteger(s.n) ? s.n : i + 1, w, reps: s.reps, rir, slow, rest, recov };
  };

  // Schema 1 kept one flat list of sets, each naming its exercise; fold it into exercises with sets.
  const fromV1 = r => {
    if (!Array.isArray(r.sets)) return null;
    const by = new Map();
    r.sets.forEach(s => { const k = label(s && s.ex) || 'Exercise'; if (!by.has(k)) by.set(k, []); by.get(k).push(s); });
    return [...by].map(([name, sets]) => ({ name, sets }));
  };

  // One stored record (either schema), checked field by field; returns a clean schema 2 copy or null. Totals are recomputed.
  W.validateRecord = r => {
    if (!r || typeof r !== 'object' || typeof r.date !== 'string' || !Number.isFinite(Date.parse(r.date))) return null;
    if (typeof r.split !== 'string' || !label(r.split)) return null;
    const raw = Array.isArray(r.exercises) && r.exercises.some(e => e && typeof e === 'object') ? r.exercises : fromV1(r);
    if (!raw || !raw.length || raw.length > 30) return null;
    const exercises = []; let count = 0, i = 0;
    for (const e of raw) {
      if (!e || typeof e !== 'object' || !Array.isArray(e.sets) || !e.sets.length) return null;
      const sets = [];
      for (const s of e.sets) { const c = cleanSet(s, i++); if (!c) return null; sets.push(c); }
      count += sets.length;
      exercises.push({ name: label(e.name) || 'Exercise', sets });
    }
    if (count > 100) return null;
    const rec = { date: r.date, split: label(r.split), exercises };
    rec.totals = W.totals(W.flat(rec));
    return rec;
  };

  // Read the stored list. Anything corrupt or from a newer schema is ignored, never thrown. Schema 1 is migrated.
  W.load = store => {
    try {
      const o = JSON.parse(store.getItem(KEY));
      if (!o || ![1, SCHEMA].includes(o.schema) || !Array.isArray(o.items)) return [];
      return o.items.map(W.validateRecord).filter(Boolean).slice(-CAP);
    } catch (e) { return []; }
  };
  W.save = (store, items) => {
    try { store.setItem(KEY, JSON.stringify({ schema: SCHEMA, items: items.slice(-CAP) })); return true; } catch (e) { return false; }
  };
  // Append (or replace the newest when the same workout is finished twice), keeping the newest CAP.
  W.add = (items, rec, replaceLast) => (replaceLast ? items.slice(0, -1) : items).concat(rec).slice(-CAP);

  W.filter = (recs, split) => !split || split === 'All' ? recs : recs.filter(r => r.split === split);
  W.splitsIn = recs => [...new Set(recs.map(r => r.split))];

  // Per split: most reps in one set, fastest recovery in seconds (null when none was recorded).
  W.bests = recs => {
    const out = {};
    for (const r of recs) {
      const b = out[r.split] || (out[r.split] = { reps: 0, recov: null });
      for (const s of W.flat(r)) {
        b.reps = Math.max(b.reps, s.reps);
        if (s.recov != null && (b.recov == null || s.recov < b.recov)) b.recov = s.recov;
      }
    }
    return out;
  };

  // Newest saved workout of this split against today's (today may be null before the first set ends).
  W.lastVsToday = (recs, split, today) => {
    const last = W.filter(recs, split).slice(-1)[0];
    if (!last) return null;
    const dReps = today ? today.totals.reps - last.totals.reps : null;
    const dRir = today && today.totals.endRir != null && last.totals.endRir != null ? today.totals.endRir - last.totals.endRir : null;
    return { last, today, dReps, dRir };
  };

  // Fixed sample sessions for the replay, so judges can see the chart. Same output every time; never stored.
  W.sample = () => {
    const names = ['Push', 'Pull', 'Legs'], base = Date.UTC(2026, 10, 2, 18, 0, 0);
    return Array.from({ length: 8 }, (_, i) => {
      const reps = [8 + (i >> 1), 7 + (i >> 1), 6 + (i >> 1)], rir = [3, 2, Math.max(0, 2 - (i >> 2))];
      const sets = reps.map((n, k) => ({ n: k + 1, w: 10 + 2.5 * (i >> 1), reps: n, rir: rir[k], slow: 12 + 10 * k, rest: k ? 90 : null, recov: 100 - 3 * i + 5 * k }));
      const exercises = [{ name: 'Curl', sets }];
      return { date: new Date(base + i * 2 * 864e5).toISOString(), split: names[i % 3], exercises, totals: W.totals(sets) };
    });
  };

  if (typeof module !== 'undefined' && module.exports) { module.exports = W; return; }
  if (typeof document === 'undefined') return;
  root.Workoutlog = W;

  /* ---------- the card ---------- */
  const anchor = document.querySelector('.hero ~ .card') || document.querySelector('.grid .card') || document.getElementById('more');
  if (!anchor) return;
  const mk = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
  const opt = (sel, v, t) => { const o = mk('option', null, t || v); o.value = v; sel.appendChild(o); };
  const fmt = s => s == null ? '–' : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  const store = (() => { try { return root.localStorage; } catch (e) { return null; } })();
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();

  const ORDER = ['Bench press', 'Squat', 'Deadlift', 'Curl', 'Overhead press', 'Row', 'Pull-up'];
  const MUSCLE = { 'Bench press': 'Chest', Squat: 'Quads', Deadlift: 'Back', Curl: 'Biceps', 'Overhead press': 'Shoulders', Row: 'Back', 'Pull-up': 'Lats' };
  const DRAFT_KEY = 'reserve.workoutdraft';
  const svg = d => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', d); s.appendChild(p); return s; };
  const CHECK = 'M5 12.5l4.5 4.5L19 7.5', CROSS = 'M6 6l12 12M18 6L6 18';

  const card = mk('section', 'card wlcard'); card.id = 'progress'; card.setAttribute('aria-label', "Today's workout");
  const h = mk('h2', null, "Today's workout "); h.appendChild(mk('span', 'k', 'saved on this device only'));
  const row = mk('div', 'wlrow');
  const split = mk('select'); split.id = 'wlsplit'; split.setAttribute('aria-label', "Today's split");
  SPLITS.forEach(s => opt(split, s)); opt(split, 'Custom', 'Custom…');
  const custom = mk('input'); custom.id = 'wlcustom'; custom.placeholder = 'Split name'; custom.maxLength = 40; custom.hidden = true; custom.setAttribute('aria-label', 'Custom split name');
  const l1 = mk('label', null, 'Split '); l1.appendChild(split);
  const unitBtn = mk('button', 'wlunit'); unitBtn.id = 'wlunit'; unitBtn.title = 'Switch between kg and lb';
  row.append(l1, custom, unitBtn);
  const badge = mk('p', 'wlbadge', 'Replay: sample history and sample weights, nothing is saved'); badge.id = 'wlsample'; badge.hidden = true;
  const exBox = mk('div', 'wlexs'); exBox.id = 'wlexs';
  const addBtn = mk('button', 'wladd', '+ Add exercise'); addBtn.id = 'wladd';
  const tot = mk('p', 'wltot'); tot.id = 'wltot';
  const view = mk('div', 'wlview');
  const frow = mk('div', 'wlrow');
  const filt = mk('select'); filt.id = 'wlfilter'; filt.setAttribute('aria-label', 'Show split');
  const l2 = mk('label', null, 'Progress '); l2.appendChild(filt);
  const legend = mk('span', 'wllegend');
  frow.append(l2, legend);
  const cv = mk('canvas'); cv.id = 'wlchart'; cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', 'Total reps, reps left and volume per workout over time');
  const bestEl = mk('div', 'wlbests'), cmp = mk('p', 'wlcmp'), empty = mk('p', 'wlempty', 'No workouts saved yet. Press Finish workout and it appears here.');
  view.append(frow, cv, bestEl, cmp);
  const foot = mk('div', 'wlfoot');
  const note = mk('span', 'wlnote', 'Your history never leaves this device. It lives in this browser only.');
  const clear = mk('button', null, 'Clear history'); clear.id = 'wlclear';
  const sure = mk('span', 'wlsure'); sure.hidden = true;
  const yes = mk('button', 'wlyes', 'Yes, delete all'), no = mk('button', null, 'Cancel');
  sure.append(mk('span', null, 'Delete every saved workout? '), yes, no);
  const msg = mk('span', 'wlmsg'); msg.setAttribute('role', 'status');
  foot.append(note, clear, sure, msg);
  card.append(h, row, badge, exBox, addBtn, tot, view, empty, foot);
  anchor.parentNode.insertBefore(card, anchor);

  // The exercise picker: a bottom sheet on a phone, a centred dialog on a desktop. It lives on <body> so the glass card cannot clip it.
  const sheet = mk('div', 'wlsheet'); sheet.id = 'wlsheet'; sheet.hidden = true;
  const panel = mk('div', 'wlpanel'); panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-modal', 'true'); panel.setAttribute('aria-label', 'Add exercise');
  const ph = mk('div', 'wlphead'), pclose = mk('button', 'wlicon'); pclose.setAttribute('aria-label', 'Close'); pclose.appendChild(svg(CROSS));
  ph.append(mk('h3', null, 'Add exercise'), pclose);
  const plist = mk('div', 'wlplist');
  const pcust = mk('div', 'wlpcust');
  const nameIn = mk('input'); nameIn.id = 'wlname'; nameIn.placeholder = 'Or type another exercise'; nameIn.maxLength = 40; nameIn.setAttribute('aria-label', 'Custom exercise name'); nameIn.setAttribute('enterkeyhint', 'done');
  const nameGo = mk('button', null, 'Add'); nameGo.id = 'wlnamego';
  pcust.append(nameIn, nameGo);
  panel.append(ph, plist, pcust); sheet.appendChild(panel); document.body.appendChild(sheet);

  const SAMPLE = W.sample();
  let replaySeen = false, saved = null, items = store ? W.load(store) : [], unit = 'kg', dsig = '';
  try { if (store.getItem(UNIT_KEY) === 'lb') unit = 'lb'; } catch (e) { /* default kg */ }
  const live = { exs: [], cur: null, seen: 0 }, demo = { exs: [], cur: null, seen: 0 };
  const isReplay = () => !!root.RESERVE_REPLAY || replaySeen;
  const wk = () => isReplay() ? demo : live;
  const cur = () => split.value === 'Custom' ? label(custom.value) || 'Custom' : split.value;
  const pool = () => isReplay() ? SAMPLE : saved != null ? items.slice(0, -1) : items;   // saved workouts, minus today's own

  try {
    const p = JSON.parse(store.getItem(SPLIT_KEY));
    if (p && typeof p.split === 'string') { split.value = SPLITS.includes(p.split) ? p.split : 'Custom'; custom.value = SPLITS.includes(p.split) ? '' : label(p.split); }
  } catch (e) { /* nothing saved yet */ }
  const keepSplit = () => { custom.hidden = split.value !== 'Custom'; try { store.setItem(SPLIT_KEY, JSON.stringify({ split: cur() })); } catch (e) { /* storage full or blocked */ } };

  // Today's unfinished workout survives a reload (same day only). A set row: { w kg|null, reps|null, done, band, hn, rir, slow, rest, recov, fake }.
  const cleanRow = r => r && typeof r === 'object' ? {
    w: Number.isFinite(r.w) && r.w >= 0 && r.w <= 1000 ? r.w : null, reps: Number.isInteger(r.reps) && r.reps >= 0 && r.reps <= 1000 ? r.reps : null,
    done: r.done === true, band: r.band === true, rir: Number.isFinite(r.rir) ? r.rir : null, slow: Number.isFinite(r.slow) ? r.slow : null,
    rest: Number.isFinite(r.rest) ? r.rest : null, recov: Number.isFinite(r.recov) ? r.recov : null,
  } : null;
  try {
    const d = JSON.parse(store.getItem(DRAFT_KEY));
    if (d && d.day === new Date().toDateString() && Array.isArray(d.exs)) {
      d.exs.slice(0, 30).forEach(e => {
        if (!e || typeof e.name !== 'string' || !Array.isArray(e.sets)) return;
        live.exs.push({ name: label(e.name) || 'Exercise', sets: e.sets.slice(0, 100).map(cleanRow).filter(Boolean) });
      });
      live.cur = live.exs.find(e => e.name === d.cur) || live.exs[live.exs.length - 1] || null;
      if (Number.isInteger(d.saved) && d.saved <= items.length) saved = d.saved;
    }
  } catch (e) { /* no draft */ }
  const draftSave = () => {
    if (!store || isReplay()) return;
    const s = JSON.stringify({ day: new Date().toDateString(), saved, cur: live.cur && live.cur.name, exs: live.exs.map(e => ({ name: e.name, sets: e.sets.map(cleanRow) })) });
    if (s !== dsig) { dsig = s; try { store.setItem(DRAFT_KEY, s); } catch (e) { /* storage full or blocked */ } }
  };

  const recs = () => isReplay() ? SAMPLE : items;
  const doneSets = k => [].concat(...k.exs.map(e => e.sets.filter(r => r.done && r.reps != null)));
  // Finished rows only, numbered in order, in the saved-workout shape.
  const recExs = exs => { let n = 0; return exs.map(e => ({ name: e.name, sets: e.sets.filter(r => r.done && r.reps != null).map(r => ({ n: ++n, w: r.w, reps: r.reps, rir: r.rir, slow: r.slow, rest: r.rest, recov: r.recov })) })); };
  const today = () => W.buildRecord(recExs(wk().exs), cur(), Date.now());
  const wtxt = w => w == null ? '' : `${W.show(w, unit)}`;
  const seed = (rows, last) => {   // a new row starts from the row above, else from the same set last session
    const p = rows[rows.length - 1] || (last && last[0]);
    return { w: p ? p.w : null, reps: p ? p.reps : null, done: false, band: false };
  };

  function addEx(name) {
    const n = label(name), k = wk();
    if (!n) return;
    let e = k.exs.find(x => same(x.name, n));
    if (!e) { e = { name: n, sets: [] }; e.sets.push(seed([], W.lastSets(pool(), n))); k.exs.push(e); }
    k.cur = e; tsig = ''; render();
  }

  // A set the band finished fills the next empty row of the active exercise (or adds one); rest and recovery fill in as they arrive.
  function ingest() {
    const k = wk(), rep = isReplay();
    if (history.length < k.seen) { k.exs = []; k.cur = null; k.seen = 0; if (!rep) saved = null; tsig = ''; }   // the page reset its history
    history.slice().reverse().filter(x => x.n > k.seen).forEach(x => {
      if (!k.cur) addEx(rep ? 'Curl' : 'Exercise');
      const e = k.cur, prev = history.find(y => y.n === x.n - 1);
      let r = e.sets.find(s => !s.done && !s.band);
      if (!r) e.sets.push(r = seed(e.sets, W.lastSets(pool(), e.name)));
      const w = r.w != null ? r.w : rep ? SAMPLE_KG : W.prefill(e.sets, W.lastSets(pool(), e.name));
      Object.assign(r, W.rowFrom(x, prev, w), { hn: x.n, band: true, done: true, fake: rep && r.w == null });
      k.seen = x.n; tsig = '';
    });
    k.exs.forEach(e => e.sets.forEach(r => {
      const x = r.hn != null && history.find(y => y.n === r.hn);
      if (x) { const f = W.rowFrom(x, history.find(y => y.n === r.hn - 1), null); if (f.rest !== r.rest || f.recov !== r.recov || f.rir !== r.rir) { r.rest = f.rest; r.recov = f.recov; r.rir = f.rir; tsig = ''; } }
    }));
  }

  const num = (cls, mode, val, step, label, on) => {
    const i = mk('input', cls); i.type = 'number'; i.min = '0'; i.step = step; i.inputMode = mode; i.placeholder = '0'; i.setAttribute('aria-label', label); i.setAttribute('enterkeyhint', 'next');
    if (val != null) i.value = String(val);
    i.addEventListener('input', () => { on(i.value === '' ? NaN : parseFloat(i.value)); render(); });
    return i;
  };

  let tsig = '';
  function drawTable() {
    const k = wk(), rep = isReplay(), p = pool();
    const key = JSON.stringify([rep, unit, p.length, k.cur && k.cur.name, k.exs.map(e => [e.name, e.sets.map(r => [r.done, r.band, r.rir, r.rest, r.fake])])]);
    if (key === tsig) return; tsig = key;
    exBox.textContent = '';
    if (!k.exs.length) { exBox.appendChild(mk('p', 'wlempty', 'No exercises yet. Add one, log your sets, or just start curling with the band and sets land here.')); return; }
    k.exs.forEach(e => {
      const blk = mk('div', 'wlexb' + (e === k.cur ? ' now' : '')), last = W.lastSets(p, e.name);
      const hd = mk('div', 'wlexh'), nm = mk('button', 'wlexn', e.name);
      nm.title = 'Band sets land under this exercise'; nm.onclick = () => { k.cur = e; tsig = ''; render(); };
      const rm = mk('button', 'wlicon'); rm.setAttribute('aria-label', `Remove ${e.name}`); rm.title = 'Remove exercise'; rm.appendChild(svg(CROSS));
      rm.onclick = () => { k.exs = k.exs.filter(x => x !== e); if (k.cur === e) k.cur = k.exs[k.exs.length - 1] || null; tsig = ''; render(); };
      hd.append(nm, mk('span', 'wltag', MUSCLE[e.name] || 'Custom'), mk('span', 'wlnow', e === k.cur && k.exs.length > 1 ? 'band sets land here' : ''), rm);
      const head = mk('div', 'wlg wlgh');
      ['Set', 'Previous', unit.toUpperCase(), 'Reps', ''].forEach(c => head.appendChild(mk('span', null, c)));
      blk.append(hd, head);
      e.sets.forEach((r, i) => {
        const wrap = mk('div', 'wlrwrap' + (r.done ? ' done' : '')), rw = mk('div', 'wlg wlrw'), ls = last && last[i];
        const prevTxt = ls ? `${ls.w == null ? '' : wtxt(ls.w) + ' × '}${ls.reps}` : '–';
        const wIn = num('wlw' + (r.fake ? ' wlfake' : ''), 'decimal', W.show(r.w, unit), unit === 'lb' ? '1' : '0.5', `Set ${i + 1} weight (${unit})`, v => { r.w = W.weightKg(v, unit); r.fake = false; wIn.classList.remove('wlfake'); });
        const rIn = num('wlr', 'numeric', r.reps, '1', `Set ${i + 1} reps`, v => { r.reps = Number.isFinite(v) ? Math.max(0, Math.min(1000, Math.round(v))) : null; });
        const ck = mk('button', 'wlck'); ck.setAttribute('aria-label', `Set ${i + 1} done`); ck.setAttribute('aria-pressed', String(r.done)); ck.appendChild(svg(CHECK));
        ck.onclick = () => {
          if (!r.done && r.reps == null) { rIn.focus(); return; }
          r.done = !r.done; tsig = ''; render();
        };
        rw.append(mk('span', 'wlsn', String(i + 1)), mk('span', 'wlprev', prevTxt), wIn, rIn, ck);
        wrap.appendChild(rw);
        if (r.band) {
          const bits = ['Band', r.rir == null ? null : `${r.rir === 4 ? '4+' : r.rir} left`, r.rest == null ? null : `rest ${fmt(r.rest)}`].filter(Boolean);
          wrap.appendChild(mk('div', 'wlsub', bits.join(' · ')));
        }
        blk.appendChild(wrap);
      });
      const as = mk('button', 'wladdset', '+ Add set');
      as.onclick = () => { e.sets.push(seed(e.sets, last)); k.cur = e; tsig = ''; render(); };
      blk.appendChild(as);
      exBox.appendChild(blk);
    });
  }

  function openSheet() {
    plist.textContent = '';
    ORDER.forEach(n => {
      const b = mk('button', 'wlpitem'); b.append(mk('span', null, n), mk('span', 'wltag', MUSCLE[n]));
      b.onclick = () => { closeSheet(); addEx(n); };
      plist.appendChild(b);
    });
    sheet.hidden = false; plist.firstChild.focus();
  }
  function closeSheet() { sheet.hidden = true; nameIn.value = ''; addBtn.focus(); }

  function chart(list) {
    const dpr = root.devicePixelRatio || 1, w = cv.clientWidth, hh = cv.clientHeight;
    cv.width = Math.round(w * dpr); cv.height = Math.round(hh * dpr);
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, hh);
    const css = v => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
    const L = 30, R = 26, T = 8, B = 20, pw = w - L - R, ph = hh - T - B, n = list.length;
    const maxReps = Math.max(10, ...list.map(r => r.totals.reps)), slot = pw / Math.max(n, 1), bw = Math.min(26, slot * 0.6);
    const maxVol = Math.max(0, ...list.map(r => r.totals.volume));
    g.font = '11px sans-serif'; g.fillStyle = css('--faint'); g.strokeStyle = css('--line'); g.lineWidth = 1;
    for (const f of [0, 0.5, 1]) { const y = T + ph * (1 - f); g.beginPath(); g.moveTo(L, y); g.lineTo(w - R, y); g.stroke(); g.textAlign = 'right'; g.fillText(String(Math.round(maxReps * f)), L - 4, y + 4); }
    g.fillStyle = css('--acc'); const pts = [], vol = [];
    list.forEach((r, i) => {
      const x = L + slot * (i + 0.5), bh = ph * r.totals.reps / maxReps;
      g.fillRect(x - bw / 2, T + ph - bh, bw, bh);
      if (r.totals.endRir != null) pts.push([x, T + ph * (1 - Math.min(r.totals.endRir, 4) / 4)]);
      if (maxVol > 0) vol.push([x, T + ph * (1 - r.totals.volume / maxVol)]);
      if (n <= 12 || i % Math.ceil(n / 12) === 0) { g.fillStyle = css('--faint'); g.textAlign = 'center'; const d = new Date(r.date); g.fillText(`${d.getMonth() + 1}/${d.getDate()}`, x, hh - 5); g.fillStyle = css('--acc'); }
    });
    const line = (ps, col, dash) => {
      g.strokeStyle = col; g.fillStyle = col; g.lineWidth = 2; g.setLineDash(dash); g.beginPath();
      ps.forEach((p, i) => i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])); g.stroke(); g.setLineDash([]);
      ps.forEach(p => { g.beginPath(); g.arc(p[0], p[1], 3, 0, 7); g.fill(); });
    };
    line(pts, css('--mid'), []); line(vol, css('--good'), [5, 4]);
    g.fillStyle = css('--mid'); g.textAlign = 'left'; g.fillText('4+', w - R + 4, T + 8); g.fillText('0', w - R + 4, T + ph);
    cv.dataset.points = String(n); cv.dataset.volume = String(vol.length);
    legend.textContent = `Bars: total reps. Line: reps left at the end. Dashed: volume${maxVol > 0 ? `, top of chart ${W.show(maxVol, unit)} ${unit}` : ' (no weights logged)'}.`;
  }

  let sig = '';
  function render() {
    const all = recs(), rep = isReplay(), k = wk(), st = W.totals(doneSets(k));
    badge.hidden = !rep; clear.disabled = rep; unitBtn.textContent = unit;
    drawTable(); draftSave();
    tot.textContent = `Today: ${st.sets} ${st.sets === 1 ? 'set' : 'sets'}, ${st.reps} reps, volume ${W.show(st.volume, unit)} ${unit}${rep ? ' (sample weights)' : ''}`;
    const have = W.splitsIn(all), keep = filt.value || 'All';
    const key = JSON.stringify([rep, unit, all.length, all.length ? all[all.length - 1].date : '', filt.value, cur(), st.sets, st.reps, st.volume, cv.clientWidth]);
    if (key === sig) return; sig = key;
    if (filt.options.length !== have.length + 1 || [...filt.options].slice(1).some((o, i) => o.value !== have[i])) {
      filt.textContent = ''; opt(filt, 'All', 'All splits'); have.forEach(s => opt(filt, s)); filt.value = have.includes(keep) ? keep : 'All';
    }
    empty.hidden = all.length > 0; view.hidden = !all.length;
    if (!all.length) return;
    const list = W.filter(all, filt.value);
    chart(list);
    const b = W.bests(list);
    bestEl.textContent = '';
    Object.keys(b).forEach(s => bestEl.appendChild(mk('div', 'wlbest', `${s}: best set ${b[s].reps} reps, fastest recovery ${fmt(b[s].recov)}`)));
    const c = W.lastVsToday(all, cur(), today());
    const sgn = v => v > 0 ? `+${v}` : String(v);
    cmp.textContent = !c ? `No earlier ${cur()} workout to compare with yet.`
      : !c.today ? `Last ${cur()}: ${c.last.totals.reps} reps in ${c.last.totals.sets} sets. Finish a set to compare.`
      : `Last ${cur()}: ${c.last.totals.reps} reps, volume ${W.show(c.last.totals.volume, unit)} ${unit}. Today so far: ${c.today.totals.reps} (${sgn(c.dReps)}), volume ${W.show(c.today.totals.volume, unit)} ${unit}${c.dRir != null ? `, reps left at the end ${sgn(c.dRir)}` : ''}.`;
  }

  function finish() {
    if (isReplay() || !store) return;   // replayed sets never reach the real history
    const rec = W.buildRecord(recExs(live.exs), cur(), Date.now());
    if (!rec) { if (history.length) msg.textContent = 'Nothing to save yet. Tick a set done first.'; return; }
    items = W.add(items, rec, saved != null);
    saved = items.length;
    msg.textContent = W.save(store, items) ? `Saved ${rec.split} workout: ${rec.totals.sets} ${rec.totals.sets === 1 ? 'set' : 'sets'}, ${rec.totals.reps} reps, volume ${W.show(rec.totals.volume, unit)} ${unit}.` : 'Could not save: browser storage is full or blocked.';
    sig = ''; tsig = '';
    render();
  }

  split.addEventListener('change', () => { keepSplit(); render(); });
  custom.addEventListener('input', () => { keepSplit(); render(); });
  filt.addEventListener('change', () => { sig = ''; render(); });
  unitBtn.onclick = () => { unit = unit === 'kg' ? 'lb' : 'kg'; try { store.setItem(UNIT_KEY, unit); } catch (e) { /* blocked */ } render(); };
  addBtn.onclick = openSheet;
  pclose.onclick = closeSheet;
  sheet.addEventListener('click', e => { if (e.target === sheet) closeSheet(); });
  sheet.addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });
  const addTyped = () => { const n = nameIn.value; if (!label(n)) return; closeSheet(); addEx(n); };
  nameGo.onclick = addTyped;
  nameIn.addEventListener('keydown', e => { if (e.key === 'Enter') addTyped(); });
  clear.onclick = () => { clear.hidden = true; sure.hidden = false; };
  no.onclick = () => { clear.hidden = false; sure.hidden = true; };
  yes.onclick = () => { items = []; saved = null; if (store) { try { store.removeItem(KEY); } catch (e) { /* blocked */ } } msg.textContent = 'History cleared.'; no.onclick(); sig = ''; render(); };
  document.getElementById('finish').addEventListener('click', finish);
  const sum = document.getElementById('summary');
  if (sum) new MutationObserver(() => { if (!sum.hidden) finish(); }).observe(sum, { attributes: true, attributeFilter: ['hidden'] });
  root.addEventListener('reserve:msg', e => {   // Android: Demo says 'replay'; 'Use band' switches back without a reload
    const m = e.detail; if (!m || m.k !== 'status') return;
    const now = m.s === 'replay'; if (now !== replaySeen) { replaySeen = now; sig = ''; render(); }
  });
  root.addEventListener('resize', () => { sig = ''; render(); });
  setInterval(() => { ingest(); render(); }, 1000);
  keepSplit(); ingest(); render();
})(typeof window !== 'undefined' ? window : globalThis);
