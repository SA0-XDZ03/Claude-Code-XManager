#!/usr/bin/env node
/** Write the design system (v1.0) as one self-contained HTML file: docs/design-system/<name>.html */
const fs = require('fs');
const path = require('path');
const ds = require('../server/lib/designsystem');

(async () => {
  const out = await ds.build();
  const dir = path.join(__dirname, '..', 'docs', 'design-system');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, out.filename);
  fs.writeFileSync(file, out.html);
  console.log(`Design system v${out.version} (source ${out.hash}) → ${path.relative(process.cwd(), file)} (${(out.html.length / 1024).toFixed(0)} KB)`);
  if (out.failing.length) console.log(`Contrast below WCAG AA: ${out.failing.map(f => `${f.label} [${f.theme}] ${f.ratio.toFixed(2)}:1`).join('; ')}`);
})().catch(e => { console.error(e); process.exit(1); });
