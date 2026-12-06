// Vercel function: POST a coach payload, get the coach's take. Groq answers; anything that goes wrong returns the offline coach.
const Agent = require('../app/agent.js');

const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const MODELS = ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b'];   // second only after a 429 or 5xx
const MAX_BYTES = 8192, LIMIT = 6, WINDOW_MS = 60000;
const hits = new Map();   // shortcut: per-instance memory, so only a best-effort limit; the Vercel firewall rule is the real one

function limited(ip) {
  const now = Date.now(), recent = (hits.get(ip) || []).filter(t => now - t < WINDOW_MS);
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 5000) for (const [k, v] of hits) if (now - v[v.length - 1] >= WINDOW_MS) hits.delete(k);
  return recent.length > LIMIT;
}

function send(res, code, body) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (res.status) return res.status(code).json(body);
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(body));
}

// one Groq call; resolves {status} on an HTTP error, {content} on success, rejects on timeout or network failure
async function groq(model, messages, key) {
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 5000);
  try {
    const r = await fetch(GROQ_URL, {
      method: 'POST', signal: ctl.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model, messages, reasoning_effort: 'low', include_reasoning: false, temperature: 0.3, max_completion_tokens: 600,
        response_format: { type: 'json_schema', json_schema: { name: 'coach', strict: true, schema: Agent.RESPONSE_SCHEMA } },
      }),
    });
    if (!r.ok) return { status: r.status };
    const j = await r.json();
    return { content: j.choices[0].message.content };
  } finally { clearTimeout(timer); }
}

async function live(payload, key) {
  const messages = Agent.buildMessages(payload);
  let last = 'upstream';
  for (const model of MODELS) {
    let r;
    try { r = await groq(model, messages, key); } catch (e) { last = e.name === 'AbortError' ? 'timeout' : 'upstream'; continue; }   // two 5 s tries fit the client's 12 s
    if (r.content === undefined) {
      last = 'upstream';
      if (r.status === 429 || r.status >= 500) continue;
      return { reason: last };
    }
    let out;
    try { out = JSON.parse(r.content); } catch (e) { return { reason: 'bad_json' }; }
    return Agent.checkOutput(out, payload).ok ? { model, out } : { reason: 'check_failed' };
  }
  return { reason: last };
}

module.exports = async (req, res) => {
  if (req.method === 'OPTIONS') return send(res, 204, {});
  if (req.method !== 'POST') return send(res, 405, { error: 'method_not_allowed' });
  const h = req.headers || {};
  const ip = String(h['x-forwarded-for'] || 'unknown').split(',')[0].trim();
  if (limited(ip)) return send(res, 429, { error: 'rate_limited' });
  let body = req.body;
  try {
    if (typeof body === 'string' || Buffer.isBuffer(body)) {
      if (body.length > MAX_BYTES) return send(res, 413, { error: 'too_large' });
      body = JSON.parse(String(body));
    } else if (JSON.stringify(body).length > MAX_BYTES) return send(res, 413, { error: 'too_large' });
  } catch (e) { return send(res, 400, { error: 'bad_request', details: ['not json'] }); }
  const v = Agent.validate(body);
  if (!v.ok) return send(res, v.errors[0] === 'too large' ? 413 : 400, { error: 'bad_request', details: v.errors });
  const key = process.env.GROQ_API_KEY;
  const offline = reason => send(res, 200, { source: 'offline', out: Agent.localFeedback(v.value), reason });
  if (!key) return offline('no_key');
  const r = await live(v.value, key);
  return r.out ? send(res, 200, { source: 'live', model: r.model, out: r.out }) : offline(r.reason);
};
