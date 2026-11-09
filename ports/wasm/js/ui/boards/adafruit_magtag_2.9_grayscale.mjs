// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/ui/boards/adafruit_magtag_2.9_grayscale.mjs — the MagTag's part of
// board.html: the board view (Adafruit's artwork with live parts and pin
// labels), the wiring view, the 3D orientation and movement control, quick
// turns, the light and battery sliders, and its keys (A-D, F, arrows, T).

import { LABELS as POSE_LABELS } from '../pose.mjs';
import { createPoseWidget } from '../pose-widget.mjs';
import { createMagTagBoardView, createMagTagWiringView } from '../magtag-board-view.mjs';

const ORIENTATIONS = ['upright', 'rotated_cw', 'upside_down', 'rotated_ccw'];
const FLIP = { upright: 'upside_down', upside_down: 'upright', rotated_cw: 'rotated_ccw',
    rotated_ccw: 'rotated_cw', face_up: 'face_down', face_down: 'face_up' };
const GRAYS = { exact: [[0, 0, 0], [85, 85, 85], [170, 170, 170], [255, 255, 255]],
    paper: [[38, 38, 40], [102, 102, 100], [163, 163, 158], [226, 226, 218]] };

const html = (s) => { const t = document.createElement('template'); t.innerHTML = s.trim(); return t.content; };

