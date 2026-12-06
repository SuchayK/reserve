// Stand-in for the dashboard's WebSocket on the deployed site: plays the recorded set in the browser,
// mirroring replay() in server.py. Active only off localhost, or with ?replay in the URL.
(function () {
  const local = ['localhost', '127.0.0.1', '[::1]', ''].includes(location.hostname);
  if (local && !/[?&]replay\b/.test(location.search)) return;
  window.RESERVE_REPLAY = true;   // read by look.js: the AI coach is on by default for the sample set

  class ReplaySocket {
    constructor() {
      this.readyState = 0;
      this.onopen = this.onmessage = this.onclose = this.onerror = null;
      this.listeners = [];
      this.timer = null;
      setTimeout(() => this.open(), 0);   // let the page assign its handlers first
    }
    addEventListener(type, fn) { if (type === 'message') this.listeners.push(fn); }
    removeEventListener(type, fn) { this.listeners = this.listeners.filter(f => f !== fn); }
    emit(m) {
      const e = { data: JSON.stringify(m) };
      if (this.onmessage) this.onmessage(e);
      this.listeners.forEach(f => f(e));
    }
    send(s) {
      if (this.readyState !== 1) return;
      const c = JSON.parse(s);
      if (c.cmd === 'buzz') this.emit({ k: 'buzzed', why: c.why || '', sim: true });
    }
    close() {
      clearTimeout(this.timer);
      this.readyState = 3;
      if (this.onclose) this.onclose({});
    }
    async open() {
      let rows;
      try {
        const text = await (await fetch('sessions/demo_curls.jsonl')).text();
        rows = text.split('\n').filter(l => l.trim()).map(l => JSON.parse(l)).filter(r => r.m.k !== 'status');
      } catch (err) {
        this.readyState = 3;
        if (this.onerror) this.onerror(err);
        if (this.onclose) this.onclose({});
        return;
      }
      this.readyState = 1;
      if (this.onopen) this.onopen({});
      this.play(rows);
    }
    // Two passes of the recorded set, each followed by 9 s of a still wrist so the set closes (it needs 7 s
    // without a rep). Two sets give the AI coach something to compare. Then stop: looping would pile ever more
    // sets onto the same workout, so the page offers a reload instead.
    play(rows, pass = 1) {
      if (this.readyState !== 1 || !rows.length) return;   // empty session: nothing to play, stay quiet
      if (pass === 1) this.emit({ k: 'status', s: 'replay' });
      const t0 = rows[0].t, w0 = Date.now() / 1000, shift = w0 - t0;
      let i = 0, still = null;
      const step = () => {
        if (this.readyState !== 1) return;
        if (i >= rows.length) return this.rest(still, 9, () => pass < 2 ? this.play(rows, pass + 1) : window.dispatchEvent(new Event('reserve:replay-end')));
        const delay = (rows[i].t - t0) - (Date.now() / 1000 - w0);
        if (delay > 0.001) { this.timer = setTimeout(step, delay * 1000); return; }
        const m = Object.assign({}, rows[i++].m);
        if (m.k === 'imu') { m.d = m.d.map(p => [p[0] + shift].concat(p.slice(1))); still = m.d[m.d.length - 1]; }
        if ((m.k === 'wave' || m.k === 'bbi') && 'ts' in m) m.ts += shift;
        this.emit(m);
        step();
      };
      step();
    }
    // a still wrist for `secs` seconds: one batch of 50 samples a second, the last recorded sample held
    rest(last, secs, done) {
      let k = 0;
      const tick = () => {
        if (this.readyState !== 1) return;
        if (!last || k++ >= secs) return done();
        const t = Date.now() / 1000;
        this.emit({ k: 'imu', d: Array.from({ length: 50 }, (_, j) => [t - 1 + j / 50].concat(last.slice(1))) });
        this.timer = setTimeout(tick, 1000);
      };
      tick();
    }
  }
  window.WebSocket = ReplaySocket;
})();
