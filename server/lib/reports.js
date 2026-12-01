/**
 * Document exports built on pdf.js and xlsx.js:
 *   - per-item security report (PDF)
 *   - deep security report for the whole fleet (PDF): posture, every item, method appendix
 *   - inventory of plugins / skills / marketplaces / catalog (PDF and Excel)
 */
const path = require('path');
const { PdfDoc, wrap } = require('./pdf');
const { workbook } = require('./xlsx');
const security = require('./security');
const FW = require('./frameworks');

const LEVEL_FILL = { critical: '#c81e1a', high: '#d4561a', medium: '#b87d00', low: '#2f7d12', info: '#1f6fb8', 'n/a': '#8a9082' };
const REVIEW_LABEL = { unreviewed: 'Unreviewed', accepted: 'Risk accepted', mitigated: 'Mitigated', 'needs-action': 'Needs action', changed: 'Changed since review' };
const STRIDE_NAMES = { S: 'Spoofing', T: 'Tampering', R: 'Repudiation', I: 'Information disclosure', D: 'Denial of service', E: 'Elevation of privilege' };
const DISCLAIMER = 'Heuristic static analysis. It shows what to review and why; it cannot prove a package is safe or malicious, and a low score is not a guarantee. Every point traces back to a file and line, so each finding can be verified.';
const pill = (text, level) => ({ text, fill: LEVEL_FILL[level] || LEVEL_FILL['n/a'], color: '#ffffff' });
const stamp = d => new Date(d).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';

/* ================= security: building blocks ================= */
function gauge(doc, score, level) {
  const x = doc.m.l, w = doc.contentW, max = 120;
  doc.ensure(78);
  const top = doc.y;
  doc.drawText(String(score), x, top, { font: 'F2', size: 34, color: LEVEL_FILL[level] });
  doc.pill(`${level.toUpperCase()} RISK`, x + 80, top + 6, { fill: LEVEL_FILL[level], color: '#ffffff', size: 10 });
  doc.drawText('Open-ended score · thresholds 20 / 50 / 80', x + 80, top + 24, { size: 8.5, color: doc.theme.muted });
  const by = top + 46;
  for (const [l, a, b] of [['low', 0, 20], ['medium', 20, 50], ['high', 50, 80], ['critical', 80, max]]) doc.rect(x + a / max * w, by, (b - a) / max * w, 9, { fill: LEVEL_FILL[l] });
  const mx = x + Math.min(score, max) / max * w;
  doc.rect(mx - 1.5, by - 4, 3, 17, { fill: '#141414' });
  for (const [label, v] of [['0', 0], ['medium 20', 20], ['high 50', 50], ['critical 80', 80], ['120+', max]]) {
    const tx = Math.min(x + v / max * w, x + w - 22);
    doc.drawText(label, tx, by + 14, { size: 7, color: doc.theme.muted });
  }
  doc.y = by + 30;
}

function heatmap(doc, threats) {
  const ap = threats.filter(t => t.applicable);
  const cw = 70, ch = 30, x0 = doc.m.l + 40;
  doc.ensure(ch * 3 + 40);
  const top = doc.y;
  const shade = { 1: '#dff3d6', 2: '#c9eab9', 3: '#f8e2b0', 4: '#f8e2b0', 6: '#f6c4bd', 9: '#ef9a92' };
  doc.drawText('Impact', doc.m.l, top + ch * 1.3, { size: 8, color: doc.theme.muted });
  ['H', 'M', 'L'].forEach((imp, row) => ['L', 'M', 'H'].forEach((lik, col) => {
    const v = { L: 1, M: 2, H: 3 }[lik] * { L: 1, M: 2, H: 3 }[imp];
    const x = x0 + col * (cw + 3), y = top + row * (ch + 3);
    doc.rect(x, y, cw, ch, { fill: shade[v] });
    const ids = ap.filter(t => t.likelihood === lik && t.impact === imp).map(t => t.id.replace('TM-', ''));
    doc.drawText(ids.length ? ids.join(' ') : '', x + 4, y + 4, { font: 'F2', size: 8 });
    if (col === 0) doc.drawText(imp, x0 - 12, y + ch / 2 - 4, { font: 'F2', size: 8, color: doc.theme.muted });
    if (row === 2) doc.drawText(lik, x + cw / 2 - 3, y + ch + 3, { font: 'F2', size: 8, color: doc.theme.muted });
  }));
  doc.drawText('Likelihood ->', x0 + cw, top + 3 * (ch + 3) + 14, { size: 8, color: doc.theme.muted });
  // Legend to the right
  const lx = x0 + 3 * (cw + 3) + 24;
  let ly = top;
  doc.drawText('Cell numbers are threat IDs (TM-nn). Risk = likelihood x impact.', lx, ly, { size: 8, color: doc.theme.muted }); ly += 14;
  for (const t of ap) { doc.drawText(`${t.id}  ${t.title}`.slice(0, 70), lx, ly, { size: 8 }); ly += 11; if (ly > top + 3 * ch + 30) break; }
  doc.y = Math.max(top + 3 * (ch + 3) + 28, ly + 6);
}

