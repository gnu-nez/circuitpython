// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/ui/wiring-view.mjs — every board's wiring: the chip in the middle and a
// line from each of its pins to the part on the board it's connected to,
// with what's on the line now (high or low, bus activity, an analog
// voltage).  Signals are named as CircuitPython's `board` module names them.
//
// wiringFor(entryId, devices) gives a board's description; createWiringView
// draws it.  The page (board.html) mounts it for every board that has one.

import { PINS as MAGTAG } from '../boards/adafruit_magtag_2.9_grayscale.mjs';
import { PINS as CPX } from '../boards/circuitplayground_express.mjs';
import { PINS as CPB } from '../boards/circuitplayground_bluefruit.mjs';
import { PINS as PYPORTAL } from '../boards/adafruit_pyportal.mjs';
import { PINS as UNICORN } from '../boards/pimoroni_galactic_unicorn.mjs';
import { PINS as FEATHER } from '../boards/adafruit_feather_rp2040_rfm.mjs';
import { PINS as PICO2W, HEADER as PICO2W_HEADER } from '../boards/raspberry_pi_pico2_w.mjs';
import { PINS as PICO2 } from '../boards/raspberry_pi_pico2.mjs';
import { PINS as FRUITJAM } from '../boards/adafruit_fruit_jam.mjs';

const SVG = 'http://www.w3.org/2000/svg';
function el(tag, attrs, parent, text) {
    const e = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (text !== undefined) e.textContent = text;
    if (parent) parent.append(e);
    return e;
}

const gpio = (n) => `GPIO${n}`;
const samd = (n) => (n < 32 ? `PA${String(n).padStart(2, '0')}` : `PB${String(n - 32).padStart(2, '0')}`);
const nrf = (n) => (n < 32 ? `P0.${String(n).padStart(2, '0')}` : `P1.${String(n - 32).padStart(2, '0')}`);   // as Nordic writes them
const volts = (d) => (d && typeof d.volts === 'number' ? () => d.volts : null);

// kind of a signal: 'out' (the MCU drives it) and 'in' show the level; 'an'
// an analog voltage; 'bus' activity on the group's bus ('i2c', 'spi',
// 'pixels'); 'pio' a state machine drives it, 'hstx' the RP2350's HSTX
// (both too fast to show).
function circuitPlayground(P, dev, bluefruit) {
    const touch = Object.entries(P.touch).map(([k, pin]) => [k, pin, 'in']);
    return {
        chip: bluefruit ? 'nRF52840' : 'ATSAMD21G18', pinName: bluefruit ? nrf : samd,
        groups: [
            { side: 'left', part: 'LIS3DH accelerometer (I2C 0x19)', bus: 'i2c', signals: [['SDA (internal)', P.accelSda, 'bus'], ['SCL (internal)', P.accelScl, 'bus'], ['ACCELEROMETER_INTERRUPT', P.accelInt1, 'in']] },
            { side: 'left', part: 'Buttons and switch', signals: [['BUTTON_A', P.buttons.A, 'in'], ['BUTTON_B', P.buttons.B, 'in'], ['SLIDE_SWITCH', P.slideSwitch, 'in']] },
            { side: 'left', part: 'Sensors', signals: [['LIGHT', P.light, 'an'], ['TEMPERATURE', P.temperature, 'an']] },
            { side: 'left', part: 'Microphone (PDM)', signals: [['MICROPHONE_CLOCK', P.micClock, 'out'], ['MICROPHONE_DATA', P.micData, 'in']] },
            { side: 'right', part: 'NeoPixels ×10', bus: 'pixels', signals: [['NEOPIXEL', P.neopixel, 'bus']] },
            { side: 'right', part: 'Red LED', signals: [['LED · D13', P.led, 'out']] },
            { side: 'right', part: 'Speaker', signals: [['SPEAKER · A0', P.speaker, 'out'], ['SPEAKER_ENABLE', P.speakerEnable, 'out']] },
            ...(P.irRx !== undefined ? [{ side: 'right', part: 'Infrared', signals: [['IR_RX', P.irRx, 'in'], ['IR_TX', P.irTx, 'out']] }] : []),
            { side: 'right', part: 'Touch pads (capacitive)', signals: touch },
            { side: 'right', part: 'Pads A4/A5: I2C', bus: 'i2c', signals: [['SDA', P.sda, 'bus'], ['SCL', P.scl, 'bus']] },
        ],
        analog: { [P.light]: volts(dev.light), [P.temperature]: volts(dev.thermistor) },
    };
}

