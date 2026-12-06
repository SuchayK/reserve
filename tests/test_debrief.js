// node tests/test_debrief.js: pure helpers in app/debrief.js
const D = require('../app/debrief.js');
const assert = require('assert');

// curve: only trusted points from 10 s before to 90 s after the set end, relative to tEnd
const hr = [[90, 120, true], [100, 150, true], [110, 140, false], [130, 130, true], [190, 100, true], [260, 90, true]];
assert.deepStrictEqual(D.curve(hr, 100), [[-10, 120], [0, 150], [30, 130], [90, 100]]);
assert.deepStrictEqual(D.curve(hr, 100, 140), [[-10, 120], [0, 150], [30, 130]]);
assert.deepStrictEqual(D.curve([], 100), []);

const S = (n, drop) => ({ n, hrr60: drop == null ? null : { drop } });
assert.strictEqual(D.trend([S(1, 30), S(2, 28)]).kind, 'none');
assert.strictEqual(D.trend([S(1, 30), S(2, null), S(3, 20)]).kind, 'none');   // missing sets are skipped, never invented
assert.strictEqual(D.trend([S(1, 30), S(2, 24), S(3, 18)]).kind, 'slower');
assert.strictEqual(D.trend([S(1, 15), S(2, 20), S(3, 25)]).kind, 'faster');
assert.strictEqual(D.trend([S(1, 20), S(2, 22), S(3, 21)]).kind, 'steady');
assert.strictEqual(D.trend([S(1, 20), { n: 2 }, S(3, 21)]).kind, 'none');

assert.ok(/Not enough data/.test(D.poincareWords(null, null, 5)));
assert.ok(/SD1\) is about 30 ms.*SD2\) about 90 ms.*40 beat pairs.*slow drift/.test(D.poincareWords(30, 90, 40)));
assert.ok(/large share/.test(D.poincareWords(60, 80, 40)));
assert.ok(/balanced/.test(D.poincareWords(40, 80, 40)));
assert.ok(/Experimental/.test(D.poincareWords(40, 80, 40)));

assert.ok(/nothing to debrief/.test(D.takeaway(0, null, D.trend([]))));
assert.ok(/Not enough data/.test(D.takeaway(2, null, D.trend([]))));
const t = D.takeaway(3, { peak: 150, at60: 120, drop: 30 }, { kind: 'slower' });
assert.ok(/30 bpm.*150 to 120.*slowing/.test(t), t);
assert.ok(!/slow|steady|holding/.test(D.takeaway(1, { peak: 150, at60: 120, drop: 30 }, { kind: 'none' })));
// HR rose after the set: negative drop reads as a rise, labels never print "--"
const r = D.takeaway(3, { peak: 120, at60: 125, drop: -5 }, { kind: 'none' });
assert.ok(/rose 5 bpm.*120 to 125/.test(r) && !/-5|fell/.test(r), r);
assert.strictEqual(D.fmt(-5), '+5'); assert.strictEqual(D.fmt(12), '-12'); assert.strictEqual(D.fmt(0), '-0');
assert.ok(!/--/.test(D.trend([S(1, -5), S(2, 0), S(3, 6)]).text));
console.log('debrief tests passed');
