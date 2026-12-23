// The Fruit Jam's audio: its TLV320DAC3100 (I2C 0x18) through Adafruit's own adafruit_tlv320 driver, and the sound
// the page hears of an I2S stream (the stream's route, the I2S data pin, and the gain the DAC's registers give it):
// silent until the driver turns an output on; the headphone and speaker outputs, the DAC volume moving the level;
// PERIPH_RESET (shared with the ESP32-C6) taking the chip off the bus and back to its reset values; the headset
// detection; the 15 MHz MCLK on I2S_MCLK the library makes with pwmio; the DVI port's own sound, which doesn't go
// through the DAC.
//   CPWASM_BUNDLE_LIB=.../lib node sim_tests/boards/adafruit_fruit_jam/test_audio.mjs   (from ports/wasm, the Fruit Jam built)
import path from 'node:path';
import { cpSync } from 'node:fs';
import { tempDir } from '../../tmpdir.mjs';
import { Simulator } from '../../../mcp/simulator.mjs';

const lib = process.env.CPWASM_BUNDLE_LIB;
if (!lib) { console.log('== skipped: CPWASM_BUNDLE_LIB (the bundle\'s lib) not set'); process.exit(0); }
let failed = 0;
const check = (ok, what, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}${ok || !detail ? '' : `\n     ${detail}`}`); if (!ok) failed++; };

async function board(options = {}) {
    const drive = await tempDir('fruit-jam-audio-');
    for (const l of ['adafruit_tlv320.py', 'adafruit_bus_device']) cpSync(path.join(lib, l), path.join(drive, 'lib', l), { recursive: true });
    const sim = new Simulator({ board: 'adafruit_fruit_jam', drive, boardOptions: options });
    await sim.start();
    return sim;
}
async function run(sim, lines, { during = null } = {}) {
    await sim.writeDriveFile('t.py', lines.join('\n'));
    sim.readConsole();
    sim.runFile('/t.py');
    if (during) await during(sim);
    await sim.waitFor({ timeoutMs: 60000, minMs: 50, until: () => sim.state().phase !== 'code' });
    return sim.readConsole();
}
const lastStream = (sim) => [...sim.audio.history].reverse().find((h) => h.stream) || null;

// A 440 Hz tone at 22050 Hz, looping, through audiobusio.I2SOut on the I2S pins; the DAC set up by the program.
const TONE = [
    'import array, math, time, board, audiobusio, audiocore',
    'tone = array.array("h", [int(12000 * math.sin(2 * math.pi * i * 440 / 22050)) for i in range(1002)])',
    'sample = audiocore.RawSample(tone, sample_rate=22050)',
    'i2s = audiobusio.I2SOut(board.I2S_BCLK, board.I2S_WS, board.I2S_DIN)',
    'def hear(what, seconds=0.4):',
    '    i2s.play(sample, loop=True)',
    '    time.sleep(seconds)',
    '    print("heard", what)',
    '    i2s.stop()',
];

let sim = await board();
let out = await run(sim, [
    'import board, pwmio',
    'i2c = board.I2C()',
    'while not i2c.try_lock(): pass',
    'print("scan", [hex(a) for a in i2c.scan()])',
    'i2c.unlock()',
    'mclk = pwmio.PWMOut(board.I2S_MCLK, frequency=15_000_000, duty_cycle=2**15)',
    'print("mclk", mclk.frequency)',
    ...TONE,
    'hear("before the driver")',
]);
let h = lastStream(sim);
check(/scan \['0x18', '0x50'\]/.test(out), 'board.I2C() finds the DAC at 0x18 (and the monitor at 0x50)', out);
check(/mclk 15000000/.test(out), 'a 15 MHz MCLK on I2S_MCLK, as the Fruit Jam library makes it', out);
check(h && h.route === 24 && h.gain === 0 && Math.abs(h.frequency - 440) <= 5,
    'an I2S stream comes out of I2S_DIN (GPIO24): 440 Hz, silent before the DAC is set up (its outputs off, its DACs muted)', JSON.stringify(h));

out = await run(sim, [
    'import board, adafruit_tlv320',
    'dac = adafruit_tlv320.TLV320DAC3100(board.I2C())',
    'dac.configure_clocks(sample_rate=22050, bit_depth=16)',
    'dac.headphone_output = True',
    'f = dac.dac_flags',
    'print("flags", f["left_dac_powered"], f["right_dac_powered"], f["hpl_powered"], f["hpr_powered"], f["left_classd_powered"])',
    'print("outputs", dac.headphone_output, dac.speaker_output, dac.dac_volume, dac.headphone_volume)',
    ...TONE,
    'hear("headphones")',
    'dac.dac_volume = -40',
    'hear("headphones, quieter")',
    'dac.headphone_output = False',
    'dac.speaker_output = True',
    'hear("speaker")',
    'dac.speaker_mute = True',
    'hear("speaker muted")',
    'print("overtemperature", dac.overtemperature)',
]);
// Each hear() is a stream of its own: its gain is what the page played it at, as the DAC was set then.
const [hp, hpQuiet, spk, spkMuted] = sim.audio.history.filter((x) => x.stream).slice(-4).map((x) => x.gain);
const db = (x) => 20 * Math.log10(x);
check(/flags True True True True False/.test(out) && /outputs True False/.test(out), 'the driver\'s headphone_output: both DACs and headphone drivers powered (the flags it reads back)', out);
check(Math.abs(db(hp) - (-34.1 + 15)) < 0.2, 'headphones on: heard at the chain\'s level (DAC -20 dB, analog -20.1 dB, driver +6 dB: -34.1 dB, played 15 dB up)', `${hp}`);
check(Math.abs(db(hp) - db(hpQuiet) - 20) < 0.2, 'dac_volume from -20 dB to -40 dB: the sound plays 20 dB quieter', `${hp} -> ${hpQuiet}`);
check(Math.abs(db(spk) - (-18 + 15)) < 0.2, 'the speaker instead: DAC -20 dB, speaker volume -10 dB, class-D gain +12 dB: -18 dB', `${spk}`);
check(spkMuted === 0 && !sim.devices.dac.levels().speaker.on, 'speaker_mute: silent', `${spkMuted}`);
check(/overtemperature False/.test(out), 'no over-temperature (page 0 register 3)', out);

// PERIPH_RESET low: the chip leaves the bus and comes back with its reset values (outputs off).
out = await run(sim, [
    'import board, digitalio, time, adafruit_tlv320',
    'dac = adafruit_tlv320.TLV320DAC3100(board.I2C())',
    'dac.speaker_output = True',
    'r = digitalio.DigitalInOut(board.PERIPH_RESET)',
    'r.switch_to_output(False)',
    'i2c = board.I2C()',
    'while not i2c.try_lock(): pass',
    'print("in reset", [hex(a) for a in i2c.scan()])',
    'i2c.unlock()',
    'r.value = True',
    'time.sleep(0.01)',
    'dac2 = adafruit_tlv320.TLV320DAC3100(board.I2C())',
    'print("after", dac2.speaker_output, dac2.headphone_output)',
]);
check(/in reset \['0x50'\]/.test(out) && /after False False/.test(out) && sim.devices.dac.gain() === 0,
    'PERIPH_RESET low: the DAC is off the bus; back high, at its reset values (silent)', out);
sim.close?.();

// Headphones in the jack: the headset detection finds them.
sim = await board({ headphones: true });
out = await run(sim, [
    'import board, time, adafruit_tlv320',
    'dac = adafruit_tlv320.TLV320DAC3100(board.I2C())',
    'print("before", dac.headset_status)',
    'dac.set_headset_detect(True)',
    'time.sleep(0.1)',
    'print("detected", dac.headset_status)',
]);
check(/before 0/.test(out) && /detected 1/.test(out), 'headphones in the jack: headset detection reports a headset without a microphone (1)', out);
sim.close?.();

// The DVI port's own sound (a 4:3 monitor: 640x480, supervisor.runtime.audio) doesn't go through the DAC.
sim = await board({ monitor: 'vga' });
out = await run(sim, [
    'import supervisor, audiocore, array, math, time',
    's = array.array("h", [int(10000 * math.sin(i / 8 * math.pi)) for i in range(16)])',
    'supervisor.runtime.audio.play(audiocore.RawSample(s, sample_rate=48000), loop=True)',
    'time.sleep(0.3)',
    'supervisor.runtime.audio.stop()',
    'print("dvi done")',
]);
h = lastStream(sim);
check(/dvi done/.test(out) && h && h.route === 'dvi' && h.gain === undefined, 'the DVI port\'s sound: routed to the monitor, not through the DAC', JSON.stringify(h));
sim.close?.();

console.log(failed ? `== ${failed} failed` : '== all passed');
process.exit(failed ? 1 : 0);
