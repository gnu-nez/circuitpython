// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/ui/boards/adafruit_fruit_jam.mjs — the Adafruit Fruit Jam's page: the monitor on its DVI port (the board's picture
// at the mode's own output size, 720x400 or 640x480, which the browser scales as a monitor would; "no signal" without
// one), and the board from above: its five NeoPixels, the red LED, the three buttons (click and hold), its connectors;
// the microSD card (in the slot or out; files put on it while it's out, as at a computer).  The USB keyboard on the
// host port is the page's while the monitor has the focus: each key's place (KeyboardEvent.code) as its HID usage,
// held keys reported as a keyboard reports them; the focus gone, every key is let go.  The USB mouse is the page's
// pointer once a click on the monitor captures it (the Pointer Lock API; Esc lets it go): its movement, scaled from
// the monitor's size on the page to the board's display, its buttons and wheel.  Where the pointer can't be
// captured, its movement over the focused monitor is the mouse's.  The IR receiver (board.IR, on the LED's pin) gets
// Adafruit's Mini Remote: a button held sends its NEC code, then repeat codes.

import { PINS } from '../../boards/adafruit_fruit_jam.mjs';
import { DVI_SCREEN, MONITORS, dviPixelOf } from '../../devices/dvi_monitor.mjs';
import { hidOf } from '../../devices/usb_devices.mjs';
import { MINI_REMOTE, miniRemoteBytes } from '../../devices/ir.mjs';

const html = (s) => { const t = document.createElement('template'); t.innerHTML = s.trim(); return t.content; };

