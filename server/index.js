#!/usr/bin/env node
/** Claude Code Manager — local dashboard server. Binds to 127.0.0.1 only. */
const http = require('http');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const P = require('./lib/paths');
const auth = require('./lib/auth');
const audit = require('./lib/audit');
const jobs = require('./lib/jobs');
const plugins = require('./lib/plugins');
const skills = require('./lib/skills');
const chats = require('./lib/chats');
const claudeai = require('./lib/claudeai');
const workspaces = require('./lib/workspaces');
const security = require('./lib/security');
const secops = require('./lib/secops');
const inventory = require('./lib/inventory');
const reports = require('./lib/reports');
const designSystem = require('./lib/designsystem');
const origins = require('./lib/origins');
const remediate = require('./lib/remediate');
const sso = require('./lib/sso');
const fsu = require('./lib/fsutil');
const { httpError } = fsu;

const HOST = process.env.CCM_HOST || '127.0.0.1';
const PORT = Number(process.env.CCM_PORT || 4317);
const PUBLIC = path.join(__dirname, '..', 'public');

/* ---------------- helpers ---------------- */
function send(res, status, body, headers = {}) {
  const isBuf = Buffer.isBuffer(body) || typeof body === 'string';
  res.writeHead(status, { 'Content-Type': isBuf ? 'text/plain; charset=utf-8' : 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers });
  res.end(isBuf ? body : JSON.stringify(body));
}
async function readBody(req, limit) {
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > limit) throw httpError(413, 'Request too large'); chunks.push(c); }
  return Buffer.concat(chunks);
}
async function json(req) { const b = await readBody(req, 5 * 1024 * 1024); if (!b.length) return {}; try { return JSON.parse(b); } catch { throw httpError(400, 'Invalid JSON'); } }

/** Destructive actions require the client to echo the target name back (typed confirmation). */
function confirm(body, expected) {
  if (auth.getPolicy().requireConfirmForDestructive && body.confirm !== expected) throw httpError(428, `Type "${expected}" to confirm`);
}

/* ---------------- routes ---------------- */
const routes = [];
const r = (method, pattern, role, handler) => routes.push({ method, re: new RegExp(`^${pattern}$`), role, handler });

// Session
r('GET', '/api/me', null, async ({ session }) => session ? { user: session.user, role: session.role, orgName: session.orgName, plan: session.plan, method: session.method, provider: session.provider, policy: auth.getPolicy() } : { user: null });
r('GET', '/api/auth/claude/status', null, async () => auth.publicStatus());
r('GET', '/api/auth/sso/status', null, async () => sso.status());

// Overview
r('GET', '/api/overview', 'viewer', async () => {
  const [avail, inst, mk, sk, ws, ch, ai, trash] = await Promise.all([
    plugins.listAvailable({ limit: 0 }).catch(() => ({ total: 0 })), plugins.listInstalled().catch(() => []), plugins.listMarketplaces().catch(() => []), skills.list(), workspaces.list(), chats.list(), claudeai.list(), fsu.listTrash(),
  ]);
  return {
    plugins: { installed: new Set(inst.map(p => p.id)).size, instances: inst.length, enabled: inst.filter(p => p.enabled).length, userScope: inst.filter(p => p.scope === 'user').length },
    marketplaces: { total: mk.length, unhealthy: mk.filter(m => !m.healthy).length, available: avail.total },
    skills: { user: sk.filter(s => s.scope === 'user').length, project: sk.filter(s => s.scope === 'project').length, plugin: sk.filter(s => s.scope === 'plugin').length, problems: sk.filter(s => s.problems.length && !s.readOnly).length, disabled: sk.filter(s => !s.enabled).length },
    workspaces: { total: ws.filter(w => w.registered).length, missing: ws.filter(w => w.registered && !w.exists).length, orphans: ws.filter(w => w.orphan).length },
    chats: { claudeCode: ch.length, claudeAi: ai.length, totalCost: ch.reduce((a, c) => a + (c.cost || 0), 0) },
    recentChats: ch.slice(0, 6), recentAudit: (await audit.read(8)), trash: trash.length,
  };
});

