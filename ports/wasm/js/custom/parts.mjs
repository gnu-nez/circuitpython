// js/custom/parts.mjs — the parts a custom board (js/custom/board.mjs) can have: each a descriptor of
// the device model it attaches (js/devices/), its pins and their roles, its bus, options and defaults.
//   pins     { role: 'digital' | 'analog' | 'touch' } ('?' after it: optional), by the part's own names
//   bus      'i2c' (an address on an I2C bus: the board's, or its own scl/sda pins) or 'spi' (a chip
//            select and its other pins on the board's SPI bus)
//   address  the default I2C address, addresses: the ones it can have
//   options  name -> default
//   attach(bus, gpio, options, { address, scl }) -> the device: gpio is { role: pin number }
//   controls the page's controls and indicators for it (js/ui/parts-card.mjs), each acting on the
//            device (in worker mode the page's copy, which passes what it's told on to the worker's):
//            { kind: 'hold', label, down(d), up(d) }  a button held down
//            { kind: 'button', label, act(d) }         a click
//            { kind: 'toggle', label(d), act(d) }      a click, its label the state
//            { kind: 'slider', label, min, max, step, unit, value(d), set(d, v) }
//            { kind: 'select', label, choices, value(d), set(d, v) }
//            { kind: 'led', value(d) }                 lit or not
//            { kind: 'pixels', value(d) }              [[r, g, b], ...]
//            { kind: 'display', size(d), version(d), paint(d, rgba), touch(d, fx, fy) }  a screen (painted when
//                                                      its version changes); touched where it's pressed, if it can be
import { Button } from '../devices/button.mjs';
import { Jumper, SignalGenerator, AnalogSignal } from '../devices/signal.mjs';
import { I2CController } from '../devices/i2c_controller.mjs';
import { SPIController } from '../devices/spi_controller.mjs';
import { PS2Keyboard } from '../devices/ps2_keyboard.mjs';
import { DVIMonitor, DVI_SCREEN } from '../devices/dvi_monitor.mjs';
import { OV5640 } from '../devices/ov5640.mjs';
import { Esp32Spi } from '../devices/esp32spi.mjs';
import { NeoKey1x4 } from '../devices/neokey.mjs';
import { SharpMemoryDisplay } from '../devices/sharp_memory.mjs';
import { Hub75Panel } from '../devices/hub75.mjs';
import { UsbKeyboard } from '../devices/usb_devices.mjs';
import { SpiTft } from '../devices/featherwings.mjs';
import { LED } from '../devices/led.mjs';
import { RotaryEncoder } from '../devices/encoder.mjs';
import { NeoPixelStrip } from '../devices/neopixel.mjs';
import { AnalogSource } from '../devices/analog.mjs';
import { SlideSwitch } from '../devices/switch.mjs';
import { TouchPad } from '../devices/touchpad.mjs';
import { LIS3DH, ORIENTATIONS } from '../devices/lis3dh.mjs';
import { I2C_PARTS, WINGS, attachWing } from '../devices/sensors.mjs';
import { SSD1306 } from '../devices/ssd1306.mjs';
import { SSD1327 } from '../devices/ssd1327.mjs';
import { MCP2515 } from '../devices/mcp2515.mjs';
import { DS18B20 } from '../devices/ds18b20.mjs';

