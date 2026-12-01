/**
 * Minimal PDF writer: no dependencies, enough for multi-page reports.
 *
 * - Standard fonts (Helvetica, Helvetica-Bold, Helvetica-Oblique, Courier) with WinAnsi encoding. Text outside
 *   WinAnsi is transliterated (→ becomes ->) or replaced with "?".
 * - Cursor-based layout from the top of the page: text with wrapping, headings, key/value lists, bullet lists,
 *   tables that repeat their header across page breaks, coloured rectangles and lines.
 * - Bookmarks (two-level outline), URI links, "Page n of N" footers, deflate-compressed content streams.
 *
 * Coordinates passed to the drawing helpers are in points, measured from the top-left of the page.
 */
const zlib = require('zlib');

const A4 = [595.28, 841.89];

/* ---------------- fonts & metrics ---------------- */
// Helvetica / Helvetica-Bold advance widths (1/1000 em) for codes 32..126, from the Adobe AFM files.
const HELV = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
const HELV_B = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];
const HIGH = { 0x80: 556, 0x85: 1000, 0x91: 222, 0x92: 222, 0x93: 333, 0x94: 333, 0x95: 350, 0x96: 556, 0x97: 1000, 0x99: 1000, 0xb7: 278, 0xd7: 584, 0xa0: 278, 0xa9: 737, 0xae: 737, 0xb0: 400 };
const FONTS = {
  F1: { base: 'Helvetica', w: HELV },
  F2: { base: 'Helvetica-Bold', w: HELV_B },
  F3: { base: 'Helvetica-Oblique', w: HELV },
  F4: { base: 'Courier', w: null },
};

/* ---------------- text encoding (WinAnsi) ---------------- */
const WIN = { '€': 0x80, '‚': 0x82, 'ƒ': 0x83, '„': 0x84, '…': 0x85, '†': 0x86, '‡': 0x87, 'ˆ': 0x88, '‰': 0x89, 'Š': 0x8a, '‹': 0x8b, 'Œ': 0x8c, 'Ž': 0x8e,
  '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '˜': 0x98, '™': 0x99, 'š': 0x9a, '›': 0x9b, 'œ': 0x9c, 'ž': 0x9e, 'Ÿ': 0x9f };
const SUBST = { '→': '->', '←': '<-', '↑': '^', '↓': 'v', '↳': '->', '⇒': '=>', '≥': '>=', '≤': '<=', '≠': '!=', '✓': 'v', '✔': 'v', '✕': 'x', '✗': 'x', '▾': 'v', '▴': '^', '•': '•', '…': '…', '\t': '  ', ' ': ' ', '−': '-', '‐': '-', '‑': '-' };
const INVISIBLE = new RegExp('[' + [[0x200b, 0x200f], [0x2028, 0x202e], [0x2060, 0x206f], [0xfeff, 0xfeff]].map(([a, b]) => `${String.fromCharCode(a)}-${String.fromCharCode(b)}`).join('') + ']', 'g');
/** Normalise a JS string to characters the WinAnsi fonts can draw. */
function clean(s) {
  s = String(s ?? '').replace(INVISIBLE, '').replace(/\r\n?/g, '\n');
  let out = '';
  for (const ch of s) {
    const c = ch.codePointAt(0);
    if (ch === '\n' || (c >= 32 && c < 127) || (c >= 0xa0 && c <= 0xff) || WIN[ch]) out += ch;
    else if (SUBST[ch] !== undefined) out += SUBST[ch];
    else if (c >= 0x1f000 || (c >= 0x2600 && c < 0x27c0)) continue; // emoji and pictographs: drop
    else if (c < 32) continue;
    else out += '?';
  }
  return out;
}
function encode(s) { const b = []; for (const ch of s) { const c = ch.codePointAt(0); b.push(WIN[ch] || (c < 256 ? c : 63)); } return Buffer.from(b); }
function width(s, font, size) {
  const f = FONTS[font];
  if (!f.w) return s.length * 0.6 * size;
  let w = 0;
  for (const ch of s) { const c = encode(ch)[0]; w += c >= 32 && c <= 126 ? f.w[c - 32] : HIGH[c] || 556; }
  return (w / 1000) * size;
}
/** Wrap text to a width. Explicit newlines are kept; words longer than a line are broken. */
function wrap(text, font, size, maxW) {
  const lines = [];
  for (const para of clean(text).split('\n')) {
    let line = '';
    for (const word of para.split(/(\s+)/)) {
      if (!word) continue;
      const tryLine = line + word;
      if (width(tryLine, font, size) <= maxW) { line = tryLine; continue; }
      if (line.trim()) { lines.push(line.trimEnd()); line = ''; }
      if (/^\s+$/.test(word)) continue;
      let w = word;
      while (width(w, font, size) > maxW) { // hard-break a long token (paths, URLs)
        let n = Math.max(1, Math.floor(w.length * maxW / width(w, font, size)));
        while (n > 1 && width(w.slice(0, n), font, size) > maxW) n--;
        lines.push(w.slice(0, n)); w = w.slice(n);
      }
      line = w;
    }
    lines.push(line.trimEnd());
  }
  return lines;
}

/* ---------------- colours ---------------- */
function rgb(hex) {
  if (Array.isArray(hex)) return hex;
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return [0, 0, 0];
  const n = parseInt(m[1], 16);
  return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255];
}
const n2 = v => (Math.round(v * 100) / 100).toString();
const pdfStr = s => `<${encode(s).toString('hex')}>`;
/** Text string for document metadata and bookmarks (UTF-16BE, full Unicode). */
function utf16(s) { const b = Buffer.from(String(s), 'utf16le'); b.swap16(); return `<feff${b.toString('hex')}>`; }

