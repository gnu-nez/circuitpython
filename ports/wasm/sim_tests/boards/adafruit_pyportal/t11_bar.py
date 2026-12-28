# The status bar on the screen, as CircuitPython's own writes it (supervisor/shared/status_bar.c): the file running,
# then the version, a space between (the snake first has no glyph in the terminal font).  The port's own status bar
# wrote "code.py | <version>", whatever ran, and only as the VM started, so a display a program made itself never
# had a status line.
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
name, _, version = text.partition(" ")
# (run here, the program's path is long: the version is cut to its first characters and "..", as on a board)
print("file:", name.split("/")[-1], "| the version, cut to fit:", version.endswith("..") and os.uname().release.startswith(version[:-2]))
