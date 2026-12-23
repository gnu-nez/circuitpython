// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/ui/highlight.mjs — syntax colouring for the page's code editor, as an overlay.
//
// The textarea stays the editor (typing, selection, undo, the page's saved edits, History,
// MCP's getCode/setCode all keep working on it unchanged); its own text is made transparent
// and a <pre> behind it, with the same font, padding and scroll position, shows the same text
// coloured.  Python (code.py, .py), TOML and JSON are coloured; anything else is shown plain.
// Every way the text changes is caught: typing (input), and any script setting .value (the
// page, MCP, tests), through the element's own value property.

const KEYWORDS = new Set(('False None True and as assert async await break class continue def del elif else except '
    + 'finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case').split(' '));
const BUILTINS = new Set(('print len range int str float bool list dict set tuple bytes bytearray type isinstance '
    + 'issubclass super object enumerate zip map filter min max sum abs round open sorted reversed any all hasattr '
    + 'getattr setattr delattr id hex bin oct ord chr repr input iter next callable property staticmethod classmethod '
    + 'divmod pow hash format vars dir globals locals memoryview slice frozenset complex exec eval compile __import__ '
    + 'Exception BaseException ValueError TypeError KeyError IndexError AttributeError RuntimeError OSError '
    + 'NotImplementedError StopIteration ZeroDivisionError ImportError NameError MemoryError KeyboardInterrupt '
    + 'SystemExit AssertionError OverflowError').split(' '));
const MAX_CHARS = 400000;            // a file bigger than this is shown plain (typing stays quick)

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const span = (cls, text) => `<span class="hl-${cls}">${esc(text)}</span>`;

// Each tokenizer is a list of [class, sticky regular expression]; the first that matches at the
// position wins; anything else is copied as it is.
function run(text, rules, classify) {
    let out = '', i = 0, plain = '';
    const flush = () => { if (plain) { out += esc(plain); plain = ''; } };
    while (i < text.length) {
        let hit = null;
        for (const [cls, re] of rules) {
            re.lastIndex = i;
            const m = re.exec(text);
            if (m && m[0].length) { hit = [cls, m[0]]; break; }
        }
        if (!hit) { plain += text[i++]; continue; }
        flush();
        const cls = classify ? classify(hit[0], hit[1], text, i) : hit[0];
        out += cls ? span(cls, hit[1]) : esc(hit[1]);
        i += hit[1].length;
    }
    flush();
    return out;
}

