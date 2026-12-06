# Reserve: a band-powered workout tracker

**Hack the Waveform (SHP × Sensor Bio) · Team 8: Suchay Kommisetty, Toyeshh Medikonda, Gatik Goyal**

**Reserve** is a workout tracker in the same class as Strong or Hevy: pick today's split, log each exercise's sets with
weight and reps, and watch your progress over time, saved only on your device. The Sensor Bio band on your wrist adds
what a typed log can't see. It counts reps from live wrist motion, estimates how many reps you have left (*reps in
reserve*), **buzzes the band at the number you picked** so you can rack the weight without looking, times your recovery
from your heart rate, and flags unsafe patterns such as an untrustworthy optical heart rate or fatigue drift.

![Reserve dashboard](docs/dashboard.png)

## Live demo

**https://reserve-waveform.vercel.app** replays a recorded set in the browser, with no band or server needed.

## What it does

* **Logs the workout:** today's split, exercises, weight × reps per set, reps left and rest, with sets and volume
  charted over past sessions. Stored in the browser on your device.
* **Counts reps live** from the band's accelerometer (50 Hz, ~1 s behind real time).
* **Estimates reps left** from how much your reps slow down versus your first reps (velocity loss, the same idea behind
  velocity-based training), shown as rep-by-rep speed bars that go green → amber → red.
* **Buzzes your wrist** through the band's haptic motor when the estimate reaches your target (0–3 reps left).
* **Recovery coach:** after a set it tracks how much of your heart-rate rise is gone and buzzes when you're ready.
* **Live physiology** alongside: heart rate and signal confidence, beat-to-beat intervals, HRV (RMSSD), breathing rate,
  the optical pulse waveform, and a 3-minute heart-rate trace.
* **Set history** with reps, estimated reps left, peak heart rate and rest time.
* **AI coach** (opt-in): reads each set against your earlier ones and suggests the next move, with every number checked
  against your data and an offline fallback.

## The hard part: live motion data

Sensor Bio's SDK streams heart rate, HRV, breathing and pulse live, but motion only comes back as stored raw data synced
later. With Sensor Bio's permission we mapped the band's Bluetooth protocol and built a live path (details in
[docs/PROTOCOL.md](docs/PROTOCOL.md)):

1. Turn on the band's raw accelerometer logging.
2. Once a second, ask the band for its stored raw packets, save them, verify every CRC and sequence number, then
   acknowledge the batch so the band's queue stays near empty.
3. Decode the packets with **Sensor Bio's own parser library**, taken from their public Android SDK and run inside the
   Unicorn CPU emulator, so the exact vendor decoder works on a Mac. Output matches the native library row for row.
4. Drop the rare decoding glitch (one axis jumping by several g while the wrist is at rest) before counting reps.

```mermaid
flowchart LR
  band["Sensor Bio band"] -- "BLE live stream: HR, beats, breathing, pulse" --> server
  band -- "BLE raw sync every 1 s: accel + PPG" --> server
  server["app/server.py<br/>bleak + verify + ack"] -- "raw packets" --> emu["app/sbddp.py<br/>vendor parser in Unicorn"]
  emu -- "accel samples" --> server
  server -- "WebSocket" --> ui["app/ui.html<br/>dashboard + rep counter (reps.js)"]
  ui -- "buzz command" --> server -- "haptic 0x14" --> band
```

## Biometric and SDK data used

| Signal | Source | Used for |
|---|---|---|
| 3-axis acceleration, 50 Hz | raw sync, vendor parser | rep detection, rep speed, reps in reserve |
| Heart rate + confidence | live stream (SDK algorithm) | effort during the set, recovery between sets |
| Beat-to-beat intervals | live stream | HRV (RMSSD), heartbeat animation |
| Breathing rate | live stream | breathing tile |
| Pulse waveform | live stream (12.5 Hz) | pulse chart |
| Haptic motor | SDK command `0x14` | target and recovery buzzes |

## Run it

Needs Python 3.9+, a Bluetooth Mac/PC, and the band charged. Turn off Bluetooth on any phone paired to the band
(it accepts one connection at a time).

```bash
python -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/python scripts/fetch_parser.py                 # downloads Sensor Bio's parser from their public SDK
.venv/bin/python tools/ble_capture.py scan               # find the band's address
.venv/bin/python app/server.py --address <ADDRESS>       # opens http://localhost:8000/ui.html
```

Press **Ctrl-C** to stop: it stops the live stream and restores the band's original logging setting.
If the band drops, the server reconnects on its own.

**No band? / demo backup:** replay a real recorded set through the same dashboard (labelled "replay"):

```bash
.venv/bin/python app/server.py --replay app/sessions/demo_curls.jsonl
```

Every live run is recorded to `app/sessions/` and can be replayed the same way.

## How reps in reserve is estimated

1. Project the acceleration onto the arm's main axis of motion (PCA over the last 4 s), remove the slow baseline, smooth.
2. A rep is one swing up through a threshold and back down (hysteresis, ≥ 0.8 g peak-to-peak, ≥ 0.6 s apart).
3. A set starts after 3 evenly spaced reps and ends after 7 s without one, so random arm movement doesn't count.
4. Rep speed = swing size ÷ rep time, smoothed with a 3-rep median. Slowdown versus the first reps maps to reps left:
   under 10 % → 4+, 20 % → 3, 30 % → 2, 40 % → 1, more → 0.

On our recorded test set (7 slow + ~17 fast curls) it finds one set of 22 reps; on a live set where the reps visibly
slowed it counts 10 of ~10–11 reps and reads ~0 left; and fidgeting or a still wrist counts nothing. This is a training estimate, not a medical measurement.

## Tests

```bash
node tests/test_reps.js          # rep counter on a real recorded set
python tests/test_protocol.py    # stream parsing, CRC, haptic bytes, emulated decoder vs. native output
```

## Repo layout

```
app/        server.py (BLE + WebSocket), sbddp.py (vendor parser in an emulator), ui.html, reps.js, sessions/
tools/      the reverse-engineering tools: scanner/GATT dump, decode search, stream and raw-sync tests
scripts/    fetch_parser.py
docs/       PROTOCOL.md, dashboard.png
tests/      tests + a recorded curl set
```

## Safety

Our tools never touch the firmware-update (OTA) service and never send ship-mode, reset, airplane or manufacturing
commands. Raw batches are acknowledged only after they are saved and verified, and the band's raw-logging setting is
restored on exit.

## Acknowledgements

Sensor Bio for the band, the SDK and permission to dig into the protocol; Silicon Hills Project for hosting.
