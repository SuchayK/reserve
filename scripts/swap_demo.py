#!/usr/bin/env python3
"""Swap a new band recording into the demo (web replay and Android demo mode use the same file).

    python3 scripts/swap_demo.py app/sessions/session_HHMMSS.jsonl [--target 2] [--trim] [--dry-run]

Validates the recording, refuses unless a finished set reaches the buzz target, reports whether a heart-rate
recovery follows, backs up the old demo to app/sessions/demo_curls_v1.jsonl, copies the new one over
app/sessions/demo_curls.jsonl, runs the test suites and lists what still depends on the old numbers.
--dry-run does everything except write files.
"""
import argparse, json, pathlib, re, shutil, subprocess, sys, tempfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
SESS = ROOT / "app" / "sessions"
DEMO, BACKUP = SESS / "demo_curls.jsonl", SESS / "demo_curls_v1.jsonl"
E2E_DEFAULT = pathlib.Path("/private/tmp/claude-501/s/665140804987/scratchpad/e2e_release.py")
LEAD_S, TAIL_S, MIN_DROP = 3.0, 60.0, 10   # seconds kept before the first rep / after the set; bpm fall that counts as recovery
LEADS = (LEAD_S, 10.0, 20.0, 40.0)         # the rep counter needs warm-up data, so widen the lead until it sees the same sets

# first rep and set-end sample times, from the dashboard's own counter (app/reps.js)
PROBE = r"""
const fs = require('fs'), RepCounter = require(process.argv[1] + '/app/reps.js');
const rc = new RepCounter(); let first = null, done = [], last = rc.phase;
for (const l of fs.readFileSync(process.argv[2], 'utf8').split('\n').filter(Boolean)) {
  const r = JSON.parse(l); if (!r.m || r.m.k !== 'imu') continue;
  for (const p of r.m.d) {
    const ch = rc.push(p[0], p[1], p[2], p[3]);
    if (ch && first === null && rc.reps.length) first = r.t;
    if (rc.phase !== last) { if (rc.phase === 'done') done.push(r.t); last = rc.phase; }
  }
}
console.log(JSON.stringify({ first, done }));
"""


def die(msg: str) -> None:
    print(f"REFUSED: {msg}"); sys.exit(1)


def load(path: pathlib.Path) -> list[dict]:
    rows = []
    for n, line in enumerate(path.read_text().splitlines(), 1):
        if not line.strip(): continue
        try: r = json.loads(line)
        except ValueError: die(f"{path.name} line {n} is not JSON")
        if not isinstance(r, dict) or not isinstance(r.get("t"), (int, float)) or not isinstance(r.get("m"), dict) or "k" not in r["m"]:
            die(f"line {n} is not a {{t, m:{{k}}}} row")
        rows.append(r)
    kinds = {r["m"]["k"] for r in rows}
    missing = [k for k, ok in (("imu", "imu" in kinds), ("hr", "hr" in kinds), ("wave or snr", bool(kinds & {"wave", "snr"}))) if not ok]
    if missing: die(f"no {', '.join(missing)} messages (kinds: {sorted(kinds)})")
    if any(b["t"] < a["t"] for a, b in zip(rows, rows[1:])): die("row times go backwards")
    return rows


def check(path: pathlib.Path, target: int) -> tuple[str, bool]:
    p = subprocess.run(["node", str(ROOT / "scripts/check_session.js"), str(path), str(target)], capture_output=True, text=True)
    if p.returncode: die(f"check_session.js failed: {p.stderr.strip()[:300]}")
    # a set that reached the target prints "buzz at N left: rep R" right after its "set N:" line
    return p.stdout, bool(re.search(r"^  buzz at \d+ left: rep \d+", p.stdout, re.M))


def probe(path: pathlib.Path) -> dict:
    p = subprocess.run(["node", "-e", PROBE, str(ROOT), str(path)], capture_output=True, text=True)
    if p.returncode: die(f"rep probe failed: {p.stderr.strip()[:300]}")
    return json.loads(p.stdout)


def recovery(rows: list[dict], first: float, done: float) -> str:
    hr = [(r["t"], r["m"]["bpm"]) for r in rows if r["m"]["k"] == "hr" and isinstance(r["m"].get("bpm"), (int, float)) and 30 <= r["m"]["bpm"] <= 220]
    up = [b for t, b in hr if first <= t <= done + 5]
    down = [b for t, b in hr if done + 5 < t <= done + 90]
    if not up or not down: return "NO recovery: no heart-rate readings in the 90 s after the set"
    peak, low = max(up), min(down)
    ok = peak - low >= MIN_DROP
    return f"{'recovery present' if ok else 'NO recovery'}: HR peak {peak}, lowest in 90 s after set {low} (fall {peak - low}, needs {MIN_DROP})"


def trim(rows: list[dict], first: float, done: float, lead: float) -> list[dict]:
    lo, hi = first - lead, done + TAIL_S
    kept = [r for r in rows if lo <= r["t"] <= hi]
    return kept or rows


