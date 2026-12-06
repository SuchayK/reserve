#!/usr/bin/env python3
"""
Replay a recorded session through the real dashboard in headless Chromium, faster than real time.

  .venv/bin/python tests/ui_replay.py SESSION.jsonl [--native] [--size 1512x860] [--shots 120,300] [--out DIR]

The page's clock is faked (Playwright clock) and set to the recording's own timestamps, so the band
timestamps line up with Date.now() exactly as they did live. Messages are delivered through
window.onReserveMessage, the same entry point the Android app uses. With --native a fake
window.ReserveNative records every command the page sends; without it the page has no bridge
(its WebSocket just fails quietly) and commands are captured by wrapping send().
Prints console errors, the commands sent (buzz, led, say, ...) with session time, and saves screenshots.
Needs: pip install playwright && python -m playwright install chromium
"""
import argparse, json, os, sys
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
UI = os.path.join(HERE, "..", "app", "ui.html")


def main():
    p = argparse.ArgumentParser()
    p.add_argument("session")
    p.add_argument("--native", action="store_true", help="pretend to be the Android WebView (window.ReserveNative)")
    p.add_argument("--size", default="1512x860", help="viewport WxH (e.g. 412x915 for a phone)")
    p.add_argument("--shots", default="", help="comma-separated session seconds to screenshot at (end is always shot)")
    p.add_argument("--full", action="store_true", help="full-page screenshots (phone layout scrolls)")
    p.add_argument("--out", default=os.path.join(HERE, "..", "shots"))
    p.add_argument("--step", type=float, default=0.25, help="seconds of session per delivery step")
    p.add_argument("--until", type=float, default=None, help="stop after this many session seconds")
    p.add_argument("--query", default="", help="extra query string for ui.html, e.g. led=0")
    p.add_argument("--eval", action="append", default=[], help="JS to run on the page after load (e.g. clicks)")
    p.add_argument("--every", default="", help="JS expression evaluated after every step; distinct results are printed with session time")
    a = p.parse_args()

    rows = [json.loads(l) for l in open(a.session)]
    rows = [r for r in rows if r["m"].get("k") not in ("status", "buzzed")]   # the page makes its own buzz decisions
    t0 = rows[0]["t"]
    shots = sorted(float(x) for x in a.shots.split(",") if x)
    W, H = map(int, a.size.lower().split("x"))
    os.makedirs(a.out, exist_ok=True)
    tag = os.path.splitext(os.path.basename(a.session))[0] + f"_{W}x{H}" + ("_native" if a.native else "")
    errors, sent = [], []

    with sync_playwright() as pw:
        b = pw.chromium.launch()
        pg = b.new_page(viewport={"width": W, "height": H}, device_scale_factor=1)
        pg.on("console", lambda m: m.type == "error" and errors.append(m.text))
        pg.on("pageerror", lambda e: errors.append(str(e)))
        pg.clock.install(time=t0)
        pg.clock.pause_at(t0)   # Python takes seconds here
        if a.native:
            pg.add_init_script("window.__sent = []; window.ReserveNative = { send: s => window.__sent.push([Date.now() / 1000, JSON.parse(s)]) };")
        else:
            pg.add_init_script("window.__sent = []; window.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} };")
        pg.goto("file://" + os.path.abspath(UI) + ("?" + a.query if a.query else ""))
        if not a.native:   # capture what send() would have put on the WebSocket
            pg.evaluate("() => { const s = send; window.send = send = o => { window.__sent.push([Date.now() / 1000, o]); s(o); }; }")
        for js in a.eval: pg.evaluate(js)

        def flush_sent():
            for t, c in pg.evaluate("() => window.__sent.splice(0)"):
                sent.append((t - t0, c)); print(f"  {t - t0:7.1f}s  sent {json.dumps(c)}")

        def shoot(name):
            # canvases drawn on every animation frame only show up if real frames run, so let time flow briefly
            pg.clock.resume(); pg.wait_for_timeout(150)
            path = os.path.join(a.out, f"{tag}_{name}.png"); pg.screenshot(path=path, full_page=a.full); print("  screenshot", path)
            pg.clock.pause_at((pg.evaluate("Date.now()") + 20) / 1000)

        i, now, last_every = 0, t0, [None]
        end = rows[-1]["t"] if a.until is None else t0 + a.until
        while now < end:
            now += a.step
            batch = []
            while i < len(rows) and rows[i]["t"] <= now: batch.append(rows[i]["m"]); i += 1
            pg.clock.fast_forward(int(round(a.step * 1000)))   # jump the fake clock (fires due timers at most once)
            if batch: pg.evaluate("ms => { for (const m of ms) window.onReserveMessage(m); }", batch)
            flush_sent()
            if a.every:
                v = pg.evaluate(a.every)
                if v != last_every[0]: print(f"  {now - t0:7.1f}s  {v}"); last_every[0] = v
            while shots and now - t0 >= shots[0]:
                shoot(f"{int(shots.pop(0))}s")
        pg.clock.run_for(1000)
        flush_sent(); shoot("end")
        b.close()
    print(f"{len(sent)} commands sent; {len(errors)} console errors")
    for e in errors[:20]: print("  ERROR", e)
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