export const PARTS = {
    button: {
        title: 'Push button (pressed: the pin reads low, unless active_low is false)', pins: { pin: 'digital' },
        options: { active_low: true },
        attach: (bus, g, o) => bus.addPinDevice(new Button(g.pin, { activeLow: o.active_low })),
        controls: [{ kind: 'hold', label: 'Press', down: (d) => d.press(), up: (d) => d.release() }],
    },
    led: {
        title: 'LED (with its resistor), lit when the pin is high (or low: active_low)', pins: { pin: 'digital' },
        options: { active_low: false },
        attach: (bus, g, o) => bus.addPinDevice(new LED(g.pin, { activeLow: o.active_low })),
        controls: [{ kind: 'led', value: (d) => d.on }],
    },
    jumper: {
        title: 'Jumper wire from one board pin to another (its levels, and a PWM output\'s wave, reach the other: countio, frequencyio)',
        pins: { from: 'digital', to: 'digital' },
        attach: (bus, g) => bus.addPinDevice(new Jumper(g.from, g.to)),
    },
    signal_generator: {
        title: 'Signal generator: a square wave on a pin (its frequency and duty)', pins: { out: 'digital' },
        options: { frequency: 1000, duty: 32768 },
        attach: (bus, g, o) => bus.addPinDevice(new SignalGenerator(g.out, { frequency: o.frequency, duty: o.duty })),
        controls: [{ kind: 'slider', label: 'Frequency', min: 1, max: 100000, step: 1, unit: 'Hz', value: (d) => d.frequency, set: (d, v) => d.set({ frequency: v }) },
            { kind: 'toggle', label: (d) => (d.on ? 'On' : 'Off'), act: (d) => d.set({ on: !d.on }) }],
    },
    analog_signal: {
        title: 'Analog signal: a sine, triangle, square or steady level on an analog pin (analogio, analogbufio)', pins: { pin: 'analog' },
        options: { shape: 'sine', frequency: 100, amplitude: 1, offset: 0.5 },
        attach: (bus, g, o) => bus.addPinDevice(new AnalogSignal(g.pin, { shape: o.shape, frequency: o.frequency, amplitude: o.amplitude, offset: o.offset })),
        controls: [{ kind: 'select', label: 'Shape', choices: ['sine', 'triangle', 'square', 'dc'], value: (d) => d.shape, set: (d, v) => d.set({ shape: v }) },
            { kind: 'slider', label: 'Frequency', min: 1, max: 5000, step: 1, unit: 'Hz', value: (d) => d.frequency, set: (d, v) => d.set({ frequency: v }) },
            { kind: 'slider', label: 'Amplitude', min: 0, max: 1, step: 0.01, unit: '', value: (d) => d.amplitude, set: (d, v) => d.set({ amplitude: v }) }],
    },
    i2c_controller: {
        title: 'I2C controller: another device that talks to the board as an I2C target (i2ctarget)', pins: { scl: 'digital', sda: 'digital' },
        attach: (bus, g) => bus.addPinDevice(new I2CController(g.scl, g.sda)),
    },
    spi_controller: {
        title: 'SPI controller: another device that clocks transfers to the board as an SPI target (spitarget)',
        pins: { sck: 'digital', mosi: 'digital', miso: 'digital', cs: 'digital' },
        attach: (bus, g) => bus.addPinDevice(new SPIController(g.sck, g.mosi, g.miso, g.cs)),
    },
    ps2_keyboard: {
        title: 'PS/2 keyboard (ps2io): type text, and it answers the board\'s commands', pins: { data: 'digital', clock: 'digital' },
        attach: (bus, g) => bus.addPinDevice(new PS2Keyboard(g.data, g.clock)),
        controls: [{ kind: 'button', label: 'Type "Hello"', act: (d) => d.type('Hello') }],
    },
    st7789: {
        title: 'ST7789 240x240 TFT on SPI (as the 1.3" and 1.54" breakouts: the glass shows controller rows 80-319, the drivers\' rowstart=80)',
        bus: 'spi', pins: { cs: 'digital', dc: 'digital' }, options: {},
        attach: (bus, g, o, { sck }) => {
            const tft = new SpiTft({ cs: g.cs, dc: g.dc, width: 240, height: 320, clock: sck ?? undefined });
            tft.window = { x: 0, y: 80, w: 240, h: 240 };       // (the panel's glass on the controller's 240x320 memory)
            bus.addSPI(tft);
            return tft;
        },
        controls: [{ kind: 'display', size: () => [240, 240], version: (d) => `${d.updates}:${d.on}`,
            paint: (d, px) => {
                const f = d.tft.frame, on = d.on, W = d.tft.width, win = d.window;
                for (let y = 0; y < win.h; y++) for (let x = 0; x < win.w; x++) {
                    const v = on ? f[(win.y + y) * W + win.x + x] : 0, o = (y * win.w + x) * 4;
                    px[o] = ((v >> 11) & 31) * 255 / 31; px[o + 1] = ((v >> 5) & 63) * 255 / 63; px[o + 2] = (v & 31) * 255 / 31; px[o + 3] = 255;
                }
            } }],
    },
    usb_keyboard: {
        title: 'USB keyboard on the board\'s USB host port (usb_host, max3421e): a boot-protocol HID keyboard', pins: {}, options: {},
        attach: (bus) => { const k = new UsbKeyboard(); (bus.usbDevices ||= []).push(k); return k; },
        controls: [{ kind: 'button', label: 'Type "hello"', act: (d) => d.type('hello\n') }],
    },
    hub75: {
        title: 'HUB75 RGB LED matrix (rgbmatrix: Protomatter): 64x32, 32x16, 64x64 or 32x32', pins: {},
        options: { size: { values: ['64x32', '32x16', '64x64', '32x32'], default: '64x32' } },
        attach: (bus, g, o) => { const [w, h] = (o.size || '64x32').split('x').map(Number); return bus.addPinDevice(new Hub75Panel({ width: w, height: h })); },
        controls: [{ kind: 'display', size: (d) => [d.width * 4, d.height * 4], version: (d) => d.frames,
            paint: (d, px) => { const W = d.width * 4; for (let y = 0; y < d.height * 4; y++) for (let x = 0; x < W; x++) { const o = (y * W + x) * 4, on = (x % 4 < 3) && (y % 4 < 3), [r, g, b] = d.pixel(x >> 2, y >> 2); px[o] = on ? r : 0; px[o + 1] = on ? g : 0; px[o + 2] = on ? b : 0; px[o + 3] = 255; } } }],
    },
    sharp_memory: {
        title: 'Sharp Memory LCD on SPI (its chip select active high): 144x168, 168x144 or 400x240', bus: 'spi',
        pins: { cs: 'digital' }, options: { size: { values: ['144x168', '168x144', '400x240'], default: '144x168' } },
        attach: (bus, g, o, { sck }) => {
            const [w, h] = (o.size || '144x168').split('x').map(Number);
            const d = new SharpMemoryDisplay({ cs: g.cs, width: w, height: h });
            if (sck !== null && sck !== undefined) d.clockPin = sck;
            return bus.addSPI(d);
        },
        controls: [{ kind: 'display', size: (d) => [d.width, d.height], version: (d) => d.updates,
            paint: (d, px) => { for (let i = 0; i < d.pixels.length; i++) { const v = d.pixels[i] ? 0xd8 : 0x20; px[i * 4] = v; px[i * 4 + 1] = v; px[i * 4 + 2] = d.pixels[i] ? 0xd0 : 0x20; px[i * 4 + 3] = 255; } } }],
    },
    neokey1x4: {
        title: 'NeoKey 1x4 (seesaw, I2C 0x30-0x33): four keys with NeoPixels', bus: 'i2c', address: 0x30, addresses: [0x30, 0x31, 0x32, 0x33],
        pins: {}, options: {},
        attach: (bus, g, o, { address, scl }) => bus.addI2C(address, new NeoKey1x4({ address }), scl === null ? {} : { bus: scl }),
        controls: [0, 1, 2, 3].map((i) => ({ kind: 'button', label: `Key ${i + 1}`, act: (d) => { d.press(i); setTimeout(() => d.release(i), 200); } })),
    },
    airlift: {
        title: 'AirLift (ESP32 co-processor): Wi-Fi over SPI (adafruit_esp32spi), or Bluetooth over UART (adafruit_airlift start_bluetooth: _bleio HCI)',
        bus: 'spi', pins: { cs: 'digital', busy: 'digital', reset: 'digital', gpio0: 'digital', tx: 'digital', rx: 'digital' }, options: {},
        attach: (bus, g, o, { sck }) => bus.addSPI(bus.addPinDevice(new Esp32Spi({ cs: g.cs, busy: g.busy, reset: g.reset, gpio0: g.gpio0, uartTx: g.tx, uartRx: g.rx, clock: sck ?? null }))),
    },
    ov5640: {
        title: 'OV5640 camera (I2C 0x3C to set it up; its picture through imagecapture on 8 sequential data pins from data0)', bus: 'i2c', address: 0x3c, addresses: [0x3c],
        pins: { data0: 'digital', pclk: 'digital', vsync: 'digital', href: 'digital' }, options: {},
        attach: (bus, g, o, { address, scl }) => {
            const cam = new OV5640({ address });
            cam.data0 = g.data0; cam.pclk = g.pclk; cam.vsync = g.vsync; cam.href = g.href;
            (bus.cameras ||= []).push(cam);
            return bus.addI2C(address, cam, scl === null ? {} : { bus: scl });
        },
        // (The computer's webcam as the camera's picture, on the page: js/ui/webcam.mjs, loaded when clicked.)
        controls: [{ kind: 'button', label: 'Use webcam', act: async (d) => (await import('../ui/webcam.mjs')).startWebcam(d) },
            { kind: 'button', label: 'Test pattern', act: async (d) => (await import('../ui/webcam.mjs')).stopWebcam(d) }],
    },
    dvi_monitor: {
        title: 'DVI monitor: shows the picture a board sends out through picodvi (the HSTX pins, GPIO12-19)', pins: {},
        attach: (bus) => bus.addPinDevice(new DVIMonitor()),
        controls: [{ kind: 'display', size: () => DVI_SCREEN, version: (d) => d.frames, paint: (d, px) => d.paint(px) }],
    },
    rotary_encoder: {
        title: 'Rotary encoder (A, B and an optional push switch)', pins: { a: 'digital', b: 'digital', button: 'digital?' },
        options: { detents_per_turn: 20 },
        // (Told of each pin read, as the CPX's is: a turn's quarter steps are applied as the program reads the A pin.)
        attach: (bus, g, o) => bus.addReadListener(bus.addPinDevice(new RotaryEncoder(g.a, g.b, { detentsPerTurn: o.detents_per_turn, switchPin: g.button ?? null }))),
        controls: [{ kind: 'button', label: '⟲ one detent', act: (d) => d.turn(-1) }, { kind: 'button', label: '⟳ one detent', act: (d) => d.turn(1) },
            { kind: 'hold', label: 'Press', down: (d) => d.press(true), up: (d) => d.press(false), when: (g) => g.button !== undefined }],
    },
    neopixel_strip: {
        title: 'NeoPixel strip or ring (WS2812)', pins: { data: 'digital' },
        options: { count: 8, order: 'GRB' },
        attach: (bus, g, o) => bus.addPinDevice(new NeoPixelStrip(g.data, o.count, { order: o.order })),
        controls: [{ kind: 'pixels', value: (d) => d.shown() }],
    },
    potentiometer: {
        title: 'Potentiometer (its wiper on an analog pin)', pins: { wiper: 'analog' },
        options: { volts: 1.65 },
        attach: (bus, g, o) => bus.addPinDevice(new AnalogSource(g.wiper, o.volts)),
        controls: [{ kind: 'slider', label: 'Wiper', min: 0, max: 3.3, step: 0.01, unit: 'V', value: (d) => d.volts, set: (d, v) => d.set(v) }],
    },
    slide_switch: {
        title: 'Slide switch', pins: { pin: 'digital' }, options: {},
        attach: (bus, g) => bus.addPinDevice(new SlideSwitch(g.pin)),
        controls: [{ kind: 'toggle', label: (d) => `Slide (${d.position})`, act: (d) => d.toggle() }],
    },
    touch_pad: {
        title: 'Capacitive touch pad (touchio)', pins: { pin: 'touch' }, options: {},
        attach: (bus, g) => bus.addReadListener(bus.addPinDevice(new TouchPad(g.pin))),
        controls: [{ kind: 'hold', label: 'Touch', down: (d) => d.touch(true), up: (d) => d.touch(false) }],
    },
    lis3dh: {
        title: 'LIS3DH accelerometer (I2C, 0x18 or 0x19)', bus: 'i2c', address: 0x18, addresses: [0x18, 0x19],
        pins: { int1: 'digital?' }, options: {},
        attach: (bus, g, o, { address, scl }) => bus.addI2C(address, new LIS3DH({ int1Pin: g.int1 ?? null }), scl === null ? {} : { bus: scl }),
        controls: [{ kind: 'select', label: 'Lying', choices: Object.keys(ORIENTATIONS), value: (d) => d.orientation || 'upright', set: (d, v) => { d.setOrientation(v); d.orientation = v; } },
            { kind: 'button', label: 'Tap', act: (d) => d.tap() }, { kind: 'button', label: 'Double tap', act: (d) => d.tap({ double: true }) }],
    },
};

