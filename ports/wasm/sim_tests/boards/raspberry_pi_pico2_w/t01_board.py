# The Pico 2 W as CircuitPython names it: the RP2350A, its pins, the CYW43439's three, board.I2C
# (and STEMMA_I2C, the same bus) on GP5/GP4, and no board.SPI or board.UART.
import board, microcontroller, os, sys
print(board.board_id, "|", os.uname().machine, "|", sys.platform)
print("chip pins:", len([p for p in dir(microcontroller.pin) if p.startswith("GPIO")]), "GPIOs,", [p for p in dir(microcontroller.pin) if p.startswith("CYW")])
names = dir(board)
print("has:", all(n in names for n in ("GP0", "GP22", "GP26_A0", "A3", "LED", "SMPS_MODE", "VBUS_SENSE", "VOLTAGE_MONITOR", "I2C", "STEMMA_I2C")))
print("no SPI, no UART:", "SPI" not in names, "UART" not in names, "| no GP23-25:", not any(("GP%d" % n) in names for n in (23, 24, 25)))
print("LED is CYW0:", board.LED is microcontroller.pin.CYW0, "| A3 is GPIO29:", board.A3 is microcontroller.pin.GPIO29)
print("I2C is STEMMA_I2C:", board.I2C() is board.STEMMA_I2C())
