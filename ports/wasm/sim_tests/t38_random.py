# os.urandom() gives random bytes, as on a board with a hardware random source.  Review
# finding R7: the source was /dev/urandom, which no host has, so it raised NotImplementedError
# on every board (and random started from the same seed at every power-on: that half is
# checked with two boards in sim_tests/repl/test_repl_input.mjs).
import os
import random

a, b = os.urandom(8), os.urandom(8)
print("os.urandom(8):", len(a), "bytes, two calls differ:", a != b, "and not all zero:", any(a))
big = os.urandom(1000)
print("os.urandom(1000):", len(big), "bytes,", "varied" if len(set(big)) > 200 else "not varied")
print("random:", 0 <= random.randint(0, 9) <= 9, len(set(random.getrandbits(30) for i in range(20))) > 10)
