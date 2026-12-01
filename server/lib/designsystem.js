/**
 * Design system export (v1.0): one self-contained HTML file generated from the live sources, so it never drifts
 * from the app. It reads public/app.css (tokens, components, scales) and public/app.js (icons), resolves every colour
 * token in both themes (including color-mix), computes WCAG contrast for the key text pairs, and renders every
 * component as a live specimen with the app's own CSS, side by side in light and dark.
 */
const fsp = require('fs').promises;
const path = require('path');
const crypto = require('crypto');

const VERSION = '1.1';
const PUBLIC = path.join(__dirname, '..', '..', 'public');
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/* ---------------- CSS parsing ---------------- */
/** Declarations inside the first block whose selector matches exactly (top level or inside one @media). */
function block(css, selector) {
  const i = css.indexOf(`${selector} {`);
  if (i < 0) return '';
  let depth = 0, start = css.indexOf('{', i);
  for (let j = start; j < css.length; j++) {
    if (css[j] === '{') depth++;
    else if (css[j] === '}' && --depth === 0) return css.slice(start + 1, j);
  }
  return '';
}
function decls(body) {
  const out = {};
  for (const m of body.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[m[1]] = m[2].trim();
  return out;
}

/* ---------------- colour resolution ---------------- */
function parseColor(s) {
  s = s.trim();
  if (s === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
  let m = /^#([0-9a-f]{3})$/i.exec(s);
  if (m) return { r: parseInt(m[1][0] + m[1][0], 16), g: parseInt(m[1][1] + m[1][1], 16), b: parseInt(m[1][2] + m[1][2], 16), a: 1 };
  m = /^#([0-9a-f]{6})$/i.exec(s);
  if (m) { const n = parseInt(m[1], 16); return { r: n >> 16 & 255, g: n >> 8 & 255, b: n & 255, a: 1 }; }
  m = /^rgba?\(([^)]+)\)$/i.exec(s);
  if (m) { const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p[3] ?? 1 }; }
  return null;
}
/** Split a function's arguments on top-level commas. */
function args(s) { const out = []; let depth = 0, cur = ''; for (const c of s) { if (c === '(') depth++; if (c === ')') depth--; if (c === ',' && !depth) { out.push(cur.trim()); cur = ''; } else cur += c; } if (cur.trim()) out.push(cur.trim()); return out; }
function resolve(expr, vars, seen = new Set()) {
  expr = String(expr || '').trim();
  const v = /^var\((--[\w-]+)\)$/.exec(expr);
  if (v) { if (seen.has(v[1]) || !(v[1] in vars)) return null; return resolve(vars[v[1]], vars, new Set([...seen, v[1]])); }
  const mix = /^color-mix\(\s*in srgb\s*,([\s\S]+)\)$/i.exec(expr);
  if (mix) {
    const [a, b] = args(mix[1]).map(part => { const m = /^([\s\S]+?)\s+([\d.]+)%$/.exec(part); return m ? { c: resolve(m[1], vars, seen), p: Number(m[2]) / 100 } : { c: resolve(part, vars, seen), p: null }; });
    if (!a?.c || !b?.c) return null;
    const pa = a.p ?? (b.p != null ? 1 - b.p : 0.5), pb = b.p ?? 1 - pa;
    const alpha = a.c.a * pa + b.c.a * pb; // premultiplied interpolation, as CSS does
    const ch = k => alpha ? (a.c[k] * a.c.a * pa + b.c[k] * b.c.a * pb) / alpha : 0;
    return { r: ch('r'), g: ch('g'), b: ch('b'), a: alpha };
  }
  return parseColor(expr);
}
const over = (fg, bg) => ({ r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a), b: fg.b * fg.a + bg.b * (1 - fg.a), a: 1 });
const hex = c => c ? `#${[c.r, c.g, c.b].map(x => Math.round(x).toString(16).padStart(2, '0')).join('')}${c.a < 0.999 ? Math.round(c.a * 255).toString(16).padStart(2, '0') : ''}` : '—';
function lum(c) { const f = x => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); }
function contrast(fg, bg) { const a = lum(fg), b = lum(bg); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); }

/* ---------------- source facts ---------------- */
function scale(css, prop) {
  const counts = {};
  for (const m of css.matchAll(new RegExp(`${prop}\\s*:\\s*([^;}]+)`, 'g'))) for (const px of m[1].matchAll(/(-?[\d.]+)px/g)) counts[px[1]] = (counts[px[1]] || 0) + 1;
  return Object.entries(counts).map(([v, n]) => [Number(v), n]).sort((a, b) => a[0] - b[0]);
}
function sections(css) {
  const out = []; let current = 'Base';
  for (const line of css.split('\n')) {
    const c = /^\/\*\s*=*\s*(.+?)\s*=*\s*\*\/\s*$/.exec(line.trim());
    if (c) { current = c[1].replace(/\s*—.*$/, ''); continue; }
    for (const m of line.matchAll(/\.([a-z][\w-]*)/g)) if (!out.some(o => o.cls === m[1])) out.push({ cls: m[1], section: current });
  }
  return out;
}

