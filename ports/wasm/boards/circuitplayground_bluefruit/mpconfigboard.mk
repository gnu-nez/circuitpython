# Adafruit Circuit Playground Bluefruit (nRF52840), simulated.
# Build with: make VARIANT=browser BOARD=circuitplayground_bluefruit
ifneq ($(VARIANT),browser)
$(error The Circuit Playground Bluefruit needs the browser variant (displayio, as the nRF52840 build has): add VARIANT=browser)
endif
WASM_CHIP = nrf52840
FROZEN_MANIFEST = $(BOARD_DIR)/manifest.py

# The display modules the real nRF52840 firmware has (the TFT Gizmo and
# e-paper: fourwire, busdisplay, epaperdisplay), as the PyPortal and MagTag
# add them.
CFLAGS += -DCIRCUITPY_FOURWIRE=1 -DCIRCUITPY_BUSDISPLAY=1 -DCIRCUITPY_EPAPERDISPLAY=1
SRC_BOARD += \
	shared-bindings/fourwire/__init__.c \
	shared-bindings/fourwire/FourWire.c \
	shared-module/fourwire/__init__.c \
	shared-module/fourwire/FourWire.c \
	shared-bindings/busdisplay/__init__.c \
	shared-bindings/busdisplay/BusDisplay.c \
	shared-module/busdisplay/__init__.c \
	shared-module/busdisplay/BusDisplay.c \
	shared-bindings/epaperdisplay/__init__.c \
	shared-bindings/epaperdisplay/EPaperDisplay.c \
	shared-module/epaperdisplay/__init__.c \
	shared-module/epaperdisplay/EPaperDisplay.c

# The full-build modules this board's real firmware hasn't (tools/compare_modules.sh; the browser variant
# builds the rest).
WASM_MODULES_OFF = bitops qrio
