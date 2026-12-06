#!/usr/bin/env python3
"""
Live-stream test for the Sensor Bio (Sensr 2.0) band, using commands from the official
SDK (sensrBTSDK 7.1.130, DeviceCommandType / ppgAlgorithmConfiguration):

  f1 sensrMain  commands in / responses out     commands are bare bytes: opcode + payload
  f2 sensrData  sync data packets
  f3 sensrStrm  live stream                      band messages end in CRC32 (zlib, little-endian)
  f4 sensrRaw   raw packets (PPG / IMU / ECG)

Only read-only queries and start/stop of the manual stream are sent.
Never sent here: 0x11 ship mode, 0xFF reset, 0xF4 airplane, 0xF7 manufacturing, OTA service.

Usage: python manual_stream_test.py --address <ADDR> [--seconds 60]
"""
import argparse, asyncio, json, time, zlib
from bleak import BleakClient

BASE = "140bb753-9845-4c0e-b61a-e6bae41712f"
MAIN, DATA, STRM, RAW = BASE + "1", BASE + "2", BASE + "3", BASE + "4"
HRM = "00002a37-0000-1000-8000-00805f9b34fb"
PLX = "00002a5f-0000-1000-8000-00805f9b34fb"
NAMES = {MAIN: "main", DATA: "data", STRM: "strm", RAW: "raw", HRM: "std_hr", PLX: "std_spo2"}

# ppgAlgorithmConfiguration.getCommandByte bits
HR, HRV, RR, SPO2, ECG, CONTINUOUS = 0x01, 0x02, 0x04, 0x08, 0x20, 0x80
SAFE = {
    "getRawLoggingStatus": bytes([0xF5]),
    "getWornOverrideStatus": bytes([0xF6]),
    "getDeviceCapabilities": bytes([0x29]),
    "getSensorStatus": bytes([0xEE]),
    "startManual": bytes([0xFD, HR | HRV | RR | SPO2 | CONTINUOUS]),
    "stopManual": bytes([0xFE]),
}


def crc_ok(b):
    return len(b) > 4 and zlib.crc32(b[:-4]).to_bytes(4, "little") == b[-4:]


async def main(a):
    out = open(a.out, "w")
    counts = {}

    def handler(uuid):
        def h(_, data: bytearray):
            b = bytes(data); n = NAMES.get(uuid, uuid)
            counts[n] = counts.get(n, 0) + 1
            out.write(json.dumps({"t": time.time(), "uuid": uuid, "name": n, "hex": b.hex(), "crc_ok": crc_ok(b)}) + "\n")
            if counts[n] <= 3 or n == "main":
                print(f"  <- {n:8s} {b.hex()}  crc_ok={crc_ok(b)}")
        return h

    async with BleakClient(a.address, timeout=20) as c:
        print("connected")
        for u in (MAIN, DATA, STRM, RAW, HRM, PLX):
            try:
                await c.start_notify(u, handler(u))
            except Exception as e:
                print(f"subscribe failed {NAMES[u]}: {e}")

        async def send(name):
            b = SAFE[name]
            out.write(json.dumps({"t": time.time(), "uuid": MAIN, "write": b.hex(), "cmd": name}) + "\n")
            print(f"-> {name} {b.hex()}")
            await c.write_gatt_char(MAIN, b, response=True)
            await asyncio.sleep(1.5)

        for q in ("getRawLoggingStatus", "getWornOverrideStatus", "getDeviceCapabilities", "getSensorStatus"):
            await send(q)
        await send("startManual")
        t0 = time.time()
        while time.time() - t0 < a.seconds:
            await asyncio.sleep(5)
            el = time.time() - t0
            cue = "keep still" if el < a.seconds / 2 else "move: wave wrist, make fists"
            print(f"[{el:4.0f}s] {cue} | " + " ".join(f"{k}:{v}" for k, v in counts.items()))
            out.flush()
        await send("stopManual")
        await asyncio.sleep(2)
    out.close()
    print(f"saved {a.out}")


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--address", required=True)
    p.add_argument("--seconds", type=float, default=60)
    p.add_argument("--out", default="manual.jsonl")
    asyncio.run(main(p.parse_args()))
