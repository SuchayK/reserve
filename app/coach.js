// Coaching logic that doesn't touch the page, so node can test it (tests/test_coach.js).
(function (root) {
  const Coach = {};

  // ---- fatigue drift: each set compared with set 1 ----
  // first/cur: { reps, recov }  recov = seconds until recovered after that set (null if not reached).
  // recovSoFar: seconds into the current rest when it hasn't recovered yet (a lower bound on recov).
  // Warn at >= 30% fewer reps or >= 2x the recovery time of set 1.
  Coach.drift = function (first, cur, recovSoFar) {
    if (!first || !cur || first === cur || !(first.reps > 0)) return null;
    const repDrop = 1 - cur.reps / first.reps;
    let recovRatio = null, still = false;
    if (first.recov > 0) {
      if (cur.recov != null) recovRatio = cur.recov / first.recov;
      else if (recovSoFar != null && recovSoFar >= 2 * first.recov) { recovRatio = recovSoFar / first.recov; still = true; }
    }
    const reasons = [];
    if (repDrop >= 0.3) reasons.push(`${Math.round(repDrop * 100)}% fewer reps than set 1`);
    if (recovRatio != null && recovRatio >= 2)
      reasons.push(still ? `still recovering after ${recovRatio.toFixed(1)}x set 1's recovery time` : `recovery took ${recovRatio.toFixed(1)}x as long as after set 1`);
    return { repDrop, recovRatio, warn: reasons.length > 0, reasons };
  };

  // ---- goal modes: where the wrist buzzes and what counts as recovered ----
  // target = buzz when the estimate reaches this many reps left (top of the goal's range)
  // frac = share of the set's heart-rate rise that must be gone, min = minimum rest (s), max = rest after which we call it anyway
  Coach.GOALS = {
    strength:  { label: 'Strength',      range: '2-3', target: 3, frac: 0.9, min: 120, max: 300 },
    growth:    { label: 'Muscle growth', range: '1-2', target: 2, frac: 0.7, min: 60,  max: 180 },
    endurance: { label: 'Endurance',     range: '0-1', target: 1, frac: 0.4, min: 30,  max: 120 },
  };
  // progress 0..1 toward "ready"; recovered = share of the HR rise that is gone, elapsed = seconds of rest
  Coach.recoveryProgress = function (goal, recovered, elapsed) {
    const g = Coach.GOALS[goal] || Coach.GOALS.growth;
    return Math.min(1, Math.max(Math.min(recovered / g.frac, Math.min(1, elapsed / g.min)), elapsed / g.max));
  };

  // ---- signal trust: can we believe the heart rate right now? ----
  // conf: HR confidence readings (0-100) from the last ~6 s; hrAge: seconds since the last HR reading;
  // moveSd: accel magnitude spread over the last 2 s (g); snr: optical SNR readings from the last ~10 s (-1 = none;
  // more negative looks worse in our recordings, so only a consistently very low median counts); jump: |HR - recent median| in bpm.
  // Returns level good / fair / poor (worst component wins) and short reasons.
  // prev = the level currently shown; thresholds shift with it (hysteresis) so readings near a boundary don't flicker.
  // Missing optical data (no SNR, no pulse wave) never counts against the HR. A gap in HR readings is "fair" at first
  // (the shown HR is just getting old) and only "poor" after a minute (nothing is arriving, e.g. the server stopped).
  Coach.trust = function ({ conf = [], hrAge = Infinity, moveSd = 0, snr = [], jump = 0, prev = null } = {}) {
    const R = [], lv = { good: 0, fair: 1, poor: 2 }; let level = 'good';
    const worse = (l, why) => { if (lv[l] > lv[level]) level = l; R.push(why); };
    let confMed = null;
    const wasGood = prev == null || prev === 'good', wasPoor = prev === 'poor';
    if (hrAge > 60) worse('poor', 'no heart-rate readings');
    else if (hrAge > 10) worse('fair', `no new heart-rate reading for ${Math.round(hrAge)} s`);
    if (hrAge <= 60 && conf.length) {
      const c = confMed = [...conf].sort((a, b) => a - b)[conf.length >> 1];
      if (c < (wasPoor ? 45 : 40)) worse('poor', `low confidence (${c}%)`);
      else if (c < (wasGood ? 65 : 72)) worse('fair', `confidence ${c}%`);
    }
    if (moveSd >= (wasGood ? 0.18 : 0.12)) worse('fair', 'wrist moving');
    const sv = snr.filter(v => v !== -1).sort((a, b) => a - b);
    if (sv.length >= 3 && sv[sv.length >> 1] <= -230) worse('fair', 'weak optical signal');
    if (jump > 25) worse('fair', 'heart rate jumped');
    return { level, reasons: R, conf: confMed };
  };

  // ---- heart-rate recovery in the first 60 s after a set (HRR60) ----
  // hrs: [[t, bpm], ...] for the session; tEnd: when the set ended (s). until: when the rest was cut short (next set), if any.
  // peak = highest HR from 5 s before to 15 s after the end (HR keeps climbing briefly), at60 = median HR 55-65 s after.
  Coach.hrr60 = function (hrs, tEnd, until = Infinity) {
    if (until < tEnd + 60) return null;
    const win = (a, b) => hrs.filter(p => p[0] >= tEnd + a && p[0] <= tEnd + b).map(p => p[1]);
    const pk = win(-5, 15), late = win(55, 65).sort((x, y) => x - y);
    if (!pk.length || !late.length) return null;
    const peak = Math.max(...pk), at60 = late[late.length >> 1];
    return { peak, at60, drop: peak - at60 };
  };

  // ---- Poincare plot statistics of beat intervals: SD1 (short-term, beat-to-beat) and SD2 (longer-term) ----
  // bbi: beat intervals in ms, in order. Pairs whose change is over 20% are treated as artefacts and skipped.
  Coach.poincare = function (bbi) {
    const pts = [];
    for (let i = 0; i + 1 < bbi.length; i++) {
      const a = bbi[i], b = bbi[i + 1];
      if (a > 250 && b > 250 && a < 2000 && b < 2000 && Math.abs(b - a) <= 0.2 * a) pts.push([a, b]);
    }
    if (pts.length < 20) return { pts, sd1: null, sd2: null };   // too few beats for a meaningful spread
    const v = arr => { const m = arr.reduce((x, y) => x + y, 0) / arr.length; return arr.reduce((x, y) => x + (y - m) ** 2, 0) / arr.length; };
    const sd1 = Math.sqrt(v(pts.map(([a, b]) => (b - a) / Math.SQRT2)));
    const sd2 = Math.sqrt(v(pts.map(([a, b]) => (b + a) / Math.SQRT2)));
    return { pts, sd1, sd2 };
  };

  // ---- totals for the summary card; sets: [{ reps, t0, tEnd, rest }] in order ----
  Coach.totals = function (sets) {
    if (!sets.length) return null;
    const rests = sets.map(s => s.rest).filter(r => r != null);
    return {
      sets: sets.length,
      reps: sets.reduce((a, s) => a + s.reps, 0),
      duration: sets[sets.length - 1].tEnd - sets[0].t0,
      avgRest: rests.length ? rests.reduce((a, b) => a + b, 0) / rests.length : null,
    };
  };

  // ---- breathing pacer: 5 s in, 5 s out (6 breaths a minute) ----
  // t = seconds since the pacer started. frac = progress through the current half (0..1), size = 0..1 for the animation.
  Coach.pacer = function (t, inS = 5, outS = 5) {
    const cyc = inS + outS, k = Math.floor(t / cyc), u = t - k * cyc;
    const phase = u < inS ? 'in' : 'out', frac = phase === 'in' ? u / inS : (u - inS) / outS;
    const ease = x => 0.5 - 0.5 * Math.cos(Math.PI * x);
    return { phase, frac, breath: k, left: Math.ceil((phase === 'in' ? inS - u : cyc - u) - 1e-9), size: phase === 'in' ? ease(frac) : 1 - ease(frac) };
  };
  // HRR60 after paced vs natural rests; sets: [{ hrr60: {drop} | null, paced }]
  Coach.pacedCompare = function (sets) {
    const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
    const P = sets.filter(s => s.hrr60 && s.paced).map(s => s.hrr60.drop), N = sets.filter(s => s.hrr60 && !s.paced).map(s => s.hrr60.drop);
    return { paced: avg(P), natural: avg(N), nPaced: P.length, nNatural: N.length };
  };

  // ---- EXPERIMENTAL breath-hold check (e.g. holding the breath through a plank or a paused rep) ----
  // Only runs while the wrist has been still for a while. Looks for beat intervals shortening against the previous
  // ~30 s together with a drop in pulse-wave amplitude, then a rebound (intervals longer than baseline) after release.
  // It says "possible breath hold", never more: optical pulse at the wrist is noisy and this is not validated.
  class BreathHold {
    constructor(o = {}) {
      this.o = Object.assign({ stillFor: 12, shorten: 0.9, ampDrop: 0.6, holdFor: 5, rebound: 1.05, reboundWin: 20 }, o);
      this.beats = []; this.wave = []; this.stillSince = null; this.state = 'off'; this.possibleAt = null; this.since = null; this.releasedAt = null; this.info = null;
    }
    beat(t, ms) { this.beats.push([t, ms]); this._trim(t); }
    pulse(t, v) { this.wave.push([t, v]); if (this.wave[0][0] < t - 65) this._trim(t); }   // keep ~60 s even when no beats arrive
    still(t, isStill) { if (!isStill) this.stillSince = null; else if (this.stillSince == null) this.stillSince = t; }
    _trim(t) { while (this.beats.length && this.beats[0][0] < t - 60) this.beats.shift(); while (this.wave.length && this.wave[0][0] < t - 60) this.wave.shift(); }
    static med(a) { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; }
    _amp(a, b) {   // median peak-to-trough of the pulse wave in 2.5 s windows between a and b
      const out = [];
      for (let w = a; w + 2.5 <= b; w += 2.5) {
        const v = this.wave.filter(p => p[0] >= w && p[0] < w + 2.5).map(p => p[1]).sort((x, y) => x - y);
        if (v.length >= 10) out.push(v[Math.floor(v.length * 0.95)] - v[Math.floor(v.length * 0.05)]);
      }
      return BreathHold.med(out);
    }
    update(t) {
      this._trim(t);
      if (this.stillSince == null || t - this.stillSince < this.o.stillFor) { this.state = 'off'; this.possibleAt = this.releasedAt = this.since = null; return this.state; }
      const base = BreathHold.med(this.beats.filter(p => p[0] >= t - 40 && p[0] < t - 12).map(p => p[1]));
      const recentB = this.beats.filter(p => p[0] >= t - 8).map(p => p[1]), recent = BreathHold.med(recentB);
      const baseN = this.beats.filter(p => p[0] >= t - 40 && p[0] < t - 12).length;
      if (base == null || baseN < 6 || recentB.length < 4) { this.state = 'watching'; return this.state; }
      const ampBase = this._amp(t - 40, t - 12), ampNow = this._amp(t - 7.5, t);
      const shorter = recent < this.o.shorten * base, ampLow = ampBase != null && ampNow != null && ampNow < this.o.ampDrop * ampBase;
      this.info = { base, recent, ampBase, ampNow };
      if (shorter && ampLow) this.since = this.since ?? t; else this.since = null;   // the pattern has to hold for a few seconds
      if (this.since != null && t - this.since >= this.o.holdFor) { this.state = 'possible'; this.possibleAt = this.possibleAt ?? t; this.releasedAt = null; }
      else if (this.since != null && this.state === 'possible') { /* keep showing it */ }
      else if (this.possibleAt != null) {
        this.releasedAt = this.releasedAt ?? t;
        if (recent > this.o.rebound * base) this.state = 'rebound';
        else if (t - this.releasedAt > this.o.reboundWin) { this.state = 'watching'; this.possibleAt = this.releasedAt = null; }
        else if (this.state !== 'rebound') this.state = 'released';
      } else this.state = 'watching';
      return this.state;
    }
  }
  Coach.BreathHold = BreathHold;

  if (typeof module !== 'undefined') module.exports = Coach; else root.Coach = Coach;
})(this);
