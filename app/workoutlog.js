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

  const card = mk('section', 'card wlcard'); card.id = 'progress'; card.setAttribute('aria-label', "Today's workout");
  const h = mk('h2', null, "Today's workout "); h.appendChild(mk('span', 'k', 'saved on this device only'));
  const row = mk('div', 'wlrow');
  const split = mk('select'); split.id = 'wlsplit'; split.setAttribute('aria-label', "Today's split");
  SPLITS.forEach(s => opt(split, s)); opt(split, 'Custom', 'Custom…');
  const custom = mk('input'); custom.id = 'wlcustom'; custom.placeholder = 'Split name'; custom.maxLength = 40; custom.hidden = true; custom.setAttribute('aria-label', 'Custom split name');
  const l1 = mk('label', null, 'Split '); l1.appendChild(split);
  const unitBtn = mk('button', 'wlunit'); unitBtn.id = 'wlunit'; unitBtn.title = 'Switch between kg and lb';
  row.append(l1, custom, unitBtn);
  const arow = mk('div', 'wlrow');
  const nameIn = mk('input'); nameIn.id = 'wlname'; nameIn.placeholder = 'Exercise name'; nameIn.maxLength = 40; nameIn.setAttribute('aria-label', 'Exercise name');
  const addBtn = mk('button', 'wladd', 'Add exercise'); addBtn.id = 'wladd';
  const picks = mk('span', 'wlpicks');
  PICKS.forEach(p => { const b = mk('button', 'wlpick', p); b.onclick = () => addEx(p); picks.appendChild(b); });
  arow.append(nameIn, addBtn, picks);
  const badge = mk('p', 'wlbadge', 'Replay: sample history and sample weights, nothing is saved'); badge.id = 'wlsample'; badge.hidden = true;
  const exBox = mk('div', 'wlexs'); exBox.id = 'wlexs';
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
  card.append(h, row, arow, badge, exBox, tot, view, empty, foot);
  anchor.parentNode.insertBefore(card, anchor);

  const SAMPLE = W.sample();
  let replaySeen = false, saved = null, items = store ? W.load(store) : [], unit = 'kg';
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

  const recs = () => isReplay() ? SAMPLE : items;
  const sets = k => [].concat(...k.exs.map(e => e.sets));
  const today = () => W.buildRecord(wk().exs, cur(), Date.now());
  const wtxt = w => w == null ? '' : `${W.show(w, unit)} ${unit}`;

  function addEx(name) {
    const n = label(name), k = wk();
    if (!n) return;
    k.cur = k.exs.find(e => same(e.name, n)) || (k.exs.push({ name: n, sets: [] }), k.exs[k.exs.length - 1]);
    nameIn.value = ''; render();
  }

  // New sets from the band become rows under the current exercise; rest and recovery fill in as they arrive.
  function ingest() {
    const k = wk(), rep = isReplay();
    if (history.length < k.seen) { k.exs = []; k.cur = null; k.seen = 0; if (!rep) saved = null; }   // the page reset its history
    history.slice().reverse().filter(x => x.n > k.seen).forEach(x => {
      if (!k.cur) addEx(rep ? 'Curl' : 'Exercise');
      const last = W.lastSets(pool(), k.cur.name), prev = history.find(y => y.n === x.n - 1);
      k.cur.sets.push(W.rowFrom(x, prev, rep ? SAMPLE_KG : W.prefill(k.cur.sets, last)));
      k.seen = x.n;
    });
    sets(k).forEach(r => {
      const x = history.find(y => y.n === r.n);
      if (x) { const f = W.rowFrom(x, history.find(y => y.n === r.n - 1), null); r.rest = f.rest; r.recov = f.recov; r.rir = f.rir; }
    });
  }

  const num = (cls, val, step, on) => {
    const i = mk('input', cls); i.type = 'number'; i.min = '0'; i.step = step; i.inputMode = 'decimal'; if (val != null) i.value = String(val);
    i.addEventListener('input', () => { on(i.value === '' ? NaN : parseFloat(i.value)); render(); });
    return i;
  };

  let tsig = '';
  function drawTable() {
    const k = wk(), rep = isReplay(), p = pool();
    const key = JSON.stringify([rep, unit, p.length, k.cur && k.cur.name, k.exs.map(e => [e.name, e.sets.map(r => [r.n, r.rest, r.rir])])]);
    if (key === tsig) return; tsig = key;
    exBox.textContent = '';
    if (!k.exs.length) { exBox.appendChild(mk('p', 'wlempty', 'Add an exercise, then start your set. Each finished set lands here with reps and reps left.')); return; }
    k.exs.forEach(e => {
      const blk = mk('div', 'wlexb' + (e === k.cur ? ' now' : '')), last = W.lastSets(p, e.name);
      const hd = mk('div', 'wlexh'), nm = mk('button', 'wlexn', e.name);
      nm.title = 'Log the next sets under this exercise'; nm.onclick = () => { k.cur = e; tsig = ''; render(); };
      const rm = mk('button', 'wlrm', 'Remove'); rm.setAttribute('aria-label', `Remove ${e.name}`);
      rm.onclick = () => { k.exs = k.exs.filter(x => x !== e); if (k.cur === e) k.cur = k.exs[k.exs.length - 1] || null; tsig = ''; render(); };
      hd.append(nm, mk('span', 'wlnow', e === k.cur ? 'logging here' : ''), rm);
      const t = mk('table', 'wltable'), tr = mk('tr');
      ['Set', `Weight (${unit})${rep ? ' sample' : ''}`, 'Reps', 'Left', 'Rest (s)', 'Last time'].forEach(c => tr.appendChild(mk('th', null, c)));
      t.appendChild(mk('thead')).appendChild(tr);
      const tb = mk('tbody'); t.appendChild(tb);
      e.sets.forEach((r, i) => {
        const tr2 = mk('tr'), td = () => tr2.appendChild(mk('td')), ls = last && last[i];
        td().textContent = String(i + 1);
        td().appendChild(num('wlw' + (rep ? ' wlfake' : ''), W.show(r.w, unit), unit === 'lb' ? '1' : '0.5', v => { r.w = W.weightKg(v, unit); }));
        td().appendChild(num('wlr', r.reps, '1', v => { r.reps = Number.isFinite(v) ? Math.max(0, Math.min(1000, Math.round(v))) : 0; }));
        td().textContent = r.rir == null ? '–' : r.rir === 4 ? '4+' : String(r.rir);
        td().textContent = r.rest == null ? '–' : String(r.rest);
        td().textContent = ls ? `last: ${ls.w == null ? '' : wtxt(ls.w) + ' × '}${ls.reps}` : '';
        tb.appendChild(tr2);
      });
      const wrap = mk('div', 'wlscroll'); wrap.appendChild(t);
      blk.append(hd, wrap);
      exBox.appendChild(blk);
    });
  }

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
    const all = recs(), rep = isReplay(), k = wk(), st = W.totals(sets(k));
    badge.hidden = !rep; clear.disabled = rep; unitBtn.textContent = unit;
    drawTable();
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
    if (isReplay() || !store || !history.length) return;   // replayed sets never reach the real history
    const rec = W.buildRecord(live.exs, cur(), Date.now());
    if (!rec) { msg.textContent = 'Nothing to save yet.'; return; }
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
  addBtn.onclick = () => addEx(nameIn.value);
  nameIn.addEventListener('keydown', e => { if (e.key === 'Enter') addEx(nameIn.value); });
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
