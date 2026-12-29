# CircuitPython WASM simulator

**An independent, experimental project, not an official CircuitPython port**, and not supported or maintained by
Adafruit or the CircuitPython team.

CircuitPython 11.0.1 compiled to WebAssembly: real CircuitPython running simulated boards in your browser, or in
Node.js. Each board runs its own `board.c` and pin table, CircuitPython's own drivers, and the libraries its real
firmware freezes in, so a program written for the board runs here as it would there.

**Try it in your browser: [gnu-nez.github.io/circuitpython](https://gnu-nez.github.io/circuitpython/)**

**Or download it to run on your own computer: [the latest release](https://github.com/gnu-nez/circuitpython/releases)**
[![The latest release](https://img.shields.io/github/v/release/gnu-nez/circuitpython?include_prereleases&sort=date&label=download)](https://github.com/gnu-nez/circuitpython/releases)
(the `circuitpython-wasm-…zip` under its Assets; it needs Python 3, and `START-HERE.txt` inside says how to start it)

![The MagTag in the simulator: its e-paper showing a guide's "CLEAN" image, the board drawn with its pins, and the code editor and console beside it](readme/magtag.png)

## Fourteen boards

| Board | Chip | What's simulated |
| --- | --- | --- |
| Adafruit MagTag 2.9" Grayscale | ESP32-S2 | 4-gray e-paper, LIS3DH accelerometer, buttons, NeoPixels, light sensor, speaker, Wi-Fi |
| Adafruit Circuit Playground Express | SAMD21 | 10 NeoPixels, accelerometer, buttons, slide switch, touch pads, light and temperature sensors, microphone, speaker, IR |
| Adafruit Circuit Playground Bluefruit | nRF52840 | The Express's parts, with Bluetooth LE and a phone on the page |
| Adafruit PyPortal | SAMD51 + ESP32 | 3.2" touchscreen, ESP32 Wi-Fi coprocessor, SD card, sensors, speaker |
| Adafruit PyPortal Titano | SAMD51 + ESP32 | 3.5" touchscreen, the PyPortal's other parts |
| Pimoroni Galactic Unicorn | RP2040 (Pico W) | 53×11 RGB LED matrix driven by PIO, buttons, light sensor, I2S speaker |
| Pimoroni Cosmic Unicorn | RP2040 (Pico W) | 32×32 RGB LED matrix |
| Pimoroni Stellar Unicorn | RP2040 (Pico W) | 16×16 RGB LED matrix |
| Raspberry Pi Pico 2 W | RP2350 | Wi-Fi chip and its LED, GP0-GP28 for parts of your own |
| Raspberry Pi Pico 2 | RP2350 | The Pico 2 W without Wi-Fi: its LED on GP25, GP0-GP28 for parts of your own |
| Adafruit Fruit Jam | RP2350B + ESP32-C6 | DVI video out (its display starts at boot), 8 MB PSRAM, USB host (keyboard, mouse, microphone), TLV320DAC3100 audio to headphones and speaker, microSD, ESP32-C6 Wi-Fi coprocessor, NeoPixels, buttons, IR receiver |
| Adafruit Feather RP2040 RFM95 | RP2040 + SX1276 | LoRa radio, FeatherWings |
| Adafruit Feather RP2040 RFM69 | RP2040 + SX1231 | Packet radio, FeatherWings |
| Generic WASM board | WebAssembly | A framebuffer display, pins and buses for parts wired in code |

And any of them as the base of **a board of your own**, with parts wired to its pins.

## What it does

- **CircuitPython itself, not an imitation.** Its VM, supervisor, safe mode, status LED and status bar, auto-reload
  and drivers, built for WebAssembly. A fidelity check compares each board with its real firmware: the same modules, settings and frozen
  libraries.
- **Hardware you can see and handle.** E-paper that refreshes as e-paper does, touchscreens to press, LED matrices,
  NeoPixels, buttons and switches to click, the board's pose to drag in 3D (or shake and tap) for its accelerometer,
  sliders for light, temperature and sound, and a wiring view with every pin's level as it changes.
- **Over 40 parts to wire on**, from rotary encoders to OLEDs, sensors, cameras and CAN controllers
  ([the list below](#parts-and-sensors)): on a board of your own, on the Circuit Playground's pads, or as
  FeatherWings. A Crickit attaches itself when a program looks for one.
- **Boards that talk to each other.** Two browser tabs: LoRa, packet radio, Bluetooth LE and infrared between them.
  A phone on the page, like Adafruit's Bluefruit Connect app. Wi-Fi through the browser, a local relay, or offline
  stand-ins for the web services Adafruit's Learning Guides use. Boards find each other by mDNS.
- **The web workflow.** On every board whose firmware has it (the Wi-Fi boards and the AirLift ones), CircuitPython's
  own web pages: the file browser, the serial console and the display, in your real browser through the local relay
  or the MCP server.
- **A board's own limits, if you want them.** Its real memory (a program that runs out on the board runs out here),
  and a speed setting that runs it at about the real chip's pace.
- **A drive like CIRCUITPY.** A FAT drive that CircuitPython formats and guards, kept in your browser between
  visits, downloadable as a disk image a computer can open, and loadable from one; an SD card on boards with a slot.
- **A library installer.** Run a program that imports a library the board doesn't have, and the page offers it from
  the Adafruit bundle, with what it needs, installed into `/lib` as circup does.
- **A logic analyzer** on any pin, decoding I2C, SPI, UART and NeoPixel data.
- **A Python debugger** in the page (breakpoints, stepping, arguments and globals, evaluating expressions) and in
  VS Code, in browsers with JSPI (current Chrome, Edge, Firefox and Safari).
- **Real pins over USB:** a simulated board's outputs mirrored on a real board's pins, through Web Serial.
- **An MCP server**, so an AI assistant can run a simulated board: its files, code, buttons, sensors, display
  and pins.
- **Node.js too.** The same boards run without a browser, from the command line (`sim_tests/run_py.mjs`), in the
  tests and in the MCP server.
- **A page you arrange.** Cards to drag, fold, or pop out into their own windows; light and dark themes; a code
  editor with syntax colouring; the board runs in a worker, so the page stays responsive.

## A closer look

### A board of your own

Choose a base board, add parts, wire each to a pin, and open it: the page becomes that board, with a card for its
parts. Here a Pico 2 W has a rotary encoder, an SSD1306 OLED, a 12-pixel NeoPixel ring, a potentiometer and an AHT20
sensor; the four libraries its program imports came from the library installer. A board of your own is saved in
the browser, and shared as a link or a file.

![A custom board in the simulator: a Pico 2 W drawn with its pins, a Parts card below it with a rotary encoder's buttons, an OLED showing the dial's position and the room's temperature, a ring of NeoPixels with one lit orange, a potentiometer's slider and the AHT20's temperature and humidity sliders, and the code and console beside them](readme/custom-board.png)

The wiring view draws each part on the pins it's wired to, with each pin's level as the program runs:

![The wiring view for that board: the RP2350 in the middle, the Wi-Fi chip's pins and the I2C bus on the left, the free header pins and each part (encoder, OLED, ring, potentiometer, sensor) on the right with their pins' levels](readme/custom-wiring.png)

### Parts on the pads, and a Crickit

The Circuit Playground Express with a rotary encoder on its A2 and A3 pads (drag the dial to turn it), sitting on a
Crickit: the program turns the Crickit's servo and motor as the encoder turns, and lights the NeoPixels to match.

![A Circuit Playground Express drawn on a Crickit with six NeoPixels lit blue, beside the Parts card: a rotary encoder dial turned six detents, and the Crickit's panel with servo 1 at 108 degrees and motor 1 at 0.60](readme/cpx-crickit.png)

### Screens

Displays are drawn from what the controller chip is told, as the real one would show it: here the PyPortal's
touchscreen following a finger, and the Galactic Unicorn's LED matrix, driven by the RP2040's PIO.

![The PyPortal's 3.2-inch touchscreen showing "Hello from the PyPortal" and a yellow dot where it was touched, with its light and temperature sliders](readme/pyportal.png)

![The Galactic Unicorn's LED matrix running a rainbow, with the wiring view below showing each pin's level](readme/galactic-unicorn.png)

### Radios

Boards in two tabs of the same browser hear each other: LoRa and packet radio between Feathers, Bluetooth LE
between any two boards with it. A phone on the page connects to a board's Bluetooth services as Adafruit's
Bluefruit Connect app does: UART text both ways, the control pad's buttons and a colour.

![The Bluetooth LE card: a board advertising as PhoneTest, connected to the page's phone, which sent "hello phone" and got back "HELLO PHONE", with the control pad buttons and a colour picker](readme/ble-phone.png)

### Seeing what happened

The logic analyzer records any pins and decodes what crosses them; a program can set its probes and start it from
comments in `code.py`:

![The logic analyzer decoding an I2C conversation on the MagTag's SDA pin](readme/logic-analyzer.png)

The debugger stops at a breakpoint and shows where, the call stack, the function's arguments and the globals, and
evaluates an expression there:

![The debugger stopped at line 5 of code.py inside average(), showing the stack, the readings argument and the globals, with sum(readings) / len(readings) evaluated to 22.375](readme/debugger.png)

### Libraries

A program that imports libraries the board doesn't have gets them offered, each after what it needs:

![The library installer's dialog listing the libraries a program needs (neopixel, adafruit_displayio_ssd1306, adafruit_register, adafruit_ahtx0, adafruit_bitmap_font, adafruit_ticks, adafruit_display_text), from the Adafruit bundle, with Install into /lib and Cancel](readme/library-installer.png)

## Parts and sensors

Everything the simulator models, at the level CircuitPython's drivers and Adafruit's libraries use it: registers
and commands for chips, levels and timing for pins.

| Kind | Parts |
| --- | --- |
| Displays | E-paper (SSD1680, IL0373; a 4.2" SSD1683 tri-colour e-ink), TFTs (ILI9341, HX8357, ST7789 240×240, the TFT Gizmo), OLEDs (SSD1306 128×64 and 128×32, SSD1327 128×128 grayscale), Sharp Memory LCDs, HUB75 RGB LED matrices (rgbmatrix), the IS31FL3731 CharliePlex matrix, Pimoroni's Unicorn matrices, a DVI monitor (picodvi) |
| Inputs | Push buttons, slide switches, rotary encoders (with a push switch), potentiometers, capacitive touch pads, resistive touchscreens and the TSC2007 touch controller, the NeoKey 1x4, the Mini I2C Gamepad, a PS/2 keyboard, a USB keyboard and mouse on a USB host port, infrared remotes (Adafruit's Mini Remote; NEC, Sony, Samsung and Philips RC5 codes) |
| Sensors | LIS3DH accelerometer, AHT20 and Si7021 (temperature and humidity), MCP9808 and ADT7410 (temperature), MCP9600 thermocouple amplifier, DS18B20 on OneWire, STEMMA soil sensor, Sensirion STCC4 CO₂, MAX17048 LiPo fuel gauge, light sensors, thermistors, a PDM microphone (or your computer's microphone), a USB microphone on a USB host port |
| Outputs | LEDs, NeoPixel strips and rings, speakers (PWM, DAC and I2S, through your computer's sound), the TLV320DAC3100 audio DAC (the Fruit Jam's headphones and speaker), the Crickit (servos, DC motors, steppers, drives, signal pins, touch pads, NeoPixels, speaker), the AW9523 GPIO expander and LED driver, an infrared LED |
| Radios and networks | Wi-Fi (the ESP32-S2's own, an ESP32 coprocessor or AirLift through adafruit_esp32spi, the Pico W's CYW43439; a program's server, the board's own access point, raw ICMP sockets, mDNS, the web workflow), Bluetooth LE (the nRF52840's own, or an AirLift's), LoRa (SX1276: RFM95, the LoRa FeatherWing), packet radio (SX1231: RFM69), ESP-NOW, CAN (canio, or an MCP2515 on SPI) |
| Storage and time | The CIRCUITPY drive, SD cards, a PC floppy drive (floppyio), the PCF8523 real-time clock |
| Camera | OV5640 (imagecapture), showing a test pattern or your webcam |
| USB | A board's USB devices (HID keyboard, mouse and consumer control, MIDI, serial, audio, video), seen by a simulated computer at the other end of the cable |
| Test equipment | A jumper wire between pins, a signal generator, an analog signal (sine, triangle, square or steady), an I2C controller and an SPI controller for a board acting as a target, the logic analyzer |

## Run it yourself

The hosted page above needs nothing installed. To run it from your own computer (which also gives the logic
analyzer its precise clock), download it from [the Releases page](https://github.com/gnu-nez/circuitpython/releases):
each release has the simulator as a zip. Extract it and run its start script (`START-HERE.txt` inside says how; it
needs Python 3). Or build it as [`ports/wasm/README.md`](../ports/wasm/README.md) describes and serve `ports/wasm`
with `tools/serve.py`.

## Tested

Every change builds all 14 targets and runs every test, twice: once with Node 22 and Electron 33, once with Node 26 and
Electron 45 ([the workflow](workflows/wasm-port.yml)). The tests cover each board's own test suite, CircuitPython's
own tests where they apply, the page in a real browser, the MCP server, the website as it's published, and the download as a release has it. The page
tests run again in Firefox and in WebKit (Safari's engine), and the website is published only when everything passes.

## Documentation

- [`ports/wasm/README.md`](../ports/wasm/README.md): building, the page, the tests, the architecture
- [`ports/wasm/mcp/README.md`](../ports/wasm/mcp/README.md): the MCP server
- [`ports/wasm/REAL-PINS.md`](../ports/wasm/REAL-PINS.md): real pins over USB
- [`ports/wasm/REVIEW-FINDINGS.md`](../ports/wasm/REVIEW-FINDINGS.md): the code review, finding by finding

## Credits

- [CircuitPython](https://github.com/adafruit/circuitpython) (Adafruit and its contributors) and
  [MicroPython](https://github.com/micropython/micropython) (Damien P. George and its contributors). This
  repository is a fork of CircuitPython; the simulator lives in `ports/wasm`.
- [johnnohj](https://github.com/johnnohj)'s CircuitPython WebAssembly port, where this one began.
- Board artwork from Adafruit's Fritzing library (CC BY-SA 3.0), also in the screenshots above.
- Full credits in [`ports/wasm/README.md`](../ports/wasm/README.md#credits); the licences of everything built
  into the firmware on the hosted site's licences page.
- Written with Claude.

## Licence

MIT, as CircuitPython ([`LICENSE`](../LICENSE)); code from other projects keeps its own licence.

The rest of this repository is CircuitPython itself: its own README is [`README.rst`](../README.rst).
