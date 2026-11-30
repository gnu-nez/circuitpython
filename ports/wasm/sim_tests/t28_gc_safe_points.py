# Garbage collection at safe points (gccollect.c): at frame starts, and in a
# gc.collect() called straight from Python; elsewhere the heap grows.  Live
# data must survive every collection, and garbage must really be collected.
import gc
keep = []
used = []
for r in range(30):
    junk = [str(i) * 3 for i in range(2000)]      # garbage, across frames
    keep.append(("r%d" % r, [r] * 10))
    gc.collect()                                  # straight from Python: at once
    used.append(gc.mem_alloc())
    assert keep[-1][1][0] == r and keep[0][0] == "r0"
print("rounds", len(keep), keep[-1][0], sum(k[1][0] for k in keep))
# The garbage is collected: what's in use stays flat from round to round.
print("flat", used[-1] < used[4] + 20000)

def key(x):
    gc.collect()                                  # called from C (sorted): left for the next safe point
    return -x
print("sorted", sorted(list(range(50)), key=key)[:3])

big = list(map(lambda i: [i] * 50, range(1000)))  # allocating from C, no safe point: the heap grows
# (1,000 lists, about 216 KB live: within the generic boards' pool, the Pico 2 W's 420 KB; 3,000, about 650 KB, more than a
# board has, passed only by the memory model's overflow while a collection waits, and the GC stress build raised MemoryError.)
print("map", len(big), big[-1][0], len(big[-1]))
big = None

d = {}
for i in range(3000):
    d[str(i)] = [i, str(i)]
    if i % 100 == 0:
        gc.collect()
print("dict", len(d), d["2999"], sum(v[0] for v in d.values()))
d = None
