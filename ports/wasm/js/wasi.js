/**
 * wasi-memfs.js — In-memory WASI runtime for CircuitPython WASM.
 *
 * All files live in a Map<string, Uint8Array>.  Writes to /hal/* paths
 * are intercepted and forwarded via callbacks for hardware simulation.
 *
 * Hardware state lives at /hal/ fd endpoints:
 *   /hal/gpio      — GPIO pin state (8 bytes/pin)
 *   /hal/analog    — ADC/DAC state (4 bytes/pin)
 *   /hal/pwm       — PWM state (8 bytes/pin)
 *   /hal/neopixel  — NeoPixel pixel data
 *   /hal/serial/rx — keyboard input (JS → Python)
 *   /hal/serial/tx — REPL output (Python → JS)
 *   /hal/i2c/dev/N — I2C device register files
 *   /hal/spi/xfer  — SPI transfer buffer
 *   /hal/uart/N/*  — UART streams
 *
 * Usage:
 *   const wasi = new WasiMemfs({
 *       args: ['circuitpython'],
 *       onHardwareWrite: (path, data) => {
 *           // Python wrote to a /hal/ endpoint — update UI or forward
 *       },
 *       onHardwareRead: (path) => {
 *           // Python is reading a /hal/ endpoint — return fresh data
 *       }
 *   });
 *   const instance = await WebAssembly.instantiate(module, wasi.getImports());
 *   wasi.setInstance(instance);
 *   instance.exports.cp_init();
 *   // Each frame: instance.exports.cp_step();
 */

const ERRNO = {
    SUCCESS: 0, BADF: 8, INVAL: 28, NOENT: 44, NOSYS: 52, ISDIR: 31, NOTEMPTY: 55, EXIST: 20, NOTDIR: 54,
};
// path_open's oflags and fdflags (WASI).
const O_CREAT = 1, O_DIRECTORY = 2, O_EXCL = 4, O_TRUNC = 8, FDFLAG_APPEND = 1;

export class WasiMemfs {
    constructor(options = {}) {
        this.args = options.args || ['circuitpython'];
        this.env = options.env || {};
        this.memory = null;
        this.instance = null;

        // In-memory filesystem: path → { data: Uint8Array, offset: number }
        this.files = new Map();

        // Preseeded directories (just track existence)
        this.dirs = new Set(['/']);

        // File descriptor table
        this.fds = new Map();
        this.nextFd = 4; // 0=stdin, 1=stdout, 2=stderr, 3=root preopen

        // fd 3 = preopened root "/"
        this.fds.set(3, { type: 'dir', path: '/' });

        // Callbacks
        this.onStdout = options.onStdout || null;
        this.onStderr = options.onStderr || null;
        this.onHardwareWrite = options.onHardwareWrite || null;
        this.onHardwareRead = options.onHardwareRead || null;
        this.onHardwareCommand = options.onHardwareCommand || null;
        this.onFileChanged = options.onFileChanged || null;

        // IndexedDB persistence backend (optional)
        this.idb = options.idb || null;

        this._decoder = new TextDecoder();
    }

    setInstance(instance) {
        this.instance = instance;
        this.memory = instance.exports.memory;
    }

    // Write a file to the in-memory filesystem.
    // Fires onFileChanged callback for files under /CIRCUITPY/.
    writeFile(path, data) {
        if (typeof data === 'string') {
            data = new TextEncoder().encode(data);
        }
        this.files.set(path, new Uint8Array(data));
        // Ensure parent dirs exist
        const parts = path.split('/');
        for (let i = 1; i < parts.length; i++) {
            this.dirs.add(parts.slice(0, i).join('/') || '/');
        }
        // Notify listeners (auto-reload, etc.)
        if (this.onFileChanged) {
            this.onFileChanged(path);
        }
    }

    // Read a file's content.  For live-view paths (/hal/*), this returns
    // a fresh Uint8Array slice of WASM linear memory — same bytes C sees.
    readFile(path) {
        const lv = this._liveViews?.get(path);
        if (lv) {
            // Return a fresh view — buffer may have been detached by grow.
            return new Uint8Array(lv.memory.buffer, lv.ptr, lv.size);
        }
        return this.files.get(path) || null;
    }

