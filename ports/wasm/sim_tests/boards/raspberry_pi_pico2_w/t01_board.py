# The Pico 2 W as CircuitPython names it: the RP2350A, its pins, the CYW43439's three, board.STEMMA_I2C
# on GP5/GP4, and no board.I2C, board.SPI or board.UART (the real board defines none of them).
import board, microcontroller, os, sys
print(board.board_id, "|", os.uname().machine, "|", sys.platform)
print("chip pins:", len([p for p in dir(microcontroller.pin) if p.startswith("GPIO")]), "GPIOs,", [p for p in dir(microcontroller.pin) if p.startswith("CYW")])
names = dir(board)
print("has:", all(n in names for n in ("GP0", "GP22", "GP26_A0", "A3", "LED", "SMPS_MODE", "VBUS_SENSE", "VOLTAGE_MONITOR", "STEMMA_I2C")))
print("no SPI, no UART:", "SPI" not in names, "UART" not in names, "| no GP23-25:", not any(("GP%d" % n) in names for n in (23, 24, 25)))
print("LED is CYW0:", board.LED is microcontroller.pin.CYW0, "| A3 is GPIO29:", board.A3 is microcontroller.pin.GPIO29)
print("no board.I2C:", not hasattr(board, "I2C"), "STEMMA_I2C:", callable(board.STEMMA_I2C))
