// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/ui/boards/circuitplayground_express.mjs — the Circuit Playground
// Express's part of board.html: the round board with its ring of 10
// NeoPixels (#0 at the top left, counting counterclockwise as on the board),
// buttons A/B, the slide switch, the 7 touch pads, the red LED, light and
// temperature sliders, and the 3D control for its accelerometer.
// (No artwork yet: a drawn board.  Adafruit's Fritzing part could replace it.)

import { createPoseWidget } from '../pose-widget.mjs';
import { LABELS as POSE_LABELS } from '../pose.mjs';

const NS = 'http://www.w3.org/2000/svg';
const html = (s) => { const t = document.createElement('template'); t.innerHTML = s.trim(); return t.content; };
const el = (name, attrs, parent, text) => {
    const e = document.createElementNS(NS, name);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (text !== undefined) e.textContent = text;
    parent.appendChild(e);
    return e;
};

import { PADS, PARTS, attachPart } from '../../boards/circuitplayground_express.mjs';
import { MINI_REMOTE, miniRemoteBytes } from '../../devices/ir.mjs';

// A dial to spin with the mouse: 20 detents a turn, one detent per 18°.
function createDial(container, encoder) {
    container.innerHTML = `
      <svg viewBox="-60 -60 120 120" width="140" height="140" class="dial" role="img" aria-label="Rotary encoder dial: drag to turn" style="touch-action:none;cursor:grab">
        <circle r="52" fill="#2b2d33" stroke="#555"/><circle r="40" fill="#444" stroke="#777"/>
        <line class="dial-mark" x1="0" y1="-12" x2="0" y2="-36" stroke="#ffd34d" stroke-width="5" stroke-linecap="round"/>
      </svg>
      <div><button type="button" data-turn="-1">⟲ one step</button> <button type="button" data-turn="1">⟳ one step</button></div>
      <div class="muted dial-count"></div>`;
    const svg = container.querySelector('svg'), mark = container.querySelector('.dial-mark');
    let angle = 0, drag = null;
    const show = () => {
        mark.setAttribute('transform', `rotate(${angle})`);
        container.querySelector('.dial-count').textContent = `on ${encoder.pads.join(' + ')} · turned ${encoder.turned} detents`;
    };
    const turnBy = (detents) => { if (detents) { encoder.turn(detents); angle += detents * 18; show(); } };
    const at = (e) => { const r = svg.getBoundingClientRect(); return Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2)) * 180 / Math.PI; };
    svg.addEventListener('pointerdown', (e) => { svg.setPointerCapture(e.pointerId); drag = { last: at(e), acc: 0 }; });
    svg.addEventListener('pointermove', (e) => {
        if (!drag) return;
        let d = at(e) - drag.last; if (d > 180) d -= 360; if (d < -180) d += 360;
        drag.last = at(e); drag.acc += d;
        const detents = Math.trunc(drag.acc / 18);
        if (detents) { drag.acc -= detents * 18; turnBy(detents); }
    });
    svg.addEventListener('pointerup', () => { drag = null; });
    for (const b of container.querySelectorAll('[data-turn]')) b.onclick = () => turnBy(Number(b.dataset.turn));
    show();
    return { show };
}

// The user's real microphone (off by default; the browser asks): its loudness
// drives the simulated microphone.
async function startRealMicrophone(dev) {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const ctx = new AudioContext();
    await ctx.resume();                  // started by the user's click, so allowed to run
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    ctx.createMediaStreamSource(stream).connect(analyser);
    const data = new Float32Array(analyser.fftSize);
    let running = true;
    const loop = () => {
        if (!running) return;
        analyser.getFloatTimeDomainData(data);
        let sum = 0;
        for (const v of data) sum += v * v;
        dev.microphone.setLevel(Math.min(1, Math.sqrt(sum / data.length) * 4));
        requestAnimationFrame(loop);
    };
    loop();
    return () => { running = false; stream.getTracks().forEach((t) => t.stop()); ctx.close(); };
}

