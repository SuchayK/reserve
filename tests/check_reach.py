#!/usr/bin/env python3
"""Acceptance check for the redesign: every dashboard feature exists, is visible and clickable, at desktop and phone size.
  uivenv/bin/python tests/check_reach.py        (exit 1 on any FAIL)"""
import json, os, sys
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
UI = os.path.abspath(os.path.join(HERE, "..", "app", "ui.html"))
SESSION = os.path.join(HERE, "..", "app", "sessions", "demo_curls.jsonl")
IDS = ("accel batt bbi bbiline bhold breathbuzz drift finish goal heart hist hr hrconf hrline hrrise hrv hrvsub lag ledtoggle move "
       "movetile pacer pacerbtn phase poincare poincarewhat ppg repbars reps repsig reset restbar restk reststatus resttimer rir "
       "rirsub rr sigcard status sumclose sumhr summary sumtable sumtiles sumwhen target tempo testbuzz testled toast trust vloss "
       "voice coach coachhead coachtext coachchips gsvg gval gscale railfinish coachon coachapply replayagain").split()
READOUTS = "reps rir vloss tempo hrrise hr trust bbi hrv rr move bhold repbars repsig accel ppg hrline resttimer reststatus restbar hist gval".split()
CONTROLS = ["#finish", "#ledtoggle", "#voice", "#reset", "#testbuzz", "#testled", "#pacerbtn", "#breathbuzz",
            "#goal button", "#target button", "#coachchips button", "#coachon"]
VISIBLE = """id => { const e = document.getElementById(id); if (!e) return false; const r = e.getBoundingClientRect(), s = getComputedStyle(e);
  return r.width > 0 && r.height > 0 && s.display !== 'none' && s.visibility !== 'hidden' && +s.opacity > 0; }"""
# per element: found?, hit-test at centre after scrollIntoView, size
HIT = """sel => [...document.querySelectorAll(sel)].map((e, i) => { for (let d = e.closest('details.menu'); d; d = d.parentElement && d.parentElement.closest('details.menu')) d.open = true;   // options live in menus: open the one holding the control
  e.scrollIntoView({block: 'center', inline: 'center'});
  const r = e.getBoundingClientRect(), s = getComputedStyle(e);
  if (!r.width || !r.height || s.display === 'none' || s.visibility === 'hidden') return {i, hidden: true, name: e.id || e.textContent.trim()};
  const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return {i, name: e.id || e.textContent.trim(), w: r.width, h: r.height, ok: !!t && (t === e || e.contains(t)), cover: t && (t.id || t.className || t.tagName)}; })"""

results, warns = [], []
def rec(size, name, ok, why=""): results.append((size, name, ok, why))