const tagText = t => `${t.fw === 'cwe' ? `CWE-${t.id}` : t.id}${t.name && t.fw !== 'ai600' && t.fw !== 'stride' ? ` ${t.name}` : ''}`;

/** Everything about one item: the content of every tab of the dashboard's item report. */
function renderItem(doc, item, r, review, { files = true, level1 = true } = {}) {
  const H = level1 ? 1 : 2, H2 = level1 ? 2 : 3;
  doc.heading(item.name, H);
  doc.kv([
    ['Kind / scope', `${item.kind} · ${item.scope}${item.projectPath ? ` (${item.projectPath})` : ''}`],
    ['Source', item.marketplace || item.source || 'Local / unknown'],
    ['Version', item.version ? `${item.version}${item.commit ? ` @ ${String(item.commit).slice(0, 12)}` : ''}` : null],
    ['Path', r.path],
    ['Scanned', `${stamp(r.scannedAt)} · method v${r.methodVersion}`],
    ['Review', `${REVIEW_LABEL[review?.status || 'unreviewed']}${review?.by ? ` by ${review.by} on ${stamp(review.at)}` : ''}${review?.stale ? ` (reviewed at score ${review.score})` : ''}`],
    review?.note ? ['Review note', review.note] : null,
  ]);
  gauge(doc, r.score, r.level);
  doc.heading('Why this rating', H2, { bookmark: false });
  doc.bullets(r.explanation);

  doc.heading('What it can do', H2, { bookmark: false });
  doc.table([{ label: 'Files', align: 'right' }, { label: 'Scripts', align: 'right' }, { label: 'Hooks', align: 'right' }, { label: 'MCP servers', align: 'right' }, { label: 'Network in code' }, { label: 'Bash pre-approved' }],
    [[r.files, r.scripts, r.hookList.length, r.mcpServers.length, r.network ? 'yes' : 'no', r.bashTool ? 'yes' : 'no']], { zebra: null });
  if (r.hookList.length) {
    doc.heading('Hooks (run automatically)', H2, { bookmark: false });
    doc.table([{ label: 'Event', w: 1 }, { label: 'Matcher', w: 0.8 }, { label: 'Command', w: 3.2, mono: true }, { label: 'Defined in', w: 1.1 }], r.hookList.map(h => [h.event, h.matcher, h.command, h.source]));
  }
  if (r.mcpServers.length) {
    doc.heading('MCP servers', H2, { bookmark: false });
    doc.table([{ label: 'Server', w: 1 }, { label: 'Transport', w: 0.8 }, { label: 'Target', w: 3, mono: true }, { label: 'TLS', w: 0.7 }],
      r.mcpServers.map(m => [m.name, m.remote ? `remote ${m.transport}` : 'local process', m.target, m.tls == null ? '—' : m.tls ? pill('https', 'low') : pill('plain http', 'critical')]));
  }

  doc.heading('How the score works', H2, { bookmark: false });
  doc.text(`Score = capability points + for each finding type, rule weight × context multiplier of its strongest occurrence. Quoted or described mentions are multiplied by ${r.mentionMultiplier}. A critical behaviour in executable code sets a floor of "high".`, { size: 8.5, color: doc.theme.muted });
  doc.table([{ label: 'Factor', w: 2 }, { label: 'Evidence', w: 2.6 }, { label: 'Base', w: 0.5, align: 'right' }, { label: '× Context', w: 0.7, align: 'right' }, { label: 'Points', w: 0.6, align: 'right' }],
    [...r.breakdown.map(b => [{ text: b.factor, bold: true }, `${b.evidence}${b.context ? ` (${b.context}${b.mention ? (b.described ? ', described' : ', quoted') : ''}${b.others ? `, +${b.others} more not counted` : ''})` : ''}`, b.base, b.mult, { text: b.points, bold: true }]),
      [{ text: 'Total', bold: true }, r.floorApplied ? 'Severity floor applied' : '', '', '', { text: r.score, bold: true }]]);

  doc.heading(`Findings (${r.rules.length})`, H2, { bookmark: false });
  if (!r.rules.length) doc.text('No risky patterns found. Capabilities may still contribute to the score.', { color: doc.theme.muted });
  for (const f of r.rules) {
    doc.ensure(60);
    const w = doc.pill(f.severity.toUpperCase(), doc.m.l, doc.y, { fill: LEVEL_FILL[f.severity], color: '#ffffff' });
    doc.drawText(`${f.title} — ${f.points} pts · ${f.total} match${f.total === 1 ? '' : 'es'}`, doc.m.l + w + 6, doc.y, { font: 'F2', size: 10 });
    doc.y += 16;
    if (f.mentionsOnly && f.severity !== 'info') doc.text('Only seen in docs, tests or quoted text: likely a false positive. Verify before acting.', { size: 8.5, color: '#b87d00' });
    doc.text(`Why it matters: ${f.why}`, { size: 9 });
    doc.text(`Fix: ${f.fix}`, { size: 9 });
    doc.text(`Mapped to: ${f.tags.map(tagText).join(' · ')}`, { size: 8, color: doc.theme.muted });
    doc.table([{ label: 'Location', w: 1.6, mono: true }, { label: 'Context', w: 0.8 }, { label: 'Line', w: 3.4, mono: true }, { label: 'Pts', w: 0.45, align: 'right' }],
      f.occurrences.slice(0, 25).map(o => [`${o.file}${o.line ? `:${o.line}` : ''}`, `${o.context}${o.mention ? (o.described ? ' · described' : ' · quoted') : ''}`, o.excerpt, o.points]), { size: 7.5, maxLines: 4 });
    if (f.total > 25) doc.text(`…and ${f.total - 25} more occurrences (see the JSON report).`, { size: 8, color: doc.theme.muted });
  }

  doc.heading('Threat model (STRIDE)', H2, { bookmark: false });
  heatmap(doc, r.threats);
  doc.table([{ label: 'ID', w: 0.5 }, { label: 'STRIDE', w: 0.9 }, { label: 'Threat', w: 2.6 }, { label: 'L × I', w: 0.5 }, { label: 'Risk', w: 0.6 }],
    r.threats.map(t => [{ text: t.id, bold: true }, `${t.stride} ${STRIDE_NAMES[t.stride]}`, t.applicable ? t.title : `${t.title} (not applicable)`, t.applicable ? `${t.likelihood} × ${t.impact}` : '—', t.applicable ? pill(t.risk, t.risk) : 'n/a']));
  for (const t of r.threats.filter(x => x.applicable)) {
    doc.ensure(70);
    doc.text(`${t.id} ${t.title} — ${t.risk} risk (likelihood ${t.likelihood}, impact ${t.impact})`, { font: 'F2', size: 9.5, after: 2 });
    doc.text(t.scenario, { size: 9, after: 2 });
    doc.bullets([...t.evidence.map(e => `Evidence: ${e}`), ...t.mitigations.map(m => `Mitigation: ${m}`)], { size: 8.5 });
    doc.text(`Mapped to: ${t.tags.map(tagText).join(' · ')}`, { size: 8, color: doc.theme.muted });
  }

  const groups = Object.entries(r.frameworks.grouped);
  if (groups.length) {
    doc.heading('Framework coverage', H2, { bookmark: false });
    doc.table([{ label: 'Framework', w: 1.2 }, { label: 'ID', w: 0.9 }, { label: 'Name', w: 2.2 }, { label: 'Triggered by', w: 2.4 }],
      groups.flatMap(([fw, list]) => list.map(t => [r.frameworks.labels[fw], { text: t.fw === 'cwe' ? `CWE-${t.id}` : t.id, link: t.url }, t.fw === 'ai600' ? t.id : t.name, t.sources.join(' · ')])), { size: 7.5 });
  }

  if (files) {
    const inv = r.inventory.slice(0, 600);
    doc.heading(`Files (${r.files})`, H2, { bookmark: false });
    doc.text(`By context: ${Object.entries(r.contextSummary).filter(([, n]) => n).map(([c, n]) => `${n} ${r.contexts[c].label.toLowerCase()}`).join(', ')}. Sorted by points.${r.inventory.length > inv.length ? ` First ${inv.length} shown.` : ''}`, { size: 8.5, color: doc.theme.muted });
    doc.table([{ label: 'File', w: 3.4, mono: true }, { label: 'Context', w: 0.8 }, { label: 'Size', w: 0.6, align: 'right' }, { label: 'Flags', w: 0.6 }, { label: 'Matches', w: 0.6, align: 'right' }, { label: 'Pts', w: 0.5, align: 'right' }],
      inv.map(x => [x.path, x.context, x.size < 1024 ? `${x.size} B` : `${(x.size / 1024).toFixed(1)} KB`, [x.executable && 'exec', x.worldWritable && 'o+w'].filter(Boolean).join(' '), x.findings, x.points]), { size: 7.5, maxLines: 3 });
  }
}