export function mount({ dev, pose, board, params, boardArea, controls, lower }) {
    boardArea.append(html(`<div id="boardWrap"><svg id="cpx" viewBox="-110 -110 220 220" role="img" aria-label="Circuit Playground Express"></svg></div>`));
    controls.append(html(`
      <span class="muted">Switch</span>
      <div class="row"><button id="switch" title="Slide switch (S)">left <kbd>S</kbd></button></div>
      <span class="muted">Light</span>
      <div class="row"><input type="range" id="light" min="0" max="100" value="30"><span id="lightVal"></span></div>
      <span class="muted">Sound</span>
      <div class="row"><input type="range" id="sound" min="0" max="100" value="2"><span id="soundVal"></span></div>
      <span class="muted">Temperature</span>
      <div class="row"><input type="range" id="temp" min="-10" max="50" value="22"><span id="tempVal"></span></div>
      <span class="muted">Orientation</span><div class="row"><span id="orientation" class="muted"></span></div>`));
    lower.append(html(`<div class="card"><h2>Orientation and movement (accelerometer)</h2><div id="pose3d"></div></div>
      <div class="card"><h2>Parts on the pads</h2>
        <div class="row" style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
          Rotary encoder on <select id="encA"></select> + <select id="encB"></select> <button type="button" id="addEncoder">Add</button>
        </div>
        <div id="dial" style="margin-top:8px"></div>
        <h2 style="margin-top:14px">IR remote <span class="muted">(Adafruit Mini Remote, aimed at IR_RX)</span></h2>
        <div id="remote" style="display:grid;grid-template-columns:repeat(3,auto);gap:4px;justify-content:start"></div>
        <div class="muted" id="irSent" style="margin-top:6px">IR sent by the board: nothing yet</div>
        <p class="muted" style="margin:6px 0 0">Wire parts to the pads the way the guide does (e.g. a rotary encoder's A and B on A2 and A3). <code>?parts=rotary_encoder:A2,A3</code> adds one at start.</p>
      </div>`));
    controls.append(html(`<span class="muted">Microphone</span>
      <div class="row"><label><input type="checkbox" id="realMic"> use my microphone (the browser asks)</label></div>`));
    const $ = (id) => document.getElementById(id);
    const svg = $('cpx');
    svg.style.maxWidth = '420px';
    svg.style.width = '100%';
    el('circle', { cx: 0, cy: 0, r: 100, fill: '#1b1b1b', stroke: '#444' }, svg);
    el('text', { x: 0, y: 4, 'text-anchor': 'middle', fill: '#ddd', 'font-size': 9 }, svg, 'Circuit Playground Express');
    // 10 NeoPixels around the ring, #0 at the upper left going counterclockwise (as on the board).
    const pixels = [];
    for (let i = 0; i < 10; i++) {
        const a = (Math.PI / 180) * (-120 - i * 30 - (i >= 5 ? 30 : 0));
        const x = Math.cos(a) * 62, y = -Math.sin(a) * 62;
        pixels.push(el('circle', { cx: x, cy: y, r: 7, fill: '#2a2a2a', stroke: '#555' }, svg));
        el('text', { x: x * 1.22, y: y * 1.22 + 2, 'text-anchor': 'middle', fill: '#888', 'font-size': 5 }, svg, `#${i}`);
    }
    // Pads around the edge: A0-A7 (A1-A7 touch), with labels.
    const pads = {};
    const padNames = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7'];
    padNames.forEach((name, i) => {
        const a = (Math.PI / 180) * (-150 - i * 25);
        const x = Math.cos(a) * 92, y = -Math.sin(a) * 92;
        const g = el('g', { class: 'cpx-pad', 'data-pad': name, cursor: 'pointer' }, svg);
        pads[name] = el('circle', { cx: x, cy: y, r: 7, fill: '#b8963f', stroke: '#6b5520' }, g);
        el('text', { x, y: y + 2, 'text-anchor': 'middle', fill: '#111', 'font-size': 5 }, g, name);
        el('title', {}, g, `Touch pad ${name}: hold the mouse down to touch it`);
        g.addEventListener('pointerdown', () => dev.touch[name].touch(true));
        for (const ev of ['pointerup', 'pointerleave']) g.addEventListener(ev, () => dev.touch[name].touch(false));
    });
    const buttons = {};
    for (const [name, x] of [['A', -38], ['B', 38]]) {
        const g = el('g', { class: 'cpx-button', 'data-key': name, cursor: 'pointer' }, svg);
        buttons[name] = el('rect', { x: x - 9, y: 22, width: 18, height: 12, rx: 3, fill: '#666', stroke: '#999' }, g);
        el('text', { x, y: 44, 'text-anchor': 'middle', fill: '#ccc', 'font-size': 7 }, g, `Button ${name}`);
        g.addEventListener('pointerdown', () => dev.buttons[name].press());
        for (const ev of ['pointerup', 'pointerleave']) g.addEventListener(ev, () => dev.buttons[name].release());
    }
    const led = el('circle', { cx: 16, cy: -30, r: 3.5, fill: '#3c2a2a' }, svg);
    el('text', { x: 24, y: -28, fill: '#999', 'font-size': 5 }, svg, 'D13');
    const switchKnob = el('rect', { x: -14, y: -40, width: 10, height: 8, rx: 2, fill: '#ddd' }, svg);
    el('rect', { x: -16, y: -42, width: 24, height: 12, rx: 3, fill: 'none', stroke: '#888' }, svg);

    // Parts on the pads.
    for (const id of ['encA', 'encB']) for (const p of Object.keys(PADS)) document.getElementById(id).add(new Option(p, p));
    document.getElementById('encA').value = 'A2'; document.getElementById('encB').value = 'A3';
    const parts = [];
    const addEncoder = (pads) => {
        const enc = attachPart(board.bus, 'rotary_encoder', pads);
        parts.push(enc);
        createDial(document.getElementById('dial'), enc);
        document.getElementById('addEncoder').disabled = true;
        return enc;
    };
    document.getElementById('addEncoder').onclick = () => addEncoder([document.getElementById('encA').value, document.getElementById('encB').value]);
    const preset = (params.get('parts') || '').match(/rotary_encoder:([A-Z0-9]+),([A-Z0-9]+)/i);
    if (preset) addEncoder([preset[1], preset[2]]);
    // The IR remote: each button sends its NEC code to the IR receiver.
    for (const name of Object.keys(MINI_REMOTE)) {
        const b = document.createElement('button');
        b.type = 'button'; b.textContent = name; b.className = 'remote-button'; b.dataset.ir = name;
        b.onclick = () => dev.irReceiver.sendNec(miniRemoteBytes(name));
        document.getElementById('remote').appendChild(b);
    }
    // The real microphone.
    let stopMic = null;
    document.getElementById('realMic').onchange = async (e) => {
        if (e.target.checked) {
            try { stopMic = await startRealMicrophone(dev); }
            catch (err) { e.target.checked = false; alert(`No microphone: ${err.message}`); }
        } else if (stopMic) { stopMic(); stopMic = null; dev.microphone.setLevel(Number(document.getElementById('sound').value) / 100); }
    };

    const poseWidget = createPoseWidget($('pose3d'), pose, { widthPx: 160, heightPx: 160, depthPx: 8 });
    poseWidget.setEnabled(Boolean(dev.accel));
    pose.onChange(() => {
        dev.accel.setAcceleration(...pose.accelerometerG());
        const g = pose.accelerometerG().map((v) => (v * 9.806).toFixed(1));
        $('orientation').textContent = `${POSE_LABELS[pose.nearestNamed()]} · accel ${g.join(', ')} m/s²`;
    });
    pose.setNamed('face_up');      // the CPX usually lies on the table

    const toggleSwitch = () => { dev.slideSwitch.toggle(); $('switch').firstChild.textContent = `${dev.slideSwitch.position} `; };
    $('switch').onclick = toggleSwitch;
    const showLight = () => { dev.light.setBrightness($('light').value / 100); $('lightVal').textContent = `${$('light').value}%`; };
    const showTemp = () => { dev.thermistor.setTemperature(Number($('temp').value)); $('tempVal').textContent = `${$('temp').value} °C`; };
    const showSound = () => { dev.microphone.setLevel($('sound').value / 100); $('soundVal').textContent = `${$('sound').value}% (microphone)`; };
    $('light').oninput = showLight; $('temp').oninput = showTemp; $('sound').oninput = showSound;
    showLight(); showTemp(); showSound();

    return {
        update() {
            dev.pixels.shown().forEach(([r, g, b], i) => {
                const lit = r || g || b, peak = Math.max(r, g, b, 1);
                pixels[i].setAttribute('fill', lit ? `rgb(${(r / peak) * 255},${(g / peak) * 255},${(b / peak) * 255})` : '#2a2a2a');
                pixels[i].setAttribute('opacity', lit ? Math.min(1, 0.35 + peak / 255) : 1);
            });
            for (const [k, b] of Object.entries(buttons)) b.setAttribute('fill', dev.buttons[k].pressed ? '#cde' : '#666');
            for (const [k, p] of Object.entries(pads)) p.setAttribute('fill', dev.touch[k].touched ? '#ffd65a' : '#b8963f');
            led.setAttribute('fill', dev.led.on ? '#ff3b30' : '#3c2a2a');
            const last = dev.irLed.sent[dev.irLed.sent.length - 1];
            if (last) document.getElementById('irSent').textContent = `IR sent by the board: ${dev.irLed.sent.length} time${dev.irLed.sent.length === 1 ? '' : 's'}, last ${last.nec ? 'NEC ' + JSON.stringify(last.nec) : last.pulses + ' pulses'}`;
            switchKnob.setAttribute('x', dev.slideSwitch.position === 'left' ? -14 : -4);
        },
        key(e, down) {
            const k = e.key.toUpperCase();
            if (k === 'A' || k === 'B') { dev.buttons[k][down ? 'press' : 'release'](); return true; }
            if (k === 'S' && down) { toggleSwitch(); return true; }
            return false;
        },
        state: () => ({ pixels: dev.pixels.shown(), led: dev.led.on, switch: dev.slideSwitch.position,
            sound: dev.microphone.level, encoders: parts.map((p) => ({ pads: p.pads, turned: p.turned })), irSent: dev.irLed.sent,
            orientation: pose.nearestNamed(), accelG: pose.accelerometerG() }),
        api: { press: (k) => dev.buttons[k].press(), release: (k) => dev.buttons[k].release(),
            touch: (pad, on = true) => dev.touch[pad].touch(on), toggleSwitch, turnEncoder: (n) => parts[0]?.turn(n) },
        help: 'Buttons: click them, or hold <kbd>A</kbd>/<kbd>B</kbd>. <kbd>S</kbd> slides the switch. Hold a pad to touch it. Sound plays through this computer (the sound switch mutes it). Drawn board.',
    };
}
