# Raspberry Pi Pico 2 W (RP2350A, CYW43439 Wi-Fi), simulated.
# Build with: make VARIANT=browser BOARD=raspberry_pi_pico2_w
ifneq ($(VARIANT),browser)
$(error The Pico 2 W needs the browser variant (displayio, Wi-Fi, as the RP2350 build has): add VARIANT=browser)
endif
WASM_CHIP = rp2350
# The real board's USB IDs (its mpconfigboard.mk): the web workflow's creator and creation IDs.
USB_VID = 0x239A
USB_PID = 0x8162
FROZEN_MANIFEST = $(BOARD_DIR)/manifest.py

# The display modules the real Pico 2 W firmware has: CircuitPython enables fourwire, busdisplay,
# epaperdisplay and i2cdisplaybus wherever displayio is on, and paralleldisplaybus in full builds
# (py/circuitpy_mpconfig.mk; the RP2 port changes none of them).  Without them no SPI, I2C, e-paper
# or parallel display could be used on the simulated Pico 2 W (the ChatGPT guide's SSD1306 OLED, on
# I2C, failed at its import).

# onewireio, as the real firmware has it; the port's own OneWire.c does the bus's slots through the
# host (common-hal/onewireio), in place of shared-module's bit-banged one.

# microcontroller.internal_memory, as on the RP2350: the Pico 2 W's heap is in internal RAM, so its block changes nothing.
CIRCUITPY_INTERNAL_MEMORY = 1

# CircuitPython's own audio, as this board's real firmware has it (audio_c.mk).
WASM_AUDIO_C = 1
WASM_AUDIO_MODULES = audiomixer audiomp3 synthio audiodelays audiofilters audiofreeverb audiospeed audiotap audiofilewriter audioi2sin
WASM_AUDIO_OUTS = audiopwmio audiobusio
WASM_MODULES_ON = cyw43 picodvi imagecapture sharpdisplay rgbmatrix usb_host usb_audio floppyio memorymap usb_video _eve usb_hid usb_midi usb_cdc hmac async_spi picogame wifi web_workflow