// Plugins
r('GET', '/api/plugins', 'viewer', async ({ query }) => plugins.listInstalled(query.get('refresh') === '1'));
r('GET', '/api/plugins/available', 'viewer', async ({ query }) => plugins.listAvailable({ q: query.get('q') || '', marketplace: query.get('marketplace') || '', limit: Number(query.get('limit') || 100), offset: Number(query.get('offset') || 0) }));
r('GET', '/api/plugins/detail', 'viewer', async ({ query }) => plugins.detail(query.get('id'), query.get('installPath')));
r('POST', '/api/plugins/install', 'operator', async ({ body, session }) => plugins.install(session, body));
r('POST', '/api/plugins/update', 'operator', async ({ body, session }) => plugins.update(session, body));
r('POST', '/api/plugins/enable', 'operator', async ({ body, session }) => plugins.setEnabled(session, { ...body, enabled: true }));
r('POST', '/api/plugins/disable', 'operator', async ({ body, session }) => plugins.setEnabled(session, { ...body, enabled: false }));
r('POST', '/api/plugins/repair', 'operator', async ({ body, session }) => plugins.repair(session, body));
r('POST', '/api/plugins/validate', 'operator', async ({ body, session }) => plugins.validate(session, body));
r('POST', '/api/plugins/uninstall', 'admin', async ({ body, session }) => { confirm(body, body.id); return plugins.uninstall(session, body); });
r('POST', '/api/plugins/uninstall-bulk', 'admin', async ({ body, session }) => {
  const n = Array.isArray(body.items) ? body.items.length : 0;
  confirm(body, `uninstall ${n} plugins`);
  return plugins.uninstallMany(session, body);
});
r('POST', '/api/plugins/toggle-bulk', 'operator', async ({ body, session }) => plugins.setEnabledMany(session, { items: body.items, enabled: !!body.enabled }));

// Where every plugin comes from (built-in, installed, orphaned, settings-only, claude.ai account, leftover cache)
r('GET', '/api/origins/plugins', 'viewer', async () => origins.pluginInventory());
r('POST', '/api/origins/plugins/remove', 'admin', async ({ body, session }) => {
  const { row } = await origins.findPlugin(body.key);
  confirm(body, row.id);
  const out = await origins.removePlugin(session, row, { purgeCache: !!body.purgeCache });
  await audit.log(session, `plugin.remove.${row.origin}`, row.id, 'ok', `${row.scope || ''} ${row.projectPath || row.settingsFile || ''} → ${out.mode}`.trim());
  return { mode: out.mode, job: out.job, trashId: out.trashId, undo: out.undo };
});
r('POST', '/api/origins/plugins/toggle', 'operator', async ({ body, session }) => {
  const { row } = await origins.findPlugin(body.key);
  const out = await origins.disablePlugin(session, row, !!body.enabled);
  await audit.log(session, body.enabled ? 'plugin.enable' : 'plugin.disable', row.id, 'ok', `${row.origin} → ${out.mode}`);
  return { mode: out.mode, job: out.job };
});
r('POST', '/api/origins/plugins/remove-bulk', 'admin', async ({ body, session }) => {
  const keys = Array.isArray(body.keys) ? body.keys.slice(0, 500) : [];
  confirm(body, `remove ${keys.length} plugins`);
  const inv = await origins.pluginInventory();
  const out = [];
  for (const key of keys) {
    const row = inv.rows.find(x => x.key === key);
    if (!row) { out.push({ key, error: 'not found' }); continue; }
    try { const res = await origins.removePlugin(session, row, { purgeCache: !!body.purgeCache }); out.push({ id: row.id, mode: res.mode, jobId: res.job?.id }); await audit.log(session, `plugin.remove.${row.origin}`, row.id, 'ok', res.mode); }
    catch (e) { out.push({ id: row.id, error: e.message }); await audit.log(session, `plugin.remove.${row.origin}`, row.id, 'failed', e.message); }
  }
  return out;
});

