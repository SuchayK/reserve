// Signal deck: one row per band channel (live rate + 30 s sparkline) and a "Data quality" ledger.
// Read-only: listens to look.js's 'reserve:msg' event and never touches the page's own state.
(() => {
  'use strict';
  const WIN = 10, SPAN = 30;
  const CH = [
    ['imu', 'Motion', 'wrist motion, 50 samples a second', 'samples/s', 'g'],
    ['wave', 'Pulse wave', 'optical pulse wave from the green light', 'samples/s', ''],
    ['hr', 'Heart rate', 'beats per minute from the band', 'per s', 'bpm'],
    ['bbi', 'Beat gaps', 'time between heartbeats', 'per s', 'ms'],
    ['rr', 'Breathing', 'breaths per minute, estimated', 'per s', '/min'],
    ['snr', 'Optical signal', 'signal-to-noise; -1 means no lock', 'per s', ''],
    ['motion', 'Movement flag', 'band says the wrist is moving', 'per s', ''],
  ];
  const st = {};   // channel -> { arr: [arrival s, count], pts: [[t, v]], last, lastPt }
  for (const c of CH) st[c[0]] = { arr: [], pts: [], last: null, lastPt: 0 };
  // Ledger: same rules as ui.html handle() ('hr': 30-220 bpm and conf 0-100; 'bbi': 250-2000 ms)
  // and the page's Deglitch class from deglitch.js (own instance, so the page's is untouched).
  const led = { hr: 0, hrN: 0, bbi: 0, bbiN: 0, imu: 0, imuN: 0, lost: 0, lastLost: null };
  const dg = typeof Deglitch === 'function' ? new Deglitch() : null;
  const now = () => Date.now() / 1000;

  function note(ch, n, v) {
    const s = st[ch], t = now();
    s.arr.push([t, n]);
    if (v != null && isFinite(v)) { s.last = v; if (t - s.lastPt >= 0.25) { s.pts.push([t, v]); s.lastPt = t; } }
    while (s.arr.length && s.arr[0][0] < t - WIN) s.arr.shift();
    while (s.pts.length && s.pts[0][0] < t - SPAN) s.pts.shift();
  }
  function onMsg(m) {
    switch (m.k) {
      case 'imu':
        for (const p of m.d) { led.imuN++; if (dg) { dg.push(p); led.imu = dg.dropped; } }
        { const p = m.d[m.d.length - 1]; note('imu', m.d.length, p ? Math.hypot(p[1], p[2], p[3]) : null); }
        break;
      case 'wave': note('wave', 1, m.v); break;
      case 'hr': led.hrN++; { const ok = m.bpm >= 30 && m.bpm <= 220 && m.conf >= 0 && m.conf <= 100; if (!ok) led.hr++; note('hr', 1, ok ? m.bpm : null); } break;
      case 'bbi': led.bbiN++; { const ok = m.ms > 250 && m.ms < 2000; if (!ok) led.bbi++; note('bbi', 1, ok ? m.ms : null); } break;
      case 'rr': note('rr', 1, m.v); break;
      case 'snr':
        note('snr', 1, m.v);
        if (m.v === -1 && m.ts !== led.lastLost) { led.lastLost = m.ts; led.lost++; }   // snr arrives in time order, so the last timestamp is enough to skip repeats
        break;
      case 'motion': note('motion', 1, m.v); break;
    }
  }

  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const card = el('section', 'card signaldeck'), rows = {}, lrows = {};
  card.id = 'signaldeck';
  card.appendChild(el('h2', null, 'Signal deck'));
  const body = el('div', 'sd-body'), deck = el('div', 'sd-rows'), ledger = el('div', 'sd-ledger');
  for (const [k, name, what, , unit] of CH) {
    const r = el('div', 'sd-row'), nm = el('div', 'sd-name'), cv = el('canvas', 'sd-spark');
    nm.append(el('b', null, name), el('span', null, what));
    const rate = el('div', 'sd-rate'), val = el('div', 'sd-val');
    r.append(nm, cv, rate, val);
    deck.appendChild(r);
    rows[k] = { cv, rate, val, unit };
  }
  ledger.appendChild(el('h3', null, 'Data quality'));
  ledger.appendChild(el('p', 'sd-from', 'from this session'));
  const LROWS = [
    ['hr', 'Heart-rate readings rejected', 'outside 30-220 bpm or confidence outside 0-100'],
    ['bbi', 'Beat gaps rejected', 'outside 250-2000 ms'],
    ['imu', 'Motion samples dropped', 'decoding glitches removed by the deglitch filter'],
    ['lost', 'Seconds of optical lock lost', 'signal-to-noise reported as -1'],
  ];
  for (const [k, name, why] of LROWS) {
    const r = el('div', 'sd-lrow'), n = el('b', null, '0'), d = el('div');
    d.append(el('span', null, name), el('small', null, why));
    r.append(n, d); ledger.appendChild(r); lrows[k] = n;
  }
  body.append(deck, ledger); card.appendChild(body);

  function spark(cv, pts) {
    const dpr = window.devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
    if (!w || !h) return;
    if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
    if (pts.length < 2) return;
    const t1 = now(), vs = pts.map(p => p[1]);
    let lo = Math.min(...vs), hi = Math.max(...vs); if (hi === lo) { hi += 1; lo -= 1; }
    g.beginPath();
    pts.forEach((p, i) => { const x = (1 - (t1 - p[0]) / SPAN) * w, y = h - 2 - (p[1] - lo) / (hi - lo) * (h - 4); i ? g.lineTo(x, y) : g.moveTo(x, y); });
    g.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue('--acc').trim() || '#f26a2e';
    g.lineWidth = 1.5; g.stroke();
  }
  function draw() {
    const t = now();
    for (const [k] of CH) {
      const s = st[k], r = rows[k];
      while (s.arr.length && s.arr[0][0] < t - WIN) s.arr.shift();   // prune here too, so a channel that stops goes idle
      const n = s.arr.reduce((a, p) => a + p[1], 0), seen = s.arr.length > 0;
      r.rate.textContent = seen ? `${(n / WIN).toFixed(n / WIN < 10 ? 1 : 0)}/s` : s.last == null ? 'no data' : 'idle';
      r.val.textContent = s.last == null ? '-' : `${Math.abs(s.last) >= 1000 ? Math.round(s.last) : +s.last.toFixed(2)} ${r.unit}`.trim();
      r.rate.classList.toggle('idle', !seen);
      spark(r.cv, s.pts);
    }
    lrows.hr.textContent = led.hr; lrows.bbi.textContent = led.bbi; lrows.imu.textContent = led.imu; lrows.lost.textContent = led.lost;
  }

  const anchor = document.getElementById('more');
  if (anchor) anchor.parentNode.insertBefore(card, anchor); else document.body.appendChild(card);
  window.addEventListener('reserve:msg', e => onMsg(e.detail));
  setInterval(draw, 500); draw();
})();