const PY_RULES = [
    ['com', /#[^\n]*/y],
    ['str', /(?:[rRbBuUfF]{1,2})?(?:"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)|"(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?)/y],
    ['dec', /@[A-Za-z_][\w.]*/y],
    ['num', /(?:0[xX][\da-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|(?:\d[\d_]*(?:\.[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?\d+)?[jJ]?)(?![\w])/y],
    ['id', /[A-Za-z_]\w*/y],
];
function pyClassify(cls, tok, text, at) {
    if (cls !== 'id') return cls;
    if (KEYWORDS.has(tok)) return 'kw';
    if (tok === 'self' || tok === 'cls') return 'self';
    // A name right after def or class.
    const before = text.slice(Math.max(0, at - 12), at);
    if (/\b(def|class)\s+$/.test(before)) return 'fn';
    if (BUILTINS.has(tok)) return 'bi';
    return null;
}

const TOML_RULES = [
    ['com', /#[^\n]*/y],
    ['sec', /(?<=^|\n)[ \t]*\[\[?[^\]\n]*\]\]?/y],
    ['key', /(?<=^|\n)[ \t]*[A-Za-z0-9_\-.]+(?=[ \t]*=)|(?<=^|\n)[ \t]*"(?:[^"\\\n]|\\.)*"(?=[ \t]*=)/y],
    ['str', /"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)|"(?:[^"\\\n]|\\.)*"?|'[^'\n]*'?/y],
    ['num', /\d{4}-\d\d-\d\d(?:[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)?)?|[+-]?(?:0x[\da-fA-F_]+|0o[0-7_]+|0b[01_]+|\d[\d_]*(?:\.[\d_]+)?(?:[eE][+-]?\d+)?|inf|nan)(?![\w])/y],
    ['kw', /\b(?:true|false)\b/y],
];

const JSON_RULES = [
    ['key', /"(?:[^"\\\n]|\\.)*"(?=\s*:)/y],
    ['str', /"(?:[^"\\\n]|\\.)*"?/y],
    ['num', /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/y],
    ['kw', /\b(?:true|false|null)\b/y],
];

/** The text as coloured HTML for a language ('python', 'toml', 'json'; anything else plain). */
export function highlight(text, language) {
    if (text.length > MAX_CHARS) return esc(text);
    if (language === 'python') return run(text, PY_RULES, pyClassify);
    if (language === 'toml') return run(text, TOML_RULES);
    if (language === 'json') return run(text, JSON_RULES);
    return esc(text);
}

/** The language for a file name: .py, .toml, .json; plain otherwise. */
export function languageOf(path) {
    const m = /\.([a-z0-9]+)$/i.exec(path || '');
    return { py: 'python', toml: 'toml', json: 'json' }[(m?.[1] || '').toLowerCase()] || 'plain';
}

/**
 * Put the coloured layer behind a textarea.
 * @param {HTMLTextAreaElement} ta
 * @param {{ language: () => string }} o  which language the text is now
 * @returns {{ refresh: () => void }}
 */
export function attachHighlight(ta, { language }) {
    const doc = ta.ownerDocument;
    const wrap = doc.createElement('div');
    wrap.className = 'hl-wrap';
    ta.parentNode.insertBefore(wrap, ta);
    const pre = doc.createElement('pre');
    pre.className = 'hl-layer';
    pre.setAttribute('aria-hidden', 'true');
    wrap.append(pre, ta);
    ta.classList.add('hl-text');
    let queued = false;
    const paint = () => {
        queued = false;
        // A trailing newline needs a character after it, or the layer's last line is short.
        pre.innerHTML = highlight(ta.value, language()) + '\n';
        pre.scrollTop = ta.scrollTop;
        pre.scrollLeft = ta.scrollLeft;
    };
    const refresh = () => { if (!queued) { queued = true; requestAnimationFrame(paint); } };
    ta.addEventListener('input', refresh);
    ta.addEventListener('scroll', () => { pre.scrollTop = ta.scrollTop; pre.scrollLeft = ta.scrollLeft; });
    // Any script setting .value (the page, MCP, tests) repaints too.
    const proto = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
    Object.defineProperty(ta, 'value', {
        configurable: true,
        get() { return proto.get.call(this); },
        set(v) { proto.set.call(this, v); refresh(); },
    });
    paint();
    return { refresh, layer: pre };
}

/** The CSS the overlay needs (light and dark), added once. */
export const HIGHLIGHT_CSS = `
  .hl-wrap { position: relative; }
  .hl-wrap .hl-layer, .hl-wrap .hl-text { font: 13px/1.45 ui-monospace, Menlo, Consolas, monospace; tab-size: 4;
    padding: 10px; border: 1px solid transparent; border-radius: 8px; margin: 0; white-space: pre; overflow-wrap: normal; }
  .hl-wrap .hl-layer { position: absolute; inset: 0; overflow: hidden; pointer-events: none;
    background: var(--code-bg); color: var(--fg); }
  .hl-wrap .hl-text { position: relative; display: block; background: transparent; color: transparent;
    caret-color: var(--fg); border-color: var(--border); overflow: auto; }
  .hl-wrap .hl-text::selection { background: rgba(47, 111, 214, .28); color: transparent; }
  .hl-kw { color: var(--hl-kw); font-weight: 600; } .hl-str { color: var(--hl-str); } .hl-com { color: var(--hl-com); font-style: italic; }
  .hl-num { color: var(--hl-num); } .hl-fn { color: var(--hl-fn); } .hl-dec { color: var(--hl-dec); }
  .hl-bi { color: var(--hl-bi); } .hl-self { color: var(--hl-self); font-style: italic; }
  .hl-key { color: var(--hl-key); } .hl-sec { color: var(--hl-sec); font-weight: 600; }
  :root { --hl-kw: #8a2bb3; --hl-str: #2a7b3d; --hl-com: #7a7a80; --hl-num: #b5560b; --hl-fn: #1f5fbf;
    --hl-dec: #9b6a00; --hl-bi: #11799a; --hl-self: #a33b5d; --hl-key: #1f5fbf; --hl-sec: #8a2bb3; }
  @media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) {
    --hl-kw: #c792ea; --hl-str: #a5d6a7; --hl-com: #8b8b93; --hl-num: #f7a35c; --hl-fn: #82aaff;
    --hl-dec: #e6c07b; --hl-bi: #89ddff; --hl-self: #f07178; --hl-key: #82aaff; --hl-sec: #c792ea; } }
  :root[data-theme="dark"] {
    --hl-kw: #c792ea; --hl-str: #a5d6a7; --hl-com: #8b8b93; --hl-num: #f7a35c; --hl-fn: #82aaff;
    --hl-dec: #e6c07b; --hl-bi: #89ddff; --hl-self: #f07178; --hl-key: #82aaff; --hl-sec: #c792ea; }
`;
