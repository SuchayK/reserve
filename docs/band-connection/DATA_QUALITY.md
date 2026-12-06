# Data quality & processing guidance for UI agents

Updated as overnight soak produces evidence. Early findings below; see `snapshots/` for timed detail.

## Heart rate

- Prefer `hr.bpm` only when trust is not `poor` (see `Coach.trust` in `app/coach.js`: confidence, motion SD, SNR, jumps).
- Mid-motion / grip: expect confidence drops and SNR collapse — **grey out** rather than plot spikes.
- Overnight sleep: expect stabler conf; document actual distributions in snapshots.

## SNR

- Vendor values are often **negative** in our live captures; do not treat “>0” as the only good band.
- `Coach.trust` currently flags weak optical around median ≤ **-230** with enough samples.
- UI: show a qualitative lock (good/fair/poor), not a raw number, until we publish a calibrated mapping.

## BBI / wave

- BBI is usable for HRV/Poincaré when trust is good and intervals are physiological (~300–2000 ms).
- `wave` is a single-channel pulse trace — fine for a sparkline; **not** clean multi-wavelength PPG. Large AC swings under motion are normal.

## IMU

- ~50 Hz in batches after pull; phone-side lag **~2 s median**.
- For live rep UX, assume ~2 s delay or use phone IMU; band IMU is excellent for post-set / post-hoc.
- Deglitch before counting (existing `deglitch.js` / server path).

## Smoothing recommendations (for consumers)

| Signal | Suggestion |
| --- | --- |
| HR display | 5–10 s median; hold last good when trust poor |
| SNR lock | Rolling 10 s median → bucket good/fair/poor |
| Wave sparkline | Light EMA or 3-sample median; autoscale with reject on huge jumps |
| IMU rep detect | Existing bandpass 0.15–11 Hz idea; never raw undifferentiated |
| Rest “ready” | Gate on trust≠poor; use HR recovery fraction already in `Coach.GOALS` |

## Open questions (soak will answer)

1. Disconnect rate over multi-hour sleep.
2. SNR / HR conf distribution while asleep vs brief wake movement.
3. Bad-pull / CRC frequency overnight.
4. Whether wave/BBI remain continuous all night.

## Overnight baseline (start of soak)

Capture near lights-out (session `session_075900` / first snapshot):

- Pulls healthy, **0** bad; lag med **~1.8–2.0 s**
- HR ~71 bpm, confidence **~57** (not sleep-stable yet — expect rise in conf after stillness)
- SNR samples present; continue using qualitative lock, not raw thresholds alone


## Nap experiment: POLL_MS 1000 → 500

See `NAP_ANALYSIS.md`. Goal: cut IMU lag toward ~1–1.5 s. New helpers in `app/band_signal.js` for HR median-hold and wave downsample. Treat SNR `-1` as unknown, not “good”.


## IMU row layout (Reserve session JSONL)

Mid-pull / raw IMU samples are arrays: `[device_ts_seconds, ax_g, ay_g, az_g]`.
Approx rate while streaming: ~50 Hz. Resting |mag| ≈ 1g; use axis std for noise floor.


## Multi-hour soak reliability (nap session)

A continuous Reserve session (session_080435) held BLE for multi-hour soak with zero bad pulls in sampled windows while mid-pull IMU streamed. Expect ~2-2.6 s median IMU timestamp lag (band-side). Occasional >=3 s lag spikes are buffer/clock side effects, not correlated with higher GATT pull duration. Keep only one BLE client attached.
