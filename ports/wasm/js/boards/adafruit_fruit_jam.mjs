// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/boards/adafruit_fruit_jam.mjs — the Adafruit Fruit Jam's parts on the bus.
//
//   LED, IR    the red LED on GPIO29, lit while the pin is low (its anode on 3.3 V), and the IR receiver on the same pin
//              (board.IR): a remote's presses arrive as pulse trains for pulseio.PulseIn (js/devices/ir.mjs)
//   NEOPIXEL   five NeoPixels on GPIO32
//   BUTTON1-3  GPIO0 (also BOOT), GPIO4, GPIO5: to ground, pulled up
//   DVI        the HSTX's DVI port (GPIO12-19) and its monitor, whose EDID answers on the board's I2C bus (GPIO20 SDA,
//              GPIO21 SCL) at 0x50: CircuitPython starts board.DISPLAY at boot when it does
//   USB host   GPIO1 (D+), GPIO2 (D-), through the board's hub to its two USB-A ports; its 5 V switch on GPIO11.
//              What's plugged in (the usb option): a keyboard (the page's, while the monitor has the focus) and a
//              mouse (the page's pointer, captured by a click on the monitor), or the keyboard and a USB microphone
//              (usb_host_audio) or a device streaming on a bulk endpoint (usb_host_bulk); js/devices/usb_devices.mjs
//   audio      a TLV320DAC3100 (I2C 0x18, its RESET on PERIPH_RESET, GPIO22, with the ESP32-C6's), fed I2S (I2S_BCLK
//              GPIO26, I2S_WS GPIO27, I2S_DIN GPIO24; I2S_MCLK GPIO25), to the headphone jack and the speaker: what
//              the page hears of the I2S sound is what the DAC's registers let through (audioGain)
//   microSD    the slot's card-detect switch on GPIO33 (to ground with no card; a card opens it, so the pin reads its
//              pull-up: SD_CARD_DETECT high, CircuitPython's DEFAULT_SD_CARD_INSERTED); the card's own pins, SPI
//              (SD_SCK GPIO34, SD_MOSI GPIO35, SD_MISO GPIO36, SD_CS GPIO39) or SDIO (CLK, CMD, DAT0-3 on GPIO34-39),
//              go to the simulated card (port/sim_card.c), whose files are the drive's /.sdcard folder
//   ESP32-C6   the Wi-Fi co-processor running Adafruit's nina-fw (3.4.0, its fruitjam_c6 build), on board.SPI() (SCK
//              GPIO30, MOSI GPIO31, MISO GPIO28) with ESP_CS GPIO46, ESP_BUSY GPIO3, ESP_RESET (PERIPH_RESET, with the
//              DAC's) GPIO22 and ESP_IRQ GPIO23 (its data-ready line; I2S_IRQ too), its UART on ESP_TX GPIO8 and ESP_RX
//              GPIO9: adafruit_esp32spi with the pins, or through the core (_airlift); its network the bus's bridge

import { LED } from '../devices/led.mjs';
import { Button } from '../devices/button.mjs';
import { NeoPixelStrip } from '../devices/neopixel.mjs';
import { DVIMonitor, DviEdid } from '../devices/dvi_monitor.mjs';
import { TLV320DAC3100 } from '../devices/tlv320dac3100.mjs';
import { SlideSwitch } from '../devices/switch.mjs';
import { Esp32Spi } from '../devices/esp32spi.mjs';
import { SdSpiCard } from '../devices/sd_spi.mjs';
import { IRReceiver } from '../devices/ir.mjs';
import { UsbKeyboard, UsbMouse, UsbMicrophone, UsbBulkSource } from '../devices/usb_devices.mjs';

export const PINS = { led: 29, neopixel: 32, buttons: { BUTTON1: 0, BUTTON2: 4, BUTTON3: 5 }, sda: 20, scl: 21, usbPower: 11, periphReset: 22,
    i2sData: 24, i2sMclk: 25, i2sBclk: 26, i2sWs: 27, sdDetect: 33, sdSck: 34, sdMosi: 35, sdMiso: 36, sdCs: 39,
    sck: 30, mosi: 31, miso: 28, espCs: 46, espBusy: 3, espIrq: 23, espTx: 8, espRx: 9 };

