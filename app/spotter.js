// Optical set detector (#17, #32), experimental: grip squeezes the wrist, so the pulse wave shrinks and SNR drops. Training estimate only, not medical.
(function (root) {
  'use strict';
  const DEF = {
    win: 1.5,         // s of pulse wave used for one amplitude reading
    minN: 8,        // wave samples needed in that window (~0.7 s at 12 Hz; the band sends the wave in bursts)
    calSec: 7, calN: 12,   // D12: warm-up length and amplitude readings needed before a baseline exists
    snrKeep: 3,      // s a valid SNR reading stays usable
    gap: 3,          // s without a pulse wave means abstain
    enterRatio: 0.5, exitRatio: 0.75,   // amplitude vs baseline
    enterSnr: 15, exitSnr: 8,           // SNR points below baseline
    enterDwell: 1, exitDwell: 1, minActive: 3,   // s: hysteresis so it never flickers
  };
  const med = (a) => { const s = [...a].sort((x, y) => x - y), n = s.length; return n ? (n % 2 ? s[n >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };
  const range = (a) => { const s = [...a].sort((x, y) => x - y), n = s.length; return s[Math.floor(0.9 * (n - 1))] - s[Math.floor(0.1 * (n - 1))]; };

  // Feed wave(t, v) and snr(t, v), call step(t) often. step returns the state: nosignal | calibrating | idle | active | resting.
  function create(cfg) {
    const c = Object.assign({}, DEF, cfg);
    let waves = [], snrs = [], cal = [], calSnr = [], calStart = null, base = null;
    let st = 'nosignal', prev = 'idle', lastWave = null, hitSince = null, backSince = null, activeSince = null, amp = null;
    const m = {
      wave(t, v) { if (isFinite(v)) { waves.push([t, v]); lastWave = t; } },
      snr(t, v) { if (isFinite(v) && v !== -1) snrs.push([t, v]); },   // -1 means "no reading"
      step(t) {
        waves = waves.filter(p => p[0] > t - c.win); snrs = snrs.filter(p => p[0] > t - c.snrKeep);
        if (lastWave == null || t - lastWave > c.gap) {
          if (st !== 'nosignal') { prev = st; st = 'nosignal'; }
          hitSince = backSince = null; amp = null;
          if (!base) { cal = []; calSnr = []; calStart = null; }
          return st;
        }
        amp = waves.length >= c.minN ? range(waves.map(p => p[1])) : null;
        if (st === 'nosignal') { st = base ? prev : 'calibrating'; hitSince = backSince = null; }
        if (amp == null) return st;
        const sv = med(snrs.map(p => p[1]));
        if (!base) {
          if (calStart == null) calStart = t;
          cal.push(amp); if (sv != null) calSnr.push(sv);
          if (t - calStart >= c.calSec && cal.length >= c.calN) { base = { amp: med(cal), snr: med(calSnr) }; st = 'idle'; }
          return st;
        }
        const ratio = amp / base.amp;
        const snrDrop = sv != null && base.snr != null ? base.snr - sv : null;   // unknown SNR never counts for or against
        const hit = ratio < c.enterRatio && (snrDrop == null || snrDrop >= c.enterSnr);
        const back = ratio > c.exitRatio && (snrDrop == null || snrDrop <= c.exitSnr);
        if (st !== 'active') {
          hitSince = hit ? (hitSince == null ? t : hitSince) : null;
          if (hitSince != null && t - hitSince >= c.enterDwell) { st = 'active'; activeSince = t; hitSince = backSince = null; m.started = true; }
        } else {
          backSince = back ? (backSince == null ? t : backSince) : null;
          if (backSince != null && t - backSince >= c.exitDwell && t - activeSince >= c.minActive) { st = 'resting'; backSince = hitSince = null; }
        }
        return st;
      },
      baseline: () => base, amp: () => amp, state: () => st,
      calProgress: (t) => (calStart == null || base ? 0 : Math.min(1, (t - calStart) / c.calSec, cal.length / c.calN)),   // counts readings too, so bursty input never shows 100% early
      takeStart() { const s = m.started; m.started = false; return s; },   // true once per entry into active
      started: false,
    };
    return m;
  }

  // does the optical state match the accel counter's phase (waiting | active | done)?
  const agree = (st, phase) => (st === 'active' ? phase === 'active' : st === 'idle' || st === 'resting' ? phase !== 'active' : null);
  const Sp = { DEF, create, agree };
  if (typeof module !== 'undefined' && module.exports) { module.exports = Sp; return; }

  const KEY = 'reserve.spotter.autostart';
  const more = document.getElementById('more');
  if (!more) return;
  const mk = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
  const card = mk('section', 'card spcard'); card.setAttribute('aria-label', 'Optical set detector');
  const h = mk('h2', null, 'Optical set detector (experimental) '); h.appendChild(mk('span', 'k', 'grip shrinks the pulse wave'));
  const pill = mk('b', 'sppill', '–'), cmp = mk('p', 'spcmp', ''), msg = mk('p', 'spmsg', '');
  const row = mk('div', 'sprow'); row.append(pill, cmp);
  const lab = mk('label', 'sptog'), box = mk('input'); box.type = 'checkbox';
  try { box.checked = localStorage.getItem(KEY) === '1'; } catch (e) { box.checked = false; }
  box.addEventListener('change', () => { try { localStorage.setItem(KEY, box.checked ? '1' : '0'); } catch (e) { /* storage blocked: stays session-only */ } });
  lab.append(box, mk('span', null, 'Let the optical detector start a new set'));
  card.append(h, row, msg, lab);
  more.parentNode.insertBefore(card, more);

  const det = create();
  const now = () => Date.now() / 1000;
  const TEXT = {
    nosignal: ['No signal', 'Needs the band: no pulse wave right now, so nothing is guessed.'],
    calibrating: ['Calibrating', 'Learning your resting pulse strength. Keep the wrist still and relaxed, no grip.'],
    idle: ['Idle', 'Waiting for a grip.'],
    active: ['Set active', 'Pulse wave collapsed: grip detected.'],
    resting: ['Resting', 'Grip released and the pulse wave recovered.'],
  };
  const render = () => {
    const t = now(), st = det.step(t), [name, text] = TEXT[st];
    pill.textContent = name; pill.className = 'sppill ' + st;
    let line = text;
    if (st === 'calibrating') line += ` ${Math.round(100 * det.calProgress(t))}%`;
    else if (det.baseline() && det.baseline().snr == null) line += ' Baseline uses pulse strength only (no SNR readings yet).';
    msg.textContent = line;
    const ph = typeof rc === 'object' && rc ? rc.phase : null, a = agree(st, ph);
    cmp.textContent = a == null ? `Accel counter: ${ph || '–'}` : `Accel counter: ${ph} (${a ? 'agrees' : 'differs'})`;
    cmp.className = 'spcmp' + (a === false ? ' warn' : '');
    if (det.takeStart() && box.checked && ph === 'done') document.getElementById('reset').click();
  };
  window.addEventListener('reserve:msg', e => {
    const m = e.detail;
    if (!m) return;
    if (m.k === 'wave') det.wave(now(), m.v); else if (m.k === 'snr') det.snr(now(), m.v);
  });
  setInterval(render, 500); render();
})(this);
