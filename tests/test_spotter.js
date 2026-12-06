// node tests/test_spotter.js: the optical set detector's state machine on synthetic pulse waves (the demo recording has no grip in it)
const Sp = require('../app/spotter.js');
const assert = require('assert');

const HZ = 12.5;
// feed seconds [t0, t1) of a 1.2 Hz pulse of the given amplitude; returns the state log [[t, state]]
function run(d, t0, t1, amp, snr, opts = {}) {
  const log = [];
  for (let t = t0; t < t1 - 1e-9; t += 1 / HZ) {
    if (!opts.noWave) d.wave(t, 50000 + amp * Math.sin(2 * Math.PI * 1.2 * t));
    if (snr != null && Math.abs(t - Math.round(t)) < 0.5 / HZ) d.snr(t, snr);
    log.push([t, d.step(t)]);
  }
  return log;
}
const first = (log, s) => { const e = log.find(x => x[1] === s); return e ? e[0] : null; };

// no wave yet: abstain, say nothing
let d = Sp.create();
assert.strictEqual(d.step(0), 'nosignal');

// D12: baseline learning
d = Sp.create();
let log = run(d, 0, 4, 1000, -150);
assert.strictEqual(d.state(), 'calibrating'); assert.strictEqual(d.baseline(), null);
log = run(d, 4, 14, 1000, -150);
assert.strictEqual(d.state(), 'idle');
assert.ok(d.baseline().amp > 1000 && d.baseline().amp < 2000, `baseline amp ${d.baseline().amp}`);
assert.strictEqual(d.baseline().snr, -150);

// a grip episode: amplitude collapses and SNR drops -> active within ~1-2 s, release -> resting within ~1.5-3 s
let t = 14;
log = run(d, t, t + 8, 100, -200); t += 8;
const tIn = first(log, 'active');
assert.ok(tIn != null && tIn - 14 <= 3.5, `entered active at +${tIn - 14}`);
assert.ok(d.takeStart()); assert.ok(!d.takeStart());
log = run(d, t, t + 8, 1000, -150);
const tOut = first(log, 'resting');
assert.ok(tOut != null && tOut - t <= 4.5, `left active at +${tOut - t}`);
assert.strictEqual(d.state(), 'resting');
assert.ok(log.every(x => x[1] !== 'active' || x[0] < tOut), 'no re-entry while recovering');
t += 8;

// a second grip works from resting
log = run(d, t, t + 6, 100, -200); t += 6;
assert.strictEqual(d.state(), 'active');
log = run(d, t, t + 8, 1000, -150); t += 8;

// no flicker: one noisy SNR sample and one flat wave sample change nothing
log = run(d, t, t + 4, 1000, -150); t += 4;
d.snr(t, -400);
d.wave(t, 50000); const s1 = d.step(t);
log = run(d, t + 0.1, t + 4, 1000, -150); t += 4;
assert.ok([s1, ...log.map(x => x[1])].every(s => s === 'resting'), 'steady state held');

// SNR alone cannot trip it: strong pulse + bad SNR stays out of a set; unknown SNR (-1) does not block a pulse collapse
d = Sp.create(); run(d, 0, 14, 1000, -150);
log = run(d, 14, 24, 1000, -230);
assert.ok(log.every(x => x[1] === 'idle'));
log = run(d, 24, 32, 100, -1);
assert.strictEqual(d.state(), 'active');

// a brief dip shorter than the dwell never starts a set
d = Sp.create(); run(d, 0, 14, 1000, -150);
log = run(d, 14, 14.4, 100, -200); log = log.concat(run(d, 14.4, 24, 1000, -150));
assert.ok(log.every(x => x[1] === 'idle'), 'short dip ignored');

// poor-signal abstain: the wave stops mid-grip, state is nosignal and nothing starts or ends; it resumes after
d = Sp.create(); run(d, 0, 14, 1000, -150); run(d, 14, 22, 100, -200);
assert.strictEqual(d.state(), 'active');
log = run(d, 22, 30, 100, -200, { noWave: true });
assert.strictEqual(d.state(), 'nosignal');
assert.ok(log.every(x => x[1] === 'active' || x[1] === 'nosignal'));
run(d, 30, 36, 1000, -150);
assert.strictEqual(d.state(), 'resting');

// abstain during calibration: restarts instead of learning from a gap
d = Sp.create(); run(d, 0, 5, 1000, -150); run(d, 5, 12, 1000, -150, { noWave: true });
assert.strictEqual(d.state(), 'nosignal'); assert.strictEqual(d.baseline(), null);

// burst-timed input (the real band sends the wave in clumps): idle by 10 s, progress follows the readings and never shows 100% while calibrating
d = Sp.create();
let nextWave = 0, idleAt = null, prog = 0;
for (let t = 0; t < 12; t += 0.5) {
  while (nextWave <= t) {   // a clump of 5 samples every 0.4 s, 4 stamped just before it arrived
    for (let k = 0; k < 5; k++) d.wave(nextWave - 0.4 + k * 0.08, 50000 + 1000 * Math.sin(2 * Math.PI * 1.2 * (nextWave + k * 0.08)));
    nextWave += 0.4;
  }
  const st = d.step(t);
  if (st === 'calibrating') { const p = d.calProgress(t); assert.ok(p < 1 && p >= prog, `progress ${p}`); prog = p; }
  if (st === 'idle' && idleAt == null) idleAt = t;
}
assert.ok(idleAt != null && idleAt <= 10, `burst idle at ${idleAt}`);

// agreement with the accel counter
assert.strictEqual(Sp.agree('active', 'active'), true); assert.strictEqual(Sp.agree('active', 'waiting'), false);
assert.strictEqual(Sp.agree('resting', 'done'), true); assert.strictEqual(Sp.agree('idle', 'active'), false);
assert.strictEqual(Sp.agree('calibrating', 'active'), null); assert.strictEqual(Sp.agree('nosignal', 'done'), null);
console.log('test_spotter ok');
