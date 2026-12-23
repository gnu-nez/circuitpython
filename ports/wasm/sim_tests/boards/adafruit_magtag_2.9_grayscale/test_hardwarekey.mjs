// hardwarekey and cryptography on the simulated MagTag (new in CircuitPython 11 on the ESP32-S2), through MCP's
// set_hardware_key (Simulator.setHardwareKey): the six eFuse key blocks blank on a new chip; an HMAC_UP key burned
// and used by hmac (checked against Node's HMAC); a Digital Signature key burned with ds_params made as Espressif's
// configure_ds.py makes them, signing (checked with Node's RSA verify) and decrypting (Node's PKCS#1 v1.5
// encryption); a burned block refusing a second burn; P-256 ECDSA verification of Node's signature over a digest
// (ec verifies prehashed SHA-256 only, as on the board).
//   node sim_tests/boards/adafruit_magtag_2.9_grayscale/test_hardwarekey.mjs     (from ports/wasm, after building the MagTag)
import crypto from 'node:crypto';
import { tempDir } from '../../tmpdir.mjs';      // (its temporary folders removed when it exits)
import { Simulator } from '../../../mcp/simulator.mjs';

let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };
const drive = await tempDir('magtag-hardwarekey-');
const sim = new Simulator({ board: 'adafruit_magtag_2.9_grayscale', drive });
await sim.start();

async function run(lines) {
    await sim.writeDriveFile('t.py', lines.join('\n'));
    sim.readConsole();
    sim.runFile('/t.py');
    await sim.waitFor({ timeoutMs: 30000, minMs: 50, until: () => sim.state().phase !== 'code' });
    return sim.readConsole();
}

// ds_params (esp_ds_data_t) for an RSA key and an eFuse key, as esp_secure_cert_mgr's configure_ds.py makes them.
function dsParams(privateKey, efuseKey) {
    const jwk = privateKey.export({ format: 'jwk' });
    const big = (b64) => BigInt('0x' + Buffer.from(b64, 'base64url').toString('hex'));
    const Y = big(jwk.d), M = big(jwk.n), bits = privateKey.asymmetricKeyDetails.modulusLength;
    const le = (n, len = 512) => { const b = Buffer.alloc(len); for (let i = 0; i < len; i++) { b[i] = Number(n & 0xffn); n >>= 8n; } return b; };
    const rinv = (1n << BigInt(bits * 2)) % M;
    let inv = 1n;                                          // M^-1 mod 2^32 (M odd), by Newton's iteration
    for (let i = 0; i < 6; i++) inv = (inv * (2n - M * inv)) & 0xffffffffn;
    const mprime = (-inv) & 0xffffffffn, length = bits / 32 - 1;
    const ml = Buffer.alloc(8); ml.writeUInt32LE(Number(mprime), 0); ml.writeUInt32LE(length, 4);
    const iv = crypto.randomBytes(16);
    const aesKey = crypto.createHmac('sha256', efuseKey).update(Buffer.alloc(32, 0xff)).digest();
    const md = crypto.createHash('sha256').update(Buffer.concat([le(Y), le(M), le(rinv), ml, iv])).digest();
    const p = Buffer.concat([le(Y), le(M), le(rinv), md, ml, Buffer.alloc(8, 0x08)]);
    const c = crypto.createCipheriv('aes-256-cbc', aesKey, iv).setAutoPadding(false);
    const head = Buffer.alloc(4); head.writeUInt32LE(length, 0);
    return Buffer.concat([head, iv, c.update(p), c.final()]);
}

// A new chip: six blank blocks.
let out = await run([
    'import board, hardwarekey, hmac',
    'from cryptography.hazmat.primitives.asymmetric import rsa',
    'print("purposes", [getattr(board, "EFUSE_KEY%d" % i).purpose is hardwarekey.Purpose.UNUSED for i in range(6)])',
    'try:',
    '    hmac.new(board.EFUSE_KEY0, b"x", "sha256")',
    'except ValueError as e:',
    '    print("hmac:", e)',
    'try:',
    '    rsa.load_digital_signature_key(board.EFUSE_KEY1, bytes(1604))',
    'except ValueError as e:',
    '    print("ds:", e)',
]);
check(/purposes \[True, True, True, True, True, True\]/.test(out) && /hmac: key does not have the expected HMAC_UP purpose/.test(out) && /ds: /.test(out),
    `a new chip's six eFuse key blocks are blank: ${out.replace(/\s+/g, ' ').trim().slice(0, 220)}`);

