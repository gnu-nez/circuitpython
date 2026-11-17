# Adafruit PyPortal Titano (SAMD51J20A + an ESP32 "AirLift" coprocessor), simulated.
# Build with: make VARIANT=browser BOARD=adafruit_pyportal_titano
ifneq ($(VARIANT),browser)
$(error The PyPortal needs the browser variant (displayio): add VARIANT=browser)
endif
WASM_CHIP = samd51j20

CFLAGS += -DCIRCUITPY_BUSDISPLAY=1 -DCIRCUITPY_PARALLELDISPLAYBUS=1
SRC_BOARD += \
	shared-bindings/busdisplay/__init__.c \
	shared-bindings/busdisplay/BusDisplay.c \
	shared-module/busdisplay/__init__.c \
	shared-module/busdisplay/BusDisplay.c \
	shared-bindings/paralleldisplaybus/__init__.c \
	shared-bindings/paralleldisplaybus/ParallelBus.c \
	common-hal/paralleldisplaybus/ParallelBus.c

# The real board's frozen libraries (its mpconfigboard.mk).
GIT_SUBMODULES += frozen/Adafruit_CircuitPython_ConnectionManager \
	frozen/Adafruit_CircuitPython_PortalBase \
	frozen/Adafruit_CircuitPython_Requests \
	frozen/Adafruit_CircuitPython_ESP32SPI \
	frozen/Adafruit_CircuitPython_NeoPixel \
	frozen/Adafruit_CircuitPython_Display_Text \
	frozen/Adafruit_CircuitPython_FakeRequests
FROZEN_MANIFEST = $(BOARD_DIR)/manifest.py

# The full-build modules this board's real firmware hasn't (tools/compare_modules.sh; the browser variant
# builds the rest).
WASM_MODULES_OFF = bitops lvfontio bitmapfilter qrio
