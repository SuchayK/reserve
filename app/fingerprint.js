// Rep fingerprint card (#25): every rep's raw wrist motion stacked over the average of the first three. Motion only, not medical.
(function (root) {
  'use strict';
  const N = 80;
  const Fp = {
    N,
    // linear resample of a numeric array to n points, endpoints kept
    resample(a, n) {
      const out = new Array(n);
      if (a.length === 1) return out.fill(a[0]);
      for (let i = 0; i < n; i++) {
        const p = i * (a.length - 1) / (n - 1), j = Math.min(Math.floor(p), a.length - 2), f = p - j;
        out[i] = a[j] * (1 - f) + a[j + 1] * f;
      }
      return out;
    },
    // mean pointwise std across reps / peak-to-peak of the mean curve, as a percentage
    spread(reps) {
      if (reps.length < 2) return null;
      const n = reps[0].length, m = reps.length, mean = [];
      let sd = 0;
      for (let i = 0; i < n; i++) {
        const mu = reps.reduce((s, r) => s + r[i], 0) / m; mean.push(mu);
        sd += Math.sqrt(reps.reduce((s, r) => s + (r[i] - mu) ** 2, 0) / m) / n;
      }
      const ptp = Math.max(...mean) - Math.min(...mean);
      return ptp > 0 ? 100 * sd / ptp : null;
    },
    // samples [[t,x,y,z]] between t0 and t1 -> |a| minus its mean, 3-point smoothed, 80 points
    cut(buf, t0, t1) {
      const mag = buf.filter(p => p[0] >= t0 && p[0] <= t1).map(p => Math.hypot(p[1], p[2], p[3]));
      if (mag.length < 8) return null;
      const mu = mag.reduce((a, b) => a + b, 0) / mag.length;
      const d = mag.map((v, i) => { const w = mag.slice(Math.max(0, i - 1), i + 2); return w.reduce((a, b) => a + b, 0) / w.length - mu; });
      return Fp.resample(d, N);
    },
    median(a) { const s = [...a].sort((x, y) => x - y); return s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; },
  };
  if (typeof module !== 'undefined' && module.exports) { module.exports = Fp; return; }

  const more = document.getElementById('more');
  if (!more) return;
  const mk = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
  const card = mk('section', 'card fpcard'); card.setAttribute('aria-label', 'Rep fingerprint');
  const h = mk('h2', null, 'Rep fingerprint '); h.appendChild(mk('span', 'k', 'raw wrist motion, every rep over your first three (white)'));
  const cv = mk('canvas'); cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', 'Overlaid wrist motion of each rep');
  const stats = mk('div', 'fpstats');
  const cell = (label) => { const c = mk('div', 'fpc'), v = mk('b', null, '–'); c.append(v, mk('span', null, label)); stats.appendChild(c); return v; };
  const vReps = cell('reps stacked'), vTempo = cell('tempo, s per rep'), vSpread = cell('spread');
  const msg = mk('p', 'fpmsg', 'Waiting for a set. Reps stack here once the counter has two.');
  card.append(h, cv, stats, msg);
  more.parentNode.insertBefore(card, more);

  let buf = [], key = '';
  const draw = (curves) => {
    const dpr = window.devicePixelRatio || 1, w = cv.clientWidth, hh = cv.clientHeight;
    cv.width = Math.round(w * dpr); cv.height = Math.round(hh * dpr);
    const g = cv.getContext('2d'); g.scale(dpr, dpr); g.clearRect(0, 0, w, hh);
    g.strokeStyle = 'rgba(255,255,255,.08)'; g.beginPath(); g.moveTo(0, hh / 2); g.lineTo(w, hh / 2); g.stroke();
    if (!curves.length) return;
    const all = curves.flat(), lo = Math.min(...all), hi = Math.max(...all), pad = 8, rng = hi - lo || 1;
    const line = (c, style, lw) => {
      g.beginPath();
      c.forEach((v, i) => { const x = pad + i * (w - 2 * pad) / (N - 1), y = hh - pad - (v - lo) / rng * (hh - 2 * pad); i ? g.lineTo(x, y) : g.moveTo(x, y); });
      g.strokeStyle = style; g.lineWidth = lw; g.lineJoin = 'round'; g.stroke();
    };
    const acc = getComputedStyle(document.documentElement).getPropertyValue('--acc').trim() || '#f26a2e';
    g.globalAlpha = 1;
    curves.forEach((c, i, a) => { g.globalAlpha = 0.25 + 0.75 * (a.length === 1 ? 1 : i / (a.length - 1)); line(c, acc, 2); });
    // the white reference is the average of your first three reps, so one quiet first rep doesn't flatten it
    const head = curves.slice(0, 3), ref = head[0].map((_, j) => head.reduce((t, c) => t + c[j], 0) / head.length);
    g.globalAlpha = 0.95; line(ref, '#fff', 2.5); g.globalAlpha = 1;
  };

  const update = () => {
    const reps = rc.reps, k = reps.length + ':' + (reps.length ? reps[0].t : '') + ':' + rc.phase;
    if (k === key) return; key = k;
    const curves = [], durs = [];
    for (let i = 0; i + 1 < reps.length; i++) {
      const c = Fp.cut(buf, reps[i].t, reps[i + 1].t);
      if (c) { curves.push(c); durs.push(reps[i + 1].t - reps[i].t); }
    }
    draw(curves);
    if (!curves.length) { vReps.textContent = vTempo.textContent = vSpread.textContent = '–'; msg.textContent = 'Waiting for a set. Reps stack here once the counter has two.'; return; }
    const sp = Fp.spread(curves);
    vReps.textContent = String(curves.length); vTempo.textContent = Fp.median(durs).toFixed(1);
    vSpread.textContent = sp == null ? '–' : Math.round(sp) + '%';
    msg.textContent = sp == null ? 'One rep so far. Spread needs two.' : sp < 15 ? 'Reps look consistent' : 'Reps are changing shape';
    msg.className = 'fpmsg' + (sp != null && sp >= 15 ? ' warn' : '');
  };

  window.addEventListener('reserve:msg', e => {
    const m = e.detail;
    if (!m || m.k !== 'imu') return;
    for (const p of m.d) if (!buf.length || p[0] > buf[buf.length - 1][0]) buf.push(p);
    const cut = buf[buf.length - 1][0] - 400; let i = 0; while (i < buf.length && buf[i][0] < cut) i++; if (i) buf = buf.slice(i);
    update();
  });
  window.addEventListener('resize', () => { key = ''; update(); });
})(this);
