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
