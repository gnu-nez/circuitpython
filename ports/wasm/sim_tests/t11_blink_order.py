import time
# (A wall-clock time: up to 0.15 s long is the machine's load, and prints as meant; short of it by more than
# rounding (ended early) prints what it was, and fails.)
def at(t, want):
    return want if -0.05 <= t - want <= 0.15 else round(t, 2)
log = []
start = time.monotonic()
want = [0.0, 0.3, 0.6, 0.9]       # (literals: 0.6 * 1 + 0.3 is 0.8999999999999999)
for i in range(2):
    log.append(("on", at(time.monotonic() - start, want[2 * i])))
    time.sleep(0.3)
    log.append(("off", at(time.monotonic() - start, want[2 * i + 1])))
    time.sleep(0.3)
print(log)
