# Pimoroni Stellar Unicorn with a Raspberry Pi Pico 2 W (RP2350 + CYW43) aboard: the version sold
# since December 2024.  Based on raspberry_pi_pico2_w; the pins are the same as the
# Pico W version (pimoroni_stellar_unicorn).  The matrix is driven from Python with the
# galactic_unicorn library's StellarUnicorn (rp2pio), or by displayio with unicornmatrix.
USB_VID = 0x2E8A
# TODO: a USB PID for this board, assigned by Raspberry Pi (github.com/raspberrypi/usb-pid).
USB_PID = 0x0000
USB_PRODUCT = "Stellar Unicorn (Pico 2 W)"
USB_MANUFACTURER = "Pimoroni"

CHIP_VARIANT = RP2350
CHIP_PACKAGE = A
CHIP_FAMILY = rp2

EXTERNAL_FLASH_DEVICES = "W25Q32JVxQ"

CIRCUITPY__EVE = 1

CIRCUITPY_CYW43 = 1
CIRCUITPY_SSL = 1
CIRCUITPY_HASHLIB = 1
CIRCUITPY_WEB_WORKFLOW = 1
CIRCUITPY_MDNS = 1
CIRCUITPY_SOCKETPOOL = 1
CIRCUITPY_WIFI = 1

CFLAGS += \
    -DCYW43_PIN_WL_DYNAMIC=0 \
	-DCYW43_DEFAULT_PIN_WL_HOST_WAKE=24 \
	-DCYW43_DEFAULT_PIN_WL_REG_ON=23 \
	-DCYW43_DEFAULT_PIN_WL_CLOCK=29 \
	-DCYW43_DEFAULT_PIN_WL_DATA_IN=24 \
	-DCYW43_DEFAULT_PIN_WL_DATA_OUT=24 \
	-DCYW43_DEFAULT_PIN_WL_CS=25 \
	-DCYW43_WL_GPIO_COUNT=3 \
	-DCYW43_WL_GPIO_LED_PIN=0 \
	-DCYW43_PIO_CLOCK_DIV_INT=3

# Must be accompanied by a linker script change
CFLAGS += -DCIRCUITPY_FIRMWARE_SIZE='(1536 * 1024)'

# The matrix as a displayio framebuffer (unicornmatrix + framebufferio). The
# firmware is otherwise full (as the Pico W's is), so rgbmatrix (HUB75
# panels, which a Unicorn has no use for) is left out to make room.
CIRCUITPY_UNICORNMATRIX = 1
CIRCUITPY_RGBMATRIX = 0
