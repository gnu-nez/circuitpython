# hashlib as a real Pico 2 W has it: CircuitPython's own (new("sha256" or "sha1"), update, digest,
# digest_size; no sha256() constructor, no md5), the digests as CPython's.
import hashlib
print(sorted(n for n in dir(hashlib) if not n.startswith("__")))
h = hashlib.new("sha256", b"hello ")
h.update(b"world")
print(h.digest_size, h.digest().hex())
print(hashlib.new("sha1", b"abc").digest().hex())
try:
    hashlib.new("md5")
except ValueError as e:
    print("md5:", e)
