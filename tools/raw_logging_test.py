#!/usr/bin/env python3
"""
Raw accelerometer/PPG pull test for the Sensr 2.0 band (commands from sensrBTSDK 7.1.130).

  0xF5            getRawLoggingStatus   reply byte[3]: bit0 enable, bit1 ppg, bit2 accel, bit3 gyro, bit4 ecg
  0xFA <flags>    setRawLoggingStatus   same bit layout
  0x08            getRawPacketCount
  0x06            getAllRawPackets      raw packets arrive on f4 (sensrRaw)
  0xFD/0xFE       start/stop manual PPG stream

Never sent: 0x09 getAllRawPacketsAcknowledge (would delete packets from the band),
0x11 ship mode, 0xFF reset, 0xF4 airplane, 0xF7 manufacturing, the OTA service.
The band's original raw-logging setting is restored at the end, even on error.
"""
import argparse, asyncio, json, time, zlib
from bleak import BleakClient

BASE = "140bb753-9845-4c0e-b61a-e6bae41712f"
MAIN, DATA, STRM, RAW = BASE + "1", BASE + "2", BASE + "3", BASE + "4"
NAMES = {MAIN: "main", DATA: "data", STRM: "strm", RAW: "raw"}
ENABLE, PPG, ACCEL = 0x01, 0x02, 0x04


def crc_ok(b):
    return len(b) > 4 and zlib.crc32(b[:-4]).to_bytes(4, "little") == b[-4:]


async def main(a):
    out = open(a.out, "w")
    counts, last_rx, replies = {}, {"t": time.time()}, []

    def handler(uuid):
        def h(_, data: bytearray):
            b = bytes(data); n = NAMES[uuid]
            counts[n] = counts.get(n, 0) + 1; last_rx["t"] = time.time()
            out.write(json.dumps({"t": time.time(), "uuid": uuid, "name": n, "hex": b.hex(), "crc_ok": crc_ok(b)}) + "\n")
            if n == "main":
                replies.append(b); print(f"  <- main {b.hex()}")
        return h

    async with BleakClient(a.address, timeout=20) as c:
        print("connected")
        for u in (MAIN, DATA, STRM, RAW):
            await c.start_notify(u, handler(u))

        async def send(name, b, wait=1.5):
            out.write(json.dumps({"t": time.time(), "uuid": MAIN, "write": b.hex(), "cmd": name}) + "\n")
            print(f"-> {name} {b.hex()}")
            await c.write_gatt_char(MAIN, b, response=True)
            await asyncio.sleep(wait)

        await send("getRawLoggingStatus", bytes([0xF5]))
        orig = next((r[3] for r in reversed(replies) if len(r) > 3 and r[1] == 0xF5), 0x00)
        print(f"original raw-logging flags: {orig:#04x}")
        try:
            await send("getRawPacketCount(before)", bytes([0x08]))
            await send("setRawLoggingStatus(enable+ppg+accel)", bytes([0xFA, ENABLE | PPG | ACCEL]))
            await send("getRawLoggingStatus(check)", bytes([0xF5]))
            await send("startManual", bytes([0xFD, 0x8F]))
            t0 = time.time()
            while time.time() - t0 < a.record:
                el = time.time() - t0
                cue = ("HOLD STILL, arm resting" if el < 10 else
                       "REPS: raise your forearm up and lower it, like a slow curl" if el < 30 else
                       "REPS FAST: quick up-down curls")
                print(f"[{el:4.0f}s] {cue}")
                await asyncio.sleep(5)
            await send("stopManual", bytes([0xFE]))
            await send("getRawPacketCount(after)", bytes([0x08]))
            print("pulling raw packets (no acknowledge, nothing is deleted)...")
            last_rx["t"] = time.time()
            await send("getAllRawPackets", bytes([0x06]), wait=0.5)
            t1 = time.time()
            while time.time() - t1 < a.pull_max and time.time() - last_rx["t"] < 10:
                await asyncio.sleep(2)
                print(f"   raw:{counts.get('raw', 0)} data:{counts.get('data', 0)} strm:{counts.get('strm', 0)}")
        finally:
            await send(f"setRawLoggingStatus(restore {orig:#04x})", bytes([0xFA, orig]))
            await send("getRawLoggingStatus(confirm)", bytes([0xF5]))
    out.close()
    print(f"saved {a.out}; counts {counts}")


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--address", required=True)
    p.add_argument("--record", type=float, default=45)
    p.add_argument("--pull-max", type=float, default=120)
    p.add_argument("--out", default="raw.jsonl")
    asyncio.run(main(p.parse_args()))
