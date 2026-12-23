# The CircuitPlayground library (frozen, as on the real board): every input
# before and after the board is handled at 0.3 s.
import time
from adafruit_circuitplayground import cp
def show():
    x, y, z = cp.acceleration
    print("A", cp.button_a, "B", cp.button_b, "switch", cp.switch, "touch A3", cp.touch_A3, "A1", cp.touch_A1,
          "temp", round(cp.temperature), "light high", cp.light > 200, "z", round(z, 1), "y", round(y, 1))
show()
time.sleep(0.6)
show()
