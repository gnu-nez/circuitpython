# The Pico 2 as CircuitPython names it: the RP2350A and its pins (no Wi-Fi chip, so no CYW pins: GP23-25 are the
# board's own SMPS_MODE, VBUS_SENSE and LED), and (since CircuitPython 11) board.I2C on GP5/GP4 (board.STEMMA_I2C
# the same), board.SPI on GP18/GP19/GP16 and board.UART on GP0/GP1.
import board, microcontroller, os, sys
print(board.board_id, "|", os.uname().machine, "|", sys.platform)
print("chip pins:", len([p for p in dir(microcontroller.pin) if p.startswith("GPIO")]), "GPIOs,", [p for p in dir(microcontroller.pin) if p.startswith("CYW")])
names = dir(board)
print("has:", all(n in names for n in ("GP0", "GP22", "GP23", "GP24", "GP25", "GP26_A0", "A3", "LED", "SMPS_MODE", "VBUS_SENSE", "VOLTAGE_MONITOR", "STEMMA_I2C")))
print("SPI, UART:", callable(board.SPI), callable(board.UART))
pin = microcontroller.pin
print("LED is GPIO25:", board.LED is pin.GPIO25 and board.GP25 is pin.GPIO25, "| SMPS_MODE GPIO23:", board.SMPS_MODE is pin.GPIO23,
      "| VBUS_SENSE GPIO24:", board.VBUS_SENSE is pin.GPIO24, "| A3 is GPIO29:", board.A3 is pin.GPIO29)
print("board.I2C:", callable(board.I2C), "STEMMA_I2C is I2C:", board.STEMMA_I2C is board.I2C)
