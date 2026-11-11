// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/ui/analyzer-card.mjs — the logic analyzer's card: up to four probes on the board's pins,
// their traces over time, decoded protocol bytes, and what each trace can be trusted for.
//
// The recorder (js/analyzer/recorder.mjs) runs where the bus is (the worker, or the page); the
// card talks to it through a client: { start(), stop(), clear(), status(), view(pins, ta, tb,
// width), findTrigger(cond, since) }, all returning promises.

const COLOURS = ['#e5484d', '#f5a623', '#30a46c', '#3e63dd'];
const ROW = 30, DECODE = 18, CLOCK = 22, RULER = 22, LABEL = 150;

const fmtT = (ms) => (Math.abs(ms) >= 1000 ? `${(ms / 1000).toFixed(3)} s` : Math.abs(ms) >= 1 ? `${ms.toFixed(3)} ms` : `${(ms * 1000).toFixed(1)} us`);
function niceStep(span, target) {
    const raw = span / target, p = 10 ** Math.floor(Math.log10(raw));
    return [1, 2, 5, 10].map((m) => m * p).find((s) => s >= raw) || p * 10;
}
const roleText = (r) => {
    if (!r) return '';
    if (r.kind === 'i2c') return `I2C ${r.line}, ${(r.frequency || 100000) / 1000} kHz`;
    if (r.kind === 'spi') return `SPI ${r.line}, ${(r.baudrate || 1e6) / 1000} kHz, mode ${(r.polarity ? 2 : 0) + (r.phase ? 1 : 0)}`;
    if (r.kind === 'uart') return `UART ${r.line || ''} ${r.baud || ''} baud`.replace(/\s+/g, ' ');
    return { pixels: 'NeoPixel data', pwm: 'PWM', pulses: 'IR pulses', analog: 'analog', parallel: `parallel bus ${r.line} (not captured)`, pio: 'rp2pio (not captured)', digital: 'digital' }[r.kind] || r.kind;
};

/**
 * @param {HTMLElement} card  the card's body
 * @param {object} o
 *   client   the recorder's client (above)
 *   pins     [{ pin, name }] the board's pins, for the pickers
 * @returns {{ addProbe(pin): number, setProbe(i, pin), probes(): number[], refresh() }}
 */
