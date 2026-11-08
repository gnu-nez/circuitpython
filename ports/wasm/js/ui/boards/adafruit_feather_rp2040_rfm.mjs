// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/ui/boards/adafruit_feather_rp2040_rfm.mjs — the Feather RP2040 RFM95's
// part of board.html: its NeoPixel, LED and BOOT button, and the LoRa radio
// (what it's doing, what it sent and received), with the air's signal
// strength and packet loss, and a switch that shares the air with this page's
// other tabs, so Feathers in two tabs can talk.

import { linkLoRaAir } from '../../devices/sx1276.mjs';
import * as sensors from '../../devices/sensors.mjs';
import { attachWing, attachI2CPart, I2C_PARTS, WINGS } from '../../devices/sensors.mjs';
import { GAMEPAD_BUTTONS } from '../../devices/featherwings.mjs';
import { PINS } from '../../boards/adafruit_feather_rp2040_rfm.mjs';

const html = (s) => { const t = document.createElement('template'); t.innerHTML = s.trim(); return t.content; };

export function mount({ board, dev, boardArea, controls, lower, params }) {
    boardArea.append(html(`<div id="boardWrap" style="display:inline-block;padding:16px 22px;background:#1b1b1f;border-radius:10px;color:#ddd;font-size:13px">
        <b id="boardTitle">Feather RP2040 RFM</b>
        <div style="display:flex;gap:18px;align-items:center;margin-top:10px">
          <span><span class="led" id="neopixel" style="background:#222"></span> NeoPixel</span>
          <span><span class="led" id="led"></span> LED (D13)</span>
          <button type="button" id="boot" title="Hold: the BOOT button (board.BUTTON); or the B key">BOOT</button>
          <span>📡 <span id="radioName"></span>: <span id="radioMode"></span></span></div></div>`));
    controls.append(html(`<span class="muted">Signal</span>
      <div class="row"><input type="range" id="rssi" min="-130" max="-20" value="-60"><span id="rssiVal"></span></div>
      <span class="muted">Packet loss</span>
      <div class="row"><input type="range" id="loss" min="0" max="100" value="0"><span id="lossVal"></span></div>`));
    lower.append(html(`<div class="card" style="grid-column:1/-1"><h2>Radio</h2>
      <div id="radioState" style="font-size:13px"></div>
      <label style="display:block;margin-top:6px"><input type="checkbox" id="loraLink"> share the radio with this page's other tabs (Feathers in other tabs hear this one)</label>
      <pre id="radioLog" style="margin:6px 0 0;max-height:8em;overflow:auto;font-size:12px"></pre></div>
      <div class="card" style="grid-column:1/-1"><h2>FeatherWings and sensors</h2>
        <div class="row" style="display:flex;gap:6px;flex-wrap:wrap">
          <button type="button" class="addPart" data-wing="tft35">3.5" TFT FeatherWing</button>
          <button type="button" class="addPart" data-wing="eink42">4.2" e-ink (eInk Feather Friend)</button>
          <button type="button" class="addPart" data-part="si7021">Si7021</button>
          <button type="button" class="addPart" data-part="max17048">MAX17048 (LiPo gauge)</button>
          <button type="button" class="addPart" data-part="stcc4">STCC4 (CO₂)</button>
          <button type="button" class="addPart" data-part="gamepad">Mini I2C Gamepad</button></div>
        <p class="muted" style="margin:4px 0">Wings plug into D9 (CS) and D10 (D/C), as Adafruit's guides wire them; sensors go on STEMMA QT. <code>?parts=tft35,si7021</code> attaches at start.</p>
        <div id="wingViews" style="display:flex;gap:12px;flex-wrap:wrap;align-items:flex-start"></div>
        <div id="partList" class="muted" style="font-size:13px"></div></div>`));
    const $ = (id) => document.getElementById(id);
    const air = dev.radio.air;
    const showAir = () => {
        air.rssi = Number($('rssi').value); air.loss = Number($('loss').value) / 100;
        if (board.remote) { board.setAt(['radio', 'air'], 'rssi', air.rssi); board.setAt(['radio', 'air'], 'loss', air.loss); } $('rssiVal').textContent = `${air.rssi} dBm`; $('lossVal').textContent = `${$('loss').value}%`; };
    $('rssi').oninput = showAir; $('loss').oninput = showAir; showAir();
    let unlink = null;
    $('loraLink').onchange = () => { if ($('loraLink').checked) unlink = (board.remote ? board.link(new URL('../../devices/sx1276.mjs', import.meta.url).href, 'linkLoRaAir', ['radio', 'air']) : linkLoRaAir(air)); else { unlink?.(); unlink = null; } };
    if (params.has('loralink')) { $('loraLink').checked = true; unlink = (board.remote ? board.link(new URL('../../devices/sx1276.mjs', import.meta.url).href, 'linkLoRaAir', ['radio', 'air']) : linkLoRaAir(air)); }
    // FeatherWings and sensors, attached from the page (or ?parts=).
    const bus = board.bus;
    const attached = { wings: {}, parts: {} };
    const views = [];
    const addWing = (name) => {
        if (attached.wings[name]) return;
        const pins = { cs: PINS.d9, dc: PINS.d10, clock: PINS.sck, scl: PINS.scl };
        // In the worker mode the wing goes on the worker's bus too (board.attach).
        const w = board.remote ? board.attach(new URL('../../devices/sensors.mjs', import.meta.url).href, 'attachWing', sensors, name, pins) : attachWing(bus, name, pins);
        attached.wings[name] = w;
        const d = w.display, c = document.createElement('canvas');
        c.width = d.width; c.height = d.height;
        c.style.cssText = `width:${d.width / 2}px;height:${d.height / 2}px;border:1px solid #888;image-rendering:pixelated;background:#000`;
        c.title = WINGS[name].title;
        if (w.touch) {
            c.onpointerdown = c.onpointermove = (e) => { if (e.buttons) { const r = c.getBoundingClientRect(); w.touch.touch((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height); } };
            c.onpointerup = c.onpointerleave = () => w.touch.touch(null);
        }
        $('wingViews').append(c);
        views.push({ d, c, ctx: c.getContext('2d') });
        document.querySelector(`.addPart[data-wing="${name}"]`).disabled = true;
    };
    const addPart = (name) => {
        if (attached.parts[name]) return;
        attached.parts[name] = board.remote ? board.attach(new URL('../../devices/sensors.mjs', import.meta.url).href, 'attachI2CPart', sensors, name, { scl: PINS.scl })
            : attachI2CPart(bus, name, { scl: PINS.scl });
        document.querySelector(`.addPart[data-part="${name}"]`).disabled = true;
        if (name === 'gamepad') {
            const pad = document.createElement('div');
            pad.className = 'row';
            pad.innerHTML = '<span class="muted">Gamepad:</span> ' + Object.keys(GAMEPAD_BUTTONS).map((b) => `<button type="button" class="gp" data-b="${b}">${b}</button>`).join(' ');
            $('wingViews').append(pad);
            for (const b of pad.querySelectorAll('.gp')) { b.onpointerdown = () => attached.parts.gamepad.press(b.dataset.b); b.onpointerup = b.onpointerleave = () => attached.parts.gamepad.release(b.dataset.b); }
        }
    };
    for (const b of document.querySelectorAll('.addPart')) b.onclick = () => (b.dataset.wing ? addWing(b.dataset.wing) : addPart(b.dataset.part));
    for (const p of (params.get('parts') || '').split(',').filter(Boolean)) (WINGS[p] ? addWing : I2C_PARTS[p] ? addPart : () => {})(p);
    const drawWings = () => {
        for (const v of views) {
            const img = v.ctx.createImageData(v.d.width, v.d.height);
            for (let y = 0; y < v.d.height; y++) for (let x = 0; x < v.d.width; x++) { const [r, g, b] = v.d.rgb(x, y); const i = (y * v.d.width + x) * 4; img.data[i] = r; img.data[i + 1] = g; img.data[i + 2] = b; img.data[i + 3] = 255; }
            v.ctx.putImageData(img, 0, 0);
        }
        $('partList').textContent = Object.keys(attached.wings).concat(Object.keys(attached.parts)).map((n) => (WINGS[n] || I2C_PARTS[n]).title).join(' · ');
    };
    let frames = 0;

    $('boot').onpointerdown = () => dev.button.press();
    $('boot').onpointerup = $('boot').onpointerleave = () => dev.button.release();
    return {
        update() {
            const [r, g, b] = dev.pixels.shown()[0];
            $('neopixel').style.background = r || g || b ? `rgb(${r},${g},${b})` : '#222';
            $('led').classList.toggle('on', dev.led.on);
            $('boot').classList.toggle('on', dev.button.pressed);
            const st = dev.radio.status();
            $('radioMode').textContent = st.mode;
            $('radioName').textContent = st.bitrate ? 'RFM69' : 'RFM95';
            const how = st.bitrate ? `${st.bitrate} bps FSK${st.encrypted ? ' · AES' : ''}` : `SF${st.spreadingFactor} · ${st.bandwidthKHz} kHz · CR ${st.codingRate}`;
            $('radioState').textContent = `${st.mode} · ${st.frequencyMHz} MHz · ${how} · sent ${st.sent} · received ${st.received}${unlink ? ' · shared with other tabs' : ''}`;
            $('radioLog').textContent = st.history.join('\n');
            if (views.length && (frames++ % 6 === 0)) drawWings();
        },
        key(e, down) { if (e.key.toLowerCase() !== 'b') return false; dev.button[down ? 'press' : 'release'](); return true; },
        state: () => ({ radio: dev.radio.status(), pixel: dev.pixels.shown()[0], led: dev.led.on, wings: Object.keys(attached.wings), parts: Object.keys(attached.parts),
            tftPixel: attached.wings.tft35 ? attached.wings.tft35.display.rgb(30, 30) : null, einkRefreshes: attached.wings.eink42 ? attached.wings.eink42.display.refreshCount : null }),
        api: { press: () => dev.button.press(), release: () => dev.button.release(), radio: () => dev.radio.status() },
        help: 'BOOT is board.BUTTON (hold it, or the B key). The radio is an RFM95 (SX1276, LoRa) or an RFM69 (SX1231, FSK), at the level adafruit_rfm9x and adafruit_rfm69 drive them; packets reach radios listening with the same settings (frequency, and spreading factor, bandwidth and sync word, or bitrate, sync word and key), after their time on air.',
    };
}
