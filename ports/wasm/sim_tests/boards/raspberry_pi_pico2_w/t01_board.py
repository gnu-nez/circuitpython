# The Pico 2 W as CircuitPython names it: the RP2350A, its pins, the CYW43439's three, and (since CircuitPython 11)
# board.I2C on GP5/GP4 (board.STEMMA_I2C the same), board.SPI on GP18/GP19/GP16 and board.UART on GP0/GP1.
import board, microcontroller, os, sys
print(board.board_id, "|", os.uname().machine, "|", sys.platform)
print("chip pins:", len([p for p in dir(microcontroller.pin) if p.startswith("GPIO")]), "GPIOs,", [p for p in dir(microcontroller.pin) if p.startswith("CYW")])
names = dir(board)
print("has:", all(n in names for n in ("GP0", "GP22", "GP26_A0", "A3", "LED", "SMPS_MODE", "VBUS_SENSE", "VOLTAGE_MONITOR", "STEMMA_I2C")))
print("SPI, UART:", callable(board.SPI), callable(board.UART), "| no GP23-25:", not any(("GP%d" % n) in names for n in (23, 24, 25)))
print("LED is CYW0:", board.LED is microcontroller.pin.CYW0, "| A3 is GPIO29:", board.A3 is microcontroller.pin.GPIO29)
print("board.I2C:", callable(board.I2C), "STEMMA_I2C is I2C:", board.STEMMA_I2C is board.I2C)
