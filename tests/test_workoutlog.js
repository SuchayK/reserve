// node tests/test_workoutlog.js: pure helpers in app/workoutlog.js
const W = require('../app/workoutlog.js');
const assert = require('assert');

// the page's history is newest first
const hist = [
  { n: 2, reps: 8, rir: '2', vl: 0.234, rest: null, recov: null },
  { n: 1, reps: 10, rir: '4+', vl: 0.08, rest: 91.6, recov: 74.2 },
];
const now = Date.UTC(2026, 11, 6, 20, 0, 0);
const rec = W.buildRecord(hist, ' Push ', { 1: 'Curl', 2: '' }, now);
assert.strictEqual(rec.split, 'Push');
assert.strictEqual(rec.date, '2026-12-06T20:00:00.000Z');
assert.deepStrictEqual(rec.sets.map(s => s.n), [1, 2]);   // oldest first
assert.deepStrictEqual(rec.sets[0], { n: 1, ex: 'Curl', reps: 10, rir: 4, slow: 8, rest: 92, recov: 74 });
assert.strictEqual(rec.sets[1].rest, null);
assert.deepStrictEqual(rec.exercises, ['Curl']);
assert.deepStrictEqual(rec.totals, { sets: 2, reps: 18, endRir: 2 });
assert.strictEqual(W.buildRecord([], 'Push', {}, now), null);
assert.strictEqual(W.buildRecord(hist.slice(0, 1).map(h => Object.assign({}, h, { rir: '–', vl: null })), '', {}, now).split, 'Custom');
assert.strictEqual(W.buildRecord(hist.slice(0, 1).map(h => Object.assign({}, h, { rir: '–' })), 'Pull', {}, now).totals.endRir, null);

// validation: a good record round-trips, totals are recomputed, bad ones are dropped
assert.deepStrictEqual(W.validateRecord(JSON.parse(JSON.stringify(rec))), rec);
const lie = Object.assign({}, rec, { totals: { sets: 99, reps: 999, endRir: 0 } });
assert.strictEqual(W.validateRecord(lie).totals.reps, 18);
const bad = [null, 5, {}, Object.assign({}, rec, { date: 'nope' }), Object.assign({}, rec, { split: '  ' }), Object.assign({}, rec, { split: 4 }),
  Object.assign({}, rec, { sets: [] }), Object.assign({}, rec, { sets: 'x' }), Object.assign({}, rec, { sets: Array(101).fill(rec.sets[0]) }),
  Object.assign({}, rec, { sets: [null] }), Object.assign({}, rec, { sets: [{ reps: 1.5 }] }), Object.assign({}, rec, { sets: [{ reps: -1 }] }),
  Object.assign({}, rec, { sets: [{ reps: 5, recov: 'fast' }] }), Object.assign({}, rec, { sets: [{ reps: 5, rir: 99 }] })];
bad.forEach((b, i) => assert.strictEqual(W.validateRecord(b), null, `bad record ${i}`));
assert.strictEqual(W.validateRecord({ date: rec.date, split: 'Push', sets: [{ reps: 5 }] }).sets[0].n, 1);   // missing optional fields

// storage: load ignores corrupt data and other schemas, never throws
const mem = v => ({ getItem: () => v, setItem(k, s) { this.v = s; }, v: undefined });
assert.deepStrictEqual(W.load(mem(null)), []);
assert.deepStrictEqual(W.load(mem('{not json')), []);
assert.deepStrictEqual(W.load(mem('"str"')), []);
assert.deepStrictEqual(W.load(mem(JSON.stringify({ schema: 2, items: [rec] }))), []);
assert.deepStrictEqual(W.load(mem(JSON.stringify({ schema: 1, items: 'x' }))), []);
assert.deepStrictEqual(W.load({ getItem() { throw new Error('blocked'); } }), []);
assert.deepStrictEqual(W.load(mem(JSON.stringify({ schema: 1, items: [rec, { junk: 1 }, null, rec] }))), [rec, rec]);
const st = mem(null);
assert.strictEqual(W.save(st, [rec]), true);
assert.strictEqual(JSON.parse(st.v).schema, 1);
assert.deepStrictEqual(W.load(mem(st.v)), [rec]);
assert.strictEqual(W.save({ setItem() { throw new Error('quota'); } }, [rec]), false);