// An HMAC key.
const hmacKey = crypto.randomBytes(32);
await sim.setHardwareKey(0, 'hmac', hmacKey.toString('hex'));
out = await run([
    'import board, hardwarekey, hmac',
    'k = board.EFUSE_KEY0',
    'print("hmac key", k.purpose is hardwarekey.Purpose.HMAC_UP, k.exportable)',
    'print("mac", hmac.new(k, b"the message", "sha256").hexdigest())',
]);
const want = crypto.createHmac('sha256', hmacKey).update('the message').digest('hex');
check(out.includes('hmac key True False') && out.includes(`mac ${want}`), `an HMAC_UP key burned into BLOCK_KEY0 (read-protected): hmac.new(board.EFUSE_KEY0, ...) = Node's HMAC-SHA256 (${want.slice(0, 16)}...)`);
let again = '';
try { await sim.setHardwareKey(0, 'hmac', hmacKey.toString('hex')); } catch (e) { again = e.message; }
check(/already burned/.test(again), `a burned block can't be burned again: "${again}"`);

// A Digital Signature key, not read-protected.
const dsKey = crypto.randomBytes(32);
const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
await sim.setHardwareKey(1, 'ds', dsKey.toString('hex'), { readProtect: false });
await sim.writeDriveFile('ds.bin', dsParams(privateKey, dsKey));
const secret = crypto.publicEncrypt({ key: publicKey, padding: crypto.constants.RSA_PKCS1_PADDING }, Buffer.from('a secret'));
await sim.writeDriveFile('ct.bin', secret);
out = await run([
    'import board, hardwarekey',
    'from cryptography.hazmat.primitives import hashes',
    'from cryptography.hazmat.primitives.asymmetric import padding, rsa',
    'k = board.EFUSE_KEY1',
    'print("ds key", k.purpose is hardwarekey.Purpose.HMAC_DOWN_DIGITAL_SIGNATURE, k.exportable)',
    'params = open("/ds.bin", "rb").read()',
    'key = rsa.load_digital_signature_key(k, params)',
    'print("size", key.key_size)',
    'print("sig", key.sign(b"signed here", padding.PKCS1v15, hashes.SHA256).hex())',
    'try:',
    '    key.decrypt(b"x" * 256, padding.PKCS1v15)',
    'except ValueError as e:',
    '    print("committed:", str(e)[:40])',
    'key = rsa.load_digital_signature_key(k, params)',
    'print("plain", key.decrypt(open("/ct.bin", "rb").read(), padding.PKCS1v15))',
    'bad = bytearray(params)',
    'bad[100] ^= 1',
    'try:',
    '    rsa.load_digital_signature_key(k, bad).sign(b"x", padding.PKCS1v15, hashes.SHA256)',
    'except RuntimeError as e:',
    '    print("tampered: RuntimeError")',
]);
const sig = (out.match(/sig ([0-9a-f]+)/) || [])[1] || '';
const verified = sig.length === 512 && crypto.verify('sha256', Buffer.from('signed here'), publicKey, Buffer.from(sig, 'hex'));
check(out.includes('ds key True True') && out.includes('size 2048') && verified,
    `a Digital Signature key in BLOCK_KEY1 with ds_params as configure_ds.py makes them: a 2048-bit PKCS#1 v1.5 SHA-256 signature Node verifies (${verified})`);
check(/committed: This key already committed to a differen/.test(out) && out.includes("plain b'a secret'"),
    `a key commits to its first algorithm; a fresh one decrypts Node's PKCS#1 v1.5 ciphertext: ${(out.match(/committed.*|plain .*/g) || ['?']).join(' / ')}`);
check(out.includes('tampered: RuntimeError'), 'ds_params changed by one bit: the peripheral\'s digest check refuses it (RuntimeError)');

// P-256 ECDSA verification.
const ec = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
const point = ec.publicKey.export({ format: 'jwk' });
const raw = Buffer.concat([Buffer.from([4]), Buffer.from(point.x, 'base64url'), Buffer.from(point.y, 'base64url')]);
const ecSig = crypto.sign('sha256', Buffer.from('verified here'), ec.privateKey);
out = await run([
    'from cryptography.hazmat.primitives import hashes',
    'from cryptography.hazmat.primitives.asymmetric import ec',
    'from cryptography.exceptions import InvalidSignature',
    `pub = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), bytes.fromhex("${raw.toString('hex')}"))`,
    `sig = bytes.fromhex("${ecSig.toString('hex')}")`,
    'import hashlib',
    'from cryptography.hazmat.primitives.asymmetric import utils',
    'digest = lambda m: hashlib.new("sha256", m).digest()',
    'pub.verify(sig, digest(b"verified here"), ec.ECDSA(utils.Prehashed(hashes.SHA256)))',
    'print("ecdsa ok")',
    'try:',
    '    pub.verify(sig, digest(b"something else"), ec.ECDSA(utils.Prehashed(hashes.SHA256)))',
    'except InvalidSignature:',
    '    print("ecdsa refused")',
]);
check(out.includes('ecdsa ok') && out.includes('ecdsa refused'), `P-256 ECDSA: Node's signature verifies, and not for another message: ${out.replace(/\s+/g, ' ').trim().slice(0, 160)}`);

sim.close();
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
