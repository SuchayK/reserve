// node tests/test_agent.js: payload builder, validator, output checker and offline coach in app/agent.js
const Agent = require('../app/agent.js');
const assert = require('assert');

const rawSet = (n, o = {}) => ({ n, reps: 12 - n, rir: '2', vl: 0.31, peak: 130, start: 95, rest: 112, recov: 50, hrr60: 18,
  speeds: [null, 1, 0.97, 0.9, 0.82], buzzedAtRep: 10, drift: null, secret: 'x', t0: 1234, ...o });
const raw = (o = {}) => ({ mode: 'replay', question: 'set', goal: 'growth', target: 2, history: [rawSet(2), rawSet(1)],
  now: { hr: 101.4, hrv: 42.26, breaths: 14, trust: 'good', name: 'x' }, previous: { action: 'rest_longer', target: null }, stopAllowed: false, ...o });

// buildPayload
{
  const p = Agent.buildPayload(raw());
  assert.strictEqual(p.v, 1);
  assert.strictEqual(p.sets.length, 2);
  assert.strictEqual(p.sets[0].vl_pct, 31);
  assert.strictEqual(p.sets[0].rir, 2);
  assert.deepStrictEqual(p.sets[0].speeds, [1, 0.97, 0.9, 0.82]);
  assert.strictEqual(p.now.hr, 101);
  assert.strictEqual(p.now.hrv_ms, 42.3);
  assert.ok(!JSON.stringify(p).includes('secret') && !JSON.stringify(p).includes('1234') && !('name' in p.now));
  assert.deepStrictEqual(Agent.validate(p), { ok: true, value: p });
  const big = Agent.buildPayload(raw({ history: [1, 2, 3, 4, 5, 6].map(n => rawSet(n, { speeds: Array(80).fill(0.123456), vl: 7, peak: 999, rest: -4 })), target: 9, goal: 'x', question: 'y' }));
  assert.strictEqual(big.sets.length, 4);
  assert.strictEqual(big.sets[0].speeds.length, 40);
  assert.strictEqual(big.sets[0].speeds[0], 0.12);
  assert.strictEqual(big.sets[0].vl_pct, 100);
  assert.strictEqual(big.sets[0].hr_peak, 220);
  assert.strictEqual(big.sets[0].rest_s, 0);
  assert.strictEqual(big.target, 3);
  assert.strictEqual(big.goal, 'growth');
  assert.strictEqual(big.question, 'set');
  assert.ok(Agent.validate(big).ok);
  const warn = Agent.buildPayload(raw({ history: [rawSet(2, { drift: { warn: true } }), rawSet(1, { vl: null, rir: '–', rest: null })], previous: null }));
  assert.strictEqual(warn.sets[0].drift, 'warn');
  assert.strictEqual(warn.sets[1].vl_pct, null);
  assert.strictEqual(warn.sets[1].rir, null);
  assert.strictEqual(warn.previous, null);
  const empty = Agent.buildPayload({});
  assert.deepStrictEqual(empty.sets, []);
  assert.ok(Agent.validate(empty).ok);
  console.log('payload ok');
}

// validate
{
  const good = Agent.buildPayload(raw());
  const bad = f => { const p = JSON.parse(JSON.stringify(good)); f(p); const r = Agent.validate(p); assert.ok(!r.ok && r.errors.length, JSON.stringify(r)); };
  bad(p => { p.extra = 1; });
  bad(p => { p.sets[0].extra = 1; });
  bad(p => { p.now.extra = 1; });
  bad(p => { p.flags.extra = 1; });
  bad(p => { p.previous.extra = 1; });
  bad(p => { p.sets[0].reps = NaN; });
  bad(p => { p.sets[0].reps = Infinity; });
  bad(p => { p.sets[0].reps = '12'; });
  bad(p => { p.sets[0].reps = { a: 1 }; });
  bad(p => { p.now.hr = '90'; });
  bad(p => { p.goal = 'bulk'; });
  bad(p => { p.question = 'free text'; });
  bad(p => { p.mode = 'x'; });
  bad(p => { p.sets[0].drift = 'bad'; });
  bad(p => { p.previous.action = 'jump'; });
  bad(p => { p.target = 4; });
  bad(p => { p.sets = Array(5).fill(p.sets[0]); });
  bad(p => { p.sets[0].speeds = Array(41).fill(1); });
  bad(p => { p.sets[0].speeds = ['1']; });
  bad(p => { p.flags.stop_allowed = 'yes'; });
  bad(p => { delete p.goal; });
  bad(p => { p.v = 2; });
  bad(p => { p.sets[0].hr_peak = 'x'.repeat(9000); });
  for (const x of [null, [], 'str', 5]) assert.ok(!Agent.validate(x).ok);
  console.log('validate ok');
}

