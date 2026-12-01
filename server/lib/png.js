/** Minimal PNG decoder/encoder (8-bit, non-interlaced; grey, RGB, RGBA, grey+alpha and palette). No dependencies. */
const zlib = require('zlib');

const SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

/** Decode to { width, height, rgba: Buffer(width*height*4) }. */
function decode(buf) {
  if (!buf.subarray(0, 8).equals(SIG)) throw new Error('Not a PNG file');
  let off = 8, ihdr, palette, trns; const idat = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off), type = buf.toString('latin1', off + 4, off + 8), data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') ihdr = { width: data.readUInt32BE(0), height: data.readUInt32BE(4), depth: data[8], color: data[9], interlace: data[12] };
    else if (type === 'PLTE') palette = data;
    else if (type === 'tRNS') trns = data;
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    off += 12 + len;
  }
  if (!ihdr) throw new Error('PNG has no header');
  if (ihdr.depth !== 8 || ihdr.interlace) throw new Error('Only 8-bit non-interlaced PNGs are supported');
  const ch = CHANNELS[ihdr.color];
  if (!ch) throw new Error('Unsupported PNG colour type');
  const { width: w, height: h } = ihdr, stride = w * ch;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const px = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const row = px.subarray(y * stride, (y + 1) * stride), prev = y ? px.subarray((y - 1) * stride, y * stride) : null;
    for (let i = 0; i < stride; i++) {
      const a = i >= ch ? row[i - ch] : 0, b = prev ? prev[i] : 0, c = prev && i >= ch ? prev[i - ch] : 0;
      let v = src[i];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      row[i] = v & 255;
    }
  }
  const rgba = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const s = i * ch, d = i * 4;
    if (ihdr.color === 6) px.copy(rgba, d, s, s + 4);
    else if (ihdr.color === 2) { px.copy(rgba, d, s, s + 3); rgba[d + 3] = 255; }
    else if (ihdr.color === 0) { rgba.fill(px[s], d, d + 3); rgba[d + 3] = 255; }
    else if (ihdr.color === 4) { rgba.fill(px[s], d, d + 3); rgba[d + 3] = px[s + 1]; }
    else { const k = px[s]; palette.copy(rgba, d, k * 3, k * 3 + 3); rgba[d + 3] = trns && k < trns.length ? trns[k] : 255; }
  }
  return { width: w, height: h, rgba };
}

const CRC = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
function crc32(b) { let c = -1; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; }
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
/** Encode RGBA pixels as a PNG. */
function encode({ width, height, rgba }) {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  return Buffer.concat([SIG, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

/** Crop a decoded image. */
function crop(img, x, y, w, h) {
  const rgba = Buffer.alloc(w * h * 4);
  for (let r = 0; r < h; r++) img.rgba.copy(rgba, r * w * 4, ((y + r) * img.width + x) * 4, ((y + r) * img.width + x + w) * 4);
  return { width: w, height: h, rgba };
}

/**
 * Turn a logo drawn on a solid black background into one with a transparent background: brightness becomes alpha
 * (with a ramp so anti-aliased edges stay smooth) and edge colours are un-darkened.
 */
function knockOutBlack(img, { lo = 18, hi = 100 } = {}) {
  const out = Buffer.from(img.rgba);
  for (let i = 0; i < out.length; i += 4) {
    const m = Math.max(out[i], out[i + 1], out[i + 2]);
    const a = Math.max(0, Math.min(1, (m - lo) / (hi - lo)));
    if (a < 1 && a > 0) { const k = Math.min(255 / Math.max(m, 1), 1 / a); for (let c = 0; c < 3; c++) out[i + c] = Math.min(255, Math.round(out[i + c] * k)); }
    out[i + 3] = Math.round(a * out[i + 3]);
  }
  return { ...img, rgba: out };
}

/** Bounding box of pixels whose alpha exceeds the threshold. */
function bbox(img, threshold = 8) {
  let x0 = img.width, y0 = img.height, x1 = -1, y1 = -1;
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) if (img.rgba[(y * img.width + x) * 4 + 3] > threshold) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

module.exports = { decode, encode, crop, knockOutBlack, bbox, crc32 };
