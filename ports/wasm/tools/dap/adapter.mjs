#!/usr/bin/env node
// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// tools/dap/adapter.mjs — a Debug Adapter Protocol server for the CircuitPython
// simulator (DECISIONS.md D6).  VS Code (or any DAP client) talks to it over
// stdin/stdout.  It runs a board's debug build (make DEBUGGER=1) headless
// with mcp/simulator.mjs and maps requests onto its debugger (port/debugger.c):
//
//   launch       { program: CIRCUITPY folder, board?, wasm?, code?: 'code.py', stopOnEntry? }
//   setBreakpoints, configurationDone, threads, stackTrace, scopes (Arguments,
//   Globals), variables, continue, next, stepIn, stepOut, pause, evaluate,
//   disconnect; the board's serial output as output events.
//
// Local variables other than arguments have no names in MicroPython's
// bytecode, so the Arguments scope shows the arguments only.  A breakpoint
// inside code run from C (a generator body, a key= function) stops at the
// next line back in ordinary code.

import path from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Simulator } from '../../mcp/simulator.mjs';

const PORT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
let seq = 1;
const send = (msg) => {
    const body = Buffer.from(JSON.stringify({ seq: seq++, ...msg }), 'utf8');
    process.stdout.write(`Content-Length: ${body.length}\r\n\r\n`);
    process.stdout.write(body);
};
const respond = (req, body = {}, success = true, message) => send({ type: 'response', request_seq: req.seq, command: req.command, success, body, ...(message ? { message } : {}) });
const event = (name, body = {}) => send({ type: 'event', event: name, body });
const log = (text) => event('output', { category: 'console', output: text });

let sim = null, root = null, codeFile = '/code.py', stopOnEntry = false;
const breakpoints = new Map();       // drive path -> [lines]
let wasStopped = false, finished = false, poller = null, lastState = null;

