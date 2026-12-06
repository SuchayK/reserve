// node tests/test_workoutlog.js: pure helpers in app/workoutlog.js
const W = require('../app/workoutlog.js');
const assert = require('assert');

// the page's history is newest first
const hist = [
  { n: 2, reps: 8, rir: '2', vl: 0.234, rest: null, recov: null },
  { n: 1, reps: 10, rir: '4+', vl: 0.08, rest: 91.6, recov: 74.2 },
];

// a row from a history entry: reps and reps left come from the band, rest is the previous set's rest, weight is passed in
assert.deepStrictEqual(W.rowFrom(hist[1], null, 40), { n: 1, w: 40, reps: 10, rir: 4, slow: 8, rest: null, recov: 74 });
assert.deepStrictEqual(W.rowFrom(hist[0], hist[1], 42.5), { n: 2, w: 42.5, reps: 8, rir: 2, slow: 23, rest: 92, recov: null });
assert.strictEqual(W.rowFrom(hist[0], hist[1], undefined).w, null);
assert.deepStrictEqual(W.rowFrom({ n: 3, reps: 5, rir: '–', vl: null, rest: null, recov: null }, hist[0], 1), { n: 3, w: 1, reps: 5, rir: null, slow: null, rest: null, recov: null });

// weight prefill: the set before, else the same set last session, else nothing
const r1 = W.rowFrom(hist[1], null, 40);
assert.strictEqual(W.prefill([r1], null), 40);
assert.strictEqual(W.prefill([], [{ w: 35 }]), 35);
assert.strictEqual(W.prefill([], null), null);
assert.strictEqual(W.prefill([], []), null);

// volume is weight times reps; sets without a weight add nothing
assert.strictEqual(W.volume([{ w: 40, reps: 8 }, { w: 42.5, reps: 6 }, { w: null, reps: 12 }]), 575);
assert.strictEqual(W.volume([]), 0);
assert.strictEqual(W.volume([{ w: 7.25, reps: 3 }]), 21.8);
assert.deepStrictEqual(W.totals([{ w: 40, reps: 8, rir: 3 }, { w: 40, reps: 7, rir: 1 }]), { sets: 2, reps: 15, volume: 600, endRir: 1 });
assert.deepStrictEqual(W.totals([]), { sets: 0, reps: 0, volume: 0, endRir: null });

// units: stored in kg, shown and typed in the chosen unit
assert.strictEqual(W.show(40, 'kg'), 40);
assert.strictEqual(W.show(40, 'lb'), 88.2);
assert.strictEqual(W.show(null, 'lb'), null);
assert.strictEqual(W.toKg(88.2, 'lb'), 40.01);
assert.strictEqual(W.show(W.toKg(88.2, 'lb'), 'lb'), 88.2);
assert.strictEqual(W.toKg(40, 'kg'), 40);
// out-of-range weights clear the field, never the workout
assert.strictEqual(W.weightKg(-5, 'kg'), null);
assert.strictEqual(W.weightKg(1360, 'kg'), null);
assert.strictEqual(W.weightKg(3000, 'lb'), null);
assert.strictEqual(W.weightKg(50, 'kg'), 50);

// the finished record: exercises with sets
const now = Date.UTC(2026, 11, 6, 20, 0, 0);
const exs = [
  { name: ' Curl ', sets: [W.rowFrom(hist[1], null, 12.5), W.rowFrom(hist[0], hist[1], 12.5)] },
  { name: 'Row', sets: [{ n: 3, w: 30, reps: 12, rir: 3, slow: null, rest: 60, recov: null }] },
  { name: 'Empty', sets: [] },
];
const rec = W.buildRecord(exs, ' Pull ', now);
assert.strictEqual(rec.split, 'Pull');
assert.strictEqual(rec.date, '2026-12-06T20:00:00.000Z');
assert.deepStrictEqual(rec.exercises.map(e => e.name), ['Curl', 'Row']);   // trimmed, empty one dropped
assert.deepStrictEqual(rec.exercises[0].sets[0], { n: 1, w: 12.5, reps: 10, rir: 4, slow: 8, rest: null, recov: 74 });
assert.deepStrictEqual(rec.totals, { sets: 3, reps: 30, volume: 12.5 * 18 + 360, endRir: 3 });
assert.strictEqual(W.buildRecord([], 'Push', now), null);
// a bad stored weight drops to null; the rest of the workout still saves
const bad = W.buildRecord([{ name: 'Curl', sets: [{ n: 1, w: -5, reps: 8, rir: 2, slow: null, rest: null, recov: null }] }], 'Push', now);
assert.ok(bad && bad.exercises[0].sets[0].w === null && bad.exercises[0].sets[0].reps === 8);
assert.strictEqual(W.buildRecord([{ name: 'Curl', sets: [] }], 'Push', now), null);
assert.strictEqual(W.buildRecord(exs, '', now).split, 'Custom');
assert.strictEqual(W.buildRecord([{ name: '', sets: [r1] }], 'Push', now).exercises[0].name, 'Exercise');

