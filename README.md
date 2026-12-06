# Reserve: a band-powered workout tracker

**Hack the Waveform (SHP × Sensor Bio) · Team 8: Suchay Kommisetty, Toyeshh Medikonda, Gatik Goyal**

**Reserve** is a workout tracker in the same class as Strong or Hevy: pick today's split, log each exercise's sets with
weight and reps, and watch your progress over time, saved only on your device. The Sensor Bio band on your wrist adds
what a typed log can't see. It counts reps from live wrist motion, estimates how many reps you have left (*reps in
reserve*), **buzzes the band at the number you picked** so you can rack the weight without looking, times your recovery
from your heart rate, and flags unsafe patterns such as an untrustworthy optical heart rate or fatigue drift.

![Reserve landing page](docs/img/landing.jpg)

## Live demo

* **https://reserve-waveform.vercel.app** is the landing page.
* **https://reserve-waveform.vercel.app/demo** is the dashboard. It replays a recorded Team 8 curl set in the browser, with no
  band, server or sign-in needed. Press **Take the 60-second tour** for an eight-step walkthrough.

## Screenshots

![The dashboard replaying a recorded set](docs/img/dashboard.jpg)

| Reps-in-reserve gauge | AI coach after a set |
|---|---|
| ![Reps-in-reserve gauge](docs/img/gauge.jpg) | ![AI coach card](docs/img/coach.jpg) |

![Today's workout: exercise blocks with set rows and a progress chart](docs/img/workout-log.jpg)

![Landing page: how the band adds to the log](docs/img/landing-bento.jpg)

## What it does

* **Logs the workout:** pick today's split, add exercises from a picker (bench press, squat, deadlift, curl, overhead
  press, row, pull-up, or your own), and log each set as a row with weight and reps, last session's numbers alongside
  and a check to mark it done. Sets the band counts land in the next empty row with their reps left and rest. Sets,
  reps and volume are charted over past sessions, and everything stays in the browser on your device.
* **Counts reps live** from the band's accelerometer (50 Hz, ~1 s behind real time).
* **Estimates reps left** from how much your reps slow down versus your first reps (velocity loss, the same idea behind
  velocity-based training), shown as rep-by-rep speed bars that go green → amber → red.
* **Buzzes your wrist** through the band's haptic motor when the estimate reaches your target (0–3 reps left).
* **Recovery coach:** after a set it tracks how much of your heart-rate rise is gone and buzzes when you're ready.
* **Live physiology** alongside: heart rate and signal confidence, beat-to-beat intervals, HRV (RMSSD), breathing rate,
  the optical pulse waveform, and a 3-minute heart-rate trace.
* **Goal modes** (strength, muscle, endurance) set how recovered you should be before the next set.
* **Band light and voice:** the band's LED and recorded spoken cues ("rack it", "ready for the next set") back up the buzz.
* **Safety checks:** a heart-rate trust meter that greys out unreliable optical readings, fatigue drift across sets
  (30% fewer reps or twice the recovery time versus set 1), and an experimental breath-hold check while the wrist is still.
* **Between sets:** a breathing pacer next to the live beat-interval chart.
* **Workout summary:** per-set table, heart-rate recovery in the first minute (HRR60) and a Poincaré view of beat intervals.
* **Set history** with reps, estimated reps left, peak heart rate and rest time.
* **AI coach** (opt-in): Groq runs `gpt-oss-120b` on each set next to your earlier ones and suggests the next move,
  such as a new buzz target you can apply with one tap. Every number in the answer is checked against your data,
  there's no medical wording, and nothing leaves your device until you turn it on. If Groq is slow or rate-limited,
  the replay uses answers the model already gave for the demo sets, then an offline coach.
* **Voice:** turn it on and it calls out each rep, your reps left and "rack it" (recorded clips, so it works offline).
* **Share card:** draws a share image of the set with reps, reps left, slowdown and peak heart rate.
* **Judge tour:** an eight-step walkthrough of the dashboard, one sentence per feature.
* **Android app:** the same dashboard on the phone, talking to the band directly, so no laptop is needed at the gym.

