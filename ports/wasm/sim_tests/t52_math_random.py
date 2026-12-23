# math and random are CircuitPython's own modules (shared-bindings/math, random), as on a board: math has
# none of MicroPython's factorial, isclose, inf, nan or tau.  This runs on the generic build, which has, as
# CircuitPython's Unix build that its own tests expect, the functions behind MICROPY_PY_MATH_SPECIAL_FUNCTIONS
# (acosh ... tanh, dist, erf, erfc, expm1, gamma, lgamma, log10: boards/wasm_browser/mpconfigboard.h); no hardware board
# here has them ("May not be available on some boards", their docs; off in every real configuration: the fidelity
# gate).  random's numbers for a seed are CircuitPython's (its yasmarang and its randint), and it seeds itself on first
# use (os.urandom).
import math
import random

print("math:", " ".join(sorted(n for n in dir(math) if not n.startswith("__"))))
print("random:", " ".join(sorted(n for n in dir(random) if not n.startswith("__"))))
random.seed(42)
print("seed 42:", [random.randint(1, 100) for _ in range(5)], random.choice("abcdef"), random.getrandbits(8))
# (the special functions aren't on these boards: their absence, as a program finds it)
print("special:", hasattr(math, "dist"), hasattr(math, "acosh"), hasattr(math, "erf"), hasattr(math, "gamma"))
