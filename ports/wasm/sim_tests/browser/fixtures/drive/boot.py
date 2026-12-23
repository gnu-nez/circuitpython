# Who may write CIRCUITPY: CircuitPython lets only one side at a time, your
# computer (over USB) or the code on the board.  This decides, once, at power-on
# or reset (saving files doesn't run it again):
#   TIMER MODE  timer.toml is on the drive and A isn't held: the timer can save
#               CONFIG changes; your computer sees the drive read-only.
#   EDIT MODE   A (the left button) held while it starts, or no timer.toml: your
#               computer can change files; CONFIG changes last until restart.
# code.py's top and README.md explain more (and what to do if you're stuck).
import os

import board
import digitalio
import storage

a = digitalio.DigitalInOut(board.SW_A)
a.switch_to_input(pull=digitalio.Pull.UP)
a_held = not a.value              # A reads low while pressed
a.deinit()
try:
    os.stat("/timer.toml")
    have_settings = True
except OSError:
    have_settings = False

if have_settings and not a_held:
    storage.remount("/", readonly=False)          # the timer may write; the computer may not
    print("Timer mode: the timer can save its settings; the computer sees the drive read-only")
else:
    print("Edit mode (%s): the computer can write the drive"
          % ("A was held" if a_held else "no timer.toml"))
