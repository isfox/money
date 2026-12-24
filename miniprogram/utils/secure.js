/* 加密备份工具：纯 JS 实现 SHA-256 / HMAC-SHA256 / PBKDF2 + HMAC-CTR 流加密（无第三方依赖） */
const FORMAT = 'qiandai-enc-v1';
const ITERATIONS = 10000;
const KDF_LEN = 64; // 32 字节加密密钥 + 32 字节校验密钥

/* ---------------- SHA-256 ---------------- */
const K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

function rotr(x, n) { return (x >>> n) | (x << (32 - n)); }

function sha256(msg) {
  const len = msg.length;
  const bitLen = len * 8;
  const paddedLen = Math.ceil((len + 9) / 64) * 64;
  const data = new Uint8Array(paddedLen);
  data.set(msg);
  data[len] = 0x80;
  const hi = Math.floor(bitLen / 0x100000000);
  const lo = bitLen >>> 0;
  const p = paddedLen - 8;
  data[p] = (hi >>> 24) & 255;
  data[p + 1] = (hi >>> 16) & 255;
  data[p + 2] = (hi >>> 8) & 255;
  data[p + 3] = hi & 255;
  data[p + 4] = (lo >>> 24) & 255;
  data[p + 5] = (lo >>> 16) & 255;
  data[p + 6] = (lo >>> 8) & 255;
  data[p + 7] = lo & 255;

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i++) {
      const j = off + i * 4;
      w[i] = ((data[j] << 24) | (data[j + 1] << 16) | (data[j + 2] << 8) | data[j + 3]) >>> 0;
    }
    for (let i = 16; i < 64; i++) {
      const s0 = (rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)) >>> 0;
      const s1 = (rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10)) >>> 0;
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) >>> 0;
      const ch = ((e & f) ^ (~e & g)) >>> 0;
      const t1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) >>> 0;
      const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const hs = [h0, h1, h2, h3, h4, h5, h6, h7];
  for (let i = 0; i < 8; i++) {
    out[i * 4] = (hs[i] >>> 24) & 255;
    out[i * 4 + 1] = (hs[i] >>> 16) & 255;
    out[i * 4 + 2] = (hs[i] >>> 8) & 255;
    out[i * 4 + 3] = hs[i] & 255;
  }
  return out;
}

/* ---------------- HMAC-SHA256 ---------------- */
function hmacSha256(key, msg) {
  let k = key.length > 64 ? sha256(key) : key;
  const inner = new Uint8Array(64 + msg.length);
  const outer = new Uint8Array(64 + 32);
  for (let i = 0; i < 64; i++) {
    const kb = i < k.length ? k[i] : 0;
    inner[i] = kb ^ 0x36;
    outer[i] = kb ^ 0x5c;
  }
  inner.set(msg, 64);
  const ih = sha256(inner);
  outer.set(ih, 64);
  return sha256(outer);
}

/* ---------------- PBKDF2-HMAC-SHA256 ---------------- */
function pbkdf2(password, salt, iterations, dkLen) {
  const hLen = 32;
  const blocks = Math.ceil(dkLen / hLen);
  const out = new Uint8Array(blocks * hLen);
  const saltBlock = new Uint8Array(salt.length + 4);
  saltBlock.set(salt);
  for (let i = 1; i <= blocks; i++) {
    saltBlock[salt.length] = (i >>> 24) & 255;
    saltBlock[salt.length + 1] = (i >>> 16) & 255;
    saltBlock[salt.length + 2] = (i >>> 8) & 255;
    saltBlock[salt.length + 3] = i & 255;
    let u = hmacSha256(password, saltBlock);
    const t = new Uint8Array(u);
    for (let j = 1; j < iterations; j++) {
      u = hmacSha256(password, u);
      for (let k = 0; k < hLen; k++) t[k] ^= u[k];
    }
    out.set(t, (i - 1) * hLen);
  }
  return out.length === dkLen ? out : out.slice(0, dkLen);
}

