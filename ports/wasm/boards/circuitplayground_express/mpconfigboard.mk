# Adafruit Circuit Playground Express (SAMD21G18A), simulated.
# Like the real board (ports/atmel-samd/boards/circuitplayground_express):
# no displayio, so the standard variant.
ifneq ($(VARIANT),standard)
$(error The Circuit Playground Express has no display (no displayio): use VARIANT=standard)
endif
WASM_CHIP = samd21g18
GIT_SUBMODULES += frozen/Adafruit_CircuitPython_CircuitPlayground \
	frozen/Adafruit_CircuitPython_HID \
	frozen/Adafruit_CircuitPython_LIS3DH \
	frozen/Adafruit_CircuitPython_NeoPixel \
	frozen/Adafruit_CircuitPython_Thermistor
FROZEN_MANIFEST = $(BOARD_DIR)/manifest.py
# adafruit_bus_device is built in on the real board (CIRCUITPY_BUSDEVICE = 1).
SRC_BOARD += \
	shared-bindings/adafruit_bus_device/__init__.c \
	shared-bindings/adafruit_bus_device/i2c_device/I2CDevice.c \
	shared-bindings/adafruit_bus_device/spi_device/SPIDevice.c \
	shared-module/adafruit_bus_device/__init__.c \
	shared-module/adafruit_bus_device/i2c_device/I2CDevice.c \
	shared-module/adafruit_bus_device/spi_device/SPIDevice.c

# The CPX's small build has no ulab (CIRCUITPY_FULL_BUILD 0), as on the real board.
CIRCUITPY_ULAB = 0
# The modules the real CPX firmware (10.3.1) doesn't have, so it isn't built with them (as
# CircuitPython builds a board: its make file's switches); no asyncio is frozen for it either.
CIRCUITPY_AESIO = 0
CIRCUITPY_ALARM = 0
CIRCUITPY_GETPASS = 0
CIRCUITPY_KEYPAD = 0
CIRCUITPY_MSGPACK = 0
CIRCUITPY_TRACEBACK = 0
MICROPY_PY_ASYNCIO = 0
