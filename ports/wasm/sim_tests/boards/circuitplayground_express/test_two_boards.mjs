// Two simulated Circuit Playground Expresses facing each other: IR from one
// reaches the other (js/devices/ir.mjs linkIr), as in Adafruit's IR treasure
// hunt and zombie game guides.  And a rotary encoder's push switch.
//   node sim_tests/boards/circuitplayground_express/test_two_boards.mjs
import { tempDir } from '../../tmpdir.mjs';      // (its temporary folders removed when it exits)
import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Simulator } from '../../../mcp/simulator.mjs';
import { linkIr } from '../../../js/devices/ir.mjs';
import { attachPart } from '../../../js/boards/circuitplayground_express.mjs';

let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };
const board = async (code) => {
    const drive = await tempDir('cpx2-');
    await writeFile(path.join(drive, 'code.py'), code);
    const sim = new Simulator({ board: 'circuitplayground_express', drive });
    await sim.start();
    return sim;
};
const receiver = await board([
    'import time, board, pulseio',
    'p = pulseio.PulseIn(board.IR_RX, maxlen=120, idle_state=True)',
    'print("listening")',
    'while len(p) < 67:', '    time.sleep(0.01)',
    'bits = [1 if p[i] > 1100 else 0 for i in range(3, 67, 2)]',
    'print("got", [int("".join(str(b) for b in bits[k*8:k*8+8]), 2) for k in range(4)])'].join('\n'));
const sender = await board([
    'import time, array, board, pulseio',
    'time.sleep(0.5)',
    'code = [0x42, 0xBD, 0x07, 0xF8]',
    'pulses = [9000, 4500]',
    'for b in code:', '    for i in range(7, -1, -1):', '        pulses += [562, 1687 if (b >> i) & 1 else 562]',
    'pulses.append(562)',
    'pulseio.PulseOut(board.IR_TX, frequency=38000, duty_cycle=2**15).send(array.array("H", pulses))',
    'print("sent")'].join('\n'));
const unlinkA = linkIr(receiver.devices), unlinkB = linkIr(sender.devices);
receiver.runFile('/code.py');
await receiver.waitFor({ timeoutMs: 5000, until: () => /listening/.test(receiver.readConsole({ all: true })) });
sender.runFile('/code.py');
await Promise.all([sender, receiver].map((s) => s.waitFor({ timeoutMs: 8000, until: () => s.state().phase !== 'code' })));
const got = receiver.readConsole({ all: true });
check(/got \[66, 189, 7, 248\]/.test(got), `IR between two boards: the sender's NEC code reaches the receiver (${(got.match(/got .*/) || ['nothing'])[0]})`);
check(!/got/.test(sender.readConsole({ all: true })), "a board doesn't hear its own IR");
unlinkA(); unlinkB(); receiver.close(); sender.close();

// A rotary encoder on A2/A3 with its push switch on A1.
const enc = await board(['import time, board, digitalio, rotaryio',
    'e = rotaryio.IncrementalEncoder(board.A2, board.A3)',
    'sw = digitalio.DigitalInOut(board.A1)', 'sw.switch_to_input(pull=digitalio.Pull.UP)',
    'print("up", sw.value)',
    'while sw.value:', '    time.sleep(0.01)',
    'print("pressed at", e.position)'].join('\n'));
const part = attachPart(enc.bus, 'rotary_encoder', ['A2', 'A3', 'A1']);
enc.runFile('/code.py');
await enc.waitFor({ timeoutMs: 5000, until: () => /up/.test(enc.readConsole({ all: true })) });
part.turn(2);
await enc.waitFor({ timeoutMs: 500, minMs: 300, until: () => false });
part.press(true);
await enc.waitFor({ timeoutMs: 5000, until: () => enc.state().phase !== 'code' });
check(/up True/.test(enc.readConsole({ all: true })) && /pressed at 2/.test(enc.readConsole({ all: true })), "the encoder's switch reads high, then low when pressed (after 2 detents)");
enc.close();
console.log(`== ${failed ? 'FAILED' : 'all passed'} (${failed} failed)`);
process.exit(failed ? 1 : 0);
