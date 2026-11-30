/** Minimal ZIP reader (stored + deflate) — enough for claude.ai data exports. */
const zlib = require('zlib');

function readEntries(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('Not a zip file');
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  const entries = [];
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(off) !== 0x02014b50) throw new Error('Corrupt zip directory');
    const method = buf.readUInt16LE(off + 10), csize = buf.readUInt32LE(off + 20), usize = buf.readUInt32LE(off + 24);
    const nl = buf.readUInt16LE(off + 28), el = buf.readUInt16LE(off + 30), cl = buf.readUInt16LE(off + 32);
    const local = buf.readUInt32LE(off + 42);
    const name = buf.slice(off + 46, off + 46 + nl).toString('utf8');
    entries.push({ name, method, csize, usize, local });
    off += 46 + nl + el + cl;
  }
  return entries;
}

function extract(buf, entry) {
  const o = entry.local;
  if (buf.readUInt32LE(o) !== 0x04034b50) throw new Error('Corrupt zip entry');
  const start = o + 30 + buf.readUInt16LE(o + 26) + buf.readUInt16LE(o + 28);
  const data = buf.slice(start, start + entry.csize);
  if (entry.usize > 1024 * 1024 * 1024) throw new Error('Entry too large');
  if (entry.method === 0) return data;
  if (entry.method === 8) return zlib.inflateRawSync(data, { maxOutputLength: 1024 * 1024 * 1024 });
  throw new Error(`Unsupported zip method ${entry.method}`);
}

/** Return { filename: Buffer } for entries whose basename matches. */
function files(buf, wanted) {
  const out = {};
  for (const e of readEntries(buf)) {
    const base = e.name.split('/').pop();
    if (wanted.includes(base)) out[base] = extract(buf, e);
  }
  return out;
}
module.exports = { files };
