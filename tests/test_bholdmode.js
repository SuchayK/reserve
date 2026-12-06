// node tests/test_bholdmode.js: mode parameters and alert throttle in app/bholdmode.js
const B = require('../app/bholdmode.js');
const Coach = require('../app/coach.js');
const assert = require('assert');

const g = B.params('general'), hv = B.params('heavy');
const def = new Coach.BreathHold().o;
assert.strictEqual(g.holdFor, def.holdFor); assert.strictEqual(g.ampDrop, def.ampDrop);   // General = current defaults
assert.ok(hv.holdFor > g.holdFor, 'heavy tolerates a longer brace');
assert.ok(hv.ampDrop < g.ampDrop, 'heavy needs a clearer amplitude drop');
assert.deepStrictEqual(B.params('nope'), g);
B.params('heavy').holdFor = 99; assert.notStrictEqual(B.MODES.heavy.holdFor, 99);   // returns a copy

const t = B.throttle(30);
assert.strictEqual(t.last(), null); assert.strictEqual(t.wait(5), 0);
assert.ok(t.allow(100));
assert.ok(!t.allow(110)); assert.ok(!t.allow(129.9));
assert.strictEqual(t.wait(110), 20);
assert.ok(t.allow(130));
assert.strictEqual(t.last(), 130);
assert.ok(B.throttle().allow(0));
console.log('bholdmode ok');
