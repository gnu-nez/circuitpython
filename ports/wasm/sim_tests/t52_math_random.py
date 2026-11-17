# math and random are CircuitPython's own modules (shared-bindings/math, random), as on a board: math has
# dist and not MicroPython's factorial, isclose, inf, nan or tau; random's numbers for a seed are
# CircuitPython's (its yasmarang and its randint), and it seeds itself on first use (os.urandom).
import math
import random

print("math:", " ".join(sorted(n for n in dir(math) if not n.startswith("__"))))
print("random:", " ".join(sorted(n for n in dir(random) if not n.startswith("__"))))
random.seed(42)
print("seed 42:", [random.randint(1, 100) for _ in range(5)], random.choice("abcdef"), random.getrandbits(8))
print("dist:", math.dist((0, 0), (3, 4)), math.dist((1, 2), (4, 6)))
try:  # CircuitPython's dist takes 2-D points only (CPython's, any number of dimensions)
    math.dist((1, 2, 3), (4, 6, 3))
except ValueError as e:
    print("3-D:", e)
