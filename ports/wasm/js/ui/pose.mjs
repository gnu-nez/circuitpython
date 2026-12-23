// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/ui/pose.mjs — where a board is and how it's turned, and what its
// accelerometer reads.  No DOM: the 3D view (pose-widget.mjs), the page's
// buttons and, later, the MCP server all drive the same BoardPose.
//
// World frame: x to the viewer's right, y up, z towards the viewer.
// Board frame (the accelerometer's axes): with the board standing upright,
// screen towards the viewer, they match the world frame.  So upright reads
// +1 g on Y, screen-up reads +1 g on Z (the dishwasher guide relies on
// y > 0 meaning right side up).
//
// R maps board coordinates to world coordinates.  The accelerometer reads
// the proper acceleration in board coordinates: R^T (up + a), in g, where
// up = (0, 1, 0) and a is the board's own acceleration from moving it.

const G = 9.80665;

const I3 = () => [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const mul = (a, b) => a.map((row) => [0, 1, 2].map((j) => row[0] * b[0][j] + row[1] * b[1][j] + row[2] * b[2][j]));
const mulVec = (m, v) => m.map((row) => row[0] * v[0] + row[1] * v[1] + row[2] * v[2]);
const transpose = (m) => [0, 1, 2].map((i) => [m[0][i], m[1][i], m[2][i]]);

function axisRotation(axis, rad) {
    const c = Math.cos(rad), s = Math.sin(rad);
    if (axis === 'x') return [[1, 0, 0], [0, c, -s], [0, s, c]];
    if (axis === 'y') return [[c, 0, s], [0, 1, 0], [-s, 0, c]];
    return [[c, -s, 0], [s, c, 0], [0, 0, 1]];
}

function orthonormalize(m) {     // Gram-Schmidt on the columns, against drift
    const col = (j) => [m[0][j], m[1][j], m[2][j]];
    const norm = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
    const x = norm(col(0));
    const yRaw = col(1), d = x[0] * yRaw[0] + x[1] * yRaw[1] + x[2] * yRaw[2];
    const y = norm(yRaw.map((v, i) => v - d * x[i]));
    const z = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
    return [0, 1, 2].map((i) => [x[i], y[i], z[i]]);
}

// Named orientations (the same six as the desktop simulator and the tests).
export const NAMED = {
    upright: () => I3(),
    upside_down: () => axisRotation('z', Math.PI),
    rotated_cw: () => axisRotation('z', -Math.PI / 2),     // turned clockwise, as the viewer sees it
    rotated_ccw: () => axisRotation('z', Math.PI / 2),
    face_up: () => axisRotation('x', -Math.PI / 2),         // lying flat, screen to the sky
    face_down: () => axisRotation('x', Math.PI / 2),
};
export const LABELS = {
    upright: 'upright', upside_down: 'upside down', rotated_cw: 'turned 90° clockwise',
    rotated_ccw: 'turned 90° counterclockwise', face_up: 'lying flat, screen up', face_down: 'lying flat, screen down',
};
const NAMED_READING = { upright: [0, 1, 0], upside_down: [0, -1, 0], rotated_cw: [-1, 0, 0],
    rotated_ccw: [1, 0, 0], face_up: [0, 0, 1], face_down: [0, 0, -1] };

export class BoardPose {
    constructor() {
        this.R = I3();
        this.position = [0, 0, 0];     // cm, world frame
        this.linearG = [0, 0, 0];      // the board's own acceleration, g, world frame
        this._samples = [];            // [tMs, position] for the acceleration estimate
        this._listeners = [];
    }

    onChange(fn) { this._listeners.push(fn); }
    _changed() { for (const fn of this._listeners) fn(this); }

    reset() {
        this.R = I3();
        this.position = [0, 0, 0];
        this.linearG = [0, 0, 0];
        this._samples = [];
        this._changed();
    }

    setNamed(name) {
        if (!NAMED[name]) throw new Error(`unknown orientation ${name}`);
        this.R = NAMED[name]();
        this._changed();
    }

    /** Turn the board about a world axis ('x' pitch, 'y' yaw, 'z' roll), in degrees. */
    rotate(axis, degrees) {
        this.R = orthonormalize(mul(axisRotation(axis, (degrees * Math.PI) / 180), this.R));
        this._changed();
    }

    /** Move the board (cm, world frame); call every frame while it moves. */
    setPosition(position, tMs = performance.now()) {
        this.position = position.slice();
        this._samples.push([tMs, this.position.slice()]);
        if (this._samples.length > 3) this._samples.shift();
        this._estimate();
        this._changed();
    }

    /** Call each frame: lets the movement acceleration settle when the board stops. */
    tick(tMs = performance.now()) {
        const last = this._samples[this._samples.length - 1];
        if (last && tMs - last[0] > 50) {
            this._samples.push([tMs, this.position.slice()]);
            if (this._samples.length > 3) this._samples.shift();
            const before = this.linearG.slice();
            this._estimate();
            if (before.some((v, i) => Math.abs(v - this.linearG[i]) > 1e-4)) this._changed();
        }
    }

    _estimate() {
        if (this._samples.length < 3) { this.linearG = [0, 0, 0]; return; }
        const [[t0, p0], [t1, p1], [t2, p2]] = this._samples;
        const dtA = (t1 - t0) / 1000, dtB = (t2 - t1) / 1000;
        if (dtA <= 0 || dtB <= 0) return;
        const a = [0, 1, 2].map((i) => {
            const vA = (p1[i] - p0[i]) / 100 / dtA, vB = (p2[i] - p1[i]) / 100 / dtB;   // m/s
            return ((vB - vA) / ((dtA + dtB) / 2)) / G;
        });
        // Smooth a little, and keep within what the LIS3DH can show (±16 g).
        this.linearG = a.map((v, i) => Math.max(-16, Math.min(16, 0.6 * v + 0.4 * this.linearG[i])));
    }

    /** What the accelerometer reads, in g, board axes [x, y, z]. */
    accelerometerG() {
        const proper = [this.linearG[0], 1 + this.linearG[1], this.linearG[2]];
        return mulVec(transpose(this.R), proper);
    }

    /** The named orientation closest to the current one (by gravity only). */
    nearestNamed() {
        const up = mulVec(transpose(this.R), [0, 1, 0]);
        let best = 'upright', bestDot = -2;
        for (const [name, v] of Object.entries(NAMED_READING)) {
            const d = v[0] * up[0] + v[1] * up[1] + v[2] * up[2];
            if (d > bestDot) { bestDot = d; best = name; }
        }
        return best;
    }

    /** Clockwise turn of the board in the screen plane, degrees (for a 2D view). */
    screenAngle() {
        return (-Math.atan2(this.R[1][0], this.R[0][0]) * 180) / Math.PI;
    }

    /** Whether the screen faces the viewer (rather than up, down or away). */
    facingViewer() { return this.R[2][2] > 0.35; }

    /** Pitch, yaw and roll in degrees (Y-X-Z order), for display. */
    angles() {
        const R = this.R;
        const pitch = Math.asin(Math.max(-1, Math.min(1, -R[1][2])));
        const yaw = Math.atan2(R[0][2], R[2][2]);
        const roll = Math.atan2(R[1][0], R[1][1]);
        return [pitch, yaw, roll].map((r) => Math.round((r * 180) / Math.PI) + 0);   // + 0: no -0
    }

    /** CSS matrix3d for this pose (CSS has y pointing down). */
    cssMatrix(scalePx = 1) {
        const R = this.R;
        const m = [[R[0][0], -R[0][1], R[0][2]], [-R[1][0], R[1][1], -R[1][2]], [R[2][0], -R[2][1], R[2][2]]];
        const [x, y, z] = this.position.map((v) => v * scalePx);
        return `matrix3d(${m[0][0]},${m[1][0]},${m[2][0]},0,${m[0][1]},${m[1][1]},${m[2][1]},0,${m[0][2]},${m[1][2]},${m[2][2]},0,${x},${-y},${z},1)`;
    }
}