/* ================= security: documents ================= */
function itemPdf({ item, report, review }) {
  const doc = new PdfDoc({ title: `Security report: ${item.name}`, subject: 'Claude Code Manager security report', footerNote: BRAND.note, footer: `Claude Code Manager · Security report · ${item.name} · ${stamp(report.scannedAt)}` });
  coverBand(doc, 'Security report', `${item.kind === 'plugin' ? 'Plugin' : 'Skill'} ${item.name}`);
  renderItem(doc, item, report, review, { files: true, level1: true });
  doc.text(DISCLAIMER, { size: 8, color: doc.theme.muted });
  return doc.toBuffer();
}

/* CPGT trademark logo, decoded once (missing file → reports render without it). */
const BRAND = { note: '© Clearpoint Global Technologies (CPGT) · clearpointgt.in · CPGT and its logo are trademarks of Clearpoint Global Technologies.', url: 'https://clearpointgt.in/' };
let brandLogo;
function cpgtLogo() {
  if (brandLogo === undefined) {
    try { brandLogo = require('./png').decode(require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'public', 'brand', 'cpgt-logo.png'))); }
    catch { brandLogo = null; }
  }
  return brandLogo;
}

function coverBand(doc, title, subtitle) {
  doc.rect(0, 0, doc.W, 92, { fill: '#2c5e00' });
  doc.rect(0, 92, doc.W, 4, { fill: '#5fbf00' });
  const logo = cpgtLogo();
  if (logo) { // white plate so the blue/green logo keeps its contrast on the green band
    const lw = 128, lh = lw * logo.height / logo.width, px = doc.W - doc.m.r - lw - 10, py = (92 - lh - 14) / 2;
    doc.rect(px, py, lw + 20, lh + 14, { fill: '#ffffff' });
    doc.image(logo, px + 10, py + 7, lw, lh);
    doc.link(px, py, lw + 20, lh + 14, BRAND.url);
  }
  doc.drawText('CLAUDE CODE MANAGER', doc.m.l, 22, { font: 'F2', size: 8.5, color: '#cfe8b0' });
  const textW = doc.W - doc.m.l - doc.m.r - (logo ? 168 : 0);
  doc.drawText(title, doc.m.l, 34, { font: 'F2', size: 22, color: '#ffffff' });
  if (subtitle) wrap(subtitle, 'F1', 9.5, textW).slice(0, 2).forEach((ln, i) => doc.drawText(ln, doc.m.l, 62 + i * 12, { size: 9.5, color: '#e7f9d6' }));
  doc.y = 118;
}

