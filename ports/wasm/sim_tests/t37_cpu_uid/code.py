# microcontroller.cpu.uid is 16 bytes on the generic build (chips/generic: as SAMD), the same at every read, and
# the UID that boot_out.txt gives.  Review finding R6: only the first byte was set; the other 15 were whatever the C
# stack held, so they changed with what had run before.  Its value is the board's stable ID (common-hal/microcontroller/
# Processor.c: FNV-1a of the board id, here mpconfigboard.h's "wasm_wasi": 423F2899...8439, computed apart and equal).
import binascii
import json
import microcontroller

seen = set()


def note():
    seen.add(bytes(microcontroller.cpu.uid))


note()
sorted(range(50), key=lambda v: -v)
note()
"%s %r %.3f" % ("a", [1, 2.5, "x"], 3.14159)
note()
json.loads(json.dumps({"a": [1, 2, {"b": 3.5}]}))
note()
uids = sorted(binascii.hexlify(u).decode().upper() for u in seen)
print("lengths", sorted(set(len(u) for u in seen)), "values", len(uids))
print("uid", uids[0])
with open("/boot_out.txt") as f:
    boot = [line.strip() for line in f if line.startswith("UID:")]
print("boot_out.txt", boot, boot == ["UID:" + uids[0]])
