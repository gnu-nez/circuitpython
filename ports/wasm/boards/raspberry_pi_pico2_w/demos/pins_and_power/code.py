# Pins and power on a Pico 2 W: VBUS_SENSE (is USB plugged in?), VSYS (the supply: VOLTAGE_MONITOR
# reads it divided by 3) and A0 (GP26), while the LED blinks.  Change the power on the board's
# card (USB, or a battery on VSYS) and watch the readings follow.
import time
import analogio
import board
import digitalio

vbus = digitalio.DigitalInOut(board.VBUS_SENSE)
vsys = analogio.AnalogIn(board.VOLTAGE_MONITOR)
a0 = analogio.AnalogIn(board.A0)
led = digitalio.DigitalInOut(board.LED)
led.direction = digitalio.Direction.OUTPUT

def volts(pin, scale=1):
    return pin.value / 65535 * pin.reference_voltage * scale

while True:
    led.value = not led.value
    source = "USB" if vbus.value else "battery"
    print(f"{source:7}  VSYS {volts(vsys, 3):.2f} V   A0 {volts(a0):.2f} V")
    time.sleep(1)
