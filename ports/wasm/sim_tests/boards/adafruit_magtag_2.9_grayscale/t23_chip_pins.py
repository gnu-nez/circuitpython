# The ESP32-S2's pins, as on a real MagTag (CircuitPython's ports/espressif: peripherals/esp32s2/pins.c and
# common-hal/microcontroller/Pin.c's pin_mask_reset_forbidden): microcontroller.pin has GPIO0-21 and GPIO26-46 (the
# chip has no GPIO22-25); USB (GPIO19, 20), the PSRAM's chip select (GPIO26) and the flash (GPIO27-32) are kept in use,
# so claiming one raises "... in use", and they stay so when the pins are reset (a released DigitalInOut, the end of a
# run); the console UART's GPIO43 is free (the release firmware has no console).
import microcontroller, digitalio
names = [n for n in dir(microcontroller.pin) if n.startswith("GPIO")]
print("names", len(names), "no 22-25:", not any(hasattr(microcontroller.pin, "GPIO%d" % n) for n in (22, 23, 24, 25)))
def claim(n):
    try:
        digitalio.DigitalInOut(getattr(microcontroller.pin, "GPIO%d" % n)).deinit()
        return "free"
    except ValueError as e:
        return str(e)
print("in use:", [claim(n) for n in (19, 20, 26, 27, 32)])
print("free:", [claim(n) for n in (18, 21, 33, 43)])
print("again:", claim(19), claim(27))
