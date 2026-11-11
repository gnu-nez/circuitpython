/*
 * Browser variant — the board with a built-in display.
 *
 * Builds on standard (pystack, stackless, VM abort, hardware modules)
 * and adds the display pipeline:
 *   - displayio + framebufferio + terminalio + fontio
 *   - REPL logo (Blinka sprite)
 *   - status bar
 *   - vectorio + bitmaptools
 *
 * Hardware modules (digitalio, analogio, busio, etc.) are shared
 * between both variants — they come from mpconfigboard.h.
 */

// Start from standard variant (pystack, stackless, yield, hardware)
// The display switches, before the standard variant (which reads the port's mpconfigboard.h):
// its defaults (#ifndef) then step aside, so each switch is defined once.
#define CIRCUITPY_DISPLAYIO         (1)
#define CIRCUITPY_FRAMEBUFFERIO     (1)
#define CIRCUITPY_TERMINALIO        (1)
#define CIRCUITPY_FONTIO            (1)
#define CIRCUITPY_REPL_LOGO         (1)
#define CIRCUITPY_STATUS_BAR        (1)
#include "../standard/mpconfigvariant.h"

// Board config
#include "mpconfigboard.h"

// ── Display ──
// 480x360 gives 80x30 terminal at 6x12 font, scale=1
#define WASM_DISPLAY_WIDTH  480
#define WASM_DISPLAY_HEIGHT 360


// ── Default bus pin assignments (match definition.json) ──

// Default I2C bus: SDA=A4(GPIO18), SCL=A5(GPIO19), unless the board has its
// own (the MagTag's is SCL GPIO34 / SDA GPIO33).
#define CIRCUITPY_BOARD_I2C         (1)
#ifndef DEFAULT_I2C_BUS_SCL
#define DEFAULT_I2C_BUS_SCL         (&pin_GPIO19)
#define DEFAULT_I2C_BUS_SDA         (&pin_GPIO18)
#endif
#define CIRCUITPY_BOARD_I2C_PIN     {{ .scl = DEFAULT_I2C_BUS_SCL, .sda = DEFAULT_I2C_BUS_SDA }}

// Default SPI bus: the board's own (the PyPortal's), else SCK=D13(GPIO13),
// MOSI=D11(GPIO11), MISO=D12(GPIO12)
#ifndef DEFAULT_SPI_BUS_SCK
#define DEFAULT_SPI_BUS_SCK         (&pin_GPIO13)
#define DEFAULT_SPI_BUS_MOSI        (&pin_GPIO11)
#define DEFAULT_SPI_BUS_MISO        (&pin_GPIO12)
#endif
#ifndef CIRCUITPY_BOARD_SPI
#define CIRCUITPY_BOARD_SPI         (1)
#endif
#undef CIRCUITPY_BOARD_SPI_PIN
#define CIRCUITPY_BOARD_SPI_PIN     {{ .clock = DEFAULT_SPI_BUS_SCK, .mosi = DEFAULT_SPI_BUS_MOSI, .miso = DEFAULT_SPI_BUS_MISO }}

// Default UART bus: the board's own (the Feather's, the Bluefruit's), else
// TX=D1(GPIO1), RX=D0(GPIO0), unless the board has none (WASM_BOARD_NO_UART:
// the PyPortal, whose UART pins go to its ESP32).
#if !defined(WASM_BOARD_NO_UART) && !defined(DEFAULT_UART_BUS_TX)
#define CIRCUITPY_BOARD_UART        (1)
#define CIRCUITPY_BOARD_UART_PIN    {{ .tx = &pin_GPIO1, .rx = &pin_GPIO0 }}
#define DEFAULT_UART_BUS_TX         (&pin_GPIO1)
#define DEFAULT_UART_BUS_RX         (&pin_GPIO0)
#endif

// ── Event-driven REPL for browser frame-budget model ──
#define MICROPY_REPL_EVENT_DRIVEN   (1)

// ── Status bar (rendered in terminal top row) ──

// ── Display utilities (pure shared-module, no common-hal) ──
#undef CIRCUITPY_VECTORIO
#define CIRCUITPY_VECTORIO          (1)
#undef CIRCUITPY_BITMAPTOOLS
#define CIRCUITPY_BITMAPTOOLS       (1)

// ── jsffi (JavaScript FFI via WASM imports) ──
#undef MICROPY_PY_JSFFI
#define MICROPY_PY_JSFFI            (1)
