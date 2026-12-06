'use strict';
// Splits and progress over time (issue #34). Add-on card #progress.
// Reads the page's globals (history, SET, S) and never writes them. Data stays in localStorage on this device.
// The top half is pure and tested in tests/test_workoutlog.js; the bottom half is the card.
(function (root) {
  const SCHEMA = 1, CAP = 200, KEY = 'reserve.workouts', SPLIT_KEY = 'reserve.split';
  const SPLITS = ['Push', 'Pull', 'Legs', 'Upper', 'Lower', 'Full body'];
  const W = { SCHEMA, CAP, KEY, SPLIT_KEY, SPLITS };

  const rirNum = r => r == null || r === '–' ? null : r === '4+' ? 4 : Number.isFinite(+r) ? +r : null;
  const int = v => Number.isFinite(v) ? Math.round(v) : null;
  const label = s => String(s == null ? '' : s).trim().slice(0, 40);
  const nn = (v, max) => v == null ? null : (Number.isFinite(v) && v >= 0 && v <= max ? v : undefined);   // undefined = invalid

  W.totals = sets => {
    const last = sets[sets.length - 1];
    return { sets: sets.length, reps: sets.reduce((a, s) => a + s.reps, 0), endRir: last ? last.rir : null };
  };

  // hist is the page's history, newest first. ex maps set number to exercise name.
  W.buildRecord = (hist, split, ex, now) => {
    if (!hist.length) return null;
    const sets = hist.slice().reverse().map(h => ({
      n: h.n, ex: label(ex[h.n]), reps: h.reps, rir: rirNum(h.rir),
      slow: h.vl == null ? null : int(h.vl * 100), rest: int(h.rest), recov: int(h.recov),
    }));
    const exercises = [...new Set(sets.map(s => s.ex).filter(Boolean))];
    return { date: new Date(now).toISOString(), split: label(split) || 'Custom', exercises, sets, totals: W.totals(sets) };
  };

  // One stored record, checked field by field; returns a clean copy or null. Totals are recomputed, never trusted.
  W.validateRecord = r => {
    if (!r || typeof r !== 'object' || typeof r.date !== 'string' || !Number.isFinite(Date.parse(r.date))) return null;
    if (typeof r.split !== 'string' || !label(r.split) || !Array.isArray(r.sets) || !r.sets.length || r.sets.length > 100) return null;
    const sets = [];
    for (const s of r.sets) {
      if (!s || typeof s !== 'object' || !Number.isInteger(s.reps) || s.reps < 0 || s.reps > 1000) return null;
      const rir = nn(s.rir, 10), slow = nn(s.slow, 1000), rest = nn(s.rest, 86400), recov = nn(s.recov, 86400);
      if ([rir, slow, rest, recov].includes(undefined)) return null;
      sets.push({ n: Number.isInteger(s.n) ? s.n : sets.length + 1, ex: label(s.ex), reps: s.reps, rir, slow, rest, recov });
    }
    const exercises = [...new Set(sets.map(s => s.ex).filter(Boolean))];
    return { date: r.date, split: label(r.split), exercises, sets, totals: W.totals(sets) };
  };

  // Read the stored list. Anything corrupt or from another schema version is ignored, never thrown.
  W.load = store => {
    try {
      const o = JSON.parse(store.getItem(KEY));
      if (!o || o.schema !== SCHEMA || !Array.isArray(o.items)) return [];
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
      for (const s of r.sets) {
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
      const sets = reps.map((n, k) => ({ n: k + 1, ex: '', reps: n, rir: rir[k], slow: 12 + 10 * k, rest: 90, recov: 100 - 3 * i + 5 * k }));
      return { date: new Date(base + i * 2 * 864e5).toISOString(), split: names[i % 3], exercises: [], sets, totals: W.totals(sets) };
    });
  };

  if (typeof module !== 'undefined' && module.exports) { module.exports = W; return; }
  if (typeof document === 'undefined') return;
  root.Workoutlog = W;

  /* ---------- the card ---------- */
  const more = document.getElementById('more');
  if (!more) return;
  const mk = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
  const opt = (sel, v, t) => { const o = mk('option', null, t || v); o.value = v; sel.appendChild(o); };
  const fmt = s => s == null ? '–' : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  const store = (() => { try { return root.localStorage; } catch (e) { return null; } })();

  const card = mk('section', 'card wlcard'); card.id = 'progress'; card.setAttribute('aria-label', 'Splits and progress');
  const h = mk('h2', null, 'Splits and progress '); h.appendChild(mk('span', 'k', 'saved on this device only'));
  const row = mk('div', 'wlrow');
  const split = mk('select'); split.id = 'wlsplit'; split.setAttribute('aria-label', "Today's split");
  SPLITS.forEach(s => opt(split, s)); opt(split, 'Custom', 'Custom…');
  const custom = mk('input'); custom.id = 'wlcustom'; custom.placeholder = 'Split name'; custom.maxLength = 40; custom.hidden = true; custom.setAttribute('aria-label', 'Custom split name');
  const exer = mk('input'); exer.id = 'wlex'; exer.placeholder = 'Exercise for this set (optional)'; exer.maxLength = 40; exer.setAttribute('aria-label', 'Exercise name');
  const l1 = mk('label', null, "Today's split "); l1.appendChild(split);
  row.append(l1, custom, exer);
  const badge = mk('p', 'wlbadge', 'Sample history (replay)'); badge.id = 'wlsample'; badge.hidden = true;
  const view = mk('div', 'wlview');
  const frow = mk('div', 'wlrow');
  const filt = mk('select'); filt.id = 'wlfilter'; filt.setAttribute('aria-label', 'Show split');
  const l2 = mk('label', null, 'Show '); l2.appendChild(filt);
  const legend = mk('span', 'wllegend', 'Bars: total reps per workout. Line: reps left at the end of the last set.');
  frow.append(l2, legend);
  const cv = mk('canvas'); cv.id = 'wlchart'; cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', 'Total reps per workout over time, with reps left at the end');
  const bestEl = mk('div', 'wlbests'), cmp = mk('p', 'wlcmp'), empty = mk('p', 'wlempty', 'No workouts saved yet. Finish a workout and it appears here.');
  view.append(frow, cv, bestEl, cmp);
  const foot = mk('div', 'wlfoot');
  const note = mk('span', 'wlnote', 'Your history never leaves this device. It lives in this browser only.');
  const clear = mk('button', null, 'Clear history'); clear.id = 'wlclear';
  const sure = mk('span', 'wlsure'); sure.hidden = true;
  const yes = mk('button', 'wlyes', 'Yes, delete all'), no = mk('button', null, 'Cancel');
  sure.append(mk('span', null, 'Delete every saved workout? '), yes, no);
  const msg = mk('span', 'wlmsg'); msg.setAttribute('role', 'status');
  foot.append(note, clear, sure, msg);
  card.append(h, row, badge, view, empty, foot);
  more.parentNode.insertBefore(card, more);

  let replaySeen = false, saved = null, items = store ? W.load(store) : [];
  const isReplay = () => !!root.RESERVE_REPLAY || replaySeen;
  const cur = () => split.value === 'Custom' ? label(custom.value) || 'Custom' : split.value;
  const ex = {};   // set number -> exercise typed when that set ended

  try {
    const p = JSON.parse(store.getItem(SPLIT_KEY));
    if (p && typeof p.split === 'string') { split.value = SPLITS.includes(p.split) ? p.split : 'Custom'; custom.value = SPLITS.includes(p.split) ? '' : label(p.split); }
  } catch (e) { /* nothing saved yet */ }
  const keepSplit = () => { custom.hidden = split.value !== 'Custom'; try { store.setItem(SPLIT_KEY, JSON.stringify({ split: cur() })); } catch (e) { /* storage full or blocked */ } };

  const recs = () => isReplay() ? W.sample() : items;
  const today = () => W.buildRecord(history, cur(), ex, Date.now());

  function chart(list) {
    const dpr = root.devicePixelRatio || 1, w = cv.clientWidth, hh = cv.clientHeight;
    cv.width = Math.round(w * dpr); cv.height = Math.round(hh * dpr);
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, hh);
    const css = v => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
    const L = 30, R = 26, T = 8, B = 20, pw = w - L - R, ph = hh - T - B, n = list.length;
    const maxReps = Math.max(10, ...list.map(r => r.totals.reps)), slot = pw / Math.max(n, 1), bw = Math.min(26, slot * 0.6);
    g.font = '11px sans-serif'; g.fillStyle = css('--faint'); g.strokeStyle = css('--line'); g.lineWidth = 1;
    for (const f of [0, 0.5, 1]) { const y = T + ph * (1 - f); g.beginPath(); g.moveTo(L, y); g.lineTo(w - R, y); g.stroke(); g.textAlign = 'right'; g.fillText(String(Math.round(maxReps * f)), L - 4, y + 4); }
    g.fillStyle = css('--acc'); const pts = [];
    list.forEach((r, i) => {
      const x = L + slot * (i + 0.5), bh = ph * r.totals.reps / maxReps;
      g.fillRect(x - bw / 2, T + ph - bh, bw, bh);
      if (r.totals.endRir != null) pts.push([x, T + ph * (1 - Math.min(r.totals.endRir, 4) / 4)]);
      if (n <= 12 || i % Math.ceil(n / 12) === 0) { g.fillStyle = css('--faint'); g.textAlign = 'center'; const d = new Date(r.date); g.fillText(`${d.getMonth() + 1}/${d.getDate()}`, x, hh - 5); g.fillStyle = css('--acc'); }
    });
    g.strokeStyle = css('--mid'); g.fillStyle = css('--mid'); g.lineWidth = 2; g.beginPath();
    pts.forEach((p, i) => i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])); g.stroke();
    pts.forEach(p => { g.beginPath(); g.arc(p[0], p[1], 3, 0, 7); g.fill(); });
    g.fillStyle = css('--mid'); g.textAlign = 'left'; g.fillText('4+', w - R + 4, T + 8); g.fillText('0', w - R + 4, T + ph);
    cv.dataset.points = String(n);
  }

  let sig = '';
  function render() {
    const all = recs(), rep = isReplay();
    badge.hidden = !rep; clear.disabled = rep;
    const have = W.splitsIn(all), keep = filt.value || 'All';
    const key = JSON.stringify([rep, all.length, all.length ? all[all.length - 1].date : '', filt.value, cur(), history.length, history.length ? history[0].reps : 0, cv.clientWidth]);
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
      : `Last ${cur()}: ${c.last.totals.reps} reps. Today so far: ${c.today.totals.reps} (${sgn(c.dReps)})${c.dRir != null ? `, reps left at the end ${sgn(c.dRir)}` : ''}.`;
  }

  function finish() {
    if (isReplay() || !store || !history.length) return;   // replayed sets never reach the real history
    const rec = W.buildRecord(history, cur(), ex, Date.now());
    items = W.add(items, rec, saved != null);
    saved = items.length;
    msg.textContent = W.save(store, items) ? `Saved ${rec.split} workout: ${rec.totals.reps} reps.` : 'Could not save: browser storage is full or blocked.';
    sig = '';
    render();
  }

  split.addEventListener('change', () => { keepSplit(); render(); });
  custom.addEventListener('input', () => { keepSplit(); render(); });
  filt.addEventListener('change', () => { sig = ''; render(); });
  clear.onclick = () => { clear.hidden = true; sure.hidden = false; };
  no.onclick = () => { clear.hidden = false; sure.hidden = true; };
  yes.onclick = () => { items = []; saved = null; if (store) { try { store.removeItem(KEY); } catch (e) { /* blocked */ } } msg.textContent = 'History cleared.'; no.onclick(); sig = ''; render(); };
  document.getElementById('finish').addEventListener('click', finish);
  const sum = document.getElementById('summary');
  if (sum) new MutationObserver(() => { if (!sum.hidden) finish(); }).observe(sum, { attributes: true, attributeFilter: ['hidden'] });
  root.addEventListener('reserve:msg', e => { if (e.detail && e.detail.k === 'status' && e.detail.s === 'replay') { replaySeen = true; sig = ''; render(); } });
  root.addEventListener('resize', () => { sig = ''; render(); });
  setInterval(() => { history.forEach(s => { if (!(s.n in ex)) ex[s.n] = label(exer.value); }); render(); }, 1000);
  keepSplit(); render();
})(typeof window !== 'undefined' ? window : globalThis);
