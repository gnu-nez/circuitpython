# Pimoroni Galactic Unicorn (RP2040 Pico W, 53x11 RGB LEDs), simulated.
# Build with: make VARIANT=browser BOARD=pimoroni_galactic_unicorn
ifneq ($(VARIANT),browser)
$(error The Galactic Unicorn needs the browser variant (displayio, as the RP2040 build has): add VARIANT=browser)
endif
WASM_CHIP = rp2040
GIT_SUBMODULES += frozen/Adafruit_CircuitPython_ConnectionManager \
	frozen/Adafruit_CircuitPython_Requests
FROZEN_MANIFEST = $(BOARD_DIR)/manifest.py
