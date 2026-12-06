// Stand-in for the dashboard's WebSocket on the deployed site: plays the recorded set in the browser,
// mirroring replay() in server.py. Active only off localhost, or with ?replay in the URL.
(function () {
  const local = ['localhost', '127.0.0.1', '[::1]', ''].includes(location.hostname);
  if (local && !/[?&]replay\b/.test(location.search)) return;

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
    play(rows) {
      if (this.readyState !== 1 || !rows.length) return;   // empty session: nothing to play, stay quiet
      this.emit({ k: 'status', s: 'replay' });
      const t0 = rows[0].t, w0 = Date.now() / 1000, shift = w0 - t0;
      let i = 0;
      const step = () => {
        if (this.readyState !== 1) return;
        if (i >= rows.length) { this.timer = setTimeout(() => this.play(rows), 2000); return; }
        const delay = (rows[i].t - t0) - (Date.now() / 1000 - w0);
        if (delay > 0.001) { this.timer = setTimeout(step, delay * 1000); return; }
        const m = Object.assign({}, rows[i++].m);
        if (m.k === 'imu') m.d = m.d.map(p => [p[0] + shift].concat(p.slice(1)));
        if ((m.k === 'wave' || m.k === 'bbi') && 'ts' in m) m.ts += shift;
        this.emit(m);
        step();
      };
      step();
    }
  }
  window.WebSocket = ReplaySocket;
})();