// endpoint
{
  const loc = (href) => new URL(href);
  const V = '/api/coach', R = 'https://reserve-waveform.vercel.app/api/coach';
  assert.strictEqual(Agent.endpoint(loc('https://reserve-waveform.vercel.app/'), false), V);
  assert.strictEqual(Agent.endpoint(loc('https://x-git-redesign.vercel.app/?a=1'), false), V);
  assert.strictEqual(Agent.endpoint(loc('http://localhost:8000/'), false), R);
  assert.strictEqual(Agent.endpoint(loc('http://127.0.0.1:8000/'), false), R);
  assert.strictEqual(Agent.endpoint(loc('file:///tmp/ui.html'), false), null);
  assert.strictEqual(Agent.endpoint(loc('file:///android_asset/web/ui.html'), true), R);
  assert.strictEqual(Agent.endpoint(loc('file:///android_asset/web/ui.html?coach=off'), true), null);
  assert.strictEqual(Agent.endpoint(loc('https://reserve-waveform.vercel.app/?coach=off'), false), null);
  assert.strictEqual(Agent.endpoint(loc('http://localhost:8000/?coach=on'), true), R);
  assert.strictEqual(Agent.endpoint(loc('file:///tmp/ui.html?coach=on'), false), R);
  assert.strictEqual(Agent.endpoint(loc('https://example.com/'), false), null);
  console.log('endpoint ok');
}

// checkOutput
{
  const p = Agent.buildPayload(raw({ stopAllowed: false }));
  const out = (o = {}, n = {}) => ({ headline: 'Set 2 held up well', feedback: 'You rested 2 minutes and got 10 reps, with two left. Speed dropped 31% by the end.',
    next: { action: 'keep', target: null, detail: 'Rest 1:52 again.', ...n }, followed_previous: 'yes', ...o });
  const ok = (o, pl = p) => { const r = Agent.checkOutput(o, pl); assert.ok(r.ok, r.reason); };
  const no = (o, re, pl = p) => { const r = Agent.checkOutput(o, pl); assert.ok(!r.ok && re.test(r.reason), 'expected ' + re + ' got ' + JSON.stringify(r)); };
  ok(out());
  ok(out({ feedback: 'Rest was 112 s, speed fell 0.31 of the first reps, and you had two reps left.' }));
  ok(out({ feedback: 'You did 10 reps in set 2 against 11 in set 1, one fewer.' }));
  ok(out({}, { action: 'lower_target', target: 1, detail: 'Buzz at 1 left next set.' }));
  no(out({ feedback: 'You did 25 reps and speed fell 77%.' }), /number/);
  no(out({ feedback: 'This may be a sign of arrhythmia.' }), /medical/);
  no(out({ headline: 'See a doctor' }), /medical/);
  no(out({}, { action: 'stop' }), /stop/);
  ok(out({}, { action: 'stop' }), Agent.buildPayload(raw({ stopAllowed: true })));
  no(out({}, { action: 'keep', target: 2 }), /target/);
  no(out({}, { action: 'raise_target', target: 5 }), /schema|target/);
  no(out({ headline: 'x'.repeat(91) }), /long/);
  no(out({ feedback: 'x'.repeat(301) }), /long/);
  no(out({}, { detail: 'x'.repeat(121) }), /long/);
  no(out({ extra: 1 }), /schema/);
  no(out({ followed_previous: 'maybe' }), /schema/);
  no('nope', /schema/);
  console.log('checkOutput ok');
}