// Response & remediation (XDR)
r('GET', '/api/xdr/plan', 'viewer', async ({ query }) => remediate.plan(query.get('id')));
r('POST', '/api/xdr/apply', 'operator', async ({ body, session }) => remediate.apply(session, body));
r('POST', '/api/xdr/contain', 'admin', async ({ body, session }) => {
  const ids = Array.isArray(body.ids) ? body.ids.filter(x => /^[a-f0-9]{12}$/.test(x)) : [];
  confirm(body, `contain ${ids.length} items`);
  return remediate.containMany(session, ids);
});
r('GET', '/api/xdr/history', 'viewer', async () => remediate.history());
r('POST', '/api/xdr/undo', 'admin', async ({ body, session }) => remediate.undo(session, body.rid));

// Marketplaces
r('GET', '/api/marketplaces', 'viewer', async () => plugins.listMarketplaces());
r('POST', '/api/marketplaces/add', 'operator', async ({ body, session }) => plugins.addMarketplace(session, body));
r('POST', '/api/marketplaces/update', 'operator', async ({ body, session }) => plugins.updateMarketplace(session, body));
r('POST', '/api/marketplaces/repair', 'operator', async ({ body, session }) => plugins.repairMarketplace(session, body));
r('POST', '/api/marketplaces/remove', 'admin', async ({ body, session }) => { confirm(body, body.name); return plugins.removeMarketplace(session, body); });

// Skills
r('GET', '/api/skills', 'viewer', async () => skills.list());
r('GET', '/api/skills/one', 'viewer', async ({ query }) => query.get('scope') === 'plugin' ? skills.getPluginSkill(query.get('path')) : query.get('scope') === 'account' ? skills.getAccountSkill(query.get('path')) : skills.get({ scope: query.get('scope'), projectPath: query.get('projectPath'), name: query.get('name') }));
r('POST', '/api/skills/scan', 'viewer', async ({ body }) => {
  if (body.scope === 'plugin') { await skills.getPluginSkill(body.path); return security.scan(body.path, { kind: 'skill' }); }
  // Only scope/projectPath/name reach the scanner: a client-supplied directory would let a viewer read any folder.
  return skills.scan({ scope: body.scope, projectPath: body.projectPath, name: body.name });
});
r('POST', '/api/skills/create', 'operator', async ({ body, session }) => { const s = await skills.create(body); await audit.log(session, 'skill.create', s.path); return s; });
r('POST', '/api/skills/save', 'operator', async ({ body, session }) => { const s = await skills.save(body); await audit.log(session, 'skill.edit', s.path); return s; });
r('POST', '/api/skills/toggle', 'operator', async ({ body, session }) => { const s = await skills.setEnabled(body); await audit.log(session, body.enabled ? 'skill.enable' : 'skill.disable', body.key); return s; });
r('POST', '/api/skills/repair', 'operator', async ({ body, session }) => { const s = await skills.repair(body); await audit.log(session, 'skill.repair', body.name, 'ok', s.fixes.join('; ')); return s; });
r('POST', '/api/skills/install', 'operator', async ({ body, session }) => { const s = await skills.installFrom(session, body); await audit.log(session, 'skill.install', body.source, 'ok', JSON.stringify(s.map(x => `${x.name}:${x.status}`))); return s; });
r('POST', '/api/skills/update', 'operator', async ({ body, session }) => { const s = await skills.updateSkill(session, body); await audit.log(session, 'skill.update', body.name); return s; });
r('POST', '/api/skills/delete', 'admin', async ({ body, session }) => {
  confirm(body, body.name);
  const out = await skills.remove(body);
  await audit.log(session, 'skill.delete', body.name, 'ok', `${out.origin}${body.everywhere ? ' everywhere' : ''} trash:${out.trash.join(',')}`);
  return { ...out, trashId: out.trash[0] };
});

