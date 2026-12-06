"""Build the static replay-mode demo into site/ (deploy with the Vercel CLI, see README).

site/ is also a Vercel project: api/coach.js becomes the AI coach function. It requires
../app/agent.js, so agent.js is copied to site/app/ as well, and that one path works both
in the repo and in the deployed folder. site/.vercel (the project link) is kept between builds.
"""
import pathlib
import shutil

ROOT = pathlib.Path(__file__).resolve().parent.parent
APP, SITE = ROOT / "app", ROOT / "site"


def main() -> None:
    html = (APP / "ui.html").read_text()
    i = html.find("<script")
    if i < 0:
        raise SystemExit("build_site: no <script> tag in app/ui.html to insert webreplay.js before")
    if SITE.exists():   # keep the Vercel link, rebuild everything else
        for p in SITE.iterdir():
            if p.name != ".vercel":
                shutil.rmtree(p) if p.is_dir() else p.unlink()
    (SITE / "sessions").mkdir(parents=True, exist_ok=True)
    # the landing page is the front door; the dashboard (replay mode) lives at /demo
    (SITE / "demo.html").write_text(html[:i] + '<script src="webreplay.js"></script>\n' + html[i:])
    shutil.copy(APP / "landing.html", SITE / "index.html")
    # every dashboard script and stylesheet (reps, cues, coach, agent, look, ...), the icon and recorded coach answers
    for f in [*APP.glob("*.js"), *APP.glob("*.css"), *APP.glob("*.json"), APP / "favicon.svg"]:
        if f.exists():
            shutil.copy(f, SITE / f.name)
    shutil.copytree(APP / "assets", SITE / "assets")
    shutil.copy(APP / "sessions" / "demo_curls.jsonl", SITE / "sessions")
    (SITE / "api").mkdir()
    shutil.copy(ROOT / "api" / "coach.js", SITE / "api" / "coach.js")
    (SITE / "app").mkdir()
    shutil.copy(APP / "agent.js", SITE / "app" / "agent.js")
    shutil.copy(ROOT / "vercel.json", SITE / "vercel.json")
    print(f"built {SITE}")


if __name__ == "__main__":
    main()
