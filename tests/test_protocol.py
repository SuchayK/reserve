"""python -m pytest tests/  (or python tests/test_protocol.py)"""
import json, os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "app"))
from server import parse_stream, parse_hrm, crc_ok, buzz_bytes  # noqa: E402


def test_stream_packets():
    hr = parse_stream(bytes.fromhex("0c000ac53a156b40005900ae717287"))
    assert hr == {"k": "hr", "ts": 0x6B153AC5, "bpm": 64, "conf": 89}
    assert parse_stream(bytes.fromhex("0c0208c739156b0c003b96db5e"))["v"] == 12           # breaths / min
    assert parse_stream(bytes.fromhex("0c030da88eed4aa20100003e030057d5cd06"))["ms"] == 830  # beat interval
    assert parse_stream(bytes.fromhex("0c000ac53a156b40005900ae717288")) is None           # bad CRC


def test_crc_and_buzz():
    assert crc_ok(bytes.fromhex("0f00000000000000c5cd02bc"))                              # end-of-batch packet
    assert buzz_bytes({"pattern": "pulse", "seconds": 2}) == bytes([0x14, 1, 2, 100])
    assert parse_hrm(bytes([0x10, 72, 0x00, 0x04]))["rr"] == [1000]


def test_decoder_matches_native():
    vendor = os.path.join(HERE, "..", "app", "vendor", "libdevicedataparserjni.so")
    if not os.path.exists(vendor):
        print("skip decoder test: run scripts/fetch_parser.py"); return
    from sbddp import Decoder
    d = Decoder(vendor)
    imu = []
    for line in open(os.path.join(HERE, "data", "raw_packets.jsonl")):
        imu += [r for t, r in d.feed(bytes.fromhex(json.loads(line)["hex"])) if t == 1]
    # first rows produced by the vendor's native library on the same packets
    assert imu[:3] == ["1796542222144000000,-0.270352,-0.40016,-0.894016",
                       "1796542222164000000,-0.28304,-0.35624,-0.877424",
                       "1796542222184000000,-0.24790399999999999,-0.389424,-1.008208"], imu[:3]


if __name__ == "__main__":
    test_stream_packets(); test_crc_and_buzz(); test_decoder_matches_native(); print("ok")
