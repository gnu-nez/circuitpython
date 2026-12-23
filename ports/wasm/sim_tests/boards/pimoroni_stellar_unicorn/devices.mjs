// Devices for the simulated Stellar Unicorn's tests.
import { attachBoard } from '../../../js/boards/pimoroni_galactic_unicorn.mjs';
let dev = null;
export function setup(bus) { dev = attachBoard(bus, { kind: 'stellar' }); }
// t02's matrix is looked at while the program runs (when it prints its line): once it has ended, its
// display is released.
let seen = null;
export function onOutput(text) {
    if (!/^display \d+ \d+/m.test(text)) return;
    let red = 0, green = 0;
    for (let y = 0; y < dev.matrix.height; y++) for (let x = 0; x < dev.matrix.width; x++) {
        const [r, g, b] = dev.matrix.rgb(x, y);
        if (r > 200 && g === 0 && b === 0) red++;
        if (g > 200 && r === 0 && b === 0) green++;
    }
    seen = `[matrix] red LEDs ${red}, green LEDs ${green}`;
}
export function report(bus, { program }) {
    if (/t02_library_display/.test(program)) return [seen ?? '[matrix] not seen while the program ran'];
    const pts = [[0, 0], [15, 0], [7, 8], [0, 15], [15, 15]];
    let lit = 0;
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) if (dev.matrix.rgb(x, y).some((v) => v > 0)) lit++;
    return [`[matrix] ${dev.matrix.width}x${dev.matrix.height} lit ${lit}: ` + pts.map(([x, y]) => `(${x},${y}) ${dev.matrix.rgb(x, y).join(',')}`).join('  ')];
}
