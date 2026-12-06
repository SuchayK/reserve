// node tests/test_reps.js : rep counter on a real recorded set (7 slow curls, then ~17 fast ones)
const RC = require('../app/reps.js'); const fs = require('fs'); const path = require('path');
const rows = fs.readFileSync(path.join(__dirname, 'data', 'curl_set.csv'), 'utf8').trim().split('\n').map(l => l.split(',').map(Number));
const rc = new RC(); let sets = 0, prev = rc.phase;
for (const [t, x, y, z] of rows) { rc.push(t, x, y, z); if (rc.phase === 'active' && prev !== 'active') sets++; prev = rc.phase; }
const n = rc.reps.length, n0 = n;
console.log(`sets: ${sets}, reps: ${n}`);
if (sets !== 1) throw new Error(`expected exactly one set, got ${sets}`);
if (n < 20 || n > 26) throw new Error(`expected 20-26 reps, got ${n}`);
// the same set with the wrist held still must count nothing
const still = new RC(); for (const [t] of rows) still.push(t, 0.02, -0.7, 0.71);
if (still.reps.length) throw new Error('counted reps while still');
console.log('ok');

// glitch filter: a block of offset samples while the wrist rests is dropped; real motion passes through
const DG = require('../app/deglitch.js');
{
  const dg = new DG(); const out = [];
  for (let i = 0; i < 200; i++) {
    const t = i * 0.02, glitch = i >= 100 && i < 110;   // 0.2 s where Z reads -2.7 g instead of +1 g
    for (const q of dg.push([t, 0.03, -0.22, glitch ? -2.74 : 0.98])) out.push(q);
  }
  if (out.some(q => q[3] < 0)) throw new Error('glitch block was not removed');
  if (out.length !== 190) throw new Error(`expected 190 samples after dropping 10, got ${out.length}`);
  const dg2 = new DG(); let n = 0;
  for (const [t, x, y, z] of rows) n += dg2.push([t, x, y, z]).length;
  const rc2 = new RC(), dg3 = new DG();
  for (const p of rows) for (const q of dg3.push(p)) rc2.push(q[0], q[1], q[2], q[3]);
  if (rc2.reps.length !== n0) throw new Error(`glitch filter changed the rep count: ${rc2.reps.length} vs ${n0}`);
  console.log('deglitch ok');
}

// spoken cues: once per key, rate limited, urgent cues skip the limit, muted cues are not replayed later
const Cues = require('../app/cues.js');
{
  const out = []; const c = new Cues(t => out.push(t), { minGap: 3 });
  c.say('start1', 'Set 1 started', 0); c.say('start1', 'Set 1 started', 10);
  c.say('rir1_3', 'Three reps left', 1);            // too soon after the last cue: dropped
  c.say('rack1', 'Rack it', 1.5, true);              // urgent: spoken anyway
  c.muted = true; c.say('end1', 'Set 1 done', 20); c.muted = false; c.say('end1', 'Set 1 done', 30);
  c.say('ready2', 'Ready', 40);
  if (out.join('|') !== 'Set 1 started|Rack it|Ready') throw new Error('cues: ' + out.join('|'));
  if (Cues.repsLeft(2) !== 'Two reps left' || Cues.repsLeft(1) !== 'One rep left' || Cues.repsLeft(0) !== 'Near failure') throw new Error('repsLeft wording');
  console.log('cues ok');
}

require('./test_coach.js');
