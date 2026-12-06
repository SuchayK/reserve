// node tests/test_coach.js (also run from tests/test_reps.js): pure coaching logic in app/coach.js
const Coach = require('../app/coach.js');
const assert = (c, m) => { if (!c) throw new Error(m); };

// fatigue drift
{
  const s1 = { reps: 11, recov: 45 };
  assert(Coach.drift(s1, s1) === null, 'set 1 vs itself');
  assert(!Coach.drift(s1, { reps: 10, recov: 60 }).warn, 'small drop should not warn');
  const d = Coach.drift(s1, { reps: 6, recov: null });
  assert(d.warn && /45% fewer reps/.test(d.reasons[0]), 'rep drop warns: ' + d.reasons);
  assert(Coach.drift(s1, { reps: 11, recov: 95 }).warn, '2.1x recovery warns');
  assert(!Coach.drift(s1, { reps: 11, recov: null }, 60).warn, 'still early in rest: no warning');
  assert(/still recovering/.test(Coach.drift(s1, { reps: 11, recov: null }, 91).reasons[0]), 'long rest warns before ready');
  assert(Coach.drift({ reps: 11, recov: null }, { reps: 11, recov: 300 }).recovRatio === null, 'no set-1 recovery: no ratio');
  console.log('drift ok');
}

// goal modes
{
  const P = Coach.recoveryProgress;
  assert(P('strength', 0.95, 60) < 1 && P('strength', 0.95, 120) === 1, 'strength needs 2 min');
  assert(P('strength', 0.8, 200) < 1 && P('strength', 0.2, 300) === 1, 'strength: 90% or the 5 min cap');
  assert(P('growth', 0.7, 60) === 1 && P('growth', 0.69, 60) < 1, 'growth: 70% + 60 s');
  assert(P('endurance', 0.4, 30) === 1 && P('endurance', 0.4, 29) < 1, 'endurance: 40% + 30 s');
  assert(P('nonsense', 0.7, 60) === 1, 'unknown goal falls back to growth');
  assert(Coach.GOALS.strength.target === 3 && Coach.GOALS.endurance.target === 1, 'targets');
  console.log('goals ok');
}

// signal trust
{
  const T = Coach.trust;
  assert(T({ conf: [90, 92, 95], hrAge: 1 }).level === 'good', 'good signal');
  assert(T({ conf: [60, 65, 62], hrAge: 1 }).level === 'fair', 'middling confidence');
  assert(T({ conf: [20, 30, 90], hrAge: 1 }).level === 'poor', 'median confidence below 40');
  assert(T({ conf: [95], hrAge: 30 }).level === 'poor', 'stale HR');
  assert(T({ conf: [95], hrAge: 1, moveSd: 0.3 }).level === 'fair', 'moving wrist');
  assert(T({ conf: [95], hrAge: 1, snr: [-1, -1, -240] }).level === 'good' && T({ conf: [95], hrAge: 1, snr: [-240, -250, -235, -1] }).level === 'fair', 'snr');
  assert(T({ conf: [20], hrAge: 1, moveSd: 0.3 }).reasons.length === 2, 'reasons listed');
  console.log('trust ok');
}
