# A rotary encoder wired to A2/A3 (as the NeoPixel Crystal Chandelier guide
# does), turned 3 detents clockwise 0.2 s after "sampling" and 5 back at 0.5 s
# (each turn at once, so the position jumps, as it would on a board read every
# 5 ms).
import time, board, rotaryio
enc = rotaryio.IncrementalEncoder(board.A2, board.A3)
seen = [enc.position]
print("sampling")                 # the test's turns are timed from here
t = time.monotonic()
while time.monotonic() - t < 1.0:
    p = enc.position
    if p != seen[-1]:
        seen.append(p)
    time.sleep(0.005)
print("positions", seen)
