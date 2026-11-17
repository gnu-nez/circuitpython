# Adafruit MagTag 2.9" Grayscale, simulated.  Build with:
#   make VARIANT=browser BOARD=adafruit_magtag_2.9_grayscale

ifneq ($(VARIANT),browser)
$(error The MagTag needs the browser variant (displayio): add VARIANT=browser)
endif

CFLAGS += -DCIRCUITPY_FOURWIRE=1 -DCIRCUITPY_EPAPERDISPLAY=1

# (OnDiskBitmap comes with the browser variant.)
SRC_BOARD += \
	shared-bindings/fourwire/__init__.c \
	shared-bindings/fourwire/FourWire.c \
	shared-module/fourwire/__init__.c \
	shared-module/fourwire/FourWire.c \
	shared-bindings/epaperdisplay/__init__.c \
	shared-bindings/epaperdisplay/EPaperDisplay.c \
	shared-module/epaperdisplay/__init__.c \
	shared-module/epaperdisplay/EPaperDisplay.c

# Like the real board, freeze the LIS3DH driver (the accelerometer is on board).
GIT_SUBMODULES += frozen/Adafruit_CircuitPython_LIS3DH \
	frozen/Adafruit_CircuitPython_ConnectionManager \
	frozen/Adafruit_CircuitPython_Requests \
	frozen/Adafruit_CircuitPython_FakeRequests \
	frozen/Adafruit_CircuitPython_PortalBase
FROZEN_MANIFEST = $(BOARD_DIR)/manifest.py

# alarm.touch.TouchAlarm: the ESP32-S2 has touch alarms.
CIRCUITPY_ALARM_TOUCH = 1
# preserve_dios: the ESP32-S2 holds those outputs through deep sleep.
CIRCUITPY_ALARM_PRESERVE_DIOS = 1

# The full-build modules this board's real firmware hasn't (tools/compare_modules.sh; the browser variant
# builds the rest).
WASM_MODULES_OFF = bitops
