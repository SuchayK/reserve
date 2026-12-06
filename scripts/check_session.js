// Runs the dashboard's own rep counter over a recorded session and prints, per rep, the estimate it would show.
// Use it before swapping a session into the web replay: a demo set should reach the buzz target (and ideally 0).
//   node scripts/check_session.js app/sessions/session_HHMMSS.jsonl [target]
const fs = require('fs'), path = require('path');
const RepCounter = require(path.join(__dirname, '..', 'app', 'reps.js'));

const [file, targetArg] = process.argv.slice(2);
if (!file) { console.error('usage: node scripts/check_session.js <session.jsonl> [target]'); process.exit(2); }
const target = targetArg === undefined ? 2 : +targetArg;
const rows = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
const rc = new RepCounter();
let sets = 0, lastPhase = rc.phase, buzzAt = null, out = [];
for (const r of rows) {
  if (!r.m || r.m.k !== 'imu') continue;
  for (const p of r.m.d) {
    if (rc.push(p[0], p[1], p[2], p[3])) {
      const s = rc.summary(), left = s.rir === '4+' ? 4 : s.rir === null ? null : +s.rir;
      if (buzzAt === null && left !== null && left <= target) buzzAt = s.reps;
      out.push(`${s.reps}:${s.rir ?? '-'}${s.vl == null ? '' : `(${Math.round(s.vl * 100)}%)`}`);
    }
    if (rc.phase !== lastPhase) {
      if (rc.phase === 'done') { sets++; console.log(`set ${sets}: ${out.join(' ')}`); console.log(`  buzz at ${target} left: ${buzzAt === null ? 'never' : `rep ${buzzAt}`}`); out = []; buzzAt = null; }
      lastPhase = rc.phase;
    }
  }
}
if (out.length) console.log(`unfinished set: ${out.join(' ')}`);
console.log(`${sets} finished set(s), ${(rows[rows.length - 1].t - rows[0].t).toFixed(0)} s of recording`);
