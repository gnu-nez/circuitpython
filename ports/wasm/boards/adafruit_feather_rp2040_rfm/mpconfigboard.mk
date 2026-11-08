# Adafruit Feather RP2040 RFM (RFM95 LoRa or RFM69 radio), simulated.
# Build with: make VARIANT=browser BOARD=adafruit_feather_rp2040_rfm
ifneq ($(VARIANT),browser)
$(error The Feather RP2040 RFM needs the browser variant (displayio, as the RP2040 build has): add VARIANT=browser)
endif
WASM_CHIP = rp2040
FROZEN_MANIFEST = $(BOARD_DIR)/manifest.py
