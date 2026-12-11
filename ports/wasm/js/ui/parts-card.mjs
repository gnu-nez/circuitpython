// js/ui/parts-card.mjs — a custom board's parts on the page: each with the pins it's wired to and its
// controls (js/custom/parts.mjs: a button to hold, an encoder to turn, a slider for a sensor's reading)
// and indicators (an LED, a strip's pixels), refreshed as the program runs.  In worker mode the devices
// are the page's copies, which pass what they're told on to the worker's (js/worker/mirror.mjs).
import { PARTS } from '../custom/parts.mjs';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** The card, appended to `parent`: { element, refresh() }. */
export function mountPartsCard(parent, { board, devices }) {
    const card = document.createElement('div');
    card.className = 'card';
    card.id = 'partsCard';
    card.style.gridColumn = '1 / -1';
    card.innerHTML = `<h2>Parts on CUSTOM - ${esc(board.name)}</h2>
      <p class="muted" style="font-size:13px;margin-top:0">Wired to ${esc(board.base)}'s pins; your code uses its names.</p>
      <div id="partsList" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:10px"></div>`;
    parent.appendChild(card);
    const list = card.querySelector('#partsList');
    const indicators = [];
    for (const p of board.parts) {
        const d = PARTS[p.type], dev = devices?.[p.id];
        const row = document.createElement('div');
        row.className = 'part';
        row.dataset.part = p.id;
        row.style.cssText = 'border:1px solid var(--line, #888);border-radius:8px;padding:8px';
        if ((d.controls || []).some((c) => c.kind === 'display')) row.style.gridColumn = 'span 2';   // a screen: room for it
        const wires = [...Object.entries(p.pins || {}).map(([role, pin]) => `${role} ${pin}`),
            ...(p.address !== null ? [`I2C 0x${p.address.toString(16)}${p.i2c ? ` on ${p.i2c.scl}/${p.i2c.sda}` : ''}`] : [])].join(' · ');
        row.innerHTML = `<b>${esc(p.id)}</b> <span class="muted">${esc(p.type)}</span><div class="muted" style="font-size:12px">${esc(wires)}</div><div class="part-controls" style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-top:6px"></div>`;
        const box = row.querySelector('.part-controls');
        if (!dev) box.textContent = 'not attached';
        for (const c of dev ? d.controls || [] : []) {
            if (c.when && !c.when(p.gpio)) continue;
            if (c.kind === 'hold' || c.kind === 'button' || c.kind === 'toggle') {
                const b = document.createElement('button');
                b.type = 'button';
                b.dataset.control = typeof c.label === 'function' ? c.kind : c.label;
                let note = null;                 // (a failed action's message, beside its button)
                b.textContent = typeof c.label === 'function' ? c.label(dev) : c.label;
                if (c.kind === 'hold') {
                    // Held while the pointer (or Space/Enter) is down; let go when it leaves, too.
                    let held = false;
                    const down = (e) => { e.preventDefault(); if (!held) { held = true; b.classList.add('on'); c.down(dev); } };
                    const up = () => { if (held) { held = false; b.classList.remove('on'); c.up(dev); } };
                    b.addEventListener('pointerdown', down);
                    for (const ev of ['pointerup', 'pointerleave', 'pointercancel', 'blur']) b.addEventListener(ev, up);
                    b.addEventListener('keydown', (e) => { if (e.key === ' ' || e.key === 'Enter') down(e); });
                    b.addEventListener('keyup', (e) => { if (e.key === ' ' || e.key === 'Enter') up(); });
                } else {
                    // (An action that fails says so beside its button: "Use webcam" when the browser refuses the camera.)
                    note = document.createElement('span');
                    note.className = 'muted part-note';
                    note.style.cssText = 'font-size:12px;color:#c0392b';
                    b.addEventListener('click', () => {
                        let done;
                        try { done = c.act(dev); } catch (e) { done = Promise.reject(e); }   // (at once, as before: a toggle's label follows it)
                        Promise.resolve(done).then(() => { note.textContent = ''; }, (e) => {
                            note.textContent = `${typeof c.label === 'function' ? c.kind : c.label}: ${e?.message || e}`;
                            console.warn(`[parts] ${note.textContent}`);
                        });
                        if (c.kind === 'toggle') b.textContent = c.label(dev);
                    });
                    if (c.kind === 'toggle') indicators.push(() => { b.textContent = c.label(dev); });
                }
                box.appendChild(b);
                if (note) box.appendChild(note);
            } else if (c.kind === 'slider') {
                const l = document.createElement('label');
                l.style.cssText = 'display:flex;gap:4px;align-items:center;font-size:13px;width:100%';
                l.innerHTML = `<span style="white-space:nowrap">${esc(c.label)}</span> <input type="range" min="${c.min}" max="${c.max}" step="${c.step}" data-control="${esc(c.label)}" style="flex:1;min-width:60px"> <output style="min-width:5em;white-space:nowrap"></output>`;
                const input = l.querySelector('input'), out = l.querySelector('output');
                const show = (v) => { out.textContent = `${Number(v).toFixed(c.step < 1 ? 2 : 0)} ${c.unit}`; };
                input.value = c.value(dev);
                show(input.value);
                input.addEventListener('input', () => { c.set(dev, Number(input.value)); show(input.value); });
                box.appendChild(l);
            } else if (c.kind === 'select') {
                const l = document.createElement('label');
                l.style.fontSize = '13px';
                l.innerHTML = `${esc(c.label)} <select data-control="${esc(c.label)}">${c.choices.map((v) => `<option>${esc(v)}</option>`).join('')}</select>`;
                const sel = l.querySelector('select');
                sel.value = c.value(dev);
                sel.addEventListener('change', () => c.set(dev, sel.value));
                box.appendChild(l);
            } else if (c.kind === 'led') {
                const dot = document.createElement('span');
                dot.className = 'part-led';
                dot.title = 'LED';
                dot.style.cssText = 'display:inline-block;width:18px;height:18px;border-radius:50%;border:1px solid var(--line, #888)';
                box.appendChild(dot);
                indicators.push(() => { const on = Boolean(c.value(dev)); dot.style.background = on ? '#ff3b30' : 'transparent'; dot.dataset.on = String(on); });
            } else if (c.kind === 'display') {
                // A screen: painted when its version changes; pressed (and dragged) to touch it, if it can be.
                const [w, h] = c.size(dev);
                const canvas = document.createElement('canvas');
                canvas.className = 'part-display';
                canvas.width = w; canvas.height = h;
                canvas.style.cssText = `width:min(100%, ${Math.min(w, 360)}px);image-rendering:pixelated;border:1px solid var(--line, #888);border-radius:4px;touch-action:none`;
                const ctx = canvas.getContext('2d'), img = ctx.createImageData(w, h);
                let shown = null;
                indicators.push(() => { const v = c.version(dev); if (v !== shown) { shown = v; c.paint(dev, img.data); ctx.putImageData(img, 0, 0); canvas.dataset.version = String(v); } });
                if (c.touch && dev.touch) {
                    canvas.title = 'Press to touch the screen';
                    let down = false;
                    const at = (e) => { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]; };
                    canvas.addEventListener('pointerdown', (e) => { down = true; canvas.setPointerCapture?.(e.pointerId); c.touch(dev, ...at(e)); });
                    canvas.addEventListener('pointermove', (e) => { if (down) c.touch(dev, ...at(e)); });
                    for (const ev of ['pointerup', 'pointercancel']) canvas.addEventListener(ev, () => { if (down) { down = false; c.touch(dev, null, null); } });
                }
                box.appendChild(canvas);
            } else if (c.kind === 'pixels') {
                const strip = document.createElement('span');
                strip.className = 'part-pixels';
                strip.style.cssText = 'display:inline-flex;gap:3px;flex-wrap:wrap';
                box.appendChild(strip);
                indicators.push(() => {
                    const px = c.value(dev) || [];
                    if (strip.children.length !== px.length) strip.innerHTML = px.map(() => '<span style="display:inline-block;width:14px;height:14px;border-radius:50%;border:1px solid var(--line, #888)"></span>').join('');
                    px.forEach((rgb, i) => { strip.children[i].style.background = `rgb(${rgb.join(',')})`; strip.children[i].dataset.rgb = rgb.join(','); });
                });
            }
        }
        list.appendChild(row);
    }
    const refresh = () => { for (const f of indicators) { try { f(); } catch { /* a model mid-update */ } } };
    const timer = setInterval(refresh, 150);
    refresh();
    return { element: card, refresh, stop: () => clearInterval(timer) };
}