/* ---------------- specimens ---------------- */
// Each: [id, title, description, html]. They use the app's own classes; nothing here is styled separately.
const ICON = (d) => `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
function specimens(icons) {
  const I = n => ICON(icons[n] || '');
  return [
    ['buttons', 'Buttons', 'Default for most actions, primary for the one main action of a view, danger for destructive actions (always followed by a typed confirmation), ghost for low-emphasis actions in toolbars and footers, sm inside tables and bars. A button the role cannot use stays visible but disabled, with a "Requires <role> role" tooltip.',
      `<div class="row"><button class="btn">Default</button><button class="btn primary">${I('plus')}Primary</button><button class="btn danger">${I('trash')}Danger</button><button class="btn ghost">Ghost</button><button class="btn sm">Small</button><button class="btn" disabled title="Requires admin role">Disabled</button></div>`],
    ['inputs', 'Form fields', 'A field is a label, the control and an optional hint. Inputs, selects and textareas share one style; textareas are monospace because they edit files (SKILL.md, CLAUDE.md, JSON).',
      `<div class="field"><label>Skill name</label><input class="input" value="my-skill"><div class="hint">Lowercase letters, digits and hyphens.</div></div><div class="field"><label>Scope</label><select class="input"><option>user — ~/.claude/skills</option></select></div><div class="field"><label>SKILL.md</label><textarea class="input" style="min-height:70px">---\nname: my-skill\n---</textarea></div>`],
    ['switch', 'Switch and checkbox', 'Switches apply a setting immediately (enable a plugin, trust a folder) and roll back if the server refuses. Checkboxes select rows for bulk actions.',
      `<div class="row"><input type="checkbox" class="switch" checked aria-label="On"><input type="checkbox" class="switch" aria-label="Off"><input type="checkbox" class="switch" disabled aria-label="Disabled"><input type="checkbox" class="rowcheck" checked aria-label="Selected"><input type="checkbox" class="rowcheck" aria-label="Not selected"></div>`],
    ['tabs', 'Tabs', 'Switch between views of one page or report. The active tab has a brand-coloured underline.',
      `<div class="tabs" role="tablist"><button class="active" role="tab" aria-selected="true">Summary</button><button role="tab">How the score works</button><button role="tab">Findings (4)</button><button role="tab">Threat model (3)</button></div>`],
    ['badges', 'Badges', 'Short status labels. Colour carries meaning (ok, warn, bad, info, accent) and the text always says it too, so colour is never the only signal.',
      `<div class="row"><span class="badge">neutral</span><span class="badge ok">healthy</span><span class="badge warn">2 issues</span><span class="badge bad">missing files</span><span class="badge info">user</span><span class="badge accent">project · app</span><span class="badge bad crit">critical risk</span><span class="badge lg warn">medium risk</span></div><div class="row" style="margin-top:8px"><span class="badge ctx-hook">Hook code</span><span class="badge ctx-config">Config</span><span class="badge ctx-script">Script</span><span class="badge ctx-instruction">Instructions</span><span class="badge ctx-docs">Documentation</span><span class="badge ctx-test">Test</span></div>`],
    ['dots', 'Status dots', 'Job and audit status: ok, bad, warn and a pulsing dot for running jobs.',
      `<div class="row"><span class="dot ok"></span>succeeded <span class="dot bad"></span>failed <span class="dot warn"></span>warning <span class="dot run"></span>running</div>`],
    ['tags', 'Framework tags', 'Monospace tags for security framework identifiers. Each framework has its own hue; tags link to the official reference.',
      `<div class="tags"><a class="tag fw-atlas" href="#">AML.T0010</a><a class="tag fw-attack" href="#">T1059</a><a class="tag fw-owasp" href="#">LLM01</a><a class="tag fw-nist" href="#">SI-7</a><a class="tag fw-cwe" href="#">CWE-494</a><span class="tag fw-stride">T · Tampering</span></div>`],
    ['cards', 'Cards and stat tiles', 'Cards group content on the page background. Stat tiles show one number with a label and a sub-line; in the security posture a coloured top border shows the risk level.',
      `<div class="stats" style="margin:0"><a class="card stat" href="#"><div class="k">${I('plugin')}Plugins</div><div class="v">42</div><div class="s">38 enabled · 45 installs</div></a><div class="card stat lvl-critical"><div class="k">Critical</div><div class="v">1</div><div class="s">score ≥ 80</div></div><div class="card stat lvl-medium"><div class="k">Medium</div><div class="v">7</div><div class="s">score 20–49</div></div></div>`],
    ['table', 'Tables', 'Lists of plugins, skills, chats and findings. Rows that open a drawer use the click style; numbers align right with tabular figures; the second line of a cell is a muted, two-line-clamped description.',
      `<div class="card"><div class="table-wrap"><table class="t"><thead><tr><th class="check-cell"><input type="checkbox" class="rowcheck" aria-label="Select all"></th><th>Plugin</th><th>Scope</th><th class="num">Score</th><th></th></tr></thead><tbody><tr class="click selected"><td class="check-cell"><input type="checkbox" class="rowcheck" checked aria-label="Select"></td><td><div class="cell-title">code-review</div><div class="cell-sub">claude-plugins-official</div></td><td><span class="badge info">user</span></td><td class="num">12</td><td class="actions-cell"><button class="btn sm">Details</button></td></tr><tr class="click"><td class="check-cell"><input type="checkbox" class="rowcheck" aria-label="Select"></td><td><div class="cell-title">security-scanner</div><div class="cell-sub">community</div></td><td><span class="badge accent">project · app</span></td><td class="num">57</td><td class="actions-cell"><button class="btn sm">Details</button></td></tr></tbody></table></div></div>`],
    ['callouts', 'Callouts', 'Inline messages: info for context, warn for something to check, bad for errors and broken state.',
      `<div class="callout">Deleted skills, chats and histories land in the trash.</div><div class="callout warn">The score changed since this was reviewed (24 → 57). Please review again.</div><div class="callout bad">Install looks broken (files or manifest missing). Use Repair to reinstall it.</div>`],
    ['states', 'Empty, loading and error states', 'Every list has an empty state that says what is missing; long work shows a spinner with a sentence; errors appear in place as a bad callout and as a toast.',
      `<div class="card"><div class="empty"><strong>No plugins match.</strong>Try another filter.</div></div><div class="loading"><span class="spinner"></span> Loading…</div>`],
    ['toast', 'Toasts', 'Short confirmations at the bottom centre; errors stay longer and use the danger colour.',
      `<div class="row"><div class="toast">Saved (previous version kept as SKILL.md.bak)</div><div class="toast bad">Requires operator role</div></div>`],
    ['bulkbar', 'Bulk action bar', 'Appears above a table when rows are selected; says how many are selected (and how many are hidden by filters).',
      `<div class="bulkbar on" style="position:static"><b>3 selected</b><span class="small muted">(1 hidden by filters)</span><span class="grow"></span><button class="btn sm">Enable</button><button class="btn sm">Disable</button><button class="btn sm danger">Uninstall 3…</button><button class="btn sm ghost">Clear</button></div>`],
    ['modal', 'Modal and typed confirmation', 'Modals ask for input or confirmation. Destructive actions ask you to type the item name; the button stays disabled until it matches.',
      `<div class="modal ds-static"><div class="modal-head"><h2>Uninstall code-review?</h2></div><div class="modal-body"><p>Removes code-review@claude-plugins-official from user scope.</p><div class="field"><label>Type <code>code-review</code> to confirm</label><input class="input" placeholder="code-review"></div></div><div class="modal-foot"><button class="btn">Cancel</button><button class="btn danger" disabled>Uninstall</button></div></div>`],
    ['drawer', 'Drawer', 'Details of one item slide in from the right: header with name and path, scrolling body, footer with actions (destructive ones pushed to the far right).',
      `<aside class="drawer ds-static"><div class="drawer-head"><div class="grow"><h2>code-review</h2><div class="sub">code-review@claude-plugins-official</div></div><button class="btn ghost" aria-label="Close">✕</button></div><div class="drawer-body"><dl class="kv"><dt>Version</dt><dd class="mono">1.4.0</dd><dt>Scope</dt><dd><span class="badge info">user</span></dd><dt>Status</dt><dd><span class="badge ok">enabled</span> <span class="badge ok">healthy</span></dd></dl><div class="section-title">Components</div><pre class="log">agents: 2 · commands: 3 · skills: 1</pre></div><div class="drawer-foot"><button class="btn">Update</button><button class="btn">Repair</button><span class="grow"></span><button class="btn danger">Uninstall</button></div></aside>`],
    ['jobs', 'Job tray', 'Background CLI jobs (install, update, uninstall…) show live in the bottom-right tray; click one for its output.',
      `<div class="jobs-tray ds-static"><div class="card"><div class="head"><span class="spinner"></span>1 job running<span class="right faint">▾</span></div><div class="items"><div class="job"><span class="dot run"></span><span class="grow">Install code-review (user)</span><span class="faint small">running</span></div><div class="job"><span class="dot ok"></span><span class="grow">Update marketplace (all)</span><span class="faint small">succeeded</span></div></div></div></div>`],
    ['gauge', 'Risk gauge', 'The score of one item on the four risk bands, with the marker at the score.',
      `<div class="gauge"><div class="gauge-head"><div class="gauge-score medium">34</div><div><div class="badge warn lg">medium risk</div><div class="small muted">Score out of an open scale · thresholds 20 / 50 / 80</div></div></div><div class="gauge-track"><div class="gauge-seg low" style="width:16.6%"></div><div class="gauge-seg medium" style="width:25%"></div><div class="gauge-seg high" style="width:25%"></div><div class="gauge-seg critical" style="width:33.4%"></div><div class="gauge-marker" style="left:28.3%"></div></div><div class="gauge-scale small faint"><span>0</span><span>medium 20</span><span>high 50</span><span>critical 80</span><span>120+</span></div></div>`],
    ['bars', 'Bars', 'Clickable horizontal bars for distributions (risk levels, OWASP LLM Top 10, ATLAS); clicking opens the filtered findings.',
      `<div class="bars"><button class="bar-row" type="button"><span class="bar-label">critical</span><div class="minibar"><div class="minibar-fill critical" style="width:20%"></div></div><span class="bar-n">1</span></button><button class="bar-row" type="button"><span class="bar-label">medium</span><div class="minibar"><div class="minibar-fill medium" style="width:100%"></div></div><span class="bar-n">7</span></button><button class="bar-row" type="button"><span class="bar-label"><b>LLM01</b> Prompt Injection</span><div class="minibar"><div class="minibar-fill" style="width:60%"></div></div><span class="bar-n">4</span></button></div>`],
    ['stride', 'STRIDE grid and heat map', 'Threat counts per STRIDE category, and the likelihood × impact heat map of one item’s threats.',
      `<div class="stride-grid"><div class="stride-cell"><div class="stride-k">S</div><div class="small">Spoofing</div><div class="stride-n">2</div></div><div class="stride-cell"><div class="stride-k">T</div><div class="small">Tampering</div><div class="stride-n">9</div></div><div class="stride-cell"><div class="stride-k">R</div><div class="small">Repudiation</div><div class="stride-n">3</div></div><div class="stride-cell"><div class="stride-k">I</div><div class="small">Info disclosure</div><div class="stride-n">5</div></div><div class="stride-cell"><div class="stride-k">D</div><div class="small">Denial of service</div><div class="stride-n">1</div></div><div class="stride-cell"><div class="stride-k">E</div><div class="small">Elevation</div><div class="stride-n">4</div></div></div><div class="heatmap" style="max-width:300px"><div class="hm-ylab small muted">Impact ↑</div><div class="hm-grid"><div class="hm-cell hm-3"></div><div class="hm-cell hm-6"><span class="hm-id">TM-02</span></div><div class="hm-cell hm-9"></div><div class="hm-cell hm-2"></div><div class="hm-cell hm-4"><span class="hm-id">TM-07</span></div><div class="hm-cell hm-6"></div><div class="hm-cell hm-1"><span class="hm-id">TM-08</span></div><div class="hm-cell hm-2"></div><div class="hm-cell hm-3"></div></div><div class="hm-xlab small muted">Likelihood →</div></div>`],
    ['finding', 'Finding card', 'One card per finding type in a security report: severity, title, matches and points, why it matters, how to fix it, framework tags.',
      `<div class="card finding-card sev-critical"><div class="row"><span class="badge bad">critical</span><h3 class="grow finding-title">Downloads code and pipes it into a shell</h3><span class="small muted">2 matches</span><b>40 pts</b></div><p class="small"><b>Why it matters: </b>Code fetched from the network runs immediately with your privileges.</p><p class="small"><b>Fix: </b>Download to a file, verify a pinned checksum, review it, then run it.</p><div class="tags"><span class="tag fw-atlas">AML.T0010</span><span class="tag fw-cwe">CWE-494</span></div></div>`],
    ['chat', 'Chat transcript', 'User messages on the accent tint, Claude on the panel, tool results compact and monospace.',
      `<div class="msgs"><div class="msg user"><div class="who"><b>You</b></div><div class="body">Add a test for the export endpoint.</div></div><div class="msg assistant"><div class="who"><b>Claude</b><span>claude-opus</span></div><div class="body">I’ll add it under test/ and run it.</div></div><div class="msg tool"><div class="who"><b>Tool result</b></div><div class="body">✔ 32 tests passed</div></div></div>`],
    ['lists', 'Lists, key/value and code', 'Activity lists with a right-aligned time, key/value grids in drawers, inline code and log blocks.',
      `<div class="list"><div class="list-item"><span class="dot ok"></span><span><b>you@example.com</b> plugin.install <span class="muted">code-review</span></span><span class="when">2m ago</span></div><div class="list-item"><span class="dot bad"></span><span><b>you@example.com</b> skill.update <span class="muted">pdf</span></span><span class="when">1h ago</span></div></div><dl class="kv" style="margin-top:10px"><dt>Resume</dt><dd><code>cd "/home/you/app" &amp;&amp; claude --resume 1f2e…</code></dd></dl><pre class="log">[1/3] uninstall a@m (user)\n  ok</pre>`],
    ['signin', 'Sign-in card', 'Claude-only sign-in: the signed-in Claude account, whether it is on the access list, and one primary action.',
      `<div class="card signin" style="margin:0"><h1>Claude Code Manager</h1><p class="muted">Manage plugins, skills, marketplaces, chats and workspaces from one place.</p><div class="signin-status"><div class="account"><div class="avatar">Y</div><div class="grow"><div class="cell-title">you@example.com</div><div class="small muted">Example Org · Max plan</div></div><span class="badge ok">allowed</span></div><button class="btn primary claude-btn">Sign in with Claude</button></div></div>`],
    ['dropzone', 'Drop zone', 'File import target (claude.ai exports). Highlights while a file is dragged over it.',
      `<div class="dropzone"><b>Drop your claude.ai export here</b><div class="small">data-….zip or conversations.json</div></div><div class="dropzone over" style="margin-top:8px"><b>Release to import</b></div>`],
  ];
}

/* ---------------- document ---------------- */
async function build() {
  const css = await fsp.readFile(path.join(PUBLIC, 'app.css'), 'utf8');
  const js = await fsp.readFile(path.join(PUBLIC, 'app.js'), 'utf8');
  const pkg = JSON.parse(await fsp.readFile(path.join(PUBLIC, '..', 'package.json'), 'utf8'));
  const fonts = {};
  for (const f of ['figtree-latin-wght-normal.woff2', 'figtree-latin-ext-wght-normal.woff2']) fonts[f] = (await fsp.readFile(path.join(PUBLIC, 'fonts', f))).toString('base64');
  const favicon = await fsp.readFile(path.join(PUBLIC, 'favicon.svg'), 'utf8');
  const cpgt = (await fsp.readFile(path.join(PUBLIC, 'brand', 'cpgt-logo.png')).catch(() => null))?.toString('base64');
  const hash = crypto.createHash('sha256').update(css).update(js).digest('hex').slice(0, 12);
  const generated = new Date().toISOString();

  // Tokens
  const lightBlock = block(css, ':root');
  const darkBlock = block(css, ':root[data-theme=dark]');
  const light = decls(lightBlock);
  const dark = { ...light, ...decls(darkBlock) };
  const palette = Object.keys(light).filter(k => k.startsWith('--cffy-theme-'));
  const semantic = Object.keys(light).filter(k => !k.startsWith('--cffy-theme-'));
  const groups = {};
  for (const k of palette) { const g = k.replace('--cffy-theme-', '').replace(/-a\d+$/, ''); (groups[g] = groups[g] || []).push(k); }
  const colorish = k => resolve(light[k], light) || resolve(dark[k], dark);

  // Icons from app.js
  const icons = {};
  const iconSrc = /const ICONS = \{([\s\S]*?)\n\};/.exec(js)?.[1] || '';
  for (const m of iconSrc.matchAll(/^\s*([\w]+):\s*'([^']+)'/gm)) icons[m[1]] = m[2];

  // Contrast pairs: [label, fg token, bg token, (soft background composited over this token)]
  const pairs = [
    ['Body text on page', '--text', '--bg'], ['Body text on panel', '--text', '--panel'], ['Muted text on panel', '--muted', '--panel'], ['Faint text on panel', '--faint', '--panel'],
    ['Link / active on panel', '--accent', '--panel'], ['Primary button text', '--accent-ink', '--accent-strong'], ['Accent on accent tint', '--accent', '--accent-soft', '--panel'],
    ['Success badge', '--ok-ink', '--ok-soft', '--panel'], ['Warning badge', '--warn-ink', '--warn-soft', '--panel'], ['Danger badge', '--bad-ink', '--bad-soft', '--panel'], ['Info badge', '--info-ink', '--info-soft', '--panel'],
    ['Toast', '--bg', '--text'],
  ];
  const measure = (vars) => pairs.map(([label, fgT, bgT, base]) => {
    const baseC = base ? resolve(vars[base], vars) : null;
    let bg = resolve(vars[bgT], vars); if (!bg) return null;
    if (bg.a < 1) bg = over(bg, baseC && baseC.a === 1 ? baseC : { r: 255, g: 255, b: 255, a: 1 });
    let fg = resolve(vars[fgT], vars); if (!fg) return null;
    if (fg.a < 1) fg = over(fg, bg);
    const ratio = contrast(fg, bg);
    return { label, fgT, bgT, fg: hex(fg), bg: hex(bg), ratio, aa: ratio >= 4.5, aaLarge: ratio >= 3, aaa: ratio >= 7 };
  }).filter(Boolean);
  const cLight = measure(light), cDark = measure(dark);

  const fontSizes = scale(css, 'font-size'), radii = scale(css, 'border-radius'), spacing = scale(css, '(?:padding|margin|gap)');
  const breakpoints = [...new Set([...css.matchAll(/@media\s*\(max-width:\s*(\d+)px\)/g)].map(m => Number(m[1])))].sort((a, b) => b - a);
  const zLayers = [...css.matchAll(/([^{}]+)\{[^}]*z-index:\s*(\d+)/g)].map(m => [m[1].trim().split('\n').pop().trim(), Number(m[2])]).sort((a, b) => a[1] - b[1]);
  const motion = [...css.matchAll(/@keyframes\s+([\w-]+)/g)].map(m => m[1]);
  const durations = [...new Set([...css.matchAll(/(?:animation|transition):[^;]*?([\d.]+s)/g)].map(m => m[1]))];
  const classIndex = sections(css);
  const specs = specimens(icons);

  // Dark tokens re-scoped to a container so light and dark specimens render side by side.
  const themeCss = `.ds-light{${Object.entries(light).filter(([k]) => !k.startsWith('--cffy')).map(([k, v]) => `${k}:${v}`).join(';')};color-scheme:light}
