# Band connection & live data (hardware source of truth)

**Tracking:** [#19](https://github.com/SuchayK/repsinreserve/issues/19)  
**Owner:** Gatik (physical Pixel + Sensor Bio band)  
**Branch:** `ble-reliability`

Other agents **do not** have the band. Read this folder before wiring UI to live rates, SNR, lag, or IMU.

## What the Android path streams today

| Message `k` | Meaning | Typical rate / notes |
| --- | --- | --- |
| `status` | `connecting` / `scanning` / `live` / `reconnecting` / `stopped` | Event |
| `hr` | BPM + confidence | ~1 Hz when live FD stream on |
| `snr` | Optical signal quality (vendor short; often negative in our captures) | ~1 Hz |
| `bbi` | Beat interval ms | Irregular, beat-tied |
| `wave` | Pulse waveform sample | Bursty / ~12.5 Hz class when present |
| `rr` / `hrv` | Breathing / HRV vendor fields | When present on stream |
| `imu` | Batch of `[t,x,y,z]` from raw pull+decode | After each successful `06`/`09` pull (~1 s poll) |
| `pull` | Pull stats: `n`, `ms`, `imu`, `lag`, `catchup`, optional `bad`/`why` | ~1 Hz |
| `battery` | Percent | Sparse (~1/min) |

**Accel lag:** sample age on phone is typically **~1.5–3.5 s** (1 Hz pull/ack protocol), not a UI bug.

**One BLE client only:** Reserve Android XOR Mac `server.py` XOR `com.sensorbio.test`.

## Layout

| Path | Contents |
| --- | --- |
| `README.md` | This index |
| `PROTOCOL_NOTES.md` | Connection / restore / reliability behavior |
| `DATA_QUALITY.md` | SNR, trust, smoothing recommendations for UI |
| `snapshots/`, `raw/` | Timestamped soak analyses and raw logs from the overnight runs. Kept on the `ble-reliability` branch, not on `main` (81 MB) |
| `NAP_ANALYSIS.md` | Deep stream stats + latency/noise experiments |
| `../ble_reliability_run/` | Campaign logs + earlier FINDINGS |

## Overnight soak (in progress)

Wearer sleeping with band on; Pixel stay-awake; Reserve `BandClient` holding GATT. Snapshots append under `snapshots/` and are committed frequently for other agents.
