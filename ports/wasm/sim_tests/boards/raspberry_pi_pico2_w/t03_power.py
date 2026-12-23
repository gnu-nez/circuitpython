# On USB: VBUS_SENSE high, VSYS about 4.75 V (VOLTAGE_MONITOR reads VSYS/3).  The test unplugs
# USB part-way (a 3.7 V battery on VSYS): VBUS_SENSE low, VSYS 3.7 V.
import board, digitalio, analogio, time
vbus = digitalio.DigitalInOut(board.VBUS_SENSE)
vsys = analogio.AnalogIn(board.VOLTAGE_MONITOR)
volts = lambda: round(vsys.value / 65535 * 3.3 * 3, 2)
print("USB:", vbus.value, volts(), "V")
time.sleep(0.8)
print("battery:", vbus.value, volts(), "V")