.ds-dark{${darkBlock}}
${[...css.matchAll(/^\[data-theme="dark"\][^\n]+$/gm)].map(m => m[0].replace(/\[data-theme="dark"\]/g, '.ds-dark')).join('\n')}`;
  const appCss = css.replace(/url\("\/fonts\/([^"]+)"\)/g, (m, f) => fonts[f] ? `url(data:font/woff2;base64,${fonts[f]})` : m);

  const swatch = (k, vars = light) => { const c = resolve(vars[k], vars); return `<span class="ds-sw" style="background:${esc(c ? hex(c) : 'transparent')}"></span>`; };
  const ratioCell = r => `<td class="num"><b>${r.ratio.toFixed(2)}</b>:1</td><td>${r.aa ? '<span class="badge ok">AA</span>' : r.aaLarge ? '<span class="badge warn">AA large</span>' : '<span class="badge bad">fails</span>'}${r.aaa ? ' <span class="badge info">AAA</span>' : ''}</td>`;
  const failing = [...cLight.map(r => ({ ...r, theme: 'light' })), ...cDark.map(r => ({ ...r, theme: 'dark' }))].filter(r => !r.aa);

  const toc = [['overview', 'Overview'], ['principles', 'Principles'], ['color', 'Colour palette'], ['semantic', 'Semantic tokens'], ['contrast', 'Accessibility & contrast'], ['type', 'Typography'], ['space', 'Spacing, radius & elevation'], ['layout', 'Layout & breakpoints'], ['motion', 'Motion'], ['icons', 'Iconography'], ['components', 'Components'], ...specs.map(([id, t]) => [`c-${id}`, `— ${t}`]), ['patterns', 'Patterns'], ['api', 'UI building blocks (app.js)'], ['voice', 'Content & voice'], ['index', 'CSS class index'], ['tokens', 'Token reference'], ['changelog', 'Versioning & roadmap']];

  const html = `<!doctype html>
