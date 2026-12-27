// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/boards/adafruit_pyportal.mjs — everything on the Adafruit PyPortal that
// isn't the SAMD51, on the chip's pins (CircuitPython's boards/pyportal/
// pins.c; PAxx = xx, PBxx = 32 + xx):
//
//   display  ILI9341 320x240 on an 8-bit parallel bus (LCD_DATA0 PA16..PA23,
//            RS PB05, CS PB06, WR PB09, RD PB04, RESET PA00), backlight PB31
//   pixel    1 NeoPixel on PB22 (also the status LED)
//   LED      red LED on PB23 (D13)
//   light    light sensor on PA07 (A2, LIGHT)
//   temp     ADT7410 at I2C 0x48 (SDA PB02, SCL PB03)
//   speaker  A0 (PA02, DAC), enable PA27
//   touch    resistive touchscreen: XL PB01, XR PB08, YU PA06, YD PB00
//   ESP32    "AirLift" coprocessor on SPI (SCK PA13, MOSI PA12, MISO PA14):
//            CS PB14, BUSY PB16, RESET PB17, GPIO0 PB15
//   SD card  the slot on the same SPI bus, CS PB30 (SD_CS): sdcardio, or SD's SPI mode for adafruit_sdcard

import { ILI9341 } from '../devices/ili9341.mjs';
import { NeoPixelStrip } from '../devices/neopixel.mjs';
import { LED, Backlight } from '../devices/led.mjs';
import { LightSensor } from '../devices/analog.mjs';
import { ADT7410 } from '../devices/adt7410.mjs';
import { ResistiveTouchscreen } from '../devices/touchscreen.mjs';
import { Esp32Spi } from '../devices/esp32spi.mjs';
import { SdSpiCard } from '../devices/sd_spi.mjs';

const PA = (n) => n, PB = (n) => 32 + n;

export const PINS = {
    lcdData0: PA(16), lcdRs: PB(5), lcdCs: PB(6), lcdWr: PB(9), lcdRd: PB(4), lcdReset: PA(0), backlight: PB(31),
    neopixel: PB(22), led: PB(23), light: PA(7), speaker: PA(2), speakerEnable: PA(27),
    touchXL: PB(1), touchXR: PB(8), touchYU: PA(6), touchYD: PB(0),
    sck: PA(13), mosi: PA(12), miso: PA(14), espCs: PB(14), espBusy: PB(16), espReset: PB(17), espGpio0: PB(15), espTx: PB(12), espRx: PB(13),
    sda: PB(2), scl: PB(3), sdCs: PB(30), sdDetect: PA(1),
};

export function attachBoard(bus, { light = 0.5, celsius = 22, display: screen = null, adt7410 = true } = {}) {
    // The PyPortal's ILI9341 is 320x240; the Titano's HX8357 is 480x320 (the same commands for drawing).
    const display = bus.addPinDevice(new ILI9341({ data0: PINS.lcdData0, ...(screen || { width: 320, height: 240 }) }));
    const backlight = bus.addPinDevice(new Backlight(PINS.backlight));
    const pixels = bus.addPinDevice(new NeoPixelStrip(PINS.neopixel, 1));
    const led = bus.addPinDevice(new LED(PINS.led));
    const lightSensor = bus.addPinDevice(new LightSensor(PINS.light, light));
    // The PyPortal's ADT7410; the Titano has none (its guides check for it).
    const temperature = adt7410 ? bus.addI2C(0x48, new ADT7410({ celsius }), { bus: PINS.scl }) : null;
    const touchscreen = bus.addReadListener(bus.addPinDevice(new ResistiveTouchscreen({ xl: PINS.touchXL, xr: PINS.touchXR, yd: PINS.touchYD, yu: PINS.touchYU })));
    // The ESP32 coprocessor; its network is the bus's network bridge (off by default).
    const esp32 = bus.addSPI(bus.addPinDevice(new Esp32Spi({ cs: PINS.espCs, busy: PINS.espBusy, reset: PINS.espReset, gpio0: PINS.espGpio0, clock: PINS.sck, uartTx: PINS.espTx, uartRx: PINS.espRx })));
    // The SD slot in SD's SPI mode, for drivers that speak it (adafruit_sdcard); sdcardio reaches the card directly.
    const sdCard = bus.addSPI(new SdSpiCard({ cs: PINS.sdCs, clock: PINS.sck }));
    return { display, backlight, pixels, led, light: lightSensor, temperature, touchscreen, esp32, sdCard };
}
