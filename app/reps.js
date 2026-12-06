// Rep counter for wrist accelerometer data (g units, band timestamps in seconds).
// Shared by ui.html and the offline tests.
(function (root) {
  class RepCounter {
    constructor(opts = {}) {
      this.o = Object.assign({
        minAmp: 0.8,       // g, peak-to-peak of the filtered motion for one rep
        minThr: 0.18,      // g, smallest hysteresis threshold
        minDur: 0.6,       // s between reps
        maxDur: 6.0,
        startGap: 6.0,     // two reps within this many seconds start a set
        endIdle: 7.0,      // no rep for this long ends the set
        evenRatio: 1.5,    // the first three reps' spacing must agree within this factor
      }, opts);
      this.reset();
    }
    reset() {
      this.win = []; this.med = [[], [], []]; this.axis = null; this.n = 0;
      this.base = null; this.lp = 0; this.state = 'idle'; this.ext = [0, 0];
      this.lastRepT = null; this.pending = null; this.reps = []; this.phase = 'waiting'; this.lastT = null;
      this.sig = [];
    }
    // returns true when the rep list or phase changed
    push(t, x, y, z) {
      if (this.lastT != null && t <= this.lastT) return false;   // drop out-of-order samples
      this.lastT = t;
      // 3-sample median per axis removes single-sample spikes
      const v = [x, y, z].map((a, i) => { const m = this.med[i]; m.push(a); if (m.length > 3) m.shift(); return [...m].sort((p, q) => p - q)[m.length >> 1]; });
      this.win.push([t, v[0], v[1], v[2]]);
      while (this.win.length && this.win[0][0] < t - 4) this.win.shift();
      if (++this.n % 10 === 0 || !this.axis) this.axis = this._pca() || this.axis;
      if (!this.axis) return false;
      // baseline is a 3-D vector (~1.5 s average), so a change of axis never creates a step
      if (this.base == null) this.base = v.slice(); else for (let i = 0; i < 3; i++) this.base[i] += (v[i] - this.base[i]) / 75;
      const p = (v[0] - this.base[0]) * this.axis[0] + (v[1] - this.base[1]) * this.axis[1] + (v[2] - this.base[2]) * this.axis[2];
      this.lp += (p - this.lp) * 0.3;
      const s = this.lp; this.sig.push([t, s]); while (this.sig.length && this.sig[0][0] < t - 4) this.sig.shift();
      let sd = 0; { const a = this.sig.map(q => q[1]); const m = a.reduce((u, w) => u + w, 0) / a.length; sd = Math.sqrt(a.reduce((u, w) => u + (w - m) ** 2, 0) / a.length); }
      const thr = Math.max(this.o.minThr, 0.35 * sd);
      let changed = false;
      if (this.phase === 'active' && this.lastRepT != null && t - this.lastRepT > this.o.endIdle) { this.phase = 'done'; changed = true; }
      
      if (this.state !== 'high' && s > thr) { this.state = 'high'; this.ext = [Math.min(this.ext[0], s), s]; }
      else if (this.state === 'high') {
        this.ext[1] = Math.max(this.ext[1], s);
        if (s < -thr) {
          this.state = 'low'; this.ext[0] = s;
        }
      } else if (this.state === 'low') {
        this.ext[0] = Math.min(this.ext[0], s);
      }
      // a rep completes when the signal comes back up through zero after a high and a low
      if (this.state === 'low' && s > 0) {
        const amp = this.ext[1] - this.ext[0];
        this.state = 'idle'; this.ext = [0, 0];
        if (amp >= this.o.minAmp) changed = this._rep(t, amp) || changed;
      }
      return changed;
    }
    _rep(t, amp) {
      const dur = this.lastRepT == null ? null : t - this.lastRepT;
      if (dur != null && dur < this.o.minDur) return false;
      const rep = { t, amp, dur: dur != null && dur <= this.o.maxDur ? dur : null };
      rep.speed = rep.dur ? amp / rep.dur : null;
      if (this.phase !== 'active') {
        // a set starts only after 3 evenly spaced reps (random arm movement rarely does that)
        const P = this.pending || [];
        if (P.length && t - P[P.length - 1].t > this.o.startGap) P.length = 0;
        P.push(rep); this.pending = P; this.lastRepT = t;
        if (P.length >= 3) {
          const d1 = P[P.length - 2].t - P[P.length - 3].t, d2 = P[P.length - 1].t - P[P.length - 2].t;
          if (Math.max(d1, d2) / Math.min(d1, d2) <= this.o.evenRatio) {
            this.reps = P.slice(-3).map((r, i) => i === 0 ? Object.assign({}, r, { dur: null, speed: null }) : r);
            this.phase = 'active'; this.pending = null; return true;
          }
          P.shift();
        }
        return false;
      }
      this.reps.push(rep); this.lastRepT = t; return true;
    }
    _pca() {
      const b = this.win; if (b.length < 40) return null;
      const n = b.length, m = [0, 0, 0];
      for (const p of b) for (let i = 0; i < 3; i++) m[i] += p[i + 1] / n;
      const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
      for (const p of b) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) C[i][j] += (p[i + 1] - m[i]) * (p[j + 1] - m[j]) / n;
      if (C[0][0] + C[1][1] + C[2][2] < 0.002) return null;   // not moving: keep the current axis
      let v = this.axis ? this.axis.slice() : [0.6, 0.6, 0.5];
      for (let k = 0; k < 15; k++) { const w = [0, 1, 2].map(i => C[i][0] * v[0] + C[i][1] * v[1] + C[i][2] * v[2]); const nn = Math.hypot(...w) || 1; v = w.map(q => q / nn); }
      if (this.axis && v[0] * this.axis[0] + v[1] * this.axis[1] + v[2] * this.axis[2] < 0) v = v.map(q => -q);
      return v;
    }
    // speed loss vs the best of the first three reps, and a reps-in-reserve band from it
    summary() {
      const raw = this.reps.map(r => r.speed).filter(Boolean);
      // rolling median of 3 so one early/late detection doesn't swing the bars
      const sp = raw.map((v, i) => { const w = raw.slice(Math.max(0, i - 1), i + 2).sort((a, b) => a - b); return w[w.length >> 1]; });
      if (sp.length < 3) return { reps: this.reps.length, speeds: sp, vl: null, rir: null };
      const first = sp.slice(0, 3).sort((a, b) => a - b), ref = first[1];
      const last = sp.slice(-2), cur = last.reduce((a, b) => a + b, 0) / last.length;
      const vl = Math.max(0, 1 - cur / ref);
      const rir = vl < 0.10 ? '4+' : vl < 0.20 ? '3' : vl < 0.30 ? '2' : vl < 0.40 ? '1' : '0';
      return { reps: this.reps.length, speeds: sp, ref, vl, rir };
    }
  }
  if (typeof module !== 'undefined') module.exports = RepCounter; else root.RepCounter = RepCounter;
})(this);