export function mountAnalyzer(card, { client, pins }) {
    const name = (p) => pins.find((x) => x.pin === p)?.name || `GPIO${p}`;
    card.innerHTML = `
      <div class="la-controls" style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;font-size:13px">
        <button type="button" class="la-rec" title="Start or stop recording (the last 10 seconds are kept)">● Record</button>
        <button type="button" class="la-clear" title="Forget what was recorded">Clear</button>
        <span style="margin-left:6px">Zoom</span>
        <button type="button" class="la-in" title="Zoom in (or the mouse wheel)">+</button>
        <button type="button" class="la-out" title="Zoom out">−</button>
        <button type="button" class="la-fit" title="The whole recording">Fit</button>
        <label title="Follow the newest events"><input type="checkbox" class="la-live" checked> Live</label>
        <label style="margin-left:6px">Trigger <select class="la-trig" aria-label="Trigger"></select></label>
        <input class="la-addr" size="5" placeholder="0x19" aria-label="I2C address to trigger on" hidden>
        <span class="la-status muted" style="margin-left:auto"></span>
      </div>
      <div class="la-probes" style="display:grid;grid-template-columns:auto auto minmax(0,240px) 1fr;gap:4px 8px;align-items:center;margin:6px 0;font-size:13px"></div>
      <div class="la-wrap" style="position:relative;overflow:hidden;border:1px solid var(--border);border-radius:8px;background:var(--code-bg)">
        <canvas class="la-canvas" style="display:block;width:100%;cursor:grab" aria-label="Logic analyzer traces"></canvas>
        <div class="la-cursor muted" style="position:absolute;top:2px;right:8px;font:11px ui-monospace,monospace;pointer-events:none"></div>
      </div>
      <ul class="la-notes muted" style="font-size:12px;margin:6px 0 0;padding-left:18px"></ul>
      <div class="muted" style="font-size:12px;margin-top:2px">Probes can also be clipped on in the Wiring card: click a signal there. Probing an I2C SDA or an SPI MOSI/MISO shows its clock under it.</div>`;
    const $ = (c) => card.querySelector(c);
    const canvas = $('.la-canvas'), ctx = canvas.getContext('2d');
    const probes = [null, null, null, null];
    const opts = ['<option value="">—</option>', ...pins.map((p) => `<option value="${p.pin}">${p.name}</option>`)].join('');
    for (let i = 0; i < 4; i++) {
        // One row of the grid per probe: its colour, its name, the pin, what the pin is.
        $('.la-probes').insertAdjacentHTML('beforeend', `<span style="display:inline-block;width:12px;height:12px;border-radius:3px;background:${COLOURS[i]}"></span>
          <span>CH${i + 1}</span><select class="la-pin" data-i="${i}" aria-label="Probe ${i + 1}" style="width:100%">${opts}</select>
          <span class="la-role muted" data-i="${i}" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis"></span>`);
    }
    let running = false, live = true, span = 20, tb = 0, t0 = 0, now = 0, views = [], trigger = null, triggered = null;
    const tbSet = (t) => { tb = t; };
    const setTrigOptions = () => {
        const sel = $('.la-trig'), was = sel.value;
        sel.innerHTML = '<option value="">none</option>' + probes.map((p, i) => (p === null ? '' : `<option value="rise:${i}">CH${i + 1} rising</option><option value="fall:${i}">CH${i + 1} falling</option>`)).join('')
            + '<option value="i2c">I2C address</option>';
        sel.value = [...sel.options].some((o) => o.value === was) ? was : '';
        $('.la-addr').hidden = sel.value !== 'i2c';
    };
    setTrigOptions();
    const setProbe = (i, pin) => {
        probes[i] = pin === null || pin === '' || pin === undefined ? null : Number(pin);
        card.querySelector(`.la-pin[data-i="${i}"]`).value = probes[i] === null ? '' : String(probes[i]);
        setTrigOptions();
        if (probes[i] !== null && !running) record(true);
        refresh();
    };
    card.querySelectorAll('.la-pin').forEach((s) => { s.onchange = () => setProbe(Number(s.dataset.i), s.value); });

    async function record(on) {
        running = on;
        $('.la-rec').textContent = on ? '■ Stop' : '● Record';
        if (on) { await client.start(); triggered = null; armTrigger(); live = $('.la-live').checked = true; } else await client.stop();
        refresh();
    }
    $('.la-rec').onclick = () => record(!running);
    $('.la-clear').onclick = async () => { await client.clear(); triggered = null; armTrigger(); refresh(); };
    const zoom = (f, at = null) => {
        const centre = at ?? (live ? tb : tb - span / 2);
        const right = live ? tb : centre + (tb - centre) * f;
        span = Math.min(10000, Math.max(0.005, span * f));
        if (!live) tb = right;
        refresh();
    };
    $('.la-in').onclick = () => zoom(0.5);
    $('.la-out').onclick = () => zoom(2);
    $('.la-fit').onclick = async () => { const st = await client.status(); live = $('.la-live').checked = false; span = Math.max(1, st.now - st.t0); tb = st.now; refresh(); };
    $('.la-live').onchange = () => { live = $('.la-live').checked; refresh(); };
    function armTrigger() {
        const v = $('.la-trig').value;
        $('.la-addr').hidden = v !== 'i2c';
        trigger = null;
        if (!v) return;
        if (v === 'i2c') { const a = parseInt($('.la-addr').value || '', 16); if (Number.isFinite(a)) trigger = { kind: 'i2c', address: a }; }
        else { const [k, i] = v.split(':'); if (probes[+i] !== null) trigger = { kind: k, pin: probes[+i] }; }
        trigger && (trigger.since = 0);
    }
    $('.la-trig').onchange = () => { armTrigger(); triggered = null; };
    $('.la-addr').onchange = () => { armTrigger(); triggered = null; };

    // Dragging pans (and stops following); the wheel zooms about the mouse.
    let drag = null;
    const xToT = (x) => tb - span + ((x - LABEL) / Math.max(1, canvas.clientWidth - LABEL)) * span;
    canvas.onpointerdown = (e) => { drag = { x: e.clientX, tb }; canvas.setPointerCapture(e.pointerId); canvas.style.cursor = 'grabbing'; };
    canvas.onpointermove = (e) => {
        const r = canvas.getBoundingClientRect(), x = e.clientX - r.left;
        if (drag) {
            live = $('.la-live').checked = false;
            tb = drag.tb - ((e.clientX - drag.x) / Math.max(1, canvas.clientWidth - LABEL)) * span;
            draw();
        }
        cursor(x > LABEL ? xToT(x) : null);
    };
    canvas.onpointerup = () => { drag = null; canvas.style.cursor = 'grab'; refresh(); };
    canvas.onpointerleave = () => cursor(null);
    canvas.addEventListener('wheel', (e) => {
        e.preventDefault();
        const r = canvas.getBoundingClientRect(), x = e.clientX - r.left;
        if (x > LABEL) { live = $('.la-live').checked = false; zoom(e.deltaY > 0 ? 1.25 : 0.8, xToT(x)); }
    }, { passive: false });

    let cursorT = null;
    function cursor(t) {
        cursorT = t;
        const el = $('.la-cursor');
        if (t === null) { el.textContent = ''; draw(); return; }
        const parts = [`t = ${fmtT(t - t0)}`];
        views.forEach((v, i) => { if (v) parts.push(`CH${i + 1} ${levelAt(v, t)}`); });
        el.textContent = parts.join('   ');
        draw();
    }
    const levelAt = (v, t) => { let l = v.level; for (const [et, ev] of v.edges) { if (et > t) break; l = ev; } return l; };

    // The rows: each probe, its decode row if it has one, and its reference clock.
    function layout() {
        const rows = [];
        views.forEach((v, i) => {
            if (!v) return;
            rows.push({ kind: 'wave', v, i, label: name(v.pin), colour: COLOURS[i], h: ROW });
            if (v.decode.length || ['i2c', 'spi', 'uart', 'pixels'].includes(v.role.kind)) rows.push({ kind: 'decode', v, i, h: DECODE });
            if (v.clock) rows.push({ kind: 'wave', v: v.clock, i, label: `${name(v.clock.pin)} (clock)`, colour: COLOURS[i], h: CLOCK, faint: true });
        });
        return rows;
    }

    function draw() {
        const dpr = window.devicePixelRatio || 1, W = canvas.clientWidth || 800;
        const rows = layout(), H = RULER + Math.max(60, rows.reduce((h, r) => h + r.h, 0)) + 6;
        if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
            canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); canvas.style.height = `${H}px`;
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const css = getComputedStyle(card), fg = css.getPropertyValue('--fg').trim() || '#222', muted = css.getPropertyValue('--muted').trim() || '#777';
        const border = css.getPropertyValue('--border').trim() || '#ccc';
        ctx.clearRect(0, 0, W, H);
        ctx.font = '11px ui-monospace, Menlo, Consolas, monospace';
        const ta = tb - span, plotW = W - LABEL, X = (t) => LABEL + ((t - ta) / span) * plotW;
        // The ruler.
        const step = niceStep(span, Math.max(2, plotW / 110));
        ctx.fillStyle = muted; ctx.strokeStyle = border; ctx.lineWidth = 1;
        for (let t = Math.ceil((ta - t0) / step) * step + t0; t <= tb; t += step) {
            const x = Math.round(X(t)) + 0.5;
            ctx.beginPath(); ctx.moveTo(x, RULER - 6); ctx.lineTo(x, H); ctx.globalAlpha = 0.35; ctx.stroke(); ctx.globalAlpha = 1;
            ctx.fillText(fmtT(t - t0), x + 3, 12);
        }
        if (!rows.length) { ctx.fillStyle = muted; ctx.fillText('Choose a pin for a probe above (or click a signal in the Wiring card).', LABEL, RULER + 30); }
        let y = RULER;
        for (const r of rows) {
            ctx.fillStyle = r.faint ? muted : fg;
            if (r.kind === 'wave') {
                ctx.fillText(r.label.length > 21 ? r.label.slice(0, 20) + '…' : r.label, 6, y + r.h / 2 + 4);
                drawWave(r, y, X, ta);
            } else drawDecode(r.v, y, X, ta, fg, muted);
            y += r.h;
        }
        if (triggered !== null && triggered >= ta && triggered <= tb) {
            ctx.strokeStyle = '#d97706'; ctx.setLineDash([4, 3]); ctx.beginPath(); ctx.moveTo(X(triggered) + 0.5, RULER); ctx.lineTo(X(triggered) + 0.5, H); ctx.stroke(); ctx.setLineDash([]);
        }
        if (cursorT !== null) {
            ctx.strokeStyle = fg; ctx.globalAlpha = 0.5; ctx.beginPath(); ctx.moveTo(X(cursorT) + 0.5, RULER); ctx.lineTo(X(cursorT) + 0.5, H); ctx.stroke(); ctx.globalAlpha = 1;
        }
    }

    function drawWave(r, y, X, ta) {
        const v = r.v, top = y + 5, bot = y + r.h - 5, Y = (l) => (l ? top : bot);
        ctx.strokeStyle = r.colour; ctx.lineWidth = r.faint ? 1 : 1.5; ctx.globalAlpha = r.faint ? 0.7 : 1;
        if (v.role.captured === false) {
            ctx.fillStyle = r.colour; ctx.globalAlpha = 0.15; ctx.fillRect(LABEL, top, canvas.clientWidth - LABEL, bot - top); ctx.globalAlpha = 1;
            ctx.fillStyle = r.colour; ctx.fillText('not captured (see the notes below)', LABEL + 8, y + r.h / 2 + 4);
            return;
        }
        if (v.analog) {
            ctx.beginPath();
            let last = null;
            for (const [t, val] of v.analog) {
                const yy = bot - (val / 65535) * (bot - top);
                if (last === null) { ctx.moveTo(LABEL, yy); } else { ctx.lineTo(Math.max(LABEL, X(t)), last); ctx.lineTo(Math.max(LABEL, X(t)), yy); }
                last = yy;
            }
            if (last !== null) ctx.lineTo(canvas.clientWidth, last);
            ctx.stroke(); ctx.globalAlpha = 1;
            return;
        }
        ctx.beginPath();
        let l = v.level;
        ctx.moveTo(LABEL, Y(l));
        for (const [t, nl] of v.edges) { const x = X(t); ctx.lineTo(x, Y(l)); ctx.lineTo(x, Y(nl)); l = nl; }
        ctx.lineTo(canvas.clientWidth, Y(l));
        ctx.stroke();
        // Too many edges for the width: a hatched band (zoom in to see them).
        for (const [a, b] of v.dense) {
            const xa = Math.max(LABEL, X(a)), xb = Math.max(xa + 1, X(b));
            ctx.fillStyle = r.colour; ctx.globalAlpha = 0.35; ctx.fillRect(xa, top, xb - xa, bot - top);
            ctx.globalAlpha = 0.9;
            for (let x = xa; x < xb; x += 6) { ctx.beginPath(); ctx.moveTo(x, bot); ctx.lineTo(Math.min(xb, x + 6), top); ctx.stroke(); }
        }
        ctx.globalAlpha = 1; ctx.lineWidth = 1;
    }

    function drawDecode(v, y, X, ta, fg, muted) {
        const colour = { start: '#3e63dd', stop: '#3e63dd', address: '#8a2bb3', data: fg, ack: '#30a46c', nack: '#e5484d', char: fg, pixel: fg };
        for (const d of v.decode) {
            const xa = Math.max(LABEL, X(d.t0)), xb = Math.min(canvas.clientWidth, X(d.t1)), w = xb - xa;
            if (w < 1) continue;
            ctx.strokeStyle = colour[d.kind] || fg; ctx.globalAlpha = 0.8;
            ctx.strokeRect(xa + 0.5, y + 2.5, Math.max(1, w - 1), DECODE - 5); ctx.globalAlpha = 1;
            const tw = ctx.measureText(d.text).width;
            if (w > tw + 4) { ctx.fillStyle = colour[d.kind] || fg; ctx.fillText(d.text, xa + (w - tw) / 2, y + DECODE - 5); }
        }
    }

    // Ask the recorder for the visible span (a little more often while recording live).
    let pending = false;
    async function refresh() {
        if (pending) return;
        pending = true;
        try {
            const st = await client.status();
            running = st.running; t0 = st.t0; now = st.now;
            $('.la-rec').textContent = running ? '■ Stop' : '● Record';
            if (running && trigger && triggered === null) {
                const t = await client.findTrigger(trigger, trigger.since || st.t0);
                if (t !== null) {
                    triggered = t;
                    live = $('.la-live').checked = false;
                    tb = t + span * 0.75;
                    setTimeout(() => record(false), Math.max(50, span * 0.75 + 20));
                } else trigger.since = now;
            }
            if (live) tb = now;
            const list = probes.map((p) => p);
            const W = Math.max(200, (canvas.clientWidth || 800) - LABEL);
            const want = [];
            list.forEach((p) => { if (p !== null) want.push(p); });
            const got = want.length ? await client.view(want, tb - span, tb, W) : [];
            const byPin = new Map(got.map((v) => [v.pin, v]));
            // Each probe's reference clock (SDA -> SCL, MOSI/MISO -> SCK).
            const clocks = got.filter((v) => v.clock !== undefined && v.clock !== null).map((v) => v.clock);
            const clockViews = clocks.length ? await client.view([...new Set(clocks)], tb - span, tb, W) : [];
            views = list.map((p) => {
                if (p === null) return null;
                const v = byPin.get(p);
                if (!v) return null;
                return { ...v, clock: v.clock != null ? clockViews.find((c) => c.pin === v.clock) || null : null };
            });
            views.forEach((v, i) => { card.querySelector(`.la-role[data-i="${i}"]`).textContent = v ? roleText(v.role) : ''; });
            const notes = new Map();
            views.forEach((v, i) => { if (v) for (const n of v.notes) notes.set(n, [...(notes.get(n) || []), `CH${i + 1}`]); });
            $('.la-notes').innerHTML = [...notes].map(([n, chs]) => `<li><b>${chs.join(', ')}</b>: ${n.replace(/</g, '&lt;')}</li>`).join('');
            $('.la-status').textContent = `${running ? 'recording' : 'stopped'} · ${fmtT(span)} shown${triggered !== null ? ` · triggered at ${fmtT(triggered - t0)}` : ''}`;
            draw();
        } finally { pending = false; }
    }
    const loop = () => { if (running || drag) refresh(); setTimeout(() => requestAnimationFrame(loop), 80); };
    loop();
    return {
        addProbe(pin) {
            let i = probes.indexOf(pin);
            if (i >= 0) return i;
            i = probes.indexOf(null);
            if (i < 0) i = 3;
            setProbe(i, pin);
            return i;
        },
        setProbe, probes: () => probes.slice(), refresh, record,
        /** Show [ta, tb] (times as the recorder keeps them), not following. */
        show(ta, tb) { live = $('.la-live').checked = false; span = Math.max(0.005, tb - ta); tbSet(tb); return refresh(); },
        /** Arm a trigger: 'rise:0' | 'fall:2' | 'i2c' (with an address). */
        setTrigger(value, address = '') { $('.la-addr').value = address; $('.la-trig').value = value; armTrigger(); triggered = null; },
        state: () => ({ running, live, span, probes: probes.slice(), triggered, rows: layout().map((r) => ({ kind: r.kind, label: r.label })) }),
    };
}

/** A client for a recorder in this page (the board's own mode). */
export function localClient(recorder) {
    return {
        start: async () => recorder.start(),
        stop: async () => recorder.stop(),
        clear: async () => recorder.clear(),
        status: async () => ({ running: recorder.running, t0: recorder.t0, now: recorder.now(), dropped: recorder.dropped }),
        view: async (pins, ta, tb, width) => recorder.view(pins, ta, tb, width).map((v) => ({ ...v, clock: recorder.clockFor(v.pin) })),
        findTrigger: async (cond, since) => recorder.findTrigger(cond, since),
    };
}