/* ---------------- 编码工具 ---------------- */
function utf8Encode(str) {
  const out = [];
  for (let i = 0; i < str.length; i++) {
    let code = str.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      const next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
        i++;
      }
    }
    if (code < 0x80) out.push(code);
    else if (code < 0x800) out.push(0xc0 | (code >> 6), 0x80 | (code & 63));
    else if (code < 0x10000) out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
    else out.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 63), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
  }
  return new Uint8Array(out);
}

function utf8Decode(bytes) {
  let out = '';
  let i = 0;
  while (i < bytes.length) {
    const b = bytes[i++];
    let code;
    if (b < 0x80) code = b;
    else if ((b & 0xe0) === 0xc0) {
      code = ((b & 31) << 6) | (bytes[i++] & 63);
    } else if ((b & 0xf0) === 0xe0) {
      code = ((b & 15) << 12) | ((bytes[i++] & 63) << 6) | (bytes[i++] & 63);
    } else {
      code = ((b & 7) << 18) | ((bytes[i++] & 63) << 12) | ((bytes[i++] & 63) << 6) | (bytes[i++] & 63);
    }
    if (code > 0xffff) {
      code -= 0x10000;
      out += String.fromCharCode(0xd800 + (code >> 10), 0xdc00 + (code & 1023));
    } else {
      out += String.fromCharCode(code);
    }
  }
  return out;
}

function bytesToHex(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
  return s;
}

function hexToBytes(hex) {
  if (typeof hex !== 'string' || hex.length % 2 !== 0 || /[^0-9a-f]/i.test(hex)) throw new Error('bad hex');
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function bytesToB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    s += B64[a >> 2];
    s += B64[((a & 3) << 4) | (b >> 4)];
    s += i + 1 < bytes.length ? B64[((b & 15) << 2) | (c >> 6)] : '=';
    s += i + 2 < bytes.length ? B64[c & 63] : '=';
  }
  return s;
}

const B64_MAP = {};
for (let i = 0; i < B64.length; i++) B64_MAP[B64[i]] = i;
function b64ToBytes(str) {
  if (typeof str !== 'string') throw new Error('bad base64');
  const clean = str.replace(/=+$/, '');
  const out = [];
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = B64_MAP[clean[i]];
    const c1 = B64_MAP[clean[i + 1]];
    const c2 = i + 2 < clean.length ? B64_MAP[clean[i + 2]] : 0;
    const c3 = i + 3 < clean.length ? B64_MAP[clean[i + 3]] : 0;
    if (c0 === undefined || c1 === undefined || c2 === undefined || c3 === undefined) throw new Error('bad base64');
    out.push((c0 << 2) | (c1 >> 4));
    if (i + 2 < clean.length) out.push(((c1 & 15) << 4) | (c2 >> 2));
    if (i + 3 < clean.length) out.push(((c2 & 3) << 6) | c3);
  }
  return new Uint8Array(out);
}

