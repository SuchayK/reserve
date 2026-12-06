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
