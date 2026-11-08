// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/ui/ble-card.mjs — board.html's Bluetooth card, for boards with _bleio
// (js/devices/ble.mjs): what this board's radio is doing (advertising,
// connections, its GATT services), what's on the air, and a switch that
// shares the air with this page's other tabs, so boards in two tabs can
// connect, as IR's link does.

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
    </div>`));
    const $ = (id) => document.getElementById(id);
    let unlink = null;
    $('bleLink').onchange = () => {
        if ($('bleLink').checked) unlink = linkBleAir(air);
        else { unlink?.(); unlink = null; air.remote.clear(); }
    };
    if (params.has('blelink')) { $('bleLink').checked = true; unlink = linkBleAir(air); }
    const update = () => {
        const services = radio.services.map((s) => s.uuid).join(', ') || 'none';
        const conns = [...radio.connections.values()].map((c) => `${c.role} with ${air.remote.get(c.peer)?.name || c.peer}`).join('; ') || 'none';
        $('bleState').innerHTML = `This board: <b>${esc(radio.name)}</b> (${hex(radio.address)}) · ${radio.advertising ? '<b>advertising</b>' : 'not advertising'} · connections: ${esc(conns)} · services: ${esc(services)}`;
        const others = air.others(radio.id);
        $('bleNearby').textContent = 'On the air: ' + (others.length ? others.map((r) => `${r.name}${r.advertising ? ' (advertising)' : ''}`).join(', ') : unlink ? 'nothing yet' : 'nothing (share with other tabs to hear them)');
        $('bleLog').textContent = radio.history.slice(-20).join('\n');
    };
    setInterval(update, 300);
    update();
    return { state: () => ({ advertising: Boolean(radio.advertising), connections: radio.connections.size, others: air.others(radio.id).length, history: radio.history.slice() }) };
}
