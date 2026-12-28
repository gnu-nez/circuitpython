# Adafruit PyPortal (SAMD51J20A + an ESP32 "AirLift" coprocessor), simulated.
# Build with: make VARIANT=browser BOARD=adafruit_pyportal
ifneq ($(VARIANT),browser)
$(error The PyPortal needs the browser variant (displayio): add VARIANT=browser)
endif
WASM_CHIP = samd51j20
# The real board's USB IDs (its mpconfigboard.mk): the web workflow's creator and creation IDs.
USB_VID = 0x239A
USB_PID = 0x8036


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
WASM_MODULES_OFF = bitops lvfontio bitmapfilter qrio keypad_demux analogbufio
# frequencyio, as this board's real firmware has it (the browser variant builds it only on request).
WASM_MODULES_ON = frequencyio spitarget ps2io samd sharpdisplay rgbmatrix max3421e floppyio usb_hid usb_midi usb_cdc airlift web_workflow
# CircuitPython's own audio, as this board's real firmware has it (audio_c.mk).
WASM_AUDIO_C = 1
WASM_AUDIO_MODULES = audiomixer audiomp3 synthio
WASM_AUDIO_OUTS = audioio audiobusio
