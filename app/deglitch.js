// Drops decoding glitches in accelerometer data: while the wrist is at rest (|a| ~ steady), a sudden
// break from the resting level is held for up to HOLD s. If it snaps back, the held samples were a
// glitch and are dropped; otherwise they were real motion and are released in order.
class Deglitch {
  constructor(o = {}) { this.o = Object.assign({ HOLD: 0.6, BREAK: 0.6, BACK: 0.25, STILL: 0.06 }, o); this.mags = []; this.held = []; this.dropped = 0; }
  push(p) {   // returns the samples to pass on (0..n)
    const m = Math.hypot(p[1], p[2], p[3]), o = this.o;
    const med = this.mags.length ? [...this.mags].sort((a, b) => a - b)[this.mags.length >> 1] : m;
    const still = this.mags.length >= 25 && this._sd() < o.STILL;
    if (this.held.length) {
      if (Math.abs(m - med) < o.BACK) { this.dropped += this.held.length; this.held = []; return this._accept(p, m); }   // snapped back: glitch
      this.held.push(p);
      if (p[0] - this.held[0][0] > o.HOLD) { const out = this.held; this.held = []; for (const q of out) this._remember(Math.hypot(q[1], q[2], q[3])); return out; }   // real motion
      return [];
    }
    if (still && Math.abs(m - med) > o.BREAK) { this.held = [p]; return []; }
    return this._accept(p, m);
  }
  _accept(p, m) { this._remember(m); return [p]; }
  _remember(m) { this.mags.push(m); if (this.mags.length > 50) this.mags.shift(); }
  _sd() { const a = this.mags, mu = a.reduce((s, v) => s + v, 0) / a.length; return Math.sqrt(a.reduce((s, v) => s + (v - mu) ** 2, 0) / a.length); }
}
if (typeof module !== 'undefined') module.exports = Deglitch; else this.Deglitch = Deglitch;