// localFeedback
{
  const payloads = [
    raw({ history: [rawSet(1)], previous: null }),
    raw({ question: 'how_was_it' }), raw({ question: 'weight', history: [rawSet(2, { rir: '4+', vl: 0.05 }), rawSet(1)] }),
    raw({ question: 'rest' }), raw({ question: 'heart' }),
    raw({ question: 'workout', history: [1, 2, 3, 4].map(n => rawSet(n, { reps: 14 - 2 * n, drift: n > 2 ? { warn: true } : null, rest: n === 4 ? null : 100 })), stopAllowed: true }),
    raw({ history: [rawSet(2, { rir: '0', vl: 0.5, rest: null, recov: null, hrr60: undefined, peak: null, start: null }), rawSet(1)], previous: { action: 'raise_target', target: 3 }, now: {} }),
    raw({ history: [], previous: null }),
  ];
  for (const r of payloads) {
    const p = Agent.buildPayload(r), o = Agent.localFeedback(p), c = Agent.checkOutput(o, p);
    assert.ok(c.ok, JSON.stringify([c, o, p]));
    assert.deepStrictEqual(Agent.localFeedback(p), o);
  }
  console.log('localFeedback ok');
}

// target direction must fit the last set
{
  const p = Agent.buildPayload(raw()); p.target = 2; p.sets[0].rir = 4;
  const o = Agent.localFeedback(p);
  const up = { ...o, next: { action: 'raise_target', target: 3, detail: 'Let the band buzz at 3 left next set.' } };
  assert.strictEqual(Agent.checkOutput(up, p).ok, false);
  const down = { ...o, next: { action: 'lower_target', target: 1, detail: 'Let the band buzz at 1 left next set.' } };
  assert.strictEqual(Agent.checkOutput(down, p).ok, true, JSON.stringify(Agent.checkOutput(down, p)));
  p.sets[0].rir = 0;
  assert.strictEqual(Agent.checkOutput(down, p).ok, false);
  assert.strictEqual(Agent.checkOutput(up, p).ok, true);
}
console.log('target direction ok');

// inherited names are not schema keys
for (const k of ['__proto__', 'constructor', 'toString']) {
  const bad = JSON.parse(JSON.stringify(Agent.buildPayload(raw())).replace('{', `{"${k}":"x",`));
  assert.strictEqual(Agent.validate(bad).ok, false, k);
}
console.log('own keys ok');

// ask
(async () => {
  const p = Agent.buildPayload(raw());
  const off = Agent.localFeedback(p);
  let called = 0;
  const f = (body) => async () => { called++; return { ok: true, json: async () => body }; };
  let r = await Agent.ask(p, { url: null, fetchImpl: f({}) });
  assert.deepStrictEqual(r, { source: 'offline', out: off }); assert.strictEqual(called, 0);
  r = await Agent.ask(p, { url: '/x', fetchImpl: f({ source: 'live', out: off }) });
  assert.strictEqual(r.source, 'live');
  r = await Agent.ask(p, { url: '/x', fetchImpl: f({ source: 'live', out: { ...off, headline: 'See a doctor' } }) });
  assert.strictEqual(r.source, 'offline');
  r = await Agent.ask(p, { url: '/x', fetchImpl: async () => { throw new Error('down'); } });
  assert.strictEqual(r.source, 'offline');
  r = await Agent.ask(p, { url: '/x', fetchImpl: async () => ({ ok: false }) });
  assert.strictEqual(r.source, 'offline');
  r = await Agent.ask(p, { url: '/x', timeoutMs: 20, fetchImpl: (u, o) => new Promise((_, rej) => o.signal.addEventListener('abort', () => rej(new Error('abort')))) });
  assert.strictEqual(r.source, 'offline');
  r = await Agent.ask({ bad: 1 }, { url: '/x', fetchImpl: f({}) });
  assert.strictEqual(r.source, 'offline');
  console.log('ask ok');
  console.log('ok');
})().catch(e => { console.error(e); process.exit(1); });
