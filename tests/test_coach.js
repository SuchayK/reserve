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
  assert(T({ conf: [95], hrAge: 30 }).level === 'fair', 'stale HR is only fair');
  assert(T({ conf: [95], hrAge: 90 }).level === 'poor', 'no HR for a minute (server down) is poor');
  // no pulse wave or SNR at all (e.g. demo_curls): judged on HR confidence alone, so a good HR stays good
  assert(T({ conf: [90, 91, 89], hrAge: 1, snr: [], moveSd: 0 }).level === 'good', 'missing optical data is not poor');
  assert(T({ conf: [90], hrAge: 1, snr: [-1, -1, -1, -1] }).level === 'good', 'SNR of -1 everywhere is not poor');
  // hysteresis: confidence hovering around 68-70 doesn't flip the level back and forth
  assert(T({ conf: [68], hrAge: 1, prev: 'good' }).level === 'good' && T({ conf: [68], hrAge: 1, prev: 'fair' }).level === 'fair', 'confidence hysteresis');
  assert(T({ conf: [95], hrAge: 1, moveSd: 0.15, prev: 'good' }).level === 'good' && T({ conf: [95], hrAge: 1, moveSd: 0.15, prev: 'fair' }).level === 'fair', 'movement hysteresis');
  assert(T({ conf: [42], hrAge: 1, prev: 'poor' }).level === 'poor' && T({ conf: [42], hrAge: 1, prev: 'fair' }).level === 'fair', 'poor hysteresis');
  assert(T({ conf: [95], hrAge: 1, moveSd: 0.3 }).level === 'fair', 'moving wrist');
  assert(T({ conf: [95], hrAge: 1, snr: [-1, -1, -240] }).level === 'good' && T({ conf: [95], hrAge: 1, snr: [-240, -250, -235, -1] }).level === 'fair', 'snr');
  assert(T({ conf: [20], hrAge: 1, moveSd: 0.3 }).reasons.length === 2, 'reasons listed');
  console.log('trust ok');
}

// summary: HRR60, Poincare, totals
{
  const hrs = []; for (let t = 0; t <= 200; t++) hrs.push([t, t < 100 ? 80 + t * 0.4 : Math.max(90, 120 - (t - 100) * 0.5)]);
  const r = Coach.hrr60(hrs, 100);
  assert(r && r.peak === 120 && r.at60 === 90 && r.drop === 30, 'hrr60 ' + JSON.stringify(r));
  assert(Coach.hrr60(hrs, 100, 140) === null, 'rest shorter than 60 s: no HRR60');
  assert(Coach.hrr60(hrs.filter(p => p[0] < 150), 100) === null, 'no data at 60 s');
  const bbi = []; for (let i = 0; i < 100; i++) bbi.push(800 + 50 * Math.sin(i / 8) + (i % 2 ? 10 : -10));
  bbi.splice(50, 0, 1500);   // artefact
  const p = Coach.poincare(bbi);
  assert(p.pts.length === 98, 'artefact pairs dropped: ' + p.pts.length);
  assert(p.sd1 > 10 && p.sd1 < 20 && p.sd2 > 40, `sd1 ${p.sd1} sd2 ${p.sd2}`);
  assert(Coach.poincare([800, 810]).sd1 === null, 'too few beats');
  const T = Coach.totals([{ reps: 11, t0: 60, tEnd: 85, rest: 53 }, { reps: 21, t0: 138, tEnd: 185, rest: 9 }, { reps: 6, t0: 195, tEnd: 205, rest: null }]);
  assert(T.sets === 3 && T.reps === 38 && T.duration === 145 && T.avgRest === 31, 'totals ' + JSON.stringify(T));
  console.log('summary ok');
}

// breathing pacer
{
  const P = Coach.pacer;
  assert(P(0).phase === 'in' && P(0).size === 0 && P(0).left === 5, 'start of inhale');
  assert(P(5).phase === 'out' && Math.abs(P(5).size - 1) < 1e-9, 'top of the breath');
  assert(P(9.5).phase === 'out' && P(9.5).left === 1 && P(10).breath === 1 && P(10).phase === 'in', 'cycle');
  assert(Math.abs(P(2.5).size - 0.5) < 1e-9, 'eased midpoint');
  const c = Coach.pacedCompare([{ hrr60: { drop: 20 }, paced: true }, { hrr60: { drop: 30 }, paced: true }, { hrr60: { drop: 15 } }, { hrr60: null, paced: true }]);
  assert(c.paced === 25 && c.natural === 15 && c.nPaced === 2 && c.nNatural === 1, 'paced compare ' + JSON.stringify(c));
  console.log('pacer ok');
}

// experimental breath-hold check, on synthetic data: 60 s still and breathing normally, a 20 s hold
// (beats 12% shorter, pulse amplitude halved), then release with longer beats
{
  const run = (hold, still = true) => {
    const bh = new Coach.BreathHold(); const states = new Set();
    let tb = 0;
    for (let t = 0; t < 110; t += 0.08) {
      const inHold = hold && t >= 60 && t < 80, after = hold && t >= 80 && t < 95;
      bh.pulse(t, (inHold ? 0.5 : 1) * Math.sin(2 * Math.PI * t * 1.2));
      const ibi = inHold ? 0.88 : after ? 1.12 : 1.0;   // seconds
      if (t >= tb + ibi * 0.85) { tb = t; bh.beat(t, Math.round(ibi * 850)); }
      bh.still(t, still);
      if (Math.abs(t * 4 - Math.round(t * 4)) < 0.04) states.add(bh.update(t));
    }
    return states;
  };
  const h = run(true);
  assert(h.has('possible') && h.has('rebound'), 'hold then rebound: ' + [...h]);
  const n = run(false);
  assert(!n.has('possible') && n.has('watching'), 'normal breathing: ' + [...n]);
  const m = run(true, false);
  assert(m.size === 1 && m.has('off'), 'moving wrist: off');
  console.log('breath-hold ok');
}

// the breath-hold pulse buffer stays bounded with pulse samples only (no beats arriving)
{
  const bh = new Coach.BreathHold();
  for (let t = 0; t < 600; t += 0.08) bh.pulse(t, Math.sin(t));
  assert(bh.wave.length < 66 / 0.08 + 2 && bh.wave[0][0] >= 600 - 66, 'pulse buffer trimmed: ' + bh.wave.length);
  console.log('breath-hold buffer ok');
}
