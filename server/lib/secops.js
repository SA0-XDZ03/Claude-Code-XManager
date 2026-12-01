/**
 * Security operations: inventory of scannable items, cached scans, posture aggregates, and risk reviews
 * (accept / mitigate / needs action) that are invalidated when the score changes.
 */
const path = require('path');
const P = require('./paths');
const security = require('./security');
const skills = require('./skills');
const plugins = require('./plugins');
const origins = require('./origins');
const FW = require('./frameworks');
const { readJson, writeJson, exists, httpError } = require('./fsutil');

const REVIEWS = path.join(P.MANAGER_DIR, 'security-reviews.json');
const TTL = 10 * 60 * 1000;
const cache = new Map(); // id -> { at, result }

/**
 * Everything Claude Code can load: user/project/account skills, and plugins from every origin except leftovers and
 * declined account plugins (not loaded, and scanning ~150 cached folders would make the posture slow).
 * Each item carries its origin so the response actions know how to disable or remove it.
 */
async function items() {
  const [sk, inv] = await Promise.all([skills.list({ includePlugins: false }), origins.pluginInventory().catch(() => ({ rows: [] }))]);
  const out = [];
  for (const s of sk) {
    if (s.origin === 'broken-link') continue;
    out.push({ id: security.idOf(s.path), kind: 'skill', name: s.name, scope: s.scope, projectPath: s.projectPath, path: s.path, key: s.key, enabled: s.enabled, active: s.enabled, origin: s.origin, linkTarget: s.linkTarget, readOnly: !!s.readOnly, source: s.lock?.source || s.source?.source || (s.isGit ? 'git checkout' : s.scope === 'account' ? 'claude.ai account' : null) });
  }
  const seen = new Map();
  for (const p of inv.rows) {
    if (!['installed', 'orphaned', 'enabled-only', 'account'].includes(p.origin) || (p.origin === 'account' && p.declined)) continue;
    if (!p.installPath || !await exists(p.installPath)) continue;
    const prev = seen.get(p.installPath);
    if (prev) { prev.instances.push(p.key); if (p.active && !prev.active) Object.assign(prev, { pluginKey: p.key, origin: p.origin, scope: p.scope, projectPath: p.projectPath, enabled: p.enabled, active: true }); continue; }
    const it = { id: security.idOf(p.installPath), kind: 'plugin', name: p.id, scope: p.scope, projectPath: p.projectPath, path: p.installPath, marketplace: p.marketplace, version: p.version, enabled: p.enabled, active: p.active, origin: p.origin, pluginKey: p.key, instances: [p.key] };
    seen.set(p.installPath, it); out.push(it);
  }
  return out;
}
async function itemById(id) {
  const it = (await items()).find(x => x.id === id);
  if (!it) throw httpError(404, 'Item not found (it may have been removed). Refresh the list.');
  return it;
}

async function scanItem(item, force) {
  const c = cache.get(item.id);
  if (!force && c && Date.now() - c.at < TTL) return c.result;
  const result = await security.scan(item.path, item);
  cache.set(item.id, { at: Date.now(), result });
  return result;
}

async function reviews() { return readJson(REVIEWS, {}); }
function reviewState(rev, r) {
  if (!rev) return { status: 'unreviewed' };
  const stale = rev.score !== r.score || rev.methodVersion !== r.methodVersion;
  return { ...rev, stale, status: stale ? 'changed' : rev.status };
}

/** Run with limited concurrency to keep the machine responsive. */
async function pool(list, n, fn) {
  const out = new Array(list.length); let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < list.length) { const k = i++; out[k] = await fn(list[k]); } }));
  return out;
}

