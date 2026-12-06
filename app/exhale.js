// Exhale-on-effort cue (#31). Experimental training aid, not medical. Never buzzes the band (a band buzz means "rack it").
(function (root) {
  'use strict';
  // Pure detector on the rep counter's filtered motion signal s (t seconds). The signal dips low, then rises
  // back through zero: that rise is the lifting effort, so cue exhale there. Only while active, once per rep.
  function createDetector(o) {
    const opt = Object.assign({ minThr: 0.18, minGap: 0.6 }, o);
    let armed = false, last = -Infinity;
    const win = [];
    return {
      push(t, s, active) {
        win.push(s); if (win.length > 200) win.shift();
        const m = win.reduce((a, b) => a + b, 0) / win.length;
        const sd = Math.sqrt(win.reduce((a, b) => a + (b - m) ** 2, 0) / win.length);
        const thr = Math.max(opt.minThr, 0.35 * sd);
        if (!active) { armed = false; return false; }
        if (s < -thr) { armed = true; return false; }
        if (armed && s > 0) {
          armed = false;
          if (t - last >= opt.minGap) { last = t; return true; }
        }
        return false;
      },
    };
  }
  const Ex = { createDetector };
  if (typeof module !== 'undefined' && module.exports) { module.exports = Ex; return; }

  const more = document.getElementById('more');
  if (!more) return;
  const KEY = 'reserve.exhale';
  const mk = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
  let on = false; try { on = localStorage.getItem(KEY) === '1'; } catch (e) { /* storage blocked: stay off */ }
  const card = mk('section', 'card excard'); card.setAttribute('aria-label', 'Exhale cue');
  const h = mk('h2', null, 'Exhale cue '); h.appendChild(mk('span', 'k', 'experimental and approximate: the rep counter\'s axis sign can flip which phase is the effort'));
  const lab = mk('label', 'exrow'); const cb = mk('input'); cb.type = 'checkbox'; cb.checked = on;
  lab.append(cb, mk('span', null, 'Exhale cue (experimental)'));
  const flash = mk('div', 'exflash', 'Exhale'); flash.setAttribute('aria-live', 'polite');
  const cnt = mk('p', 'exmsg', '');
  card.append(h, lab, flash, cnt);
  more.parentNode.insertBefore(card, more);

  let n = 0, seen = -Infinity, audio = null;
  const det = createDetector();
  const status = () => { cnt.textContent = !cb.checked ? 'Off. Turn it on, then start a set.' : n ? 'Approximate cues this set: ' + n : 'On. Cues start once a set is active.'; };
  const tone = () => {
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      const osc = audio.createOscillator(), g = audio.createGain();
      osc.frequency.value = 440; g.gain.setValueAtTime(0.04, audio.currentTime);
      g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + 0.25);
      osc.connect(g); g.connect(audio.destination); osc.start(); osc.stop(audio.currentTime + 0.25);
    } catch (e) { /* no audio: the visual cue still shows */ }
  };
  const fire = () => {
    n++; window.__exhaleCues = n; status();
    card.classList.remove('pulse'); flash.classList.remove('show'); void card.offsetWidth;
    card.classList.add('pulse'); flash.classList.add('show');
    tone(); if (navigator.vibrate && navigator.userActivation?.hasBeenActive) navigator.vibrate(60);   // Chrome logs an error for a vibrate before the first tap
  };
  cb.addEventListener('change', () => { try { localStorage.setItem(KEY, cb.checked ? '1' : '0'); } catch (e) { /* ignore */ } n = 0; status(); });
  status();

  window.addEventListener('reserve:msg', e => {
    const m = e.detail;
    if (!m || m.k !== 'imu' || typeof rc === 'undefined') return;
    const active = rc.phase === 'active';
    for (const p of rc.sig) {
      if (p[0] <= seen) continue;
      seen = p[0];
      if (det.push(p[0], p[1], active) && cb.checked) fire();
    }
  });
})(this);