function concatBytes(a, b) {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

/* ---------------- 随机数 ---------------- */
let randCounter = 0;
function randomBytes(n) {
  const out = new Uint8Array(n);
  try {
    if (typeof crypto !== 'undefined' && crypto && typeof crypto.getRandomValues === 'function') {
      crypto.getRandomValues(out);
      return out;
    }
  } catch (e) { /* fallback below */ }
  // 小程序无 WebCrypto 时的兜底：混合 Math.random、时间与计数器，仅用于 salt/nonce
  let seed = (Date.now() ^ (++randCounter * 0x9e3779b9)) >>> 0;
  for (let i = 0; i < n; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const r = Math.floor(Math.random() * 0x100000000) >>> 0;
    out[i] = ((r ^ seed) >>> 24) & 255;
  }
  return out;
}

function counterBlock(nonce, counter) {
  const block = new Uint8Array(nonce.length + 4);
  block.set(nonce);
  const p = nonce.length;
  block[p] = (counter >>> 24) & 255;
  block[p + 1] = (counter >>> 16) & 255;
  block[p + 2] = (counter >>> 8) & 255;
  block[p + 3] = counter & 255;
  return block;
}

function deriveKeys(password, salt, iterations) {
  const dk = pbkdf2(utf8Encode(String(password)), salt, iterations, KDF_LEN);
  return { encKey: dk.slice(0, 32), macKey: dk.slice(32, 64) };
}

/* ---------------- 对外接口 ---------------- */
/**
 * 加密备份。返回可直接写文件的 JSON 字符串。
 * @param {string} plainText 待加密明文（通常是整份账目 JSON）
 * @param {string} password 备份密码
 */
function encryptBackup(plainText, password) {
  if (!password || String(password).length < 6) throw new Error('password too short');
  const salt = randomBytes(16);
  const nonce = randomBytes(16);
  const { encKey, macKey } = deriveKeys(password, salt, ITERATIONS);
  const pt = utf8Encode(String(plainText));
  const ct = new Uint8Array(pt.length);
  for (let off = 0, counter = 0; off < pt.length; off += 32, counter++) {
    const ks = hmacSha256(encKey, counterBlock(nonce, counter));
    const n = Math.min(32, pt.length - off);
    for (let i = 0; i < n; i++) ct[off + i] = pt[off + i] ^ ks[i];
  }
  const saltHex = bytesToHex(salt);
  const nonceHex = bytesToHex(nonce);
  const header = `${FORMAT}|${ITERATIONS}|${saltHex}|${nonceHex}`;
  const tag = hmacSha256(macKey, concatBytes(utf8Encode(header), ct));
  return JSON.stringify({
    __encrypted: FORMAT,
    iter: ITERATIONS,
    salt: saltHex,
    nonce: nonceHex,
    data: bytesToB64(ct),
    tag: bytesToHex(tag),
  });
}

/**
 * 解密备份。payload 可为加密 JSON 字符串或已解析对象；密码错误或数据被改动会抛出异常。
 */
function decryptBackup(payload, password) {
  let obj = payload;
  if (typeof payload === 'string') {
    try { obj = JSON.parse(payload); } catch (e) { throw new Error('备份文件损坏'); }
  }
  if (!obj || obj.__encrypted !== FORMAT) throw new Error('不是加密备份');
  if (typeof password !== 'string' || !password) throw new Error('请输入密码');
  const iter = Number(obj.iter);
  if (!Number.isInteger(iter) || iter < 1000 || iter > 200000) throw new Error('备份文件损坏');
  const salt = hexToBytes(obj.salt);
  const nonce = hexToBytes(obj.nonce);
  const ct = b64ToBytes(obj.data);
  const tag = hexToBytes(obj.tag);
  if (tag.length !== 32) throw new Error('备份文件损坏');
  const { encKey, macKey } = deriveKeys(password, salt, iter);
  const header = `${FORMAT}|${iter}|${bytesToHex(salt)}|${bytesToHex(nonce)}`;
  const expect = hmacSha256(macKey, concatBytes(utf8Encode(header), ct));
  let diff = 0;
  for (let i = 0; i < 32; i++) diff |= tag[i] ^ expect[i];
  if (diff !== 0) throw new Error('密码错误或备份文件已损坏');
  const pt = new Uint8Array(ct.length);
  for (let off = 0, counter = 0; off < ct.length; off += 32, counter++) {
    const ks = hmacSha256(encKey, counterBlock(nonce, counter));
    const n = Math.min(32, ct.length - off);
    for (let i = 0; i < n; i++) pt[off + i] = ct[off + i] ^ ks[i];
  }
  return utf8Decode(pt);
}

function isEncryptedBackup(parsed) {
  return !!(parsed && typeof parsed === 'object' && parsed.__encrypted === FORMAT);
}

module.exports = {
  FORMAT, ITERATIONS,
  encryptBackup, decryptBackup, isEncryptedBackup,
  // 以下仅导出供本地测试校验
  _sha256: sha256, _hmacSha256: hmacSha256, _pbkdf2: pbkdf2,
  _utf8Encode: utf8Encode, _utf8Decode: utf8Decode,
  _bytesToHex: bytesToHex, _bytesToB64: bytesToB64, _b64ToBytes: b64ToBytes,
};
