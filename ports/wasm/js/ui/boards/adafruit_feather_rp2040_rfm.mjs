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

const html = (s) => { const t = document.createElement('template'); t.innerHTML = s.trim(); return t.content; };

export function mount({ dev, boardArea, controls, lower, params }) {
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
      <pre id="radioLog" style="margin:6px 0 0;max-height:8em;overflow:auto;font-size:12px"></pre></div>`));
    const $ = (id) => document.getElementById(id);
    const air = dev.radio.air;
    const showAir = () => { air.rssi = Number($('rssi').value); air.loss = Number($('loss').value) / 100; $('rssiVal').textContent = `${air.rssi} dBm`; $('lossVal').textContent = `${$('loss').value}%`; };
    $('rssi').oninput = showAir; $('loss').oninput = showAir; showAir();
    let unlink = null;
    $('loraLink').onchange = () => { if ($('loraLink').checked) unlink = linkLoRaAir(air); else { unlink?.(); unlink = null; } };
    if (params.has('loralink')) { $('loraLink').checked = true; unlink = linkLoRaAir(air); }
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
        },
        key(e, down) { if (e.key.toLowerCase() !== 'b') return false; dev.button[down ? 'press' : 'release'](); return true; },
        state: () => ({ radio: dev.radio.status(), pixel: dev.pixels.shown()[0], led: dev.led.on }),
        api: { press: () => dev.button.press(), release: () => dev.button.release(), radio: () => dev.radio.status() },
        help: 'BOOT is board.BUTTON (hold it, or the B key). The radio is an RFM95 (SX1276, LoRa) or an RFM69 (SX1231, FSK), at the level adafruit_rfm9x and adafruit_rfm69 drive them; packets reach radios listening with the same settings (frequency, and spreading factor, bandwidth and sync word, or bitrate, sync word and key), after their time on air.',
    };
}