/**
 * Deep security report: executive summary, fleet posture, every item ranked, a detailed section per item and the
 * scoring method. detail: 'risky' (medium and above) or 'all'. files: include each item's file inventory.
 */
function fleetPdf({ posture, details, user, detail = 'risky', files = false }) {
  const a = posture.aggregate;
  const doc = new PdfDoc({ title: 'Deep security report', subject: 'Claude Code Manager deep security report', footerNote: BRAND.note, footer: `Claude Code Manager · Deep security report · ${stamp(posture.scannedAt)}` });
  coverBand(doc, 'Deep security report', `Skills and plugins installed for Claude Code · generated ${stamp(posture.scannedAt)}${user ? ` for ${user}` : ''}`);

  // Executive summary
  doc.heading('Executive summary', 1);
  const risky = a.levels.critical + a.levels.high;
  doc.bullets([
    `${posture.total} items scanned (${posture.items.filter(i => i.kind === 'skill').length} skills, ${posture.items.filter(i => i.kind === 'plugin').length} plugins), ${a.files.toLocaleString('en')} files inspected.`,
    `${a.levels.critical} critical, ${a.levels.high} high, ${a.levels.medium} medium and ${a.levels.low} low risk.${risky ? ` Start with the ${risky} critical/high item${risky === 1 ? '' : 's'} listed below.` : ' No item is rated high or critical.'}`,
    `Reviews: ${a.reviewed} of ${posture.total} accepted or mitigated, ${a.needsAction} marked "needs action", ${a.changed} changed since their review.`,
    `${a.hooks.length} item(s) register hooks that run automatically; ${a.remoteMcp.length} remote MCP endpoint(s) receive data from your sessions${a.remoteMcp.filter(m => !m.tls).length ? `, ${a.remoteMcp.filter(m => !m.tls).length} without TLS` : ''}.`,
    a.exfil.length ? `${a.exfil.length} item(s) combine sensitive-data access with a network path (threat TM-04 above low likelihood): ${a.exfil.map(x => x.name).slice(0, 8).join(', ')}.` : 'No item combines credential access with a likely exfiltration path.',
  ]);
  doc.table([{ label: 'Risk level', w: 1 }, { label: 'Items', w: 0.5, align: 'right' }, { label: 'Score range', w: 1 }],
    [['critical', '≥ 80'], ['high', '50–79'], ['medium', '20–49'], ['low', '< 20']].map(([l, range]) => [pill(l, l), a.levels[l], range]), { zebra: null });

  // Ranked items
  doc.heading('All items, highest risk first', 1);
  doc.table([{ label: 'Item', w: 2.2 }, { label: 'Kind', w: 0.6 }, { label: 'Scope', w: 0.9 }, { label: 'Score', w: 0.6, align: 'right' }, { label: 'Risk', w: 0.85 }, { label: 'Top findings', w: 2.4 }, { label: 'High threats', w: 0.6, align: 'right' }, { label: 'Review', w: 0.9 }],
    posture.items.map(i => [{ text: i.name, bold: true }, i.kind, `${i.scope}${i.projectPath ? ` · ${path.basename(i.projectPath)}` : ''}`, i.score, pill(i.level, i.level), i.top.join(' · ') || '—', i.threatsHigh || '', REVIEW_LABEL[i.review.status]]), { size: 7.5, maxLines: 4 });

  // Posture
  doc.heading('Fleet posture', 1);
  doc.heading('Threat model across all items (STRIDE)', 2);
  doc.table(Object.entries(STRIDE_NAMES).map(([k, n]) => ({ label: `${k} · ${n}`, align: 'right' })), [Object.keys(STRIDE_NAMES).map(k => a.stride[k] || 0)], { zebra: null, size: 7.5 });
  doc.table([{ label: 'Threat', w: 3 }, { label: 'STRIDE', w: 0.6 }, { label: 'Items', w: 0.5, align: 'right' }, { label: 'High risk', w: 0.6, align: 'right' }],
    a.threats.map(t => [`${t.id} ${t.title}`, t.stride, t.items, t.high ? pill(String(t.high), 'critical') : '']));
  doc.heading('OWASP Top 10 for LLM Applications (2025)', 2);
  doc.table([{ label: 'ID', w: 0.5 }, { label: 'Risk', w: 2.5 }, { label: 'Items', w: 0.5, align: 'right' }], a.allOwaspLlm.map(x => [{ text: x.id, bold: true, link: FW.url('owaspLlm', x.id) }, x.name, x.items || '—']));
  doc.heading('MITRE ATLAS techniques observed', 2);
  if (a.atlas.length) doc.table([{ label: 'Technique', w: 0.9 }, { label: 'Name', w: 2.5 }, { label: 'Items', w: 0.5, align: 'right' }], a.atlas.map(x => [{ text: x.id, bold: true, link: x.url }, x.name, x.items]));
  else doc.text('None observed.', { color: doc.theme.muted });
  doc.heading('Most common findings', 2);
  doc.table([{ label: 'Finding', w: 2.6 }, { label: 'Severity', w: 0.7 }, { label: 'Items', w: 0.5, align: 'right' }, { label: 'In executable code', w: 0.9, align: 'right' }],
    a.rules.map(x => [x.title, pill(x.severity, x.severity), x.items, x.executable]));
  doc.heading('Automatic execution: items that register hooks', 2);
  if (a.hooks.length) doc.table([{ label: 'Item', w: 2 }, { label: 'Events', w: 3 }, { label: 'Hooks', w: 0.5, align: 'right' }], a.hooks.map(x => [x.name, x.events.join(', '), x.count]));
  else doc.text('No hooks.', { color: doc.theme.muted });
  doc.heading('Data leaving the machine: remote MCP endpoints', 2);
  if (a.remoteMcp.length) doc.table([{ label: 'Plugin', w: 1.4 }, { label: 'Server', w: 1 }, { label: 'Endpoint', w: 3, mono: true }, { label: 'TLS', w: 0.6 }], a.remoteMcp.map(x => [x.plugin, x.server, x.url, x.tls ? pill('https', 'low') : pill('no TLS', 'critical')]));
  else doc.text('No remote MCP servers.', { color: doc.theme.muted });

  // Per-item detail
  const order = { critical: 0, high: 1, medium: 2, low: 3 };
  const chosen = details.filter(d => detail === 'all' || order[d.report.level] <= 2).sort((x, y) => y.report.score - x.report.score);
  doc.heading(`Item details (${chosen.length}${detail === 'all' ? '' : ', medium risk and above'})`, 1, { newPage: true });
  if (!chosen.length) doc.text('No item is rated medium or above.', { color: doc.theme.muted });
  chosen.forEach((d, i) => { if (i) doc.addPage(); renderItem(doc, d.item, d.report, d.review, { files, level1: false }); });

  // Method appendix
  doc.heading('Appendix: scoring method', 1, { newPage: true });
  doc.bullets([
    'score = capability points + the sum over finding types of (rule weight × context multiplier of its strongest occurrence).',
    'Capabilities: hooks min(20, 10 + 2 × events), remote MCP 8 each (max 16), local MCP 5 each (max 10), scripts ceil(n/2) (max 15), Bash pre-approved 5.',
    'Each finding type counts once; further matches are evidence. Mentions inside strings/comments, and Markdown that describes attacks, are multiplied by 0.35.',
    'Levels: low < 20 · medium 20–49 · high 50–79 · critical ≥ 80. A critical behaviour in hook code, scripts, config or instructions is never rated below high.',
  ]);
  doc.table([{ label: 'Context', w: 1 }, { label: 'Multiplier', w: 0.6, align: 'right' }, { label: 'Meaning', w: 3.4 }], Object.values(security.CONTEXTS).map(c => [c.label, c.mult, c.desc]));
  doc.table([{ label: 'Rule', w: 1.2, mono: true }, { label: 'Detects', w: 2.4 }, { label: 'Severity', w: 0.7 }, { label: 'Weight', w: 0.5, align: 'right' }, { label: 'Maps to', w: 2.2 }],
    security.RULES.map(x => [x.id, x.title, pill(x.sev, x.sev), x.weight, FW.expand(x.map).filter(t => t.fw !== 'stride').map(t => (t.fw === 'cwe' ? `CWE-${t.id}` : t.id)).join(', ')]), { size: 7.5 });
  doc.text(DISCLAIMER, { size: 8, color: doc.theme.muted });
  return doc.toBuffer();
}

