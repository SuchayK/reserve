# BLE reliability findings (live phone + band)

**When:** 2026-12-06 morning · Pixel 7a · band `8A:81:80:62:02:30` · Reserve debug APK

## Setup notes

- Keep `com.sensorbio.test` **force-stopped** — it steals the single GATT link and caused open/close churn earlier.
- Screen: `svc power stayon true` + `stay_on_while_plugged_in=7` so sleep does not drop the session mid-test.
- Signature mismatch required uninstall before reinstalling a differently signed debug APK.

## Baseline (pre-harden)

- Reserve BandClient connected: scan → connect → MTU 246 → flags `0x05` → `live` in ~5 s.
- Decoder check PASS on bundled packets.
- Soak: HR streaming (conf often high when still); raw pulls ~5–7 packets, ~50–75 IMU samples/batch.
- End-to-end accel lag typically **~1.7–3.3 s** (protocol poll, not a disconnect bug).

## Hardening landed in working tree (not necessarily on main yet)

In `android/.../BandClient.kt` + `MainActivity.kt`:

1. Exponential reconnect backoff (3s → 30s cap) after link loss.
2. After **5** consecutive bad raw pulls (CRC/seq/no end), force reconnect + next scan (not blind direct connect).
3. GATT non-success status (incl. classic **133**) clears `direct` so the next attempt scans.
4. Bonded-device fallback when not doing direct connect.
5. `onStop` no longer tears down BLE unless finishing; `onDestroy` still stop+restore — survives notification shade / brief background.

## Post-harden smoke

- 27 consecutive good pulls, **0** bad; HR ~77 bpm conf 96.
- Reconnect cycles (force-stop ×3): app returns to `live` (see campaign log + manual cycles).

## Still watch

- Lag ~2 s is expected with 1 Hz pull/ack — not fixable without protocol change.
- Process kill without `onDestroy` may leave raw-logging flags set; next start restores via saved `orig`.
- Long campaign continues under `scripts/ble_reliability_campaign.sh` → `docs/ble_reliability_run/`.

## For UI agents

Do not start `com.sensorbio.test` while Reserve is live. Prefer demo replay in Reserve if you need UI without the band.
