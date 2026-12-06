// Cooldown debrief (#33): adds to the post-workout summary a cooldown HR curve with HRR60 marked, Poincare numbers in plain words,
// a per-set recovery trend and a one-line takeaway. Training estimates only, not medical. Every number comes from data the page already has.
(function (root) {
  'use strict';
  const D = {
    // a drop in bpm as a signed label: a fall prints "-12", a rise (negative drop) prints "+5"
    fmt: d => (d >= 0 ? '-' : '+') + Math.abs(d),
    // trusted HR points [[t, bpm, trusted]] from 10 s before tEnd to 90 s after (or until), as [seconds since set end, bpm]
    curve(hrAll, tEnd, until = Infinity) {
      const hi = Math.min(tEnd + 90, until);
      return hrAll.filter(p => p[2] && p[0] >= tEnd - 10 && p[0] <= hi).map(p => [p[0] - tEnd, p[1]]);
    },
    // sets oldest first: [{n, hrr60: {drop}|null|undefined}]. Needs 3 measured sets and a first-vs-last gap of 3 bpm or more.
    trend(sets) {
      const m = sets.filter(s => s.hrr60 && typeof s.hrr60.drop === 'number').map(s => ({ n: s.n, drop: s.hrr60.drop }));
      if (m.length < 3) return { kind: 'none', drops: m, text: 'Not enough data: the recovery trend needs 60 s of rest after at least 3 sets.' };
      const first = m[0].drop, last = m[m.length - 1].drop, d = last - first;
      if (d <= -3) return { kind: 'slower', drops: m, text: `Recovery slowed across sets: HRR60 went from ${D.fmt(first)} to ${D.fmt(last)} bpm. Fatigue builds; consider longer rests.` };
      if (d >= 3) return { kind: 'faster', drops: m, text: `Recovery held up and improved: HRR60 went from ${D.fmt(first)} to ${D.fmt(last)} bpm.` };
      return { kind: 'steady', drops: m, text: `Recovery stayed steady: HRR60 from ${D.fmt(first)} to ${D.fmt(last)} bpm across ${m.length} sets.` };
    },
    // plain words for Poincare SD1 / SD2 (ms) and the number of beat pairs behind them
    poincareWords(sd1, sd2, pairs) {
      if (sd1 == null || sd2 == null) return 'Not enough data: needs about 20 clean beat pairs' + (pairs ? ` (have ${pairs}).` : '.');
      const r = sd2 > 0 ? sd1 / sd2 : null;
      const shape = r == null ? '' : r < 0.3 ? ' Most of the spread is slow drift, not beat-to-beat swing.' : r > 0.6 ? ' Beat-to-beat swing is a large share of the spread.' : ' Beat-to-beat swing and slow drift are about balanced.';
      return `Beat-to-beat swing (SD1) is about ${Math.round(sd1)} ms and slower drift (SD2) about ${Math.round(sd2)} ms, from ${pairs} beat pairs.${shape} Experimental: wrist optical beats are noisy during exercise.`;
    },
    // one line; hrr = last set's HRR60 object or null, trend from D.trend
    takeaway(nSets, hrr, trend) {
      if (!nSets) return 'No sets yet, so nothing to debrief.';
      if (!hrr) return 'Not enough data for the last set: HRR60 needs 60 s of good heart-rate readings after it.';
      const t = trend.kind === 'slower' ? ' Recovery is slowing across sets, so rest a bit longer next time.'
        : trend.kind === 'none' ? '' : trend.kind === 'faster' ? ' Recovery is holding up across sets.' : ' Recovery is steady across sets.';
      return `Last set: heart rate ${hrr.drop < 0 ? 'rose' : 'fell'} ${Math.abs(hrr.drop)} bpm in the first minute (${hrr.peak} to ${hrr.at60}).${t}`;
    },
  };
  if (typeof module !== 'undefined' && module.exports) { module.exports = D; return; }

  const sum = document.getElementById('summary'), card0 = sum && sum.querySelector('.sumcard');
  if (!card0) return;
  const mk = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
  const card = mk('section', 'dbcard'); card.setAttribute('aria-label', 'Cooldown debrief');
  const h = mk('h2', null, 'Cooldown debrief '); h.appendChild(mk('span', 'k', 'training estimates, not medical'));
  const take = mk('p', 'dbtake'), cv = mk('canvas'), cvMsg = mk('p', 'dbmsg'), trend = mk('p', 'dbmsg'), pc = mk('p', 'dbmsg');
  cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', 'Heart rate after the last set, with HRR60 marked');
  const row = mk('div', 'dbrow'), bars = mk('div', 'dbbars');
  row.append(trend, bars);
  card.append(h, take, cv, cvMsg, row, pc);
  card0.insertBefore(card, card0.lastElementChild);   // above the HRR60 footnote

  const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  function draw(pts, hrr) {
    const dpr = window.devicePixelRatio || 1, w = cv.clientWidth, hh = cv.clientHeight;
    cv.width = Math.round(w * dpr); cv.height = Math.round(hh * dpr);
    const g = cv.getContext('2d'); g.scale(dpr, dpr); g.clearRect(0, 0, w, hh);
    if (pts.length < 2) return;
    const v = pts.map(p => p[1]), lo = Math.min(...v) - 4, hi = Math.max(...v) + 4, t0 = pts[0][0], t1 = Math.max(60, pts[pts.length - 1][0]);
    const sx = t => 34 + (t - t0) / (t1 - t0) * (w - 44), sy = b => hh - 16 - (b - lo) / (hi - lo) * (hh - 28);
    g.fillStyle = css('--faint') || '#888'; g.font = '10px sans-serif';
    g.fillText(Math.round(hi) + '', 2, 12); g.fillText(Math.round(lo) + '', 2, hh - 16);
    g.fillText('set ends', sx(0) + 2, hh - 3); g.fillText('+60 s', sx(60) - 12, hh - 3);
    g.strokeStyle = 'rgba(255,255,255,.2)'; g.setLineDash([3, 3]);
    for (const t of [0, 60]) { g.beginPath(); g.moveTo(sx(t), 0); g.lineTo(sx(t), hh - 16); g.stroke(); }
    g.setLineDash([]); g.strokeStyle = css('--acc') || '#f26a2e'; g.lineWidth = 2; g.lineJoin = 'round'; g.beginPath();
    pts.forEach((p, i) => i ? g.lineTo(sx(p[0]), sy(p[1])) : g.moveTo(sx(p[0]), sy(p[1]))); g.stroke();
    if (hrr) {
      g.fillStyle = '#fff'; for (const [t, b] of [[0, hrr.peak], [60, hrr.at60]]) { g.beginPath(); g.arc(sx(t), sy(b), 4, 0, 6.3); g.fill(); }
      g.fillText('HRR60 ' + D.fmt(hrr.drop), sx(60) + 6, sy(hrr.at60) - 6);
    }
  }

  function render() {
    const sets = history.slice().reverse(), last = history[0];
    const hrs = S.hrAll, pr = Coach.poincare(S.bbiAll.map(p => p[1]));
    const hrr = last ? (last.hrr60 !== undefined ? last.hrr60 : Coach.hrr60(hrs.filter(p => p[2]), last.tEnd)) : null;
    const pts = last ? D.curve(hrs, last.tEnd) : [];
    const tr = D.trend(sets);
    take.textContent = D.takeaway(sets.length, hrr, tr);
    draw(pts, hrr);
    cvMsg.textContent = !last ? 'No sets yet.' : pts.length < 2 ? 'Not enough data: no trusted heart-rate readings after the last set.'
      : hrr ? 'Heart rate after the last set. Dots mark the peak and the reading 60 s later.' : 'Cooldown so far. HRR60 appears after 60 s of rest with good readings.';
    trend.textContent = tr.text;
    bars.replaceChildren(...tr.drops.map(d => { const b = mk('span', 'dbbar', `S${d.n} ${D.fmt(d.drop)}`); b.style.setProperty('--h', Math.max(8, Math.min(100, Math.abs(d.drop) * 2.5)) + '%'); return b; }));
    pc.textContent = D.poincareWords(pr.sd1, pr.sd2, pr.pts.length);
  }
  new MutationObserver(() => { if (!sum.hidden) render(); }).observe(sum, { attributes: true, attributeFilter: ['hidden'] });
  setInterval(() => { if (!sum.hidden) render(); }, 2000);
})(this);