    // Register a live view: readFile(path) returns bytes directly from
    // WASM linear memory.  Writes to the returned array modify C state.
    registerLiveView(path, memory, ptr, size) {
        if (!this._liveViews) this._liveViews = new Map();
        this._liveViews.set(path, { memory, ptr, size });
    }

    // Write hardware state from JS into memfs.
    // For live-view paths, this modifies WASM linear memory directly.
    updateHardwareState(path, data) {
        const lv = this._liveViews?.get(path);
        if (lv) {
            new Uint8Array(lv.memory.buffer, lv.ptr, lv.size).set(
                new Uint8Array(data).subarray(0, lv.size));
            return;
        }
        this.files.set(path, new Uint8Array(data));
    }

    _view() { return new DataView(this.memory.buffer); }

    // A path under a directory, normalized ('.', '..', repeated and trailing
    // slashes): '/' + '.' is '/', '/sd' + 'x/' is '/sd/x'.
    _full(base, path) {
        const out = [];
        for (const part of `${base}/${path}`.split('/')) {
            if (!part || part === '.') continue;
            if (part === '..') out.pop(); else out.push(part);
        }
        return '/' + out.join('/');
    }

    // Why a path that doesn't exist can't be made: a folder on the way is a file (ENOTDIR) or
    // isn't there (ENOENT); 0 if its folder is there.  As WASI answers (review finding R49:
    // the folders were made, and a file treated as one).
    _parentError(fullPath) {
        const parts = fullPath.split('/').filter(Boolean);
        for (let i = 1; i < parts.length; i++) {
            const dir = '/' + parts.slice(0, i).join('/');
            if (this.files.has(dir)) return ERRNO.NOTDIR;
            if (!this.dirs.has(dir)) return ERRNO.NOENT;
        }
        return ERRNO.SUCCESS;
    }

    // A directory's entries: [{name, type}] (WASI file types: 3 directory, 4 file).
    _children(dir) {
        const prefix = dir === '/' ? '/' : dir + '/';
        const direct = (p) => p.startsWith(prefix) && p !== dir && !p.slice(prefix.length).includes('/');
        return [...[...this.dirs].filter(direct).map((d) => ({ name: d.slice(prefix.length), type: 3 })),
            ...[...this.files.keys()].filter(direct).map((f) => ({ name: f.slice(prefix.length), type: 4 }))]
            .sort((a, b) => (a.name < b.name ? -1 : 1));
    }
    _u8() { return new Uint8Array(this.memory.buffer); }

    _readString(ptr, len) {
        return this._decoder.decode(new Uint8Array(this.memory.buffer, ptr, len));
    }

    _readIovecs(iovs, iovs_len) {
        const view = this._view();
        const result = [];
        for (let i = 0; i < iovs_len; i++) {
            const buf = view.getUint32(iovs + i * 8, true);
            const len = view.getUint32(iovs + i * 8 + 4, true);
            result.push({ buf, len });
        }
        return result;
    }

    _gatherIovecs(iovs, iovs_len) {
        const iovecs = this._readIovecs(iovs, iovs_len);
        let total = 0;
        for (const iov of iovecs) total += iov.len;
        const data = new Uint8Array(total);
        let off = 0;
        for (const iov of iovecs) {
            data.set(new Uint8Array(this.memory.buffer, iov.buf, iov.len), off);
            off += iov.len;
        }
        return data;
    }