## The hard part: live motion data

Sensor Bio's SDK streams heart rate, HRV, breathing and pulse live, but motion only comes back as stored raw data synced
later. With Sensor Bio's permission we mapped the band's Bluetooth protocol and built a live path (details in
[docs/PROTOCOL.md](docs/PROTOCOL.md)):

1. Turn on the band's raw accelerometer logging.
2. Once a second, ask the band for its stored raw packets, save them, verify every CRC and sequence number, then
   acknowledge the batch so the band's queue stays near empty.
3. Decode the packets with **Sensor Bio's own parser library** from their public Android SDK. On a laptop it runs inside
   the Unicorn CPU emulator, so the exact vendor decoder works on a Mac (output matches the native library row for row);
   the Android app calls the same library natively.
4. Drop the rare decoding glitch (one axis jumping by several g while the wrist is at rest) before counting reps.

```mermaid
flowchart LR
  band["Sensor Bio band"] -- "BLE live stream: HR, beats, breathing, pulse" --> server
  band -- "BLE raw sync every 1 s: accelerometer" --> server
  server["app/server.py (laptop)<br/>or BandClient.kt (Android)<br/>verify + ack"] -- "raw packets" --> dec["Sensor Bio parser<br/>Unicorn on laptop, native on Android"]
  dec -- "accel samples" --> server
  server -- "WebSocket / WebView bridge" --> ui["app/ui.html<br/>dashboard + rep counter (reps.js)"]
  ui -- "buzz / LED command" --> server -- "haptic 0x14, LED 0x10" --> band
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
| LED | SDK command `0x10` | band light at the target and when recovered |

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

## Android app

The app in `android/` (Kotlin, Android 10+) ports the laptop server to the phone: `BandClient.kt` runs the same Bluetooth
sequence and verify-then-acknowledge raw sync, Sensor Bio's parser is extracted from their public SDK AAR at build time
(not committed), and the dashboard runs unchanged in a WebView, with Android text-to-speech for the spoken cues.
**Demo** mode plays the bundled recording when no band is around.

<img src="docs/img/phone.jpg" alt="Reserve on a phone-sized screen" width="320">

```bash
cd android && ./gradlew installDebug     # JDK 17 + Android SDK; phone connected with USB debugging on
```

Only one device can be connected to the band at a time, so stop the laptop server before using the app.

## Web demo

`python3 scripts/build_site.py` builds the replay-only site into `site/`; deploy it with `vercel deploy --prod` from
`site/`. The opt-in AI coach (`api/coach.js`) needs `GROQ_API_KEY` set in the Vercel project.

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
for t in tests/test_*.js; do node "$t"; done   # rep counter, safety checks, workout log, coach, summary, ...
python tests/test_protocol.py                  # stream parsing, CRC, haptic bytes, emulated decoder vs. native output
```

## Repo layout

```
app/        server.py (BLE + WebSocket), sbddp.py (vendor parser in an emulator), ui.html + its modules
            (reps.js, deglitch.js, coach, workout log, safety cards), landing.html, assets/, sessions/
android/    Android app: BandClient.kt (BLE), DeviceDecoder.kt (Sensor Bio parser), MainActivity.kt (WebView), Replayer.kt
api/        coach.js, the AI coach function for the web demo
tools/      the reverse-engineering tools: scanner/GATT dump, decode search, stream and raw-sync tests
scripts/    fetch_parser.py, build_site.py, swap_demo.py, check_session.js
docs/       PROTOCOL.md, band-connection notes, img/ (README screenshots)
tests/      tests + recorded data
```

## Safety

Our tools never touch the firmware-update (OTA) service and never send ship-mode, reset, airplane or manufacturing
commands. Raw batches are acknowledged only after they are saved and verified, and the band's raw-logging setting is
restored on exit.

## Acknowledgements

Sensor Bio for the band, the SDK and permission to dig into the protocol; Silicon Hills Project for hosting.
