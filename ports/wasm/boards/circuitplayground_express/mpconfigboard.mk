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

# The CPX has no ulab, as on the real board: ports/atmel-samd turns it off on the SAMD21 (the real CPX is a full
# build, CIRCUITPY_FULL_BUILD 1, with its modules turned off one by one: mpconfigboard.h).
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

# The modules the real CPX firmware has that the port builds only on request (tools/compare_modules.sh):
# bitbangio, codeop, onewireio (the port's OneWire.c, its slots done by the host).  (json, re, binascii and io,
# which a CPX hasn't, follow CircuitPython's rule from CIRCUITPY_FULL_BUILD, 0 here: mpconfigboard.h.)
CFLAGS += -DCIRCUITPY_BITBANGIO=1 -DCIRCUITPY_CODEOP=1 -DCIRCUITPY_ONEWIREIO=1
SRC_BOARD += \
	shared-bindings/bitbangio/__init__.c shared-bindings/bitbangio/I2C.c shared-bindings/bitbangio/SPI.c \
	shared-module/bitbangio/__init__.c shared-module/bitbangio/I2C.c shared-module/bitbangio/SPI.c \
	shared-bindings/codeop/__init__.c \
	shared-bindings/onewireio/__init__.c shared-bindings/onewireio/OneWire.c shared-module/onewireio/__init__.c \
	common-hal/onewireio/OneWire.c

# What the real CPX turns off (CircuitPython's own settings for it, made with its make files: ports/atmel-samd's
# SAMD21 list and the board's), as the port knows them; CIRCUITPY_PORT_SERIAL, the port's own console, aside.
CFLAGS += \
	-DCIRCUITPY_AESIO=0 \
	-DCIRCUITPY_ATEXIT=0 \
	-DCIRCUITPY_AUDIOPWMIO=0 \
	-DCIRCUITPY_BINASCII=0 \
	-DCIRCUITPY_BITMAPFILTER=0 \
	-DCIRCUITPY_BITMAPTOOLS=0 \
	-DCIRCUITPY_BLEIO_HCI=0 \
	-DCIRCUITPY_BUSDISPLAY=0 \
	-DCIRCUITPY_DISPLAYIO=0 \
	-DCIRCUITPY_EPAPERDISPLAY=0 \
	-DCIRCUITPY_FONTIO=0 \
	-DCIRCUITPY_FOURWIRE=0 \
	-DCIRCUITPY_FRAMEBUFFERIO=0 \
	-DCIRCUITPY_FREQUENCYIO=0 \
	-DCIRCUITPY_GETPASS=0 \
	-DCIRCUITPY_GIFIO=0 \
	-DCIRCUITPY_I2CDISPLAYBUS=0 \
	-DCIRCUITPY_I2CTARGET=0 \
	-DCIRCUITPY_IO=0 \
	-DCIRCUITPY_JSON=0 \
	-DCIRCUITPY_KEYPAD=0 \
	-DCIRCUITPY_LVFONTIO=0 \
	-DCIRCUITPY_MSGPACK=0 \
	-DCIRCUITPY_PARALLELDISPLAYBUS=0 \
	-DCIRCUITPY_RE=0 \
	-DCIRCUITPY_SDCARDIO=0 \
	-DCIRCUITPY_TERMINALIO=0 \
	-DCIRCUITPY_TILEPALETTEMAPPER=0 \
	-DCIRCUITPY_TRACEBACK=0 \
	-DCIRCUITPY_VECTORIO=0 \
	-DCIRCUITPY_WATCHDOG=0 \
	-DCIRCUITPY_ZLIB=0

# nvm, as the real CPX has it (256 bytes: chips/samd21g18/chip.h).
CFLAGS += -DCIRCUITPY_NVM=1
SRC_BOARD += shared-bindings/nvm/__init__.c shared-bindings/nvm/ByteArray.c common-hal/nvm/ByteArray.c

# settings.toml: the real CPX doesn't read it (CircuitPython's SAMD21 list), so os.getenv raises NotImplementedError.
CIRCUITPY_SETTINGS_TOML = 0

# countio, as the real CPX has it.
CFLAGS += -DCIRCUITPY_COUNTIO=1
SRC_BOARD += shared-bindings/countio/__init__.c shared-bindings/countio/Counter.c shared-bindings/countio/Edge.c common-hal/countio/Counter.c

# CircuitPython's own audio, as this board's real firmware has it (audio_c.mk).
WASM_AUDIO_C = 1
WASM_AUDIO_MODULES = 
WASM_AUDIO_OUTS = audioio audiobusio

# CircuitPython's own usb_hid, usb_midi, usb_cdc (usb_device.mk), as the real CPX has them (its make files: each on;
# usb_midi on by default, the SAMD21 having 8 endpoint pairs).
WASM_MODULES_ON = usb_hid usb_midi usb_cdc