    getImports() {
        const self = this;
        return {
            wasi_snapshot_preview1: {
                fd_write(fd, iovs, iovs_len, nwritten) {
                    const data = self._gatherIovecs(iovs, iovs_len);

                    if (fd === 1) {
                        const text = self._decoder.decode(data);
                        if (self.onStdout) self.onStdout(text);
                        self._view().setUint32(nwritten, data.length, true);
                        return ERRNO.SUCCESS;
                    }
                    if (fd === 2) {
                        const text = self._decoder.decode(data);
                        if (self.onStderr) self.onStderr(text);
                        else console.error(text);
                        self._view().setUint32(nwritten, data.length, true);
                        return ERRNO.SUCCESS;
                    }

                    const entry = self.fds.get(fd);
                    if (!entry || entry.type !== 'file') return ERRNO.BADF;

                    // Write to in-memory file (opened to append: at its end, whatever the offset)
                    const existing = self.files.get(entry.path) || new Uint8Array(0);
                    const offset = entry.append ? existing.length : (entry.offset || 0);
                    const needed = offset + data.length;
                    let buf = existing;
                    if (needed > existing.length) {
                        buf = new Uint8Array(needed);
                        buf.set(existing);
                    }
                    buf.set(data, offset);
                    self.files.set(entry.path, buf);
                    entry.offset = needed;
                    entry.dirty = true;

                    // Intercept /hal/ writes → notify hardware listeners
                    if (entry.path.startsWith('/hal/') && self.onHardwareWrite) {
                        self.onHardwareWrite(entry.path, buf);
                    }

                    self._view().setUint32(nwritten, data.length, true);
                    return ERRNO.SUCCESS;
                },

                fd_read(fd, iovs, iovs_len, nread) {
                    if (fd === 0) {
                        // stdin — return EOF
                        self._view().setUint32(nread, 0, true);
                        return ERRNO.SUCCESS;
                    }

                    const entry = self.fds.get(fd);
                    if (!entry || entry.type !== 'file') return ERRNO.BADF;

                    // Intercept /hal/ reads → let JS provide fresh data
                    if (entry.path.startsWith('/hal/') && self.onHardwareRead) {
                        const fresh = self.onHardwareRead(entry.path, entry.offset || 0);
                        if (fresh) {
                            self.files.set(entry.path, new Uint8Array(fresh));
                        }
                    }

                    const fileData = self.files.get(entry.path);
                    if (!fileData) {
                        self._view().setUint32(nread, 0, true);
                        return ERRNO.SUCCESS;
                    }

                    const iovecs = self._readIovecs(iovs, iovs_len);
                    let totalRead = 0;
                    const offset = entry.offset || 0;

                    for (const iov of iovecs) {
                        const remaining = fileData.length - (offset + totalRead);
                        if (remaining <= 0) break;
                        const toRead = Math.min(iov.len, remaining);
                        new Uint8Array(self.memory.buffer, iov.buf, toRead)
                            .set(fileData.subarray(offset + totalRead, offset + totalRead + toRead));
                        totalRead += toRead;
                    }

                    entry.offset = offset + totalRead;
                    self._view().setUint32(nread, totalRead, true);
                    return ERRNO.SUCCESS;
                },

                fd_close(fd) {
                    if (fd <= 3) return ERRNO.SUCCESS;
                    const entry = self.fds.get(fd);
                    if (!entry) return ERRNO.BADF;      // (it answered 0: R49)
                    if (entry && entry.type === 'file') {
                        // Persist to IndexedDB if applicable
                        if (self.idb && self.idb.shouldPersist(entry.path)) {
                            const data = self.files.get(entry.path);
                            if (data) self.idb.save(entry.path, data);
                        }
                        // Notify file-changed listeners (auto-reload)
                        if (entry.dirty && self.onFileChanged) {
                            self.onFileChanged(entry.path);
                        }
                    }
                    self.fds.delete(fd);
                    return ERRNO.SUCCESS;
                },

                fd_sync() { return ERRNO.SUCCESS; },

                fd_seek(fd, ...args) {
                    // WASI fd_seek signature: (fd: i32, offset: i64, whence: i32, newoffset: i32)
                    // With BigInt integration (modern runtimes): offset is a single BigInt
                    //   → args = [BigInt, whence, newoffset]
                    // Without BigInt (legacy): offset is split into two i32s
                    //   → args = [offset_lo, offset_hi, whence, newoffset]
                    let offset, whence, newoffset;
                    if (typeof args[0] === 'bigint') {
                        offset = Number(args[0]);
                        whence = args[1];
                        newoffset = args[2];
                    } else {
                        offset = args[0] + (args[1] * 0x100000000);
                        whence = args[2];
                        newoffset = args[3];
                    }

                    const entry = self.fds.get(fd);
                    if (!entry) return ERRNO.BADF;

                    const fileData = self.files.get(entry.path);
                    const size = fileData ? fileData.length : 0;

                    let to;
                    switch (whence) {
                        case 0: to = offset; break;                         // SET
                        case 1: to = (entry.offset || 0) + offset; break;   // CUR
                        case 2: to = size + offset; break;                  // END
                        default: return ERRNO.INVAL;
                    }
                    // Before the start: EINVAL, the offset unchanged (R49: it was set, and read
                    // back as 18446744073709551611; a write there threw).
                    if (to < 0) return ERRNO.INVAL;
                    entry.offset = to;

                    const view = self._view();
                    view.setBigUint64(newoffset, BigInt(entry.offset || 0), true);
                    return ERRNO.SUCCESS;
                },

                fd_fdstat_get(fd, stat) {
                    const view = self._view();
                    const entry = self.fds.get(fd);
                    if (fd > 2 && !entry) return ERRNO.BADF;     // (it answered as for a file: R49)
                    const filetype = (entry && entry.type === 'dir') ? 3 : 4;
                    view.setUint8(stat, filetype);
                    view.setUint16(stat + 2, 0, true); // flags
                    view.setBigUint64(stat + 8, 0xFFFFFFFFFFFFFFFFn, true); // rights_base
                    view.setBigUint64(stat + 16, 0xFFFFFFFFFFFFFFFFn, true); // rights_inheriting
                    return ERRNO.SUCCESS;
                },

                // The C library sets a file's flags (append, non-blocking) when
                // it opens it with stdio (fopen: port/port_step.c's
                // boot_out.txt).  Nothing here depends on them: accept them.
                fd_fdstat_set_flags(fd, flags) {
                    if (fd > 2 && !self.fds.get(fd)) return ERRNO.BADF;
                    return ERRNO.SUCCESS;
                },

                fd_prestat_get(fd, buf) {
                    if (fd !== 3) return ERRNO.BADF;
                    const view = self._view();
                    view.setUint8(buf, 0); // preopen type = dir
                    view.setUint32(buf + 4, 1, true); // name length "/"
                    return ERRNO.SUCCESS;
                },

                fd_prestat_dir_name(fd, path, path_len) {
                    if (fd !== 3) return ERRNO.BADF;
                    new Uint8Array(self.memory.buffer, path, 1).set([0x2F]); // "/"
                    return ERRNO.SUCCESS;
                },

                path_open(dirfd, dirflags, path_ptr, path_len, oflags, rights_base, rights_inheriting, fdflags, fd_ptr) {
                    const path = self._readString(path_ptr, path_len);
                    const dirEntry = self.fds.get(dirfd);
                    if (!dirEntry) return ERRNO.BADF;

                    const fullPath = self._full(dirEntry.path, path);
                    const create = oflags & O_CREAT, trunc = oflags & O_TRUNC;
                    const isDir = self.dirs.has(fullPath), isFile = self.files.has(fullPath);

                    // What WASI refuses (review finding R49): O_EXCL on what exists, O_DIRECTORY
                    // on a file, a path through a file or into a folder that isn't there.
                    if ((oflags & O_EXCL) && create && (isDir || isFile)) return ERRNO.EXIST;
                    if ((oflags & O_DIRECTORY) && isFile) return ERRNO.NOTDIR;

                    // Check if it's a directory
                    if (isDir) {
                        const fd = self.nextFd++;
                        self.fds.set(fd, { type: 'dir', path: fullPath });
                        self._view().setUint32(fd_ptr, fd, true);
                        return ERRNO.SUCCESS;
                    }

                    if (!isFile) {
                        const why = self._parentError(fullPath);
                        if (why) return why;
                        if (!create || (oflags & O_DIRECTORY)) return ERRNO.NOENT;
                        self.files.set(fullPath, new Uint8Array(0));
                    }

                    if (trunc) {
                        self.files.set(fullPath, new Uint8Array(0));
                    }

                    const fd = self.nextFd++;
                    self.fds.set(fd, { type: 'file', path: fullPath, offset: 0, append: Boolean(fdflags & FDFLAG_APPEND) });
                    self._view().setUint32(fd_ptr, fd, true);
                    return ERRNO.SUCCESS;
                },

                path_filestat_get(dirfd, flags, path_ptr, path_len, buf) {
                    const path = self._readString(path_ptr, path_len);
                    const dirEntry = self.fds.get(dirfd);
                    if (!dirEntry) return ERRNO.BADF;
                    const fullPath = self._full(dirEntry.path, path);

                    // WASI filestat layout (64 bytes):
                    //   0: u64 dev, 8: u64 ino, 16: u8 filetype,
                    //   24: u64 nlink, 32: u64 size,
                    //   40: u64 atim, 48: u64 mtim, 56: u64 ctim
                    const view = self._view();
                    // Zero the whole struct
                    for (let i = 0; i < 64; i++) view.setUint8(buf + i, 0);

                    if (self.dirs.has(fullPath)) {
                        view.setUint8(buf + 16, 3); // filetype = DIRECTORY
                        view.setBigUint64(buf + 24, 1n, true); // nlink
                        return ERRNO.SUCCESS;
                    }
                    const data = self.files.get(fullPath);
                    if (!data) return ERRNO.NOENT;
                    view.setUint8(buf + 16, 4); // filetype = REGULAR_FILE
                    view.setBigUint64(buf + 24, 1n, true); // nlink
                    view.setBigUint64(buf + 32, BigInt(data.length), true); // size
                    return ERRNO.SUCCESS;
                },

                path_create_directory(dirfd, path_ptr, path_len) {
                    const path = self._readString(path_ptr, path_len);
                    const dirEntry = self.fds.get(dirfd);
                    if (!dirEntry) return ERRNO.BADF;
                    const fullPath = self._full(dirEntry.path, path);
                    // Over what exists: EEXIST; in a folder that isn't there, or through a file:
                    // ENOENT, ENOTDIR (R49: it was made over anything).
                    if (self.dirs.has(fullPath) || self.files.has(fullPath)) return ERRNO.EXIST;
                    const why = self._parentError(fullPath);
                    if (why) return why;
                    self.dirs.add(fullPath);
                    return ERRNO.SUCCESS;
                },

                clock_time_get(id, precision, time_ptr) {
                    const ns = BigInt(Math.floor(performance.now() * 1e6));
                    self._view().setBigUint64(time_ptr, ns, true);
                    return ERRNO.SUCCESS;
                },

                environ_sizes_get(count, size) {
                    const view = self._view();
                    view.setUint32(count, 0, true);
                    view.setUint32(size, 0, true);
                    return ERRNO.SUCCESS;
                },
                environ_get() { return ERRNO.SUCCESS; },

                args_sizes_get(argc, argv_buf_size) {
                    const view = self._view();
                    view.setUint32(argc, self.args.length, true);
                    let totalSize = 0;
                    for (const arg of self.args) totalSize += new TextEncoder().encode(arg).length + 1;
                    view.setUint32(argv_buf_size, totalSize, true);
                    return ERRNO.SUCCESS;
                },

                args_get(argv, argv_buf) {
                    const view = self._view();
                    const u8 = self._u8();
                    let bufOffset = argv_buf;
                    for (let i = 0; i < self.args.length; i++) {
                        view.setUint32(argv + i * 4, bufOffset, true);
                        const encoded = new TextEncoder().encode(self.args[i]);
                        u8.set(encoded, bufOffset);
                        u8[bufOffset + encoded.length] = 0;
                        bufOffset += encoded.length + 1;
                    }
                    return ERRNO.SUCCESS;
                },

                proc_exit(code) {
                    throw new WasiMemfsExit(code);
                },

                random_get(buf, len) {
                    crypto.getRandomValues(new Uint8Array(self.memory.buffer, buf, len));
                    return ERRNO.SUCCESS;
                },

                sched_yield() { return ERRNO.SUCCESS; },
                // What wasi-libc's nanosleep() and usleep() call: microcontroller.delay_us() and the
                // drivers' microsecond delays (mp_hal_delay_us).  A clock subscription is waited out
                // here, as a board's delay_us waits (it holds this thread: the worker's, or in the
                // page mode the page's), then reported.  It used to return at once, with no event.
                poll_oneoff(in_ptr, out_ptr, nsubscriptions, nevents_ptr) {
                    let view = self._view();
                    let first = -1, until = Infinity;
                    for (let i = 0; i < nsubscriptions; i++) {
                        const sub = in_ptr + i * 48;
                        if (view.getUint8(sub + 8) !== 0) continue;            // only clocks
                        const timeoutMs = Number(view.getBigUint64(sub + 24, true)) / 1e6;
                        const absolute = (view.getUint16(sub + 40, true) & 1) !== 0;
                        const end = absolute ? timeoutMs : performance.now() + timeoutMs;
                        if (end < until) { until = end; first = i; }
                    }
                    if (first < 0) {
                        view.setUint32(nevents_ptr, 0, true);
                        return ERRNO.NOSYS;
                    }
                    while (performance.now() < until) { /* wait */ }
                    view = self._view();
                    view.setBigUint64(out_ptr, view.getBigUint64(in_ptr + first * 48, true), true);   // userdata
                    view.setUint16(out_ptr + 8, 0, true);                      // no error
                    view.setUint8(out_ptr + 10, 0);                            // a clock event
                    view.setUint32(nevents_ptr, 1, true);
                    return ERRNO.SUCCESS;
                },
                // os.rmdir(): an empty directory only.
                path_remove_directory(dirfd, path_ptr, path_len) {
                    const dirEntry = self.fds.get(dirfd);
                    if (!dirEntry) return ERRNO.BADF;
                    const fullPath = self._full(dirEntry.path, self._readString(path_ptr, path_len));
                    if (!self.dirs.has(fullPath) || fullPath === '/') return ERRNO.NOENT;
                    const prefix = fullPath + '/';
                    for (const p of [...self.files.keys(), ...self.dirs]) if (p.startsWith(prefix)) return ERRNO.NOTEMPTY;
                    self.dirs.delete(fullPath);
                    return ERRNO.SUCCESS;
                },
                // os.rename(): a file (replacing one already there, as POSIX does) or a
                // directory with everything in it.
                path_rename(oldfd, old_ptr, old_len, newfd, new_ptr, new_len) {
                    const a = self.fds.get(oldfd), b = self.fds.get(newfd);
                    if (!a || !b) return ERRNO.BADF;
                    const from = self._full(a.path, self._readString(old_ptr, old_len));
                    const to = self._full(b.path, self._readString(new_ptr, new_len));
                    const persist = (p, data) => { if (self.idb && self.idb.shouldPersist(p)) self.idb.save(p, data); };
                    const unpersist = (p) => { if (self.idb && self.idb.shouldPersist(p)) self.idb.remove(p); };
                    if (self.files.has(from)) {
                        if (self.dirs.has(to)) return ERRNO.ISDIR;
                        const f = self.files.get(from);
                        self.files.delete(from); unpersist(from);
                        self.files.set(to, f); persist(to, f);
                        return ERRNO.SUCCESS;
                    }
                    if (self.dirs.has(from) && from !== '/') {
                        if (self.files.has(to) || self.dirs.has(to)) return ERRNO.EXIST;
                        const fp = from + '/';
                        for (const d of [...self.dirs]) if (d === from || d.startsWith(fp)) { self.dirs.delete(d); self.dirs.add(to + d.slice(from.length)); }
                        for (const [p, f] of [...self.files]) if (p.startsWith(fp)) {
                            self.files.delete(p); unpersist(p);
                            const q = to + p.slice(from.length); self.files.set(q, f); persist(q, f);
                        }
                        return ERRNO.SUCCESS;
                    }
                    return ERRNO.NOENT;
                },
                path_unlink_file(dirfd, path_ptr, path_len) {
                    const path = self._readString(path_ptr, path_len);
                    const dirEntry = self.fds.get(dirfd);
                    if (!dirEntry) return ERRNO.BADF;
                    const fullPath = self._full(dirEntry.path, path);
                    if (!self.files.has(fullPath)) return ERRNO.NOENT;
                    self.files.delete(fullPath);
                    if (self.idb && self.idb.shouldPersist(fullPath)) {
                        self.idb.remove(fullPath);
                    }
                    return ERRNO.SUCCESS;
                },
                // os.listdir(): dirents (d_next, d_ino, d_namlen, d_type, name) from
                // the cookie on, the last one cut short if the buffer fills.
                fd_readdir(fd, buf, buf_len, cookie, bufused_ptr) {
                    const entry = self.fds.get(fd);
                    if (!entry) return ERRNO.BADF;
                    if (entry.type !== 'dir') return 54;            // NOTDIR
                    const names = self._children(entry.path);
                    const mem = new Uint8Array(self.memory.buffer);
                    const enc = new TextEncoder();
                    let off = 0;
                    for (let i = Number(cookie); i < names.length && off < buf_len; i++) {
                        const name = enc.encode(names[i].name);
                        const rec = new Uint8Array(24 + name.length);
                        const dv = new DataView(rec.buffer);
                        dv.setBigUint64(0, BigInt(i + 1), true);
                        dv.setBigUint64(8, BigInt(i + 1), true);
                        dv.setUint32(16, name.length, true);
                        dv.setUint8(20, names[i].type);
                        rec.set(name, 24);
                        const n = Math.min(rec.length, buf_len - off);
                        mem.set(rec.subarray(0, n), buf + off);
                        off += n;
                    }
                    self._view().setUint32(bufused_ptr, off, true);
                    return ERRNO.SUCCESS;
                },
                fd_filestat_get(fd, buf) {
                    const entry = self.fds.get(fd);
                    if (!entry) return ERRNO.BADF;
                    const view = self._view();
                    for (let i = 0; i < 64; i++) view.setUint8(buf + i, 0);
                    if (entry.type === 'dir') {
                        view.setUint8(buf + 16, 3);
                    } else {
                        const data = self.files.get(entry.path);
                        view.setUint8(buf + 16, 4);
                        view.setBigUint64(buf + 32, BigInt(data ? data.length : 0), true);
                    }
                    view.setBigUint64(buf + 24, 1n, true);
                    return ERRNO.SUCCESS;
                },
                fd_filestat_set_size(fd, size) {
                    const entry = self.fds.get(fd);
                    if (!entry || entry.type !== 'file') return ERRNO.BADF;
                    const newSize = Number(size);
                    const existing = self.files.get(entry.path) || new Uint8Array(0);
                    if (newSize === 0) {
                        self.files.set(entry.path, new Uint8Array(0));
                    } else if (newSize < existing.length) {
                        self.files.set(entry.path, existing.slice(0, newSize));
                    } else if (newSize > existing.length) {
                        const buf = new Uint8Array(newSize);
                        buf.set(existing);
                        self.files.set(entry.path, buf);
                    }
                    return ERRNO.SUCCESS;
                },
            }
        };
    }
}