// The I2C sensors' controls: their readings, as sliders.
const field = (label, key, min, max, step, unit) => ({ kind: 'slider', label, min, max, step, unit, value: (d) => d[key], set: (d, v) => { d[key] = v; } });
const SENSOR_CONTROLS = {
    soil: [{ kind: 'slider', label: 'Moisture', min: 200, max: 2000, step: 10, unit: '', value: (d) => d.moisture, set: (d, v) => d.setMoisture(v) }, field('Temperature', 'celsius', -10, 50, 0.5, '°C')],
    mcp9600: [field('Hot junction', 'celsius', -50, 500, 1, '°C'), field('Ambient', 'ambient', -10, 50, 0.5, '°C')],
    si7021: [field('Temperature', 'celsius', -10, 50, 0.5, '°C'), field('Humidity', 'humidity', 0, 100, 1, '%')],
    aht20: [field('Temperature', 'celsius', -10, 50, 0.5, '°C'), field('Humidity', 'humidity', 0, 100, 1, '%')],
    mcp9808: [field('Temperature', 'celsius', -40, 125, 0.25, '°C')],
    pcf8523: [],
    is31fl3731: [{ kind: 'display', size: (d) => [d.width, d.height], version: (d) => String(d.updates), paint: (d, rgba) => d.paint(rgba) }],
    aw9523: [...Array(16).keys()].map((p) => ({ kind: 'hold', label: `${p < 8 ? 'P0' : 'P1'}_${p & 7}`, down: (d) => d.setInput(p, 0), up: (d) => d.setInput(p, 1) })),
    max17048: [field('Battery', 'volts', 3.0, 4.3, 0.01, 'V'), field('Charge', 'percent', 0, 100, 1, '%')],
    stcc4: [field('CO₂', 'co2', 400, 5000, 10, 'ppm'), field('Temperature', 'celsius', -10, 50, 0.5, '°C'), field('Humidity', 'humidity', 0, 100, 1, '%')],
    gamepad: ['X', 'Y', 'A', 'B', 'SELECT', 'START'].map((b) => ({ kind: 'hold', label: b, down: (d) => d.press(b), up: (d) => d.release(b) })),
};

