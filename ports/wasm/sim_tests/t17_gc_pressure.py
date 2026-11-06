# Collect on (nearly) every allocation: anything the GC can't see gets freed.
import gc
gc.threshold(1)
x = []
for i in range(2000):
    x.append([i, str(i)])
print("ok", len(x), x[-1])
gc.threshold(-1)
