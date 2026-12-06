#!/usr/bin/env bash
# Autonomous BLE reliability campaign against Reserve on a connected Pixel + band.
# Keeps screen awake, force-stops competing apps, soaks, stress-reconnects, buzzes, stop/restore.
set -u
export PATH="/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/Users/gatik/Android/Sdk/platform-tools:$PATH"
PKG=com.repsinreserve.reserve
ACT=$PKG/.MainActivity
OUT=/Users/gatik/Developer/repsinreserve/docs/ble_reliability_run
mkdir -p "$OUT"
REPORT="$OUT/campaign_$(date +%H%M%S).log"
exec > >(tee -a "$REPORT") 2>&1

log() { echo "[$(date +%H:%M:%S)] $*"; }
stay_awake() {
  adb shell svc power stayon true >/dev/null
  adb shell settings put global stay_on_while_plugged_in 7 >/dev/null
  adb shell settings put system screen_off_timeout 1800000 >/dev/null
  adb shell input keyevent KEYCODE_WAKEUP >/dev/null 2>&1 || true
  adb shell wm dismiss-keyguard >/dev/null 2>&1 || true
}
ensure_app() {
  adb shell am force-stop com.sensorbio.test >/dev/null 2>&1 || true
  adb shell am start -n "$ACT" --ez demo false >/dev/null 2>&1
}
pull_session() {
  local dest="$1"
  local sess
  sess=$(adb shell "ls -t /sdcard/Android/data/$PKG/files/sessions/session_*.jsonl 2>/dev/null | head -1" | tr -d '\r')
  if [ -n "$sess" ]; then
    adb pull "$sess" "$dest" >/dev/null 2>&1 || adb shell "cat '$sess'" > "$dest"
    echo "$sess"
  else
    echo ""
  fi
}
analyze_session() {
  local f="$1"
  python3 - "$f" <<'PY'
import json, statistics, sys
from pathlib import Path
p = Path(sys.argv[1])
if not p.exists() or p.stat().st_size == 0:
    print("no session data"); raise SystemExit(0)
pulls=[]; hrs=[]; statuses=[]; waves=0; snrs=0; bbis=0; imu_batches=0
for line in p.read_text(errors="ignore").splitlines():
    try:
        o=json.loads(line); m=o.get("m") or {}
    except Exception:
        continue
    k=m.get("k")
    if k=="pull": pulls.append(m)
    elif k=="hr": hrs.append(m)
    elif k=="status": statuses.append(m.get("s"))
    elif k=="wave": waves+=1
    elif k=="snr": snrs+=1
    elif k=="bbi": bbis+=1
    elif k=="imu": imu_batches+=1
print(f"pulls={len(pulls)} hr={len(hrs)} imu_msg={imu_batches} wave={waves} snr={snrs} bbi={bbis}")
if statuses:
    print("last_status=", statuses[-1], "reconnects=", sum(1 for s in statuses if s and "reconnect" in s))
if pulls:
    lags=[p["lag"] for p in pulls if isinstance(p.get("lag"), (int,float))]
    mss=[p.get("ms") or 0 for p in pulls]
    ns=[p.get("n") or 0 for p in pulls]
    imus=[p.get("imu") or 0 for p in pulls]
    catch=[p.get("catchup") or 0 for p in pulls]
    print(f"pull_n med={statistics.median(ns):.0f} pull_ms med={statistics.median(mss):.0f} imu med={statistics.median(imus):.0f}")
    if lags:
        print(f"lag_s med={statistics.median(lags)} mean={statistics.mean(lags):.2f} max={max(lags)}")
    print(f"catchup_sum={sum(catch)} zero_imu_pulls={sum(1 for i in imus if i==0)}")
if hrs:
    bpms=[h.get("bpm") for h in hrs if isinstance(h.get("bpm"), int)]
    if bpms:
        print(f"hr bpm last={bpms[-1]} med={statistics.median(bpms):.0f} n={len(bpms)}")
PY
}

DEADLINE=$(( $(date +%s) + 28*60 ))  # ~28 min of active testing; leave buffer
PHASE=0
log "campaign start → $REPORT"
stay_awake
ensure_app
sleep 5

while [ "$(date +%s)" -lt "$DEADLINE" ]; do
  PHASE=$((PHASE+1))
  stay_awake
  ensure_app
  NOW=$(date +%s)
  LEFT=$(( (DEADLINE - NOW) / 60 ))
  log "=== phase $PHASE (${LEFT}m left) wakefulness check ==="
  adb shell dumpsys power 2>/dev/null | grep -E 'mWakefulness=|mStayOn=' | head -3

  # --- soak 90s ---
  log "soak 90s"
  adb logcat -c >/dev/null
  sleep 90
  LOGF="$OUT/logcat_phase${PHASE}.txt"
  adb logcat -d > "$LOGF" 2>/dev/null || true
  ERR=$(grep -E 'I Reserve|W Reserve|E Reserve' "$LOGF" | grep -iE 'reconnect|disconnect|gatt state|not acknowledged|problem|failed|CRC' | wc -l | tr -d ' ')
  LIVE=$(grep -c 'status: live' "$LOGF" || true)
  RECON=$(grep -c 'reconnecting' "$LOGF" || true)
  log "soak errors_lines=$ERR live_mentions=$LIVE reconnects=$RECON"
  grep -E 'I Reserve|W Reserve|E Reserve' "$LOGF" | grep -iE 'status|reconnect|disconnect|gatt|acknowledged|problem|failed' | tail -20 || true

  SESSF="$OUT/session_phase${PHASE}.jsonl"
  SRC=$(pull_session "$SESSF")
  log "session_src=$SRC"
  analyze_session "$SESSF"

  # --- reconnect stress (force-stop app = hard drop) every other phase ---
  if [ $((PHASE % 2)) -eq 0 ]; then
    log "stress: force-stop + cold start"
    adb shell am force-stop "$PKG"
    sleep 3
    stay_awake
    adb shell am start -n "$ACT" --ez demo false >/dev/null
    sleep 12
    adb logcat -d 2>/dev/null | grep -E 'I Reserve' | grep -iE 'status:|connected|found band|problem' | tail -25 || true
  fi

  # --- soft stop via activity recreate every 3rd phase ---
  if [ $((PHASE % 3)) -eq 0 ]; then
    log "stress: toggle demo→band (stopSources/startSources)"
    # Use dumpsys + monkey? Send broadcast? MainActivity has demo extra via onNewIntent
    adb shell am start -n "$ACT" --ez demo true >/dev/null
    sleep 4
    adb shell am start -n "$ACT" --ez demo false >/dev/null
    sleep 12
    adb logcat -d 2>/dev/null | grep -E 'I Reserve' | grep -iE 'mode:|status:|connected|restore|problem' | tail -30 || true
  fi

  # Keep competing app dead
  adb shell am force-stop com.sensorbio.test >/dev/null 2>&1 || true

  # Brief pause between phases
  sleep 5
done

log "campaign finished"
analyze_session "$(ls -t "$OUT"/session_phase*.jsonl 2>/dev/null | head -1)"
echo "REPORT=$REPORT"
