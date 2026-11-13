// The logic analyzer's directives (js/analyzer/directives.mjs): parsing both syntaxes, and the
// rewrite of code.py into __logic__ calls on the same lines (own-line: the next statement's
// indentation; trailing: after the statement), warnings where a call can't go, strings left alone.
//   node sim_tests/analyzer/test_directives.mjs
import { parseDirective, transformDirectives, decodeCall, parseFilter, parseSpan, resolvePinName } from '../../js/analyzer/directives.mjs';
let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

check(eq(parseDirective('# logic: start'), { cmd: 'start', arg: '' }) && eq(parseDirective('#LOGIC_STOP'), { cmd: 'stop', arg: '' })
    && eq(parseDirective('# logic: ch1 = SDA'), { cmd: 'ch', ch: 1, arg: 'SDA' }) && eq(parseDirective('#LOGIC_CH2_ADD=GPIO4'), { cmd: 'ch', ch: 2, arg: 'GPIO4' })
    && eq(parseDirective('#LOGIC_CH2_REMOVE'), { cmd: 'ch', ch: 2, arg: 'off' }) && eq(parseDirective('# logic: mark "reading the BME280"'), { cmd: 'mark', arg: 'reading the BME280' })
    && eq(parseDirective('# Logic: Filter = 0x19'), { cmd: 'filter', arg: '0x19' }) && eq(parseDirective('#LOGIC_TRIGGER=i2c 0x19'), { cmd: 'trigger', arg: 'i2c 0x19' })
    && parseDirective('# just a comment') === null && parseDirective('# logic: dance').cmd === '?',
    'both syntaxes parse: start, stop, chN = pin, CHn_ADD/REMOVE, mark with quotes, filter, trigger; other comments are not directives');

const src = [
    'import board',                                  // 1
    '# logic: ch1 = SDA',                            // 2  header
    'def read():',                                   // 3
    '        # logic: start',                        // 4  own line, deeper than needed
    '    v = sensor.value  # logic: stop',           // 5  trailing
    '    return v',                                  // 6
    'while True:  # logic: mark loop',               // 7  after a block's ':' -> warning
    '    x = f(1,  # logic: start',                  // 8  inside brackets -> warning
    '          2)',                                  // 9
    '    s = "# logic: start is in a string"',       // 10 a string, not a comment
    '    if x:',                                     // 11
    '        pass',                                  // 12
    '# logic: mark before else',                     // 13 own line before else -> previous indentation
    '    else:',                                     // 14
    '        pass',                                  // 15
    '#LOGIC_MARK="the end"',                         // 16 at the end
].join('\n');
const r = transformDirectives(src, '/code.py');
const out = r.source.split('\n');
check(out.length === 16 && r.changed, `the rewrite keeps every line (${out.length} lines)`);
check(out[1] === '__logic__("2|ch1|SDA")' && out[3] === '    __logic__("4|start|")' && out[4] === '    v = sensor.value; __logic__("5|stop|")',
    `own-line at the next statement's indentation, trailing after the statement: ${JSON.stringify([out[1], out[3], out[4]])}`);
check(out[6] === src.split('\n')[6] && out[7] === src.split('\n')[7] && out[9] === src.split('\n')[9],
    'after a block\'s ":" and inside brackets: left as comments; a "#" in a string is not a comment');
check(out[12] === '        __logic__("13|mark|before else")' && out[15] === '__logic__("16|mark|the end")',
    `before else: the previous statement's indentation (${JSON.stringify(out[12])}); at the end: ${JSON.stringify(out[15])}`);
check(r.warnings.length === 2 && /code\.py:7: a directive after a block's ':'/.test(r.warnings[0]) && /code\.py:8: a directive inside brackets/.test(r.warnings[1]),
    `warnings say where and why: ${r.warnings.map((w) => w.slice(0, 40)).join(' | ')}`);
check(r.directives.map((d) => `${d.line}:${d.cmd}`).join(' ') === '2:ch 4:start 5:stop 13:mark 16:mark', 'the directives found, with their lines');
check(eq(decodeCall('2|ch1|SDA'), { line: 2, cmd: 'ch', ch: 1, arg: 'SDA' }) && eq(decodeCall('5|stop|'), { line: 5, cmd: 'stop', arg: '' }), 'a call decodes back');
check(!transformDirectives('print("hi")  # a comment\n').changed, 'no directives: unchanged');
{
    // An imported module calls the port's _logic module (it can't see code.py's globals), saying which file it is.
    const m = transformDirectives('def go():\n    # logic: mark in the module\n    return 1\n', '/lib/probe_mod.py');
    check(m.source.split('\n')[1] === '    __import__("_logic").at("lib/probe_mod.py:2|mark|in the module")',
        `an imported module's directive: ${m.source.split('\n')[1].trim()}`);
    check(eq(decodeCall('lib/probe_mod.py:2|mark|in the module'), { line: 2, path: 'lib/probe_mod.py', cmd: 'mark', arg: 'in the module' }), 'its call decodes back, with the file');
}
check(eq(parseFilter('0x19'), { kind: 'i2c', address: 0x19, rw: null, register: null }) && eq(parseFilter('i2c 0x19 read reg 0x28'), { kind: 'i2c', address: 0x19, rw: 'r', register: 0x28 })
    && parseFilter('none') === null && parseFilter('nonsense') === undefined && parseSpan('5 ms') === 5 && parseSpan('200us') === 0.2 && parseSpan('1 s') === 1000,
    'filters (an address, read/write, a register; none) and spans parse');
const pins = [{ pin: 33, name: 'SDA · GPIO33' }, { pin: 15, name: 'BUTTON_A · D15 · GPIO15' }];
check(resolvePinName('SDA', pins) === 33 && resolvePinName('board.D15', pins) === 15 && resolvePinName('GPIO4', pins) === 4 && resolvePinName('XYZ', pins) === null, 'pin names resolve by the board\'s names');
console.log(`== ${failed ? 'FAILED' : 'all passed'} (${failed} failed)`);
process.exit(failed ? 1 : 0);
