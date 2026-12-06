#!/usr/bin/env python3
"""
Download Sensor Bio's raw-packet parser (libdevicedataparserjni.so, x86_64) from their public
Android SDK release on GitHub and put it in app/vendor/. We run it inside an emulator (app/sbddp.py),
so it works on macOS, Linux and Windows. We don't redistribute the binary ourselves.

  python scripts/fetch_parser.py
"""
import hashlib, io, os, sys, urllib.request, zipfile

VERSION = "4.3.1"
URL = ("https://raw.githubusercontent.com/GetSensr-io/mobile_sensorbio_sdk_android_binary/main/"
       f"com/sensorbio/sensorbio-sdk/{VERSION}/sensorbio-sdk-{VERSION}.aar")
MEMBER = "jni/x86_64/libdevicedataparserjni.so"
SHA256 = "fdc8b8728e4bc1fecd1c34d21251acc3e857d03362f20f9789edbecb1a17940f"
DEST = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "app", "vendor", "libdevicedataparserjni.so")


def main():
    if os.path.exists(DEST) and hashlib.sha256(open(DEST, "rb").read()).hexdigest() == SHA256:
        print("parser already present:", os.path.normpath(DEST)); return
    print(f"downloading Sensor Bio Android SDK {VERSION} ...")
    aar = urllib.request.urlopen(URL, timeout=60).read()
    so = zipfile.ZipFile(io.BytesIO(aar)).read(MEMBER)
    got = hashlib.sha256(so).hexdigest()
    if got != SHA256:
        sys.exit(f"checksum mismatch ({got}); the SDK release may have changed")
    os.makedirs(os.path.dirname(DEST), exist_ok=True)
    open(DEST, "wb").write(so)
    print("saved", os.path.normpath(DEST))


if __name__ == "__main__":
    main()
