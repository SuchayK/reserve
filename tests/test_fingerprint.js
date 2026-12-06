// node tests/test_fingerprint.js: pure helpers in app/fingerprint.js
const Fp = require('../app/fingerprint.js');
const assert = require('assert');

const r = Fp.resample([0, 1, 2, 3, 4], 80);
assert.strictEqual(r.length, 80);
assert.strictEqual(r[0], 0); assert.strictEqual(r[79], 4);
assert.strictEqual(Fp.resample([5], 80).length, 80);

const sine = (amp, ph = 0) => Array.from({ length: 80 }, (_, i) => amp * Math.sin(2 * Math.PI * i / 79 + ph));
assert.ok(Fp.spread([sine(1), sine(1), sine(1)]) < 1e-9);
assert.strictEqual(Fp.spread([sine(1)]), null);
const diff = Fp.spread([sine(1), sine(0.5, 1), sine(1.4, 2)]);
assert.ok(diff > 15, `different reps spread ${diff}`);

// cut: a 1 g baseline plus a 2 s sine on x, 50 Hz
const buf = Array.from({ length: 200 }, (_, i) => [i / 50, 0.5 * Math.sin(2 * Math.PI * i / 100), 0, 1]);
const c = Fp.cut(buf, 0, 2);
assert.strictEqual(c.length, 80);
assert.strictEqual(Fp.cut(buf, 0, 0.05), null);
assert.strictEqual(Fp.median([3, 1, 2]), 2); assert.strictEqual(Fp.median([1, 2, 3, 4]), 2.5);
console.log('test_fingerprint ok');
