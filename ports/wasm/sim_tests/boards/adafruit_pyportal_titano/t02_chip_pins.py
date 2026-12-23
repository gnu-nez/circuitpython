# The PyPortal Titano's pins as on a real one (CircuitPython's ports/atmel-samd): microcontroller.pin hasn't the USB pins
# PA24 and PA25 (IGNORE_PIN_PA24/25); the QSPI flash's (PA08-PA11, PB10, PB11, given to the QSPI peripheral) are in
# use, also after a reset; PA30 (SWD, no debugger attached) and PB22 are free.
import microcontroller, digitalio
def claim(n):
    try:
        digitalio.DigitalInOut(getattr(microcontroller.pin, n)).deinit()
        return "free"
    except ValueError as e:
        return str(e)
print("USB pins listed:", hasattr(microcontroller.pin, "PA24"), hasattr(microcontroller.pin, "PA25"))
print("in use:", [claim(n) for n in ("PA08", "PA09", "PA10", "PA11", "PB10", "PB11")])
print("free:", [claim(n) for n in ("PA30", "PB22")])
print("again:", claim("PA08"))
