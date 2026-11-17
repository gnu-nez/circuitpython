# Raspberry Pi Pico 2 W (RP2350A, CYW43439 Wi-Fi), simulated.
# Build with: make VARIANT=browser BOARD=raspberry_pi_pico2_w
ifneq ($(VARIANT),browser)
$(error The Pico 2 W needs the browser variant (displayio, Wi-Fi, as the RP2350 build has): add VARIANT=browser)
endif
WASM_CHIP = rp2350
FROZEN_MANIFEST = $(BOARD_DIR)/manifest.py

# The display modules the real Pico 2 W firmware has: CircuitPython enables fourwire, busdisplay,
# epaperdisplay and i2cdisplaybus wherever displayio is on, and paralleldisplaybus in full builds
# (py/circuitpy_mpconfig.mk; the RP2 port changes none of them).  Without them no SPI, I2C, e-paper
# or parallel display could be used on the simulated Pico 2 W (the ChatGPT guide's SSD1306 OLED, on
# I2C, failed at its import).
CFLAGS += -DCIRCUITPY_FOURWIRE=1 -DCIRCUITPY_BUSDISPLAY=1 -DCIRCUITPY_EPAPERDISPLAY=1 \
	-DCIRCUITPY_I2CDISPLAYBUS=1 -DCIRCUITPY_PARALLELDISPLAYBUS=1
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
	shared-module/epaperdisplay/EPaperDisplay.c \
	shared-bindings/i2cdisplaybus/__init__.c \
	shared-bindings/i2cdisplaybus/I2CDisplayBus.c \
	shared-module/i2cdisplaybus/__init__.c \
	shared-module/i2cdisplaybus/I2CDisplayBus.c \
	shared-bindings/paralleldisplaybus/__init__.c \
	shared-bindings/paralleldisplaybus/ParallelBus.c \
	common-hal/paralleldisplaybus/ParallelBus.c

# onewireio, as the real firmware has it; the port's own OneWire.c does the bus's slots through the
# host (common-hal/onewireio), in place of shared-module's bit-banged one.
CFLAGS += -DCIRCUITPY_ONEWIREIO=1
SRC_BOARD += \
	shared-bindings/onewireio/__init__.c \
	shared-bindings/onewireio/OneWire.c \
	shared-module/onewireio/__init__.c \
	common-hal/onewireio/OneWire.c