// Every I2C sensor the guides use (js/devices/sensors.mjs), at its usual address.
for (const [type, p] of Object.entries(I2C_PARTS)) {
    PARTS[type] = {
        title: p.title, bus: 'i2c', address: p.address, addresses: [p.address], pins: {}, options: {}, controls: SENSOR_CONTROLS[type] || [],
        attach: (bus, g, o, { address, scl }) => { const dev = p.make(o); bus.addI2C(address, dev, scl === null ? {} : { bus: scl }); return dev; },
    };
}

// SSD1306 OLEDs on I2C (adafruit_displayio_ssd1306, through i2cdisplaybus): the screen on the Parts card.
const OLED_SCREEN = { kind: 'display', size: (d) => [d.width, d.height], version: (d) => `${d.updates}:${d.on}:${d.inverse}:${d.contrast}`, paint: (d, rgba) => d.paint(rgba) };
for (const [type, title, height, addresses] of [['ssd1306', 'SSD1306 OLED, 128x64 (I2C 0x3D, or 0x3C by its jumper)', 64, [0x3D, 0x3C]],
    ['ssd1306_128x32', 'SSD1306 OLED, 128x32 (I2C 0x3C)', 32, [0x3C, 0x3D]]]) {
    PARTS[type] = {
        title, bus: 'i2c', address: addresses[0], addresses, pins: {}, options: {}, controls: [OLED_SCREEN],
        attach: (bus, g, o, { address, scl }) => { const dev = new SSD1306({ width: 128, height }); bus.addI2C(address, dev, scl === null ? {} : { bus: scl }); return dev; },
    };
}

