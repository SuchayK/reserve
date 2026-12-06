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
  Coach.trust = function ({ conf = [], hrAge = Infinity, moveSd = 0, snr = [], jump = 0 } = {}) {
    const R = [], lv = { good: 0, fair: 1, poor: 2 }; let level = 'good';
    const worse = (l, why) => { if (lv[l] > lv[level]) level = l; R.push(why); };
    if (hrAge > 10) worse('poor', 'no pulse reading');
    else if (conf.length) {
      const c = [...conf].sort((a, b) => a - b)[conf.length >> 1];
      if (c < 40) worse('poor', `low confidence (${c}%)`); else if (c < 70) worse('fair', `confidence ${c}%`);
    }
    if (moveSd >= 0.15) worse('fair', 'wrist moving');
    const sv = snr.filter(v => v !== -1).sort((a, b) => a - b);
    if (sv.length >= 3 && sv[sv.length >> 1] <= -230) worse('fair', 'weak optical signal');
    if (jump > 25) worse('fair', 'heart rate jumped');
    return { level, reasons: R };
  };

  if (typeof module !== 'undefined') module.exports = Coach; else root.Coach = Coach;
})(this);
