// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/ui/boards/adafruit_pyportal.mjs — the PyPortal's part of board.html: its
// display, live (drawn from the ILI9341 model's frame; dimmed when the
// backlight is off), which is also the touchscreen (press, drag, let go); the
// status NeoPixel and red LED; light and temperature sliders; and the back of
// the board from Adafruit's artwork.

const html = (s) => { const t = document.createElement('template'); t.innerHTML = s.trim(); return t.content; };

export function mount({ dev, entry, board, params, boardArea, controls, lower }) {
    boardArea.append(html(`
      <div id="boardWrap"><div class="pyportal-front" style="display:inline-block;padding:18px 22px;background:#15161a;border-radius:14px;box-shadow:0 2px 8px rgba(0,0,0,.25)">
        <canvas id="tft" width="${dev.display.width}" height="${dev.display.height}" style="width:640px;max-width:100%;image-rendering:pixelated;background:#000;cursor:crosshair;touch-action:none;display:block"></canvas>
      </div></div>
      <div id="indicators">
        <span><span class="led" id="neopixel" style="background:#222"></span> status NeoPixel</span>
        <span><span class="led" id="led"></span> red LED (D13)</span>
        <span class="muted" id="tftState"></span>
      </div>`));
    controls.append(html(`
      <span class="muted">Light</span>
      <div class="row"><input type="range" id="light" min="0" max="100" value="50"><span id="lightVal"></span></div>
      ${dev.temperature ? `<span class="muted">Temperature</span>
      <div class="row"><input type="range" id="temp" min="-10" max="50" value="22"><span id="tempVal"></span> (ADT7410)</div>` : ''}
      <span class="muted">Touch</span><div class="row"><span class="muted" id="touchVal">press on the screen</span></div>`));
    lower.append(html(`<div class="card"><h2>SD card</h2>
        <label><input type="checkbox" id="sdIn"> a card in the slot</label>
        <div class="row" style="margin-top:6px"><input type="file" id="sdFiles" multiple disabled aria-label="Add files to the card"></div>
        <div class="muted" id="sdList" style="margin-top:6px;font-size:12px"></div>
        <p class="muted" style="margin:6px 0 0">Programs mount it as on the board (sdcardio, storage.VfsFat, storage.mount at /sd). Its files live in the drive's /.sdcard folder.</p>
      </div>`));
    // The back of the board, from Adafruit's artwork (the PyPortal's; the Titano has none here yet).
    if (entry.art) lower.append(html(`<div class="card"><h2>The back of the board</h2><img src="${entry.art}" alt="The back of the ${entry.name}" style="width:100%;max-width:520px"></div>`));
    const $ = (id) => document.getElementById(id);

    const canvas = $('tft'), ctx = canvas.getContext('2d'), img = ctx.createImageData(dev.display.width, dev.display.height);
    let drawn = -1;
    const at = (e) => { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]; };
    let down = false;
    canvas.addEventListener('pointerdown', (e) => { canvas.setPointerCapture(e.pointerId); down = true; dev.touchscreen.touch(...at(e)); });
    canvas.addEventListener('pointermove', (e) => { if (down) dev.touchscreen.touch(...at(e)); });
    canvas.addEventListener('pointerup', () => { down = false; dev.touchscreen.touch(null); });

    // The SD card: its files are the drive's /.sdcard folder (modules/sdcard_sim).
    const fs = board._wasi;
    if (fs?.dirs) fs.dirs.add('/sd');                 // the mount point, as a CIRCUITPY drive has
    const cardFiles = () => fs ? [...fs.files.keys()].filter((f) => f.startsWith('/.sdcard/')).map((f) => f.slice(9)) : [];
    const showCard = () => {
        const inserted = Boolean(fs?.dirs.has('/.sdcard'));
        $('sdIn').checked = inserted; $('sdFiles').disabled = !inserted;
        $('sdList').textContent = inserted ? `on the card: ${cardFiles().join(', ') || 'nothing yet'}` : 'no card';
    };
    $('sdIn').onchange = () => {
        if (!fs) return;
        if ($('sdIn').checked) fs.dirs.add('/.sdcard');
        else {
            for (const f of [...fs.files.keys()]) if (f.startsWith('/.sdcard/')) fs.files.delete(f);
            for (const d of [...fs.dirs]) if (d === '/.sdcard' || d.startsWith('/.sdcard/')) fs.dirs.delete(d);
        }
        showCard();
    };
    $('sdFiles').onchange = async () => {
        for (const f of $('sdFiles').files) board.writeFile(`/.sdcard/${f.name}`, new Uint8Array(await f.arrayBuffer()));
        $('sdFiles').value = '';
        showCard();
    };
    if (params?.has('sdcard') && fs) fs.dirs.add('/.sdcard');
    showCard();

    const showLight = () => { dev.light.setBrightness($('light').value / 100); $('lightVal').textContent = `${$('light').value}%`; };
    const showTemp = () => { dev.temperature.setTemperature(Number($('temp').value)); $('tempVal').textContent = `${$('temp').value} °C`; };
    $('light').oninput = showLight; showLight();
    if (dev.temperature) { $('temp').oninput = showTemp; showTemp(); }      // the Titano has no ADT7410

    return {
        update() {
            const d = dev.display;
            if (d.updates !== drawn) {
                drawn = d.updates;
                const f = d.frame, px = img.data;
                for (let i = 0; i < f.length; i++) {
                    const v = d.on ? f[i] : 0;
                    px[i * 4] = ((v >> 11) & 31) * 255 / 31; px[i * 4 + 1] = ((v >> 5) & 63) * 255 / 63; px[i * 4 + 2] = (v & 31) * 255 / 31; px[i * 4 + 3] = 255;
                }
                ctx.putImageData(img, 0, 0);
            }
            canvas.style.filter = dev.backlight.on ? 'none' : 'brightness(0.15)';
            $('tftState').textContent = d.on ? (dev.backlight.on ? '' : 'backlight off') : 'display off';
            const [r, g, b] = dev.pixels.shown()[0];
            $('neopixel').style.background = r || g || b ? `rgb(${r},${g},${b})` : '#222';
            $('led').classList.toggle('on', dev.led.on);
            const p = dev.touchscreen.point;
            $('touchVal').textContent = p ? `touching ${Math.round(p.x * 319)}, ${Math.round(p.y * 239)}` : 'press on the screen';
        },
        key() { return false; },
        state: () => ({ display: { on: dev.display.on, updates: dev.display.updates }, touch: dev.touchscreen.point,
            pixel: dev.pixels.shown()[0], led: dev.led.on }),
        api: { touch: (x, y) => dev.touchscreen.touch(x, y), pixel: (x, y) => dev.display.rgb(x, y),
            cardFile: (name, bytes) => { board.writeFile(`/.sdcard/${name}`, bytes); showCard(); } },
        help: 'The display is the touchscreen: press and drag on it. Board artwork (the back): Adafruit Fritzing library (CC BY-SA 3.0). The ESP32 Wi-Fi coprocessor goes online through the Network card; the SD card below.',
    };
}