// validation: a good record round-trips, totals are recomputed, bad ones are dropped
assert.deepStrictEqual(W.validateRecord(JSON.parse(JSON.stringify(rec))), rec);
const lie = Object.assign({}, rec, { totals: { sets: 99, reps: 999, volume: 1, endRir: 0 } });
assert.strictEqual(W.validateRecord(lie).totals.reps, 30);
const one = rec.exercises[0];
const bad = [null, 5, {}, Object.assign({}, rec, { date: 'nope' }), Object.assign({}, rec, { split: '  ' }), Object.assign({}, rec, { split: 4 }),
  Object.assign({}, rec, { exercises: [] }), Object.assign({}, rec, { exercises: 'x' }), Object.assign({}, rec, { exercises: [{ name: 'a', sets: [] }] }),
  Object.assign({}, rec, { exercises: [{ name: 'a', sets: 'x' }] }), Object.assign({}, rec, { exercises: [null] }),
  Object.assign({}, rec, { exercises: [{ name: 'a', sets: Array(101).fill(one.sets[0]) }] }),
  Object.assign({}, rec, { exercises: Array(31).fill(one) }),
  Object.assign({}, rec, { exercises: [{ name: 'a', sets: [null] }] }), Object.assign({}, rec, { exercises: [{ name: 'a', sets: [{ reps: 1.5 }] }] }),
  Object.assign({}, rec, { exercises: [{ name: 'a', sets: [{ reps: -1 }] }] }), Object.assign({}, rec, { exercises: [{ name: 'a', sets: [{ reps: 5, recov: 'fast' }] }] }),
  Object.assign({}, rec, { exercises: [{ name: 'a', sets: [{ reps: 5, w: -3 }] }] }), Object.assign({}, rec, { exercises: [{ name: 'a', sets: [{ reps: 5, rir: 99 }] }] })];
bad.forEach((b, i) => assert.strictEqual(W.validateRecord(b), null, `bad record ${i}`));
const lean = W.validateRecord({ date: rec.date, split: 'Push', exercises: [{ name: 'Curl', sets: [{ reps: 5 }] }] });
assert.deepStrictEqual(lean.exercises[0].sets[0], { n: 1, w: null, reps: 5, rir: null, slow: null, rest: null, recov: null });

// schema migration: a version 1 record (flat sets, string exercises) reads as version 2 without crashing
const v1 = { date: '2026-11-20T10:00:00Z', split: 'Push', exercises: ['Curl', 'Row'], totals: { sets: 9, reps: 9 },
  sets: [{ n: 1, ex: 'Curl', reps: 10, rir: 4, slow: 8, rest: 92, recov: 74 }, { n: 2, ex: 'Row', reps: 8, rir: 2, slow: 20, rest: null, recov: null },
    { n: 3, ex: 'Curl', reps: 7, rir: 1, slow: 30, rest: 90, recov: null }, { n: 4, ex: '', reps: 6, rir: null, slow: null, rest: null, recov: null }] };
const m = W.validateRecord(v1);
assert.deepStrictEqual(m.exercises.map(e => e.name), ['Curl', 'Row', 'Exercise']);
assert.deepStrictEqual(m.exercises[0].sets.map(s => s.n), [1, 3]);
assert.deepStrictEqual(m.exercises[0].sets[0], { n: 1, w: null, reps: 10, rir: 4, slow: 8, rest: 92, recov: 74 });
assert.deepStrictEqual(m.totals, { sets: 4, reps: 31, volume: 0, endRir: null });   // totals recomputed, flat order by set number
assert.strictEqual(m.sets, undefined);
assert.strictEqual(W.validateRecord(Object.assign({}, v1, { sets: [], exercises: [] })), null);
assert.strictEqual(W.validateRecord(Object.assign({}, v1, { sets: 'x', exercises: ['Curl'] })), null);
assert.strictEqual(W.validateRecord(Object.assign({}, v1, { sets: [null] })), null);
assert.strictEqual(W.validateRecord(Object.assign({}, v1, { sets: [{ reps: 'x' }] })), null);
assert.strictEqual(W.validateRecord(Object.assign({}, v1, { exercises: undefined })).exercises.length, 3);
assert.strictEqual(W.validateRecord({ date: v1.date, split: 'Push', sets: [{ reps: 5 }] }).exercises[0].sets[0].n, 1);   // no exercises key at all

