# The CPX's pins as on a real one (CircuitPython's ports/atmel-samd): microcontroller.pin hasn't the USB pins PA24
# and PA25 (the board's IGNORE_PIN_PA24/25); the SPI flash's (PA16 MISO, PA20 MOSI, PA21 SCK, PB22 CS) are kept in use
# by the supervisor, also after a reset; PA30 (SWD, with no debugger attached) and PA02 are free.
import microcontroller, digitalio
def claim(n):
    try:
        digitalio.DigitalInOut(getattr(microcontroller.pin, n)).deinit()
        return "free"
    except ValueError as e:
        return str(e)
print("USB pins listed:", hasattr(microcontroller.pin, "PA24"), hasattr(microcontroller.pin, "PA25"))
print("in use:", [claim(n) for n in ("PA16", "PA20", "PA21", "PB22")])
print("free:", [claim(n) for n in ("PA30", "PA02")])
print("again:", claim("PA16"))
