import time
class Sensor:
    def __init__(self):
        t = time.monotonic()
        time.sleep(0.2)
        self.waited = round(time.monotonic() - t, 1)
print("init waited", Sensor().waited)
