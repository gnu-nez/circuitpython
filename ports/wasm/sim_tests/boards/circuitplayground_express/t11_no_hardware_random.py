# The SAMD21 has no hardware random source: os.urandom() raises, as on the real board, and
# random still works (and isn't the same at every boot: sim_tests/t38_random).
import os
import random

try:
    os.urandom(4)
    print("os.urandom gave bytes")
except NotImplementedError as e:
    print("os.urandom:", repr(e))
print("random:", 0 <= random.randint(0, 9) <= 9, len(set(random.getrandbits(30) for i in range(20))) > 10)