/* ================= inventory: PDF ================= */
function inventoryPdf(inv) {
  const doc = new PdfDoc({ title: 'Claude Code inventory', subject: 'Plugins, skills and marketplaces', landscape: true, footerNote: BRAND.note, footer: `Claude Code Manager · Inventory · ${stamp(inv.generatedAt)}` });
  coverBand(doc, 'Claude Code inventory', `${Object.entries(inv.counts).map(([k, v]) => `${v} ${k}`).join(' · ')} · generated ${stamp(inv.generatedAt)} from ${inv.claudeDir}`);
  if (inv.plugins) {
    doc.heading(`Plugins (${inv.plugins.length})`, 1);
    doc.table([{ label: 'Plugin', w: 1.4 }, { label: 'Marketplace', w: 1.1 }, { label: 'Version', w: 0.7 }, { label: 'Scope', w: 0.9 }, { label: 'On', w: 0.35 }, { label: 'Category', w: 0.8 }, { label: 'Agents', w: 0.45, align: 'right' }, { label: 'Cmds', w: 0.45, align: 'right' }, { label: 'Skills', w: 0.45, align: 'right' }, { label: 'Hooks', w: 0.45, align: 'right' }, { label: 'MCP', w: 0.4, align: 'right' }, { label: 'Description', w: 3 }],
      inv.plugins.map(p => [{ text: p.name, bold: true }, p.marketplace, String(p.version || '').slice(0, 14), `${p.scope}${p.projectPath ? ` · ${path.basename(p.projectPath)}` : ''}`, p.enabled ? 'yes' : 'no', p.category || '', p.counts.agents, p.counts.commands, p.counts.skills, p.counts.hooks, p.counts.mcpServers, p.description]), { size: 7.5, maxLines: 4 });
    const withParts = inv.plugins.filter(p => p.agents.length + p.commands.length + p.skills.length + p.hooks.length + p.mcpServers.length + p.lspServers.length);
    if (withParts.length) {
      doc.heading('Plugin components', 1, { newPage: true });
      for (const p of withParts) {
        doc.heading(`${p.id} (${p.scope})`, 2);
        doc.kv([['Source', p.source], ['Commit', p.gitCommitSha], ['Author', p.author], ['Licence', p.license], ['Homepage', p.homepage], ['Path', p.installPath]], { size: 8.5 });
        const rows = [
          ...p.agents.map(x => ['Sub-agent', x.name, `${x.description || ''}${x.model ? ` (model: ${x.model})` : ''}${x.tools ? ` · tools: ${x.tools}` : ''}`]),
          ...p.commands.map(x => ['Command', x.name, x.description || '']),
          ...p.skills.map(x => ['Skill', x.name, x.description || '']),
          ...p.hooks.map(x => ['Hook', `${x.event}${x.matcher && x.matcher !== '*' ? ` [${x.matcher}]` : ''}`, x.command]),
          ...p.mcpServers.map(x => ['MCP server', x.name, `${x.remote ? 'remote' : 'local'} ${x.transport}: ${x.target}`]),
          ...p.lspServers.map(x => ['LSP server', x, '']),
        ];
        doc.table([{ label: 'Type', w: 0.8 }, { label: 'Name', w: 1.6 }, { label: 'Details', w: 6 }], rows, { size: 7.5, maxLines: 5 });
      }
    }
  }
  if (inv.skills) {
    doc.heading(`Skills (${inv.skills.length})`, 1, { newPage: true });
    doc.table([{ label: 'Skill', w: 1.3 }, { label: 'Scope', w: 0.6 }, { label: 'Plugin / project', w: 1.2 }, { label: 'On', w: 0.35 }, { label: 'Version', w: 0.6 }, { label: 'Source', w: 1.4 }, { label: 'Problems', w: 1 }, { label: 'Description', w: 3.2 }],
      inv.skills.map(s => [{ text: s.name, bold: true }, s.scope, s.plugin || (s.projectPath ? path.basename(s.projectPath) : ''), s.enabled ? 'yes' : 'no', s.version || '', s.source || '', (s.problems || []).join('; '), s.description]), { size: 7.5, maxLines: 4 });
  }
  if (inv.marketplaces) {
    doc.heading(`Marketplaces (${inv.marketplaces.length})`, 1, { newPage: true });
    doc.table([{ label: 'Marketplace', w: 1.2 }, { label: 'Source', w: 1.8 }, { label: 'Owner', w: 0.9 }, { label: 'Available', w: 0.6, align: 'right' }, { label: 'Installed', w: 0.6, align: 'right' }, { label: 'Health', w: 0.6 }, { label: 'Updated', w: 0.9 }, { label: 'Categories', w: 2.4 }],
      inv.marketplaces.map(m => [{ text: m.name, bold: true }, `${m.source || '—'} (${m.sourceType || '?'})`, m.owner || '', m.pluginCount, m.installedCount, m.healthy ? pill('healthy', 'low') : pill('missing', 'critical'), m.lastUpdated ? stamp(m.lastUpdated) : '', m.categories.map(c => `${c.name} (${c.count})`).join(', ')]), { size: 7.5, maxLines: 4 });
  }
  if (inv.catalog) {
    doc.heading(`Catalog (${inv.catalog.length})`, 1, { newPage: true });
    doc.table([{ label: 'Plugin', w: 1.3 }, { label: 'Marketplace', w: 1.1 }, { label: 'Version', w: 0.6 }, { label: 'Category', w: 0.8 }, { label: 'Installed', w: 0.5 }, { label: 'Description', w: 4 }],
      inv.catalog.map(c => [{ text: c.name, bold: true }, c.marketplace, c.version || '', c.category || '', c.installed ? 'yes' : '', c.description]), { size: 7, maxLines: 3 });
  }
  return doc.toBuffer();
}

