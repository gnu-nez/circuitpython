# Adafruit Feather RP2040 RFM (RFM95 LoRa or RFM69 radio), simulated.
# Build with: make VARIANT=browser BOARD=adafruit_feather_rp2040_rfm
ifneq ($(VARIANT),browser)
$(error The Feather RP2040 RFM needs the browser variant (displayio, as the RP2040 build has): add VARIANT=browser)
endif
WASM_CHIP = rp2040
FROZEN_MANIFEST = $(BOARD_DIR)/manifest.py

# The display modules the real RP2040 firmware has (FeatherWings' TFTs and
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
