// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// sim_tests/tmpdir.mjs — the temporary folders a test makes, removed when it exits: normally, by process.exit(), or by
// SIGINT, SIGTERM or SIGHUP (a timeout's kill), so a run leaves the temp directory as it found it.  (Not SIGKILL, which
// nothing can catch.)  66 tests made folders and never removed them: 52 were found left, on a disk with 3.1 GB free
// (2026-11-28).
//   import { tempDir } from '../tmpdir.mjs';    const drive = tempDir('mytest-');
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const made = new Set();
let hooked = false;

// Each folder, and the files a test names after it (drive images beside the drive folder: <folder>.img), unique to it
// by the folder's random suffix.
function removeAll() {
    for (const d of made) {
        try { rmSync(d, { recursive: true, force: true }); } catch { /* (in use or gone: nothing more to do) */ }
        try {
            const dir = path.dirname(d), base = path.basename(d) + '.';
            for (const f of readdirSync(dir)) if (f.startsWith(base)) rmSync(path.join(dir, f), { recursive: true, force: true });
        } catch { /* (nothing beside it) */ }
    }
    made.clear();
}

/** Folders something else makes in the temp directory for this test (Playwright's playwright-artifacts-*, which it
 *  doesn't remove for an Electron app): those starting with prefix that appear after this call are removed when the
 *  process exits.  (The page tests run one at a time, so a new one is this test's.) */
export function adoptNew(prefix) {
    const before = new Set(readdirSync(os.tmpdir()).filter((f) => f.startsWith(prefix)));
    tempDir.hook();
    adopted.push({ prefix, before });
}
const adopted = [];
function removeAdopted() {
    for (const { prefix, before } of adopted) {
        try {
            for (const f of readdirSync(os.tmpdir())) {
                if (f.startsWith(prefix) && !before.has(f)) rmSync(path.join(os.tmpdir(), f), { recursive: true, force: true });
            }
        } catch { /* (nothing to remove) */ }
    }
}

/** A new folder in the temp directory, its name starting with prefix; removed when this process exits. */
export function tempDir(prefix) {
    tempDir.hook();
    const d = mkdtempSync(path.join(os.tmpdir(), prefix));
    made.add(d);
    return d;
}
// The exit hook, once: what was made and what was adopted, removed however the process ends (but SIGKILL).
tempDir.hook = () => {
    if (hooked) return;
    hooked = true;
    process.on('exit', () => { removeAll(); removeAdopted(); });
    // A signal's default ends the process without 'exit' handlers: exit instead, as the shell's 128 + its number.
    for (const [sig, n] of [['SIGINT', 2], ['SIGTERM', 15], ['SIGHUP', 1]]) process.on(sig, () => process.exit(128 + n));
};