// Claude Code chats
r('GET', '/api/chats', 'viewer', async ({ query }) => chats.list({ project: query.get('project') || '', q: query.get('q') || '' }));
r('GET', '/api/chats/one', 'viewer', async ({ query }) => chats.get(query.get('slug'), query.get('id')));
r('GET', '/api/chats/export', 'viewer', async ({ query, res }) => {
  const c = await chats.get(query.get('slug'), query.get('id'));
  const md = query.get('format') !== 'json';
  send(res, 200, md ? chats.toMarkdown(c) : JSON.stringify(c, null, 2), { 'Content-Type': md ? 'text/markdown; charset=utf-8' : 'application/json', 'Content-Disposition': `attachment; filename="chat-${c.id}.${md ? 'md' : 'json'}"` });
});
r('POST', '/api/chats/rename', 'operator', async ({ body, session }) => { await chats.rename(body.slug, body.id, body.title); await audit.log(session, 'chat.rename', body.id); return { ok: true }; });
r('POST', '/api/chats/delete', 'admin', async ({ body, session }) => { confirm(body, 'delete'); const t = await chats.remove(body.slug, body.id); await audit.log(session, 'chat.delete', body.id, 'ok', `trash:${t}`); return { trash: t }; });

// claude.ai chats
r('GET', '/api/claudeai', 'viewer', async ({ query }) => claudeai.list({ q: query.get('q') || '' }));
r('GET', '/api/claudeai/one', 'viewer', async ({ query }) => claudeai.get(query.get('id')));
r('GET', '/api/claudeai/export', 'viewer', async ({ query, res }) => {
  const id = query.get('id');
  if (id) {
    const c = await claudeai.get(id);
    const md = query.get('format') !== 'json';
    return send(res, 200, md ? chats.toMarkdown(c) : JSON.stringify(c, null, 2), { 'Content-Type': md ? 'text/markdown; charset=utf-8' : 'application/json', 'Content-Disposition': `attachment; filename="claudeai-${id}.${md ? 'md' : 'json'}"` });
  }
  send(res, 200, JSON.stringify(await claudeai.rawAll(), null, 2), { 'Content-Type': 'application/json', 'Content-Disposition': 'attachment; filename="claudeai-conversations.json"' });
});
r('POST', '/api/claudeai/import', 'operator', async ({ req, query, session }) => {
  const buf = await readBody(req, 1024 * 1024 * 1024);
  if (!buf.length) throw httpError(400, 'Empty upload');
  return claudeai.importBuffer(buf, { filename: (query.get('filename') || 'upload').slice(0, 200), session });
});
r('POST', '/api/claudeai/rename', 'operator', async ({ body, session }) => { await claudeai.rename(body.id, body.title); await audit.log(session, 'claudeai.rename', body.id); return { ok: true }; });
r('POST', '/api/claudeai/delete', 'admin', async ({ body, session }) => { confirm(body, 'delete'); const n = await claudeai.remove(body.ids || []); await audit.log(session, 'claudeai.delete', `${n} conversations`); return { removed: n }; });
r('GET', '/api/claudeai/sync', 'viewer', async () => claudeai.getSync());
r('POST', '/api/claudeai/sync', 'operator', async ({ body, session }) => { const s = await claudeai.setSync(body); await audit.log(session, 'claudeai.sync.config', s.folder, 'ok', `enabled=${s.enabled} every ${s.intervalMin}m`); return s; });
r('POST', '/api/claudeai/sync/run', 'operator', async ({ session }) => claudeai.syncNow(session));

// Workspaces
r('GET', '/api/workspaces', 'viewer', async () => workspaces.list());
r('GET', '/api/workspaces/one', 'viewer', async ({ query }) => workspaces.get(query.get('path')));
r('POST', '/api/workspaces/create', 'operator', async ({ body, session }) => {
  if (!auth.getPolicy().allowProjectFolderCreate) throw httpError(403, 'Workspace creation disabled by policy');
  const w = await workspaces.create(body); await audit.log(session, 'workspace.create', w.path); return w;
});
r('POST', '/api/workspaces/save', 'operator', async ({ body, session }) => { await workspaces.saveFile(body.path, body.file, body.content); await audit.log(session, 'workspace.edit', `${body.path} ${body.file}`); return { ok: true }; });
r('POST', '/api/workspaces/trust', 'admin', async ({ body, session }) => { await workspaces.setTrust(body.path, body.trusted); await audit.log(session, body.trusted ? 'workspace.trust' : 'workspace.untrust', body.path); return { ok: true }; });
r('POST', '/api/workspaces/delete', 'admin', async ({ body, session }) => {
  if (!['forget', 'history', 'both'].includes(body.mode)) throw httpError(400, 'mode must be forget, history or both');
  confirm(body, body.path ? path.basename(body.path) : body.slug);
  const out = await workspaces.remove(body); await audit.log(session, `workspace.delete.${body.mode}`, body.path || body.slug); return out;
});