export class WasiMemfsExit extends Error {
    constructor(code) {
        super(`WASI exit: ${code}`);
        this.code = code;
    }
}

/**
 * IdbBackend — IndexedDB persistence for WasiMemfs.
 *
 * Provides a persistent CIRCUITPY drive backed by IndexedDB.
 * Files under the persist prefix (default "/CIRCUITPY/") are
 * saved to IndexedDB on fd_close and restored on load().
 *
 * No CORS headers required. Works everywhere IndexedDB works.
 *
 * Usage:
 *   const idb = new IdbBackend();
 *   await idb.load(wasiMemfs);   // restore files from IDB
 *   // ... later, on fd_close:
 *   idb.save(path, data);        // persist to IDB
 */
export class IdbBackend {
    constructor(options = {}) {
        this.dbName = options.dbName || 'circuitpython-fs';
        this.storeName = options.storeName || 'files';
        this.prefix = options.prefix || '/CIRCUITPY/';
        this._db = null;
        /** @type {Map<string, number>} path → mtime (ms since epoch) */
        this.mtimes = new Map();
    }

    /** Open (or create) the IndexedDB database. */
    async open() {
        if (this._db) return this._db;
        return new Promise((resolve, reject) => {
            const req = indexedDB.open(this.dbName, 1);
            req.onupgradeneeded = () => {
                req.result.createObjectStore(this.storeName);
            };
            req.onsuccess = () => {
                this._db = req.result;
                resolve(this._db);
            };
            req.onerror = () => reject(req.error);
        });
    }

