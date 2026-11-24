# math and random are CircuitPython's own modules (shared-bindings/math, random), as on a board: math has
# none of MicroPython's factorial, isclose, inf, nan or tau, and here, as on every board simulated, none of the
# functions behind MICROPY_PY_MATH_SPECIAL_FUNCTIONS (acosh ... tanh, dist, erf, erfc, expm1, gamma, lgamma: "May not
# be available on some boards", its docs; off in every real configuration here, tools/real_mpconfig.py; this list
# once had them, from the port's old extra-features ROM level); random's numbers for a seed are
# CircuitPython's (its yasmarang and its randint), and it seeds itself on first use (os.urandom).
import math
import random

print("math:", " ".join(sorted(n for n in dir(math) if not n.startswith("__"))))
print("random:", " ".join(sorted(n for n in dir(random) if not n.startswith("__"))))
random.seed(42)
print("seed 42:", [random.randint(1, 100) for _ in range(5)], random.choice("abcdef"), random.getrandbits(8))
# (the special functions aren't on these boards: their absence, as a program finds it)
print("special:", hasattr(math, "dist"), hasattr(math, "acosh"), hasattr(math, "erf"), hasattr(math, "gamma"))