// the cap: newest 200 survive, on add, on save and on load
let items = [];
for (let i = 0; i < 205; i++) items = W.add(items, Object.assign({}, rec, { split: 'S' + i }), false);
assert.strictEqual(items.length, 200);
assert.strictEqual(items[0].split, 'S5'); assert.strictEqual(items[199].split, 'S204');
const big = mem(null); const wide = Array.from({ length: 230 }, (_, i) => Object.assign({}, rec, { split: 'S' + i }));
W.save(big, wide);
assert.strictEqual(JSON.parse(big.v).items.length, 200);
assert.strictEqual(W.load(mem(JSON.stringify({ schema: 1, items: wide }))).length, 200);
assert.strictEqual(W.load(mem(JSON.stringify({ schema: 1, items: wide }))).pop().split, 'S229');
// finishing the same workout twice replaces the newest instead of adding a second one
const twice = W.add(W.add([], rec, false), Object.assign({}, rec, { split: 'Pull' }), true);
assert.deepStrictEqual(twice.map(r => r.split), ['Pull']);

// filter, splits, per-split bests
const mk = (split, sets, d) => W.validateRecord({ date: `2026-11-0${d}T10:00:00Z`, split, sets });
const log = [
  mk('Push', [{ reps: 8, rir: 3, recov: 90 }, { reps: 9, rir: 1, recov: 80 }], 1),
  mk('Pull', [{ reps: 12, rir: 2, recov: null }], 3),
  mk('Push', [{ reps: 10, rir: 0, recov: 70 }, { reps: 7, rir: 0, recov: 95 }], 5),
];
assert.strictEqual(W.filter(log, 'All'), log);
assert.strictEqual(W.filter(log, undefined), log);
assert.strictEqual(W.filter(log, 'Push').length, 2);
assert.strictEqual(W.filter(log, 'Legs').length, 0);
assert.deepStrictEqual(W.splitsIn(log), ['Push', 'Pull']);
assert.deepStrictEqual(W.bests(log), { Push: { reps: 10, recov: 70 }, Pull: { reps: 12, recov: null } });
assert.deepStrictEqual(W.bests([]), {});
assert.deepStrictEqual(W.bests(W.filter(log, 'Pull')), { Pull: { reps: 12, recov: null } });

// last time vs today
const tod = W.buildRecord([{ n: 1, reps: 20, rir: '1', vl: 0.3, rest: null, recov: null }], 'Push', {}, now);
const c = W.lastVsToday(log, 'Push', tod);
assert.strictEqual(c.last, log[2]); assert.strictEqual(c.dReps, 20 - 17); assert.strictEqual(c.dRir, 1 - 0);
assert.strictEqual(W.lastVsToday(log, 'Legs', tod), null);
const none = W.lastVsToday(log, 'Pull', null);
assert.strictEqual(none.today, null); assert.strictEqual(none.dReps, null); assert.strictEqual(none.dRir, null);
const noRir = W.lastVsToday(log, 'Pull', W.buildRecord([{ n: 1, reps: 5, rir: '–', vl: null, rest: null, recov: null }], 'Pull', {}, now));
assert.strictEqual(noRir.dRir, null); assert.strictEqual(noRir.dReps, 5 - 12);

// the sample is fixed, valid and never changes
const a = W.sample(), b = W.sample();
assert.deepStrictEqual(a, b);
assert.strictEqual(a.length, 8);
a.forEach((r, i) => assert.deepStrictEqual(W.validateRecord(r), r, `sample ${i}`));
assert.deepStrictEqual(W.splitsIn(a), ['Push', 'Pull', 'Legs']);

console.log('workoutlog ok');
