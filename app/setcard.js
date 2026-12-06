(() => {
  'use strict';
  // Share card for the last finished set + optional phone buzz. Reads page globals, never writes them.
  const card = document.querySelector('.m-set');
  if (!card) return;
  let cap = { speeds: [], ref: null, buzzAt: null };   // live capture while the set is active
  let snap = null, lastSet = null;

  const btn = document.createElement('button');
  btn.className = 'sc-share'; btn.hidden = true; btn.textContent = 'Share this set';
  const row = document.createElement('div');
  row.className = 'controls sc-row'; row.appendChild(btn);
  card.appendChild(row);

  if (typeof navigator.vibrate === 'function') {
    const lab = document.createElement('label');
    lab.className = 'sc-buzz'; lab.title = 'simulated buzz in the replay';
    const cb = document.createElement('input'); cb.type = 'checkbox';
    lab.append(cb, document.createTextNode(' Buzz this phone'));
    row.appendChild(lab);
    window.addEventListener('reserve:msg', e => { if (cb.checked && e.detail && e.detail.k === 'buzzed') navigator.vibrate([200, 80, 200]); });
  }

  setInterval(() => {
    if (rc.phase === 'active') {
      const sm = rc.summary();
      cap.speeds = sm.speeds.slice(); cap.ref = sm.ref ?? null;
      if (SET.buzzed && cap.buzzAt == null) cap.buzzAt = rc.reps.length;
      if (!SET.buzzed) cap.buzzAt = null;
    }
    const h = history[0];
    if (h && h !== lastSet) {
      lastSet = h;
      snap = { h, speeds: cap.speeds, ref: cap.ref, buzzAt: cap.buzzAt };
      cap = { speeds: [], ref: null, buzzAt: null };
      btn.hidden = false;
    }
  }, 250);

  function draw(s) {
    const W = 1200, H = 630, c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d'), h = s.h, F = 'Manrope, system-ui, sans-serif';
    const bg = g.createLinearGradient(0, 0, W, H); bg.addColorStop(0, '#161a1c'); bg.addColorStop(1, '#0f1213');
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    const glow = g.createRadialGradient(1050, 60, 0, 1050, 60, 520); glow.addColorStop(0, 'rgba(156,192,174,.10)'); glow.addColorStop(1, 'rgba(156,192,174,0)');
    g.fillStyle = glow; g.fillRect(0, 0, W, H);
    const t = (txt, x, y, size, col, wt = 700, al = 'left') => { g.font = `${wt} ${size}px ${F}`; g.fillStyle = col; g.textAlign = al; g.fillText(txt, x, y); };
    t(`Set ${h.n}`, 60, 90, 44, '#9cc0ae', 800);
    t(String(h.reps), 60, 250, 150, '#ece6da', 800);
    t('reps', 60, 292, 28, '#b9b3a8', 600);
    t(String(h.rir), 330, 250, 150, '#ece6da', 800);
    t('reps in reserve (estimated)', 330, 292, 28, '#b9b3a8', 600);
    const sl = h.vl == null ? '–' : Math.round(h.vl * 100) + '%';
    t(sl, 800, 250, 150, '#ece6da', 800);
    t('rep slowdown', 800, 292, 28, '#b9b3a8', 600);
    // one bar per rep, height = speed / first-reps speed
    const n = s.speeds.length, bx = 60, bw = 1080, by = 345, bh = 140;
    g.strokeStyle = 'rgba(236,230,218,.2)'; g.lineWidth = 2; g.beginPath(); g.moveTo(bx, by + bh + 1); g.lineTo(bx + bw, by + bh + 1); g.stroke();
    if (n && s.ref) {
      const gap = 8, w = Math.min(60, (bw - gap * (n - 1)) / n), x0 = bx;
      s.speeds.forEach((v, i) => {
        const r = Math.min(1.15, v / s.ref), bar = Math.max(6, bh * r / 1.15), x = x0 + i * (w + gap);
        const mark = s.buzzAt != null && i === s.buzzAt - 1;
        g.fillStyle = mark ? '#9cc0ae' : 'rgba(236,230,218,.5)';
        g.beginPath(); g.roundRect(x, by + bh - bar, w, bar, 6); g.fill();
        if (mark) t('buzz', x + w / 2, by + bh + 34, 22, '#9cc0ae', 700, 'center');
      });
    } else t('no per-rep speeds captured', bx, by + 80, 24, '#8a857c', 600);
    const rise = h.peak != null && h.start != null ? ` (+${Math.max(0, h.peak - h.start)})` : '';
    t(h.peak != null ? `Peak HR ${h.peak} bpm${rise}` : 'Peak HR –', 60, 548, 30, '#ece6da', 700);
    t('Reserve · Hack the Waveform', 60, 595, 24, '#8a857c', 600);
    t(new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }), 1140, 595, 24, '#8a857c', 600, 'right');
    return c;
  }

  btn.addEventListener('click', async () => {
    if (!snap) return;
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    const c = draw(snap);
    window.__setcardCanvas = c;
    const blob = await new Promise(r => c.toBlob(r, 'image/png'));
    if (!blob) return;
    const name = `reserve-set-${snap.h.n}.png`, file = new File([blob], name, { type: 'image/png' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: `Reserve, set ${snap.h.n}` }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
    }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });
})();