export function mount({ board, dev, boardArea, controls, lower, params }) {
    const [SW, SH] = DVI_SCREEN;
    const W = 625, H = 250, x0 = 92, y0 = 40, bw = 500, bh = 170;     // (room on the left for what's in the USB ports)
    // A connector on the board's edge, its label inside the board (lx, ly: where).
    const connector = (x, y, w, h, label, lx, ly, anchor = 'start', fill = '#b8bcc2') => `<g><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="3" fill="${fill}" stroke="#7b8087"/>
        <text x="${lx}" y="${ly}" text-anchor="${anchor}" class="fj-label">${label}</text></g>`;
    const pixels = Array.from({ length: 5 }, (_, i) => `<circle class="fj-pixel" cx="${x0 + 70 + i * 26}" cy="${y0 + 74}" r="8" fill="#222" stroke="#555"/>`).join('');
    const buttons = Object.keys(PINS.buttons).map((name, i) => `<g class="fj-button" data-name="${name}" style="cursor:pointer">
        <title>${name}${i === 0 ? ' (also BOOT)' : ''}: click and hold</title>
        <rect x="${x0 + 330 + i * 46}" y="${y0 + bh - 52}" width="30" height="30" rx="4" fill="#e8e8e8" stroke="#999"/>
        <circle cx="${x0 + 345 + i * 46}" cy="${y0 + bh - 37}" r="9" fill="#333"/>
        <text x="${x0 + 345 + i * 46}" y="${y0 + bh - 9}" text-anchor="middle" class="fj-label">${i + 1}</text></g>`).join('');
    // What's in the two USB-A ports: a plug and its name, beside each port.
    function usbPlugs() {
        const names = [dev.keyboard && 'keyboard', dev.mouse && 'mouse', dev.usbMicrophone && 'microphone', dev.usbBulk && 'bulk device'].filter(Boolean);
        return names.slice(0, 2).map((n, i) => `<g class="fj-plug"><rect x="${x0 - 28}" y="${y0 + 97 + i * 34}" width="18" height="18" rx="2" fill="#5a5f66" stroke="#3a3d42"/>
            <text x="${x0 - 32}" y="${y0 + 110 + i * 34}" text-anchor="end" class="fj-label" style="fill:var(--muted, #888)">${n}</text></g>`).join('');
    }
    boardArea.append(html(`<div id="boardWrap" style="flex-direction:column;align-items:center;gap:8px">
      <div style="display:flex;flex-direction:column;align-items:center">
        <style>#fjScreen:focus-visible, #fjScreen.typing { outline: 3px solid #4a90d9; outline-offset: 2px; }</style>
        <canvas id="fjScreen" width="${SW}" height="${SH}" tabindex="0" style="width:100%;max-width:720px;background:#000;border:10px solid #222;border-radius:6px" aria-label="The monitor on the Fruit Jam's DVI port; with the focus, keys go to the USB keyboard"></canvas>
        <div class="muted" style="font-size:12px" id="fjMonitor"></div></div>
      <svg id="fjView" viewBox="0 0 ${W} ${H}" style="width:100%;max-width:715px" role="img" aria-label="Adafruit Fruit Jam, seen from above">
        <style>
          .fj-pcb { fill: #2b2b2e; stroke: #111; stroke-width: 1.5; }
          .fj-silk { font: 700 14px system-ui, sans-serif; fill: #f2f2f2; }
          .fj-label { font: 9px system-ui, sans-serif; fill: #d6d6d6; }
          .fj-button.down rect { fill: #bbb; }
        </style>
        <rect x="${x0}" y="${y0}" width="${bw}" height="${bh}" rx="12" class="fj-pcb"/>
        ${connector(x0 - 10, y0 + 18, 30, 22, 'USB-C', x0 + 26, y0 + 33)}
        ${connector(x0 - 12, y0 + 92, 40, 28, 'USB host', x0 + 34, y0 + 110)}
        ${connector(x0 - 12, y0 + 126, 40, 28, 'USB host', x0 + 34, y0 + 144)}
        ${usbPlugs()}
        ${connector(x0 + 130, y0 - 10, 74, 24, 'DVI (HDMI)', x0 + 167, y0 + 28, 'middle')}
        ${connector(x0 + bw - 80, y0 - 8, 52, 20, 'microSD', x0 + bw - 54, y0 + 26, 'middle', '#9aa0a6')}
        <rect id="fjCard" x="${x0 + bw - 74}" y="${y0 - 22}" width="40" height="20" rx="2" fill="#2f5fa8" stroke="#1d3c6b" opacity="0"><title>the microSD card</title></rect>
        ${connector(x0 + bw - 22, y0 + 56, 30, 26, 'headphones', x0 + bw - 28, y0 + 73, 'end', '#3a3a3a')}
        <rect x="${x0 + 220}" y="${y0 + 52}" width="60" height="60" rx="3" fill="#202124" stroke="#555"/>
        <text x="${x0 + 250}" y="${y0 + 86}" text-anchor="middle" class="fj-label" style="font-weight:700">RP2350B</text>
        <rect x="${x0 + 300}" y="${y0 + 46}" width="64" height="48" rx="3" fill="#cfd3d8" stroke="#8d939a"/>
        <text x="${x0 + 332}" y="${y0 + 74}" text-anchor="middle" style="font:700 9px system-ui;fill:#3b4046">ESP32-C6</text>
        ${pixels}
        <text x="${x0 + 122}" y="${y0 + 96}" text-anchor="middle" class="fj-label">NeoPixels</text>
        <rect x="${x0 + 193}" y="${y0 + 71}" width="10" height="7" rx="1.5" fill="#d9d9d9"/>
        <circle id="fjLed" cx="${x0 + 198}" cy="${y0 + 74.5}" r="10" fill="#ff2a2a" opacity="0"/>
        <text x="${x0 + 198}" y="${y0 + 96}" text-anchor="middle" class="fj-label">LED</text>
        <text x="${x0 + 140}" y="${y0 + bh - 18}" class="fj-silk">Fruit Jam</text>
        ${buttons}
      </svg>
      <div class="muted" style="font-size:12px">click and hold a button · the NeoPixels and the red LED are live · the monitor shows the DVI port's picture</div></div>`));
    controls.append(html(`<span class="muted">Wi-Fi</span>
      <div class="row"><span id="fjWifi" style="font-size:13px"></span></div>
      <span class="muted">USB host</span>
      <div class="row"><span id="fjUsb" style="font-size:13px"></span></div>
      <span class="muted">Audio</span>
      <div class="row" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <span id="fjAudio" style="font-size:13px"></span>
        <label><input type="checkbox" id="fjHeadset"> headphones in the jack</label></div>`));
    lower?.append(html(`<div class="card" id="fjIrCard"><h2>IR remote</h2>
        <div id="fjRemote" style="display:flex;flex-wrap:wrap;gap:4px;max-width:330px"></div>
        <p class="muted" style="margin:6px 0 0">Adafruit's Mini Remote, pointed at the IR receiver (board.IR, the red LED's pin): hold a button and it sends its NEC code, then repeat codes, for pulseio.PulseIn and adafruit_irremote.</p>
      </div>`));
    lower?.append(html(`<div class="card"><h2>microSD card</h2>
        <label><input type="checkbox" id="fjSdIn"> a card in the slot</label>
        <div class="row" style="margin-top:6px"><input type="file" id="fjSdFiles" multiple aria-label="Put files on the card"></div>
        <div class="muted" id="fjSdList" style="margin-top:6px;font-size:12px"></div>
        <p class="muted" style="margin:6px 0 0">CircuitPython mounts a card at /sd by itself (its card-detect pin; not with settings.toml's CIRCUITPY_SDCARD_USB = false, which leaves the pins to sdioio or sdcardio). Programs write it; as over USB, a computer only reads it, so files go on it while it's out of the slot. Its files are the drive's /.sdcard folder.</p>
      </div>`));
    const $ = (id) => document.getElementById(id);
    // The IR remote: each button held sends its code, then repeats, until let go.
    if ($('fjRemote') && dev.irReceiver) {
        for (const name of Object.keys(MINI_REMOTE)) {
            const b = document.createElement('button');
            b.type = 'button'; b.textContent = name; b.className = 'remote-button'; b.dataset.ir = name;
            b.onpointerdown = () => dev.irReceiver.hold(miniRemoteBytes(name));
            b.onpointerup = b.onpointerleave = () => dev.irReceiver.release();
            $('fjRemote').appendChild(b);
        }
    }
    // The card: its files the drive's /.sdcard folder, kept while it's out (the card in the hand); in or out of the
    // slot, its card-detect switch (port/sim_card.c mounts and unmounts it).
    let onCard = [];
    const slotIn = () => dev.sdSlot?.position === 'in';
    const showCard = () => {
        if (!$('fjSdIn')) return;
        $('fjSdIn').checked = slotIn();
        $('fjSdFiles').disabled = slotIn();
        $('fjSdList').textContent = `${slotIn() ? 'in the slot' : 'out of the slot'} · on the card: ${onCard.join(', ') || 'nothing yet'}`;
    };
    const refreshCard = async () => {
        onCard = (await board.listFiles()).filter((f) => f.path.startsWith('/.sdcard/')).map((f) => f.path.slice(9));
        showCard();
    };
    const setCard = async (inSlot) => {
        if (inSlot && !(await board.hasDir('/.sdcard'))) await board.makeDir('/.sdcard');
        dev.sdSlot.set(inSlot ? 'in' : 'out');
        if (board.remote) board.setAt(['sdSlot'], 'position', inSlot ? 'in' : 'out');
        setTimeout(refreshCard, 200);
    };
    const putOnCard = async (name, bytes) => {
        if (!(await board.hasDir('/.sdcard'))) await board.makeDir('/.sdcard');
        board.writeFile(`/.sdcard/${name}`, bytes);
        setTimeout(refreshCard, 50);
    };
    if ($('fjSdIn')) {
        $('fjSdIn').onchange = () => setCard($('fjSdIn').checked);
        $('fjSdFiles').onchange = async () => {
            for (const f of $('fjSdFiles').files) await putOnCard(f.name, new Uint8Array(await f.arrayBuffer()));
            $('fjSdFiles').value = '';
        };
        (async () => { if (params?.has('sdcard')) await setCard(true); refreshCard(); })();
    }
    $('fjHeadset').checked = Boolean(dev.dac?.headset);
    $('fjHeadset').onchange = () => {
        const on = $('fjHeadset').checked;
        dev.dac.headset = on;
        if (board.remote) board.setAt(['dac'], 'headset', on);
    };
    const level = (o) => (o.on ? `${o.db.toFixed(1)} dB` : 'off');
    const kind = dev.edid?.kind;
    const typeHint = dev.mouse ? ' · click the monitor to use the USB keyboard and mouse (Esc frees the pointer)'
        : dev.keyboard ? ' · click the monitor to type on the USB keyboard' : '';
    $('fjMonitor').textContent = (kind ? `${MONITORS[kind].name}: the board chose its mode at boot` : 'no monitor (settings.toml\'s CIRCUITPY_PICODVI_ENABLE = "always" starts the display anyway)') + typeHint;
    for (const el of document.querySelectorAll('#fjView .fj-button')) {
        const b = dev.buttons[el.dataset.name];
        const down = () => { b.press(); el.classList.add('down'); };
        const up = () => { b.release(); el.classList.remove('down'); };
        el.addEventListener('pointerdown', (e) => { e.preventDefault(); el.setPointerCapture?.(e.pointerId); down(); });
        el.addEventListener('pointerup', up);
        el.addEventListener('pointercancel', up);
    }
    const screen = $('fjScreen'), ctx = screen.getContext('2d');
    // The USB keyboard: keys on the focused monitor, as their HID usages (a key the keyboard hasn't: the browser's).
    if (dev.keyboard) {
        const kb = dev.keyboard;
        const key = (e, down) => {
            const h = hidOf(e.code);
            if (!h) return;
            if (e.code !== 'Tab') e.preventDefault();       // (Tab still moves the focus on: no trap)
            if (e.repeat) return;
            if (down) kb.down(h.key || 0, h.modifier || 0);
            else kb.up(h.key || 0, h.modifier || 0);
        };
        screen.addEventListener('keydown', (e) => key(e, true));
        screen.addEventListener('keyup', (e) => key(e, false));
        screen.addEventListener('focus', () => screen.classList.add('typing'));
        screen.addEventListener('blur', () => { screen.classList.remove('typing'); kb.releaseAll(); });
        screen.addEventListener('pointerdown', () => screen.focus());
    }
    // The USB mouse: the pointer, captured by a click on the monitor (that click isn't the mouse's).  Where the
    // browser won't capture it (no pointer lock, or refused), the mouse is the pointer's while it's over the focused
    // monitor instead, until the monitor loses the focus (a click outside it); the next click on it tries again.
    const captured = () => document.pointerLockElement === screen;
    let noLock = false;
    const overMonitor = () => noLock && document.activeElement === screen;
    const using = () => captured() || overMonitor();
    if (dev.mouse) {
        const ms = dev.mouse, BUTTON = ['left', 'middle', 'right'];
        // A move on the page, in CSS pixels, as counts that move the board's cursor as far across its display: the
        // event's movement, or (a browser that gives none) how far the pointer moved since its last event.
        const scale = () => (dev.dvi?.mode ? dev.dvi.mode.width : screen.width) / Math.max(1, screen.clientWidth);
        let rest = [0, 0], last = null;
        screen.addEventListener('pointermove', (e) => {
            const from = last;
            last = [e.clientX, e.clientY];
            if (!captured() && document.activeElement !== screen) return;
            const gx = e.movementX || (from ? e.clientX - from[0] : 0), gy = e.movementY || (from ? e.clientY - from[1] : 0);
            const s = scale(), dx = gx * s + rest[0], dy = gy * s + rest[1];
            const mx = Math.trunc(dx), my = Math.trunc(dy);
            rest = [dx - mx, dy - my];
            if (mx || my) ms.move(mx, my);
        });
        const refused = () => { if (!captured()) noLock = true; };
        screen.addEventListener('pointerdown', (e) => {
            last = [e.clientX, e.clientY];
            if (!using()) {
                try {
                    const p = screen.requestPointerLock?.();
                    if (!screen.requestPointerLock) refused();
                    p?.catch?.(refused);
                    setTimeout(refused, 300);        // (no answer: a browser that neither captures nor says so)
                } catch { refused(); }
                return;
            }
            e.preventDefault();
            if (BUTTON[e.button]) ms.press(BUTTON[e.button]);
        });
        screen.addEventListener('pointerup', (e) => { if (using() && BUTTON[e.button]) ms.release(BUTTON[e.button]); });
        screen.addEventListener('contextmenu', (e) => { if (using()) e.preventDefault(); });
        screen.addEventListener('wheel', (e) => {
            if (!using()) return;
            e.preventDefault();
            if (e.deltaY) ms.wheel(e.deltaY < 0 ? 1 : -1);
        }, { passive: false });
        document.addEventListener('pointerlockchange', () => { if (captured()) noLock = false; else ms.releaseAll(); });
        document.addEventListener('pointerlockerror', refused);
        screen.addEventListener('blur', () => { noLock = false; ms.releaseAll(); });
    }
    const usbLine = () => {
        const parts = [];
        if (dev.keyboard) parts.push(document.activeElement === screen ? 'keyboard: typing' : 'keyboard (click the monitor to type)');
        if (dev.mouse) parts.push(captured() ? 'mouse: the pointer (Esc frees it)' : overMonitor() ? 'mouse: the pointer over the monitor (click outside it to free it)' : 'mouse (click the monitor)');
        if (dev.usbMicrophone) {
            const m = dev.usbMicrophone;
            parts.push(m.streaming ? `microphone: streaming ${m.rate / 1000} kHz` : 'microphone: idle');
        }
        if (dev.usbBulk) {
            const b = dev.usbBulk;
            parts.push(b.halted ? 'bulk device: halted' : b.running ? `bulk device: streaming, ${Math.round(b.sent / 1024)} KB sent` : 'bulk device: idle');
        }
        return parts.join(' · ') || 'nothing plugged in';
    };
    let image = null;
    let shown = -1;
    // The picture at the mode's output size: each output pixel from the framebuffer pixel under it (a 320x240
    // framebuffer doubled to 640x480, as the HSTX doubles it).
    const paint = () => {
        const m = dev.dvi.mode, frame = dev.dvi.frame;
        const [W, H] = m ? [m.outWidth, m.outHeight] : [SW, SH];
        if (screen.width !== W || screen.height !== H || !image) { screen.width = W; screen.height = H; image = ctx.createImageData(W, H); }
        const px = image.data;
        if (!m || !frame) {
            ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
            ctx.fillStyle = '#888'; ctx.font = '20px system-ui'; ctx.textAlign = 'center';
            ctx.fillText('no signal', W / 2, H / 2);
            return;
        }
        const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
        for (let y = 0; y < H; y++) {
            const sy = Math.min(m.height - 1, Math.floor(y * m.height / H));
            for (let x = 0; x < W; x++) {
                const [r, g, b] = dviPixelOf(view, m.stride, m.depth, Math.min(m.width - 1, Math.floor(x * m.width / W)), sy);
                const o = (y * W + x) * 4;
                px[o] = r; px[o + 1] = g; px[o + 2] = b; px[o + 3] = 255;
            }
        }
        ctx.putImageData(image, 0, 0);
    };
    const pixelEls = [...document.querySelectorAll('#fjView .fj-pixel')];
    return {
        state: () => ({ led: dev.led.on, sdcard: slotIn(), onCard }),
        api: { card: (inSlot) => setCard(inSlot), cardFile: (name, bytes) => putOnCard(name, bytes) },
        // The page's keys: none of the board's own (the USB keyboard's are the monitor's listeners above, which take
        // a held key's repeats too, so a held arrow doesn't scroll the page).
        key() { return false; },
        help: 'The Fruit Jam: its DVI port\'s monitor above the board. CircuitPython starts board.DISPLAY at boot when the monitor answers (720x400 on a 1080p monitor, 640x480 on a 4:3 one: the Monitor option). Click and hold BUTTON1-3; the five NeoPixels and the red LED (lit while its pin is low) are live. Audio: the TLV320DAC3100 plays I2S sound (audiobusio.I2SOut on I2S_BCLK, I2S_WS, I2S_DIN) once a program sets it up (adafruit_tlv320, or the Fruit Jam library\'s Peripherals); the Audio line shows each output\'s level, and the page plays what it lets through. The DVI port\'s own sound (supervisor.runtime.audio, at 640x480) plays as it is. The microSD card (below): CircuitPython mounts it at /sd when it\'s in the slot; sdioio.SDCard reads it over SDIO with settings.toml\'s CIRCUITPY_SDCARD_USB = false. Wi-Fi: the ESP32-C6 runs nina-fw (adafruit_esp32spi with board.ESP_CS, ESP_BUSY, ESP_RESET, or through CircuitPython\'s _airlift); it reaches the network through the Network card (the wifi_quote demo). The IR remote card sends Adafruit\'s Mini Remote\'s codes to the IR receiver on board.IR. picogame draws straight into the DVI framebuffer (picogame.Framebuffer), with picogame3d for raycasting, Mode 7 and polygons (the picogame_maze demo). USB host (the USB host option): a keyboard (click the monitor, then type: the REPL gets the keys, and programs can read it with usb.core) and a mouse (the click on the monitor captures the pointer for it, Esc frees it; adafruit_usb_host_mouse reads it: the mouse_paint demo), or the keyboard and a USB microphone (usb_host_audio.USBIn: a 440 Hz tone at 16 or 48 kHz) or a device streaming on a bulk endpoint (usb_host_bulk.InStream: a counting pattern at 256 kB/s once its vendor request starts it).',
        update() {
            if (dev.dvi && dev.dvi.frames !== shown) {
                shown = dev.dvi.frames;
                paint();
            }
            $('fjLed').setAttribute('opacity', dev.led.on ? '0.8' : '0');
            $('fjUsb').textContent = usbLine();
            $('fjCard').setAttribute('opacity', slotIn() ? '1' : '0');
            if (dev.esp32) {
                const e = dev.esp32;
                $('fjWifi').textContent = `ESP32-C6, nina-fw ${e.firmware}: ${e.status === 3 ? `joined "${e.ssid}"` : 'not joined'}${e.irqLevel ? ' · data waiting (ESP_IRQ high)' : ''}`;
            }
            if (dev.dac) {
                const l = dev.dac.levels();
                $('fjAudio').textContent = dev.dac.inReset ? 'the DAC is held in reset (PERIPH_RESET low)'
                    : `headphones ${level(l.headphone)} · speaker ${level(l.speaker)}`;
            }
            dev.pixels.colors.forEach(([r, g, b], i) => { if (pixelEls[i]) pixelEls[i].setAttribute('fill', r || g || b ? `rgb(${r},${g},${b})` : '#222'); });
        },
    };
}

export { PINS };
