// Pure helpers for live band streams: smoothing / downsampling / trust-friendly display.
// Shared by tests and (optionally) the dashboard — no DOM. Safe for other agents to import.
(function (root) {
  const BandSignal = {};

  /** Rolling median of the last n numeric samples (oldest dropped). */
  BandSignal.RollingMedian = class {
    constructor(n = 5) { this.n = Math.max(1, n | 0); this.buf = []; }
    push(v) {
      if (typeof v !== 'number' || !isFinite(v)) return this.value();
      this.buf.push(v);
      if (this.buf.length > this.n) this.buf.shift();
      return this.value();
    }
    value() {
      if (!this.buf.length) return null;
      const s = [...this.buf].sort((a, b) => a - b);
      return s[s.length >> 1];
    }
  };

  /**
   * HR display smoother: median of last `n` bpm, but freeze on last good when `trustOk` is false.
   * Returns { bpm, held } — held=true means we reused the last good value.
   */
  BandSignal.smoothHr = function (state, { bpm, trustOk, n = 5 } = {}) {
    const st = state || { med: new BandSignal.RollingMedian(n), lastGood: null };
    if (!state) state = st;
    if (typeof bpm === 'number' && bpm >= 30 && bpm <= 220 && trustOk !== false) {
      st.lastGood = st.med.push(bpm);
      return { state: st, bpm: st.lastGood, held: false };
    }
    return { state: st, bpm: st.lastGood, held: true };
  };

  /**
   * Downsample a dense wave stream for drawing (keeps extrema in each bucket so peaks survive).
   * points: [{t,v}, ...] sorted by t. Returns at most maxPoints.
   */
  BandSignal.downsampleWave = function (points, maxPoints = 200) {
    if (!points || points.length <= maxPoints) return points ? points.slice() : [];
    const out = [];
    const bucket = points.length / maxPoints;
    for (let i = 0; i < maxPoints; i++) {
      const a = Math.floor(i * bucket), b = Math.min(points.length, Math.floor((i + 1) * bucket));
      if (a >= b) continue;
      let lo = points[a], hi = points[a];
      for (let j = a; j < b; j++) {
        const p = points[j];
        if (p.v < lo.v) lo = p;
        if (p.v > hi.v) hi = p;
      }
      // keep time order: whichever came first, then the other if different
      if (lo === hi) out.push(lo);
      else if (lo.t <= hi.t) { out.push(lo); out.push(hi); }
      else { out.push(hi); out.push(lo); }
    }
    return out.slice(0, maxPoints);
  };

  /**
   * Estimate perceived IMU lag reduction if we flush samples mid-batch every `chunk` packets
   * instead of waiting for end-of-batch (analytic helper for docs / experiments).
   * pullMs = time to receive full batch; n = packet count.
   */
  BandSignal.midBatchLagSavings = function (pullMs, n, chunk = 3) {
    if (!(pullMs > 0) || !(n > 1)) return 0;
    const per = pullMs / n;
    // without mid-flush, last sample waits ~pullMs after first; with chunk flush, wait ~chunk*per
    return Math.max(0, pullMs - chunk * per);
  };

  if (typeof module !== 'undefined') module.exports = BandSignal; else root.BandSignal = BandSignal;
})(this);