async function posture({ force = false } = {}) {
  const list = await items();
  const revs = await reviews();
  const scanned = await pool(list, 6, async it => ({ it, r: await scanItem(it, force).catch(e => ({ error: e.message })) }));
  const rows = [];
  const agg = { levels: { critical: 0, high: 0, medium: 0, low: 0 }, rules: {}, owaspLlm: {}, atlas: {}, stride: {}, threats: {}, hooks: [], remoteMcp: [], exfil: [], reviewed: 0, needsAction: 0, changed: 0, files: 0 };
  for (const { it, r } of scanned) {
    if (r.error) continue;
    const rev = reviewState(revs[it.id], r);
    agg.levels[r.level]++; agg.files += r.files;
    if (['accepted', 'mitigated'].includes(rev.status)) agg.reviewed++;
    if (rev.status === 'needs-action') agg.needsAction++;
    if (rev.status === 'changed') agg.changed++;
    for (const f of r.rules) {
      const a = (agg.rules[f.id] = agg.rules[f.id] || { id: f.id, title: f.title, severity: f.severity, items: 0, executable: 0 });
      a.items++; if (['hook', 'script', 'config'].includes(f.counted.context) && !f.counted.mention) a.executable++;
    }
    for (const t of r.threats.filter(t => t.applicable)) {
      const a = (agg.threats[t.id] = agg.threats[t.id] || { id: t.id, title: t.title, stride: t.stride, items: 0, high: 0 });
      a.items++; if (t.risk === 'high') a.high++;
      agg.stride[t.stride] = (agg.stride[t.stride] || 0) + 1;
    }
    for (const [fw, list2] of Object.entries(r.frameworks.grouped)) if (fw === 'owaspLlm' || fw === 'atlas') for (const t of list2) {
      const bucket = agg[fw]; bucket[t.id] = bucket[t.id] || { id: t.id, name: t.name, url: t.url, items: 0 }; bucket[t.id].items++;
    }
    if (r.hookList.length) agg.hooks.push({ id: it.id, name: it.name, events: [...new Set(r.hookList.map(h => h.event))], count: r.hookList.length });
    for (const m of r.mcpServers.filter(m => m.remote)) agg.remoteMcp.push({ id: it.id, plugin: it.name, server: m.name, url: m.target, tls: m.tls });
    if (r.threats.find(t => t.id === 'TM-04' && t.applicable && t.likelihood !== 'L')) agg.exfil.push({ id: it.id, name: it.name });
    rows.push({
      id: it.id, kind: it.kind, name: it.name, scope: it.scope, projectPath: it.projectPath, marketplace: it.marketplace, enabled: it.enabled, key: it.key, origin: it.origin, active: it.active, readOnly: it.readOnly,
      score: r.score, level: r.level, files: r.files, scripts: r.scripts, hooks: r.hookList.length, mcp: r.mcpServers.length, remoteMcp: r.mcpServers.filter(m => m.remote).length,
      top: r.rules.filter(f => f.severity !== 'info').slice(0, 3).map(f => f.title),
      rules: r.rules.map(f => f.id), // every finding type, for filtering (top is only the 3 biggest non-info ones)
      threatsHigh: r.threats.filter(t => t.risk === 'high').length,
      owaspLlm: (r.frameworks.grouped.owaspLlm || []).map(t => t.id), atlas: (r.frameworks.grouped.atlas || []).map(t => t.id),
      review: rev,
    });
  }
  rows.sort((a, b) => b.score - a.score);
  agg.rules = Object.values(agg.rules).sort((a, b) => b.executable - a.executable || b.items - a.items);
  agg.threats = Object.values(agg.threats).sort((a, b) => b.high - a.high || b.items - a.items);
  agg.owaspLlm = Object.values(agg.owaspLlm).sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
  agg.atlas = Object.values(agg.atlas).sort((a, b) => b.items - a.items);
  agg.allOwaspLlm = Object.entries(FW.OWASP_LLM).map(([id, name]) => ({ id, name, items: agg.owaspLlm.find(x => x.id === id)?.items || 0 }));
  return { total: rows.length, scannedAt: new Date().toISOString(), aggregate: agg, items: rows };
}

async function detail(id, force) {
  if (!/^[a-f0-9]{12}$/.test(id || '')) throw httpError(400, 'Bad item id');
  const it = (await items()).find(x => x.id === id);
  if (!it) throw httpError(404, 'Item not found (it may have been removed)');
  const r = await scanItem(it, force);
  return { item: it, report: r, review: reviewState((await reviews())[id], r) };
}

async function report(id) {
  const { item, report: r } = await detail(id);
  return { item, markdown: security.toMarkdown(item, r) };
}

/** Posture plus the full report of every item, for the deep security report. */
async function fleet({ force = false } = {}) {
  const p = await posture({ force });
  const list = await items();
  const revs = await reviews();
  const details = [];
  for (const it of list) {
    const c = cache.get(it.id);
    if (!c) continue; // failed to scan: already absent from the posture
    details.push({ item: it, report: c.result, review: reviewState(revs[it.id], c.result) });
  }
  return { posture: p, details };
}

const STATUSES = ['accepted', 'mitigated', 'needs-action', 'unreviewed'];
async function setReview(session, { id, status, note }) {
  if (!STATUSES.includes(status)) throw httpError(400, 'Status must be accepted, mitigated, needs-action or unreviewed');
  const { item, report: r } = await detail(id);
  const all = await reviews();
  if (status === 'unreviewed') delete all[id];
  else all[id] = { status, note: String(note || '').slice(0, 2000), by: session.user, at: new Date().toISOString(), score: r.score, level: r.level, methodVersion: r.methodVersion, name: item.name };
  await writeJson(REVIEWS, all, { backup: false });
  return reviewState(all[id], r);
}

module.exports = { items, itemById, scanItem, reviews, reviewState, posture, fleet, detail, report, setReview, invalidate: () => cache.clear() };
