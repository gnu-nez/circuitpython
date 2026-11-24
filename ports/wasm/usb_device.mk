# The USB device classes a board can have whatever its variant (the CPX is standard: no displayio, as the real board),
# each opted into by the board's WASM_MODULES_ON (as its real firmware has it): CircuitPython's own usb_hid, usb_midi,
# usb_cdc, and the shared device layer (port/usb_device_sim.c) once for whichever a board has, usb_audio's and
# usb_video's included (those two are in variants/browser/mpconfigvariant_modules.mk: no standard board has them).
# Read by the Makefile after the variant's module blocks.

# usb_hid (keyboards, mice, consumer control: CircuitPython's binding and shared module, as every real board here has
# them), over port/usb_hid_sim.c and the shared device layer; the host computer is the page or a test,
# bus.usbHidHost().  (The boards' manifests no longer freeze the old Python stand-in.)
ifneq ($(filter usb_hid,$(WASM_MODULES_ON)),)
GIT_SUBMODULES += lib/tinyusb
# (the real boards' values, tools/real_mpconfig.py: on by default, py/circuitpy_mpconfig.mk's ?= by the endpoint
# count; 6 report IDs a descriptor, py/circuitpy_mpconfig.h)
# (its endpoints allocated in order, py/circuitpy_mpconfig.h's USB_HID_EP_NUM_IN/OUT 0; the interface named as
# supervisor/supervisor.mk's USB_INTERFACE_NAME, "CircuitPython": "CircuitPython HID")
CFLAGS += -DCIRCUITPY_USB_HID=1 -DCIRCUITPY_USB_HID_ENABLED_DEFAULT=1 -DCIRCUITPY_USB_HID_MAX_REPORT_IDS_PER_DESCRIPTOR=6 \
	-DUSB_HID_EP_NUM_IN=0 -DUSB_HID_EP_NUM_OUT=0 -DUSB_INTERFACE_NAME='"CircuitPython"' \
	-Ishims/usbhost -I../../lib/tinyusb/src
SRC_C += shared-bindings/usb_hid/__init__.c shared-bindings/usb_hid/Device.c \
	shared-module/usb_hid/__init__.c shared-module/usb_hid/Device.c shared-module/usb_hid/report_descriptors.c \
	port/usb_hid_sim.c
WASM_USB_DEVICE_SIM = 1
endif

# usb_midi (CircuitPython's binding and shared module, as every real board here has them), over port/usb_midi_sim.c
# (TinyUSB's own stream functions: the USB-MIDI wire as a board's) and the shared device layer; the host computer is
# the page or a test, bus.usbMidiHost().  (The boards' manifests no longer freeze the old Python stand-in.)
ifneq ($(filter usb_midi,$(WASM_MODULES_ON)),)
GIT_SUBMODULES += lib/tinyusb
# (enabled by default where the chip has 8 or more endpoint pairs, py/circuitpy_mpconfig.mk: every real board here but
# the MagTag, whose ESP32-S2 hasn't (its mpconfigboard.mk: 0; tools/real_mpconfig.py); endpoints in order,
# py/circuitpy_mpconfig.h's USB_MIDI_EP_NUM_IN/OUT 0)
WASM_USB_MIDI_ENABLED_DEFAULT ?= 1
CFLAGS += -DCIRCUITPY_USB_MIDI=1 -DCIRCUITPY_USB_MIDI_ENABLED_DEFAULT=$(WASM_USB_MIDI_ENABLED_DEFAULT) \
	-DUSB_MIDI_EP_NUM_IN=0 -DUSB_MIDI_EP_NUM_OUT=0 -DUSB_INTERFACE_NAME='"CircuitPython"' -Ishims/usbhost -I../../lib/tinyusb/src
SRC_C += shared-bindings/usb_midi/__init__.c shared-bindings/usb_midi/PortIn.c shared-bindings/usb_midi/PortOut.c \
	shared-module/usb_midi/__init__.c shared-module/usb_midi/PortIn.c shared-module/usb_midi/PortOut.c port/usb_midi_sim.c
WASM_USB_DEVICE_SIM = 1
endif

# usb_cdc (CircuitPython's binding and shared module, as every real board here has them: the console on by default,
# data off, py/circuitpy_mpconfig.mk; CFG_TUD_CDC 2, supervisor/supervisor.mk; its endpoints in order,
# py/circuitpy_mpconfig.h's 0s), over port/usb_cdc_sim.c: the console's interface is the port's serial path, data a
# stream to the host (bus.usbCdcHost()).  (The boards' manifests no longer freeze the old Python stand-in.)
ifneq ($(filter usb_cdc,$(WASM_MODULES_ON)),)
GIT_SUBMODULES += lib/tinyusb
CFLAGS += -DCIRCUITPY_USB_CDC=1 -DCIRCUITPY_USB_CDC_CONSOLE_ENABLED_DEFAULT=1 -DCIRCUITPY_USB_CDC_DATA_ENABLED_DEFAULT=0 \
	-DUSB_CDC_EP_NUM_NOTIFICATION=0 -DUSB_CDC_EP_NUM_DATA_OUT=0 -DUSB_CDC_EP_NUM_DATA_IN=0 \
	-DUSB_CDC2_EP_NUM_NOTIFICATION=0 -DUSB_CDC2_EP_NUM_DATA_OUT=0 -DUSB_CDC2_EP_NUM_DATA_IN=0 \
	-DUSB_INTERFACE_NAME='"CircuitPython"' -Ishims/usbhost -I../../lib/tinyusb/src
SRC_C += shared-bindings/usb_cdc/__init__.c shared-bindings/usb_cdc/Serial.c \
	shared-module/usb_cdc/__init__.c shared-module/usb_cdc/Serial.c port/usb_cdc_sim.c
WASM_USB_DEVICE_SIM = 1
endif

# The shared USB device layer, once, for whichever device classes a board has (port/usb_device_sim.c).
ifdef WASM_USB_DEVICE_SIM
SRC_C += port/usb_device_sim.c
endif

