// The page tests' record of the worker mode's own messages: the "[worker] ..." lines the worker
// sends to the page's console (js/worker/vm-worker.mjs: a request that failed, a snapshot that
// failed) and the Worker's error events (js/worker/remote-board.mjs prints them the same way).
// A failing check prints those not printed yet, each with its page, so a cause in the worker is
// named in the test's output (review finding R56 was found without one: the console was gone).
// They're caught as they arrive, not read from the console at the end: Run clears the console.
//
//   const workerLines = await watchWorkerLines(app);       // before the first page loads
//   ... if (!ok) workerLines.report();
//   workerLines.expect(/pattern/);     // lines a check causes on purpose: never printed
import process from 'node:process';

const MARK = '__cpwasm_worker_line__ ';

export async function watchWorkerLines(app) {
    const lines = [], expected = [];
    let printed = 0;
    const context = app.context();
    // In every page of the app (a second window too), before its own scripts: each Worker it
    // makes is watched; what it says goes to the browser's console, where the test reads it.
    await context.addInitScript((mark) => {
        const Base = window.Worker;
        if (!Base || Base.__watched) return;
        class Watched extends Base {
            constructor(...args) {
                super(...args);
                this.addEventListener('message', (e) => {
                    const m = e.data;
                    if (m && m.t === 'out' && typeof m.text === 'string') {
                        for (const line of m.text.split('\n')) if (line.startsWith('[worker]')) console.debug(mark + line);
                    }
                });
                this.addEventListener('error', (e) => console.debug(`${mark}[worker] ${e.message}`));
            }
        }
        Watched.__watched = true;
        window.Worker = Watched;
    }, MARK);
    context.on('console', (m) => {
        const text = m.text();
        if (!text.startsWith(MARK)) return;
        const line = text.slice(MARK.length);
        lines.push({ text: line, page: (m.page()?.url() || '').replace(/^https?:\/\/[^/]+/, ''), expected: expected.some((re) => re.test(line)) });
    });
    const report = () => {
        for (const l of lines.slice(printed)) if (!l.expected) console.log(`     ${l.text}   (the worker of ${l.page || 'a page'})`);
        printed = lines.length;
    };
    // (Given before the check causes them, so none arrives first.)
    const expect = (re) => { expected.push(re); for (const l of lines) if (re.test(l.text)) l.expected = true; };
    // A test that stops on an error (a wait that timed out) prints them too.
    process.on('exit', (code) => { if (code !== 0) report(); });
    return { lines, report, expect };
}
