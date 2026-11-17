// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/realpins/webserial.mjs — a real board's serial port as a transport for js/realpins/raw-repl.mjs,
// through Web Serial (Chrome and Edge; not Firefox or Safari).  The user picks the port in the
// browser's own chooser (a real CircuitPython board shows as its USB serial device).
//
//   const t = await openWebSerial();       // { write(text), onData(fn(text)), close() }

export function webSerialAvailable() {
    return typeof navigator !== 'undefined' && Boolean(navigator.serial);
}

export async function openWebSerial({ baudRate = 115200, filters = [] } = {}) {
    if (!webSerialAvailable()) throw new Error('Web Serial isn\'t in this browser: real pins over USB need Chrome or Edge');
    const port = await navigator.serial.requestPort({ filters });       // the user's choice (a click must ask for it)
    await port.open({ baudRate });
    const writer = port.writable.getWriter();
    const reader = port.readable.getReader();
    const listeners = [];
    const dec = new TextDecoder(), enc = new TextEncoder();
    let open = true;
    (async () => {
        try {
            while (open) {
                const { value, done } = await reader.read();
                if (done) break;
                const text = dec.decode(value, { stream: true });
                for (const fn of listeners) fn(text);
            }
        } catch { /* the port went away (the board unplugged): close() tidies up */ }
    })();
    return {
        info: port.getInfo?.() || {},
        write: (text) => writer.write(enc.encode(text)),
        onData: (fn) => listeners.push(fn),
        close: async () => {
            open = false;
            try { await reader.cancel(); } catch { /* already gone */ }
            try { reader.releaseLock(); writer.releaseLock(); } catch { /* already released */ }
            try { await port.close(); } catch { /* already closed */ }
        },
    };
}
