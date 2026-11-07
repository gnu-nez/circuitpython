# Modules the CPX's guides use: the microphone (sound level), HID, MIDI, IR
# pulses, and adafruit_bus_device's submodules.
# (cp.sound_level isn't available with the CPX's frozen library, as on the
# real board, so guides use audiobusio.PDMIn directly.)
import array, math, time, board, audiobusio
mic = audiobusio.PDMIn(board.MICROPHONE_CLOCK, board.MICROPHONE_DATA, sample_rate=16000, bit_depth=16)
samples = array.array("H", [0] * 160)
def level():
    mic.record(samples, len(samples))
    mean = sum(samples) / len(samples)
    return math.sqrt(sum((s - mean) ** 2 for s in samples) / len(samples))
quiet = level()
time.sleep(0.5)            # the scenario turns the sound up at 0.3 s
print("quiet", quiet < 2000, "loud", level() > 10000)
import usb_hid, usb_midi, pulseio
from adafruit_hid.keyboard import Keyboard
from adafruit_hid.keycode import Keycode
Keyboard(usb_hid.devices).send(Keycode.A)
print("hid reports", len(usb_hid._reports) > 0, usb_hid._reports[0][0])
usb_midi.ports[1].write(bytes([0x90, 60, 100]))
usb_midi.ports[1].write(bytes([0x80, 60, 0, 99]), 3)   # a stream: write(buf, size), as adafruit_midi calls it
print("midi", [list(m) for m in usb_midi._sent])
from adafruit_bus_device.i2c_device import I2CDevice
print("bus_device", type(I2CDevice) is type)   # (no class __name__ on a small build, as on the CPX)
pulseio.PulseOut(board.IR_TX, frequency=38000).send(array.array("H", [9000, 4500]))
print("ir", pulseio._sent)
