# Pimoroni Galactic Unicorn (RP2040 Pico W, 53x11 RGB LEDs), simulated.
# Build with: make VARIANT=browser BOARD=pimoroni_galactic_unicorn
ifneq ($(VARIANT),browser)
$(error The Galactic Unicorn needs the browser variant (displayio, as the RP2040 build has): add VARIANT=browser)
endif
WASM_CHIP = rp2040
# The real board's USB IDs (its mpconfigboard.mk): the web workflow's creator and creation IDs.
USB_VID = 0x2E8A
USB_PID = 0x0000
GIT_SUBMODULES += frozen/Adafruit_CircuitPython_ConnectionManager \
	frozen/Adafruit_CircuitPython_Requests
FROZEN_MANIFEST = $(BOARD_DIR)/manifest.py

# unicornmatrix: the matrix as a displayio framebuffer (framebufferio.FramebufferDisplay),
# the same C module as the real board's, streaming to the matrix model (hw.pio).
CFLAGS += -DCIRCUITPY_UNICORNMATRIX=1
SRC_BOARD += \
	shared-bindings/unicornmatrix/__init__.c \
	shared-bindings/unicornmatrix/UnicornMatrix.c \
	shared-module/unicornmatrix/__init__.c \
	shared-module/unicornmatrix/UnicornMatrix.c \
	common-hal/unicornmatrix/UnicornMatrix.c

# CircuitPython's own audio, as this board's real firmware has it (audio_c.mk).
WASM_AUDIO_C = 1
WASM_AUDIO_MODULES = audiomixer audiomp3 synthio audiodelays audiofilters audiofreeverb audiospeed audiotap audiofilewriter audioi2sin
WASM_AUDIO_OUTS = audiopwmio audiobusio

# The Pico W's CYW43439: cyw43 (CircuitPython's own binding; its pins are CywPins), as the real board.
WASM_MODULES_ON = cyw43 imagecapture sharpdisplay usb_audio floppyio memorymap usb_video _eve usb_hid usb_midi usb_cdc hmac async_spi wifi web_workflow