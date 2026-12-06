#!/usr/bin/env bash
# Gentle overnight soak: keep Reserve linked, do NOT force-stop the app (wearer sleeping).
# Every INTERVAL seconds: pull session log, write a markdown snapshot for other agents.
set -u
export PATH="/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/Users/gatik/Android/Sdk/platform-tools:$PATH"
PKG=com.repsinreserve.reserve
ACT=$PKG/.MainActivity
ROOT=/Users/gatik/Developer/repsinreserve
SNAP="$ROOT/docs/band-connection/snapshots"
RAW="$ROOT/docs/band-connection/raw"
mkdir -p "$SNAP" "$RAW"
INTERVAL="${INTERVAL:-300}"   # 5 min
LOG="$ROOT/docs/band-connection/overnight_soak.log"
exec >>"$LOG" 2>&1

stay() {
  adb shell svc power stayon true >/dev/null 2>&1 || true
  adb shell settings put global stay_on_while_plugged_in 7 >/dev/null 2>&1 || true
  adb shell input keyevent KEYCODE_WAKEUP >/dev/null 2>&1 || true
  adb shell am force-stop com.sensorbio.test >/dev/null 2>&1 || true
}

ensure() {
  if ! adb devices 2>/dev/null | grep -qE 'device$'; then
    echo "[$(date +%F\ %T)] NO_DEVICE"; return 1
  fi
  stay
  # Soft start only — never force-stop Reserve during overnight sleep
  adb shell am start -n "$ACT" --ez demo false >/dev/null 2>&1 || true
  return 0
}

analyze() {
  local src="$1" md="$2" stamp="$3"
  python3 - "$src" "$md" "$stamp" <<'PY'
import json, statistics, math, sys
from pathlib import Path
from collections import Counter
src, md, stamp = Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3]
pulls, hrs, snrs, bbis, waves, statuses, batts, bad = [], [], [], [], 0, [], [], 0
imus = 0
if not src.exists() or src.stat().st_size == 0:
    md.write_text(f"# Snapshot {stamp}\n\nNo session file.\n"); raise SystemExit(0)
for line in src.read_text(errors="ignore").splitlines():
    try:
        o = json.loads(line); m = o.get("m") or {}
    except Exception:
        continue
    k = m.get("k")
    if k == "pull":
        pulls.append(m)
        if m.get("bad"): bad += 1
    elif k == "hr": hrs.append(m)
    elif k == "snr": snrs.append(m.get("v"))
    elif k == "bbi": bbis.append(m.get("ms"))
    elif k == "wave": waves += 1
    elif k == "status": statuses.append(m.get("s"))
    elif k == "battery": batts.append(m.get("v"))
    elif k == "imu":
        d = m.get("d") or []
        imus += len(d)

def med(a):
    a = [x for x in a if isinstance(x, (int, float))]
    return statistics.median(a) if a else None

lags = [p["lag"] for p in pulls if isinstance(p.get("lag"), (int, float))]
imu_n = [p.get("imu") or 0 for p in pulls]
bpms = [h.get("bpm") for h in hrs if isinstance(h.get("bpm"), int)]
confs = [h.get("conf") for h in hrs if isinstance(h.get("conf"), int)]
sn = [s for s in snrs if isinstance(s, (int, float))]
bb = [b for b in bbis if isinstance(b, (int, float)) and 250 < b < 2000]

live = sum(1 for s in statuses if s == "live")
recon = sum(1 for s in statuses if s and "reconnect" in str(s))

lines = [
    f"# Snapshot {stamp}",
    "",
    f"- Session bytes: **{src.stat().st_size}**",
    f"- Status events: live×{live}, reconnect×{recon}, last=`{statuses[-1] if statuses else None}`",
    f"- Pulls: **{len(pulls)}** (bad **{bad}**)",
    f"- HR samples: **{len(hrs)}** · BBI: **{len(bb)}** · wave points: **{waves}** · imu rows in msgs: **{imus}**",
]
if batts:
    lines.append(f"- Battery readings: last **{batts[-1]}%**")
if lags:
    lines.append(f"- Pull lag s: med **{med(lags)}** · max **{max(lags)}**")
if imu_n:
    lines.append(f"- IMU / pull: med **{med(imu_n)}**")
if bpms:
    lines.append(f"- HR bpm: med **{med(bpms)}** · last **{bpms[-1]}** · range {min(bpms)}–{max(bpms)}")
if confs:
    lines.append(f"- HR conf: med **{med(confs)}** · last **{confs[-1]}**")
if sn:
    lines.append(f"- SNR: med **{med(sn)}** · p10 **{statistics.quantiles(sn, n=10)[0] if len(sn)>=10 else min(sn)}** · last **{sn[-1]}**")
if bb:
    lines.append(f"- BBI ms: med **{med(bb)}** · n={len(bb)}")
lines += ["", "## Notes for UI agents", ""]
if bad:
    lines.append(f"- Saw **{bad}** bad pulls this window — UI should tolerate IMU gaps.")
else:
    lines.append("- No bad pulls in this window.")
if confs and med(confs) is not None and med(confs) >= 80:
    lines.append("- HR confidence looks solid (sleep-like).")
elif confs:
    lines.append("- HR confidence mixed — keep trust gating.")
if lags and med(lags) is not None:
    lines.append(f"- Assume ~**{med(lags)} s** IMU lag in product copy / coaching timing.")
md.write_text("\n".join(lines) + "\n")
print(f"wrote {md}")
PY
}

echo "[$(date +%F\ %T)] overnight soak start interval=${INTERVAL}s"
while true; do
  if ! ensure; then
    sleep "$INTERVAL"
    continue
  fi
  STAMP=$(date +%Y%m%d_%H%M%S)
  SESS=$(adb shell "ls -t /sdcard/Android/data/$PKG/files/sessions/session_*.jsonl 2>/dev/null | head -1" | tr -d '\r')
  LOCAL="$RAW/session_${STAMP}.jsonl"
  if [ -n "$SESS" ]; then
    adb shell "tail -c 400000 '$SESS'" > "$LOCAL" 2>/dev/null || true
    analyze "$LOCAL" "$SNAP/snap_${STAMP}.md" "$STAMP"
    # marker for agent loop to commit
    echo "OVERNIGHT_SNAP $STAMP" 
  else
    echo "[$(date +%F\ %T)] no session file yet"
  fi
  # Connection log snippet
  adb logcat -d -t 200 2>/dev/null | grep -E 'I Reserve|W Reserve|E Reserve' | grep -iE 'status|reconnect|problem|badPull|gatt|live' | tail -30 \
    > "$RAW/logcat_${STAMP}.txt" || true
  sleep "$INTERVAL"
done
