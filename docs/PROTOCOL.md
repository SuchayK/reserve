# Sensor Bio band: Bluetooth protocol notes

What we worked out to get **live accelerometer data** off the Sensor Bio band (Sensr 2.0, firmware 2.2.2) on a laptop.
The official mobile SDK exposes live heart rate, HRV, breathing and pulse, but no live motion stream, so we mapped the band's
own raw-data sync and decoded it ourselves. Sensor Bio gave us permission to do this for the hackathon.

## GATT layout

| Service / characteristic | UUID | Use |
|---|---|---|
| Heart Rate (standard) | `0x180D` / `0x2A37` notify | bpm + RR intervals (1/1024 s) |
| Battery (standard) | `0x180F` / `0x2A19` | percent |
| Pulse Oximeter (standard) | `0x1822` / `0x2A5F` | SpO2 field present but NaN on this firmware |
| Vendor service | `140bb753-9845-4c0e-b61a-e6bae41712f0` | |
| `…f1` main | write + notify | commands and replies |
| `…f2` data | notify | processed-data sync |
| `…f3` stream | notify | live algorithm stream |
| `…f4` raw | notify | raw sensor packets (accel / PPG) |
| Ambiq OTA | `00002760-08c2-11e1-9073-0e8ac72e1001` | firmware update: **never touched** by any of our tools |

## Framing

* Band → host vendor messages end in a **CRC-32** (zlib polynomial) of everything before it, little-endian.
* Host → band commands are bare bytes: `opcode, payload…` (no CRC).
* Replies on `f1`: `00, opcode, status (01 = ok), data…, crc32`.

## Commands we use (opcodes from the SDK's `DeviceCommandType`)

| Bytes | Meaning |
|---|---|
| `FD <algos>` / `FE` | start / stop the live algorithm stream. `algos` bits: hr `01`, hrv `02`, rr `04`, spo2 `08`, ecg `20`, continuous `80`. We send `FD 8F`. |
| `F5` / `FA <flags>` | get / set raw logging. Flags: enable `01`, ppg `02`, accel `04`, gyro `08`, ecg `10`. We set `07` while live and restore the band's original value on exit. |
| `08` | raw packet count |
| `06` | send all stored raw packets (arrive on `f4`, then an end-of-batch packet) |
| `09 01` | acknowledge the batch just received (the band frees it). `09 00` rejects it. We only acknowledge after the batch is saved to disk and every packet passed CRC with contiguous sequence numbers, the same flow as the SDK's `SB_RawSyncController`. |
| `14 <type> <seconds> <intensity>` | haptic motor. type `00` = on, `01` = pulse. |

Commands we deliberately never send: ship mode `11`, reset `FF`, airplane mode `F4`, manufacturing test `F7`.

## Live stream (`f3`)

`0C, type, len, payload, crc32`, where `len` = payload length + 2.

| type | payload | example |
|---|---|---|
| 0 heart rate | `u32 ts (s), u16 bpm, u16 confidence %` | `0c 00 0a c53a156b 4000 5900 …` → 64 bpm, 89 % |
| 1 HRV | `u32 ts, u16` | |
| 2 breathing | `u32 ts, u16 breaths/min` | `… 0c00 …` → 12 |
| 3 beat interval | `u64 ts (ms), u16 ms, 00` | `… 3e03 …` → 830 ms |
| 4 PPG SNR | `u32 ts, i16` | |
| 5 pulse wave | `u64 ts (ms), f32, 00` at 12.5 Hz | |
| 6 motion state | `u8` | |
| 7 PPG state, 8 heartbeat counters | | |
