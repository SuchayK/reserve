const assert = require('assert');
const BandSignal = require('../app/band_signal.js');

const m = new BandSignal.RollingMedian(5);
[1, 9, 3, 3, 3].forEach((v) => m.push(v));
assert.strictEqual(m.value(), 3);

let st = null;
let r = BandSignal.smoothHr(st, { bpm: 70, trustOk: true });
st = r.state;
assert.strictEqual(r.bpm, 70);
r = BandSignal.smoothHr(st, { bpm: 180, trustOk: false });
assert.strictEqual(r.bpm, 70);
assert.strictEqual(r.held, true);

const wave = [];
for (let i = 0; i < 1000; i++) wave.push({ t: i * 0.01, v: Math.sin(i / 10) * 1000 });
const ds = BandSignal.downsampleWave(wave, 100);
assert.ok(ds.length <= 100);
assert.ok(ds.length >= 50);

const save = BandSignal.midBatchLagSavings(500, 10, 3);
assert.ok(save > 200);

console.log('test_band_signal: ok');
