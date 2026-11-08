// Devices for the simulated Stellar Unicorn's tests.
import { attachBoard } from '../../../js/boards/pimoroni_galactic_unicorn.mjs';
let dev = null;
export function setup(bus) { dev = attachBoard(bus, { kind: 'stellar' }); }
export function report() {
    const pts = [[0, 0], [15, 0], [7, 8], [0, 15], [15, 15]];
    let lit = 0;
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) if (dev.matrix.rgb(x, y).some((v) => v > 0)) lit++;
    return [`[matrix] ${dev.matrix.width}x${dev.matrix.height} lit ${lit}: ` + pts.map(([x, y]) => `(${x},${y}) ${dev.matrix.rgb(x, y).join(',')}`).join('  ')];
}
