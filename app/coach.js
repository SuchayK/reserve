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

  if (typeof module !== 'undefined') module.exports = Coach; else root.Coach = Coach;
})(this);
