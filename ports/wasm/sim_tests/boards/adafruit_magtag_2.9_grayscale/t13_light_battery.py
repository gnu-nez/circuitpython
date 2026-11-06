# The light sensor and the battery monitor (1:2 divider); both change at 0.25 s.
import time, board, analogio
light = analogio.AnalogIn(board.LIGHT)
bat = analogio.AnalogIn(board.VOLTAGE_MONITOR)
def report():
    volts = bat.value / 65535 * bat.reference_voltage * 2
    print("light", round(light.value / 65535, 2), "battery", round(volts, 2))
report()
time.sleep(0.5)
report()