const toDrive = (hostPath) => '/' + path.relative(root, path.resolve(hostPath)).split(path.sep).join('/');
const toHost = (drivePath) => path.join(root, ...drivePath.replace(/^\//, '').split('/'));

function debugBuild(board) {
    const dir = board === 'generic' ? 'build-standard-debug' : `build-${board}-debug`;
    const wasm = path.join(PORT_DIR, dir, 'circuitpython.wasm');
    return existsSync(wasm) ? wasm : null;
}

function pushBreakpoints() {
    const list = [];
    for (const [file, lines] of breakpoints) for (const line of lines) list.push({ file, line });
    sim.debug.setBreakpoints(list);
}

function poll() {
    if (!sim) return;
    const out = sim.readConsole();
    if (out) event('output', { category: 'stdout', output: out });
    const stopped = sim.debug.stopped();
    if (stopped && !wasStopped) {
        lastState = sim.debug.state();
        event('stopped', { reason: lastState.reason === 'breakpoint' ? 'breakpoint' : lastState.reason === 'pause' ? (stopOnEntry ? 'entry' : 'pause') : 'step', threadId: 1, allThreadsStopped: true });
        stopOnEntry = false;
    }
    wasStopped = stopped;
    if (!stopped && !finished && sim.state().phase !== 'code' && sim.state().phase !== 'boot') {
        finished = true;
        const rest = sim.readConsole();
        if (rest) event('output', { category: 'stdout', output: rest });
        event('exited', { exitCode: 0 });
        event('terminated');
    }
}

function resume(how) {
    lastState = null;
    wasStopped = false;
    sim.debug.resume(how);
}

const handlers = {
    initialize(req) {
        respond(req, { supportsConfigurationDoneRequest: true, supportsEvaluateForHovers: true, supportsTerminateRequest: true });
        event('initialized');
    },
    async launch(req) {
        // The debugger stops by suspending the whole WebAssembly stack (JSPI: port/debugger.c).
        if (!(typeof WebAssembly.Suspending === 'function' && typeof WebAssembly.promising === 'function')) return respond(req, {}, false, 'The CircuitPython simulator\'s debugger needs JSPI (WebAssembly JavaScript Promise Integration): Node.js 26 or later.');
        const a = req.arguments || {};
        root = path.resolve(a.program || '.');
        codeFile = '/' + (a.code || 'code.py');
        stopOnEntry = Boolean(a.stopOnEntry);
        const board = a.board || 'generic';
        const wasmPath = a.wasm || debugBuild(board);
        if (!wasmPath) return respond(req, {}, false, `no debug build for ${board}: make ${board === 'generic' ? 'VARIANT=standard' : `VARIANT=browser BOARD=${board}`} DEBUGGER=1 BUILD=${board === 'generic' ? 'build-standard-debug' : `build-${board}-debug`}`);
        sim = new Simulator({ board, drive: root, wasmPath });
        await sim.start();
        if (!sim.debug) return respond(req, {}, false, `${wasmPath} isn't a debug build (DEBUGGER=1)`);
        log(`CircuitPython simulator: ${board}, ${codeFile} from ${root}\n`);
        respond(req);
    },
    setBreakpoints(req) {
        const file = toDrive(req.arguments.source.path);
        const lines = (req.arguments.breakpoints || []).map((b) => b.line);
        breakpoints.set(file, lines);
        if (sim) pushBreakpoints();
        respond(req, { breakpoints: lines.map((line) => ({ verified: true, line })) });
    },
    configurationDone(req) {
        pushBreakpoints();
        if (stopOnEntry) sim.debug.pause();
        sim.runFile(codeFile);
        poller = setInterval(poll, 20);
        respond(req);
    },
    threads(req) { respond(req, { threads: [{ id: 1, name: codeFile.slice(1) }] }); },
    stackTrace(req) {
        const s = lastState?.stopped ? lastState : { frames: [] };
        respond(req, {
            stackFrames: s.frames.map((f, i) => ({ id: i, name: f.function, line: f.line, column: 1, source: { name: path.basename(f.file), path: toHost(f.file) } })),
            totalFrames: s.frames.length,
        });
    },
    scopes(req) {
        const id = req.arguments.frameId;
        respond(req, { scopes: [
            { name: 'Arguments', variablesReference: 1000 + id, expensive: false },
            { name: 'Globals', variablesReference: 1, expensive: false },
        ] });
    },
    variables(req) {
        const ref = req.arguments.variablesReference, s = lastState || {};
        const vars = ref === 1 ? s.globals || {} : s.frames?.[ref - 1000]?.args || {};
        respond(req, { variables: Object.entries(vars).map(([name, value]) => ({ name, value, variablesReference: 0 })) });
    },
    // A resume forgets the stop at once, so the next one (even within the same
    // poll interval) is seen as new.
    continue(req) { resume('continue'); respond(req, { allThreadsContinued: true }); },
    next(req) { resume('over'); respond(req); },
    stepIn(req) { resume('in'); respond(req); },
    stepOut(req) { resume('out'); respond(req); },
    pause(req) { sim.debug.pause(); respond(req); },
    evaluate(req) {
        if (!sim?.debug.stopped()) return respond(req, {}, false, 'the program is running: pause it first');
        const r = sim.debug.eval(req.arguments.expression);
        if (r.error) return respond(req, {}, false, r.error);
        respond(req, { result: r.result, variablesReference: 0 });
    },
    terminate(req) { respond(req); handlers._end(); },
    disconnect(req) { respond(req); handlers._end(); },
    _end() {
        clearInterval(poller);
        try { sim?.close(); } catch { /* already closed */ }
        sim = null;
        setTimeout(() => process.exit(0), 50);
    },
};

// Content-Length framed messages on stdin.
let buffer = Buffer.alloc(0);
process.stdin.on('data', async (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
        const head = buffer.indexOf('\r\n\r\n');
        if (head < 0) return;
        const m = /Content-Length: (\d+)/i.exec(buffer.slice(0, head).toString());
        const len = m ? Number(m[1]) : 0;
        if (buffer.length < head + 4 + len) return;
        const msg = JSON.parse(buffer.slice(head + 4, head + 4 + len).toString('utf8'));
        buffer = buffer.slice(head + 4 + len);
        const h = handlers[msg.command];
        try {
            if (h) await h(msg);
            else respond(msg, {}, false, `unsupported: ${msg.command}`);
        } catch (e) {
            respond(msg, {}, false, String(e?.message || e));
        }
    }
});
