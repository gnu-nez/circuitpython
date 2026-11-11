# Raspberry Pi Pico 2 W (RP2350A, CYW43439 Wi-Fi), simulated.
# Build with: make VARIANT=browser BOARD=raspberry_pi_pico2_w
ifneq ($(VARIANT),browser)
$(error The Pico 2 W needs the browser variant (displayio, Wi-Fi, as the RP2350 build has): add VARIANT=browser)
endif
WASM_CHIP = rp2350
FROZEN_MANIFEST = $(BOARD_DIR)/manifest.py
