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

import { resolvePinName, parseFilter, parseSpan } from '../analyzer/directives.mjs';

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
    return { pixels: 'NeoPixel data', pwm: 'PWM', pulses: 'IR pulses', analog: 'analog', parallel: `parallel bus ${r.line}`, pio: `rp2pio SM${r.sm} ${r.line}`, digital: 'digital' }[r.kind] || r.kind;
};

/**
 * @param {HTMLElement} card  the card's body
 * @param {object} o
 *   client   the recorder's client (above)
 *   pins     [{ pin, name }] the board's pins, for the pickers
 *   print    a line for the serial console (directives' warnings)
 * @returns {{ addProbe(pin): number, setProbe(i, pin), probes(): number[], refresh(), directive(d) }}
 */
export function mountAnalyzer(card, { client, pins, print = () => {} }) {
    const name = (p) => pins.find((x) => x.pin === p)?.name || `GPIO${p}`;
    card.innerHTML = `
      <div class="la-controls" style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;font-size:13px">
        <button type="button" class="la-rec" title="Start or stop recording (the last 10 seconds are kept)">● Record</button>
        <button type="button" class="la-clear" title="Forget what was recorded">Clear</button>
        <label class="la-keep-l" style="display:inline-flex;gap:4px;align-items:center">Keep
          <select class="la-keep"><option value="10">10 s</option><option value="30">30 s</option><option value="60">1 min</option><option value="120">2 min</option></select></label>
        <span style="margin-left:6px">Zoom</span>
        <button type="button" class="la-in" title="Zoom in (or the mouse wheel)">+</button>
        <button type="button" class="la-out" title="Zoom out">−</button>
        <button type="button" class="la-fit" title="The whole recording">Fit</button>
        <label title="Follow the newest events"><input type="checkbox" class="la-live" checked> Live</label>
        <label style="margin-left:6px">Trigger <select class="la-trig" aria-label="Trigger"></select></label>
        <input class="la-addr" size="5" placeholder="0x19" aria-label="I2C address to trigger on" hidden>
        <span class="la-status muted" style="margin-left:auto"></span>
      </div>
      <div class="la-filter" style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;font-size:13px;margin-top:6px">
        <label title="Show one device's transactions: they stay bright, the rest dims">Filter <select class="la-dev" aria-label="Filter: a device"><option value="">none</option></select></label>
        <select class="la-rw" aria-label="Filter: reads or writes" title="Reads, writes, or both (I2C)"><option value="">read and write</option><option value="r">reads</option><option value="w">writes</option></select>
        <input class="la-reg" size="5" placeholder="register" aria-label="Filter: register (the first byte written)" title="Only transactions whose first byte written is this register (I2C)">
        <button type="button" class="la-prev" title="The previous match" aria-label="Previous match">&lt;</button>
        <button type="button" class="la-next" title="The next match" aria-label="Next match">&gt;</button>
        <span class="la-count muted"></span>
        <label title="A list of the transactions (the filter's, or all); click one to show it"><input type="checkbox" class="la-showlist"> List</label>
      </div>
      <div class="la-probes" style="display:grid;grid-template-columns:auto auto minmax(0,240px) 1fr;gap:4px 8px;align-items:center;margin:6px 0;font-size:13px"></div>
      <div class="la-wrap" style="position:relative;overflow:hidden;border:1px solid var(--border);border-radius:8px;background:var(--code-bg)">
        <canvas class="la-canvas" style="display:block;width:100%;cursor:grab" aria-label="Logic analyzer traces"></canvas>
        <div class="la-cursor muted" style="position:absolute;top:2px;right:8px;font:11px ui-monospace,monospace;pointer-events:none"></div>
      </div>
      <div class="la-list" hidden style="max-height:180px;overflow:auto;margin-top:6px;border:1px solid var(--border);border-radius:8px">
        <table style="width:100%;border-collapse:collapse;font:12px ui-monospace,Menlo,Consolas,monospace">
          <thead><tr style="text-align:left"><th style="padding:2px 6px">time</th><th>device</th><th>R/W</th><th>register</th><th>bytes</th></tr></thead><tbody></tbody></table></div>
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
    let filter = null, filterIndex = null, devices = [];
    // A start in progress (no trigger search against the recording it replaces), and the stop a
    // trigger scheduled (cancelled by any start or stop).
    let starting = false, stopTimer = null;
    const tbSet = (t) => { tb = t; };
    const setTrigOptions = () => {
        const sel = $('.la-trig'), was = sel.value;
        sel.innerHTML = '<option value="">none</option>' + probes.map((p, i) => (p === null ? '' : `<option value="rise:${i}">CH${i + 1} rising</option><option value="fall:${i}">CH${i + 1} falling</option>`)).join('')
            + '<option value="i2c">I2C address</option>' + (filter ? '<option value="filter">the filter\'s match</option>' : '');
        sel.value = [...sel.options].some((o) => o.value === was) ? was : '';
        $('.la-addr').hidden = sel.value !== 'i2c';
    };
    setTrigOptions();
    // (A probe chosen by hand starts the recording; one a directive sets doesn't: the program's
    // `# logic: start` does.)
    const setProbe = (i, pin, { start = true } = {}) => {
        probes[i] = pin === null || pin === '' || pin === undefined ? null : Number(pin);
        card.querySelector(`.la-pin[data-i="${i}"]`).value = probes[i] === null ? '' : String(probes[i]);
        setTrigOptions();
        if (start && probes[i] !== null && !running) record(true);
        refresh();
    };
    card.querySelectorAll('.la-pin').forEach((s) => { s.onchange = () => setProbe(Number(s.dataset.i), s.value); });

    async function record(on) {
        clearTimeout(stopTimer); stopTimer = null;
        running = on;
        $('.la-rec').textContent = on ? '■ Stop' : '● Record';
        if (on) {
            starting = true; triggered = null;
            try { await client.start(); } finally { starting = false; }
            armTrigger(); live = $('.la-live').checked = true;
        } else await client.stop();
        refresh();
    }
    $('.la-rec').onclick = () => record(!running);
    // How much the recording keeps: the last N seconds (the user's choice, remembered; 10 s by default), or the last
    // 2,000,000 changes if there are more (a memory guard, about 220 MB at most, whatever the window).
    const KEEP_KEY = 'cpwasm-analyzer-keep-s';
    const keepSel = $('.la-keep');
    const applyKeep = async (s) => {
        const r = await client.limits?.({ seconds: s });
        const cap = (r?.maxEvents ?? 2_000_000).toLocaleString('en-US');
        const words = s >= 60 ? `${s / 60} minute${s === 60 ? '' : 's'}` : `${s} seconds`;
        $('.la-rec').title = `Start or stop recording (the last ${words} are kept, or the last ${cap} changes if there are more)`;
        $('.la-keep-l').title = `The recording keeps the last ${words}, or its last ${cap} changes if there are more: a tight loop toggling a pin can make that many (about 220 MB at most).`;
    };
    let keepS = 10;
    try { keepS = Number(localStorage.getItem(KEEP_KEY)) || 10; } catch { /* (storage refused: the default) */ }
    if (![...keepSel.options].some((o) => Number(o.value) === keepS)) keepS = 10;
    keepSel.value = String(keepS);
    applyKeep(keepS);
    keepSel.onchange = () => {
        const s = Number(keepSel.value);
        try { localStorage.setItem(KEEP_KEY, String(s)); } catch { /* (not remembered) */ }
        applyKeep(s);
    };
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
        else if (v === 'filter') { if (filter) trigger = { kind: 'filter', filter: { ...filter } }; }
        else { const [k, i] = v.split(':'); if (probes[+i] !== null) trigger = { kind: k, pin: probes[+i] }; }
        trigger && (trigger.since = 0);
    }
    $('.la-trig').onchange = () => { armTrigger(); triggered = null; };
    $('.la-addr').onchange = () => { armTrigger(); triggered = null; };

    // The filter: a device (from the ones seen), reads or writes, a register.
    const filterFromControls = () => {
        const d = devices.find((x) => x.key === $('.la-dev').value);
        if (!d) return null;
        const f = { ...d.filter };
        if (f.kind === 'i2c') {
            f.rw = $('.la-rw').value || null;
            const r = $('.la-reg').value.trim();
            f.register = r ? Number(r.startsWith('0x') ? parseInt(r, 16) : r) : null;
        }
        return f;
    };
    const keyOf = (f) => (f ? (f.kind === 'i2c' ? `i2c:${f.address}` : f.kind === 'spi' ? `spi:${f.cs}` : `uart:${f.pin}`) : '');
    const setFilter = (f) => {
        filter = f || null; filterIndex = null;
        if (filter && !devices.some((d) => d.key === keyOf(filter))) {
            devices.push({ key: keyOf(filter), filter: { ...filter }, label: filter.kind === 'i2c' ? `I2C 0x${filter.address.toString(16).padStart(2, '0')}` : keyOf(filter) });
            fillDevices();
        }
        $('.la-dev').value = keyOf(filter);
        if (filter?.kind === 'i2c') { $('.la-rw').value = filter.rw || ''; $('.la-reg').value = filter.register === null || filter.register === undefined ? '' : `0x${filter.register.toString(16)}`; }
        filterChanged();
    };
    const fillDevices = () => {
        const sel = $('.la-dev'), was = sel.value;
        sel.innerHTML = '<option value="">none</option>' + devices.map((d) => `<option value="${d.key}">${d.label.replace(/</g, '&lt;')}${d.count ? ` · ${d.count}` : ''}</option>`).join('');
        sel.value = devices.some((d) => d.key === was) ? was : '';
    };
    // A changed filter: the trigger's choices, and a trigger on the filter's match re-armed with it.
    const filterChanged = () => { filterIndex = null; setTrigOptions(); if ($('.la-trig').value === 'filter') { armTrigger(); triggered = null; } refresh(); };
    $('.la-dev').onchange = $('.la-rw').onchange = $('.la-reg').onchange = () => { filter = filterFromControls(); filterChanged(); };
    // > and <: from the match shown, or (none chosen yet) from the view's start (>) or end (<);
    // past the last or the first, round to the other end.
    const jump = async (dir) => {
        if (!filter) return;
        const from = filterIndex ? filterIndex.t0 : dir > 0 ? tb - span - 1e-6 : tb + 1e-6;
        let m = await client.nextMatch(filter, from, dir);
        if (!m) m = await client.nextMatch(filter, dir > 0 ? -Infinity : Infinity, dir);
        if (!m) return;
        filterIndex = m;
        live = $('.la-live').checked = false;
        // The match in the middle (its start a little in, when it's longer than the view).
        const len = m.t1 - m.t0;
        tb = len < span * 0.8 ? m.t0 + len / 2 + span / 2 : m.t0 + span * 0.9;
        refresh();
    };
    $('.la-prev').onclick = () => jump(-1);
    $('.la-next').onclick = () => jump(1);
    $('.la-showlist').onchange = () => { $('.la-list').hidden = !$('.la-showlist').checked; refresh(); };
    $('.la-list').addEventListener('click', (e) => {
        const tr = e.target.closest('tr[data-t0]');
        if (!tr) return;
        const a = Number(tr.dataset.t0), b = Number(tr.dataset.t1);
        live = $('.la-live').checked = false;
        tb = (b - a) < span * 0.8 ? a + (b - a) / 2 + span / 2 : a + span * 0.9;
        refresh();
    });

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
        const bg = css.getPropertyValue('--code-bg').trim() || '#fff', accent = css.getPropertyValue('--accent').trim() || '#2f6fd6';
        for (const r of rows) {
            const bands = r.v?.bands;
            if (bands) {                     // the filter's matches: a band behind
                ctx.fillStyle = accent; ctx.globalAlpha = 0.14;
                for (const [a, b] of bands.match) { const xa = Math.max(LABEL, X(a)), xb = Math.min(W, X(b)); if (xb > xa) ctx.fillRect(xa, y + 1, Math.max(1, xb - xa), r.h - 2); }
                ctx.globalAlpha = 1;
            }
            ctx.fillStyle = r.faint ? muted : fg;
            if (r.kind === 'wave') {
                ctx.fillText(r.label.length > 21 ? r.label.slice(0, 20) + '…' : r.label, 6, y + r.h / 2 + 4);
                drawWave(r, y, X, ta);
            } else drawDecode(r.v, y, X, ta, fg, muted);
            if (bands) {                     // the rest: dimmed
                ctx.fillStyle = bg; ctx.globalAlpha = 0.72;
                for (const [a, b] of bands.dim) { const xa = Math.max(LABEL, X(a)), xb = Math.min(W, X(b)); if (xb > xa) ctx.fillRect(xa, y, Math.max(1, xb - xa), r.h); }
                ctx.globalAlpha = 1;
            }
            y += r.h;
        }
        // The program's marks (# logic: mark ...): a dashed line and its label.
        const marks = views.find((v) => v)?.marks || [];
        ctx.font = '11px system-ui, sans-serif';
        for (const m of marks) {
            const x = Math.round(X(m.t)) + 0.5;
            if (x < LABEL || x > W) continue;
            ctx.strokeStyle = '#8a2bb3'; ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(x, RULER - 4); ctx.lineTo(x, H); ctx.stroke(); ctx.setLineDash([]);
            const text = `${m.label || 'mark'}${m.line ? ` (line ${m.line})` : ''}`;
            const tw = ctx.measureText(text).width;
            ctx.fillStyle = bg; ctx.globalAlpha = 0.85; ctx.fillRect(Math.min(x + 2, W - tw - 6), RULER - 2, tw + 4, 13); ctx.globalAlpha = 1;
            ctx.fillStyle = '#8a2bb3'; ctx.fillText(text, Math.min(x + 4, W - tw - 4), RULER + 8);
        }
        ctx.font = '11px ui-monospace, Menlo, Consolas, monospace';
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
            // An armed trigger: looked for while recording, and in a recording that's over (one a
            // program's directives started and stopped between two of these refreshes).  Not while
            // a start is in progress: the recording it replaces is still there.
            if (!starting && trigger && triggered === null) {
                const t = await client.findTrigger(trigger, trigger.since || st.t0);
                if (t !== null) {
                    triggered = t;
                    live = $('.la-live').checked = false;
                    tb = t + span * 0.75;
                    if (running) stopTimer = setTimeout(() => record(false), Math.max(50, span * 0.75 + 20));
                } else trigger.since = now;
            }
            if (live) tb = now;
            const list = probes.map((p) => p);
            const W = Math.max(200, (canvas.clientWidth || 800) - LABEL);
            const want = [];
            list.forEach((p) => { if (p !== null) want.push(p); });
            const got = want.length ? await client.view(want, tb - span, tb, W, { filter }) : [];
            // The devices seen (for the filter), the matches' count, the list.
            const devs = await client.devices();
            const fresh = devs.map((d) => ({ ...d, key: keyOf(d.filter) }));
            if (JSON.stringify(fresh.map((d) => [d.key, d.count])) !== JSON.stringify(devices.map((d) => [d.key, d.count]))) {
                for (const d of devices) if (!fresh.some((x) => x.key === d.key)) fresh.push(d);   // a filter set before its device was seen
                devices = fresh; fillDevices();
            }
            if (filter) {
                const all = await client.matching(filter);
                $('.la-count').textContent = all.length ? `${filterIndex ? `${filterIndex.index} of ` : ''}${all.length} match${all.length === 1 ? '' : 'es'}` : 'no matches yet';
            } else $('.la-count').textContent = '';
            if (!$('.la-list').hidden) {
                const rows = await client.transactions(filter, 300);
                const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
                $('.la-list tbody').innerHTML = rows.map((r) => `<tr data-t0="${r.t0}" data-t1="${r.t1}" style="cursor:pointer;border-top:1px solid var(--border)"><td style="padding:2px 6px">${esc(fmtT(r.t0 - st.t0))}</td><td>${esc(r.device)}</td><td>${esc(r.rw)}</td><td>${esc(r.register)}</td><td>${esc(r.bytes)}</td></tr>`).join('')
                    || '<tr><td colspan="5" style="padding:4px 6px" class="muted">no transactions yet</td></tr>';
            }
            const byPin = new Map(got.map((v) => [v.pin, v]));
            // Each probe's reference clock (SDA -> SCL, MOSI/MISO -> SCK).
            const clocks = got.filter((v) => v.clock !== undefined && v.clock !== null).map((v) => v.clock);
            const clockViews = clocks.length ? await client.view([...new Set(clocks)], tb - span, tb, W, { filter }) : [];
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
        /** A directive from the program (# logic: ...), after the recorder has done its part. */
        async directive(d) {
            const where = `[logic] ${d.path || 'code.py'}:${d.line}`;
            if (d.cmd === 'warnings') { for (const w of d.warnings) print(`[logic] ${w}`); return; }
            if (d.cmd === 'ch') {
                if (/^(off|none|-)$/i.test(d.arg)) { setProbe(d.ch - 1, null, { start: false }); return; }
                const pin = resolvePinName(d.arg, pins);
                if (pin === null) print(`${where}: no pin named ${d.arg} on this board`);
                else setProbe(d.ch - 1, pin, { start: false });
                return;
            }
            if (d.cmd === 'filter') {
                const f = parseFilter(d.arg, (s) => resolvePinName(s, pins));
                if (f === undefined) print(`${where}: a filter is an I2C address (0x19, i2c 0x19 read reg 0x28), spi cs <pin>, uart <pin>, or none`);
                else setFilter(f);
                return;
            }
            if (d.cmd === 'span') {
                const ms = parseSpan(d.arg);
                if (ms === null) print(`${where}: a span is a time, such as 5 ms or 200 us`);
                else { span = Math.max(0.005, ms); refresh(); }
                return;
            }
            if (d.cmd === 'trigger') {
                const t = d.arg.trim().toLowerCase(), m = /^(rise|rising|fall|falling)\s+ch([1-4])$/.exec(t), a = /^i2c\s+(0x[0-9a-f]+|\d+)$/.exec(t);
                if (!t || t === 'none' || t === 'off') this.setTrigger('');
                else if (t === 'filter' || t === 'match') { if (!filter) print(`${where}: trigger = filter needs a filter first (# logic: filter = ...)`); else this.setTrigger('filter'); }
                else if (m) this.setTrigger(`${m[1].startsWith('r') ? 'rise' : 'fall'}:${m[2] - 1}`);
                else if (a) this.setTrigger('i2c', Number(a[1]).toString(16));
                else print(`${where}: a trigger is rise ch1, fall ch2, i2c 0x19, filter (the filter's match), or none`);
                return;
            }
            if (d.cmd === 'start') { live = $('.la-live').checked = true; triggered = null; }
            if (d.cmd === 'stop') {          // the capture, whole
                const st = await client.status();
                live = $('.la-live').checked = false; span = Math.max(0.05, st.now - st.t0); tb = st.now;
            }
            refresh();
        },
        /** Set the filter (null: none). */
        setFilter,
        /** Show [ta, tb] (times as the recorder keeps them), not following. */
        show(ta, tb) { live = $('.la-live').checked = false; span = Math.max(0.005, tb - ta); tbSet(tb); return refresh(); },
        /** Arm a trigger: 'rise:0' | 'fall:2' | 'i2c' (with an address). */
        setTrigger(value, address = '') { setTrigOptions(); $('.la-addr').value = address; $('.la-trig').value = value; armTrigger(); triggered = null; },
        state: () => ({ running, live, span, probes: probes.slice(), triggered, trigger: trigger ? { ...trigger } : null, pending, filter, matchIndex: filterIndex ? filterIndex.index : null, count: $('.la-count').textContent,
            marks: (views.find((v) => v)?.marks || []).map((m) => m.label), rows: layout().map((r) => ({ kind: r.kind, label: r.label })) }),
        jump,
    };
}

/** A client for a recorder in this page (the board's own mode). */
export function localClient(recorder) {
    return {
        start: async () => recorder.start(),
        stop: async () => recorder.stop(),
        clear: async () => recorder.clear(),
        status: async () => ({ running: recorder.running, t0: recorder.t0, now: recorder.now(), dropped: recorder.dropped }),
        view: async (pins, ta, tb, width, o = {}) => recorder.view(pins, ta, tb, width, o).map((v) => ({ ...v, clock: recorder.clockFor(v.pin) })),
        findTrigger: async (cond, since) => recorder.findTrigger(cond, since),
        devices: async () => recorder.devices(),
        matching: async (f) => recorder.matching(f),
        nextMatch: async (f, t, dir) => recorder.nextMatch(f, t, dir),
        transactions: async (f, limit) => recorder.transactions(f, { limit }),
    };
}