// An SSD1327 grayscale OLED on I2C (adafruit_ssd1327): its screen on the Parts card.
PARTS.ssd1327 = {
    title: 'SSD1327 grayscale OLED, 128x128 (I2C 0x3D, or 0x3C by its jumper)', bus: 'i2c', address: 0x3D, addresses: [0x3D, 0x3C], pins: {}, options: {},
    controls: [{ kind: 'display', size: (d) => [d.width, d.height], version: (d) => `${d.updates}:${d.on}:${d.mode}:${d.contrast}`, paint: (d, rgba) => d.paint(rgba) }],
    attach: (bus, g, o, { address, scl }) => { const dev = new SSD1327(); bus.addI2C(address, dev, scl === null ? {} : { bus: scl }); return dev; },
};

// An MCP2515 CAN controller on SPI (adafruit_mcp2515: the PiCowbell CAN Bus, the CAN FeatherWing).
PARTS.mcp2515 = {
    title: 'MCP2515 CAN controller (SPI)', bus: 'spi', pins: { cs: 'digital' }, options: {}, controls: [],
    attach: (bus, g, o, { sck }) => { const dev = new MCP2515({ cs: g.cs, clock: sck ?? undefined }); bus.addSPI(dev); bus.addPinDevice(dev); return dev; },
};

