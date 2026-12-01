#!/usr/bin/env node
/**
 * Build the CPGT brand assets from the master logo (logo on a black background):
 *   public/brand/cpgt-logo.png        full logo, transparent background (for light surfaces)
 *   public/brand/cpgt-logo-dark.png   full logo on its original black plate (for dark surfaces)
 *   public/brand/cpgt-mark.png        the circular "CP" mark only, transparent (icons, small spaces)
 * Usage: node scripts/build-brand-assets.js [path/to/master.png]   (default: public/brand/cpgt-logo-master.png)
 */
const fs = require('fs');
const path = require('path');
const png = require('../server/lib/png');

const dir = path.join(__dirname, '..', 'public', 'brand');
const master = process.argv[2] || path.join(dir, 'cpgt-logo-master.png');
const img = png.decode(fs.readFileSync(master));
fs.mkdirSync(dir, { recursive: true });
if (path.resolve(master) !== path.join(dir, 'cpgt-logo-master.png')) fs.copyFileSync(master, path.join(dir, 'cpgt-logo-master.png'));

const clear = png.knockOutBlack(img);
const box = png.bbox(clear);
const pad = 4;
const x0 = Math.max(0, box.x - pad), y0 = Math.max(0, box.y - pad);
const x1 = Math.min(img.width, box.x + box.w + pad), y1 = Math.min(img.height, box.y + box.h + pad);
const tight = png.crop(clear, x0, y0, x1 - x0, y1 - y0);
fs.writeFileSync(path.join(dir, 'cpgt-logo.png'), png.encode(tight));
fs.writeFileSync(path.join(dir, 'cpgt-logo-dark.png'), png.encode(img));

// The mark is the left block, separated from the word mark by the first fully empty column.
let gapX = null;
for (let x = box.x + 20; x < box.x + box.w; x++) {
  let empty = true;
  for (let y = 0; y < clear.height && empty; y++) if (clear.rgba[(y * clear.width + x) * 4 + 3] > 8) empty = false;
  if (empty) { gapX = x; break; }
}
const markImg = png.crop(clear, 0, 0, gapX || Math.round(img.height * 0.9), clear.height);
const mb = png.bbox(markImg);
fs.writeFileSync(path.join(dir, 'cpgt-mark.png'), png.encode(png.crop(markImg, mb.x, mb.y, mb.w, mb.h)));
console.log(`Brand assets written to ${path.relative(process.cwd(), dir)} (logo ${tight.width}x${tight.height}, mark ${mb.w}x${mb.h})`);
