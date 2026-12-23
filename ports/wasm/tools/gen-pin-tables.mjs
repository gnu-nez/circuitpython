// tools/gen-pin-tables.mjs — js/boards/pin-tables.json: each board's `board` names and the pin
// numbers they stand for, from the files its firmware is built from: boards/<board>/pins.c (names to
// pin objects, CircuitPython's table) and chips/<chip>/pins.h (pin objects to numbers; the board's
// chip is WASM_CHIP in its mpconfigboard.mk, `generic` unless set).  The custom boards (js/custom/)
// name pins by the base board's names, so they read this.
//   node tools/gen-pin-tables.mjs            write it
//   node tools/gen-pin-tables.mjs --check    exit 1 if it isn't up to date (the tests run this)
import { readFileSync, readdirSync, existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(root, 'js', 'boards', 'pin-tables.json');

// A chip's pins, in the package a board has: the RP2350B's (package B) GPIO30-47 only where it's B
// (chips/rp2350/pins.h's #if WASM_CHIP_PACKAGE_B).
function chipPins(chip, packageB = false) {
    const f = path.join(root, 'chips', chip, 'pins.h');
    const pins = {};
    const text = readFileSync(f, 'utf8').replace(/^#if WASM_CHIP_PACKAGE_B\n[\s\S]*?^#endif\n/gm, (block) => (packageB ? block : ''));
    for (const m of text.matchAll(/^CHIP_PIN\((\w+),\s*(\d+)\)/gm)) pins[m[1]] = Number(m[2]);
    return pins;
}
const hasPackageB = (chip) => /^#if WASM_CHIP_PACKAGE_B$/m.test(readFileSync(path.join(root, 'chips', chip, 'pins.h'), 'utf8'));

// { boards: { id: { chip, pins: { name: number } } }, chips: { chip: { name: number } } }: a custom board
// names pins by its base board's names, or by the chip's (GPIO10, PA02), as microcontroller.pin does.
export function pinTables() {
    const out = {}, chips = {};
    for (const chip of readdirSync(path.join(root, 'chips')).sort()) {
        if (!existsSync(path.join(root, 'chips', chip, 'pins.h'))) continue;
        chips[chip] = chipPins(chip);
        if (hasPackageB(chip)) chips[`${chip}b`] = chipPins(chip, true);
    }
    for (const board of readdirSync(path.join(root, 'boards')).sort()) {
        const dir = path.join(root, 'boards', board);
        if (!existsSync(path.join(dir, 'pins.c'))) continue;
        const mk = existsSync(path.join(dir, 'mpconfigboard.mk')) ? readFileSync(path.join(dir, 'mpconfigboard.mk'), 'utf8') : '';
        const family = (mk.match(/^WASM_CHIP\s*[:?]?=\s*(\S+)/m) || [null, 'generic'])[1];
        const packageB = /^WASM_CHIP_PACKAGE\s*[:?]?=\s*B\s*$/m.test(mk);
        const chip = packageB ? `${family}b` : family;
        const numbers = chipPins(family, packageB);
        const names = {};
        for (const m of readFileSync(path.join(dir, 'pins.c'), 'utf8').matchAll(/(?:MP_ROM_QSTR|MP_OBJ_NEW_QSTR)\(MP_QSTR_(\w+)\),\s*MP_ROM_PTR\(&pin_(\w+)\)/g)) {
            if (numbers[m[2]] !== undefined) names[m[1]] = numbers[m[2]];
        }
        out[board] = { chip, pins: names };
    }
    out.generic = { chip: 'generic', pins: {} };      // the port's own board (wasm_browser): its chip's pins
    return { boards: out, chips };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const text = JSON.stringify(pinTables(), null, 1) + '\n';
    if (process.argv.includes('--check')) {
        const now = existsSync(OUT) ? readFileSync(OUT, 'utf8') : '';
        if (now !== text) { console.log('js/boards/pin-tables.json is out of date: node tools/gen-pin-tables.mjs'); process.exit(1); }
        console.log('js/boards/pin-tables.json is up to date');
    } else {
        writeFileSync(OUT, text);
        const t = JSON.parse(text).boards;
        console.log(Object.entries(t).map(([b, v]) => `${b} (${v.chip}): ${Object.keys(v.pins).length} names`).join('\n'));
    }
}