// A DS18B20 temperature sensor on a OneWire line (onewireio, adafruit_onewire and adafruit_ds18x20).
PARTS.ds18b20 = {
    title: 'DS18B20 temperature sensor (OneWire)', pins: { data: 'digital' }, options: {},
    attach: (bus, g) => bus.addOneWire(g.data, new DS18B20()),
    controls: [field('Temperature', 'celsius', -55, 125, 0.5, '°C')],
};

// The FeatherWings' screens: a TFT's RGB565 frame (black while it's off), an e-paper's glass (black,
// white, red: it changes only at a refresh); the 3.5" TFT's TSC2007 touched where the screen is pressed.
const TFT_SCREEN = {
    kind: 'display', size: (d) => [d.display.width, d.display.height], version: (d) => `${d.display.updates}:${d.display.on}`,
    paint: (d, px) => {
        const f = d.display.tft.frame, on = d.display.on;
        for (let i = 0; i < f.length; i++) {
            const v = on ? f[i] : 0;
            px[i * 4] = ((v >> 11) & 31) * 255 / 31; px[i * 4 + 1] = ((v >> 5) & 63) * 255 / 63; px[i * 4 + 2] = (v & 31) * 255 / 31; px[i * 4 + 3] = 255;
        }
    },
    touch: (d, fx, fy) => d.touch?.touch(fx, fy),
};
const EPAPER_INK = [[25, 25, 28], [232, 230, 222], [196, 32, 32]];     // black, white, red
const EPAPER_SCREEN = {
    kind: 'display', size: (d) => [d.display.width, d.display.height], version: (d) => d.display.refreshCount,
    paint: (d, px) => {
        const g = d.display.glass;
        for (let i = 0; i < g.length; i++) { const c = EPAPER_INK[g[i]] || EPAPER_INK[1]; px[i * 4] = c[0]; px[i * 4 + 1] = c[1]; px[i * 4 + 2] = c[2]; px[i * 4 + 3] = 255; }
    },
};
const WING_CONTROLS = { tft35: [TFT_SCREEN], tft_gizmo: [TFT_SCREEN], eink42: [EPAPER_SCREEN] };

// The FeatherWings on SPI (their chip select, D/C and, for some, busy pins).
for (const [type, w] of Object.entries(WINGS)) {
    PARTS[type] = {
        title: w.title, bus: 'spi', pins: { cs: 'digital', dc: 'digital', busy: 'digital?' }, options: {}, controls: WING_CONTROLS[type] || [],
        attach: (bus, g, o, { scl, sck }) => attachWing(bus, type, { cs: g.cs, dc: g.dc, busy: g.busy ?? null, clock: sck ?? undefined, scl: scl ?? undefined }),
    };
}

/** A role's kind and whether it may be left out: 'digital?' -> { kind: 'digital', optional: true }. */
export function roleOf(spec) {
    return { kind: spec.replace(/\?$/, ''), optional: spec.endsWith('?') };
}