    /** Load all persisted files into a WasiMemfs instance. */
    async load(memfs) {
        const db = await this.open();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(this.storeName, 'readonly');
            const store = tx.objectStore(this.storeName);
            const req = store.openCursor();
            let count = 0;

            req.onsuccess = () => {
                const cursor = req.result;
                if (cursor) {
                    const path = cursor.key;
                    const value = cursor.value;
                    // Handle both legacy (raw ArrayBuffer) and new ({ data, mtime }) formats
                    if (value instanceof ArrayBuffer) {
                        memfs.writeFile(path, new Uint8Array(value));
                    } else {
                        memfs.writeFile(path, new Uint8Array(value.data));
                        if (value.mtime) {
                            this.mtimes.set(path, value.mtime);
                        }
                    }
                    count++;
                    cursor.continue();
                } else {
                    resolve(count);
                }
            };
            req.onerror = () => reject(req.error);
        });
    }

    /** Check if a path should be persisted. */
    shouldPersist(path) {
        return path.startsWith(this.prefix);
    }

    /** Save a single file to IndexedDB (with mtime metadata). */
    save(path, data) {
        if (!this._db) return;
        const tx = this._db.transaction(this.storeName, 'readwrite');
        const store = tx.objectStore(this.storeName);
        // Store as { data: ArrayBuffer, mtime: number } for metadata support.
        // Legacy entries are raw ArrayBuffer — handled in load().
        store.put({
            data: data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
            mtime: Date.now(),
        }, path);
    }

    /** Delete a file from IndexedDB. */
    remove(path) {
        if (!this._db) return;
        const tx = this._db.transaction(this.storeName, 'readwrite');
        tx.objectStore(this.storeName).delete(path);
    }

    /** List all persisted file paths. */
    async list() {
        const db = await this.open();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(this.storeName, 'readonly');
            const req = tx.objectStore(this.storeName).getAllKeys();
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
    }

    /** Clear all persisted files. */
    async clear() {
        const db = await this.open();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(this.storeName, 'readwrite');
            const req = tx.objectStore(this.storeName).clear();
            req.onsuccess = () => resolve();
            req.onerror = () => reject(req.error);
        });
    }
}

