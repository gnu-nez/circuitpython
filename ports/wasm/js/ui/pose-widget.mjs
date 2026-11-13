// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/ui/pose-widget.mjs — a small 3D model of the board to turn and move
// with the mouse, driving a BoardPose (pose.mjs) and so the accelerometer.
//
//   Rotate mode: drag left/right to yaw, up/down to pitch, Shift-drag to roll.
//   Move mode:   drag to move in X/Y, Shift-drag up/down for Z.  The board
//                stays where it's left, unless "spring back" is ticked: then
//                it returns on release, so a quick drag is a jolt the
//                accelerometer feels.
//   Reset puts it upright and still; Shake moves it side to side briefly.
//
// Plain CSS 3D transforms, no libraries.  The front face shows the board's
// artwork (pass its URL), so the model looks like the board.

import { LABELS } from './pose.mjs';

/** accel: the board's LIS3DH model, for Tap and Double tap (its click detector). */
// view: where the viewer is.  'front' (the MagTag, which stands up: its screen faces you) or 'above'
// (a board that lies on the table, such as the Circuit Playground: you look down at it, so its face,
// not its edge, is what you see).  home: the named orientation it starts in and Reset returns to.
export function createPoseWidget(container, pose, { frontArtUrl = null, widthPx = 231, heightPx = 157, depthPx = 10, accel = null, view = 'front', home = 'upright' } = {}) {
    container.classList.add('pose3d');
    container.innerHTML = `
      <div class="pose-tools">
        <button type="button" data-mode="rotate" class="on" title="Drag to pitch and yaw; Shift-drag to roll">Rotate</button>
        <button type="button" data-mode="move" title="Drag to move in X and Y; Shift-drag for Z">Move</button>
        <button type="button" data-act="reset" title="${home === 'upright' ? 'Upright' : 'Back as it started'} and still">Reset</button>
        <button type="button" data-act="shake" title="Shake side to side">Shake</button>
        <button type="button" data-act="tap" title="Tap the board (the accelerometer's click detector, if the program set it up)">Tap</button>
        <button type="button" data-act="dtap" title="Tap twice quickly">Double tap</button>
        <label class="pose-spring" title="In Move mode, return to the start when released"><input type="checkbox" data-opt="spring"> spring back</label>
      </div>
      <div class="pose-stage" tabindex="0" aria-label="3D board: drag to turn it">
        <div class="pose-board">
          <div class="pose-face pose-front"></div><div class="pose-face pose-back"><span>ESP32-S2</span></div>
          <div class="pose-face pose-left"></div><div class="pose-face pose-right"></div>
          <div class="pose-face pose-top"></div><div class="pose-face pose-bottom"></div>
        </div>
        <div class="pose-axes">${view === 'above' ? 'seen from above · x → · y towards you (the sky) · z ↓' : 'x → · y ↑ · z towards you'}</div>
      </div>
      <div class="pose-readout"><span class="pose-angles"></span><span class="pose-accel"></span></div>
      <div class="pose-hint"></div>
      <div class="pose-disabled" hidden></div>`;
    const $ = (sel) => container.querySelector(sel);
    const board = $('.pose-board'), stage = $('.pose-stage');
    const scale = Math.min(1, 190 / widthPx);
    const W = widthPx * scale, H = heightPx * scale, D = depthPx;
    board.style.width = `${W}px`;
    board.style.height = `${H}px`;
    const face = (sel, w, h, transform) => Object.assign($(sel).style, {
        width: `${w}px`, height: `${h}px`, left: `${(W - w) / 2}px`, top: `${(H - h) / 2}px`, transform });
    face('.pose-front', W, H, `translateZ(${D / 2}px)`);
    face('.pose-back', W, H, `rotateY(180deg) translateZ(${D / 2}px)`);
    face('.pose-left', D, H, `rotateY(-90deg) translateZ(${W / 2}px)`);
    face('.pose-right', D, H, `rotateY(90deg) translateZ(${W / 2}px)`);
    face('.pose-top', W, D, `rotateX(90deg) translateZ(${H / 2}px)`);
    face('.pose-bottom', W, D, `rotateX(-90deg) translateZ(${H / 2}px)`);
    if (frontArtUrl) $('.pose-front').style.backgroundImage = `url("${frontArtUrl}")`;

    let mode = 'rotate';
    const hints = { rotate: 'Drag to pitch and yaw · Shift-drag to roll',
        move: 'Drag to move in X/Y · Shift-drag for Z · stays put unless "spring back" is ticked' };
    const springBox = container.querySelector('[data-opt="spring"]');
    $('.pose-hint').textContent = hints[mode];
    for (const b of container.querySelectorAll('[data-mode]')) {
        b.addEventListener('click', () => {
            mode = b.dataset.mode;
            for (const o of container.querySelectorAll('[data-mode]')) o.classList.toggle('on', o === b);
            $('.pose-hint').textContent = hints[mode];
        });
    }

    let springFrom = null;      // [t0, position] while springing back
    let shakeUntil = 0;
    container.querySelector('[data-act="reset"]').addEventListener('click', () => { springFrom = null; shakeUntil = 0; pose.reset(); if (home !== 'upright') pose.setNamed(home); });
    container.querySelector('[data-act="shake"]').addEventListener('click', () => { springFrom = null; shakeUntil = performance.now() + 700; });
    for (const [act, double] of [['tap', false], ['dtap', true]]) {
        const b = container.querySelector(`[data-act="${act}"]`);
        if (!accel) { b.hidden = true; continue; }
        b.addEventListener('click', () => { const seen = accel.tap({ double }); b.title = seen ? 'Tapped' : "Tapped, but the program hasn't set up the accelerometer's tap detection"; });
    }

    let drag = null;
    stage.addEventListener('pointerdown', (e) => {
        if (container.classList.contains('off')) return;
        stage.setPointerCapture(e.pointerId);
        drag = { x: e.clientX, y: e.clientY, pos: pose.position.slice() };
        springFrom = null;
    });
    stage.addEventListener('pointermove', (e) => {
        if (!drag) return;
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        if (mode === 'rotate') {
            drag.x = e.clientX; drag.y = e.clientY;
            if (e.shiftKey) pose.rotate('z', -dx * 0.5);
            else { pose.rotate('y', dx * 0.5); pose.rotate('x', dy * 0.5); }
        } else {
            const p = drag.pos.slice();
            if (e.shiftKey) p[2] += dy / 8; else { p[0] += dx / 8; p[1] -= dy / 8; }
            pose.setPosition(p);
        }
    });
    const end = () => {
        if (drag && mode === 'move' && springBox.checked) springFrom = [performance.now(), pose.position.slice()];
        drag = null;
    };
    stage.addEventListener('pointerup', end);
    stage.addEventListener('pointercancel', end);

    function frame(now) {
        if (springFrom) {
            const t = Math.min(1, (now - springFrom[0]) / 250);
            const k = 1 - t * t * (3 - 2 * t);
            pose.setPosition(springFrom[1].map((v) => v * k), now);
            if (t >= 1) springFrom = null;
        } else if (now < shakeUntil) {
            pose.setPosition([3 * Math.sin((2 * Math.PI * 6 * (shakeUntil - now)) / 1000), 0, 0], now);
            if (shakeUntil - now < 20) pose.setPosition([0, 0, 0], now);
        }
        pose.tick(now);
        requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);

    function render() {
        // From above: the world turned so the sky points at the viewer (a flat board shows its face).
        board.style.transform = (view === 'above' ? 'rotateX(-90deg) ' : '') + pose.cssMatrix(8);
        const [p, y, r] = pose.angles();
        $('.pose-angles').textContent = `pitch ${p}° · yaw ${y}° · roll ${r}° · closest: ${LABELS[pose.nearestNamed()]}`;
        const a = pose.accelerometerG().map((g) => (g * 9.80665).toFixed(1));
        $('.pose-accel').textContent = `accelerometer x ${a[0]} · y ${a[1]} · z ${a[2]} m/s²`;
    }
    pose.onChange(render);
    render();

    return {
        /** Whether Move mode springs back on release (default: off). */
        setSpringBack(on) { springBox.checked = Boolean(on); },
        /** Grey the control out (with a reason) when the board has no accelerometer. */
        setEnabled(on, why = 'No accelerometer on this board') {
            container.classList.toggle('off', !on);
            const d = $('.pose-disabled');
            d.hidden = on;
            d.textContent = why;
        },
    };
}
