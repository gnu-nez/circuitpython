// js/ui/custom-builder.mjs — the page's custom board builder (js/custom/board.mjs): a base board,
// parts wired to its pins, checked as they're chosen; saved in the browser's storage (the picker
// lists them as "CUSTOM - <name>"), exported and imported as a .json file, opened by a ?custom= link.
import { PARTS, FORMAT, readCustomBoard, encodeCustomBoard } from '../custom/board.mjs';
import { roleOf } from '../custom/parts.mjs';
import TABLES from '../boards/pin-tables.json' with { type: 'json' };

const STORE = 'cpwasm-custom-boards';

/** The saved custom boards (their files), by name. */
export function savedCustomBoards() {
    try { return JSON.parse(localStorage.getItem(STORE) || '[]').filter((b) => b && b.name); } catch { return []; }
}
function saveCustomBoard(cb) {
    const list = savedCustomBoards().filter((b) => b.name !== cb.name);
    list.push(cb);
    list.sort((a, b) => a.name.localeCompare(b.name));
    localStorage.setItem(STORE, JSON.stringify(list));
}
function deleteCustomBoard(name) { localStorage.setItem(STORE, JSON.stringify(savedCustomBoards().filter((b) => b.name !== name))); }

/** A custom board's link: this page with ?custom=. */
export async function customBoardUrl(cb) {
    const p = new URLSearchParams({ custom: await encodeCustomBoard(cb) });
    return `${location.pathname}?${p}`;
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/**
 * The builder, as a dialog.  boards: the page's BOARDS (for names); start: a custom board file to
 * edit (or none).  Returns { open(cb?) }.
 */
export function createCustomBuilder({ boards, start = null }) {
    const dlg = document.createElement('dialog');
    dlg.id = 'customBuilder';
    dlg.style.cssText = 'max-width:760px;width:95vw;border:1px solid var(--line, #888);border-radius:10px;background:var(--panel, #fff);color:inherit;padding:16px';
    document.body.appendChild(dlg);
    const bases = boards.filter((b) => TABLES.boards[b.id]);
    let cb = null;

    const pinOptions = (base, value, optional) => {
        const t = TABLES.boards[base] || { pins: {}, chip: 'generic' };
        const named = Object.keys(t.pins), chip = Object.keys(TABLES.chips[t.chip] || {});
        const opt = (n) => `<option value="${esc(n)}"${n === value ? ' selected' : ''}>${esc(n)}${t.pins[n] !== undefined ? ` (${t.pins[n]})` : ''}</option>`;
        return `${optional ? `<option value=""${!value ? ' selected' : ''}>— none</option>` : ''}${!value && !optional ? '<option value="" selected>choose a pin</option>' : ''}`
            + (named.length ? `<optgroup label="board names">${named.map(opt).join('')}</optgroup>` : '')
            + `<optgroup label="the chip's names">${chip.map(opt).join('')}</optgroup>`;
    };

    function render() {
        const parts = cb.parts.map((p, i) => {
            const d = PARTS[p.type];
            const roles = Object.entries(d.pins).map(([role, spec]) => {
                const { kind, optional } = roleOf(spec);
                return `<label>${esc(role)} <span class="muted">(${kind})</span> <select data-i="${i}" data-pin="${esc(role)}">${pinOptions(cb.base, p.pins?.[role], optional)}</select></label>`;
            }).join(' ');
            const i2c = d.bus === 'i2c' ? `<label>address <select data-i="${i}" data-addr>${d.addresses.map((a) => `<option value="0x${a.toString(16)}"${(p.address ?? `0x${d.address.toString(16)}`) === `0x${a.toString(16)}` ? ' selected' : ''}>0x${a.toString(16)}</option>`).join('')}</select></label>
                <label>SCL <select data-i="${i}" data-i2c="scl"><option value="">the board's I2C</option>${pinOptions(cb.base, p.i2c?.scl, false).replace(/<option value="" selected>choose a pin<\/option>/, '')}</select></label>
                <label>SDA <select data-i="${i}" data-i2c="sda"><option value="">the board's I2C</option>${pinOptions(cb.base, p.i2c?.sda, false).replace(/<option value="" selected>choose a pin<\/option>/, '')}</select></label>` : '';
            const opts = Object.entries(d.options).map(([k, def]) => {
                const v = p.options?.[k] ?? def;
                if (typeof def === 'boolean') return `<label><input type="checkbox" data-i="${i}" data-opt="${esc(k)}"${v ? ' checked' : ''}> ${esc(k)}</label>`;
                return `<label>${esc(k)} <input data-i="${i}" data-opt="${esc(k)}" value="${esc(v)}" size="6" style="width:6em"${typeof def === 'number' ? ' type="number" step="any"' : ''}></label>`;
            }).join(' ');
            return `<fieldset style="margin:8px 0;border:1px solid var(--line, #888);border-radius:6px">
              <legend><input data-i="${i}" data-id value="${esc(p.id || '')}" size="10" aria-label="part name" placeholder="${esc(p.type)}-${i + 1}"> ${esc(d.title)}
                <button type="button" data-remove="${i}" title="Remove this part">✕</button></legend>
              <div style="display:flex;flex-wrap:wrap;gap:8px;font-size:13px">${roles} ${i2c} ${opts}</div></fieldset>`;
        }).join('');
        dlg.innerHTML = `
          <h2 style="margin-top:0">Custom board</h2>
          <p class="muted" style="font-size:13px">A base board with parts wired to its pins, as on a breadboard. It runs the base board's firmware, so your code names pins by the base board's names (<code>board.GP10</code>) or the chip's; a custom board can't add <code>board</code> names.</p>
          <div style="display:flex;gap:12px;flex-wrap:wrap;align-items:center">
            <label>Name <input id="cbName" value="${esc(cb.name)}" maxlength="40" size="24"></label>
            <label>Base board <select id="cbBase">${bases.map((b) => `<option value="${b.id}"${b.id === cb.base ? ' selected' : ''}>${esc(b.name)}</option>`).join('')}</select></label>
          </div>
          <div id="cbParts">${parts || '<p class="muted">No parts yet.</p>'}</div>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
            <label>Add <select id="cbType">${Object.entries(PARTS).map(([t, d]) => `<option value="${t}">${esc(t)}: ${esc(d.title)}</option>`).join('')}</select></label>
            <button type="button" id="cbAdd">Add part</button>
          </div>
          <div id="cbCheck" role="status" style="margin:10px 0;font-size:13px"></div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button type="button" class="primary" id="cbOpen">Save and open</button>
            <button type="button" id="cbExport">Export file</button>
            <label class="muted" style="font-size:13px">Import: <input type="file" id="cbImport" accept=".json,application/json"></label>
            <button type="button" id="cbLink">Copy link</button>
            <button type="button" id="cbDelete">Delete</button>
            <button type="button" id="cbClose" style="margin-left:auto">Close</button>
          </div>`;
        check();
    }

    function check() {
        const r = readCustomBoard(cb, { knownBases: bases.map((b) => b.id) });
        const box = dlg.querySelector('#cbCheck');
        box.innerHTML = r.ok ? `<span style="color:var(--ok, green)">✓ Ready: ${cb.parts.length} part${cb.parts.length === 1 ? '' : 's'} on ${esc(cb.base)}.</span>` : `<b>To fix:</b><ul style="margin:4px 0">${r.errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>`;
        if (r.warnings.length) box.innerHTML += `<ul class="muted" style="margin:4px 0">${r.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>`;
        for (const id of ['cbOpen', 'cbExport', 'cbLink']) dlg.querySelector('#' + id).disabled = !r.ok;
        return r;
    }

    dlg.addEventListener('input', (e) => {
        const el = e.target, i = Number(el.dataset.i);
        if (el.id === 'cbName') cb.name = el.value;
        else if (el.dataset.id !== undefined) { if (el.value.trim()) cb.parts[i].id = el.value.trim(); else delete cb.parts[i].id; }
        else if (el.dataset.opt) {
            const def = PARTS[cb.parts[i].type].options[el.dataset.opt];
            cb.parts[i].options = { ...cb.parts[i].options, [el.dataset.opt]: typeof def === 'boolean' ? el.checked : typeof def === 'number' ? Number(el.value) : el.value };
        } else return;
        check();
    });
    dlg.addEventListener('change', (e) => {
        const el = e.target, i = Number(el.dataset.i);
        if (el.id === 'cbBase') { cb.base = el.value; render(); return; }
        if (el.id === 'cbImport') { importFile(el.files[0]); return; }
        if (el.dataset.pin) { cb.parts[i].pins = { ...cb.parts[i].pins }; if (el.value) cb.parts[i].pins[el.dataset.pin] = el.value; else delete cb.parts[i].pins[el.dataset.pin]; }
        else if (el.dataset.addr !== undefined) cb.parts[i].address = el.value;
        else if (el.dataset.i2c) { cb.parts[i].i2c = { ...cb.parts[i].i2c }; if (el.value) cb.parts[i].i2c[el.dataset.i2c] = el.value; else delete cb.parts[i].i2c[el.dataset.i2c]; if (!Object.keys(cb.parts[i].i2c).length) delete cb.parts[i].i2c; }
        else return;
        check();
    });
    dlg.addEventListener('click', async (e) => {
        const el = e.target;
        if (el.dataset.remove !== undefined) { cb.parts.splice(Number(el.dataset.remove), 1); render(); return; }
        switch (el.id) {
        case 'cbAdd': cb.parts.push({ type: dlg.querySelector('#cbType').value, pins: {} }); render(); break;
        case 'cbOpen': if (check().ok) { saveCustomBoard(clean()); location.href = await customBoardUrl(clean()); } break;
        case 'cbExport': {
            const a = document.createElement('a');
            a.href = URL.createObjectURL(new Blob([JSON.stringify(clean(), null, 2) + '\n'], { type: 'application/json' }));
            a.download = `${cb.name.replace(/[^\w.-]+/g, '_') || 'custom-board'}.json`; a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 10000);
            break;
        }
        case 'cbLink': navigator.clipboard?.writeText(new URL(await customBoardUrl(clean()), location.href).href); el.textContent = 'Link copied'; break;
        case 'cbDelete': if (confirm(`Delete the saved custom board "${cb.name}" from this browser?`)) { deleteCustomBoard(cb.name); dlg.close(); } break;
        case 'cbClose': dlg.close(); break;
        default: break;
        }
    });

    async function importFile(file) {
        if (!file) return;
        try { cb = JSON.parse(await file.text()); cb.parts = Array.isArray(cb.parts) ? cb.parts : []; render(); }
        catch (e) { dlg.querySelector('#cbCheck').textContent = `That file isn't a custom board (${e.message}).`; }
    }
    // The file as it's kept: the parts' choices only, empty ones left out.
    const clean = () => ({ format: FORMAT, name: cb.name.trim(), base: cb.base, parts: cb.parts.map((p) => {
        const out = { type: p.type };
        if (p.id) out.id = p.id;
        if (p.pins && Object.keys(p.pins).length) out.pins = p.pins;
        if (p.address) out.address = p.address;
        if (p.i2c) out.i2c = p.i2c;
        const d = PARTS[p.type], opts = Object.fromEntries(Object.entries(p.options || {}).filter(([k, v]) => v !== d.options[k]));
        if (Object.keys(opts).length) out.options = opts;
        return out;
    }) });

    return {
        open(file = start) {
            cb = file ? JSON.parse(JSON.stringify(file)) : { format: FORMAT, name: 'My board', base: bases[0]?.id, parts: [] };
            cb.parts = cb.parts || [];
            render();
            dlg.showModal();
        },
        element: dlg,
    };
}