/**
 * seedDrive — Ensure the CIRCUITPY drive has minimum required structure.
 *
 * On a real board, the drive ships with boot_out.txt and an empty lib/.
 * This seeds the same structure if files don't already exist.
 *
 * Call after loading from the persistence backend but before cp_init().
 */
const DEFAULT_CODE_PY = `\
# CircuitPython Browser Board — Sensor Demo
# Use the Sensors panel (bottom-left) to feed values into the board.
# Switch to "Patterns" tab for automatic waveforms!

import time
import board
import analogio
import neopixel_write
import digitalio
from rainbowio import colorwheel

# Read analog sensor on A0
sensor = analogio.AnalogIn(board.A0)

# Set up NeoPixel output
np_pin = digitalio.DigitalInOut(board.NEOPIXEL)
np_pin.direction = digitalio.Direction.OUTPUT

NUM_PIXELS = 10
buf = bytearray(NUM_PIXELS * 3)

hue_offset = 0
while True:
    # Read the sensor (drag the A0 slider or run a pattern!)
    val = sensor.value  # 0-65535

    # Map sensor to brightness (0.0 - 1.0)
    brightness = val / 65535

    # Paint a rainbow across the NeoPixels, scaled by sensor brightness
    for i in range(NUM_PIXELS):
        color = colorwheel((hue_offset + i * 25) & 255)
        buf[i * 3]     = int(((color >> 8) & 0xFF) * brightness)  # G
        buf[i * 3 + 1] = int(((color >> 16) & 0xFF) * brightness) # R
        buf[i * 3 + 2] = int((color & 0xFF) * brightness)         # B
    neopixel_write.neopixel_write(np_pin, buf)

    hue_offset = (hue_offset + 1) & 255
    time.sleep(0.02)
`;

export function seedDrive(memfs, options = {}) {
    const prefix = '/CIRCUITPY';

    memfs.dirs.add(prefix);
    memfs.dirs.add(prefix + '/lib');

    if (options.bootPy != null && !memfs.readFile(prefix + '/boot.py')) {
        memfs.writeFile(prefix + '/boot.py', options.bootPy);
    }
    // Seed code.py: use provided content, or fall back to default welcome.
    if (!memfs.readFile(prefix + '/code.py')) {
        const content = options.codePy != null ? options.codePy : DEFAULT_CODE_PY;
        memfs.writeFile(prefix + '/code.py', content);
    }
    if (options.settingsToml != null && !memfs.readFile(prefix + '/settings.toml')) {
        memfs.writeFile(prefix + '/settings.toml', options.settingsToml);
    }
    if (!memfs.readFile(prefix + '/boot_out.txt')) {
        memfs.writeFile(prefix + '/boot_out.txt',
            'CircuitPython WASM\nBoard ID: wasm-browser\n');
    }
}