/* ================= inventory: Excel ================= */
function inventoryXlsx(inv) {
  const sheets = [];
  const note = `Generated ${stamp(inv.generatedAt)} by Claude Code Manager (Clearpoint Global Technologies, CPGT · clearpointgt.in) from ${inv.claudeDir}`;
  sheets.push({ name: 'Summary', title: 'Claude Code inventory', note, columns: [{ header: 'Type', width: 22 }, { header: 'Count', width: 12 }], rows: Object.entries(inv.counts).map(([k, v]) => [k, v]) });
  if (inv.plugins) {
    sheets.push({ name: 'Plugins', columns: [
      ['ID', 34], ['Name', 24], ['Marketplace', 24], ['Version', 14], ['Scope', 10], ['Project', 30], ['Enabled', 9], ['Category', 16], ['Directory installs', 12], ['Keywords', 24], ['Description', 60], ['Author', 20], ['Source', 40], ['Commit', 16], ['Homepage', 30], ['Repository', 30], ['Licence', 12],
      ['Sub-agents', 8], ['Commands', 8], ['Skills', 8], ['Hooks', 8], ['MCP servers', 8], ['LSP servers', 8], ['Installed', 22], ['Updated', 22], ['Install path', 50],
    ].map(([header, width]) => ({ header, width })), rows: inv.plugins.map(p => [p.id, p.name, p.marketplace, p.version, p.scope, p.projectPath, p.enabled, p.category, p.directoryInstalls, p.keywords, p.description, p.author, p.source, p.gitCommitSha, p.homepage, p.repository, p.license,
      p.counts.agents, p.counts.commands, p.counts.skills, p.counts.hooks, p.counts.mcpServers, p.counts.lspServers, p.installedAt, p.lastUpdated, p.installPath]) });
    sheets.push({ name: 'Plugin components', columns: [['Plugin', 34], ['Scope', 10], ['Type', 12], ['Name', 30], ['Description / command / target', 80], ['Model', 14], ['Tools', 30], ['File', 40]].map(([header, width]) => ({ header, width })),
      rows: inv.plugins.flatMap(p => [
        ...p.agents.map(x => [p.id, p.scope, 'Sub-agent', x.name, x.description, x.model, x.tools, x.file]),
        ...p.commands.map(x => [p.id, p.scope, 'Command', x.name, x.description, null, x.argumentHint, x.file]),
        ...p.skills.map(x => [p.id, p.scope, 'Skill', x.name, x.description, null, null, x.file]),
        ...p.hooks.map(x => [p.id, p.scope, 'Hook', `${x.event}${x.matcher && x.matcher !== '*' ? ` [${x.matcher}]` : ''}`, x.command, null, null, null]),
        ...p.mcpServers.map(x => [p.id, p.scope, 'MCP server', x.name, `${x.remote ? 'remote' : 'local'} ${x.transport}: ${x.target}`, null, null, null]),
        ...p.lspServers.map(x => [p.id, p.scope, 'LSP server', x, null, null, null, null]),
      ]) });
  }
  if (inv.skills) sheets.push({ name: 'Skills', columns: [['Name', 28], ['Key', 34], ['Scope', 10], ['Plugin', 30], ['Project', 30], ['Enabled', 9], ['Description', 70], ['Version', 12], ['Licence', 12], ['Allowed tools', 30], ['Source', 40], ['Problems', 40], ['Modified', 22], ['Path', 60]].map(([header, width]) => ({ header, width })),
    rows: inv.skills.map(s => [s.name, s.key, s.scope, s.plugin, s.projectPath, s.enabled, s.description, s.version, s.license, s.allowedTools, s.source, s.problems, s.modified, s.path]) });
  if (inv.marketplaces) sheets.push({ name: 'Marketplaces', columns: [['Name', 28], ['Source type', 12], ['Source', 44], ['Owner', 20], ['Description', 60], ['Version', 10], ['Plugins available', 12], ['Plugins installed', 12], ['Categories', 50], ['Healthy', 9], ['Last updated', 22], ['Location', 60]].map(([header, width]) => ({ header, width })),
    rows: inv.marketplaces.map(m => [m.name, m.sourceType, m.source, m.owner, m.description, m.version, m.pluginCount, m.installedCount, m.categories.map(c => `${c.name} (${c.count})`), m.healthy, m.lastUpdated, m.installLocation]) });
  if (inv.catalog) sheets.push({ name: 'Catalog', columns: [['ID', 36], ['Name', 26], ['Marketplace', 26], ['Version', 12], ['Category', 16], ['Directory installs', 12], ['Installed', 9], ['Source', 40], ['Description', 80]].map(([header, width]) => ({ header, width })),
    rows: inv.catalog.map(c => [c.id, c.name, c.marketplace, c.version, c.category, c.directoryInstalls, c.installed, c.source, c.description]) });
  return workbook(sheets, { title: 'Claude Code inventory' });
}

module.exports = { itemPdf, fleetPdf, inventoryPdf, inventoryXlsx };
