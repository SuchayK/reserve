// Breath-hold modes + alert throttle (#30). General = Coach.BreathHold defaults; Heavy tolerates a longer brace.
// Experimental, training estimate only: the wrist pulse is noisy and this is not validated.
(function (root) {
  'use strict';
  const MODES = {
    general: { holdFor: 5, ampDrop: 0.6 },
    heavy: { holdFor: 9, ampDrop: 0.45 },   // heavy single / isometric: longer hold and a clearer amplitude drop before it alerts
  };
  const THROTTLE_S = 30;
  const B = {
    MODES, THROTTLE_S,
    params(mode) { return Object.assign({}, MODES[mode] || MODES.general); },
    // at most one alert line per `gap` seconds (it gates this card's own "Last alert" line only, not the page's #bhold text); allow(t) records the alert when it returns true
    throttle(gap = THROTTLE_S) {
      let last = null;
      return {
        allow(t) { if (last != null && t - last < gap) return false; last = t; return true; },
        wait(t) { return last == null ? 0 : Math.max(0, gap - (t - last)); },
        last() { return last; },
      };
    },
  };
  if (typeof module !== 'undefined' && module.exports) { module.exports = B; return; }

  const more = document.getElementById('more');
  if (!more) return;
  const mk = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
  let mode = 'general';
  try { const s = localStorage.getItem('reserve.bholdmode'); if (s && MODES[s]) mode = s; } catch (e) { /* storage blocked: keep default */ }
  const card = mk('section', 'card bmcard'); card.setAttribute('aria-label', 'Breath-hold mode');
  const h = mk('h2', null, 'Breath-hold mode '); h.appendChild(mk('span', 'k', 'experimental'));
  const sw = mk('div', 'bmsw'); sw.setAttribute('role', 'group'); sw.setAttribute('aria-label', 'Mode');
  const btns = {};
  for (const m of ['general', 'heavy']) { const b = mk('button', 'bmbtn', m === 'general' ? 'General' : 'Heavy'); b.type = 'button'; btns[m] = b; sw.appendChild(b); }
  const info = mk('p', 'bmmsg'), thr = mk('p', 'bmmsg'), last = mk('p', 'bmmsg', 'Last alert: none yet.');
  card.append(h, sw, info, thr, last);
  more.parentNode.insertBefore(card, more);

  const th = B.throttle();
  function apply() {
    const p = B.params(mode);
    if (typeof bh !== 'undefined' && bh && bh.o) Object.assign(bh.o, p);   // the page's detector reads these options on every update
    for (const m in btns) { btns[m].classList.toggle('on', m === mode); btns[m].setAttribute('aria-pressed', String(m === mode)); }
    info.textContent = `${mode === 'heavy' ? 'Heavy' : 'General'}: alert after ${p.holdFor} s of shorter beats with the pulse wave under ${Math.round(p.ampDrop * 100)}% of normal.`;
  }
  for (const m in btns) btns[m].onclick = () => { mode = m; try { localStorage.setItem('reserve.bholdmode', m); } catch (e) { /* ignore */ } apply(); };
  apply();

  let prev = 'off';
  setInterval(() => {
    const st = typeof bh !== 'undefined' && bh ? bh.state : 'off', t = Date.now() / 1000;
    if (st === 'possible' && prev !== 'possible' && th.allow(t)) last.textContent = `Last alert: possible breath hold at ${new Date().toLocaleTimeString()} (experimental).`;
    prev = st;
    const w = th.wait(t);
    thr.textContent = w > 0 ? `This card's alert line is paused for ${Math.ceil(w)} s. The page's breath-hold readout still updates live.` : `Ready: this card logs at most one alert line per ${B.THROTTLE_S} s. The breath-hold readout still updates live.`;
  }, 1000);
})(typeof window !== 'undefined' ? window : globalThis);