/**
 * @param {object} [o]
 *   headphones  headphones in the jack (the DAC's headset detection finds them)
 *   sdcard    a card in the microSD slot (its files: the drive's /.sdcard folder, which the page makes)
 *   monitor   the DVI monitor: 'hd' (1080p: the board starts at 720x400), 'vga' (4:3: 640x480), 'none' (no display
 *             at boot unless settings.toml's CIRCUITPY_PICODVI_ENABLE = "always")
 *   usb       what's plugged into the two USB host ports: 'keyboard_mouse', 'keyboard', 'keyboard_mic' (and a
 *             microphone), 'keyboard_bulk' (and a bulk-streaming device), 'none'
 */
export function attachBoard(bus, { monitor = 'hd', headphones = false, sdcard = false, usb = 'keyboard_mouse' } = {}) {
    const led = bus.addPinDevice(new LED(PINS.led, { activeLow: true }));
    const irReceiver = bus.addPinDevice(new IRReceiver(PINS.led));
    const pixels = bus.addPinDevice(new NeoPixelStrip(PINS.neopixel, 5));
    const buttons = {};
    for (const [name, pin] of Object.entries(PINS.buttons)) buttons[name] = bus.addPinDevice(new Button(pin));
    const dvi = bus.addPinDevice(new DVIMonitor());
    const edid = bus.addI2C(0x50, new DviEdid(monitor === 'none' ? null : monitor));
    const dac = bus.addI2C(0x18, new TLV320DAC3100({ resetPin: PINS.periphReset, headset: headphones }));
    // The slot's switch: closed (to ground) with no card, open with one ('in').
    const sdSlot = bus.addPinDevice(new SlideSwitch(PINS.sdDetect, { closedPosition: 'out', position: sdcard ? 'in' : 'out' }));
    // The slot in SD's SPI mode on its own pins, for adafruit_sdcard (with settings.toml's CIRCUITPY_SDCARD_USB = false,
    // which leaves the pins free); the automount, sdcardio and sdioio reach the card directly.
    const sdCard = bus.addSPI(new SdSpiCard({ cs: PINS.sdCs, clock: PINS.sdSck }));
    // The ESP32-C6: nina-fw 3.4.0's six sockets and its data-ready line; its network the bus's bridge (off by default).
    const esp32 = bus.addSPI(bus.addPinDevice(new Esp32Spi({ cs: PINS.espCs, busy: PINS.espBusy, reset: PINS.periphReset, gpio0: PINS.espIrq,
        clock: PINS.sck, uartTx: PINS.espTx, uartRx: PINS.espRx, firmware: '3.4.0', maxSockets: 6, irq: true,
        mac: [0x40, 0x4C, 0xCA, 0x12, 0x34, 0x56] })));
    // The USB host ports' devices (addresses 1, 2, ... in this order).
    const keyboard = usb === 'none' ? null : new UsbKeyboard();
    const mouse = usb === 'keyboard_mouse' ? new UsbMouse() : null;
    const usbMicrophone = usb === 'keyboard_mic' ? new UsbMicrophone() : null;
    const usbBulk = usb === 'keyboard_bulk' ? new UsbBulkSource() : null;
    for (const d of [keyboard, mouse, usbMicrophone, usbBulk]) if (d) (bus.usbDevices ||= []).push(d);
    return { led, irReceiver, pixels, buttons, dvi, edid, dac, sdSlot, sdCard, esp32, keyboard, mouse, usbMicrophone, usbBulk };
}

/** How loud the page plays a sound by where it comes out (js/audio/sink.mjs): the I2S data pin's through the DAC, as
 *  its registers have it; anything else (the DVI port's sound) as it is. */
export function audioGain(dev, route) {
    return route === PINS.i2sData && dev.dac ? dev.dac.gain() : null;
}
