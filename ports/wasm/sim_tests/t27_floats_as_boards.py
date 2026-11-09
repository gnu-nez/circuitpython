# The generic board's floats are the boards' (DECISIONS.md Q4): single
# precision, kept in the object word (MICROPY_OBJ_REPR_C), as on every
# 32-bit CircuitPython board.
import math
print(0.1 + 0.2, 1 / 3, math.pi)
print(float(16777217), float("1e39"))
s = 0.0
for i in range(10):
    s += 0.1
print("ten 0.1s", s == 1.0)
t = 86400.0 * 3
print("3 days + 1 ms", t + 0.001 - t)
