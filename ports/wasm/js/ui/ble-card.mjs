// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/ui/ble-card.mjs — board.html's Bluetooth card, for boards with _bleio
// (js/devices/ble.mjs): what this board's radio is doing (advertising,
// connections, its GATT services), what's on the air, and a switch that
// shares the air with this page's other tabs, so boards in two tabs can
// connect, as IR's link does.  And a phone, like Adafruit's Bluefruit
// Connect app: it scans, connects to a board's UART service, sends and
// receives text, and sends the app's Controller packets (control pad
// buttons and colours, adafruit_bluefruit_connect's ButtonPacket and
// ColorPacket).

import { BleAir, BleRadio, linkBleAir } from '../devices/ble.mjs';

const html = (s) => { const t = document.createElement('template'); t.innerHTML = s.trim(); return t.content; };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const hex = (a) => a.map((b) => b.toString(16).padStart(2, '0')).reverse().join(':');

/** The page's air and this board's radio (make it in setupDevices, before the board starts). */
export function makePageRadio(bus) {
    const air = new BleAir();
    const radio = new BleRadio().attach(bus);
    air.add(radio);
    return { air, radio };
}

export function mountBleCard({ lower, air, radio, params }) {
    lower.append(html(`<div class="card" style="grid-column:1/-1"><h2>Bluetooth LE</h2>
      <div id="bleState" style="font-size:13px"></div>
      <div id="bleNearby" class="muted" style="font-size:13px;margin-top:4px"></div>
      <label style="display:block;margin-top:6px"><input type="checkbox" id="bleLink"> share Bluetooth with this page's other tabs (boards in other tabs can scan for and connect to this one)</label>
      <pre id="bleLog" style="margin:6px 0 0;max-height:7em;overflow:auto;font-size:12px"></pre>
      <h2 style="margin-top:12px">Phone <span class="muted">(like Adafruit's Bluefruit Connect app)</span></h2>
      <div class="row" style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
        <button type="button" id="phoneScan">Scan</button><select id="phoneDevices" aria-label="Devices found"></select>
        <button type="button" id="phoneConnect" disabled>Connect</button><button type="button" id="phoneDisconnect" disabled>Disconnect</button>
        <span class="muted" id="phoneState">not connected</span></div>
      <div class="row" style="display:flex;gap:6px;margin-top:6px"><input id="phoneText" placeholder="UART: text to send (a newline is added)" style="flex:1" disabled><button type="button" id="phoneSend" disabled>Send</button></div>
      <pre id="phoneRx" style="margin:6px 0 0;min-height:2em;max-height:6em;overflow:auto;font-size:12px" aria-label="Received from the board"></pre>
      <div class="row" style="display:flex;gap:4px;flex-wrap:wrap;align-items:center;margin-top:6px"><span class="muted">Controller:</span>
        ${['1', '2', '3', '4'].map((b) => `<button type="button" class="pad" data-b="${b}" disabled>${b}</button>`).join('')}
        <button type="button" class="pad" data-b="5" disabled>▲</button><button type="button" class="pad" data-b="6" disabled>▼</button>
        <button type="button" class="pad" data-b="7" disabled>◀</button><button type="button" class="pad" data-b="8" disabled>▶</button>
        <label class="muted">colour <input type="color" id="phoneColor" value="#ff8000" disabled></label></div>
    </div>`));
    const $ = (id) => document.getElementById(id);
    let unlink = null;
    $('bleLink').onchange = () => {
        if ($('bleLink').checked) unlink = linkBleAir(air);
        else { unlink?.(); unlink = null; air.remote.clear(); }
    };
    if (params.has('blelink')) { $('bleLink').checked = true; unlink = linkBleAir(air); }
    // The phone: a radio of its own on this page's air (not a board).
    const UART = '6e400001b5a3f393e0a9e50e24dcca9e', RX = '6e400002b5a3f393e0a9e50e24dcca9e', TX = '6e400003b5a3f393e0a9e50e24dcca9e';
    const phone = new BleRadio({ name: 'Phone' });
    air.add(phone);
    let conn = null;
    const phoneUi = (on) => {
        for (const id of ['phoneDisconnect', 'phoneText', 'phoneSend', 'phoneColor']) $(id).disabled = !on;
        for (const b of document.querySelectorAll('.pad')) b.disabled = !on;
        $('phoneConnect').disabled = on || !$('phoneDevices').value;
        $('phoneState').textContent = on ? `connected to ${air.others(phone.id).find((r) => r.id === conn.peer)?.name || conn.peer}` : 'not connected';
    };
    $('phoneScan').onclick = () => {
        const found = phone.request({ op: 'scan' }).entries;
        $('phoneDevices').innerHTML = found.map((e) => `<option value="${esc(e.id)}">${esc((air.others(phone.id).find((r) => r.id === e.id) || {}).name || e.id)}</option>`).join('');
        $('phoneConnect').disabled = !found.length || Boolean(conn);
    };
    $('phoneConnect').onclick = () => {
        const peer = $('phoneDevices').value;
        const r = phone.request({ op: 'connect', peer });
        if (r.error) { $('phoneState').textContent = r.error; return; }
        conn = { id: r.conn, peer };
        const hasUart = phone.request({ op: 'discover', conn: r.conn }).services.some((x) => x.uuid === UART);
        phoneUi(true);
        if (!hasUart) $('phoneState').textContent += ' (no UART service)';
    };
    const disconnect = () => { if (conn) phone.request({ op: 'disconnect', conn: conn.id }); conn = null; phoneUi(false); };
    $('phoneDisconnect').onclick = disconnect;
    const write = (bytes) => { if (conn) phone.request({ op: 'write', conn: conn.id, service: UART, char: RX, data: [...bytes] }); };
    // Bluefruit Connect's packets: text, then bytes, then a checksum (the sum's complement).
    const packet = (text, extra = []) => { const b = [...new TextEncoder().encode(text), ...extra]; return [...b, (~b.reduce((x, y) => x + y, 0)) & 0xFF]; };
    $('phoneSend').onclick = () => { write(new TextEncoder().encode($('phoneText').value + '\n')); $('phoneText').value = ''; };
    $('phoneText').onkeydown = (e) => { if (e.key === 'Enter') $('phoneSend').onclick(); };
    for (const b of document.querySelectorAll('.pad')) {
        const send = (pressed) => write(packet(`!B${b.dataset.b}${pressed ? '1' : '0'}`));
        b.onpointerdown = () => send(true);
        b.onpointerup = b.onpointerleave = () => send(false);
    }
    $('phoneColor').onchange = () => { const v = $('phoneColor').value; write(packet('!C', [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16)))); };
    const takeNotifications = () => {
        for (const ev of phone.queue.splice(0)) {
            if (ev.ev === 'notified' && ev.char === TX) $('phoneRx').textContent += new TextDecoder().decode(new Uint8Array(ev.data));
            if (ev.ev === 'disconnected') { conn = null; phoneUi(false); }
        }
    };

    const update = () => {
        takeNotifications();
        const services = radio.services.map((s) => s.uuid).join(', ') || 'none';
        const conns = [...radio.connections.values()].map((c) => `${c.role} with ${air.remote.get(c.peer)?.name || c.peer}`).join('; ') || 'none';
        $('bleState').innerHTML = `This board: <b>${esc(radio.name)}</b> (${hex(radio.address)}) · ${radio.advertising ? '<b>advertising</b>' : 'not advertising'} · connections: ${esc(conns)} · services: ${esc(services)}`;
        const others = air.others(radio.id);
        $('bleNearby').textContent = 'On the air: ' + (others.length ? others.map((r) => `${r.name}${r.advertising ? ' (advertising)' : ''}`).join(', ') : unlink ? 'nothing yet' : 'nothing (share with other tabs to hear them)');
        $('bleLog').textContent = radio.history.slice(-20).join('\n');
    };
    setInterval(update, 300);
    update();
    return { state: () => ({ advertising: Boolean(radio.advertising), connections: radio.connections.size, others: air.others(radio.id).length, history: radio.history.slice(), phoneRx: $('phoneRx').textContent }) };
}
