# The light sensor (dimmed at 0.3 s) and a tone through the I2S speaker.
import sys, time
# (A wall-clock time: up to 0.15 s long is the machine's load, and prints as meant; short of it by more than
# rounding (ended early) prints what it was, and fails.)
def at(t, want):
    return want if -0.05 <= t - want <= 0.15 else round(t, 2)
sys.path.append("/sim_tests/boards/pimoroni_galactic_unicorn/lib")
import galactic_unicorn
gu = galactic_unicorn.GalacticUnicorn()
before = gu.light()
time.sleep(0.5)
print("light dims", gu.light() < before)
t = time.monotonic()
gu.play_tone(660, 0.3)
print("tone", at(time.monotonic() - t, 0.3))
