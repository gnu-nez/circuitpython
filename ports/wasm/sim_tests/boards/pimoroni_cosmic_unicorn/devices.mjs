// Devices for the simulated Cosmic Unicorn's tests.
import { attachBoard } from '../../../js/boards/pimoroni_galactic_unicorn.mjs';
let dev = null;
export function setup(bus) { dev = attachBoard(bus, { kind: 'cosmic' }); }
export function report() {
    const pts = [[0, 0], [31, 0], [20, 5], [5, 20], [31, 31]];
    let lit = 0;
    for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) if (dev.matrix.rgb(x, y).some((v) => v > 0)) lit++;
    return [`[matrix] ${dev.matrix.width}x${dev.matrix.height} lit ${lit}: ` + pts.map(([x, y]) => `(${x},${y}) ${dev.matrix.rgb(x, y).join(',')}`).join('  ')];
}
