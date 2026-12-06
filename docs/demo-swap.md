# Swapping in a band recording

The web replay and the Android demo mode both play `app/sessions/demo_curls.jsonl`, so one file swap covers both. The current file ends mid-set with no velocity loss, so it never reaches the buzz or shows a recovery. A recording from the band should.

1. **Record.** Do one set to near failure so the buzz fires at the target, then stay still for 15 s so the set closes (7 s with no rep), and keep wearing the band 60 s more so heart rate falls back.
   - Laptop: `.venv/bin/python app/server.py` writes `app/sessions/session_HHMMSS.jsonl`.
   - Android app: it writes `session_HHMMSS.jsonl` to the app's files folder. Pull it with `adb pull /sdcard/Android/data/com.repsinreserve.reserve/files/sessions/session_HHMMSS.jsonl app/sessions/`.
2. **Check and swap.** Try `python3 scripts/swap_demo.py app/sessions/session_HHMMSS.jsonl --trim --dry-run` first (add `--target N` if the dashboard target isn't 2). It refuses unless a finished set reaches the buzz target, reports whether heart rate recovers, and runs the tests. Run it again without `--dry-run` to back up the old demo to `app/sessions/demo_curls_v1.jsonl` and copy the new one in. `--trim` keeps 3 s before the first rep (more if the rep counter needs the warm-up) to 60 s after the set.
3. **Open a PR** on a branch with `app/sessions/demo_curls.jsonl` and `demo_curls_v1.jsonl` (both are un-ignored in `.gitignore`). Never push to main.
4. **Look at it.** `.venv/bin/python app/server.py --replay app/sessions/demo_curls.jsonl`, or `python3 scripts/build_site.py` and open `site/`. Check the buzz and recovery show, then send the screenshots for sign-off.
5. **Re-record the coach answers.** `app/coach_recorded.json` is keyed by each set's `reps:rir`, so it goes stale. After the deploy in step 6, run `.venv/bin/python scripts/record_coach.py https://reserve-waveform.vercel.app/` and commit the file in the same PR.
6. **Deploy the site.** After the PR merges: `python3 scripts/build_site.py`, then `vercel deploy --prod` from `site/` (see README).
7. **Rebuild the APK.** `build.gradle.kts` bundles the file into `assets/demo/`; run the usual Gradle assemble in `android/`. No Android source changes are needed.

What else depends on the old numbers: `tests/check_reach.py` replays the file (no counts hard-coded). The e2e release script runs 70 s by default (pass a longer second argument for a longer recording) and expects at least one finished set and an 8-step tour. `tests/test_*.js` use their own fixtures.