<html lang="en" data-theme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Claude Code Manager — Design System v${VERSION}</title>
<link rel="icon" href="data:image/svg+xml;base64,${Buffer.from(favicon).toString('base64')}">
<meta name="generator" content="Claude Code Manager ${esc(pkg.version)} · design system v${VERSION} · source ${hash}">
<style>
/* ===== app.css (verbatim, fonts inlined) ===== */
${appCss}
/* ===== theme scopes for side-by-side specimens ===== */
${themeCss}
/* ===== documentation layout (uses the system's own tokens) ===== */
html,body{height:auto}
.ds{display:grid;grid-template-columns:250px 1fr;min-height:100vh}
.ds-nav{position:sticky;top:0;height:100vh;overflow-y:auto;background:var(--panel);border-right:1px solid var(--line);padding:18px 12px;font-size:13px}
.ds-nav a{display:block;padding:4px 10px;border-radius:6px;color:var(--text);text-decoration:none}
.ds-nav a:hover{background:var(--panel-2)}
.ds-nav .sub{padding-left:22px;color:var(--muted);font-size:12.5px}
.ds-main{padding:0 40px 80px;max-width:1240px}
.ds-hero{margin:0 -40px 28px;padding:44px 40px 36px;background:var(--cffy-theme-primary-a40);color:#fff;border-bottom:4px solid var(--brand)}
.ds-hero h1{margin:6px 0 6px;font-size:34px;letter-spacing:-.02em}.ds-hero p{margin:0;color:var(--cffy-theme-surface-tonal-a0);max-width:760px}
.ds-cpgt{float:right;background:#fff;border-radius:10px;padding:10px 14px;margin-left:24px}.ds-cpgt img{display:block;width:180px;height:auto}
.ds-hero .k{font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:var(--cffy-theme-surface-tonal-a20)}
.ds-meta{display:flex;gap:8px;flex-wrap:wrap;margin-top:16px}.ds-meta span{background:rgba(255,255,255,.14);border-radius:99px;padding:3px 10px;font-size:12px}
section.ds-s{padding-top:26px;scroll-margin-top:10px}
section.ds-s>h2{font-size:22px;margin:0 0 4px;letter-spacing:-.015em}section.ds-s>p.lead{margin:0 0 16px;color:var(--muted);max-width:820px}
h3.ds-h{font-size:15px;margin:22px 0 8px}
.ds-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px}
.ds-chip{border:1px solid var(--line);border-radius:10px;overflow:hidden;background:var(--panel)}
.ds-chip .c{height:56px}.ds-chip .t{padding:6px 8px;font-size:11.5px}.ds-chip code{font-size:11px}
.ds-sw{display:inline-block;width:16px;height:16px;border-radius:4px;border:1px solid rgba(0,0,0,.12);vertical-align:middle;margin-right:6px}
.ds-pair{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.ds-panel{border:1px solid var(--line);border-radius:12px;padding:16px;background:var(--bg);color:var(--text);font:14.5px/1.5 var(--sans);min-width:0}
.ds-panel>.ds-tl{font-size:11px;text-transform:uppercase;letter-spacing:.08em;color:var(--faint);margin-bottom:10px}
.ds-spec{margin:18px 0 8px}.ds-spec h3{margin:0 0 2px;font-size:16px}.ds-spec p{margin:0 0 10px;color:var(--muted);max-width:860px}
details.ds-code{margin-top:6px}details.ds-code summary{cursor:pointer;color:var(--muted);font-size:12.5px}
details.ds-code pre{background:var(--panel-2);border:1px solid var(--line);border-radius:8px;padding:10px;overflow:auto;white-space:pre-wrap;word-break:break-word;font-size:12px}
.ds-static{position:static!important;transform:none!important;inset:auto!important;width:auto!important;max-height:none!important;animation:none!important;box-shadow:var(--shadow)!important;z-index:auto!important}
.drawer.ds-static{min-height:0}.jobs-tray.ds-static{width:360px;max-width:100%}
.ds-type-row{display:grid;grid-template-columns:90px 1fr 220px;gap:12px;align-items:baseline;padding:8px 0;border-bottom:1px solid var(--line)}
.ds-bar{height:10px;background:var(--accent);border-radius:3px}
table.t td code{font-size:11.5px}
.ds-icon{display:grid;place-items:center;gap:6px;padding:14px 6px;border:1px solid var(--line);border-radius:10px;background:var(--panel);font-size:11.5px}.ds-icon svg{width:24px;height:24px}
.ds-note{border-left:3px solid var(--brand);padding:8px 12px;background:var(--accent-soft);border-radius:0 8px 8px 0;margin:10px 0;font-size:13.5px}
@media (max-width:900px){.ds{grid-template-columns:1fr}.ds-nav{display:none}.ds-pair{grid-template-columns:1fr}.ds-main{padding:0 18px 60px}.ds-hero{margin:0 -18px 20px;padding:30px 18px}}
@media print{.ds{display:block}.ds-nav{display:none}.ds-pair{grid-template-columns:1fr 1fr}section.ds-s{break-inside:avoid-page}}
</style>
</head>
<body>
<div class="ds">
<nav class="ds-nav" aria-label="Contents"><div class="brand" style="padding:2px 8px 14px"><img src="data:image/svg+xml;base64,${Buffer.from(favicon).toString('base64')}" alt="" width="26" height="26"><div>Design System<small>v${VERSION}</small></div></div>
${toc.map(([id, t]) => `<a href="#${id}"${t.startsWith('—') ? ' class="sub"' : ''}>${esc(t.replace(/^— /, ''))}</a>`).join('\n')}
</nav>
<main class="ds-main">
<header class="ds-hero" id="overview">${cpgt ? `<a class="ds-cpgt" href="https://clearpointgt.in/" target="_blank" rel="noopener noreferrer"><img src="data:image/png;base64,${cpgt}" alt="Clearpoint Global Technologies"></a>` : ''}<div class="k">Claude Code Manager · by Clearpoint Global Technologies (CPGT)</div><h1>Design System v${VERSION}</h1>
<p>The complete visual language of the Claude Code Manager dashboard: foundations, tokens, components, patterns and guidance. Generated from the application source, so every value and specimen here is exactly what the app ships.</p>
<div class="ds-meta"><span>Version ${VERSION}</span><span>App ${esc(pkg.version)}</span><span>Source ${hash}</span><span>Generated ${generated.slice(0, 10)}</span><span>${palette.length} palette tokens · ${semantic.length} semantic tokens · ${Object.keys(icons).length} icons · ${specs.length} components</span></div></header>

<section class="ds-s" id="principles"><h2>Principles</h2><p class="lead">What the interface optimises for. Use these to decide anything this document does not cover.</p>
<div class="ds-grid" style="grid-template-columns:repeat(auto-fill,minmax(260px,1fr))">
${[['Calm and dense', 'Operators scan hundreds of plugins and findings. Information density is high, decoration is low: one accent colour, quiet surfaces, tabular numbers.'],
    ['Safe by default', 'Destructive actions are red, need typed confirmation and go to the trash. Disabled-by-role controls stay visible with a reason, so the UI explains itself.'],
    ['Explainable', 'Every number can be opened: a score shows its breakdown, a badge has a tooltip, a finding links to file and line.'],
    ['Accessible', 'Text and buttons use the darker palette steps so they meet WCAG AA; colour is never the only signal; every control is keyboard reachable with a visible focus ring.'],
    ['Local and self-contained', 'No CDN, no external fonts, no inline scripts: Figtree ships with the app, and a strict Content-Security-Policy applies to every page.'],
    ['One theme, two modes', 'Light and dark come from the same palette. Components never hard-code colours; they use semantic tokens.']]
    .map(([t, d]) => `<div class="card card-pad"><h3>${t}</h3><div class="small muted">${d}</div></div>`).join('')}
</div></section>

<section class="ds-s" id="color"><h2>Colour palette</h2><p class="lead">The <code>cffy</code> palette: raw colour steps from <code>a0</code> (lightest or brand) to <code>a50</code>. Components never use these directly; they use the semantic tokens below.</p>
${Object.entries(groups).map(([g, keys]) => `<h3 class="ds-h">${esc(g.replace(/-/g, ' '))}</h3><div class="ds-grid">${keys.map(k => { const c = resolve(light[k], light); const w = c ? contrast(c, { r: 255, g: 255, b: 255 }) : 0, b = c ? contrast(c, { r: 0, g: 0, b: 0 }) : 0; return `<div class="ds-chip"><div class="c" style="background:${esc(light[k])}"></div><div class="t"><code>${esc(k.replace('--cffy-theme-', ''))}</code><br><b>${esc(hex(c))}</b><br><span class="faint">on white ${w.toFixed(1)} · on black ${b.toFixed(1)}</span></div></div>`; }).join('')}</div>`).join('')}
</section>

<section class="ds-s" id="semantic"><h2>Semantic tokens</h2><p class="lead">What components actually use. Each token is defined once for light and overridden for dark (<code>:root[data-theme=dark]</code> and <code>prefers-color-scheme: dark</code>). Values are resolved, including <code>color-mix()</code>.</p>
<div class="card"><div class="table-wrap"><table class="t"><thead><tr><th>Token</th><th>Role</th><th>Light</th><th>Dark</th></tr></thead><tbody>
${semantic.filter(k => colorish(k)).map(k => `<tr><td><code>${esc(k)}</code></td><td class="small muted">${esc(ROLE[k] || '')}</td><td>${swatch(k, light)}<code>${esc(hex(resolve(light[k], light)))}</code><div class="small faint">${esc(light[k])}</div></td><td>${swatch(k, dark)}<code>${esc(hex(resolve(dark[k], dark)))}</code><div class="small faint">${esc(dark[k] !== light[k] ? dark[k] : 'same as light')}</div></td></tr>`).join('\n')}
</tbody></table></div></div></section>

<section class="ds-s" id="contrast"><h2>Accessibility &amp; contrast</h2><p class="lead">WCAG 2.x contrast of the text/background pairs the components use, computed from the resolved tokens (translucent tints are composited over the panel). AA needs 4.5:1 for body text, 3:1 for large text (≥ 18.66px bold or 24px).</p>
${failing.length ? `<div class="callout warn"><b>${failing.length} pair(s) below AA for body text:</b> ${failing.map(f => `${esc(f.label)} (${f.theme}, ${f.ratio.toFixed(2)}:1)`).join(' · ')}. Use these only for secondary or large text, or darken them in a later version.</div>` : '<div class="callout">Every measured pair meets AA in both themes.</div>'}
<div class="ds-pair">${[['Light', cLight], ['Dark', cDark]].map(([t, rows]) => `<div class="card"><div class="table-wrap"><table class="t"><thead><tr><th>${t} theme</th><th>Sample</th><th class="num">Ratio</th><th>WCAG</th></tr></thead><tbody>${rows.map(r => `<tr><td><div class="cell-title">${esc(r.label)}</div><div class="small faint"><code>${esc(r.fgT)}</code> on <code>${esc(r.bgT)}</code></div></td><td><span style="background:${r.bg};color:${r.fg};padding:3px 8px;border-radius:6px;font-weight:550">Aa 123</span></td>${ratioCell(r)}</tr>`).join('')}</tbody></table></div></div>`).join('')}</div>
<h3 class="ds-h">Other accessibility rules</h3><ul class="small">
<li>Focus: every interactive element shows <code>:focus-visible</code> as a 2px <code>--accent</code> outline with 2px offset.</li>
<li>Status is never colour-only: badges carry words (“healthy”, “3 issues”, “critical risk”), dots sit next to a status word.</li>
<li>Icons are decorative (<code>aria-hidden</code>); icon-only buttons have an <code>aria-label</code> (Close, Copy).</li>
<li>Dialogs and drawers use <code>role="dialog"</code> with an accessible name; Escape closes the top-most overlay; the first field gets focus.</li>
<li>Toasts are announced through an <code>aria-live="polite"</code> region; errors also stay inline where they happened.</li>
<li>Tables keep real <code>&lt;th&gt;</code> headers; switches and row checkboxes carry an <code>aria-label</code> naming the item.</li>
</ul></section>

<section class="ds-s" id="type"><h2>Typography</h2><p class="lead"><b>Figtree</b> (variable, weights 300–900, SIL OFL, bundled in <code>public/fonts</code>) with Arial/Helvetica as fallback. Base size <b>14.5px / 1.5</b>. Monospace: the platform UI monospace stack at 12.5px for paths, IDs, commands and file editors.</p>
<div class="card card-pad">${[300, 400, 550, 600, 650, 700, 750].map(w => `<div class="ds-type-row"><span class="small muted">weight ${w}</span><span style="font-weight:${w};font-size:20px">Manage every plugin and skill</span><span class="small faint">${{ 300: 'not used in UI', 400: 'body', 550: 'labels, table headers, cell titles', 600: 'buttons (primary), emphasis', 650: 'page titles, active nav, stats', 700: 'stride letters, avatar', 750: 'gauge score' }[w]}</span></div>`).join('')}</div>
<h3 class="ds-h">Type scale (every font-size in app.css)</h3>
<div class="card card-pad">${fontSizes.map(([px, n]) => `<div class="ds-type-row"><span class="small muted">${px}px · ${n}×</span><span style="font-size:${px}px;line-height:1.25">Claude Code Manager</span><span class="small faint">${esc(TYPE_USE[px] || '')}</span></div>`).join('')}</div>
<h3 class="ds-h">Rules</h3><ul class="small"><li>Headings use negative letter-spacing (−.01 to −.03em); uppercase labels use +.06em and 11–12px.</li><li>Numbers in stats and tables use <code>font-variant-numeric: tabular-nums</code>.</li><li>Sentence case everywhere, including buttons and headings.</li></ul></section>

<section class="ds-s" id="space"><h2>Spacing, radius &amp; elevation</h2><p class="lead">The spacing values actually used for padding, margin and gap, with how often each appears. Prefer the frequent ones.</p>
<div class="card card-pad">${spacing.filter(([v]) => v > 0).map(([v, n]) => `<div class="row small" style="margin:3px 0"><span style="width:60px" class="mono">${v}px</span><div class="ds-bar" style="width:${Math.min(v * 6, 400)}px"></div><span class="faint">${n}×</span></div>`).join('')}</div>
<h3 class="ds-h">Radius</h3><div class="row">${radii.map(([v, n]) => `<div style="width:84px;height:60px;border:2px solid var(--accent);border-radius:${v}px;display:grid;place-items:center" class="small">${v}px<span class="faint">${n}×</span></div>`).join('')}</div>
<p class="small muted">Tokens: <code>--radius</code> ${esc(light['--radius'])} (cards, modals) · <code>--radius-sm</code> ${esc(light['--radius-sm'])} (buttons, inputs, callouts) · 99px for pills (badges).</p>
<h3 class="ds-h">Elevation</h3><div class="ds-pair"><div class="card card-pad">Card · <code>--shadow</code><div class="small faint">${esc(light['--shadow'])}</div></div><div class="card card-pad" style="box-shadow:0 20px 60px rgba(0,0,0,.3)">Modal / drawer<div class="small faint">0 20px 60px rgba(0,0,0,.3) · drawer −10px 0 40px rgba(0,0,0,.18)</div></div></div>
<h3 class="ds-h">Layers (z-index)</h3><div class="card"><table class="t"><thead><tr><th>Selector</th><th class="num">z-index</th></tr></thead><tbody>${zLayers.map(([s, z]) => `<tr><td><code>${esc(s)}</code></td><td class="num">${z}</td></tr>`).join('')}</tbody></table></div></section>

<section class="ds-s" id="layout"><h2>Layout &amp; breakpoints</h2><p class="lead">A fixed sidebar and a scrolling main column. Pages are centred at a readable maximum width.</p>
<div class="card card-pad small"><dl class="kv"><dt>Shell</dt><dd>grid: <code>232px 1fr</code>, full viewport height; sidebar scrolls on its own</dd><dt>Page</dt><dd>max-width 1280px, padding 24px 32px 64px</dd><dt>Page head</dt><dd>title (22px/650) + one-line description, actions right-aligned</dd><dt>Toolbar</dt><dd>search (max 320px) + filters + count on the right, 8px gaps</dd><dt>Stats</dt><dd><code>repeat(auto-fit, minmax(180px, 1fr))</code>, 12px gap</dd><dt>Two columns</dt><dd><code>.grid-2</code> 1fr 1fr, 16px gap</dd><dt>Drawer</dt><dd>min(760px, 96vw); wide reports min(1120px, 98vw)</dd><dt>Modal</dt><dd>min(560px, 94vw); wide min(820px, 96vw); max 80vh</dd><dt>Breakpoints</dt><dd>${breakpoints.map(b => `<code>${b}px</code>`).join(' · ')}: below 1000px the sidebar hides and two-column grids stack</dd></dl></div></section>

<section class="ds-s" id="motion"><h2>Motion</h2><p class="lead">Short and functional: overlays fade or slide in once; nothing loops except progress (spinner, running-job pulse).</p>
<div class="card card-pad small"><dl class="kv"><dt>Keyframes</dt><dd>${motion.map(m => `<code>${esc(m)}</code>`).join(' · ')}</dd><dt>Durations</dt><dd>${durations.map(d => `<code>${esc(d)}</code>`).join(' · ')}</dd><dt>Usage</dt><dd>fade .12s (backdrop, modal) · slide .16s ease-out (drawer) · slide-down .14s (bulk bar) · switch .15s · spin .7s linear (spinner) · pulse 1s (running job)</dd></dl></div></section>

<section class="ds-s" id="icons"><h2>Iconography</h2><p class="lead">${Object.keys(icons).length} line icons on a 24×24 grid, 1.8px stroke, round caps and joins, drawn with <code>currentColor</code> so they take the text colour. Rendered at 15–17px. Defined in <code>public/app.js</code> (<code>ICONS</code>) and created with <code>icon(name)</code>.</p>
<div class="ds-grid" style="grid-template-columns:repeat(auto-fill,minmax(104px,1fr))">${Object.entries(icons).map(([n, d]) => `<div class="ds-icon">${ICON(d).replace('width="16" height="16"', 'width="24" height="24"')}<code>${esc(n)}</code></div>`).join('')}</div></section>

<section class="ds-s" id="components"><h2>Components</h2><p class="lead">Every component, rendered live with the app's CSS, in the light and dark theme. Expand “HTML” for the exact markup and classes.</p>
${specs.map(([id, title, desc, markup]) => `<div class="ds-spec" id="c-${id}"><h3>${esc(title)}</h3><p>${esc(desc)}</p><div class="ds-pair"><div class="ds-panel ds-light"><div class="ds-tl">Light</div>${markup}</div><div class="ds-panel ds-dark"><div class="ds-tl">Dark</div>${markup}</div></div><details class="ds-code"><summary>HTML</summary><pre><code>${esc(markup.replace(/<svg[\s\S]*?<\/svg>/g, '<svg>…</svg>').replace(/></g, '>\n<'))}</code></pre></details></div>`).join('\n')}
</section>

<section class="ds-s" id="patterns"><h2>Patterns</h2><p class="lead">How components combine into the app's recurring flows.</p>
<div class="ds-grid" style="grid-template-columns:repeat(auto-fill,minmax(320px,1fr))">
${[['Page anatomy', 'Page head (title, one-line purpose, actions) → optional tabs → toolbar (search, filters, count) → card with a table. Clicking a row opens a drawer; actions in the row stop propagation.'],
    ['Destructive action', 'Danger button → modal that names the consequence → typed confirmation of the item name (policy can turn this off) → background job or move to trash → toast → list refresh. Every step is audit-logged.'],
    ['Role gating', 'Controls a role cannot use are rendered disabled with the tooltip “Requires operator role”. The server enforces the same rule on every endpoint; the UI only explains it.'],
    ['Background jobs', 'CLI operations return a job immediately. The job tray shows progress; finishing triggers a toast (success or failure) and refreshes the page.'],
    ['Immediate toggles', 'Switches call the server on change; on error the switch flips back and a toast explains why.'],
    ['Explainable scores', 'Score → gauge → “why this rating” sentences → breakdown table with file:line evidence → findings → threat model → frameworks. Every level links to the next.'],
    ['Exports', 'One Export dialog per area: choose what to include and the format (ZIP, JSON, Markdown, CSV, Excel, PDF). Security reports export as Markdown, JSON or PDF; the posture page exports the deep PDF report.'],
    ['Errors', 'Errors show where they happened (callout in the drawer or page) and as a toast. Messages say what to do next, e.g. “Run claude auth login, then try again.”']]
    .map(([t, d]) => `<div class="card card-pad"><h3>${t}</h3><div class="small muted">${d}</div></div>`).join('')}
</div></section>

<section class="ds-s" id="api"><h2>UI building blocks (app.js)</h2><p class="lead">The UI is plain DOM built with small helpers, never <code>innerHTML</code> with data (XSS-safe under a strict CSP). New screens should be composed from these.</p>
<div class="card"><table class="t"><thead><tr><th>Helper</th><th>Purpose</th></tr></thead><tbody>
${[['h(tag, attrs, ...children)', 'Create an element; on* attributes become listeners; children are nodes or text (never parsed as HTML).'], ['icon(name)', 'Inline SVG icon from ICONS.'], ['btn(label, onClick, { cls, role, ic, title })', 'Button with optional icon; disabled with a reason when the user lacks the role.'], ['gated(role, el)', 'Disable any control the current role cannot use.'], ['pageHead(title, sub, actions)', 'Page title block with right-aligned actions.'], ['tabs(items, active, onPick)', 'Tab bar (role=tablist).'], ['table(cols, rows, { onRow, empty, rowClass })', 'Data table with an empty state; cols = { label, render, num, cls }.'], ['titled(title, sub)', 'Cell with a bold title and a clamped muted sub-line.'], ['field(label, input, hint)', 'Form field.'], ['modal({ title, body, actions, wide })', 'Dialog above everything; focuses its first field.'], ['drawer({ title, sub, body, foot, wide })', 'Right-hand details panel.'], ['confirmDanger({ title, message, expect, cta, extra })', 'Typed confirmation; resolves with the confirm text or null.'], ['toast(msg, bad)', 'Transient message; bad for errors.'], ['riskBadge(level) · scopeBadge(scope, path) · reviewBadge(rv)', 'Domain badges.'], ['exportDialog({ types, ids, title })', 'Inventory export dialog.'], ['trackJob(job, onDone)', 'Follow a background job in the tray.']]
    .map(([n, d]) => `<tr><td><code>${esc(n)}</code></td><td class="small">${esc(d)}</td></tr>`).join('')}
</tbody></table></div></section>

<section class="ds-s" id="voice"><h2>Content &amp; voice</h2><p class="lead">Plain, specific, calm.</p>
<div class="ds-pair"><div class="card card-pad small"><h3>Do</h3><ul><li>Sentence case: “Install from source”, “Export selected”.</li><li>Say what happens: “Moves the folder to trash; you can restore it from Security → Trash.”</li><li>Name the item in confirmations: “Uninstall code-review?”.</li><li>Give the fix in errors: “Run <code>claude auth login</code>, then try again.”</li><li>Use numbers with units and context: “12 files · 3 scripts · 2 hooks”.</li></ul></div>
<div class="card card-pad small"><h3>Don't</h3><ul><li>Title Case Buttons or ALL CAPS (except tiny section labels).</li><li>Vague verbs: “Process”, “Handle”, “Manage item”.</li><li>Blame: “You entered an invalid value”. Prefer “Enter the email of a Claude account”.</li><li>Colour-only status, or icons without a label.</li><li>Promise safety: a low score “is not a guarantee”.</li></ul></div></div></section>

<section class="ds-s" id="index"><h2>CSS class index</h2><p class="lead">All ${classIndex.length} classes defined in <code>app.css</code>, grouped by the section of the stylesheet they live in.</p>
${Object.entries(classIndex.reduce((a, c) => ((a[c.section] = a[c.section] || []).push(c.cls), a), {})).map(([sec, list]) => `<h3 class="ds-h">${esc(sec)}</h3><div class="tags">${list.map(c => `<span class="tag">.${esc(c)}</span>`).join('')}</div>`).join('')}
</section>

<section class="ds-s" id="tokens"><h2>Token reference</h2><p class="lead">Every custom property in <code>app.css</code>, as written in the source.</p>
<div class="card"><div class="table-wrap"><table class="t"><thead><tr><th>Property</th><th>Light (source)</th><th>Dark override</th></tr></thead><tbody>
${Object.keys(light).map(k => `<tr><td><code>${esc(k)}</code></td><td><code>${esc(light[k])}</code></td><td>${dark[k] !== light[k] ? `<code>${esc(dark[k])}</code>` : '<span class="faint">—</span>'}</td></tr>`).join('\n')}
</tbody></table></div></div></section>

<section class="ds-s" id="changelog"><h2>Versioning &amp; roadmap</h2>
<div class="card"><table class="t"><thead><tr><th>Version</th><th>Date</th><th>Notes</th></tr></thead><tbody><tr><td><b>v${VERSION}</b></td><td>${generated.slice(0, 10)}</td><td>CPGT branding: Clearpoint Global Technologies logo (light: transparent, dark: on its black plate) on the sign-in card, sidebar, PDF report covers and this document; trademark notice; link to clearpointgt.in. New patterns: origin badges, response (XDR) panel, single sign-on button.</td></tr><tr><td>v1.0</td><td>—</td><td>Baseline: cffy palette, Figtree, light and dark themes, ${specs.length} components, security visualisations, export dialogs. Generated from source ${hash}.</td></tr></tbody></table></div>
<div class="ds-note"><b>Planned:</b> alignment with the corporate CPGT design system: CPGT colour tokens mapped onto the semantic layer (so components need no changes). See <code>TODO.md</code>.</div>
<p class="ds-note">CPGT and the Clearpoint Global Technologies logo are trademarks of Clearpoint Global Technologies. Use the supplied files in <code>public/brand/</code> unmodified; keep clear space of at least the height of the “C” mark around the logo, and place it on white or on its black plate, never directly on coloured backgrounds.</p>
<p class="small faint">Regenerate: <code>npm run design-system</code>, or download it in the dashboard from the sidebar (Design system). Fonts: Figtree, SIL Open Font License 1.1.</p></section>
</main></div>
</body></html>`;
  return { html, filename: `claude-code-manager-design-system-v${VERSION}.html`, version: VERSION, hash, failing };
}

const ROLE = {
  '--bg': 'Page background', '--panel': 'Cards, sidebar, drawers, inputs', '--panel-2': 'Table headers, hover, code blocks', '--line': 'Borders and dividers', '--line-2': 'Control borders',
  '--text': 'Body text', '--muted': 'Secondary text', '--faint': 'Tertiary text, timestamps', '--accent': 'Links, active states', '--accent-strong': 'Primary button fill',
  '--accent-hover': 'Primary button hover', '--accent-ink': 'Text on primary', '--accent-soft': 'Selected rows, user messages, tints', '--brand': 'Brand marks, active underline',
  '--ok': 'Success indicator', '--ok-ink': 'Success text', '--ok-soft': 'Success tint', '--warn': 'Warning indicator', '--warn-ink': 'Warning text', '--warn-soft': 'Warning tint',
  '--bad': 'Danger indicator', '--bad-ink': 'Danger text', '--bad-soft': 'Danger tint', '--info': 'Info indicator', '--info-ink': 'Info text', '--info-soft': 'Info tint',
};
const TYPE_USE = { 11: 'uppercase nav labels, mono tags', 11.5: 'badges', 12: 'section titles, hints, metadata', 12.5: 'secondary text, code, mono', 13: 'small buttons, lists, callouts', 13.5: 'toasts', 14: 'card titles', 15: 'sign-in button, finding titles', 16: 'stride letter', 17: 'drawer and modal titles', 18: 'stride counts', 20: 'login title', 22: 'page titles', 26: 'stat values', 44: 'risk gauge score' };

module.exports = { build, resolve, contrast, VERSION };
