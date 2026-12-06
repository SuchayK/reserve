"""Record the AI coach's real answers for the web replay, so judges still see real model output if the live call
fails (Groq's free tier is about six calls a minute). Plays the deployed replay, asks every question after each
set, and saves each live answer to app/coach_recorded.json keyed by Agent.recordKey(payload). Run with the
Python Playwright from tests/ui_replay.py:

    python scripts/record_coach.py https://reserve-waveform.vercel.app/
"""
import json
import pathlib
import sys
import time

from playwright.sync_api import sync_playwright

OUT = pathlib.Path(__file__).resolve().parent.parent / "app" / "coach_recorded.json"
CHIPS = ["how_was_it", "weight", "rest", "heart"]


def main() -> None:
    url = sys.argv[1]
    saved = json.loads(OUT.read_text()) if OUT.exists() else {}
    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page(viewport={"width": 1512, "height": 900})

        def on_response(res):
            if not res.url.endswith("/api/coach") or res.request.method != "POST":
                return
            body = res.json()
            payload = json.loads(res.request.post_data or "{}")
            key = "|".join([payload["question"], *(":".join("null" if x[k] is None else str(x[k]) for k in ("n", "reps", "rir")) for x in payload["sets"])])   # = Agent.recordKey
            print(f"{body.get('source'):8} {key}  {body.get('out', {}).get('headline', '')}")
            if body.get("source") == "live":
                saved[key] = body["out"]

        page.on("response", on_response)
        page.goto(url)
        done_sets = 0
        deadline = time.time() + 240
        while time.time() < deadline and done_sets < 2:
            n = page.evaluate("() => history.length")
            if n > done_sets:
                done_sets = n
                time.sleep(12)   # let the automatic 'set' answer land, and stay under the rate limits
                for q in CHIPS:
                    page.click(f'#coachchips button[data-q="{q}"]')
                    time.sleep(11)
            time.sleep(1)
        page.click("#finish")
        time.sleep(12)
        browser.close()
    OUT.write_text(json.dumps(saved, indent=1) + "\n")
    OUT.with_suffix(".js").write_text("window.RESERVE_COACH_RECORDED = " + json.dumps(saved) + ";\n")   # script copy for file:// (Android)
    print(f"saved {len(saved)} answers to {OUT}")


if __name__ == "__main__":
    main()
