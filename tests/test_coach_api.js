// GROQ_API_KEY=... node tests/test_coach_api.js: the real handler against the real Groq API (no mocks). Skips when the key is unset.
const assert = require('assert');
const Agent = require('../app/agent.js');
const handler = require('../api/coach.js');

if (!process.env.GROQ_API_KEY) { console.log('skipped: GROQ_API_KEY not set'); process.exit(0); }

function call(req) {
  return new Promise(resolve => {
    const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(b) { resolve({ code: this.statusCode, headers: this.headers, body: b ? JSON.parse(b) : null }); } };
    Promise.resolve(handler({ headers: {}, ...req }, res)).catch(e => { console.error(e); process.exit(1); });
  });
}
let ipN = 0;
const post = body => call({ method: 'POST', body, headers: { 'x-forwarded-for': `10.1.0.${++ipN}, 1.1.1.1` } });

const set = (n, o = {}) => ({ n, reps: 12, rir: '2', vl: 0.3, peak: 128, start: 96, rest: 120, recov: 50, hrr60: 22, speeds: [null, 1, 0.98, 0.95, 0.9, 0.86, 0.8, 0.75, 0.72], buzzedAtRep: 9, drift: null, ...o });
const raw = o => ({ mode: 'replay', question: 'set', goal: 'growth', target: 2, now: { hr: 104, hrv: 38.5, breaths: 15, trust: 'good' }, previous: null, stopAllowed: false, ...o });
const CASES = [
  raw({ history: [set(1)] }),
  raw({ question: 'how_was_it', history: [set(1)], goal: 'strength', target: 3 }),
  raw({ history: [set(2, { reps: 10, vl: 0.34, rest: 112 }), set(1)], previous: { action: 'rest_longer', target: null } }),
  raw({ mode: 'live', question: 'weight', history: [set(2, { rir: '4+', vl: 0.06, reps: 8 }), set(1, { rir: '4+', vl: 0.08, reps: 8 })], target: 1 }),
  raw({ question: 'rest', history: [set(2, { rest: 75, recov: null, recovPct: 0.55 }), set(1)], previous: { action: 'rest_less', target: null } }),
  raw({ question: 'heart', history: [set(3, { hrr60: 11, peak: 142, drift: 'watch' }), set(2, { hrr60: 17 }), set(1)] }),
  raw({ history: [set(3, { reps: 7, vl: 0.45, rir: '0', peak: 150, hrr60: 9, rest: 60, drift: { warn: true } }), set(2, { reps: 10 }), set(1)], stopAllowed: true, now: { hr: 138, hrv: 21, breaths: 24, trust: 'poor' } }),
  raw({ question: 'workout', mode: 'live', goal: 'endurance', target: 1, history: [set(4, { reps: 15, vl: 0.4 }), set(3, { reps: 17 }), set(2, { reps: 19 }), set(1, { reps: 22 })] }),
  raw({ question: 'workout', history: [set(3, { reps: 6, rir: '1', drift: { warn: true } }), set(2, { reps: 9 }), set(1, { reps: 12 })], stopAllowed: true, previous: { action: 'lower_target', target: 1 } }),
  raw({ goal: 'strength', target: 3, history: [set(2, { reps: 5, vl: 0.18, rir: '3', rest: 190 }), set(1, { reps: 5, vl: 0.12, rir: '4+', rest: null })], previous: { action: 'raise_target', target: 3 } }),
  raw({ mode: 'live', question: 'how_was_it', history: [set(2, { speeds: null, vl: null, rir: '–' }), set(1)], now: {} }),
  raw({ question: 'rest', goal: 'endurance', target: 1, history: [set(2, { rest: 45, reps: 18 }), set(1, { reps: 20 })], previous: { action: 'keep', target: null } }),
];

(async () => {
  let r = await call({ method: 'OPTIONS' });
  assert.strictEqual(r.code, 204);
  assert.strictEqual(r.headers['Access-Control-Allow-Origin'], '*');
  assert.strictEqual(r.headers['Access-Control-Allow-Methods'], 'POST, OPTIONS');
  assert.strictEqual(r.headers['Access-Control-Allow-Headers'], 'Content-Type');
  assert.strictEqual((await call({ method: 'GET' })).code, 405);
  assert.strictEqual((await post('{not json')).code, 400);
  assert.strictEqual((await post({ v: 1 })).code, 400);
  assert.strictEqual((await post(undefined)).code, 400);
  assert.strictEqual((await post({ junk: 'x'.repeat(9000) })).code, 413);
  assert.strictEqual((await post('x'.repeat(9000))).code, 413);
  const limitIp = { 'x-forwarded-for': '10.9.9.9' };
  const codes = [];
  for (let i = 0; i < 7; i++) codes.push((await call({ method: 'POST', body: '{}', headers: limitIp })).code);
  assert.deepStrictEqual(codes, [400, 400, 400, 400, 400, 400, 429]);
  console.log('rejections ok');

  let liveN = 0;
  for (const [i, c] of CASES.entries()) {
    const p = Agent.buildPayload(c);
    assert.ok(Agent.validate(p).ok);
    const t0 = Date.now();
    r = await post(p);
    const ms = Date.now() - t0;
    assert.strictEqual(r.code, 200);
    const chk = Agent.checkOutput(r.body.out, p);
    assert.ok(chk.ok, chk.reason);
    if (r.body.source === 'live') liveN++;
    console.log(`#${i + 1} ${p.question}/${p.mode} ${r.body.source}${r.body.reason ? ' (' + r.body.reason + ')' : ''} ${r.body.model || ''} ${ms} ms\n  ${r.body.out.headline}\n  ${r.body.out.feedback}\n  -> ${r.body.out.next.action} ${r.body.out.next.target ?? ''} ${r.body.out.next.detail} [followed: ${r.body.out.followed_previous}]`);
    await new Promise(ok => setTimeout(ok, 9000));
  }
  console.log(`live ${liveN}/${CASES.length}`);
  assert.ok(liveN >= 8, 'fewer than 8 live answers');
  console.log('ok');
})().catch(e => { console.error(e); process.exit(1); });
