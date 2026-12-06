// node tests/test_exhale.js: pure exhale detector in app/exhale.js
const Ex = require('../app/exhale.js');
const assert = require('assert');
const run = (active, reps, period = 2) => {
  const d = Ex.createDetector(); const cues = []; const dt = 0.02;
  for (let i = 0; i < reps * period / dt; i++) { const t = i * dt; if (d.push(t, Math.sin(2 * Math.PI * t / period + Math.PI), active(t))) cues.push(t); }
  return cues;
};
// -sin: goes low first, then rises through zero once per period
let c = run(() => true, 5);
assert.strictEqual(c.length, 5, 'one cue per down-up cycle: ' + c);
for (let i = 1; i < c.length; i++) assert.ok(c[i] - c[i - 1] > 1.9, 'no double cue within a rep');
assert.strictEqual(run(() => false, 5).length, 0, 'none while idle');
c = run(t => t > 4, 5);
assert.ok(c.every(t => t > 4) && c.length >= 2, 'cues only once active');
// jitter around zero right after a rise must not double cue
const d = Ex.createDetector(); let n = 0;
for (const [t, s] of [[0, -0.5], [0.1, 0.01], [0.12, -0.02], [0.14, 0.02], [0.16, -0.03], [0.18, 0.03]]) if (d.push(t, s, true)) n++;
assert.strictEqual(n, 1);
console.log('test_exhale ok');
