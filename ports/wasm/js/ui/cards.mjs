// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/ui/cards.mjs — the frame around every card on board.html: a bar with a
// drag handle, the card's title, a fold button and a pop-out button.
//
//   fold      the card shrinks to its bar, in the same place, title showing
//   drag      the handle moves the card before or after any other card, in
//             any column (up by the board and the code, say)
//   pop out   a window of its own with a synced duplicate of the card: each
//             frame the window shows the card as it is (text, values, canvases
//             copied across), and what the user does in the window (clicks,
//             drags, sliders, keys) is done to the card on the page, so the
//             two always agree.  The card stays on the page too.
//   layout    order and folds are kept per board (localStorage), with a
//             "Reset layout" button to go back to the board's own.

const STYLE = `
.card-bar { display: flex; align-items: center; gap: 6px; margin: -6px -6px 8px; padding: 2px 4px; border-radius: 6px; }
.card-bar .card-title { flex: 1; font-size: 14px; font-weight: 600; margin: 0; min-width: 0; }
.card-bar .card-title h2 { display: inline; font-size: 14px; margin: 0; }
.card-bar button { border: none; background: none; padding: 2px 5px; cursor: pointer; color: var(--muted, #777); font-size: 14px; line-height: 1; }
.card-bar button:hover { color: inherit; background: rgba(127,127,127,.15); border-radius: 4px; }
.card-bar .card-handle { cursor: grab; }
.card.collapsed > :not(.card-bar) { display: none !important; }
.card.collapsed > .card-bar { margin-bottom: -6px; }
.card.dragging { opacity: .45; }
.card.drop-before { box-shadow: 0 -3px 0 0 #2b7cd3; }
.card.drop-after { box-shadow: 0 3px 0 0 #2b7cd3; }
.card-popped-note { font-size: 12px; color: var(--muted, #777); margin-left: 4px; }
`;

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'card';

