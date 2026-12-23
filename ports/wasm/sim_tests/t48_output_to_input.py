# A pin that stops being an output, as on a board (review finding R44): the devices on it are told
# the MCU no longer drives it (an LED goes dark), and it reads what a device on it drives, else
# its pull, else (no pull, nothing driving it) the level it last had: a pin keeps its charge for a
# while, which touchio's check for a pull-down resistor relies on.  The touch pad reads as before
# (19 and 79 reads a sample, the model's counts).  The devices file
# (t48_output_to_input.devices.mjs): an LED on D8, a device holding D9 high (an interrupt line,
# driven once, before the program), a touch pad on D10, nothing on D11.
import time
import board
import digitalio
import touchio
from digitalio import Direction, Pull


def mark(what):
    print(what)
    time.sleep(0.05)  # a frame goes by: the devices file looks at the LED then


led = digitalio.DigitalInOut(board.D8)
led.switch_to_output(True)
mark("D8 driven high")
led.direction = Direction.INPUT
mark("D8 an input: %s" % led.value)
led.pull = Pull.DOWN
print("pull-down:", led.value)
led.pull = Pull.UP
print("pull-up:", led.value)
led.pull = None
print("no pull:", led.value)

line = digitalio.DigitalInOut(board.D9)
print("D9, which a device holds high:", line.value)
line.switch_to_output(False)
line.switch_to_input()
print("driven low, then an input:", line.value)
line.pull = Pull.DOWN
print("with a pull-down:", line.value)

pad = touchio.TouchIn(board.D10)
print("pad:", pad.value, pad.raw_value)
mark("touch the pad")
print("pad touched:", pad.value, pad.raw_value)

try:
    touchio.TouchIn(board.D11)
except ValueError as e:
    print("D11:", e)
