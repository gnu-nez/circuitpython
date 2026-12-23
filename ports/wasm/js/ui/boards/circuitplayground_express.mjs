// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/ui/boards/circuitplayground_express.mjs — the Circuit Playground
// Express's part of board.html: the round board with its ring of 10
// NeoPixels (#0 at the top left, counting counterclockwise as on the board),
// buttons A/B, the slide switch, the 7 touch pads, the red LED, light and
// temperature sliders, and the 3D control for its accelerometer.

import { createPoseWidget } from '../pose-widget.mjs';
import { createCpxBoardView } from '../cpx-board-view.mjs';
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

import { PADS as CPX_PADS, PARTS, attachPart as cpxAttachPart } from '../../boards/circuitplayground_express.mjs';
import { MINI_REMOTE, miniRemoteBytes, linkIr } from '../../devices/ir.mjs';

// A dial to spin with the mouse: 20 detents a turn, one detent per 18°.
function createDial(container, encoder) {
    container.innerHTML = `
      <svg viewBox="-60 -60 120 120" width="140" height="140" class="dial" role="img" aria-label="Rotary encoder dial: drag to turn" style="touch-action:none;cursor:grab">
        <circle r="52" fill="#2b2d33" stroke="#555"/><circle r="40" fill="#444" stroke="#777"/>
        <line class="dial-mark" x1="0" y1="-12" x2="0" y2="-36" stroke="#ffd34d" stroke-width="5" stroke-linecap="round"/>
      </svg>
      <div><button type="button" data-turn="-1">⟲ one step</button> <button type="button" data-turn="1">⟳ one step</button> <button type="button" class="dial-press" hidden title="Hold to press the encoder's switch">press</button></div>
      <div class="muted dial-count"></div>`;
    const svg = container.querySelector('svg'), mark = container.querySelector('.dial-mark');
    let angle = 0, drag = null, turned = 0;       // (turned: by the person, here; the encoder applies it as the program reads)
    const show = () => {
        mark.setAttribute('transform', `rotate(${angle})`);
        container.querySelector('.dial-count').textContent = `on ${encoder.pads.join(' + ')} · turned ${turned} detents`;
    };
    const turnBy = (detents) => { if (detents) { encoder.turn(detents); turned += detents; angle += detents * 18; show(); } };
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
    const pressButton = container.querySelector('.dial-press');
    if (encoder.switchPin !== null) {
        pressButton.hidden = false;
        pressButton.onpointerdown = () => { encoder.press(true); pressButton.classList.add('on'); };
        pressButton.onpointerup = pressButton.onpointerleave = () => { encoder.press(false); pressButton.classList.remove('on'); };
    }
    show();
    return { show };
}

// The user's real microphone (off by default; the browser asks): its samples
// go to the simulated microphone, which audiobusio.PDMIn records (resampled
// to the program's rate), and its loudness shows on the sound slider.
async function startRealMicrophone(dev, showLevel) {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const ctx = new AudioContext();
    ctx.resume().catch(() => {});        // started by the user's click, so allowed to run (not awaited: with no sound
                                         // device it may never start, and the tap below runs once it does)
    const source = ctx.createMediaStreamSource(stream);
    const tap = ctx.createScriptProcessor(1024, 1, 1);
    const mute = ctx.createGain();
    mute.gain.value = 0;                 // keeps the tap running without playing the room back
    tap.onaudioprocess = (e) => {
        const samples = e.inputBuffer.getChannelData(0);
        dev.microphone.feed(samples, ctx.sampleRate);
        let sum = 0;
        for (const v of samples) sum += v * v;
        dev.microphone.setLevel(Math.min(1, Math.sqrt(sum / samples.length) * 4));
        showLevel?.(dev.microphone.level);
    };
    source.connect(tap); tap.connect(mute); mute.connect(ctx.destination);
    return () => { tap.disconnect(); stream.getTracks().forEach((t) => t.stop()); ctx.close().catch(() => {}); dev.microphone.stopFeed(); };
}