def run(pw, W, H, phone, rows, t0):
    size, errors = f"{W}x{H}", []
    b = pw.chromium.launch(); pg = b.new_page(viewport={"width": W, "height": H})
    pg.on("console", lambda m: m.type == "error" and errors.append(m.text))
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.clock.install(time=t0); pg.clock.pause_at(t0)
    pg.add_init_script("window.ReserveNative = { send() {} };" if phone else
                       "window.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} };")
    pg.goto("file://" + UI + "?coach=off")
    seen = set()
    def sample(): seen.update(i for i in READOUTS if pg.evaluate(VISIBLE, i))
    # 1: ids exactly once
    bad = {i: pg.evaluate("i => document.querySelectorAll('[id=\"' + i + '\"]').length", i) for i in IDS}
    bad = {k: v for k, v in bad.items() if v != 1}
    rec(size, "ids exactly once", not bad, f"counts {bad}")
    def hit(label, sels):
        for sel in sels:
            for r in pg.evaluate(HIT, sel):
                n, nice = f"{label} {sel}[{r['i']}] {r['name']}", 44 if phone and sel in ("#goal button", "#target button", "#finish", "#ledtoggle", "#voice") else 24
                if r.get("hidden"): rec(size, n, False, "hidden / zero size"); continue
                rec(size, n, r["ok"] and r["w"] >= 24 and r["h"] >= 24,
                    f"{'covered by ' + str(r['cover']) if not r['ok'] else ''} {r['w']:.0f}x{r['h']:.0f}".strip())
                if (r["w"] < nice or r["h"] < nice) and nice == 44: warns.append(f"{size} {n} is {r['w']:.0f}x{r['h']:.0f} (<44)")
    # drive the replay
    i, now, end, led_checked = 0, t0, rows[-1]["t"], False
    while now < end:
        now += 0.25; batch = []
        while i < len(rows) and rows[i]["t"] <= now: batch.append(rows[i]["m"]); i += 1
        pg.clock.fast_forward(250)
        if batch: pg.evaluate("ms => { for (const m of ms) window.onReserveMessage(m); }", batch)
        if not led_checked and now - t0 > 20:   # mid-set: readouts + non-rest controls
            sample(); hit("mid", [c for c in CONTROLS if c not in ("#pacerbtn", "#breathbuzz")] + ([] if phone else ["#railfinish"])); led_checked = True
            # the demo ends mid-set (set-end detection needs 7 s of quiet band data), so #finish ends it: summary opens, rest view follows
    pg.evaluate("document.getElementById('finish').scrollIntoView()")
    pg.wait_for_timeout(300); pg.click("#finish"); pg.clock.fast_forward(500)
    shown = "!document.getElementById('summary').hidden && getComputedStyle(document.getElementById('summary')).display !== 'none'"
    opened = pg.evaluate(shown)
    rec(size, "finish real click opens #summary", opened, "mouse click did not reach #finish (header layout shifts under the cursor between mousedown and mouseup)")
    if not opened: pg.evaluate("finish.click()"); pg.clock.fast_forward(500); opened = pg.evaluate(shown)   # carry on with the later checks
    if opened:
        sizes = pg.evaluate("['sumtable','sumhr','poincare'].map(i => { const r = document.getElementById(i).getBoundingClientRect(); return [i, r.width, r.height]; })")
        z = [s[0] for s in sizes if not (s[1] > 0 and s[2] > 0)]
        rec(size, "summary tables/canvases sized", not z, f"zero size: {z}")
        pg.click("#sumclose"); pg.clock.fast_forward(500)
        rec(size, "sumclose closes #summary", pg.evaluate("document.getElementById('summary').hidden || getComputedStyle(document.getElementById('summary')).display === 'none'"))
    pg.clock.fast_forward(3000)
    resting = pg.evaluate("document.getElementById('sigcard').classList.contains('resting') && history.length > 0")
    rec(size, "set ended (rest view reached)", resting, "sigcard never got .resting after finish")
    if resting:
        sample(); hit("rest", ["#pacerbtn"])
        pg.click("#pacerbtn"); pg.clock.fast_forward(500); hit("rest", ["#breathbuzz"])   # breathbuzz shows only with the pacer on
    # 3: readouts seen at any sample, plus a scroll sweep
    for y in range(0, 4000, max(H // 2, 200)):
        pg.evaluate("y => window.scrollTo(0, y)", y); sample()
    miss = [i for i in READOUTS if i not in seen]
    rec(size, "readouts visible somewhere", not miss, f"never visible: {miss}")
    rec(size, "zero console/page errors", not errors, "; ".join(errors[:5]))
    b.close()

def main():
    rows = [json.loads(l) for l in open(SESSION)]
    rows = [r for r in rows if r["m"].get("k") not in ("status", "buzzed")]
    with sync_playwright() as pw:
        run(pw, 1512, 860, False, rows, rows[0]["t"]); run(pw, 412, 915, True, rows, rows[0]["t"])
    for size, name, ok, why in results: print(f"{'PASS' if ok else 'FAIL'}  {size:9} {name}  {'' if ok else why}")
    for w in warns: print("WARN ", w)
    fails = sum(not r[2] for r in results); print(f"{len(results) - fails} passed, {fails} failed")
    return 1 if fails else 0

if __name__ == "__main__": sys.exit(main())
