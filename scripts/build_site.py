"""Build the static replay-mode demo into site/ (deploy with the Vercel CLI, see README)."""
import pathlib
import shutil

ROOT = pathlib.Path(__file__).resolve().parent.parent
APP, SITE = ROOT / "app", ROOT / "site"


def main() -> None:
    html = (APP / "ui.html").read_text()
    i = html.find("<script")
    if i < 0:
        raise SystemExit("build_site: no <script> tag in app/ui.html to insert webreplay.js before")
    shutil.rmtree(SITE, ignore_errors=True)
    (SITE / "sessions").mkdir(parents=True)
    (SITE / "index.html").write_text(html[:i] + '<script src="webreplay.js"></script>\n' + html[i:])
    for name in ("reps.js", "deglitch.js", "cues.js", "webreplay.js", "favicon.svg"):
        if (APP / name).exists():
            shutil.copy(APP / name, SITE / name)
    shutil.copy(APP / "sessions" / "demo_curls.jsonl", SITE / "sessions")
    print(f"built {SITE}")


if __name__ == "__main__":
    main()
