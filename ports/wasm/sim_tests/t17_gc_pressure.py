# Collect on every iteration while allocating: anything the GC can't see gets freed.  (This used
# gc.threshold(1), a collection inside nearly every allocation; a board's gc has no threshold(), and the
# port's doesn't now either, so the collections are explicit: FUTURE-WORK has a test build with it.)
import gc
x = []
for i in range(2000):
    x.append([i, str(i)])
    gc.collect()
print("ok", len(x), x[-1])
