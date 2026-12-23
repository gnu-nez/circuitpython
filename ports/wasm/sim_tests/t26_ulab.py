# ulab (CircuitPython's numpy-like module, extmod/ulab) on full builds:
# arrays and arithmetic, statistics, an FFT's peak, linear algebra.
from ulab import numpy as np
a = np.array([1, 2, 3, 4], dtype=np.float)
print("array", a * 2 + 1, np.sum(a), np.mean(a))
print("std", round(float(np.std(a)), 3), "max", np.max(a), "argmax", np.argmax(a))
x = np.linspace(0, 2 * np.pi, 64, endpoint=False)
re, im = np.fft.fft(np.sin(4 * x))
mag = np.sqrt(re * re + im * im)
print("fft peak bin", int(np.argmax(mag[:32])))
m = np.array([[2, 0], [0, 4]])
print("inv", np.linalg.inv(m), "dot", np.dot(m, np.array([1, 1])))
print("version", len(np.__name__) > 0)
