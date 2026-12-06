// node tests/test_reps.js : rep counter on a real recorded set (7 slow curls, then ~17 fast ones)
const RC = require('../app/reps.js'); const fs = require('fs'); const path = require('path');
const rows = fs.readFileSync(path.join(__dirname, 'data', 'curl_set.csv'), 'utf8').trim().split('\n').map(l => l.split(',').map(Number));
const rc = new RC(); let sets = 0, prev = rc.phase;
for (const [t, x, y, z] of rows) { rc.push(t, x, y, z); if (rc.phase === 'active' && prev !== 'active') sets++; prev = rc.phase; }
const n = rc.reps.length;
console.log(`sets: ${sets}, reps: ${n}`);
if (sets !== 1) throw new Error(`expected exactly one set, got ${sets}`);
if (n < 20 || n > 26) throw new Error(`expected 20-26 reps, got ${n}`);
// the same set with the wrist held still must count nothing
const still = new RC(); for (const [t] of rows) still.push(t, 0.02, -0.7, 0.71);
if (still.reps.length) throw new Error('counted reps while still');
console.log('ok');
