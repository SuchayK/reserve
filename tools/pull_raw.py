#!/usr/bin/env python3
"""
Pull-only: download the Sensr band's stored raw packets (accel + PPG) without changing any setting.

  0xF5  getRawLoggingStatus (read only, printed for reference)
  0x08  getRawPacketCount
  0x06  getAllRawPackets   -> packets arrive on f4 (sensrRaw)

Never sent: 0x09 acknowledge (would delete packets from the band), 0xFA, ship mode, reset,
airplane, manufacturing, or anything on the OTA service. The file is flushed every few
seconds, so a partial pull is still usable if you stop it with Ctrl-C.
"""
import argparse, asyncio, json, time, zlib
from bleak import BleakClient

BASE = "140bb753-9845-4c0e-b61a-e6bae41712f"
MAIN, DATA, STRM, RAW = BASE + "1", BASE + "2", BASE + "3", BASE + "4"
NAMES = {MAIN: "main", DATA: "data", STRM: "strm", RAW: "raw"}


def crc_ok(b):
    return len(b) > 4 and zlib.crc32(b[:-4]).to_bytes(4, "little") == b[-4:]


async def main(a):
    out = open(a.out, "w")
    counts, last_rx = {}, {"t": time.time()}

    def handler(uuid):
        def h(_, data: bytearray):
            b = bytes(data); n = NAMES[uuid]
            counts[n] = counts.get(n, 0) + 1; last_rx["t"] = time.time()
            out.write(json.dumps({"t": time.time(), "uuid": uuid, "name": n, "hex": b.hex(), "crc_ok": crc_ok(b)}) + "\n")
            if n == "main":
                print(f"  <- main {b.hex()}")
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
        await send("getRawPacketCount", bytes([0x08]))
        print("pulling raw packets (no acknowledge, nothing is deleted)...")
        last_rx["t"] = time.time()
        await send("getAllRawPackets", bytes([0x06]), wait=0.5)
        t1 = time.time()
        while time.time() - t1 < a.pull_max and time.time() - last_rx["t"] < a.idle:
            await asyncio.sleep(5)
            out.flush()
            r = counts.get("raw", 0)
            print(f"   {time.time() - t1:5.0f}s  raw packets: {r}  (~{r / max(time.time() - t1, 1):.0f}/s)")
    out.close()
    print(f"saved {a.out}; counts {counts}")


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--address", required=True)
    p.add_argument("--pull-max", type=float, default=900)
    p.add_argument("--idle", type=float, default=15)
    p.add_argument("--out", default="pull.jsonl")
    asyncio.run(main(p.parse_args()))
