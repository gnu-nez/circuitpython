# The galactic_unicorn library (lib/), unchanged from the one for the real
# board: pixels in the corners and the middle, full brightness, then button A.
import sys, time
sys.path.append("/sim_tests/boards/pimoroni_galactic_unicorn/lib")
import galactic_unicorn
gu = galactic_unicorn.GalacticUnicorn(brightness=1.0)
gu.set_pixel(0, 0, 255, 0, 0)
gu.set_pixel(52, 0, 0, 255, 0)
gu.set_pixel(26, 5, 255, 255, 255)
gu.set_pixel(52, 10, 0, 0, 255)
gu.set_pixel(10, 10, 128, 0, 0)
print("A before", gu.is_pressed(gu.SWITCH_A))
time.sleep(0.5)
print("A after", gu.is_pressed(gu.SWITCH_A))
