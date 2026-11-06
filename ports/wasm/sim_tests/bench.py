# Compute-only benchmark.  Run inside map() so the work is called from C:
# the VM never pauses there, so the timing excludes frame scheduling.
import time

def fib(n):
    return n if n < 2 else fib(n - 1) + fib(n - 2)

def loops(n):
    s = 0
    for i in range(n):
        s = (s + i * 3) & 0xFFFFFF
    return s

def strings(n):
    out = []
    for i in range(n):
        out.append("%d:%s" % (i, str(i * i)))
    return len(",".join(out))

def floats(n):
    x = 0.0
    for i in range(1, n):
        x += 1.0 / i
    return x

def objects(n):
    d = {}
    for i in range(n):
        d[i % 500] = [i, (i, i + 1), {"k": i}]
    return len(d)

def run(case):
    name, fn, arg = case
    best = None
    for _ in range(3):
        t = time.monotonic_ns()
        fn(arg)
        dt = (time.monotonic_ns() - t) // 1000000
        best = dt if best is None or dt < best else best
    return (name, best)

cases = [("fib(22)", fib, 22), ("loops(300k)", loops, 300000), ("strings(2k)", strings, 2000),
         ("floats(200k)", floats, 200000), ("objects(20k)", objects, 20000)]
for name, ms in map(run, cases):
    print("%-14s %5d ms" % (name, ms))