// storage: load ignores corrupt data and unknown schemas, never throws
const mem = v => ({ getItem: () => v, setItem(k, s) { this.v = s; }, v: undefined });
assert.deepStrictEqual(W.load(mem(null)), []);
assert.deepStrictEqual(W.load(mem('{not json')), []);
assert.deepStrictEqual(W.load(mem('"str"')), []);
assert.deepStrictEqual(W.load(mem(JSON.stringify({ schema: 3, items: [rec] }))), []);
assert.deepStrictEqual(W.load(mem(JSON.stringify({ schema: 2, items: 'x' }))), []);
assert.deepStrictEqual(W.load({ getItem() { throw new Error('blocked'); } }), []);
assert.deepStrictEqual(W.load(mem(JSON.stringify({ schema: 2, items: [rec, { junk: 1 }, null, rec] }))), [rec, rec]);
assert.deepStrictEqual(W.load(mem(JSON.stringify({ schema: 1, items: [v1, { junk: 1 }] }))), [m]);   // old saves still load
const st = mem(null);
assert.strictEqual(W.save(st, [rec]), true);
assert.strictEqual(JSON.parse(st.v).schema, 2);
assert.deepStrictEqual(W.load(mem(st.v)), [rec]);
assert.strictEqual(W.save({ setItem() { throw new Error('quota'); } }, [rec]), false);

// last session lookup: newest saved workout with that exercise, name match ignores case and spaces
const older = W.buildRecord([{ name: 'Curl', sets: [{ n: 1, w: 10, reps: 9, rir: 2 }] }], 'Pull', now - 864e5);
const newer = W.buildRecord([{ name: 'curl', sets: [{ n: 1, w: 12, reps: 8, rir: 2 }, { n: 2, w: 12, reps: 7, rir: 1 }] }], 'Pull', now);
const other = W.buildRecord([{ name: 'Squat', sets: [{ n: 1, w: 80, reps: 5, rir: 2 }] }], 'Legs', now + 1);
const pool = [older, newer, other];
assert.deepStrictEqual(W.lastSets(pool, ' CURL ').map(s => [s.w, s.reps]), [[12, 8], [12, 7]]);
assert.deepStrictEqual(W.lastSets([older, other], 'Curl').map(s => s.w), [10]);
assert.strictEqual(W.lastSets(pool, 'Deadlift'), null);
assert.strictEqual(W.lastSets([], 'Curl'), null);
assert.strictEqual(W.lastSets(pool, ''), null);

// the cap: newest 200 survive, on add, on save and on load
let items = [];
for (let i = 0; i < 205; i++) items = W.add(items, Object.assign({}, rec, { split: 'S' + i }), false);
assert.strictEqual(items.length, 200);
assert.strictEqual(items[0].split, 'S5'); assert.strictEqual(items[199].split, 'S204');
const big = mem(null); const wide = Array.from({ length: 230 }, (_, i) => Object.assign({}, rec, { split: 'S' + i }));
W.save(big, wide);
assert.strictEqual(JSON.parse(big.v).items.length, 200);
assert.strictEqual(W.load(mem(JSON.stringify({ schema: 2, items: wide }))).length, 200);
assert.strictEqual(W.load(mem(JSON.stringify({ schema: 2, items: wide }))).pop().split, 'S229');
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
const todayRec = W.buildRecord([{ name: 'Curl', sets: [W.rowFrom({ n: 1, reps: 20, rir: '1', vl: 0.3, rest: null, recov: null }, null, 10)] }], 'Push', now);
const c = W.lastVsToday(log, 'Push', todayRec);
assert.strictEqual(c.last, log[2]); assert.strictEqual(c.dReps, 20 - 17); assert.strictEqual(c.dRir, 1 - 0);
assert.strictEqual(todayRec.totals.volume, 200);
assert.strictEqual(W.lastVsToday(log, 'Legs', todayRec), null);
const none = W.lastVsToday(log, 'Pull', null);
assert.strictEqual(none.today, null); assert.strictEqual(none.dReps, null); assert.strictEqual(none.dRir, null);
const noRir = W.lastVsToday(log, 'Pull', W.buildRecord([{ name: 'Curl', sets: [W.rowFrom({ n: 1, reps: 5, rir: '–', vl: null, rest: null, recov: null }, null, null)] }], 'Pull', now));
assert.strictEqual(noRir.dRir, null); assert.strictEqual(noRir.dReps, 5 - 12);

// the sample is fixed, valid, has weights for the volume series, and never changes
const a = W.sample(), b = W.sample();
assert.deepStrictEqual(a, b);
assert.strictEqual(a.length, 8);
a.forEach((r, i) => { assert.deepStrictEqual(W.validateRecord(r), r, `sample ${i}`); assert.ok(r.totals.volume > 0); });
assert.deepStrictEqual(W.splitsIn(a), ['Push', 'Pull', 'Legs']);
assert.strictEqual(W.lastSets(a, 'Curl').length, 3);

console.log('workoutlog ok');
