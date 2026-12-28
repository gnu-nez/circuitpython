// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/net/forward.mjs — a port on this computer (127.0.0.1 only) whose connections go to a port the simulated board
// listens on, as a browser on the board's Wi-Fi network would reach it: the web workflow's pages, its file API and
// serial websocket, or a program's own server, in a real browser.  Node only (MCP, the tests); the browser page gets
// the same from the local relay (tools/netrelay.mjs --forward).

import net from 'node:net';

/**
 * Listen on 127.0.0.1:hostPort (0: any free port) and hand each connection to bridge.visit(boardPort).  A connection
 * that finds nothing listening on the board is closed at once, as a refused one.  bridge: the network bridge, or a
 * function giving the current one (a power cycle makes a new one).  Resolves with { hostPort, boardPort, url, close() }.
 */
export async function forwardPort(bridge, { hostPort = 0, boardPort = 80, log = null } = {}) {
    const server = net.createServer((sock) => {
        sock.setNoDelay(true);
        const from = '192.168.4.20';     // (a browser on the board's network, as the bridge's visitors are)
        const b = typeof bridge === 'function' ? bridge() : bridge;
        const v = b?.visit(boardPort, {
            from,
            onData: (bytes) => { if (!sock.destroyed) sock.write(bytes); },
            onClose: () => { if (!sock.destroyed) sock.end(); },
        });
        if (!v) { sock.destroy(); return; }
        sock.on('data', (d) => v.send(new Uint8Array(d.buffer, d.byteOffset, d.length).slice()));
        sock.on('end', () => v.close());
        sock.on('close', () => v.close());
        sock.on('error', () => {});
    });
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(hostPort, '127.0.0.1', () => { server.off('error', reject); resolve(); });
    });
    const actual = server.address().port;
    log?.(`[net] http://127.0.0.1:${actual}/ on this computer goes to the board's port ${boardPort}`);
    return { hostPort: actual, boardPort, url: `http://127.0.0.1:${actual}/`, close: () => new Promise((r) => server.close(() => r())) };
}
