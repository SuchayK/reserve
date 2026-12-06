'use strict';
// Reserve dashboard motion (motion.css). Reads the DOM look.js and the page write, never writes their state.
// Skipped entirely under prefers-reduced-motion. Every step tolerates a missing element.
(function () {
  if (matchesMedia('(prefers-reduced-motion: reduce)')) return;
  function matchesMedia(q) { return !!(window.matchMedia && window.matchMedia(q).matches); }
  const $ = id => document.getElementById(id);
  const EASE = 'cubic-bezier(.2,.7,.2,1)';
  const safe = fn => { try { fn(); } catch (e) { /* motion must never break the page */ } };
  document.documentElement.classList.add('mo');

  /* 1. odometer: #reps, #gval, #rir roll when their text changes */
  function roll(node) {
    if (!node || !node.parentNode) return;
    const win = document.createElement('span'); win.className = 'mo-win';
    node.parentNode.insertBefore(win, node); win.appendChild(node);
    let last = node.textContent;
    new MutationObserver(() => {
      const now = node.textContent;
      if (now === last) return;
      const old = last; last = now;
      const ghost = document.createElement('span');
      ghost.className = 'mo-ghost ' + node.className; ghost.textContent = old; ghost.setAttribute('aria-hidden', 'true');
      win.appendChild(ghost);
      const opts = { duration: 420, easing: EASE };
      ghost.animate([{ transform: 'translateY(0)' }, { transform: 'translateY(-105%)' }], opts).onfinish = () => ghost.remove();
      node.animate([{ transform: 'translateY(105%)' }, { transform: 'translateY(0)' }], opts);
    }).observe(node, { childList: true, characterData: true, subtree: true });
  }
  ['reps', 'gval', 'rir'].forEach(id => safe(() => roll($(id))));

  /* 2. gauge sweep: each tick gets its index so the CSS transition can stagger along the ring */
  safe(() => {
    const g = $('gsvg'); if (!g) return;
    g.querySelectorAll('line').forEach((l, i) => l.style.setProperty('--i', i));
  });

  /* 3. pulse ring when the estimate reaches the target (lit span is both "now" and "target") */
  safe(() => {
    const sc = $('gscale'), dial = document.querySelector('.gauge .gdial'); if (!sc || !dial) return;
    const ring = document.createElement('div'); ring.className = 'mo-pulse'; ring.setAttribute('aria-hidden', 'true'); dial.appendChild(ring);
    let was = false;
    new MutationObserver(() => {
      const hit = !!sc.querySelector('span.now.tgt');
      if (hit && !was) { ring.classList.remove('go'); void ring.offsetWidth; ring.classList.add('go'); }
      was = hit;
    }).observe(sc, { attributes: true, attributeFilter: ['class'], subtree: true });
  });

  /* 4. new set rows wipe in; the page re-renders the whole list, so only a never-seen set number animates */
  function watchNew(box, keyOf, rowSel) {
    if (!box) return;
    const seen = new Set(); let first = true;
    const run = () => {
      const rows = [...box.querySelectorAll(rowSel)];
      rows.forEach(r => { const k = keyOf(r); if (k && !seen.has(k)) { seen.add(k); if (!first) r.classList.add('mo-new'); } });
      if (rows.length) first = false;
    };
    new MutationObserver(run).observe(box, { childList: true });
    run();
  }
  safe(() => watchNew($('hist'), r => (r.firstElementChild || r).textContent, ':scope > div'));
  safe(() => { const b = $('wlexs'); watchNew(b, r => r.querySelector('.wlexn') ? r.querySelector('.wlexn').textContent : '', '.wlexb'); });

  /* 5. rail: a disc slides to whichever button look.js marks .on */
  safe(() => {
    const rail = document.querySelector('.rail'); if (!rail) return;
    const links = [...rail.querySelectorAll('a.r')];
    const ind = document.createElement('i'); ind.className = 'mo-ind'; ind.setAttribute('aria-hidden', 'true'); rail.insertBefore(ind, rail.firstChild);
    const place = () => {
      const on = links.find(a => a.classList.contains('on')); if (!on) return;
      rail.style.setProperty('--mo-x', on.offsetLeft + 'px'); rail.style.setProperty('--mo-y', on.offsetTop + 'px');
      ind.style.width = on.offsetWidth + 'px'; ind.style.height = on.offsetHeight + 'px';
    };
    rail.classList.add('mo-live');
    links.forEach(a => new MutationObserver(place).observe(a, { attributes: true, attributeFilter: ['class'] }));
    addEventListener('resize', place, { passive: true });
    // first placement without a slide-in from the corner
    ind.style.transition = 'none'; place(); void ind.offsetWidth; ind.style.transition = '';
  });

  /* 6. status line: compress with scroll position, scrubbed both ways */
  safe(() => {
    const sl = $('statusline'); if (!sl) return;
    let raf = 0;
    const upd = () => { raf = 0; sl.style.setProperty('--mo-p', Math.min(1, Math.max(0, scrollY / (innerHeight * 0.45))).toFixed(3)); };
    addEventListener('scroll', () => { if (!raf) raf = requestAnimationFrame(upd); }, { passive: true });
    upd();
  });
})();
