// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/ui/realpins-card.mjs — the page's "Real pins over USB" card: the simulated board's output pins
// mirrored onto a real CircuitPython board (js/realpins/: the raw REPL over Web Serial, the mirror).
//
//   * Connect: the browser's own chooser picks the board's serial port (Chrome and Edge).
//   * Tick the pins to mirror, each with the real board's pin name (the same name by default): only
//     those are driven, as a real pin wired to something could be harmed.
//   * Start: the board's running program is stopped (Ctrl-C), two small helpers are put on it, and
//     from then on each change the program makes to a ticked pin is made there too (a pin it releases
//     becomes an input).  Stop: every pin it drove is released.
//   * The page's own board: a device on its bus.  The worker's board: the page's copy of its pin
//     levels, which the worker's snapshots bring every frame, followed each frame.
//   * A test can stand in for the serial port: window.__realPinsTransport (a function returning a
//     { write, onData, close } transport), used instead of Web Serial when it's there.

import { RawRepl } from '../realpins/raw-repl.mjs';
import { PinMirror } from '../realpins/mirror.mjs';
import { openWebSerial, webSerialAvailable } from '../realpins/webserial.mjs';

export function mountRealPinsCard(lower, { board, pins, log = (line) => console.log(line) }) {
    const card = document.createElement('div');
    card.className = 'card';
    card.id = 'realPinsCard';
    const usable = webSerialAvailable() || typeof window.__realPinsTransport === 'function';
    // One name per GPIO: the first the board's table gives (GP15, D5, ...).
    const byGpio = new Map();
    for (const [name, gpio] of Object.entries(pins || {})) if (!byGpio.has(gpio)) byGpio.set(gpio, name);
    const rows = [...byGpio].sort((a, b) => a[0] - b[0]);
    card.innerHTML = `<h2>Real pins over USB</h2>
      <div class="muted" style="font-size:12px">The pins you tick, driven on a real CircuitPython board too, as the program here drives
        them: plug the board in by USB, Connect, tick, Start.  Needs Chrome or Edge (Web Serial).  Starting stops the program
        running on the real board.  Only ticked pins are driven: check what's wired to them first.</div>
      <div class="row" style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;font-size:13px;margin-top:6px">
        <button type="button" id="rpConnect"${usable ? '' : ' disabled'}>Connect a board…</button>
        <button type="button" id="rpStart" disabled>Start</button>
        <button type="button" id="rpStop" disabled>Stop</button>
        <span id="rpStatus" class="muted">${usable ? 'not connected' : 'Web Serial isn\'t in this browser: use Chrome or Edge'}</span></div>
      <div id="rpPins" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:2px 10px;font-size:12px;margin-top:6px">
        ${rows.map(([gpio, name]) => `<label style="white-space:nowrap"><input type="checkbox" data-gpio="${gpio}"> ${name} →
          <input data-real="${gpio}" value="${name}" size="6" aria-label="The real board's pin for ${name}"></label>`).join('')}
      </div>`;
    lower.append(card);
    const $ = (id) => card.querySelector('#' + id);
    const status = (text) => { $('rpStatus').textContent = text; };
    let transport = null, repl = null, mirror = null, follow = 0;

    $('rpConnect').onclick = async () => {
        try {
            transport = typeof window.__realPinsTransport === 'function' ? await window.__realPinsTransport() : await openWebSerial();
            repl = new RawRepl(transport);
            status('connected: tick pins, then Start');
            $('rpConnect').disabled = true; $('rpStart').disabled = false;
        } catch (e) { status(`not connected: ${e.message}`); }
    };

    $('rpStart').onclick = async () => {
        const chosen = {};
        for (const box of card.querySelectorAll('input[data-gpio]')) {
            if (box.checked) chosen[box.dataset.gpio] = card.querySelector(`input[data-real="${box.dataset.gpio}"]`).value.trim();
        }
        if (!Object.keys(chosen).length) { status('tick at least one pin'); return; }
        $('rpStart').disabled = true;
        try {
            mirror = new PinMirror(repl, { pins: chosen, log });
            await mirror.start();
        } catch (e) { status(`couldn't start: ${e.message}`); $('rpStart').disabled = false; return; }
        if (board.remote) {
            // The worker's board: follow the page's copy of its pin levels, each frame.
            const last = new Map(Object.keys(chosen).map((g) => [Number(g), board.bus.readPin(Number(g))]));
            const tick = () => {
                if (!mirror?.running) return;
                for (const [g, was] of last) {
                    const now = board.bus.readPin(g);
                    if (now !== was) { last.set(g, now); mirror.onPinChanged(g, now, null, false); }
                }
                follow = requestAnimationFrame(tick);
            };
            follow = requestAnimationFrame(tick);
        } else {
            board.bus.addPinDevice(mirror);
        }
        status(`mirroring ${Object.entries(chosen).map(([g, n]) => `${byGpio.get(Number(g))} → ${n}`).join(', ')}`);
        $('rpStop').disabled = false;
    };

    $('rpStop').onclick = async () => {
        $('rpStop').disabled = true;
        cancelAnimationFrame(follow);
        if (mirror) { await mirror.stop().catch(() => {}); mirror = null; }
        status('stopped (the real pins released); Start again, or reload to connect another board');
        $('rpStart').disabled = false;
    };

    return { card, get mirror() { return mirror; } };
}
