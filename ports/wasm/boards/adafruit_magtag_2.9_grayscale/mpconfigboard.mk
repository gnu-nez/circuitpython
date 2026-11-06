# Adafruit MagTag 2.9" Grayscale, simulated.  Build with:
#   make VARIANT=browser BOARD=adafruit_magtag_2.9_grayscale

ifneq ($(VARIANT),browser)
$(error The MagTag needs the browser variant (displayio): add VARIANT=browser)
endif

CFLAGS += -DCIRCUITPY_FOURWIRE=1 -DCIRCUITPY_EPAPERDISPLAY=1 -DCIRCUITPY_ONDISKBITMAP=1

# (OnDiskBitmap's sources are already in the browser variant's displayio list.)
SRC_BOARD += \
	shared-bindings/fourwire/__init__.c \
	shared-bindings/fourwire/FourWire.c \
	shared-module/fourwire/__init__.c \
	shared-module/fourwire/FourWire.c \
	shared-bindings/epaperdisplay/__init__.c \
	shared-bindings/epaperdisplay/EPaperDisplay.c \
	shared-module/epaperdisplay/__init__.c \
	shared-module/epaperdisplay/EPaperDisplay.c \
	supervisor/fatfs_posix.c

# Like the real board, freeze the LIS3DH driver (the accelerometer is on board).
GIT_SUBMODULES += frozen/Adafruit_CircuitPython_LIS3DH
FROZEN_MANIFEST = $(BOARD_DIR)/manifest.py