def tests() -> None:
    fails = []
    for f in sorted((ROOT / "tests").glob("test_*.js")):
        if subprocess.run(["node", str(f)], capture_output=True).returncode: fails.append(f.name)
    # test_protocol.py needs bleak: try this python, then a repo .venv (this checkout's, or the main checkout's)
    for py in [sys.executable, *(str(p / ".venv/bin/python") for p in (ROOT, *ROOT.parents[:3]))]:
        if not pathlib.Path(py).exists(): continue
        p = subprocess.run([py, str(ROOT / "tests/test_protocol.py")], capture_output=True, text=True)
        if "No module named" not in p.stderr:
            if p.returncode: fails.append("test_protocol.py")
            break
    else: fails.append("test_protocol.py (no python with its dependencies)")
    print("tests: " + ("all pass" if not fails else "FAILED " + ", ".join(fails)))
    if fails: sys.exit(1)


def dependents(e2e: pathlib.Path | None) -> None:
    pat = re.compile(r"demo_curls|\b2[23]\b|4\+|SECS|steps == \d|hist\b|coach_recorded|replayagain")
    print("depends on the recording (review after a swap):")
    files = [*sorted((ROOT / "tests").glob("*.py")), *sorted((ROOT / "tests").glob("*.js"))] + ([e2e] if e2e and e2e.exists() else [])
    for f in files:
        for n, line in enumerate(f.read_text().splitlines(), 1):
            if "demo_curls" in line or (f == e2e and pat.search(line)):
                print(f"  {f.name}:{n}: {line.strip()[:110]}")
    print("  tests/test_*.js: none reads demo_curls.jsonl (they use their own fixtures); only check_reach.py and ui_replay.py replay it")
    print("  app/coach_recorded.json: answers are keyed by each set's reps:rir, so they go stale. Re-run scripts/record_coach.py after deploying")
    print("  e2e_release.py: runs SECS (default 70) seconds, so a longer recording needs a larger SECS argument; its card, tour and #finish checks assume at least one finished set")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("session", type=pathlib.Path)
    ap.add_argument("--target", type=int, default=2, help="buzz when this many reps are left (default 2)")
    ap.add_argument("--trim", action="store_true", help=f"keep {LEAD_S:.0f} s before the first rep to {TAIL_S:.0f} s after the set ends")
    ap.add_argument("--dry-run", action="store_true", help="check everything, write nothing")
    ap.add_argument("--e2e", type=pathlib.Path, default=E2E_DEFAULT, help="e2e script to scan for dependent numbers")
    a = ap.parse_args()
    if not a.session.is_file(): die(f"{a.session} not found")
    if a.session.resolve() == DEMO.resolve() and not a.dry_run: die("that is already the demo file")

    rows = load(a.session)
    print(f"{a.session.name}: {len(rows)} rows, {rows[-1]['t'] - rows[0]['t']:.0f} s")
    out, reached = check(a.session, a.target)
    print(out, end="")
    if not reached:
        why = "the set never closed (the recording must continue 7 s past the last rep)" if "unfinished set" in out else f"no set reached {a.target} reps left"
        die(f"no finished set reaches the buzz target: {why}. The demo must show the buzz; record a set taken to near failure, then stay still")
    info = probe(a.session)
    done = info["done"][-1]   # the last set to close; earlier ones are warm-ups
    rec = recovery(rows, info["first"], done)
    print(rec)
    if not rec.startswith("recovery present"): print("WARNING: no recovery. The demo should also show heart rate falling back after the set")

    tmp = pathlib.Path(tempfile.mkdtemp(prefix="swap_demo_"))
    final = tmp / "demo_curls.jsonl"
    if a.trim:
        sets = lambda o: o.rsplit("\n", 2)[0]   # drop the "N finished set(s), T s of recording" line
        for lead in LEADS:
            kept = trim(rows, info["first"], done, lead)
            final.write_text("".join(json.dumps(r, separators=(",", ":")) + "\n" for r in kept))
            if sets(check(final, a.target)[0]) == sets(out): break   # trimming must not change what the counter sees
        else: kept = None
        if kept is None: print("WARNING: trimming changes the counter's result at every lead; using the untrimmed file"); shutil.copy(a.session, final)
        else: print(f"trimmed to {len(kept)} rows, {kept[-1]['t'] - kept[0]['t']:.0f} s ({lead:.0f} s before the first rep); same sets and buzz as the original")
    else: shutil.copy(a.session, final)

    if a.dry_run: print(f"dry run: would back up {DEMO.name} to {BACKUP.name} and copy {a.session.name} over it (nothing written)")
    else:
        if BACKUP.exists(): print(f"{BACKUP.name} already exists, keeping it as the original backup")
        else: shutil.copy(DEMO, BACKUP); print(f"backed up the old demo to {BACKUP.relative_to(ROOT)}")
        shutil.copy(final, DEMO); print(f"demo is now {DEMO.relative_to(ROOT)}")
    tests()
    dependents(a.e2e)
    if not a.dry_run: print("next: open a PR with the new demo (docs/demo-swap.md)")
    shutil.rmtree(tmp)


if __name__ == "__main__":
    main()
