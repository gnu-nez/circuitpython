# The status bar on the screen, as CircuitPython's own writes it (supervisor/shared/status_bar.c): the web workflow's
# part first ("Wi-Fi: off" without settings.toml: the PyPortal's firmware has the web workflow, over its AirLift), the
# file running, then the version, a space between each (the snake first has no glyph in the terminal font).  The
# port's own status bar wrote "code.py | <version>", whatever ran, and only as the VM started, so a display a program
# made itself never had a status line.
import os
import displayio
import terminalio

text_of = {}
for c in range(32, 127):
    glyph = terminalio.FONT.get_glyph(c)
    if glyph:
        text_of[glyph.tile_index] = chr(c)
bar = displayio.CIRCUITPYTHON_TERMINAL[-1]
text = "".join(text_of.get(bar[x, 0], "?") for x in range(bar.width)).rstrip()
# (Run here, the program's path is long: the title doesn't fit, so it's cut and ends "..", as status_bar.c cuts it.)
full = "Wi-Fi: off /" + __file__ + " " + os.uname().release
want = full if len(full) <= bar.width else full[: bar.width - 2] + ".."
print("Wi-Fi first:", text.startswith("Wi-Fi: off "), "| the bar, cut to fit:", text == want)
