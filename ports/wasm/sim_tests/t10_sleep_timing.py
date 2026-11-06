import time
t0 = time.monotonic()
time.sleep(0.2)
t1 = time.monotonic()
print("slept", round(t1 - t0, 1))