const BOARDS = {
    'adafruit_magtag_2.9_grayscale': (dev) => ({
        chip: 'ESP32-S2', pinName: gpio,
        groups: [
            { side: 'left', part: `E-paper (${dev.panel?.kind || 'SSD1680'})`, bus: 'spi', signals: [['EPD_SCK', MAGTAG.panel.sck, 'bus'], ['EPD_MOSI', MAGTAG.panel.mosi, 'bus'],
                ['EPD_CS', MAGTAG.panel.cs, 'out'], ['EPD_DC', MAGTAG.panel.dc, 'out'], ['EPD_RESET', MAGTAG.panel.reset, 'out'], ['EPD_BUSY', MAGTAG.panel.busy, 'in']] },
            { side: 'left', part: 'Buttons', signals: [['BUTTON_A · D15', MAGTAG.buttons.A, 'in'], ['BUTTON_B · D14', MAGTAG.buttons.B, 'in'],
                ['BUTTON_C · D12', MAGTAG.buttons.C, 'in'], ['BUTTON_D · D11', MAGTAG.buttons.D, 'in']] },
            { side: 'left', part: 'Sensors', signals: [['LIGHT · A3', MAGTAG.light, 'an'], ['VOLTAGE_MONITOR', MAGTAG.battery, 'an']] },
            { side: 'right', part: 'LIS3DH (I2C 0x19)', bus: 'i2c', signals: [['SDA', 33, 'bus'], ['SCL', 34, 'bus'], ['ACCELEROMETER_INTERRUPT', MAGTAG.accelInt1, 'in']] },
            { side: 'right', part: 'NeoPixels ×4', bus: 'pixels', signals: [['NEOPIXEL', MAGTAG.neopixel, 'bus'], ['NEOPIXEL_POWER', MAGTAG.neopixelPower, 'out']] },
            { side: 'right', part: 'Red LED', signals: [['LED · D13', MAGTAG.led, 'out']] },
            { side: 'right', part: 'Speaker', signals: [['SPEAKER · A0', 17, 'out'], ['SPEAKER_ENABLE', 16, 'out']] },
            { side: 'right', part: 'STEMMA ports', signals: [['D10', 10, 'out'], ['A1', 18, 'an']] },
        ],
        analog: { [MAGTAG.light]: volts(dev.light), [MAGTAG.battery]: volts(dev.battery) },
    }),
    circuitplayground_express: (dev) => circuitPlayground(CPX, dev, false),
    circuitplayground_bluefruit: (dev) => circuitPlayground(CPB, dev, true),
    adafruit_pyportal: (dev, titano) => ({
        chip: 'ATSAMD51J20', pinName: samd,
        groups: [
            { side: 'left', part: titano ? 'HX8357 display (8-bit parallel)' : 'ILI9341 display (8-bit parallel)', signals: [['LCD_DATA0–7', PYPORTAL.lcdData0, 'out'],
                ['TFT_RS', PYPORTAL.lcdRs, 'out'], ['TFT_CS', PYPORTAL.lcdCs, 'out'], ['TFT_WR', PYPORTAL.lcdWr, 'out'], ['TFT_RD', PYPORTAL.lcdRd, 'out'],
                ['TFT_RESET', PYPORTAL.lcdReset, 'out'], ['TFT_BACKLIGHT', PYPORTAL.backlight, 'out']] },
            { side: 'left', part: 'Resistive touchscreen', signals: [['TOUCH_XL', PYPORTAL.touchXL, 'in'], ['TOUCH_XR', PYPORTAL.touchXR, 'in'],
                ['TOUCH_YU', PYPORTAL.touchYU, 'in'], ['TOUCH_YD', PYPORTAL.touchYD, 'in']] },
            { side: 'left', part: titano ? 'Light sensor' : 'Sensors (ADT7410 at I2C 0x48)', bus: 'i2c', signals: [['LIGHT · A2', PYPORTAL.light, 'an'],
                ...(titano ? [] : [['SDA', PYPORTAL.sda, 'bus'], ['SCL', PYPORTAL.scl, 'bus']])] },
            { side: 'right', part: 'ESP32 (AirLift, SPI)', bus: 'spi', signals: [['SCK', PYPORTAL.sck, 'bus'], ['MOSI', PYPORTAL.mosi, 'bus'], ['MISO', PYPORTAL.miso, 'bus'],
                ['ESP_CS', PYPORTAL.espCs, 'out'], ['ESP_BUSY', PYPORTAL.espBusy, 'in'], ['ESP_RESET', PYPORTAL.espReset, 'out'], ['ESP_GPIO0', PYPORTAL.espGpio0, 'out']] },
            { side: 'right', part: 'SD card (SPI)', signals: [['SD_CS', PYPORTAL.sdCs, 'out'], ['SD_CARD_DETECT', PYPORTAL.sdDetect, 'in']] },
            { side: 'right', part: 'NeoPixel', bus: 'pixels', signals: [['NEOPIXEL', PYPORTAL.neopixel, 'bus']] },
            { side: 'right', part: 'Red LED', signals: [['LED · D13', PYPORTAL.led, 'out']] },
            { side: 'right', part: 'Speaker', signals: [['SPEAKER · A0', PYPORTAL.speaker, 'out'], ['SPEAKER_ENABLE', PYPORTAL.speakerEnable, 'out']] },
            ...(titano ? [{ side: 'right', part: 'STEMMA (I2C)', bus: 'i2c', signals: [['SDA', PYPORTAL.sda, 'bus'], ['SCL', PYPORTAL.scl, 'bus']] }] : []),
        ],
        analog: { [PYPORTAL.light]: volts(dev.light) },
    }),
    pimoroni_galactic_unicorn: (dev, _, size = '53×11') => ({
        chip: 'RP2040', note: 'on a Pico W', pinName: gpio,
        groups: [
            { side: 'left', part: `LED matrix (${size}), driven by PIO`, signals: [['COLUMN_CLOCK', 13, 'pio'], ['COLUMN_DATA', 14, 'pio'], ['COLUMN_LATCH', 15, 'pio'],
                ['COLUMN_BLANK', 16, 'pio'], ['ROW_BIT_0–3', 17, 'pio']] },
            { side: 'left', part: 'Buttons', signals: Object.entries(UNICORN.buttons).map(([k, pin]) => [`SW_${k}`, pin, 'in']) },
            { side: 'right', part: 'Light sensor', signals: [['LIGHT_SENSOR · A2', UNICORN.light, 'an']] },
            { side: 'right', part: 'Speaker (I2S amplifier)', signals: [['I2S_DATA', UNICORN.i2sData, 'out'], ['I2S_BCLK', UNICORN.i2sBclk, 'out'],
                ['I2S_LRCLK', UNICORN.i2sLrclk, 'out'], ['AMP_ENABLE', UNICORN.ampEnable, 'out']] },
            { side: 'right', part: 'STEMMA QT (I2C)', bus: 'i2c', signals: [['SDA', UNICORN.sda, 'bus'], ['SCL', UNICORN.scl, 'bus']] },
        ],
        analog: { [UNICORN.light]: volts(dev.light) },
    }),
    raspberry_pi_pico2_w: (dev) => ({
        chip: 'RP2350A', note: 'Pico 2 W', pinName: (p) => (p >= 30 && p <= 32 ? `CYW${p - 30}` : gpio(p)),
        groups: [
            { side: 'left', part: 'CYW43439 (Wi-Fi): its GPIOs', signals: [['LED', PICO2W.led, 'out'], ['SMPS_MODE', PICO2W.smpsMode, 'out'], ['VBUS_SENSE', PICO2W.vbusSense, 'in']] },
            { side: 'left', part: 'Power', signals: [['VOLTAGE_MONITOR · A3', PICO2W.vsys, 'an']] },
            { side: 'left', part: 'board.I2C (STEMMA_I2C)', bus: 'i2c', signals: [['SDA · GP4', PICO2W.sda, 'bus'], ['SCL · GP5', PICO2W.scl, 'bus']] },
            { side: 'right', part: 'Header (for parts of your own)', signals: PICO2W_HEADER.filter(([, p]) => p !== 4 && p !== 5).map(([n, p]) => [n, p, 'out']) },
        ],
        analog: { [PICO2W.vsys]: volts(dev.vsys) },
    }),
    raspberry_pi_pico2: (dev) => ({
        chip: 'RP2350A', note: 'Pico 2', pinName: gpio,
        groups: [
            { side: 'left', part: 'The board\'s own', signals: [['LED · GP25', PICO2.led, 'out'], ['SMPS_MODE · GP23', PICO2.smpsMode, 'out'], ['VBUS_SENSE · GP24', PICO2.vbusSense, 'in']] },
            { side: 'left', part: 'Power', signals: [['VOLTAGE_MONITOR · A3', PICO2.vsys, 'an']] },
            { side: 'left', part: 'board.I2C (STEMMA_I2C)', bus: 'i2c', signals: [['SDA · GP4', PICO2.sda, 'bus'], ['SCL · GP5', PICO2.scl, 'bus']] },
            { side: 'right', part: 'Header (for parts of your own)', signals: PICO2W_HEADER.filter(([, p]) => p !== 4 && p !== 5).map(([n, p]) => [n, p, 'out']) },
        ],
        analog: { [PICO2.vsys]: volts(dev.vsys) },
    }),
    adafruit_fruit_jam: () => ({
        chip: 'RP2350B', note: 'Fruit Jam', pinName: gpio,
        groups: [
            { side: 'left', part: 'DVI (HSTX) to the monitor', signals: [['CKN · CKP', 12, 'hstx'], ['D0N · D0P', 14, 'hstx'], ['D1N · D1P', 16, 'hstx'], ['D2N · D2P', 18, 'hstx']] },
            { side: 'left', part: 'board.I2C (STEMMA QT; the monitor\'s DDC, EDID at 0x50)', bus: 'i2c', signals: [['SDA', FRUITJAM.sda, 'bus'], ['SCL', FRUITJAM.scl, 'bus']] },
            { side: 'left', part: 'USB host (two USB-A ports, through the hub)', signals: [['USB_HOST_DATA_PLUS', 1, 'pio'], ['USB_HOST_DATA_MINUS', 2, 'pio'], ['USB_HOST_5V_POWER', FRUITJAM.usbPower, 'out']] },
            { side: 'left', part: 'Reset of the audio DAC and the ESP32-C6', signals: [['PERIPH_RESET', FRUITJAM.periphReset, 'out']] },
            { side: 'right', part: 'NeoPixels ×5', bus: 'pixels', signals: [['NEOPIXEL', FRUITJAM.neopixel, 'bus']] },
            { side: 'right', part: 'Red LED (lit when low; the IR receiver shares it)', signals: [['LED · IR', FRUITJAM.led, 'out']] },
            { side: 'right', part: 'Buttons', signals: Object.entries(FRUITJAM.buttons).map(([n, p]) => [n, p, 'in']) },
            { side: 'right', part: 'TLV320DAC3100 audio (I2S; set up over board.I2C, 0x18)', signals: [['I2S_BCLK', FRUITJAM.i2sBclk, 'out'], ['I2S_WS', FRUITJAM.i2sWs, 'out'],
                ['I2S_DIN', FRUITJAM.i2sData, 'out'], ['I2S_MCLK', FRUITJAM.i2sMclk, 'out']] },
            { side: 'left', part: 'ESP32-C6 Wi-Fi (nina-fw), on board.SPI()', bus: 'spi', signals: [['SCK', FRUITJAM.sck, 'bus'], ['MOSI', FRUITJAM.mosi, 'bus'],
                ['MISO', FRUITJAM.miso, 'bus'], ['ESP_CS', FRUITJAM.espCs, 'out'], ['ESP_BUSY', FRUITJAM.espBusy, 'in'], ['ESP_IRQ · I2S_IRQ', FRUITJAM.espIrq, 'in'],
                ['ESP_TX · TX', FRUITJAM.espTx, 'out'], ['ESP_RX · RX', FRUITJAM.espRx, 'in']] },
            { side: 'right', part: 'microSD slot (SPI, or SDIO on GPIO34-39)', bus: 'spi', signals: [['SD_SCK', FRUITJAM.sdSck, 'bus'], ['SD_MOSI', FRUITJAM.sdMosi, 'bus'],
                ['SD_MISO', FRUITJAM.sdMiso, 'bus'], ['SD_CS', FRUITJAM.sdCs, 'out'], ['SD_CARD_DETECT', FRUITJAM.sdDetect, 'in']] },
        ],
        analog: {},
    }),
    adafruit_feather_rp2040_rfm: (dev, rfm69) => ({
        chip: 'RP2040', pinName: gpio,
        groups: [
            { side: 'left', part: rfm69 ? 'RFM69HCW radio (SX1231, SPI)' : 'RFM95W LoRa radio (SX1276, SPI)', bus: 'spi', signals: [['SCK', FEATHER.sck, 'bus'], ['MOSI', FEATHER.mosi, 'bus'],
                ['MISO', FEATHER.miso, 'bus'], ['RFM_CS', FEATHER.rfmCs, 'out'], ['RFM_RST', FEATHER.rfmRst, 'out'], ['RFM_IO0 (DIO0)', FEATHER.rfmIo0, 'in']] },
            { side: 'left', part: 'BOOT button', signals: [['BUTTON · D7', FEATHER.button, 'in']] },
            { side: 'right', part: 'NeoPixel', bus: 'pixels', signals: [['NEOPIXEL · D4', FEATHER.neopixel, 'bus']] },
            { side: 'right', part: 'Red LED', signals: [['LED · D13', FEATHER.led, 'out']] },
            { side: 'right', part: 'STEMMA QT (I2C)', bus: 'i2c', signals: [['SDA', FEATHER.sda, 'bus'], ['SCL', FEATHER.scl, 'bus']] },
            { side: 'right', part: 'FeatherWing pins (as guides wire them)', signals: [['D9 (wing CS)', FEATHER.d9, 'out'], ['D10 (wing D/C)', FEATHER.d10, 'out'],
                ['D5', FEATHER.d5, 'out'], ['D6', FEATHER.d6, 'out']] },
        ],
        analog: {},
    }),
};