export function setupCards({ boardId, containers, defaultTitles = new Map() }) {
    const key = `cpwasm-layout-${boardId}`;
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(key) || '{}'); } catch { saved = {}; }
    const save = () => { try { localStorage.setItem(key, JSON.stringify(saved)); } catch { /* no storage */ } };
    if (!document.getElementById('cards-style')) {
        const st = document.createElement('style'); st.id = 'cards-style'; st.textContent = STYLE; document.head.append(st);
    }
    const popups = new Map();           // card key -> { win, clone }
    const seenKeys = new Set();
    let dragged = null;

    function decorate(card) {
        if (card.dataset.cardKey) return;
        const h2 = [...card.children].find((c) => c.tagName === 'H2');
        const title = defaultTitles.get(card) || (h2 ? h2.textContent.replace(/\s+/g, ' ').trim() : 'Card');
        let k = slug(title.split('(')[0]);
        for (let n = 2; seenKeys.has(k); n++) k = `${slug(title.split('(')[0])}-${n}`;
        seenKeys.add(k);
        card.dataset.cardKey = k;
        const bar = document.createElement('div');
        bar.className = 'card-bar';
        bar.innerHTML = `<button type="button" class="card-handle" draggable="true" title="Drag to move this card" aria-label="Move">⠿</button>
            <div class="card-title"></div><span class="card-popped-note" hidden>(also in its own window)</span>
            <button type="button" class="card-fold" title="Fold up (or open) this card" aria-label="Fold">▾</button>
            <button type="button" class="card-pop" title="Open this card in a window of its own (it stays here too, in step)" aria-label="Pop out">⧉</button>`;
        const t = bar.querySelector('.card-title');
        if (h2) t.append(h2); else t.textContent = title;
        card.prepend(bar);
        const fold = bar.querySelector('.card-fold');
        const setFold = (on) => { card.classList.toggle('collapsed', on); fold.textContent = on ? '▸' : '▾'; };
        fold.onclick = () => {
            setFold(!card.classList.contains('collapsed'));
            saved.collapsed = [...document.querySelectorAll('.card.collapsed')].map((c) => c.dataset.cardKey);
            save();
        };
        if ((saved.collapsed || []).includes(k)) setFold(true);
        bar.querySelector('.card-pop').onclick = () => popOut(card);
        const handle = bar.querySelector('.card-handle');
        handle.ondragstart = (e) => { dragged = card; card.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', k); e.dataTransfer.setDragImage(card, 20, 20); };
        handle.ondragend = () => { card.classList.remove('dragging'); dragged = null; clearMarks(); };
        card.addEventListener('dragover', (e) => {
            if (!dragged || dragged === card) return;
            e.preventDefault();
            const r = card.getBoundingClientRect(), before = e.clientY < r.top + r.height / 2;
            clearMarks();
            card.classList.add(before ? 'drop-before' : 'drop-after');
        });
        card.addEventListener('drop', (e) => {
            if (!dragged || dragged === card) return;
            e.preventDefault();
            const r = card.getBoundingClientRect(), before = e.clientY < r.top + r.height / 2;
            card.parentNode.insertBefore(dragged, before ? card : card.nextSibling);
            clearMarks();
            remember();
        });
    }
    const clearMarks = () => { for (const c of document.querySelectorAll('.drop-before, .drop-after')) c.classList.remove('drop-before', 'drop-after'); };
    // An empty column (all its cards moved away) still takes a drop.
    for (const [name, el] of Object.entries(containers)) {
        el.dataset.cardColumn = name;
        el.addEventListener('dragover', (e) => { if (dragged && e.target === el) e.preventDefault(); });
        el.addEventListener('drop', (e) => { if (dragged && e.target === el) { e.preventDefault(); el.append(dragged); remember(); } });
    }
    function remember() {
        saved.order = {};
        // Cards by key, and the column's other parts by id (the board's #lower grid), so they keep their places.
        for (const [name, el] of Object.entries(containers)) saved.order[name] = [...el.children].map((c) => c.dataset.cardKey || (c.id ? `#${c.id}` : null)).filter(Boolean);
        save();
    }
    function restore() {
        if (!saved.order) return;
        const all = new Map([...document.querySelectorAll('.card[data-card-key]')].map((c) => [c.dataset.cardKey, c]));
        for (const [name, keys] of Object.entries(saved.order)) {
            const el = containers[name];
            if (!el) continue;
            for (const k of keys) {
                const node = k.startsWith('#') ? document.getElementById(k.slice(1)) : all.get(k);
                if (node && !(node !== el && node.contains(el))) el.append(node);
            }
        }
    }
    function scan() {
        for (const el of Object.values(containers)) for (const c of el.querySelectorAll(':scope > .card')) decorate(c);
    }
    scan();
    restore();
    // Cards views add later (the Bluetooth card, a FeatherWing's) get the frame too.
    const mo = new MutationObserver(() => { const before = seenKeys.size; scan(); if (seenKeys.size !== before) restore(); });
    for (const el of Object.values(containers)) mo.observe(el, { childList: true });

    // ── pop-outs: a synced duplicate in its own window ──
    function popOut(card) {
        const k = card.dataset.cardKey;
        if (popups.has(k) && !popups.get(k).win.closed) { popups.get(k).win.focus(); return; }
        const r = card.getBoundingClientRect();
        const win = window.open('', `cpwasm-${boardId}-${k}`, `popup,width=${Math.round(r.width + 40)},height=${Math.min(900, Math.round(r.height + 60))}`);
        if (!win) return;
        const doc = win.document;
        doc.open();
        doc.write(`<!doctype html><html><head><meta charset="utf-8"><title>${card.querySelector('.card-title').textContent.trim()} — ${document.title}</title></head><body style="margin:12px"></body></html>`);
        doc.close();
        for (const s of document.querySelectorAll('style, link[rel=stylesheet]')) doc.head.append(s.cloneNode(true));
        doc.documentElement.className = document.documentElement.className;
        // The page's theme (data-theme: the header's choice), now and when it changes.
        const syncTheme = () => {
            const t = document.documentElement.dataset.theme;
            if (t) doc.documentElement.dataset.theme = t; else delete doc.documentElement.dataset.theme;
        };
        syncTheme();
        const themeWatch = new MutationObserver(syncTheme);
        themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
        win.addEventListener('beforeunload', () => themeWatch.disconnect());
        const clone = card.cloneNode(true);
        clone.classList.remove('collapsed');
        clone.querySelector('.card-bar')?.remove();
        doc.body.append(clone);
        const entry = { win, clone, card };
        popups.set(k, entry);
        card.querySelector('.card-popped-note').hidden = false;
        forwardEvents(entry);
        win.addEventListener('beforeunload', () => { popups.delete(k); card.querySelector('.card-popped-note').hidden = true; });
    }

    // The node in `from` at the same place as `node` in `root`.
    // (An event can target a node outside the clone, even the document itself, which has no
    // parent: Chromium 156 sends some there; then there's no counterpart.)
    const pathOf = (root, node) => {
        const p = [];
        while (node && node !== root) {
            const parent = node.parentNode;
            if (!parent) return null;
            p.unshift([...parent.childNodes].indexOf(node));
            node = parent;
        }
        return node === root ? p : null;
    };
    const nodeAt = (root, path) => { let n = root; for (const i of path) { n = n?.childNodes[i]; } return n || null; };
    const counterpart = (entry, node) => {
        const p = pathOf(entry.clone, node);
        // The card has its bar as the first child; the clone doesn't.
        return p ? nodeAt(entry.card, [p[0] + 1, ...p.slice(1)]) : null;
    };

    function forwardEvents(entry) {
        const doc = entry.win.document;
        const map = (e, el) => {
            const cr = e.target.getBoundingClientRect(), or = el.getBoundingClientRect();
            const fx = cr.width ? (e.clientX - cr.left) / cr.width : 0, fy = cr.height ? (e.clientY - cr.top) / cr.height : 0;
            return { clientX: or.left + fx * or.width, clientY: or.top + fy * or.height };
        };
        for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointerleave', 'mousedown', 'mouseup', 'click', 'dblclick', 'wheel']) {
            doc.addEventListener(type, (e) => {
                const el = counterpart(entry, e.target);
                if (!el || !(el instanceof Element)) return;
                if (type === 'click' && (el.tagName === 'INPUT' && /checkbox|radio/.test(el.type))) { el.click(); return; }
                if (type === 'click' && el.tagName === 'OPTION') return;
                const init = { bubbles: true, cancelable: true, button: e.button, buttons: e.buttons, shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, altKey: e.altKey, ...map(e, el) };
                const Ctor = type.startsWith('pointer') ? PointerEvent : type === 'wheel' ? WheelEvent : MouseEvent;
                el.dispatchEvent(new Ctor(type, type.startsWith('pointer') ? { ...init, pointerId: e.pointerId, pointerType: e.pointerType, isPrimary: e.isPrimary } : type === 'wheel' ? { ...init, deltaY: e.deltaY } : init));
            }, true);
        }
        for (const type of ['input', 'change']) {
            doc.addEventListener(type, (e) => {
                const el = counterpart(entry, e.target);
                if (!el) return;
                if ('value' in e.target) el.value = e.target.value;
                if ('checked' in e.target) el.checked = e.target.checked;
                el.dispatchEvent(new Event(type, { bubbles: true }));
            }, true);
        }
        for (const type of ['keydown', 'keyup']) {
            entry.win.addEventListener(type, (e) => {
                const inField = ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName);
                if (inField) {
                    const el = counterpart(entry, e.target);
                    if (el) el.dispatchEvent(new KeyboardEvent(type, { key: e.key, code: e.code, bubbles: true }));
                    return;
                }
                window.dispatchEvent(new KeyboardEvent(type, { key: e.key, code: e.code, repeat: e.repeat, shiftKey: e.shiftKey, ctrlKey: e.ctrlKey }));
            });
        }
    }

    // Each frame: the clone becomes what the card is now.
    function syncNode(orig, copy, doc) {
        if (orig.nodeType === Node.TEXT_NODE) { if (copy.nodeValue !== orig.nodeValue) copy.nodeValue = orig.nodeValue; return copy; }
        if (orig.nodeType !== Node.ELEMENT_NODE) return copy;
        if (copy.nodeType !== Node.ELEMENT_NODE || copy.tagName !== orig.tagName) {
            const fresh = doc.importNode(orig, true);
            copy.replaceWith(fresh);
            return fresh;
        }
        for (const a of orig.attributes) if (copy.getAttribute(a.name) !== a.value) copy.setAttribute(a.name, a.value);
        for (const a of [...copy.attributes]) if (!orig.hasAttribute(a.name)) copy.removeAttribute(a.name);
        if (orig.tagName === 'INPUT' || orig.tagName === 'SELECT' || orig.tagName === 'TEXTAREA') {
            if (copy.value !== orig.value && copy.ownerDocument.activeElement !== copy) copy.value = orig.value;
            if ('checked' in orig && copy.checked !== orig.checked) copy.checked = orig.checked;
            if ('disabled' in orig) copy.disabled = orig.disabled;
        }
        if (orig.tagName === 'CANVAS') {
            if (copy.width !== orig.width) copy.width = orig.width;
            if (copy.height !== orig.height) copy.height = orig.height;
            try { const c = copy.getContext('2d'); c.clearRect(0, 0, copy.width, copy.height); c.drawImage(orig, 0, 0); } catch { /* a WebGL or offscreen canvas */ }
            return copy;
        }
        if (orig.tagName === 'PRE' && orig.scrollTop !== copy.scrollTop) copy.scrollTop = orig.scrollTop;
        const oc = orig.childNodes, cc = copy.childNodes;
        if (oc.length !== cc.length) {
            copy.replaceChildren(...[...oc].map((n) => doc.importNode(n, true)));
            return copy;
        }
        for (let i = 0; i < oc.length; i++) syncNode(oc[i], cc[i], doc);
        return copy;
    }
    function syncPopups() {
        for (const [k, p] of popups) {
            if (p.win.closed) { popups.delete(k); p.card.querySelector('.card-popped-note').hidden = true; continue; }
            const kids = [...p.card.childNodes].slice(1);           // without the bar
            const doc = p.win.document;
            if (p.clone.childNodes.length !== kids.length) p.clone.replaceChildren(...kids.map((n) => doc.importNode(n, true)));
            else kids.forEach((n, i) => syncNode(n, p.clone.childNodes[i], doc));
        }
    }
    addEventListener('beforeunload', () => { for (const p of popups.values()) p.win.close(); });

    return {
        sync: syncPopups,
        reset({ reload = true } = {}) { localStorage.removeItem(key); if (reload) location.reload(); },
        popOut: (k) => { const c = document.querySelector(`.card[data-card-key="${k}"]`); if (c) popOut(c); return popups.get(k)?.win || null; },
        fold: (k, on = true) => { const c = document.querySelector(`.card[data-card-key="${k}"]`); if (c && c.classList.contains('collapsed') !== on) c.querySelector('.card-fold').click(); },
        keys: () => [...document.querySelectorAll('.card[data-card-key]')].map((c) => c.dataset.cardKey),
        popups,
    };
}
