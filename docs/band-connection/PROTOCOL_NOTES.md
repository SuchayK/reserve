# Protocol & connection notes (Android Reserve)

## Link lifecycle

1. Scan or direct-connect last address (`prefs.direct`).
2. GATT connect (LE), discover, MTU ~247, connection priority high.
3. CCCD notify on vendor `f1`/`f3`/`f4` (+ standard HRM if present).
4. Read/save original raw-logging flags (`F5`) once → `prefs.orig`.
5. `FD 8F` live physiology; `FA` enable+accel raw logging.
6. Loop: optional haptic/LED commands **between** pulls → `06` getAllRawPackets → verify CRC/seq → `09 01` ack → decode IMU.
7. On clean stop: `FE` + restore `FA` to `orig`.

## Reliability hardenings (`ble-reliability`)

- Exponential reconnect backoff (3s … 30s).
- ≥5 consecutive bad pulls → throw, clear `direct`, rescan next time.
- GATT status ≠ success (incl. 133) → clear `direct`.
- Bonded-device fallback when not direct-connecting.
- `MainActivity.onStop` does **not** tear down BLE unless finishing; `onDestroy` still stop+restore.

## Operational rules for other agents

- Do not start a second client overnight.
- Signature-mismatched debug APKs need uninstall before reinstall.
- Keep `com.sensorbio.test` force-stopped while Reserve soaks.
