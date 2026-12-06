// AI coach plumbing shared by the page and api/coach.js: payload, validation, prompt, output check, offline coach.
// Raw input units: vl is a fraction (0.31 = 31% slower, as reps.js summary() returns), rir is the string reps.js gives
// ('4+', '3'..'0', '–'), rest is seconds, recovPct is a 0..1 fraction. The payload sends vl_pct and recov_pct as percent.
(function (root) {
  const Agent = {};
  Agent.QUESTIONS = { set: 'set', how_was_it: 'how_was_it', weight: 'weight', rest: 'rest', heart: 'heart', workout: 'workout' };
  Agent.ACTIONS = { keep: 'keep', raise_target: 'raise_target', lower_target: 'lower_target', rest_longer: 'rest_longer', rest_less: 'rest_less', stop: 'stop' };
  const Q = Object.keys(Agent.QUESTIONS), A = Object.keys(Agent.ACTIONS);
  const GOALS = ['strength', 'growth', 'endurance'], MAX_BYTES = 8192;

  const num = (x, lo, hi, dp = 0) => {
    if (typeof x !== 'number' || !Number.isFinite(x)) return null;
    const k = 10 ** dp;
    return Math.round(Math.min(hi, Math.max(lo, x)) * k) / k;
  };
  const pick = (x, list, dflt) => (list.includes(x) ? x : dflt);

  function rirOf(r) {
    if (typeof r === 'number') return num(r, 0, 4);
    const m = typeof r === 'string' ? /^\d/.exec(r) : null;
    return m ? num(Number(m[0]), 0, 4) : null;
  }
  function driftOf(d) {
    if (typeof d === 'string') return pick(d, ['none', 'watch', 'warn'], null);
    if (!d || typeof d !== 'object') return null;
    if (d.warn) return 'warn';
    return d.repDrop >= 0.15 || d.recovRatio >= 1.5 ? 'watch' : 'none';
  }
  function setOf(h) {
    const sp = Array.isArray(h.speeds) ? h.speeds.map(s => num(s, 0, 3, 2)).filter(s => s !== null).slice(0, 40) : [];
    const vl = num(h.vl, 0, 1, 3), rc = num(h.recovPct, 0, 1, 3);
    return {
      n: num(h.n, 1, 99), reps: num(h.reps, 0, 99), vl_pct: vl === null ? null : Math.round(vl * 100), rir: rirOf(h.rir),
      speeds: sp.length ? sp : null, buzzed_at_rep: num(h.buzzedAtRep, 1, 99), hr_start: num(h.start, 30, 220), hr_peak: num(h.peak, 30, 220),
      rest_s: num(h.rest, 0, 3600), recov_pct: rc === null ? null : Math.round(rc * 100), hrr60: num(h.hrr60, 0, 100), drift: driftOf(h.drift),
    };
  }
  Agent.buildPayload = function (raw) {
    const r = raw || {}, now = r.now || {}, prev = r.previous;
    const target = num(r.target, 0, 3);
    return {
      v: 1, mode: r.mode === 'replay' ? 'replay' : 'live', question: pick(r.question, Q, 'set'), goal: pick(r.goal, GOALS, 'growth'),
      target: target === null ? 2 : target,
      sets: (Array.isArray(r.history) ? r.history : []).slice(0, 4).map(h => setOf(h || {})),
      now: { hr: num(now.hr, 30, 220), hrv_ms: num(now.hrv, 0, 300, 1), breaths: num(now.breaths, 0, 60), trust: pick(now.trust, ['good', 'fair', 'poor'], null) },
      previous: prev && A.includes(prev.action) ? { action: prev.action, target: num(prev.target, 0, 3) } : null,
      flags: { stop_allowed: r.stopAllowed === true },
    };
  };

  // ---- strict validator: exact keys, enums, finite numbers only ----
  const N = (lo, hi, nullable = true) => ({ t: 'n', lo, hi, nullable });
  const E = (vals, nullable = false) => ({ t: 'e', vals, nullable });
  const SET = { t: 'o', keys: {
    n: N(1, 99, false), reps: N(0, 99, false), vl_pct: N(0, 100), rir: N(0, 4), speeds: { t: 'a', max: 40, item: N(0, 3, false), nullable: true },
    buzzed_at_rep: N(1, 99), hr_start: N(30, 220), hr_peak: N(30, 220), rest_s: N(0, 3600), recov_pct: N(0, 100), hrr60: N(0, 100),
    drift: E(['none', 'watch', 'warn'], true) } };
  const PAYLOAD = { t: 'o', keys: {
    v: E([1]), mode: E(['replay', 'live']), question: E(Q), goal: E(GOALS), target: N(0, 3, false), sets: { t: 'a', max: 4, item: SET },
    now: { t: 'o', keys: { hr: N(30, 220), hrv_ms: N(0, 300), breaths: N(0, 60), trust: E(['good', 'fair', 'poor'], true) } },
    previous: { t: 'o', nullable: true, keys: { action: E(A), target: N(0, 3) } },
    flags: { t: 'o', keys: { stop_allowed: { t: 'b' } } } } };

  function check(s, x, path, errs) {
    if (x === null) { if (!s.nullable) errs.push(`${path}: null`); return; }
    if (s.t === 'n') { if (typeof x !== 'number' || !Number.isFinite(x) || x < s.lo || x > s.hi) errs.push(`${path}: bad number`); }
    else if (s.t === 'b') { if (typeof x !== 'boolean') errs.push(`${path}: not boolean`); }
    else if (s.t === 'e') { if (!s.vals.includes(x)) errs.push(`${path}: not allowed`); }
    else if (s.t === 'a') {
      if (!Array.isArray(x) || x.length > s.max) errs.push(`${path}: bad array`);
      else x.forEach((v, i) => check(s.item, v, `${path}[${i}]`, errs));
    } else if (typeof x !== 'object' || Array.isArray(x)) errs.push(`${path}: not an object`);
    else {
      for (const k of Object.keys(x)) if (!Object.hasOwn(s.keys, k)) errs.push(`${path}.${k}: unexpected key`);
      for (const k of Object.keys(s.keys)) { if (Object.hasOwn(x, k)) check(s.keys[k], x[k], `${path}.${k}`, errs); else errs.push(`${path}.${k}: missing`); }
    }
  }
  Agent.validate = function (obj) {
    const errors = [];
    let size = 0;
    try { size = JSON.stringify(obj).length; } catch (e) { return { ok: false, errors: ['not json'] }; }
    if (size > MAX_BYTES) return { ok: false, errors: ['too large'] };
    check(PAYLOAD, obj, 'payload', errors);
    return errors.length ? { ok: false, errors } : { ok: true, value: obj };
  };

  // ---- Groq structured output schema (strict: every key required, optional values are unions with null) ----
  Agent.RESPONSE_SCHEMA = {
    type: 'object', additionalProperties: false, required: ['headline', 'feedback', 'next', 'followed_previous'],
    properties: {
      headline: { type: 'string' }, feedback: { type: 'string' },
      next: { type: 'object', additionalProperties: false, required: ['action', 'target', 'detail'], properties: {
        action: { type: 'string', enum: A }, target: { type: ['integer', 'null'] }, detail: { type: 'string' } } },
      followed_previous: { type: ['string', 'null'], enum: ['yes', 'no', 'unknown', null] },
    },
  };

  const SYSTEM = `You coach velocity-based strength training with a wrist band. Reply as the JSON schema says.
Data, newest set first: vl_pct = % slower the last reps were than the first; rir = reps left in reserve at the end; target = reps in reserve where the band buzzes (0-3); speeds = per-rep speed vs the first reps; rest_s = rest before the set; recov_pct = share of the heart-rate rise gone; hrr60 = bpm drop in the first minute; drift = fatigue against set 1.
Rules:
- Compare the newest set with this lifter's own earlier sets, never with norms.
- Limits: headline 90 characters, feedback 250 (two short sentences), next.detail 100. Plain words, second person. Never write field names like vl_pct, and never abbreviations like RIR, VBT or HRV-RMSSD: say "reps in reserve" or "reps left".
- Use only numbers from the data or simple differences of them.
- If "previous" exists, set followed_previous (yes, no, unknown) and say what happened; otherwise null.
- No medical language or diagnoses.
- Action "stop" only when flags.stop_allowed is true.
- raise_target or lower_target needs next.target 0-3; other actions use null. A lower target means closer to failure.
- If the last set ended with more reps left than the target, the lifter stopped before the buzz: use lower_target, keep or a weight tip, never raise_target. Use raise_target only when the set reached or passed the target.
- Weight advice comes from reps in reserve: plenty left at the target means add a little load; near zero means keep it.
- Answer the question asked. mode "replay" is a sample set recorded by Team 8.`;
  const ASKED = { set: 'Give your take on the set just finished.', how_was_it: 'How was that set?', weight: 'Should I change the weight?',
    rest: 'How long should I rest?', heart: 'What do my heart numbers mean?', workout: 'Give your take on the whole workout.' };
  Agent.buildMessages = payload => [
    { role: 'system', content: SYSTEM },
    { role: 'user', content: `Question: ${ASKED[payload.question] || ASKED.set}\nData: ${JSON.stringify(payload)}` },
  ];

  // ---- output check ----
  const MEDICAL = /diagnos|arrhythm|chest|dizz|doctor|cardiac|heart attack|faint|emergency|danger/i;
  const WORDS = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
    thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20 };

  // every number the text may mention: payload values, their unit variants and simple differences
  function allowedNumbers(p, out) {
    const FIELDS = ['n', 'reps', 'vl_pct', 'rir', 'buzzed_at_rep', 'hr_start', 'hr_peak', 'rest_s', 'recov_pct', 'hrr60'];
    const pool = new Set([1, p.sets.length, p.target]);
    if (p.previous && p.previous.target !== null) pool.add(p.previous.target);
    for (const k of ['hr', 'hrv_ms', 'breaths']) if (p.now[k] !== null) pool.add(p.now[k]);
    for (const k of FIELDS) {
      const vals = p.sets.map(s => s[k]).filter(v => v !== null);
      for (const a of vals) { pool.add(a); for (const b of vals) pool.add(Math.abs(a - b)); }
    }
    for (const s of p.sets) {
      if (s.hr_start !== null && s.hr_peak !== null) pool.add(s.hr_peak - s.hr_start);
      if (s.vl_pct !== null) pool.add(100 - s.vl_pct);
      if (s.hr_peak !== null && p.now.hr !== null) pool.add(Math.abs(s.hr_peak - p.now.hr));
    }
    const reps = p.sets.map(s => s.reps);
    for (const a of reps) for (const b of reps) if (b > 0) { pool.add(Math.round((1 - a / b) * 100)); pool.add(Math.round((a / b) * 100)); }
    for (const s of p.sets) for (const x of s.speeds || []) { pool.add(x); pool.add(Math.round(x * 100)); pool.add(100 - Math.round(x * 100)); }
    if (out.next.target !== null) pool.add(out.next.target);
    return [...pool];
  }
  function mentions(text) {
    const t = text.toLowerCase().replace(new RegExp(`\\b(${Object.keys(WORDS).join('|')})\\b`, 'g'), w => WORDS[w]);
    const found = [], re = /(\d+):(\d{2})|(\d+(?:\.\d+)?)\s*(%|percent|minutes?|mins?|seconds?|secs?|s\b)?/g;
    for (let m; (m = re.exec(t));) {
      if (m[1] !== undefined) found.push({ v: Number(m[1]) * 60 + Number(m[2]), tol: 2 });
      else if (/^m/.test(m[4] || '') && /^min/.test(m[4])) found.push({ v: Number(m[3]) * 60, tol: 20 });
      else found.push({ v: Number(m[3]), tol: 1 });
    }
    return found;
  }

  Agent.checkOutput = function (out, payload) {
    const bad = reason => ({ ok: false, reason });
    const isStr = (x, max) => typeof x === 'string' && x.length > 0 && x.length <= max;
    const keys = (o, k) => o && typeof o === 'object' && !Array.isArray(o) && Object.keys(o).sort().join() === k.slice().sort().join();
    if (!keys(out, ['headline', 'feedback', 'next', 'followed_previous']) || !keys(out.next, ['action', 'target', 'detail'])) return bad('schema: keys');
    const { headline, feedback, next, followed_previous: fp } = out;
    if (typeof headline !== 'string' || typeof feedback !== 'string' || typeof next.detail !== 'string') return bad('schema: text');
    if (!A.includes(next.action) || ![null, 'yes', 'no', 'unknown'].includes(fp)) return bad('schema: enum');
    if (next.target !== null && !(Number.isInteger(next.target) && next.target >= 0 && next.target <= 3)) return bad('schema: target range');
    if (!isStr(headline, 90) || !isStr(feedback, 300) || !isStr(next.detail, 120)) return bad('text empty or too long');
    const text = `${headline} ${feedback} ${next.detail}`;
    if (MEDICAL.test(text)) return bad('medical wording');
    if (next.action === 'stop' && !payload.flags.stop_allowed) return bad('stop not allowed');
    if ((next.target !== null) !== (next.action === 'raise_target' || next.action === 'lower_target')) return bad('target does not match action');
    // direction: a higher target (stop earlier) only after a set that ended at or under it, a lower one only after reps were left over
    const last = payload.sets[0], cur = payload.target;
    if (last && last.rir !== null && cur >= 0 && next.target !== null) {
      if (next.action === 'raise_target' && (next.target <= cur || last.rir > cur)) return bad('raise_target does not fit the set');
      if (next.action === 'lower_target' && (next.target >= cur || last.rir < cur)) return bad('lower_target does not fit the set');
    }
    const pool = allowedNumbers(payload, out);
    for (const m of mentions(text)) if (!pool.some(a => Math.abs(a - m.v) <= m.tol)) return bad(`number not in data: ${m.v}`);
    return { ok: true, reason: '' };
  };

  // ---- offline coach: the same answer shape, built from the numbers ----
  const mmss = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  Agent.localFeedback = function (p) {
    const last = p.sets[0], prev = p.sets[1];
    if (!last) return { headline: 'Ready for your first set', feedback: 'Finish a set and I will compare it with your next ones.', next: { action: 'keep', target: null, detail: 'Keep your usual plan.' }, followed_previous: null };
    let action = 'keep', target = null, detail = 'Same plan for the next set.';
    if (p.flags.stop_allowed && last.drift === 'warn') { action = 'stop'; detail = 'Call it here and cool down.'; }
    else if (last.rir !== null && last.rir >= p.target + 2 && p.target > 0) { action = 'lower_target'; target = p.target - 1; detail = `Let the band buzz at ${target} left next set.`; }
    else if (last.rir === 0 && p.target < 3) { action = 'raise_target'; target = p.target + 1; detail = `Let the band buzz at ${target} left next set.`; }
    else if (last.drift === 'warn') { action = 'rest_longer'; detail = 'Take a longer rest before the next set.'; }
    const left = last.rir === null ? '' : `, about ${last.rir} left`;
    const bits = [];
    if (p.question === 'weight') bits.push(last.rir === null ? 'No reserve estimate yet, so keep the weight.' : last.rir >= 3 ? `You had about ${last.rir} reps left, so a little more weight is fair.` : 'You finished close to your limit, so keep the weight.');
    if (p.question === 'rest' && last.rest_s !== null) bits.push(`Your last rest was ${mmss(last.rest_s)}.`);
    if (p.question === 'heart' && last.hr_start !== null && last.hr_peak !== null) bits.push(`Your heart rate went from ${last.hr_start} to ${last.hr_peak}.`);
    if (p.question === 'heart' && last.hrr60 !== null) bits.push(`It dropped ${last.hrr60} in the first minute after.`);
    if (last.vl_pct !== null) bits.push(`Your last reps were ${last.vl_pct}% slower than your first.`);
    if (prev) bits.push(last.reps === prev.reps ? `That matches the ${prev.reps} reps in set ${prev.n}.` : `That is ${Math.abs(last.reps - prev.reps)} ${last.reps > prev.reps ? 'more' : 'fewer'} reps than set ${prev.n}.`);
    if (p.question !== 'rest' && last.rest_s !== null) bits.push(`You rested ${mmss(last.rest_s)} before it.`);
    let feedback = '';
    for (const b of bits) if (`${feedback} ${b}`.trim().length <= 300) feedback = `${feedback} ${b}`.trim();
    const headline = p.question === 'workout' ? `${p.sets.length} sets done, last one ${last.reps} reps` : `Set ${last.n}: ${last.reps} reps${left}`;
    return { headline, feedback: feedback || `Set ${last.n} is logged.`, next: { action, target, detail }, followed_previous: p.previous ? 'unknown' : null };
  };

  // key for the recorded answers (replay only): same question on the same sets gives the same answer
  Agent.recordKey = p => [p.question, ...p.sets.map(s => `${s.n}:${s.reps}:${s.rir}`)].join('|');

  // ---- where the page sends its request ----
  const REMOTE = 'https://reserve-waveform.vercel.app/api/coach';
  Agent.endpoint = function (loc, isNative) {
    const flag = new URLSearchParams(loc.search || '').get('coach');
    if (flag === 'off') return null;
    if (flag === 'on') return REMOTE;
    if (isNative) return REMOTE;   // the Android app loads file://, so it calls the deployed function (needs INTERNET)
    if (loc.protocol !== 'http:' && loc.protocol !== 'https:') return null;
    if (/(^|\.)vercel\.app$/.test(loc.hostname) || loc.hostname.includes('reserve-waveform')) return '/api/coach';
    return loc.hostname === 'localhost' || loc.hostname === '127.0.0.1' ? REMOTE : null;
  };

  // browser: the live answer if it arrives and passes the check, otherwise the offline coach. Never throws.
  Agent.ask = async function (payload, { fetchImpl, url, timeoutMs = 12000 } = {}) {
    const valid = Agent.validate(payload).ok ? payload : Agent.buildPayload({});
    const offline = { source: 'offline', out: Agent.localFeedback(valid) };
    if (!url || valid !== payload) return offline;
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await (fetchImpl || fetch)(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: ctl.signal });
      if (!res.ok) return offline;
      const body = await res.json();
      if (!body || !Agent.checkOutput(body.out, payload).ok) return offline;
      return { source: body.source === 'live' ? 'live' : 'offline', out: body.out };
    } catch (e) {
      return offline;
    } finally { clearTimeout(timer); }
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = Agent; else root.Agent = Agent;
})(this);
