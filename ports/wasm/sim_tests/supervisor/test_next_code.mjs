// supervisor.set_next_code_file and supervisor.reload(), as CircuitPython's main.c acts on them (run_code_py): the next
// code file runs in place of the board's program (in its working directory; "<file> not found." and the board's own if
// it's gone by then); it's kept for the next run only when newly set or sticky for how the run ended; reload_on_success
// and reload_on_error start the board again at once ("Code done running." and "soft reboot"); a reload goes through the
// program's end as any end does (its atexit functions, then the next run); each program starts in the root directory,
// as start_mp's chdir("/").  Fruit Jam OS's launcher works this way: boot.py names the boot animation, which names the
// launcher, which names an app (with its folder as the working directory, reload_on_error) and reloads.
// On the Pico 2 W, its drive made writable by boot.py (storage.remount), so programs can count their runs.
//   node sim_tests/supervisor/test_next_code.mjs        (from ports/wasm; the Pico 2 W built)
import { Simulator } from '../../mcp/simulator.mjs';
import { tempDir } from '../tmpdir.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

let failed = 0;
const check = (ok, what, got = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log('   got:', JSON.stringify(got).slice(0, 700)); } };

const drive = tempDir('nextcode-');
const put = (name, text) => { mkdirSync(path.dirname(path.join(drive, name)), { recursive: true }); writeFileSync(path.join(drive, name), text); };
put('boot.py', 'import storage, supervisor\nstorage.remount("/", readonly=False)\nsupervisor.set_next_code_file("/first.py")\n');
put('first.py', 'import os\nprint("first ran in", os.getcwd())\n');
put('code.py', 'print("code ran")\n');
// An app in its own folder, importing a module from it.
put('apps/a/main.py', 'import os, helper\nprint("app ran in", os.getcwd(), helper.WORD)\n');
put('apps/a/helper.py', 'WORD = "with its helper"\n');
put('launch.py', 'import supervisor\nprint("launching")\nsupervisor.set_next_code_file("/apps/a/main.py", working_directory="/apps/a")\nsupervisor.reload()\n');
// Runs counted in a file: reload_on_success with sticky_on_success runs it again and again, until it clears itself.
put('loop.py', [
    'import supervisor',
    'try:',
    '    n = int(open("/count.txt").read())',
    'except OSError:',
    '    n = 0',
    'n += 1',
    'with open("/count.txt", "w") as f:',
    '    f.write(str(n))',
    'print("loop", n)',
    'if n == 3:',
    '    supervisor.set_next_code_file(None)',
].join('\n'));
put('start_loop.py', [
    'import os, supervisor',
    'if "count.txt" in os.listdir("/"):',
    '    print("start_loop again, after", open("/count.txt").read(), "loops")',
    'else:',
    '    supervisor.set_next_code_file("/loop.py", reload_on_success=True, sticky_on_success=True)',
    '    supervisor.reload()',
].join('\n'));
put('bad.py', 'open("/bad_ran.txt", "w").write("x")\nraise ValueError("bad app")\n');
put('start_bad.py', [
    'import os, supervisor',
    'if "bad_ran.txt" in os.listdir("/"):',
    '    print("back after the error")',
    'else:',
    '    supervisor.set_next_code_file("/bad.py", reload_on_error=True)',
    '    supervisor.reload()',
].join('\n'));
put('start_missing.py', [
    'import os, supervisor',
    'if "missing_tried.txt" in os.listdir("/"):',
    '    print("the board\'s own program ran")',
    'else:',
    '    open("/missing_tried.txt", "w").write("x")',
    '    open("/gone.py", "w").write("print(1)")',
    '    supervisor.set_next_code_file("/gone.py")',     // (it must be there when named: "File not found" otherwise)
    '    os.remove("/gone.py")',
    '    supervisor.reload()',
].join('\n'));
put('start_atexit.py', 'import atexit, supervisor\natexit.register(lambda: print("atexit ran"))\nsupervisor.set_next_code_file("/after.py")\nsupervisor.reload()\n');
put('after.py', 'print("after the reload")\n');
put('chdir.py', 'import os\nos.chdir("/lib")\nprint("now in", os.getcwd())\n');
put('cwd.py', 'import os\nprint("starts in", os.getcwd())\n');
mkdirSync(path.join(drive, 'lib'), { recursive: true });

const sim = new Simulator({ board: 'raspberry_pi_pico2_w', drive });
await sim.start();
// The board's own start: boot.py, then the first program (the next code file boot.py named, not code.py).
sim.pressReset();
await sim.waitFor({ timeoutMs: 15000, until: () => /first ran in|code ran/.test(sim.readConsole({ all: true })) });
await sim.waitFor({ timeoutMs: 10000, until: () => sim.state().phase !== 'code' });
let out = sim.readConsole({ all: true });
check(/first ran in \//.test(out) && !/code ran/.test(out), 'boot.py\'s set_next_code_file: the first program is that file, not code.py', out);
async function run(file, { timeoutMs = 20000 } = {}) {
    sim.readConsole();
    sim.runFile(file);
    await sim.waitFor({ timeoutMs, minMs: 100, until: () => sim.state().phase !== 'code' });
    return sim.readConsole();
}
out = await run('/code.py');
check(/code ran/.test(out) && !/first ran/.test(out), 'not sticky: the next start of the board\'s program runs code.py again', out);

out = await run('/launch.py');
check(/launching\n\nCode done running\.\nsoft reboot[\s\S]*app ran in \/apps\/a with its helper/.test(out),
    'set_next_code_file with a working directory, then reload(): the app runs in its folder and imports from it', out);
out = await run('/code.py');
check(/code ran/.test(out) && !/app ran/.test(out), 'after the app\'s run, code.py again', out);

out = await run('/start_loop.py');
const loops = (out.match(/loop \d/g) || []).join(' ');
check(loops === 'loop 1 loop 2 loop 3' && (out.match(/Code done running\.\nsoft reboot/g) || []).length === 4 && /start_loop again, after 3 loops/.test(out),
    `reload_on_success with sticky_on_success: the file runs again at once, three times, until it clears itself (${loops}); then the board's program`, out);

out = await run('/start_bad.py');
check(/ValueError: bad app/.test(out) && /Code done running\.\nsoft reboot/.test(out) && /back after the error/.test(out),
    'reload_on_error: the file\'s error, then the board starts again at once, the board\'s program (not sticky on error)', out);

out = await run('/start_missing.py');
check(/\/gone\.py not found\./.test(out) && /the board's own program ran/.test(out), 'a next code file gone by the time it would run: "/gone.py not found.", and the board\'s own program', out);

out = await run('/start_atexit.py');
check(/atexit ran\n\nCode done running\.\nsoft reboot[\s\S]*after the reload/.test(out), 'a reload goes through the program\'s end: its atexit function, "Code done running." and "soft reboot" (as on a board), then the next file', out);

out = await run('/chdir.py');
const out2 = await run('/cwd.py');
check(/now in \/lib/.test(out) && /starts in \/\n/.test(out2), 'each program starts in the root directory (start_mp\'s chdir("/")), whatever the last one changed to', out + out2);

sim.close();
console.log(failed ? `== ${failed} failed` : '== all passed');
process.exit(failed ? 1 : 0);
