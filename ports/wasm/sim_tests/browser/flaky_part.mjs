// A part for magtag_page.mjs's check of the worker mode's snapshots (review finding R56): its
// snapshot throws once, in the worker (reading its `reading` field fails the first time), as a
// real model's could midway through an update.  Attached with sim.board.attach(url,
// 'attachFlaky', module), it runs on the page's twins too, where nothing throws.
export function attachFlaky() {
    const inWorker = typeof WorkerGlobalScope !== 'undefined';
    let failures = inWorker ? 1 : 0, value = 0;
    const part = { name: 'flaky part' };
    Object.defineProperty(part, 'reading', {
        enumerable: true,
        get() {
            if (failures > 0) { failures--; throw new Error('the flaky part failed its snapshot'); }
            return value;
        },
        set(v) { value = v; },          // the page's copy is written from the snapshot
    });
    return part;
}
