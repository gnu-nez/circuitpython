# Text in terminalio's font: "Hi" at x 1, y -1 (the font's top row is blank,
# so capitals fit the 11 rows), then its width; the lit LEDs are counted.
import sys
sys.path.append("/sim_tests/boards/pimoroni_galactic_unicorn/lib")
import galactic_unicorn
gu = galactic_unicorn.GalacticUnicorn(brightness=1.0)
end = gu.text("Hi", 1, -1, (0, 255, 0))
print("text ends at", end, "width", gu.text_width("Hi"))
