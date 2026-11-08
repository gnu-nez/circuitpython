# The light sensor (dimmed at 0.3 s) and a tone through the I2S speaker.
import sys, time
sys.path.append("/sim_tests/boards/pimoroni_galactic_unicorn/lib")
import galactic_unicorn
gu = galactic_unicorn.GalacticUnicorn()
before = gu.light()
time.sleep(0.5)
print("light dims", gu.light() < before)
t = time.monotonic()
gu.play_tone(660, 0.3)
print("tone", round(time.monotonic() - t, 1))