export function mount({ dev, pose, board, params, entry, boardArea, controls, lower }) {
    // The board's own pads and parts (the Circuit Playground Bluefruit's differ from the CPX's).
    const PADS = dev.pads || CPX_PADS;
    const attachPart = (bus, kind, pads) => (dev.attachPart ? dev.attachPart(kind, pads) : cpxAttachPart(bus, kind, pads));
    boardArea.append(html(`<div id="boardWrap"><div id="cpxView"></div></div>
      <div id="indicators"><label><input type="checkbox" id="pins" checked> show pins</label></div>`));
    controls.append(html(`
      <span class="muted">Switch</span>
      <div class="row"><button id="switch" title="Slide switch (S)">left <kbd>S</kbd></button></div>
      <span class="muted">Light</span>
      <div class="row"><input type="range" id="light" min="0" max="100" value="30"><span id="lightVal"></span></div>
      <span class="muted">Sound</span>
      <div class="row"><input type="range" id="micLevel" min="0" max="100" value="2"><span id="micLevelVal"></span></div>
      <span class="muted">Temperature</span>
      <div class="row"><input type="range" id="temp" min="-10" max="50" value="22"><span id="tempVal"></span></div>
      <span class="muted">Orientation</span><div class="row"><span id="orientation" class="muted"></span></div>`));
    lower.append(html(`<div class="card"><h2>Orientation and movement (accelerometer)</h2><div id="pose3d"></div></div>
      <div class="card"><h2>Parts on the pads</h2>
        <div class="row" style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
          Rotary encoder on <select id="encA"></select> + <select id="encB"></select>, switch on <select id="encSw"><option value="">(none)</option></select> <button type="button" id="addEncoder">Add</button>
        </div>
        <div id="dial" style="margin-top:8px"></div>
        <h2 style="margin-top:14px">Crickit <span class="muted" id="crickitState">(not attached: a program that uses one attaches it)</span></h2>
        <button type="button" id="addCrickit">Attach a Crickit</button>
        <div id="crickit"></div>
        <div id="irCard"><h2 style="margin-top:14px">IR remote <span class="muted">(Adafruit Mini Remote, aimed at IR_RX)</span></h2>
        <div id="remote" style="display:grid;grid-template-columns:repeat(3,auto);gap:4px;justify-content:start"></div>
        <div style="margin-top:6px;font-size:13px"><span class="muted">Other remotes:</span>
          <button type="button" class="other-remote" data-proto="sony" title="Sony SIRC 12-bit: command 21 (power), address 1 (TV)">Sony TV power</button>
          <button type="button" class="other-remote" data-proto="samsung" title="Samsung: 07 07 02 FD (power)">Samsung TV power</button>
          <button type="button" class="other-remote" data-proto="rc5" title="Philips RC5: address 0, command 12 (standby); biphase, which adafruit_irremote can't decode meaningfully">Philips RC5 standby</button></div>
        <div style="margin-top:6px;font-size:13px;display:flex;gap:6px;align-items:center;flex-wrap:wrap"><span class="muted">Any code:</span>
          <select id="irProto" aria-label="IR protocol">
            <option value="nec">NEC</option><option value="samsung">Samsung</option>
            <option value="sony12">Sony SIRC 12-bit</option><option value="sony15">Sony SIRC 15-bit</option><option value="sony20">Sony SIRC 20-bit</option>
            <option value="rc5">Philips RC5</option></select>
          <label class="muted">address <input id="irAddr" value="0" size="5" aria-label="address"></label>
          <label class="muted">command <input id="irCmd" value="0" size="5" aria-label="command"></label>
          <button type="button" id="irSend">Send</button>
          <span class="muted" id="irSendNote"></span></div>
        <div class="muted" id="irSent" style="margin-top:6px">IR sent by the board: nothing yet</div>
        <label><input type="checkbox" id="irLink"> share IR with this page's other tabs (boards facing each other)</label></div>
        <p class="muted" style="margin:6px 0 0">Wire parts to the pads the way the guide does (e.g. a rotary encoder's A and B on A2 and A3). <code>?parts=rotary_encoder:A2,A3</code> adds one at start.</p>
      </div>`));
    controls.append(html(`<span class="muted">Microphone</span>
      <div class="row"><label><input type="checkbox" id="realMic"> use my microphone (the browser asks)</label></div>`));
    const $ = (id) => document.getElementById(id);
    const view = createCpxBoardView($('cpxView'), { artUrl: entry.art, devices: dev, view: dev.view || {} });
    view.onButton((k, down) => dev.buttons[k][down ? 'press' : 'release']());
    $('pins').onchange = () => view.setShowPins($('pins').checked);

    // Parts on the pads.
    for (const id of ['encA', 'encB', 'encSw']) for (const p of Object.keys(PADS)) document.getElementById(id).add(new Option(p, p));
    document.getElementById('encA').value = 'A2'; document.getElementById('encB').value = 'A3';
    const parts = [];
    const addEncoder = (pads) => {
        const enc = attachPart(board.bus, 'rotary_encoder', pads);
        parts.push(enc);
        createDial(document.getElementById('dial'), enc);
        document.getElementById('addEncoder').disabled = true;
        return enc;
    };
    document.getElementById('addEncoder').onclick = () => addEncoder([document.getElementById('encA').value, document.getElementById('encB').value, document.getElementById('encSw').value].filter(Boolean));
    const preset = (params.get('parts') || '').match(/rotary_encoder:([A-Z0-9]+),([A-Z0-9]+)(?:,([A-Z0-9]+))?/i);
    if (preset) addEncoder([preset[1], preset[2], preset[3]].filter(Boolean));
    // The Crickit: what the program drives (servos, motors, drives, NeoPixels),
    // and its inputs (signals, touch pads).
    let crickitPanel = null;
    document.getElementById('addCrickit').onclick = () => { if (!dev.crickit) dev.crickit = attachPart(board.bus, 'crickit', []); };
    const buildCrickit = () => {
        const c = document.getElementById('crickit');
        c.innerHTML = `
          <div class="crickit-grid" style="display:grid;grid-template-columns:auto 1fr;gap:4px 10px;align-items:center;margin-top:6px;font-size:13px">
            ${[1, 2, 3, 4].map((k) => `<span class="muted">Servo ${k}</span><span><svg width="60" height="34" viewBox="-30 -30 60 34"><path d="M-26 0 A26 26 0 0 1 26 0" fill="none" stroke="#999"/><line class="servo-arm" data-servo="${k}" x1="0" y1="0" x2="-24" y2="0" stroke="#e8a33d" stroke-width="3" stroke-linecap="round"/></svg> <span class="servo-val" data-servo="${k}"></span></span>`).join('')}
            ${[1, 2].map((k) => `<span class="muted">Motor ${k}</span><span><meter class="motor-bar" data-motor="${k}" min="-1" max="1" value="0" style="width:140px"></meter> <span class="motor-val" data-motor="${k}"></span></span>`).join('')}
            ${[1, 2, 3, 4].map((k) => `<span class="muted">Drive ${k}</span><span><meter class="drive-bar" data-drive="${k}" min="0" max="1" value="0" style="width:140px"></meter> <span class="drive-val" data-drive="${k}"></span></span>`).join('')}
            <span class="muted">Signals</span><span>${[1, 2, 3, 4, 5, 6, 7, 8].map((k) => `<button type="button" class="crickit-signal" data-signal="${k}" title="Signal ${k}: click to ground it (a button to GND), click again to release">${k}</button>`).join(' ')}</span>
            <span class="muted">Touch</span><span>${[1, 2, 3, 4].map((k) => `<button type="button" class="crickit-touch" data-touch="${k}" title="Hold to touch">T${k}</button>`).join(' ')}</span>
            <span class="muted">NeoPixels</span><span class="crickit-pixels"></span>
            <span class="muted">Steppers</span><span class="crickit-steppers muted"></span>
            <span class="muted">Speaker</span><span class="crickit-speaker muted" title="The Crickit's amplifier plays the CPX's A0 (audioio) on its Speaker terminal"></span>
          </div>`;
        for (const b of c.querySelectorAll('.crickit-signal')) b.onclick = () => {
            const k = Number(b.dataset.signal); b.classList.toggle('on');
            dev.crickit.setSignal(k, b.classList.contains('on') ? 0 : null);
        };
        for (const b of c.querySelectorAll('.crickit-touch')) {
            const k = Number(b.dataset.touch);
            b.onpointerdown = () => dev.crickit.touch(k, true);
            b.onpointerup = b.onpointerleave = () => dev.crickit.touch(k, false);
        }
        document.getElementById('addCrickit').hidden = true;
        document.getElementById('crickitState').textContent = '(attached: its seesaw at I2C 0x49; the CPX is drawn sitting on it)';
        view.onCrickit('boards/circuitplayground_express/art/crickit-front.svg');
        return c;
    };
    const updateCrickit = () => {
        if (!dev.crickit) return;
        if (!crickitPanel) crickitPanel = buildCrickit();
        const o = dev.crickit.outputs();
        o.servos.forEach((sv, i) => {
            const a = sv.angle === null ? 0 : sv.angle;
            const arm = crickitPanel.querySelector(`.servo-arm[data-servo="${i + 1}"]`);
            arm.setAttribute('x2', (-24 * Math.cos((a * Math.PI) / 180)).toFixed(1)); arm.setAttribute('y2', (-24 * Math.sin((a * Math.PI) / 180)).toFixed(1));
            arm.setAttribute('opacity', sv.angle === null ? 0.25 : 1);   // no pulses: the servo isn't driven
            crickitPanel.querySelector(`.servo-val[data-servo="${i + 1}"]`).textContent = sv.angle === null ? 'off' : `${sv.angle}° (${sv.pulse_us} µs)`;
        });
        o.motors.forEach((m, i) => { crickitPanel.querySelector(`.motor-bar[data-motor="${i + 1}"]`).value = m; crickitPanel.querySelector(`.motor-val[data-motor="${i + 1}"]`).textContent = m.toFixed(2); });
        o.drives.forEach((d, i) => { crickitPanel.querySelector(`.drive-bar[data-drive="${i + 1}"]`).value = d; crickitPanel.querySelector(`.drive-val[data-drive="${i + 1}"]`).textContent = `${Math.round(d * 100)}%`; });
        const playing = board.bus?.audio?.status().playing || [];
        crickitPanel.querySelector('.crickit-speaker').textContent = playing.length
            ? `playing ${playing.map((p) => (p.frequency ? `${p.frequency} Hz` : 'a sample')).join(', ')} (the CPX's A0, amplified)` : 'quiet';
        crickitPanel.querySelector('.crickit-steppers').textContent = `on the motor terminals ${o.steppers.motor} steps · on the drives ${o.steppers.drive} steps`;
        crickitPanel.querySelector('.crickit-pixels').innerHTML = o.neopixels.map(([r, g, b]) => `<span style="display:inline-block;width:14px;height:14px;border-radius:50%;margin-right:3px;border:1px solid #888;background:rgb(${r},${g},${b})"></span>`).join('') || '<span class="muted">none</span>';
    };
    if (/crickit/i.test(params.get('parts') || '')) dev.crickit = attachPart(board.bus, 'crickit', []);

    // The IR remote (boards with IR: not the Circuit Playground Bluefruit).
    if (!dev.irReceiver) document.getElementById('irCard').remove();
    else {
        // The IR remote: each button sends its NEC code to the IR receiver.
        for (const name of Object.keys(MINI_REMOTE)) {
            const b = document.createElement('button');
            b.type = 'button'; b.textContent = name; b.className = 'remote-button'; b.dataset.ir = name;
            // Held down, a remote sends the code and then NEC repeat codes.
            b.onpointerdown = () => dev.irReceiver.hold(miniRemoteBytes(name));
            b.onpointerup = b.onpointerleave = () => dev.irReceiver.release();
            document.getElementById('remote').appendChild(b);
        }
        // Other remotes' codes (js/devices/ir.mjs): Sony SIRC, Samsung, Philips RC5.
        const OTHER = { sony: { command: 21, address: 1 }, samsung: { bytes: [7, 7, 2, 253] }, rc5: { address: 0, command: 12 } };
        for (const b of document.querySelectorAll('.other-remote')) b.onclick = () => dev.irReceiver.sendIr(b.dataset.proto, OTHER[b.dataset.proto]);
        // Any code: NEC and Samsung as their usual 4 bytes (NEC: address, ~address,
        // command, ~command; Samsung: address, address, command, ~command); Sony
        // SIRC's command (7 bits) and address (5, 8 or 13 bits); RC5's address (5
        // bits) and command (6), its toggle bit flipping each send, as a remote's does.
        let rc5Toggle = 0;
        const IR_LIMITS = { nec: [255, 255], samsung: [255, 255], sony12: [31, 127], sony15: [255, 127], sony20: [8191, 127], rc5: [31, 63] };
        document.getElementById('irSend').onclick = () => {
            const proto = document.getElementById('irProto').value;
            const num = (id) => Number(document.getElementById(id).value.trim() || 0);
            const [maxAddr, maxCmd] = IR_LIMITS[proto];
            const a = num('irAddr'), c = num('irCmd');
            const note = document.getElementById('irSendNote');
            if (!(Number.isInteger(a) && Number.isInteger(c) && a >= 0 && c >= 0 && a <= maxAddr && c <= maxCmd)) {
                note.textContent = `address 0-${maxAddr}, command 0-${maxCmd} (decimal or 0x hex)`;
                return;
            }
            if (proto === 'nec') dev.irReceiver.sendIr('nec', { bytes: [a, a ^ 255, c, c ^ 255] });
            else if (proto === 'samsung') dev.irReceiver.sendIr('samsung', { bytes: [a, a, c, c ^ 255] });
            else if (proto.startsWith('sony')) dev.irReceiver.sendIr('sony', { command: c, address: a, bits: Number(proto.slice(4)) });
            else { dev.irReceiver.sendIr('rc5', { address: a, command: c, toggle: rc5Toggle }); rc5Toggle ^= 1; }
            note.textContent = `sent ${proto.replace(/(\d+)$/, ' $1-bit')} address ${a}, command ${c}`;
        };
        // IR between this page's tabs.
        let unlinkIr = null;
        document.getElementById('irLink').onchange = (e) => { if (e.target.checked) unlinkIr = (board.remote ? board.link(new URL('../../devices/ir.mjs', import.meta.url).href, 'linkIr', []) : linkIr(dev)); else if (unlinkIr) { unlinkIr(); unlinkIr = null; } };
        if (params.has('irlink')) { document.getElementById('irLink').checked = true; unlinkIr = (board.remote ? board.link(new URL('../../devices/ir.mjs', import.meta.url).href, 'linkIr', []) : linkIr(dev)); }
    }

    // The real microphone.
    let stopMic = null;
    document.getElementById('realMic').onchange = async (e) => {
        if (e.target.checked) {
            try { stopMic = await startRealMicrophone(dev, (l) => { document.getElementById('micLevelVal').textContent = `${Math.round(l * 100)}% (your microphone)`; }); }
            catch (err) { e.target.checked = false; alert(`No microphone: ${err.message}`); }
        } else if (stopMic) { stopMic(); stopMic = null; dev.microphone.setLevel(Number(document.getElementById('micLevel').value) / 100); }
    };

    const poseWidget = createPoseWidget($('pose3d'), pose, { widthPx: 160, heightPx: 160, depthPx: 8, frontArtUrl: entry.art, accel: dev.accel, view: 'above', storageKey: `cpwasm-pose-ref-${entry.id}` });
    poseWidget.setEnabled(Boolean(dev.accel));
    pose.onChange(() => {
        dev.accel.setAcceleration(...pose.accelerometerG());
        const g = pose.accelerometerG().map((v) => (v * 9.806).toFixed(1));
        $('orientation').textContent = `${POSE_LABELS[pose.nearestNamed()]} · accel ${g.join(', ')} m/s²`;
    });
    // (The CPX usually lies on the table: its widget starts it lying flat, seen from above.)

    const toggleSwitch = () => { dev.slideSwitch.toggle(); $('switch').firstChild.textContent = `${dev.slideSwitch.position} `; };
    $('switch').onclick = toggleSwitch;
    view.onSwitch(toggleSwitch);
    const showLight = () => { dev.light.setBrightness($('light').value / 100); $('lightVal').textContent = `${$('light').value}%`; };
    const showTemp = () => { dev.thermistor.setTemperature(Number($('temp').value)); $('tempVal').textContent = `${$('temp').value} °C`; };
    const showSound = () => { dev.microphone.setLevel($('micLevel').value / 100); $('micLevelVal').textContent = `${$('micLevel').value}% (microphone)`; };
    $('light').oninput = showLight; $('temp').oninput = showTemp; $('micLevel').oninput = showSound;
    showLight(); showTemp(); showSound();

    return {
        update() {
            view.update();
            updateCrickit();
            const last = dev.irLed ? dev.irLed.sent[dev.irLed.sent.length - 1] : null;
            if (last) document.getElementById('irSent').textContent = `IR sent by the board: ${dev.irLed.sent.length} time${dev.irLed.sent.length === 1 ? '' : 's'}, last ${last.nec ? 'NEC ' + JSON.stringify(last.nec) : last.pulses + ' pulses'}`;
        },
        key(e, down) {
            const k = e.key.toUpperCase();
            if (k === 'A' || k === 'B') { dev.buttons[k][down ? 'press' : 'release'](); return true; }
            if (k === 'S' && down) { toggleSwitch(); return true; }
            return false;
        },
        state: () => ({ pixels: dev.pixels.shown(), led: dev.led.on, switch: dev.slideSwitch.position,
            sound: dev.microphone.level, encoders: parts.map((p) => ({ pads: p.pads, turned: p.turned })), irSent: dev.irLed?.sent || [], crickit: dev.crickit ? dev.crickit.outputs() : null,
            orientation: pose.nearestNamed(), accelG: pose.accelerometerG() }),
        api: { press: (k) => dev.buttons[k].press(), release: (k) => dev.buttons[k].release(),
            touch: (pad, on = true) => dev.touch[pad].touch(on), toggleSwitch, turnEncoder: (n) => parts[0]?.turn(n) },
        help: 'Buttons: click them, or hold <kbd>A</kbd>/<kbd>B</kbd>. <kbd>S</kbd> slides the switch. Hold a pad to touch it, click the switch to slide it. Sound plays through this computer (the sound switch mutes it). Board artwork: Adafruit Fritzing library (CC BY-SA 3.0).',
    };
}
