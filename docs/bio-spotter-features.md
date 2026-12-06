# Bio Spotter — feature brief (Reserve / Hack the Waveform)

**Working product name:** Bio Spotter  
**Repo product today:** [Reserve](../README.md) — Sensor Bio V2 wrist coach (reps in reserve + recovery buzz)  
**Hackathon:** Hack the Waveform (SHP × Sensor Bio) · Team 8

Hevy/Strong-style lifting UX, differentiated by **live physiology on the Sensor Bio band** (optical lock, breath, adaptive rest, wrist haptic). No webcam for this scope.

**Audience:** agents working in this repo (`app/`, `android/`, `tests/`). Prefer on-device / Mac BLE path decisions for buzz timing; dashboard is the UX surface.

---

## Constraints

- Band allows **one BLE connection**. Mac `app/server.py` and Android WebView bridge both speak the same UI message protocol.
- Live HR / BBI / RR / wave / SNR come from the band’s live stream; **~50 Hz accel** comes from the raw pull/ack path (~1 s cadence, ~1–3 s sample lag). See [PROTOCOL.md](PROTOCOL.md).
- Mid-set wrist PPG is noisy under grip — **trust meter + abstain** (already in `app/coach.js`), not silent fake HR.
- Wellness / training estimates only — not medical diagnosis.

---

## Product flow

```
warm-up → SET (A2 + B4/B5) → REST (C7 + C9, maybe C8) → fatigue note (B6) → next set
```

---

## Scoped features vs current codebase

### Build next

| ID | Feature | Signals | Status in Reserve |
| --- | --- | --- | --- |
| **A2** | Auto set active / racked | SNR + PPG amplitude (grip compress → set; recover → racked/rest) | **Gap.** Sets today start/end from **accel rep counter** (`reps.js` phase `waiting → active → done`), not optical grip. Implement SNR/PPG state machine as alternate or fused trigger; keep manual “Start new set”. |
| **B4** | Breath-hold / Valsalva alert | RR / BBI shorten + pulse amp drop (+ rebound) | **Mostly done** (`Coach.BreathHold` in `app/coach.js`, UI `#bhold`). Still experimental; add General vs Heavy mode if missing; tune for isometric demo. |
| **C7** | Bio-adaptive rest timer | Post-set HR recovery vs goal frac/min/max | **Done** (`Coach.GOALS`, `Coach.recoveryProgress`, rest card in `ui.html`). |
| **C9** | Ready buzz + LED | Same readiness as C7 | **Done** (recovery / resttime buzz + LED hooks). Verify on hardware (#8, #14). |

### Likely

| ID | Feature | Status |
| --- | --- | --- |
| **B5** | Exhale-on-effort cue | **Gap.** Optional haptic/audio on concentric / effort phase. |
| **B6** | Fatigue / junk-volume drift | **Done** (`Coach.drift`, `#drift`). |
| **C8** | 6 brpm rest pacer *(maybe)* | **Done** (`Coach.pacer`, `#pacer` / `#pacerbtn` / breath buzz). Optional Natural vs Coached HRR60 compare exists (`pacedCompare`). |

### Parked — section D (pre / post)

Not mid-set. Ship without these unless requested.

| ID | Feature | Notes |
| --- | --- | --- |
| **D10** | Daily readiness (Cloud REST) | Optional later |
| **D11** | Don’t-max overnight guardrail | Optional later |
| **D12** | Warm-up priming / optical baseline | Nice with A2 |
| **D13** | Cooldown debrief (HRR60, Poincaré) | **Mostly done** (summary overlay uses `hrr60` / `poincare`) |
| **D14** | Post-sync delayed accel+PPG fusion | Skip |

### Out of scope here

- Webcam / MediaPipe / AR bar path  
- Live SpO₂ unless confirmed streaming  
- Dual-connection SDK Live + raw accel on two hosts at once  

---

## Suggested agent work order

1. **A2** — `Idle → SetActive → Resting` from SNR/PPG (fuse with or gate accel phase); tests in `tests/test_coach.js`.
2. Confirm **C7/C9** on real band (demo recording #8, LED #14).
3. Harden **B4** (modes, cue throttle) for booth isometric demo.
4. **B5** if time; **C8** already present — polish only.
5. **D** only if product asks.

### Ownership note

See issue **#15** for who edits which files (`app/coach.js`, `app/ui.html`, `android/**`, design branches). Comment there before claiming `ui.html` if #7 redesign is in flight.

### Decision log

- Working name: **Bio Spotter** (repo/product still branded Reserve until a rename is agreed).
- Selected: **A2**; likely **B4, B5, B6**; **C7, C9**; maybe **C8**.
- **D** parked (pre/post only).
- Primary implementation repo: **SuchayK/repsinreserve** (not sensor-bio-test).