/* ---------------- document ---------------- */
class PdfDoc {
  constructor({ title = 'Report', author = 'Claude Code Manager', subject = '', size = A4, landscape = false, margin = {}, footer = '', footerNote = '', theme = {} } = {}) {
    this.meta = { title, author, subject };
    this.W = landscape ? size[1] : size[0];
    this.H = landscape ? size[0] : size[1];
    this.m = { t: 54, b: 54, l: 46, r: 46, ...margin };
    this.footerText = footer;
    this.footerNote = footerNote;
    this.images = new Map(); // name -> { width, height, rgb, alpha }
    this.theme = { text: '#141414', muted: '#5c6157', line: '#dde4d2', accent: '#387500', brand: '#5fbf00', soft: '#f3f8ea', ...theme };
    this.pages = [];
    this.outline = [];
    this.addPage();
  }
  get contentW() { return this.W - this.m.l - this.m.r; }
  get bottom() { return this.H - this.m.b; }

  addPage() {
    this.page = { ops: [], links: [] };
    this.pages.push(this.page);
    this.y = this.m.t;
    return this;
  }
  /** Start a new page unless `h` points still fit. */
  ensure(h) { if (this.y + h > this.bottom) this.addPage(); return this; }
  space(h = 8) { this.y += h; if (this.y > this.bottom) this.addPage(); return this; }

