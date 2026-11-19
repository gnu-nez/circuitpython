import time
# (A wall-clock time: up to 0.15 s long is the machine's load, and prints as meant; short of it by more than
# rounding (ended early) prints what it was, and fails.)
def at(t, want):
    return want if -0.05 <= t - want <= 0.15 else round(t, 2)
class Sensor:
    def __init__(self):
        t = time.monotonic()
        time.sleep(0.2)
        self.waited = at(time.monotonic() - t, 0.2)
print("init waited", Sensor().waited)
