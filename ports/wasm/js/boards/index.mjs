// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/boards/index.mjs — the simulated boards.  One list,
// shared by the page (board.html), the MCP server (mcp/simulator.mjs) and
// the tests, so they can't drift apart.  Paths are relative to ports/wasm:
// URLs for the page, files for Node.
//
// Each board:
//   id           CircuitPython's board id (BOARD=... for make), used in ?board=
//   name, maker, chip, summary, features (for the picker and its filter)
//   wasm         the build to load (and a fallback list for Node)
//   module       the board module: attach(bus, options) wires its devices
//   ui           the page's board-specific UI: mount(ctx)
//   art          artwork for the board view and the 3D model, if any
//   options      board options (choices shown on the page, MCP launch args)
//   demos        demo programs: name -> {title, files}, under demoBase
//   canvas       the page should give CircuitPython a canvas (framebuffer display)

export const BOARDS = [
    {
        id: 'adafruit_magtag_2.9_grayscale',
        name: 'Adafruit MagTag 2.9" Grayscale',
        maker: 'Adafruit',
        chip: 'ESP32-S2',
        summary: '2.9" 4-gray e-paper, LIS3DH accelerometer, buttons A-D, 4 NeoPixels, light sensor, Wi-Fi (offline)',
        features: ['e-paper', 'display', 'accelerometer', 'lis3dh', 'buttons', 'neopixels', 'light sensor',
            'battery', 'wifi', 'deep sleep', 'stemma qt', 'i2c', 'speaker'],
        wasm: ['build-adafruit_magtag_2.9_grayscale-browser/circuitpython.wasm'],
        speakerEnablePin: 16,        // SPEAKER_ENABLE: the speaker only sounds while it's high
        module: 'js/boards/adafruit_magtag_2.9_grayscale.mjs',
        ui: 'js/ui/boards/adafruit_magtag_2.9_grayscale.mjs',
        art: 'boards/adafruit_magtag_2.9_grayscale/art/magtag-front.svg',
        options: {
            panel: { label: 'Panel', default: 'ssd1680',
                choices: { ssd1680: 'MagTag 2025 (SSD1680)', il0373: 'MagTag original (IL0373)' } },
        },
        demoBase: 'boards/adafruit_magtag_2.9_grayscale/demos/',
        demos: {
            wake_on_flip: { title: 'Dishwasher status: wake on flip', files: ['code.py', 'images/clean.bmp', 'images/dirty.bmp'] },
            wake_on_button: { title: 'Dishwasher status: wake on button', files: ['code.py', 'images/clean.bmp', 'images/dirty.bmp'] },
            layout_check: { title: 'Layout check', files: ['code.py'] },
        },
    },
    {
        id: 'circuitplayground_express',
        name: 'Adafruit Circuit Playground Express',
        maker: 'Adafruit',
        chip: 'SAMD21 (ATSAMD21G18)',
        summary: '10 NeoPixels, LIS3DH accelerometer, buttons A/B, slide switch, 7 touch pads, light and temperature sensors, speaker',
        features: ['neopixels', 'accelerometer', 'lis3dh', 'buttons', 'slide switch', 'touch', 'capacitive touch',
            'light sensor', 'temperature', 'thermistor', 'speaker', 'audio', 'i2c', 'cpx', 'samd21'],
        wasm: ['build-circuitplayground_express-standard/circuitpython.wasm'],
        speakerEnablePin: 30,        // PA30: the speaker only sounds while it's high
        module: 'js/boards/circuitplayground_express.mjs',
        ui: 'js/ui/boards/circuitplayground_express.mjs',
        art: 'boards/circuitplayground_express/art/cpx-front.svg',
        options: {},
        demoBase: 'boards/circuitplayground_express/demos/',
        demos: {
            blink_buttons: { title: 'Buttons, switch and tilt', files: ['code.py'] },
        },
    },
    {
        id: 'circuitplayground_bluefruit',
        name: 'Adafruit Circuit Playground Bluefruit',
        maker: 'Adafruit',
        chip: 'nRF52840 (Bluetooth LE)',
        summary: 'The CPX\'s parts on an nRF52840 with Bluetooth LE: 10 NeoPixels, LIS3DH, buttons A/B, slide switch, touch pads, light and temperature sensors, speaker (PWM), microphone; a phone (like Bluefruit Connect) on the page',
        features: ['ble', 'bluetooth', 'bluefruit', 'nrf52840', 'neopixels', 'accelerometer', 'lis3dh', 'buttons', 'slide switch', 'touch',
            'light sensor', 'temperature', 'speaker', 'audio', 'microphone', 'i2c', 'cpb', 'circuit playground'],
        wasm: ['build-circuitplayground_bluefruit-browser/circuitpython.wasm'],
        speakerEnablePin: 36,        // P1_04: the speaker only sounds while it's high
        ble: true,                   // _bleio: the Bluetooth card and the phone
        module: 'js/boards/circuitplayground_bluefruit.mjs',
        ui: 'js/ui/boards/circuitplayground_express.mjs',
        art: 'boards/circuitplayground_bluefruit/art/cpb-front.svg',
        options: {},
        demoBase: 'boards/circuitplayground_express/demos/',
        demos: {
            blink_buttons: { title: 'Buttons, switch and tilt', files: ['code.py'] },
        },
    },
    {
        id: 'adafruit_pyportal',
        name: 'Adafruit PyPortal',
        maker: 'Adafruit',
        chip: 'SAMD51 (ATSAMD51J20) + ESP32',
        summary: '3.2" 320x240 TFT touchscreen, NeoPixel, light and temperature sensors, speaker, SD card, ESP32 Wi-Fi coprocessor',
        features: ['display', 'tft', 'ili9341', 'touchscreen', 'touch', 'neopixels', 'light sensor', 'temperature', 'adt7410',
            'speaker', 'audio', 'i2c', 'stemma', 'esp32', 'airlift', 'wifi', 'samd51', 'pyportal'],
        wasm: ['build-adafruit_pyportal-browser/circuitpython.wasm'],
        module: 'js/boards/adafruit_pyportal.mjs',
        ui: 'js/ui/boards/adafruit_pyportal.mjs',
        art: 'boards/adafruit_pyportal/art/pyportal-back.svg',
        ble: true,                   // _bleio (BLE through the AirLift): the Bluetooth card
        speakerEnablePin: 27,        // PA27: the speaker only sounds while it's high
        options: {},
        demoBase: 'boards/adafruit_pyportal/demos/',
        demos: {
            hello: { title: 'Hello, and a dot that follows your finger', files: ['code.py'] },
        },
    },
    {
        id: 'adafruit_pyportal_titano',
        name: 'Adafruit PyPortal Titano',
        maker: 'Adafruit',
        chip: 'SAMD51 (ATSAMD51J20) + ESP32',
        summary: '3.5" 480x320 touchscreen (HX8357), ESP32 Wi-Fi coprocessor, light and temperature sensors, speaker, SD card; the big PyPortal',
        features: ['display', 'tft', 'hx8357', 'titano', 'touchscreen', 'touch', 'neopixels', 'light sensor', 'temperature', 'adt7410',
            'speaker', 'audio', 'i2c', 'stemma', 'esp32', 'airlift', 'wifi', 'samd51', 'pyportal'],
        wasm: ['build-adafruit_pyportal_titano-browser/circuitpython.wasm'],
        module: 'js/boards/adafruit_pyportal.mjs',
        ui: 'js/ui/boards/adafruit_pyportal.mjs',
        art: 'boards/adafruit_pyportal_titano/art/titano-back.svg',
        ble: true,                   // _bleio (BLE through the AirLift): the Bluetooth card
        speakerEnablePin: 27,        // PA27: the speaker only sounds while it's high
        options: {},
        attach: { display: { width: 480, height: 320 }, adt7410: false },   // given to attachBoard (options are the page's choices)
        demoBase: 'boards/adafruit_pyportal_titano/demos/',
        demos: {
            hello: { title: 'Hello, and a dot that follows your finger', files: ['code.py'] },
        },
    },
    {
        id: 'pimoroni_galactic_unicorn',
        name: 'Pimoroni Galactic Unicorn',
        maker: 'Pimoroni',
        chip: 'RP2040 (Pico W)',
        summary: '53x11 RGB LED matrix, 9 buttons, light sensor, I2S speaker, Qw/ST, Wi-Fi (Pico W); CircuitPython with the galactic_unicorn library',
        features: ['led matrix', 'matrix', 'rgb', 'pio', 'rp2pio', 'buttons', 'light sensor', 'speaker', 'audio', 'i2s',
            'wifi', 'i2c', 'rp2040', 'pico w', 'unicorn'],
        wasm: ['build-pimoroni_galactic_unicorn-browser/circuitpython.wasm'],
        module: 'js/boards/pimoroni_galactic_unicorn.mjs',
        ui: 'js/ui/boards/pimoroni_galactic_unicorn.mjs',
        art: null,
        speakerEnablePin: 22,        // the amplifier enable: sound only while it's high
        options: {},
        demoBase: 'boards/pimoroni_galactic_unicorn/demos/',
        // Files every demo gets: the galactic_unicorn library, in lib/ as on a board.
        libs: { 'lib/galactic_unicorn.py': 'boards/pimoroni_galactic_unicorn/lib/galactic_unicorn.py' },
        demos: {
            rainbow: { title: 'Scrolling rainbow (buttons change it)', files: ['code.py'] },
            displayio_text: { title: 'displayio: scrolling label and a shape', files: ['code.py', 'lib/adafruit_ticks.py', 'lib/adafruit_bitmap_font/__init__.py', 'lib/adafruit_bitmap_font/bdf.py', 'lib/adafruit_bitmap_font/bitmap_font.py', 'lib/adafruit_bitmap_font/glyph_cache.py', 'lib/adafruit_bitmap_font/lvfontbin.py', 'lib/adafruit_bitmap_font/pcf.py', 'lib/adafruit_bitmap_font/ttf.py', 'lib/adafruit_display_text/__init__.py', 'lib/adafruit_display_text/bitmap_label.py', 'lib/adafruit_display_text/label.py', 'lib/adafruit_display_text/outlined_label.py', 'lib/adafruit_display_text/scrolling_label.py', 'lib/adafruit_display_text/text_box.py'] },
        },
    },
    {
        id: 'raspberry_pi_pico2_w',
        name: 'Raspberry Pi Pico 2 W',
        maker: 'Raspberry Pi',
        chip: 'RP2350 (Pico 2 W)',
        summary: 'RP2350A, CYW43439 Wi-Fi, the green LED (on the Wi-Fi chip), VBUS sense and a VSYS monitor; GP0-GP28 on the header for parts of your own',
        features: ['rp2350', 'pico', 'pico 2', 'pico 2 w', 'pico w', 'wifi', 'led', 'i2c', 'rp2pio', 'pio', 'raspberry pi'],
        wasm: ['build-raspberry_pi_pico2_w-browser/circuitpython.wasm'],
        module: 'js/boards/raspberry_pi_pico2_w.mjs',
        ui: 'js/ui/boards/raspberry_pi_pico2_w.mjs',
        art: null,
        options: {},
        demoBase: 'boards/raspberry_pi_pico2_w/demos/',
        demos: {
            blink: { title: 'Blink the LED', files: ['code.py'] },
            pins_and_power: { title: 'Pins and power: VBUS, VSYS, A0', files: ['code.py'] },
        },
    },
    {
        id: 'raspberry_pi_pico2',
        name: 'Raspberry Pi Pico 2',
        maker: 'Raspberry Pi',
        chip: 'RP2350 (Pico 2)',
        summary: 'RP2350A, the green LED on GP25, VBUS sense and a VSYS monitor; GP0-GP28 on the header for parts of your own (no Wi-Fi: the Pico 2 W has it)',
        features: ['rp2350', 'pico', 'pico 2', 'led', 'i2c', 'rp2pio', 'pio', 'raspberry pi'],
        wasm: ['build-raspberry_pi_pico2-browser/circuitpython.wasm'],
        module: 'js/boards/raspberry_pi_pico2.mjs',
        ui: 'js/ui/boards/raspberry_pi_pico2.mjs',
        art: null,
        options: {},
        demoBase: 'boards/raspberry_pi_pico2/demos/',
        demos: {
            blink: { title: 'Blink the LED', files: ['code.py'] },
            pins_and_power: { title: 'Pins and power: VBUS, VSYS, A0', files: ['code.py'] },
        },
    },
    {
        id: 'adafruit_fruit_jam',
        name: 'Adafruit Fruit Jam',
        maker: 'Adafruit',
        chip: 'RP2350B',
        summary: 'Mini computer: DVI video out (board.DISPLAY at boot), 8 MB PSRAM, USB host (a keyboard and a mouse, a microphone, bulk streams), TLV320 audio (headphones, speaker), microSD card (mounted at /sd), 2 MB saves partition, ESP32-C6 Wi-Fi co-processor, five NeoPixels, three buttons, red LED',
        features: ['fruit jam', 'rp2350', 'rp2350b', 'dvi', 'hdmi', 'video', 'display', 'picodvi', 'psram', 'usb host',
            'neopixels', 'buttons', 'led', 'i2c', 'stemma qt', 'rp2pio', 'pio', 'speaker', 'audio', 'headphones', 'i2s', 'tlv320',
            'sd card', 'microsd', 'sdioio', 'sdcardio', 'saves', 'wifi', 'esp32', 'esp32-c6', 'airlift', 'nina-fw', 'network',
            'picogame', 'picogame3d', 'games', '3d', 'usb keyboard', 'usb mouse', 'usb microphone', 'usb_host_audio', 'usb_host_bulk'],
        wasm: ['build-adafruit_fruit_jam-browser/circuitpython.wasm'],
        module: 'js/boards/adafruit_fruit_jam.mjs',
        ui: 'js/ui/boards/adafruit_fruit_jam.mjs',
        art: null,
        options: {
            monitor: { label: 'Monitor', default: 'hd',
                choices: { hd: '1080p monitor (the board starts at 720x400)', vga: '4:3 monitor (640x480)', none: 'No monitor' } },
            usb: { label: 'USB host', default: 'keyboard_mouse',
                choices: { keyboard_mouse: 'A keyboard and a mouse', keyboard: 'A keyboard', keyboard_mic: 'A keyboard and a USB microphone',
                    keyboard_bulk: 'A keyboard and a bulk-streaming device', none: 'Nothing plugged in' } },
        },
        demoBase: 'boards/adafruit_fruit_jam/demos/',
        demos: {
            lights_and_buttons: { title: 'NeoPixel rainbow, buttons and the red LED', files: ['code.py'] },
            dvi_shapes: { title: 'Shapes on the DVI display', files: ['code.py'] },
            tune: { title: 'A tune through the TLV320 DAC (headphones or speaker)', files: ['code.py', 'lib/adafruit_tlv320.py',
                'lib/adafruit_bus_device/__init__.py', 'lib/adafruit_bus_device/i2c_device.py', 'lib/adafruit_bus_device/spi_device.py'] },
            picogame_maze: { title: 'A first-person maze in picogame on the DVI monitor (hold BUTTON1/3 to turn, BUTTON2 to walk)', files: ['code.py',
                'lib/picogame_game.py', 'lib/picogame_ray.py', 'lib/picogame-libs-LICENSE.txt'] },
            mouse_paint: { title: 'Paint with the USB mouse (click the monitor to use it; keys 1-6 pick the colour)', files: ['code.py',
                'lib/adafruit_usb_host_mouse/__init__.py', 'lib/adafruit_usb_host_mouse/mouse_cursor.bmp', 'lib/adafruit_usb_host_mouse/mouse_cursor.bmp.license',
                'lib/adafruit_usb_host_descriptors.py'] },
            wifi_quote: { title: 'Wi-Fi through the ESP32-C6: a quote from Adafruit (turn on the Network card)', files: ['code.py',
                'lib/adafruit_esp32spi/__init__.py', 'lib/adafruit_esp32spi/adafruit_esp32spi.py', 'lib/adafruit_esp32spi/adafruit_esp32spi_socketpool.py',
                'lib/adafruit_requests.py', 'lib/adafruit_connection_manager.py',
                'lib/adafruit_bus_device/__init__.py', 'lib/adafruit_bus_device/i2c_device.py', 'lib/adafruit_bus_device/spi_device.py'] },
        },
    },
    {
        id: 'pimoroni_cosmic_unicorn',
        name: 'Pimoroni Cosmic Unicorn',
        maker: 'Pimoroni',
        chip: 'RP2040 (Pico W)',
        summary: '32x32 RGB LED matrix (1024 LEDs), 9 buttons, light sensor, I2S speaker, Qw/ST, Wi-Fi (Pico W); the galactic_unicorn library\'s CosmicUnicorn',
        features: ['cosmic', '32x32', 'led matrix', 'matrix', 'rgb', 'pio', 'rp2pio', 'buttons', 'light sensor', 'speaker', 'audio', 'i2s',
            'wifi', 'i2c', 'rp2040', 'pico w', 'unicorn'],
        wasm: ['build-pimoroni_cosmic_unicorn-browser/circuitpython.wasm'],
        module: 'js/boards/pimoroni_galactic_unicorn.mjs',
        ui: 'js/ui/boards/pimoroni_galactic_unicorn.mjs',
        art: null,
        speakerEnablePin: 22,        // the amplifier enable: sound only while it's high
        options: {},
        attach: { kind: 'cosmic' },
        demoBase: 'boards/pimoroni_galactic_unicorn/demos/',
        // Files every demo gets: the galactic_unicorn library, in lib/ as on a board.
        libs: { 'lib/galactic_unicorn.py': 'boards/pimoroni_galactic_unicorn/lib/galactic_unicorn.py' },
        demos: {
            rainbow: { title: 'Scrolling rainbow (buttons change it)', files: ['code.py'] },
            displayio_text: { title: 'displayio: scrolling label and a shape', files: ['code.py', 'lib/adafruit_ticks.py', 'lib/adafruit_bitmap_font/__init__.py', 'lib/adafruit_bitmap_font/bdf.py', 'lib/adafruit_bitmap_font/bitmap_font.py', 'lib/adafruit_bitmap_font/glyph_cache.py', 'lib/adafruit_bitmap_font/lvfontbin.py', 'lib/adafruit_bitmap_font/pcf.py', 'lib/adafruit_bitmap_font/ttf.py', 'lib/adafruit_display_text/__init__.py', 'lib/adafruit_display_text/bitmap_label.py', 'lib/adafruit_display_text/label.py', 'lib/adafruit_display_text/outlined_label.py', 'lib/adafruit_display_text/scrolling_label.py', 'lib/adafruit_display_text/text_box.py'] },
        },
    },
    {
        id: 'pimoroni_stellar_unicorn',
        name: 'Pimoroni Stellar Unicorn',
        maker: 'Pimoroni',
        chip: 'RP2040 (Pico W)',
        summary: '16x16 RGB LED matrix (256 LEDs), 9 buttons, light sensor, I2S speaker, Qw/ST, Wi-Fi (Pico W); the galactic_unicorn library\'s StellarUnicorn',
        features: ['stellar', '16x16', 'led matrix', 'matrix', 'rgb', 'pio', 'rp2pio', 'buttons', 'light sensor', 'speaker', 'audio', 'i2s',
            'wifi', 'i2c', 'rp2040', 'pico w', 'unicorn'],
        wasm: ['build-pimoroni_stellar_unicorn-browser/circuitpython.wasm'],
        module: 'js/boards/pimoroni_galactic_unicorn.mjs',
        ui: 'js/ui/boards/pimoroni_galactic_unicorn.mjs',
        art: null,
        speakerEnablePin: 22,        // the amplifier enable: sound only while it's high
        options: {},
        attach: { kind: 'stellar' },
        demoBase: 'boards/pimoroni_galactic_unicorn/demos/',
        // Files every demo gets: the galactic_unicorn library, in lib/ as on a board.
        libs: { 'lib/galactic_unicorn.py': 'boards/pimoroni_galactic_unicorn/lib/galactic_unicorn.py' },
        demos: {
            rainbow: { title: 'Scrolling rainbow (buttons change it)', files: ['code.py'] },
            displayio_text: { title: 'displayio: scrolling label and a shape', files: ['code.py', 'lib/adafruit_ticks.py', 'lib/adafruit_bitmap_font/__init__.py', 'lib/adafruit_bitmap_font/bdf.py', 'lib/adafruit_bitmap_font/bitmap_font.py', 'lib/adafruit_bitmap_font/glyph_cache.py', 'lib/adafruit_bitmap_font/lvfontbin.py', 'lib/adafruit_bitmap_font/pcf.py', 'lib/adafruit_bitmap_font/ttf.py', 'lib/adafruit_display_text/__init__.py', 'lib/adafruit_display_text/bitmap_label.py', 'lib/adafruit_display_text/label.py', 'lib/adafruit_display_text/outlined_label.py', 'lib/adafruit_display_text/scrolling_label.py', 'lib/adafruit_display_text/text_box.py'] },
        },
    },
    {
        id: 'adafruit_feather_rp2040_rfm',
        name: 'Adafruit Feather RP2040 RFM95',
        maker: 'Adafruit',
        chip: 'RP2040 + SX1276 (RFM95 LoRa)',
        summary: 'LoRa radio (RFM95, 915 MHz) on SPI, NeoPixel, red LED, BOOT button; radios in this page\'s tabs can talk to each other',
        features: ['lora', 'rfm95', 'rfm9x', 'sx1276', 'radio', 'feather', 'rp2040', 'neopixel', 'spi', 'i2c', 'stemma'],
        wasm: ['build-adafruit_feather_rp2040_rfm-browser/circuitpython.wasm'],
        module: 'js/boards/adafruit_feather_rp2040_rfm.mjs',
        ui: 'js/ui/boards/adafruit_feather_rp2040_rfm.mjs',
        art: null,
        options: {},
        demoBase: 'boards/adafruit_feather_rp2040_rfm/demos/',
        demos: {
            ping: { title: 'LoRa ping: BOOT sends, packets received light the NeoPixel', files: ['code.py', 'lib/adafruit_rfm9x.py', 'lib/neopixel.py'] },
        },
    },
    {
        id: 'adafruit_feather_rp2040_rfm69',
        name: 'Adafruit Feather RP2040 RFM69',
        maker: 'Adafruit',
        chip: 'RP2040 + SX1231 (RFM69 FSK)',
        summary: 'FSK packet radio (RFM69HCW, 915 MHz) on SPI, NeoPixel, red LED, BOOT button; radios in this page\'s tabs can talk to each other',
        features: ['rfm69', 'sx1231', 'fsk', 'packet radio', 'radio', 'feather', 'rp2040', 'neopixel', 'spi', 'i2c', 'stemma'],
        wasm: ['build-adafruit_feather_rp2040_rfm-browser/circuitpython.wasm'],
        module: 'js/boards/adafruit_feather_rp2040_rfm.mjs',
        ui: 'js/ui/boards/adafruit_feather_rp2040_rfm.mjs',
        art: null,
        options: {},
        attach: { radio: 'rfm69' },   // the same board definition, with the RFM69 version's radio
        demoBase: 'boards/adafruit_feather_rp2040_rfm/demos/',
        demos: {
            ping69: { title: 'RFM69 ping: BOOT sends, packets received light the NeoPixel', files: ['code.py', 'lib/adafruit_rfm69.py', 'lib/neopixel.py'] },
        },
    },
    {
        id: 'generic',
        name: 'Generic WASM board',
        maker: 'CircuitPython WASM port',
        chip: 'WebAssembly',
        summary: "The port's own board: a 480x360 framebuffer display, pins and buses for wiring parts in code",
        features: ['display', 'framebuffer', 'i2c', 'spi', 'gpio'],
        wasm: ['build-browser/circuitpython.wasm', 'build-browser-sdk34/circuitpython.wasm'],
        nodeWasm: ['build-standard/circuitpython.wasm', 'build-standard-sdk34/circuitpython.wasm'],
        module: null,
        ui: 'js/ui/boards/generic.mjs',
        canvas: true,
        options: {},
        demoBase: null,
        demos: {
            hello: { title: 'Hello', source: 'import board, time\nprint("Hello from CircuitPython!")\nprint(dir(board))\n' },
        },
    },
];

export const byId = (id) => BOARDS.find((b) => b.id === id) || null;

/** Boards whose name, maker, chip, summary or features contain every word of `text`. */
export function filterBoards(text) {
    const words = String(text || '').toLowerCase().split(/\s+/).filter(Boolean);
    return BOARDS.filter((b) => {
        const hay = [b.id, b.name, b.maker, b.chip, b.summary, ...b.features].join(' ').toLowerCase();
        return words.every((w) => hay.includes(w));
    });
}
