// A held remote button (js/devices/ir.mjs IRReceiver.hold): the code, then an NEC repeat code for
// every 108 ms of the hold by the device's own clock, as a real remote sends them, however late
// the host's timers run.  (They used to be one per timer tick: a tick that came late, the host
// busy, was one repeat lost; review finding R25.)
//   node sim_tests/boards/circuitplayground_express/test_ir_hold.mjs
import { IRReceiver, miniRemoteBytes, NEC_REPEAT_MS } from '../../../js/devices/ir.mjs';

let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const repeatsIn = (q) => { let n = 0; for (let i = 0; i + 2 < q.length; i++) if (q[i] === 9000 && q[i + 1] === 2250) n++; return n; };

// An ordinary hold of about 0.45 s.
{
    const ir = new IRReceiver(5);
    const t0 = performance.now();
    ir.hold(miniRemoteBytes('Vol-'));
    await sleep(450);
    ir.release();
    const held = performance.now() - t0, n = repeatsIn(ir.queue);
    check(ir.queue.length === 67 + 3 * n && n === ir.lastHold?.repeats && n === Math.floor(ir.lastHold.ms / NEC_REPEAT_MS) && n >= 3 && n <= Math.floor(held / NEC_REPEAT_MS),
        `a 0.45 s hold: the code and ${n} repeats (the device timed the hold at ${ir.lastHold?.ms} ms)`);
}

// The host busy for 350 ms in the middle of a hold: the repeats due meanwhile are still sent.
{
    const ir = new IRReceiver(5);
    ir.hold(miniRemoteBytes('Vol-'));
    const t = performance.now();
    while (performance.now() - t < 350) { /* the host busy: no timer runs */ }
    await sleep(5);
    ir.release();
    const n = repeatsIn(ir.queue);
    check(n === Math.floor(ir.lastHold?.ms / NEC_REPEAT_MS) && n >= 3,
        `a hold with the host busy for 350 ms: ${n} repeats for ${ir.lastHold?.ms} ms held (one every ${NEC_REPEAT_MS} ms: ${Math.floor(ir.lastHold?.ms / NEC_REPEAT_MS)})`);
}

// Released before the first repeat is due: the code alone; a release without a hold does nothing.
{
    const ir = new IRReceiver(5);
    ir.hold(miniRemoteBytes('Vol+'));
    await sleep(30);
    ir.release();
    ir.release();
    check(ir.queue.length === 67 && ir.lastHold?.repeats === 0, `a 30 ms press: the code alone (${ir.queue.length} pulses)`);
}

console.log(failed ? `== ${failed} failed` : '== all passed');
process.exitCode = failed ? 1 : 0;
