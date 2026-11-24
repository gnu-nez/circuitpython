// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/libinstall.mjs — the library installer (D35): what a program imports that the board doesn't have, from the
// Adafruit bundle as tools/make_library_index.py serves it (libraries/index.json and each library's .mpy files, as
// circup installs them), and installing it into the drive's /lib.  The page offers it (Install / Cancel) and the MCP
// simulator calls it; nothing here writes anything the caller didn't ask for, and nothing already in /lib is
// overwritten (a file there is kept and reported).  It runs in Node and in a browser.

// The top-level modules a program imports: `import a, b.c as d` and `from a.b import c`, wherever they stand (inside
// a try: or a function too: a library a program tries is still one it may want); relative imports (`from . import`)
// and names in comments or strings left out.
export function importsOf(source) {
    const names = new Set();
    const text = String(source)
        .replace(/("""|''')[\s\S]*?\1/g, '')                      // triple-quoted strings (docstrings)
        .replace(/#[^\n]*/g, '');                                  // comments
    for (const line of text.split('\n')) {
        const t = line.trim();
        let m = t.match(/^import\s+(.+)$/);
        if (m) {
            for (const part of m[1].split(',')) {
                const name = part.trim().split(/\s+as\s+/)[0].split('.')[0].trim();
                if (/^[A-Za-z_]\w*$/.test(name)) names.add(name);
            }
            continue;
        }
        m = t.match(/^from\s+([A-Za-z_][\w.]*)\s+import\s+/);
        if (m) names.add(m[1].split('.')[0]);
    }
    return [...names];
}

// The libraries to install for `imports`: those the index has and the board doesn't (built in or frozen: `boardHas`,
// its modules.json; on the drive: `driveHas(name)`), with their requirements the same way (a requirement the board has
// built in, adafruit_pixelbuf for neopixel, is the board's), in an order that puts a library after what it needs.
// Returns {install: [names], notInBundle: [imported names neither the board nor the index has]}.
export async function missingLibraries(imports, index, { boardHas = new Set(), driveHas = async () => false } = {}) {
    const libs = index.libraries || {};
    const install = [];
    const notInBundle = [];
    const seen = new Set();
    const visit = async (name, direct) => {
        if (seen.has(name)) return;
        seen.add(name);
        if (boardHas.has(name) || await driveHas(name)) return;
        if (!libs[name]) {
            if (direct) notInBundle.push(name);
            return;
        }
        for (const dep of libs[name].requires || []) await visit(dep, false);
        install.push(name);
    };
    for (const name of imports) await visit(name, true);
    return { install, notInBundle };
}

// Install libraries' files into /lib: `fetchFile(path)` gives a file's bytes (the served libraries/ folder, or a test's
// own), `readFile(path)` and `writeFile(path, bytes)` are the drive's.  A file already in /lib is kept, not replaced.
// Returns {written: [paths], kept: [paths]}.
export async function installLibraries(names, index, { fetchFile, readFile, writeFile }) {
    const written = [];
    const kept = [];
    for (const name of names) {
        for (const f of (index.libraries[name] || {}).files || []) {
            const dest = '/lib/' + f;
            if (await readFile(dest)) {
                kept.push(dest);
                continue;
            }
            await writeFile(dest, await fetchFile(f));
            written.push(dest);
        }
    }
    return { written, kept };
}

// The library an ImportError names, from a console's text ("ImportError: no module named 'x'" or 'x.y'): its top level.
export function importErrorModule(text) {
    const m = String(text).match(/ImportError: no module named '([A-Za-z_][\w.]*)'/);
    return m ? m[1].split('.')[0] : null;
}
