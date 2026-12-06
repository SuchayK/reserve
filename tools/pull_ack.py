#!/usr/bin/env python3
"""
Pull the band's raw packets, save them, verify them, and only then acknowledge (clear) that batch.
Mirrors the Sensor Bio SDK's SB_RawSyncController flow:

  0x06        getAllRawPackets        -> packets on f4 (0x0E ...), then an end-of-batch packet (0x0F ...)
  0x09 0x01   getAllRawPacketsAck     sent ONLY after the whole batch is on disk and every packet
                                       passes CRC with contiguous sequence numbers. Clears that batch.
  0x08        getRawPacketCount        read before and after for comparison

If anything fails verification, nothing is acknowledged and the band keeps all its data.
Never sent: 0xFA (settings), ship mode, reset, airplane, manufacturing, anything on the OTA service.
"""
import argparse, asyncio, json, os, time, zlib
from bleak import BleakClient

BASE = "140bb753-9845-4c0e-b61a-e6bae41712f"
MAIN, DATA, STRM, RAW = BASE + "1", BASE + "2", BASE + "3", BASE + "4"
NAMES = {MAIN: "main", DATA: "data", STRM: "strm", RAW: "raw"}


def crc_ok(b):
    return len(b) > 4 and zlib.crc32(b[:-4]).to_bytes(4, "little") == b[-4:]


async def main(a):
    out = open(a.out, "w")
    st = {"last_rx": time.time(), "batch": [], "complete": None, "replies": []}

    def handler(uuid):
        def h(_, data: bytearray):
            b = bytes(data); n = NAMES[uuid]; st["last_rx"] = time.time()
            out.write(json.dumps({"t": time.time(), "uuid": uuid, "name": n, "hex": b.hex(), "crc_ok": crc_ok(b)}) + "\n")
            if n == "raw":
                if b[:1] == b"\x0f":
                    st["complete"] = b
                else:
                    st["batch"].append(b)
            elif n == "main":
                st["replies"].append(b); print(f"  <- main {b.hex()}")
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
        await send("getRawPacketCount(before)", bytes([0x08]))

        for batch_no in range(1, a.max_batches + 1):
            st["batch"], st["complete"] = [], None
            print(f"\n=== batch {batch_no}: pulling (nothing is deleted yet) ===")
            st["last_rx"] = time.time()
            await send("getAllRawPackets", bytes([0x06]), wait=0.5)
            t1 = time.time()
            while st["complete"] is None and time.time() - st["last_rx"] < a.idle and time.time() - t1 < a.pull_max:
                await asyncio.sleep(2)
                print(f"   {time.time() - t1:5.0f}s  packets: {len(st['batch'])}")
            out.flush(); os.fsync(out.fileno())

            pk = st["batch"]
            seqs = [int.from_bytes(p[1:3], "little") for p in pk]
            problems = []
            if st["complete"] is None: problems.append("no end-of-batch packet")
            elif not crc_ok(st["complete"]): problems.append("end-of-batch packet failed CRC")
            if any(p[:1] != b"\x0e" for p in pk): problems.append("unexpected packet type")
            bad = sum(not crc_ok(p) for p in pk)
            if bad: problems.append(f"{bad} packets failed CRC")
            if seqs and seqs != list(range(seqs[0], seqs[0] + len(seqs))): problems.append("sequence gap")
            print(f"batch {batch_no}: {len(pk)} packets, seq {seqs[:1]}..{seqs[-1:]}, end packet "
                  f"{st['complete'].hex() if st['complete'] else None}")
            if problems:
                print("NOT acknowledging, band keeps its data:", "; ".join(problems))
                break
            if not pk:
                print("batch is empty, nothing to acknowledge")
                break
            print(f"saved and verified -> acknowledging batch {batch_no}")
            await send("getAllRawPacketsAck(ACK)", bytes([0x09, 0x01]), wait=3)
            await send("getRawPacketCount(after ack)", bytes([0x08]))
            if len(pk) < a.small:
                print("queue is now small, done")
                break

    out.close()
    print(f"\nsaved {a.out}")


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--address", required=True)
    p.add_argument("--pull-max", type=float, default=900)
    p.add_argument("--idle", type=float, default=20)
    p.add_argument("--max-batches", type=int, default=3)
    p.add_argument("--small", type=int, default=500, help="stop once a batch has fewer packets than this")
    p.add_argument("--out", default="pull_ack.jsonl")
    asyncio.run(main(p.parse_args()))