  /* ---- primitives (top-left coordinates) ---- */
  rect(x, y, w, h, { fill, stroke, lineWidth = 0.6 } = {}) {
    const o = this.page.ops;
    o.push('q');
    if (fill) o.push(`${rgb(fill).map(n2).join(' ')} rg`);
    if (stroke) o.push(`${rgb(stroke).map(n2).join(' ')} RG ${n2(lineWidth)} w`);
    o.push(`${n2(x)} ${n2(this.H - y - h)} ${n2(w)} ${n2(h)} re ${fill && stroke ? 'B' : fill ? 'f' : 'S'}`, 'Q');
    return this;
  }
  line(x1, y1, x2, y2, { color = this.theme.line, lineWidth = 0.6 } = {}) {
    this.page.ops.push('q', `${rgb(color).map(n2).join(' ')} RG ${n2(lineWidth)} w`, `${n2(x1)} ${n2(this.H - y1)} m ${n2(x2)} ${n2(this.H - y2)} l S`, 'Q');
    return this;
  }
  /** Draw one line of text with its top at y. */
  drawText(s, x, y, { font = 'F1', size = 10, color = this.theme.text } = {}) {
    const base = this.H - y - size * 0.8;
    this.page.ops.push('BT', `/${font} ${n2(size)} Tf`, `${rgb(color).map(n2).join(' ')} rg`, `${n2(x)} ${n2(base)} Td`, `${pdfStr(clean(s))} Tj`, 'ET');
    return this;
  }
  /**
   * Draw a decoded RGBA image ({ width, height, rgba }, e.g. from png.decode) with its top-left at x, y.
   * The same image object is embedded once however many times it is drawn; alpha becomes a soft mask.
   */
  image(img, x, y, w, h = w * img.height / img.width) {
    let name = [...this.images.entries()].find(([, v]) => v.src === img)?.[0];
    if (!name) {
      name = `Im${this.images.size + 1}`;
      const n = img.width * img.height, rgb = Buffer.alloc(n * 3), alpha = Buffer.alloc(n);
      let opaque = true;
      for (let i = 0; i < n; i++) { rgb[i * 3] = img.rgba[i * 4]; rgb[i * 3 + 1] = img.rgba[i * 4 + 1]; rgb[i * 3 + 2] = img.rgba[i * 4 + 2]; alpha[i] = img.rgba[i * 4 + 3]; if (alpha[i] !== 255) opaque = false; }
      this.images.set(name, { src: img, width: img.width, height: img.height, rgb, alpha: opaque ? null : alpha });
    }
    this.page.ops.push('q', `${n2(w)} 0 0 ${n2(h)} ${n2(x)} ${n2(this.H - y - h)} cm`, `/${name} Do`, 'Q');
    return this;
  }
  link(x, y, w, h, url) { if (url && /^https?:\/\//.test(url)) this.page.links.push({ rect: [x, this.H - y - h, x + w, this.H - y], url }); return this; }
  /** Rounded-looking pill (a plain rect at this size) with text; returns its width. */
  pill(s, x, y, { fill = this.theme.soft, color = this.theme.text, size = 8, font = 'F2', padX = 4 } = {}) {
    s = clean(s);
    const w = width(s, font, size) + padX * 2;
    this.rect(x, y, w, size + 5, { fill });
    this.drawText(s, x + padX, y + 2.6, { font, size, color });
    return w;
  }

  /* ---- flowing content ---- */
  text(s, { font = 'F1', size = 10, color = this.theme.text, x = this.m.l, width: w = this.contentW, lineGap = 1.35, align = 'left', after = 4, maxLines } = {}) {
    let lines = wrap(s, font, size, w);
    if (maxLines && lines.length > maxLines) { lines = lines.slice(0, maxLines); lines[maxLines - 1] = `${lines[maxLines - 1].slice(0, -1)}…`; }
    const lh = size * lineGap;
    for (const ln of lines) {
      this.ensure(lh);
      const dx = align === 'right' ? w - width(ln, font, size) : align === 'center' ? (w - width(ln, font, size)) / 2 : 0;
      this.drawText(ln, x + dx, this.y, { font, size, color });
      this.y += lh;
    }
    this.y += after;
    return this;
  }
  heading(s, level = 1, { bookmark = true, newPage = false } = {}) {
    const sizes = { 1: 17, 2: 13, 3: 11 };
    const size = sizes[level] || 11;
    if (newPage && this.y > this.m.t + 1) this.addPage();
    this.ensure(size * 2 + 30); // keep a heading with the first lines that follow it
    if (level === 1 && this.y > this.m.t + 1) this.y += 6;
    if (bookmark && level <= 2) this.outline.push({ title: clean(s), level, page: this.pages.length - 1, y: this.y });
    this.drawText(s, this.m.l, this.y, { font: 'F2', size, color: level === 1 ? this.theme.accent : this.theme.text });
    this.y += size * 1.3;
    if (level === 1) { this.rect(this.m.l, this.y, this.contentW, 1.4, { fill: this.theme.brand }); this.y += 8; } else this.y += 3;
    return this;
  }
  bullets(items, { size = 9.5, color, indent = 12, font = 'F1' } = {}) {
    for (const it of items.filter(Boolean)) {
      const lines = wrap(it, font, size, this.contentW - indent);
      const lh = size * 1.35;
      lines.forEach((ln, i) => {
        this.ensure(lh);
        if (i === 0) this.drawText('•', this.m.l + 2, this.y, { size, color: this.theme.accent });
        this.drawText(ln, this.m.l + indent, this.y, { font, size, color });
        this.y += lh;
      });
      this.y += 1.5;
    }
    this.y += 3;
    return this;
  }
  /** Two-column key/value list. */
  kv(pairs, { keyW = 120, size = 9.5 } = {}) {
    for (const [k, v] of pairs.filter(p => p && p[1] != null && p[1] !== '')) {
      const lines = wrap(String(v), 'F1', size, this.contentW - keyW);
      const lh = size * 1.35;
      this.ensure(lh * Math.min(lines.length, 3));
      this.drawText(k, this.m.l, this.y, { font: 'F2', size, color: this.theme.muted });
      for (const ln of lines) { this.ensure(lh); this.drawText(ln, this.m.l + keyW, this.y, { size }); this.y += lh; }
      this.y += 2;
    }
    this.y += 4;
    return this;
  }
  /**
   * Table. columns: [{ label, w (fraction of width), align, font, mono }]. A cell is a string/number or
   * { text, font, color, fill (pill background), bold, mono }. The header repeats after a page break.
   */
  table(columns, rows, { size = 8.5, headerFill = this.theme.accent, headerColor = '#ffffff', zebra = '#f7faf2', pad = 4, maxLines = 30, rowFill } = {}) {
    const total = columns.reduce((a, c) => a + (c.w || 1), 0);
    const ws = columns.map(c => (c.w || 1) / total * this.contentW);
    const lh = size * 1.3;
    const header = () => {
      const hh = lh + pad * 2;
      this.ensure(hh + lh + pad * 2);
      this.rect(this.m.l, this.y, this.contentW, hh, { fill: headerFill });
      let x = this.m.l;
      columns.forEach((c, i) => {
        const t = wrap(c.label, 'F2', size, ws[i] - pad * 2)[0] || '';
        const dx = c.align === 'right' ? ws[i] - pad * 2 - width(t, 'F2', size) : 0;
        this.drawText(t, x + pad + dx, this.y + pad, { font: 'F2', size, color: headerColor }); x += ws[i];
      });
      this.y += hh;
    };
    header();
    rows.forEach((row, ri) => {
      const cells = columns.map((c, i) => {
        const v = row[i];
        const o = v != null && typeof v === 'object' && !Array.isArray(v) ? v : { text: v };
        const font = o.font || (o.bold ? 'F2' : o.mono || c.mono ? 'F4' : c.font || 'F1');
        const fsz = font === 'F4' ? size - 0.6 : size;
        const str = o.text == null ? '' : Array.isArray(o.text) ? o.text.join(', ') : String(o.text);
        // Pills never wrap: if one does not fit its column it is drawn as bold text in the pill colour instead.
        if (o.fill) {
          const fits = width(clean(str), 'F2', fsz - 0.5) + 8 <= ws[i] - pad * 2;
          return fits ? { ...o, font, fsz, lines: [str] } : { ...o, fill: null, color: o.fill, font: 'F2', fsz, lines: wrap(str, 'F2', fsz, ws[i] - pad * 2) };
        }
        let lines = wrap(str, font, fsz, ws[i] - pad * 2);
        if (lines.length > maxLines) { lines = lines.slice(0, maxLines); lines[maxLines - 1] += ' …'; }
        return { ...o, font, fsz, lines };
      });
      const rh = Math.max(...cells.map(c => c.lines.length), 1) * lh + pad * 2;
      if (this.y + rh > this.bottom) { this.addPage(); header(); }
      const fill = rowFill?.(row, ri) || (zebra && ri % 2 ? zebra : null);
      if (fill) this.rect(this.m.l, this.y, this.contentW, rh, { fill });
      let x = this.m.l;
      cells.forEach((c, i) => {
        const col = columns[i];
        if (c.fill && c.lines.length === 1 && c.lines[0]) this.pill(c.lines[0], x + pad, this.y + pad - 1, { fill: c.fill, color: c.color || '#ffffff', size: c.fsz - 0.5 });
        else c.lines.forEach((ln, li) => {
          const dx = col.align === 'right' ? ws[i] - pad * 2 - width(ln, c.font, c.fsz) : 0;
          this.drawText(ln, x + pad + dx, this.y + pad + li * lh, { font: c.font, size: c.fsz, color: c.color || this.theme.text });
        });
        if (c.link) this.link(x, this.y, ws[i], rh, c.link);
        x += ws[i];
      });
      this.line(this.m.l, this.y + rh, this.m.l + this.contentW, this.y + rh);
      this.y += rh;
    });
    this.y += 10;
    return this;
  }

  /* ---------------- serialisation ---------------- */
  toBuffer() {
    const total = this.pages.length;
    // Footer on every page: left label, right "Page n of N".
    this.pages.forEach((p, i) => {
      const save = this.page; this.page = p;
      const y = this.H - this.m.b + 18;
      this.line(this.m.l, y - 6, this.W - this.m.r, y - 6);
      if (this.footerText) this.drawText(this.footerText, this.m.l, y, { size: 7.5, color: this.theme.muted });
      const pn = `Page ${i + 1} of ${total}`;
      this.drawText(pn, this.W - this.m.r - width(pn, 'F1', 7.5), y, { size: 7.5, color: this.theme.muted });
      if (this.footerNote) this.drawText(this.footerNote, this.m.l, y + 11, { size: 6.5, color: this.theme.muted });
      this.page = save;
    });

    const objs = []; // index = object number - 1
    const add = body => { objs.push(body); return objs.length; };
    const reserve = () => { objs.push(null); return objs.length; };
    const catalogId = reserve(), pagesId = reserve();
    const fontIds = {};
    for (const [k, f] of Object.entries(FONTS)) fontIds[k] = add(`<< /Type /Font /Subtype /Type1 /BaseFont /${f.base} /Encoding /WinAnsiEncoding >>`);
    const fontRes = Object.entries(fontIds).map(([k, id]) => `/${k} ${id} 0 R`).join(' ');
    const stream = (dict, data) => { const z = zlib.deflateSync(data); return Buffer.concat([Buffer.from(`<< ${dict} /Length ${z.length} /Filter /FlateDecode >>\nstream\n`), z, Buffer.from('\nendstream')]); };
    const imgRes = [];
    for (const [name, im] of this.images) {
      const dims = `/Type /XObject /Subtype /Image /Width ${im.width} /Height ${im.height} /BitsPerComponent 8`;
      const smask = im.alpha ? add(stream(`${dims} /ColorSpace /DeviceGray`, im.alpha)) : null;
      imgRes.push(`/${name} ${add(stream(`${dims} /ColorSpace /DeviceRGB${smask ? ` /SMask ${smask} 0 R` : ''}`, im.rgb))} 0 R`);
    }
    const xobjRes = imgRes.length ? ` /XObject << ${imgRes.join(' ')} >>` : '';
    const pageIds = [];
    for (const p of this.pages) {
      const stream = zlib.deflateSync(Buffer.from(p.ops.join('\n'), 'latin1'));
      const contentId = add(Buffer.concat([Buffer.from(`<< /Length ${stream.length} /Filter /FlateDecode >>\nstream\n`), stream, Buffer.from('\nendstream')]));
      const annots = p.links.map(l => add(`<< /Type /Annot /Subtype /Link /Rect [${l.rect.map(n2).join(' ')}] /Border [0 0 0] /A << /S /URI /URI ${pdfStr(l.url)} >> >>`));
      const pid = reserve();
      objs[pid - 1] = `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${n2(this.W)} ${n2(this.H)}] /Resources << /Font << ${fontRes} >>${xobjRes} >> /Contents ${contentId} 0 R${annots.length ? ` /Annots [${annots.map(a => `${a} 0 R`).join(' ')}]` : ''} >>`;
      pageIds.push(pid);
    }
    objs[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map(i => `${i} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

    // Outline: level-1 entries, each with optional level-2 children.
    let outlineRef = '';
    if (this.outline.length) {
      const tops = [];
      for (const e of this.outline) { if (e.level === 1 || !tops.length) tops.push({ ...e, kids: [] }); else tops[tops.length - 1].kids.push(e); }
      const rootId = reserve();
      const dest = e => `[${pageIds[e.page]} 0 R /XYZ 0 ${n2(this.H - e.y + 10)} 0]`;
      const build = (list, parentId) => {
        const ids = list.map(() => reserve());
        list.forEach((e, i) => {
          const kidIds = e.kids?.length ? build(e.kids, ids[i]) : [];
          objs[ids[i] - 1] = `<< /Title ${utf16(e.title)} /Parent ${parentId} 0 R${i ? ` /Prev ${ids[i - 1]} 0 R` : ''}${i < ids.length - 1 ? ` /Next ${ids[i + 1]} 0 R` : ''} /Dest ${dest(e)}${kidIds.length ? ` /First ${kidIds[0]} 0 R /Last ${kidIds[kidIds.length - 1]} 0 R /Count -${kidIds.length}` : ''} >>`;
        });
        return ids;
      };
      const topIds = build(tops, rootId);
      objs[rootId - 1] = `<< /Type /Outlines /First ${topIds[0]} 0 R /Last ${topIds[topIds.length - 1]} 0 R /Count ${topIds.length} >>`;
      outlineRef = ` /Outlines ${rootId} 0 R /PageMode /UseOutlines`;
    }
    objs[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R${outlineRef} >>`;
    const d = new Date(); const pad = v => String(v).padStart(2, '0');
    const date = `D:${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
    const infoId = add(`<< /Title ${utf16(this.meta.title)} /Author ${utf16(this.meta.author)} /Subject ${utf16(this.meta.subject)} /Producer (Claude Code Manager) /CreationDate (${date}) >>`);

    const chunks = [Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
    let offset = chunks[0].length;
    const offsets = [];
    objs.forEach((body, i) => {
      const b = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), Buffer.isBuffer(body) ? body : Buffer.from(body, 'latin1'), Buffer.from('\nendobj\n')]);
      offsets.push(offset); offset += b.length; chunks.push(b);
    });
    const xref = [`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`, ...offsets.map(o => `${String(o).padStart(10, '0')} 00000 n \n`)].join('');
    chunks.push(Buffer.from(`${xref}trailer\n<< /Size ${objs.length + 1} /Root ${catalogId} 0 R /Info ${infoId} 0 R >>\nstartxref\n${offset}\n%%EOF\n`, 'latin1'));
    return Buffer.concat(chunks);
  }
}

module.exports = { PdfDoc, wrap, width, clean, A4 };