// Jobs
r('GET', '/api/jobs', 'viewer', async () => jobs.list());
r('GET', '/api/jobs/(?<id>[a-f0-9]+)', 'viewer', async ({ params }) => { const j = jobs.get(params.id); if (!j) throw httpError(404, 'No such job'); return j; });

// Security: users, policy, audit, trash, backups
r('GET', '/api/security/users', 'admin', async () => auth.listUsers());
r('POST', '/api/security/users', 'admin', async ({ body, session }) => { const u = await auth.createUser(body.email, body.role, session.user); await audit.log(session, 'account.add', u.email, 'ok', u.role); return u; });
r('POST', '/api/security/users/update', 'admin', async ({ body, session }) => { const u = await auth.updateUser(body.email, body); await audit.log(session, 'account.role', body.email, 'ok', body.role); return u; });
r('POST', '/api/security/users/delete', 'admin', async ({ body, session }) => { confirm(body, body.email); await auth.deleteUser(body.email, session.user); await audit.log(session, 'account.remove', body.email); return { ok: true }; });
r('GET', '/api/security/sso', 'admin', async () => sso.publicConfig(await sso.config()));
r('POST', '/api/security/sso', 'admin', async ({ body, session }) => {
  const c = await sso.setConfig(body, `http://127.0.0.1:${PORT}/api/auth/sso/callback`);
  await audit.log(session, 'sso.config', c.issuer || '(none)', 'ok', `enabled=${c.enabled} requireSso=${c.requireSso} autoProvision=${c.autoProvisionRole || 'off'} domains=${c.allowedDomains.join(',')}`);
  return c;
});
r('POST', '/api/security/sso/test', 'admin', async () => sso.test());
r('GET', '/api/security/policy', 'viewer', async () => auth.getPolicy());
r('POST', '/api/security/policy', 'admin', async ({ body, session }) => { const p = await auth.setPolicy(body); await audit.log(session, 'policy.update', JSON.stringify(body)); return p; });
r('GET', '/api/security/audit', 'viewer', async ({ query }) => audit.read(Number(query.get('limit') || 500)));
r('GET', '/api/security/posture', 'viewer', async ({ query }) => secops.posture({ force: query.get('refresh') === '1' }));
r('GET', '/api/security/item', 'viewer', async ({ query }) => secops.detail(query.get('id'), query.get('refresh') === '1'));
/* Inventory export: plugins (with sub-agents, commands, skills, hooks, MCP), skills, marketplaces, catalog. */
r('POST', '/api/export', 'viewer', async ({ body, res, session }) => {
  const types = Array.isArray(body.types) ? body.types : [];
  const ids = Array.isArray(body.ids) ? body.ids.filter(x => typeof x === 'string').slice(0, 2000) : null;
  const out = await inventory.exportInventory({ types, format: body.format || 'json', skillFiles: !!body.skillFiles, ids });
  await audit.log(session, 'inventory.export', types.join(','), 'ok', `${out.filename}${ids ? ` (${ids.length} selected)` : ''}`);
  send(res, 200, out.body, { 'Content-Type': out.type, 'Content-Disposition': `attachment; filename="${out.filename}"` });
});
r('GET', '/api/security/report', 'viewer', async ({ query, res, session }) => {
  const format = query.get('format') || 'md';
  if (!['md', 'json', 'pdf'].includes(format)) throw httpError(400, 'format must be md, json or pdf');
  const d = await secops.detail(query.get('id'));
  const file = `security-${d.item.name.replace(/[^\w.-]+/g, '_')}.${format}`;
  await audit.log(session, 'security.report.export', d.item.name, 'ok', format);
  if (format === 'json') return send(res, 200, JSON.stringify(d, null, 2), { 'Content-Type': 'application/json', 'Content-Disposition': `attachment; filename="${file}"` });
  if (format === 'pdf') return send(res, 200, reports.itemPdf(d), { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${file}"` });
  send(res, 200, security.toMarkdown(d.item, d.report), { 'Content-Type': 'text/markdown; charset=utf-8', 'Content-Disposition': `attachment; filename="${file}"` });
});
/* Deep security report: whole fleet as one PDF. detail=risky (medium and above) | all; files=1 adds every file inventory. */
r('GET', '/api/security/fleet-report', 'viewer', async ({ query, res, session }) => {
  const detail = query.get('detail') === 'all' ? 'all' : 'risky';
  const files = query.get('files') === '1';
  const { posture, details } = await secops.fleet({ force: query.get('refresh') === '1' });
  const pdf = reports.fleetPdf({ posture, details, user: session.user, detail, files });
  await audit.log(session, 'security.report.deep', `${posture.total} items`, 'ok', `detail=${detail} files=${files} ${pdf.length} bytes`);
  send(res, 200, pdf, { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="deep-security-report-${new Date().toISOString().slice(0, 10)}.pdf"` });
});
/* Design system v1.0 as one self-contained HTML file (tokens, typography, icons, live components, guidance). */
r('GET', '/api/design-system', 'viewer', async ({ res, session }) => {
  const out = await designSystem.build();
  await audit.log(session, 'design-system.export', out.filename);
  send(res, 200, out.html, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Disposition': `attachment; filename="${out.filename}"` });
});
r('POST', '/api/security/review', 'operator', async ({ body, session }) => { const rv = await secops.setReview(session, body); await audit.log(session, `security.review.${body.status}`, body.id, 'ok', body.note); return rv; });
r('GET', '/api/trash', 'viewer', async () => fsu.listTrash());
r('POST', '/api/trash/restore', 'operator', async ({ body, session }) => { const m = await fsu.restoreTrash(body.id); await audit.log(session, 'trash.restore', m.original); return m; });
r('POST', '/api/trash/purge', 'admin', async ({ body, session }) => { confirm(body, 'purge'); await fsu.purgeTrash(body.id); await audit.log(session, 'trash.purge', body.id); return { ok: true }; });

/* ---------------- server ---------------- */
const MIME = { '.woff2': 'font/woff2', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
const SEC_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self'; font-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY',
};

async function serveStatic(req, res, pathname) {
  const file = path.join(PUBLIC, pathname === '/' ? 'index.html' : pathname);
  if (!file.startsWith(PUBLIC + path.sep)) return send(res, 404, 'Not found');
  try {
    const data = await fsp.readFile(file);
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', ...SEC_HEADERS });
    res.end(data);
  } catch { send(res, 404, 'Not found'); }
}

/**
 * Page shown after the SSO redirect. The session cookie is SameSite=Strict, so it is not sent on the cross-site
 * redirect from the provider; this same-site page then moves on to the dashboard, where the cookie is sent.
 */
function ssoPage(res, error, headers = {}) {
  const esc = t => String(t).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  const target = error ? `/?sso_error=${encodeURIComponent(error)}` : '/';
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${esc(target)}"><title>Signing in…</title><link rel="stylesheet" href="/app.css"></head><body><div class="login"><div class="card signin"><h1>${error ? 'Sign-in failed' : 'Signed in'}</h1><p class="muted">${error ? esc(error) : 'Opening the dashboard…'}</p><a class="btn primary" href="${esc(target)}">Continue</a></div></div></body></html>`;
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...SEC_HEADERS, ...headers });
  res.end(html);
}

/** Host header → bare host name, IPv6-aware ("[::1]:4317" → "[::1]", "localhost:4317" → "localhost"). */
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
function hostName(h = '') { const m = /^(\[[^\]]*\]|[^:]*)/.exec(h); return (m ? m[1] : '').toLowerCase(); }

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  // DNS-rebinding guard: only accept our own host names.
  if (HOST === '127.0.0.1' && !LOCAL_HOSTS.has(hostName(req.headers.host))) return send(res, 421, 'Misdirected request');
  if (!url.pathname.startsWith('/api/')) return serveStatic(req, res, url.pathname);

  try {
    const session = await auth.sessionFromReq(req);
    if (req.method !== 'GET') {
      // CSRF: require our custom header (not sendable cross-site without CORS) and same-origin Origin if present.
      if (req.headers['x-ccm'] !== '1') throw httpError(403, 'Missing CSRF header');
      const origin = req.headers.origin;
      if (origin) {
        let originHost = null; try { originHost = new URL(origin).host; } catch {} // "null" or malformed → blocked
        if (originHost !== req.headers.host) throw httpError(403, 'Cross-origin request blocked');
      }
    }
    if (url.pathname === '/api/auth/claude' && req.method === 'POST') {
      try {
        const s = await auth.loginWithClaude();
        await audit.log(s, 'signin.claude', s.user, 'ok', `${s.orgName || ''} ${s.plan || ''}`.trim());
        return send(res, 200, { user: s.user, role: s.role }, { 'Set-Cookie': `ccm_sid=${s.sid}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200` });
      } catch (e) {
        await audit.log(null, 'signin.claude', '?', 'denied', e.message);
        if (e.needsClaudeLogin) return send(res, 401, { error: e.message, needsClaudeLogin: true });
        throw e;
      }
    }
    // Single sign-on (OIDC): browser redirects, so these are plain GETs that answer with redirects/HTML.
    if (url.pathname === '/api/auth/sso/start' && req.method === 'GET') {
      try { return send(res, 302, '', { Location: await sso.start() }); }
      catch (e) { return ssoPage(res, e.message); }
    }
    if (url.pathname === '/api/auth/sso/callback' && req.method === 'GET') {
      let id;
      try {
        id = await sso.callback(url.searchParams);
        const s = await auth.loginWithIdentity(id);
        await audit.log(s, 'signin.sso', s.user, 'ok', id.provider);
        return ssoPage(res, null, { 'Set-Cookie': `ccm_sid=${s.sid}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200` });
      } catch (e) {
        await audit.log(null, 'signin.sso', id?.email || '?', 'denied', e.message);
        return ssoPage(res, e.message);
      }
    }
    if (url.pathname === '/api/logout' && req.method === 'POST') {
      if (session) auth.logout(session.sid);
      return send(res, 200, { ok: true }, { 'Set-Cookie': 'ccm_sid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0' });
    }
    for (const rt of routes) {
      if (rt.method !== req.method) continue;
      const m = rt.re.exec(url.pathname);
      if (!m) continue;
      if (rt.role) auth.require(session, rt.role);
      const isUpload = url.pathname === '/api/claudeai/import';
      const body = req.method === 'POST' && !isUpload ? await json(req) : {};
      const out = await rt.handler({ req, res, body, query: url.searchParams, params: m.groups || {}, session });
      if (!res.headersSent) send(res, 200, out === undefined ? { ok: true } : out);
      return;
    }
    send(res, 404, { error: 'Unknown endpoint' });
  } catch (e) {
    if (!e.status) console.error(e);
    if (!res.headersSent) send(res, e.status || 500, { error: e.message || 'Server error' });
  }
});

(async () => {
  if (process.argv.includes('--reset-access')) {
    await auth.resetAccess();
    console.log('Access reset: the next Claude account to sign in becomes the admin. Restart the dashboard if it is running.');
    process.exit(0);
  }
  const { bootstrap } = await auth.loadConfig();
  await sso.load();
  await claudeai.startAutoSync();
  plugins.warm();
  server.listen(PORT, HOST, () => {
    console.log(`\n  Claude Code Manager → http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
    console.log(bootstrap ? '  First run: click “Sign in with Claude” — your Claude account becomes the admin.\n' : '  Sign in with Claude. Locked out? Run `npm run reset-access`.\n');
  });
})();
