# Nap soak analysis & optimization experiments

**Issue:** [#19](https://github.com/SuchayK/repsinreserve/issues/19)  
**Audience:** Toyesh / Suchay agents (no band access)

## Capture A — ~160 s pre/early nap (`POLL_MS=1000`)

Source: `raw/nap_full_session.jsonl` (~518 KB).

| Stream | Count | Notes |
| --- | --- | --- |
| `wave` | 1990 | dt med **11 ms (~91 Hz)** — downsample for UI |
| `snr` | 210 | med **-1**; 72% are exactly `-1`; 4% ≤ -230 |
| `hr` / `hrm` | 159 | bpm med **73**, step med **1** (already smooth); conf med **61**, only 21% ≥80 |
| `pull` | 111 | **0** bad CRC; lag med **2.0 s** (max 2.8) |
| `imu` | 86 batches / 5291 rows | \|a\| med 1.01; **1.5%** spikes \|a\|−1\|>0.35 (use `deglitch.js`) |
| `bbi` | 5 | sparse — don’t rely on dense BBI during quiet sleep start |
| `rr` | 2 | rare |
| `hrv` | 0 | absent this window |
| `motion` | 61 | vendor motion flag present |
| `battery` | 3 | ok |

### Pull timing gotcha

Some `pull` rows with `imu: 0`, huge `n` (200–500+), and `lag: null` are **in-progress catch-up emissions** (BandClient when batch >200 packets), not finished verify cycles. For lag stats, filter `imu > 0` and ignore `bad` / null lag.

Finished pulls: interval med **~1.44 s** (= 1 s poll + ~0.4–0.7 s transfer).

`pull_ms` mean is skewed by catch-up rows (p50 **551 ms**, but p90 huge). Use median.

## Noise — what already exists vs what to add

| Layer | Already in repo | Recommendation |
| --- | --- | --- |
| IMU glitches | `app/deglitch.js` | Keep on before `reps.js` |
| Rep axis | 3-sample median + LP in `reps.js` | Good |
| HR | vendor + `Coach.trust` | Display: `BandSignal.smoothHr` (median + hold on poor trust) — new `app/band_signal.js` |
| Wave chart | none | `BandSignal.downsampleWave` (minmax buckets) — wave is ~90 Hz |
| SNR | trust uses ≤ -230 | Treat **-1 as “unknown/neutral”**, not “good”; only strongly negative with sample count = weak |

## Latency — experiment B (`POLL_MS=500`, `FRESH_S=5`)

Android `BandClient` on `ble-reliability` now polls every **500 ms** (was 1000). Expected:

- Pull interval → ~0.9–1.2 s
- Lag med → closer to **1.0–1.5 s** if radio keeps up
- More BLE traffic — watch bad-pull / reconnect rate during nap

Also documented mid-batch flush idea (`BandSignal.midBatchLagSavings`) — emitting IMU every N packets *before* end-of-batch could save hundreds of ms of *perceived* lag without changing poll; not implemented yet (needs careful interaction with CRC/ack rules: **cannot ack early**, but can **display** early).

### Perceived latency (UI, no protocol change)

1. Chart IMU as packets arrive (don’t wait for full batch UI-side if bridge batches).
2. Optimistic “moving” indicator from last \|a\| sd while waiting for next pull.
3. Never promise sub-second band-IMU coaching; copy should say ~1–2 s.

## Action items for UI agents

1. Import `app/band_signal.js` for HR hold + wave downsample (tests: `tests/test_band_signal.js`).
2. Filter pull telemetry: only `imu > 0` for lag dashboards.
3. Don’t block product UX on BBI/HRV density during sleep — HR + SNR + IMU are the reliable trio tonight.
4. Avoid starting a second BLE client.

## Follow-ups during nap (Gatik)

- Measure lag under 500 ms poll; revert if bad-pulls climb.
- Keep gentle soak snapshots committing to this folder.
- Optional: prototype mid-batch IMU emit behind a flag if lag still >1.5 s.

## Measured under POLL_MS=500 (first ~60–90 s)

- Real IMU pulls: **71**
- Lag: med **1.9** · mean **2.03** · max **3.1**
- Pull interval: med **0.98s**

## Mid-pull IMU emit (installed during nap)

BandClient now decodes **CRC-good raw packets as they arrive** and emits `imu` with `partial:true` *before* end-of-batch / ack. Ack rules unchanged.

Measured ~45 s window after install:

- Partial IMU messages: **44** (~**1422** rows)
- Pulls marked `streamed:true`, **0** bad
- Timestamp lag field still med **~2.0 s** (band buffer floor) — but UI receives many small `imu` chunks during each pull instead of one blob at the end → better *perceived* responsiveness

### Tick 2026-12-06 14:06 UTC
```
2026-12-06T14:06:42.474054+00:00
session=/sdcard/Android/data/com.repsinreserve.reserve/files/sessions/session_080435.jsonl size=178429
pulls=41 bad=1 catchup=2 partial_imu=60/1922 hr=47 bbi=0
lag med=2 mean=1.98
last_hr={'k': 'hr', 'ts': 1796566000, 'bpm': 83, 'conf': 65}
```

### Tick 2026-12-06 14:10 UTC


### Tick 2026-12-06 14:11 UTC


### Tick 2026-12-06 14:16 UTC
```
2026-12-06T14:16:44.621955+00:00
snap=nap_20261206T141644Z.jsonl size_bytes=800000
pulls=195 imu0=14 bad=0 catchup=0 streamed=209 partial_imu=290/8342 hr=215 bbi=206
lag med=2 mean=2.06 pull_ms med=501
hr bpm med=62 conf med=99 last={'k': 'hr', 'ts': 1796566601, 'bpm': 59, 'conf': 99}
bbi n=206 last={'k': 'bbi', 'ts': 1796566595.823, 'ms': 678}
imu noise approx std ax/ay/az=None/None/None (last-sample pool n=0)
partial gap med=None (device_ts units)
last_pull={'k': 'pull', 'n': 3, 'ms': 515, 'imu': 36, 'lag': 2, 'catchup': 0, 'streamed': True}
```

### Tick 2026-12-06 14:21 UTC
```
2026-12-06T14:21:49.562475+00:00
snap=nap_20261206T142149Z.jsonl size_bytes=900000
pulls=223 imu0=10 bad=0 catchup=0 streamed=233 partial_imu=333/9320 hr=237 bbi=187
lag med=2 mean=2.09 pull_ms med=497
hr bpm med=56 conf med=99 last={'k': 'hr', 'ts': 1796566907, 'bpm': 56, 'conf': 99}
bbi n=187 last={'k': 'bbi', 'ts': 1796566906.33, 'ms': 1016}
imu sample_shape=[1796566672.6580315, 0.095648, -0.277184, -0.970144]
imu std ax/ay/az=66.9618/0.1203/0.0754 |mag| std=66.9618 n=9320
last_pull={'k': 'pull', 'n': 3, 'ms': 471, 'imu': 36, 'lag': 1.8, 'catchup': 0, 'streamed': True}
```

### Tick 2026-12-06 14:22 UTC — IMU noise (corrected axes)
IMU mid-pull rows are `[ts, ax, ay, az]` (not `[ax,ay,az]`). Prior tick misread timestamp as ax.
```
2026-12-06T14:22:04.393625+00:00
snap=nap_20261206T142149Z.jsonl size_bytes=900000 session_size=3242138 reserve_pid=19434
pulls=223 imu0=10 bad=0 catchup=0 streamed=233 partial_imu=333/9320 hr=237 bbi=187
lag med=2 mean=2.087 pull_ms med=497
hr last={'k': 'hr', 'ts': 1796566907, 'bpm': 56, 'conf': 99}
bbi last={'k': 'bbi', 'ts': 1796566906.33, 'ms': 1016}
imu sample=[ts,ax,ay,az]; resting std ax/ay/az=0.1203/0.0754/0.1197; |mag| med=1.0103268963578076 std=0.1424; approx_hz=49.84
```
Resting-band noise (g): ax/ay/az std above; |mag| near 1g expected while still.

### Tick 2026-12-06 14:26 UTC


### Tick 2026-12-06 14:31 UTC


### Tick 2026-12-06 14:36 UTC


### Tick 2026-12-06 14:41 UTC


### Tick 2026-12-06 14:46 UTC


### Tick 2026-12-06 14:51 UTC


### Tick 2026-12-06 14:56 UTC


### Tick 2026-12-06 15:01 UTC


### Tick 2026-12-06 15:06 UTC


### Tick 2026-12-06 15:11 UTC


### Tick 2026-12-06 15:16 UTC


### Tick 2026-12-06 15:21 UTC


### Tick 2026-12-06 15:26 UTC


### Tick 2026-12-06 15:31 UTC


### Tick 2026-12-06 15:36 UTC


### Tick 2026-12-06 15:41 UTC


### Tick 2026-12-06 15:46 UTC


### Tick 2026-12-06 15:51 UTC


### Tick 2026-12-06 15:56 UTC


### Tick 2026-12-06 16:01 UTC


### Tick 2026-12-06 16:06 UTC


### Tick 2026-12-06 16:11 UTC


### Tick 2026-12-06 16:16 UTC


### Tick 2026-12-06 16:21 UTC


### Tick 2026-12-06 16:26 UTC


### Tick 2026-12-06 16:31 UTC


### Tick 2026-12-06 16:36 UTC


### Tick 2026-12-06 16:41 UTC


### Tick 2026-12-06 16:46 UTC


### Tick 2026-12-06 16:51 UTC


### Tick 2026-12-06 16:56 UTC


### Tick 2026-12-06 17:01 UTC


### Tick 2026-12-06 17:06 UTC


### Tick 2026-12-06 17:11 UTC


### Tick 2026-12-06 17:16 UTC


### Tick 2026-12-06 17:21 UTC


### Tick 2026-12-06 17:26 UTC


### Tick 2026-12-06 17:31 UTC


### Tick 2026-12-06 17:36 UTC


### Tick 2026-12-06 17:41 UTC


### Tick 2026-12-06 17:46 UTC


### Tick 2026-12-06 17:51 UTC


### Tick 2026-12-06 17:56 UTC


### Tick 2026-12-06 18:01 UTC


### Tick 2026-12-06 18:06 UTC


### Tick 2026-12-06 18:11 UTC



## Milestone: ~4h continuous soak (tick #50 window)

As of 2026-12-06 18:17 UTC:

- Single Reserve process/session (session_080435, pid 19434) held BLE continuously for hours; session file ~54MB+
- Typical windows: bad=0, mid-pull IMU streaming ~50 Hz, HR/BBI healthy at rest
- Pull timestamp lag remains ~2.1-2.6 s median (band buffer floor); intermittent >=3 s spikes occur and are not explained by slower local pull_ms
- Competing com.sensorbio.test must stay stopped; phone stay-awake required

### Latest window
```
2026-12-06T18:17:08.904463+00:00
snap=nap_20261206T181653Z.jsonl size_bytes=900000 session_size=54713160 reserve_pid=19434
pulls=239 imu0=19 bad=0 catchup=0 streamed=258 partial_imu=364/9279 hr=261 bbi=262
lag med=2.6 mean=2.667 max=3.7 ge3=40 pull_ms med=496 lag>=3 pull_ms med=500.5
hr bpm med=60 conf med=99 conf<70=0 last={'k': 'hr', 'ts': 1796581011, 'bpm': 60, 'conf': 99}
bbi last={'k': 'bbi', 'ts': 1796581010.483, 'ms': 932}
imu std ax/ay/az=0.061/0.0508/0.1532; |mag| med=1.0044334610435874 std=0.1294; hz~=49.84
last_pull={'k': 'pull', 'n': 4, 'ms': 442, 'imu': 16, 'lag': 3.2, 'catchup': 0, 'streamed': True}
```

### Tick 2026-12-06 18:21 UTC
```
2026-12-06T18:21:50.988427+00:00
snap=nap_20261206T182150Z.jsonl size_bytes=900000 session_size=55736964 reserve_pid=19434
pulls=229 imu0=9 bad=0 catchup=0 streamed=238 partial_imu=310/9862 hr=244 bbi=246
lag med=2.6 mean=2.623 max=4.2 ge3=19 pull_ms med=507 lag>=3 pull_ms med=509
hr bpm med=61.0 conf med=99.0 conf<70=0 last={'k': 'hr', 'ts': 1796581307, 'bpm': 58, 'conf': 99}
bbi last={'k': 'bbi', 'ts': 1796581306.95, 'ms': 917}
imu std ax/ay/az=0.1166/0.0993/0.1093; |mag| med=1.0043983706876471 std=0.153; hz~=50.0
last_pull={'k': 'pull', 'n': 4, 'ms': 502, 'imu': 68, 'lag': 2.6, 'catchup': 0, 'streamed': True}
```

### Tick 2026-12-06 18:26 UTC
```
2026-12-06T18:26:51.143498+00:00
snap=nap_20261206T182651Z.jsonl size_bytes=900000 session_size=56848670 reserve_pid=19434
pulls=230 imu0=13 bad=0 catchup=0 streamed=243 partial_imu=321/9505 hr=245 bbi=234
lag med=2.6 mean=2.615 max=4.3 ge3=25 pull_ms med=493.0 lag>=3 pull_ms med=480
hr bpm med=59 conf med=99 conf<70=7 last={'k': 'hr', 'ts': 1796581608, 'bpm': 63, 'conf': 99}
bbi last={'k': 'bbi', 'ts': 1796581606.788, 'ms': 854}
imu std ax/ay/az=0.1158/0.3802/0.1021; |mag| med=0.999046967944951 std=0.1406; hz~=50.0
last_pull={'k': 'pull', 'n': 4, 'ms': 415, 'imu': 52, 'lag': 2.3, 'catchup': 0, 'streamed': True}
```

### Tick 2026-12-06 18:31 UTC
```
2026-12-06T18:31:51.142137+00:00
snap=nap_20261206T183150Z.jsonl size_bytes=900000 session_size=57941572 reserve_pid=19434
pulls=236 imu0=9 bad=0 catchup=0 streamed=245 partial_imu=345/9304 hr=248 bbi=244
lag med=2.6 mean=2.724 max=4.3 ge3=47 pull_ms med=496.5 lag>=3 pull_ms med=514
hr bpm med=59.0 conf med=99.0 conf<70=0 last={'k': 'hr', 'ts': 1796581908, 'bpm': 62, 'conf': 99}
bbi last={'k': 'bbi', 'ts': 1796581907.795, 'ms': 895}
imu std ax/ay/az=0.1009/0.0671/0.3173; |mag| med=0.9994659366201532 std=0.255; hz~=49.84
last_pull={'k': 'pull', 'n': 3, 'ms': 630, 'imu': 64, 'lag': 2.5, 'catchup': 0, 'streamed': True}
```

### Tick 2026-12-06 18:36 UTC
```
2026-12-06T18:36:51.182673+00:00
snap=nap_20261206T183651Z.jsonl size_bytes=900000 session_size=59033103 reserve_pid=19434
pulls=236 imu0=9 bad=0 catchup=0 streamed=245 partial_imu=317/9441 hr=246 bbi=242
lag med=2.6 mean=2.682 max=4.1 ge3=31 pull_ms med=499.0 lag>=3 pull_ms med=491
hr bpm med=58.0 conf med=99.0 conf<70=0 last={'k': 'hr', 'ts': 1796582207, 'bpm': 60, 'conf': 99}
bbi last={'k': 'bbi', 'ts': 1796582207.116, 'ms': 910}
imu std ax/ay/az=0.1246/0.2053/0.4016; |mag| med=0.9991728199986226 std=0.3335; hz~=50.0
last_pull={'k': 'pull', 'n': 3, 'ms': 413, 'imu': 52, 'lag': 2.9, 'catchup': 0, 'streamed': True}
```

### Tick 2026-12-06 18:41 UTC
```
2026-12-06T18:41:50.930205+00:00
snap=nap_20261206T184150Z.jsonl size_bytes=900000 session_size=60153967 reserve_pid=19434
pulls=223 imu0=15 bad=0 catchup=0 streamed=238 partial_imu=341/9369 hr=241 bbi=243
lag med=2.7 mean=2.687 max=3.8 ge3=33 pull_ms med=498 lag>=3 pull_ms med=480
hr bpm med=63 conf med=99 conf<70=0 last={'k': 'hr', 'ts': 1796582508, 'bpm': 65, 'conf': 98}
bbi last={'k': 'bbi', 'ts': 1796582508.002, 'ms': 782}
imu std ax/ay/az=0.222/0.5414/0.7745; |mag| med=1.0005275860105007 std=0.1327; hz~=50.0
last_pull={'k': 'pull', 'n': 4, 'ms': 495, 'imu': 48, 'lag': 2.4, 'catchup': 0, 'streamed': True}
```

### Tick 2026-12-06 18:46 UTC
```
2026-12-06T18:46:51.410498+00:00
snap=nap_20261206T184651Z.jsonl size_bytes=900000 session_size=61253287 reserve_pid=19434
pulls=228 imu0=14 bad=0 catchup=0 streamed=242 partial_imu=284/9688 hr=245 bbi=235
lag med=2.6 mean=2.679 max=3.5 ge3=22 pull_ms med=501.0 lag>=3 pull_ms med=499.5
hr bpm med=59 conf med=99 conf<70=0 last={'k': 'hr', 'ts': 1796582808, 'bpm': 63, 'conf': 99}
bbi last={'k': 'bbi', 'ts': 1796582807.59, 'ms': 963}
imu std ax/ay/az=0.0956/0.2421/0.1993; |mag| med=1.0005961329687418 std=0.2234; hz~=50.0
last_pull={'k': 'pull', 'n': 4, 'ms': 376, 'imu': 48, 'lag': 2.4, 'catchup': 0, 'streamed': True}
```

### Tick 2026-12-06 18:51 UTC
```
2026-12-06T18:51:51.747479+00:00
snap=nap_20261206T185151Z.jsonl size_bytes=900000 session_size=62333798 reserve_pid=19434
pulls=229 imu0=14 bad=0 catchup=0 streamed=243 partial_imu=353/9366 hr=245 bbi=228
lag med=2.7 mean=2.751 max=4.8 ge3=40 pull_ms med=496 lag>=3 pull_ms med=495.5
hr bpm med=65 conf med=99 conf<70=15 last={'k': 'hr', 'ts': 1796583109, 'bpm': 72, 'conf': 58}
bbi last={'k': 'bbi', 'ts': 1796583109.075, 'ms': 633}
imu std ax/ay/az=0.2912/0.4372/0.8497; |mag| med=1.0019152232399706 std=0.1966; hz~=50.0
last_pull={'k': 'pull', 'n': 4, 'ms': 408, 'imu': 48, 'lag': 2.7, 'catchup': 0, 'streamed': True}
```

### Tick 2026-12-06 18:56 UTC
```
2026-12-06T18:56:52.166675+00:00
snap=nap_20261206T185652Z.jsonl size_bytes=900000 session_size=63493191 reserve_pid=19434
pulls=224 imu0=8 bad=0 catchup=0 streamed=232 partial_imu=304/9180 hr=234 bbi=254
lag med=2.7 mean=2.715 max=3.6 ge3=34 pull_ms med=501.0 lag>=3 pull_ms med=470.5
hr bpm med=73.0 conf med=96.0 conf<70=25 last={'k': 'hr', 'ts': 1796583409, 'bpm': 72, 'conf': 98}
bbi last={'k': 'bbi', 'ts': 1796583408.978, 'ms': 836}
imu std ax/ay/az=0.0734/0.1603/0.2026; |mag| med=1.0023429717217556 std=0.2145; hz~=50.0
last_pull={'k': 'pull', 'n': 4, 'ms': 439, 'imu': 37, 'lag': 2.6, 'catchup': 0, 'streamed': True}
```

### Tick 2026-12-06 19:01 UTC
```
2026-12-06T19:01:53.739218+00:00
snap=nap_20261206T190153Z.jsonl size_bytes=900000 session_size=64609842 reserve_pid=19434
pulls=223 imu0=16 bad=0 catchup=0 streamed=239 partial_imu=319/9119 hr=242 bbi=239
lag med=2.7 mean=2.756 max=4.5 ge3=35 pull_ms med=501 lag>=3 pull_ms med=485
hr bpm med=65.0 conf med=99.0 conf<70=3 last={'k': 'hr', 'ts': 1796583711, 'bpm': 96, 'conf': 67}
bbi last={'k': 'bbi', 'ts': 1796583709.786, 'ms': 665}
imu std ax/ay/az=0.0588/0.2868/0.1575; |mag| med=1.0099567640963647 std=0.2393; hz~=50.0
last_pull={'k': 'pull', 'n': 5, 'ms': 444, 'imu': 32, 'lag': 2.5, 'catchup': 0, 'streamed': True}
```