export function mount({ board, dev, pose, entry, boardArea, controls, lower, setStatus, status }) {
    // Board view, with the LED (on the back of the board) and view options under it.
    boardArea.append(html(`
      <div id="boardWrap"><div id="boardView"></div></div>
      <div id="indicators">
        <span><span class="led" id="led"></span> red LED (D13, on the back)</span>
        <label><input type="checkbox" id="pins" checked> show pins</label>
        <label><input type="checkbox" id="viewer" checked> turn with the board</label>
        <label><input type="checkbox" id="paper"> e-paper look</label>
      </div>`));
    controls.append(html(`
      <span class="muted">Quick turns</span>
      <div class="row">
        <button id="flip" title="Turn the board over (F)">Flip <kbd>F</kbd></button>
        <button id="ccw" title="Turn 90° counterclockwise (←)">⟲ <kbd>←</kbd></button>
        <button id="cw" title="Turn 90° clockwise (→)">⟳ <kbd>→</kbd></button>
        <button id="flat" title="Lay flat / stand up (T)">Lay flat <kbd>T</kbd></button>
        <span id="orientation" class="muted"></span>
      </div>
      <span class="muted">Light</span>
      <div class="row"><input type="range" id="light" min="0" max="100" value="50"><span id="lightVal"></span></div>
      <span class="muted">D10 touch</span>
      <div class="row"><button type="button" id="touchD10" title="Hold to touch the D10 pad (touchio, alarm.touch.TouchAlarm)">touch D10</button></div>
      <span class="muted">Battery</span>
      <div class="row"><input type="range" id="battery" min="300" max="420" value="400"><span id="batteryVal"></span></div>`));
    lower.append(html(`
      <div class="card"><h2>Orientation and movement (accelerometer)</h2><div id="pose3d"></div></div>
      <div class="card"><h2>Wiring: what each pin is connected to</h2><div id="wiring"></div></div>`));
    const $ = (id) => document.getElementById(id);

    const view = createMagTagBoardView($('boardView'), { artUrl: entry.art, devices: dev });
    const wiring = createMagTagWiringView($('wiring'), { bus: board.bus, devices: dev });
    const poseWidget = createPoseWidget($('pose3d'), pose, { frontArtUrl: entry.art, accel: dev.accel });
    poseWidget.setEnabled(Boolean(dev.accel));     // greyed out without an accelerometer (D9)
    $('pins').onchange = () => view.setShowPins($('pins').checked);

    let lastInPlane = 'upright';
    function applyPose() {
        dev.accel.setAcceleration(...pose.accelerometerG());
        const near = pose.nearestNamed();
        if (ORIENTATIONS.includes(near)) lastInPlane = near;
        const g = pose.accelerometerG().map((v) => (v * 9.806).toFixed(1));
        $('orientation').textContent = `${POSE_LABELS[near]} · accel ${g.join(', ')} m/s²`;
        const facing = pose.facingViewer();
        $('boardView').style.transform = $('viewer').checked && facing ? `rotate(${pose.screenAngle().toFixed(1)}deg)` : 'none';
        $('boardView').classList.toggle('away', !facing && near !== 'face_up');
    }
    pose.onChange(applyPose);
    const setOrientation = (name) => pose.setNamed(name);
    const flip = () => setOrientation(FLIP[pose.nearestNamed()]);
    const turn = (step) => setOrientation(ORIENTATIONS[(ORIENTATIONS.indexOf(ORIENTATIONS.includes(pose.nearestNamed())
        ? pose.nearestNamed() : lastInPlane) + step + 4) % 4]);
    const lay = () => setOrientation(ORIENTATIONS.includes(pose.nearestNamed()) ? 'face_up' : lastInPlane);
    $('flip').onclick = flip; $('cw').onclick = () => turn(1); $('ccw').onclick = () => turn(-1); $('flat').onclick = lay;
    $('viewer').onchange = applyPose;

    const holdButton = (letter, down) => dev.buttons[letter][down ? 'press' : 'release']();
    view.onButton((k, down, leaving) => { if (!leaving || dev.buttons[k].pressed) holdButton(k, down); });

    const showLight = () => { dev.light.setBrightness($('light').value / 100); $('lightVal').textContent = `${$('light').value}%`; };
    const showBattery = () => { dev.battery.setBattery($('battery').value / 100); $('batteryVal').textContent = `${($('battery').value / 100).toFixed(2)} V`; };
    $('light').oninput = showLight; $('battery').oninput = showBattery; showLight(); showBattery();

    let drawnRefresh = -1, drawnPalette = null, drawnFlash = null;
    function drawPanel() {
        const palette = $('paper').checked ? 'paper' : 'exact';
        // During a refresh the panel plays its waveform (the flash), step by step.
        const flashing = Boolean(dev.panel._busyUntil && dev.panel.flashImage);
        const flashKey = flashing ? dev.panel.flashStep : null;
        if (dev.panel.refreshCount === drawnRefresh && palette === drawnPalette && flashKey === drawnFlash) return;
        drawnRefresh = dev.panel.refreshCount; drawnPalette = palette; drawnFlash = flashKey;
        const { width, height, levels } = dev.panel.landscape(flashing ? dev.panel.flashImage : dev.panel.glass);
        const ctx = view.panelCanvas.getContext('2d');
        const img = ctx.createImageData(width, height);
        for (let i = 0; i < levels.length; i++) img.data.set([...GRAYS[palette][levels[i]], 255], i * 4);
        ctx.putImageData(img, 0, 0);
    }
    pose.reset();

    // D10's touch pad: hold the button (touchio.TouchIn(board.D10), alarm.touch.TouchAlarm(pin=board.D10)).
    const pad = dev.touch?.D10;
    if (pad) {
        const b = document.getElementById('touchD10');
        b.onpointerdown = () => { pad.touch(true); b.classList.add('on'); };
        b.onpointerup = b.onpointerleave = () => { pad.touch(false); b.classList.remove('on'); };
    }

    return {
        update() {
            drawPanel();
            view.update();
            wiring.update();
            $('led').classList.toggle('on', dev.led.on);
            const s = status();
            if (dev.panel._busyUntil && !/Deep sleep|Error/.test(s)) setStatus('Running — panel refreshing');
            else if (s === 'Running — panel refreshing') setStatus('Running code.py');
        },
        /** Keys: A-D hold the buttons, F flips, arrows turn, T lays flat.  Returns true if handled. */
        key(e, down) {
            const k = e.key.toUpperCase();
            if (k.length === 1 && 'ABCD'.includes(k)) { holdButton(k, down); return true; }
            if (!down) return false;
            if (k === 'F') flip();
            else if (e.key === 'ArrowRight') turn(1);
            else if (e.key === 'ArrowLeft') turn(-1);
            else if (k === 'T') lay();
            else return false;
            return true;
        },
        state: () => ({ panel: dev.panel.kind || 'SSD1680', refreshes: dev.panel.refreshCount,
            pixels: dev.pixels.shown(), led: dev.led.on, orientation: pose.nearestNamed(),
            accelG: pose.accelerometerG(), angles: pose.angles() }),
        api: { flip, turn, setOrientation, holdButton },
        help: 'Buttons: click them on the board, or hold <kbd>A</kbd>–<kbd>D</kbd>. Board artwork: Adafruit Fritzing library (CC BY-SA 3.0).',
    };
}
