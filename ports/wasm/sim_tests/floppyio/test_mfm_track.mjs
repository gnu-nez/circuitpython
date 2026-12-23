// The floppy drive model's MFM encoder (js/devices/mfm_track.mjs) against the IBM System 34 format itself, before
// CircuitPython's decoder sees its tracks: the ID field's CRC for C0 H0 R1 N2 is 0xCA6F (as floppy controller
// documentation gives it); a revolution is 12500 bytes, 200000 cells of 1 us (200 ms at 300 RPM); no two adjacent 1
// cells (MFM); flux intervals only 2, 3 and 4 us; three A1 sync patterns (4489) to each of a sector's two marks.
//   node sim_tests/floppyio/test_mfm_track.mjs        (from ports/wasm; no firmware needed)
import { crc16, mfmCells, fluxIntervals } from '../../js/devices/mfm_track.mjs';

let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };
const id = crc16([0xa1, 0xa1, 0xa1, 0xfe, 0, 0, 1, 2]);
check(id === 0xca6f, `the ID field's CRC for C0 H0 R1 N2: 0x${id.toString(16)} (0xca6f)`);
const data = (c, h, r) => new Uint8Array(512).map((_, i) => (c * 31 + h * 17 + r * 7 + i) & 0xff);
const cells = mfmCells(0, 0, data);
check(cells.length === 200000, `a revolution: ${cells.length} cells (12500 bytes, 200 ms of 1 us cells)`);
let adjacent = 0;
for (let i = 1; i < cells.length; i++) if (cells[i] && cells[i - 1]) adjacent++;
check(adjacent === 0, `no two adjacent 1 cells (${adjacent})`);
const kinds = [...new Set(fluxIntervals(0, 0, data).slice(1).map((s) => Math.round(s * 2e6) / 2))].sort();
check(kinds.join() === '2,3,4', `flux intervals: ${kinds.join(', ')} us (2, 3, 4)`);
const syncs = cells.join('').split('0100010010001001').length - 1;
check(syncs === 108, `A1 sync patterns: ${syncs} (3 to each of 2 marks in each of 18 sectors)`);
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