/** A board's wiring description, or null (the generic board has none). */
export function wiringFor(id, devices = {}) {
    const d = devices || {};
    if (id === 'adafruit_pyportal_titano') return BOARDS.adafruit_pyportal(d, true);
    if (id === 'pimoroni_cosmic_unicorn') return BOARDS.pimoroni_galactic_unicorn(d, false, '32×32');
    if (id === 'pimoroni_stellar_unicorn') return BOARDS.pimoroni_galactic_unicorn(d, false, '16×16');
    if (id === 'adafruit_feather_rp2040_rfm69') return BOARDS.adafruit_feather_rp2040_rfm(d, true);
    if (id === 'adafruit_pyportal') return BOARDS.adafruit_pyportal(d, false);
    return BOARDS[id] ? BOARDS[id](d) : null;
}

/**
 * Draw a wiring description: the chip in the middle, the parts on either
 * side, a line per signal.  update() shows each line's state now.
 * @returns {{ update() }}
 */
export function createWiringView(container, { bus, chip, note = 'CircuitPython', pinName = gpio, groups, analog = {}, onProbe = null }) {
    container.innerHTML = '';
    const ROW = 17, GAP = 8, TOP = 52, TITLE = 20, TITLE_LINE = 17;
    const W = 800, BOX_W = 120, BOX_X = (W - BOX_W) / 2;
    // A part's title in lines that end short of the chip (600 14px system-ui: ~7.9 px a character at most, as wide
    // fonts set it), broken between words.
    const titleChars = Math.floor((BOX_X - 20 - 12) / 7.9);
    const titleLines = (text) => {
        const lines = [];
        for (const word of text.split(' ')) {
            const last = lines.length ? lines[lines.length - 1] : null;
            if (last !== null && (last + ' ' + word).length <= titleChars) lines[lines.length - 1] = last + ' ' + word;
            else lines.push(word);
        }
        return lines;
    };
    const titleHeight = (g) => TITLE + TITLE_LINE * (titleLines(g.part).length - 1);
    const height = (side) => groups.filter((g) => g.side === side).reduce((h, g) => h + ROW * g.signals.length + titleHeight(g) + GAP, 0);
    // Each side's wires start after its longest signal name (13px monospace: ~7.9 px a character).
    const longest = (side) => Math.max(0, ...groups.filter((g) => g.side === side).flatMap((g) => g.signals.map(([s]) => s.length)));
    const wireStart = (side) => Math.min(250, 20 + 12 + Math.ceil(longest(side) * 7.9) + 10);
    const H = Math.max(240, TOP + Math.max(height('left'), height('right')) + 10);
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, class: 'mt-wiring', role: 'img', 'aria-label': `${chip} wiring` }, container);
    const box = { x: BOX_X, y: 36, w: BOX_W, h: H - 60 };
    el('rect', { x: box.x, y: box.y, width: box.w, height: box.h, rx: 10, class: 'wr-chip' }, svg);
    el('text', { x: box.x + box.w / 2, y: box.y + box.h / 2 - 6, 'text-anchor': 'middle', class: 'wr-chipname' }, svg, chip);
    el('text', { x: box.x + box.w / 2, y: box.y + box.h / 2 + 16, 'text-anchor': 'middle', class: 'wr-dim' }, svg, note);
    const rows = [];
    const sideY = { left: TOP, right: TOP };
    for (const g of groups) {
        const left = g.side === 'left', x0 = left ? 20 : W - 20;
        let y = sideY[g.side];
        titleLines(g.part).forEach((text, i) => el('text', { x: x0, y: y + i * TITLE_LINE, 'text-anchor': left ? 'start' : 'end', class: 'wr-part' }, svg, text));
        y += titleHeight(g);
        for (const [signal, pin, kind] of g.signals) {
            const xa = left ? wireStart('left') : W - wireStart('right'), xb = left ? box.x : box.x + box.w;
            // The signal's line and label in a group: a click there clips a logic analyzer probe
            // on (the Logic analyzer card); its tooltip says so (outside the label's own text).
            const row = el('g', { class: 'wr-signal-row' }, svg);
            const line = el('line', { x1: xa, y1: y - 4, x2: xb, y2: y - 4, class: 'wr-line' }, row);
            el('text', { x: x0 + (left ? 12 : -12), y, 'text-anchor': left ? 'start' : 'end', class: 'wr-signal' }, row, signal);
            const probe = el('circle', { cx: xa + (left ? -4 : 4), cy: y - 4, r: 4.5, class: 'wr-probe', visibility: 'hidden' }, svg);
            if (onProbe) {
                row.style.cursor = 'pointer';
                row.addEventListener('click', () => onProbe(pin, signal));
                el('title', {}, row, `Click to put a logic analyzer probe on ${signal} (${pinName(pin)})`);
            }
            el('text', { x: xb + (left ? -6 : 6), y: y - 7, 'text-anchor': left ? 'end' : 'start', class: 'wr-gpio' }, svg, pinName(pin));
            const state = el('text', { x: xa + (left ? 4 : -4), y: y - 7, 'text-anchor': left ? 'start' : 'end', class: 'wr-state' }, svg, '');
            rows.push({ pin, kind, line, state, bus: g.bus, probe });
            y += ROW;
        }
        sideY[g.side] = y + GAP;
    }
    // The legend: what each colour of line means (only the kinds this board has).
    const kinds = new Set(rows.map((r) => r.kind));
    const legend = document.createElement('div');
    legend.className = 'wr-legend';
    const item = (cls, text) => {
        const span = document.createElement('span');
        span.innerHTML = `<svg width="26" height="8" aria-hidden="true"><line x1="0" y1="4" x2="26" y2="4" class="${cls}"/></svg>`;
        span.append(text);
        legend.append(span);
    };
    if (kinds.has('in') || kinds.has('out')) { item('wr-line wr-high', 'high (logic 1)'); item('wr-line wr-low', 'low (logic 0)'); }
    if (kinds.has('an')) item('wr-line wr-analog', 'analog: the voltage on the pin');
    if (kinds.has('bus')) { item('wr-line wr-active', 'bus activity (I2C, SPI, NeoPixel data) this frame'); item('wr-line', 'bus line, idle'); }
    if (kinds.has('pio')) item('wr-line wr-pio', 'driven by a PIO state machine (too fast to show)');
    if (kinds.has('hstx')) item('wr-line wr-pio', 'driven by the HSTX, the DVI output (too fast to show)');
    container.append(legend);

    let last = { ...(bus.activity || {}) };
    return {
        /** Mark the probed pins: pin -> colour (others unmarked). */
        setProbes(colours) {
            for (const r of rows) {
                const c = colours.get(r.pin);
                r.probe.setAttribute('visibility', c ? 'visible' : 'hidden');
                if (c) r.probe.setAttribute('fill', c);
            }
        },
        update() {
            const a = bus.activity || {};
            const active = { i2c: a.i2c !== last.i2c, spi: a.spi !== last.spi, pixels: a.pixels !== last.pixels };
            last = { ...a };
            for (const r of rows) {
                let text = '', cls = 'wr-line';
                if (r.kind === 'an') {
                    const v = analog[r.pin]?.();
                    text = typeof v === 'number' ? `${v.toFixed(2)} V` : '';
                    cls += ' wr-analog';
                } else if (r.kind === 'bus') {
                    text = active[r.bus] ? 'activity' : '';
                    cls += active[r.bus] ? ' wr-active' : '';
                } else if (r.kind === 'pio' || r.kind === 'hstx') {
                    text = r.kind === 'pio' ? 'PIO' : 'HSTX';
                    cls += ' wr-pio';
                } else {
                    const level = bus.readPin(r.pin);
                    text = level ? 'high' : 'low';
                    cls += level ? ' wr-high' : ' wr-low';
                }
                r.line.setAttribute('class', cls);
                r.state.textContent = text;
            }
        },
    };
}
