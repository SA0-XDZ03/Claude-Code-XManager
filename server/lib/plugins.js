/** Plugins & marketplaces — reads come from the `claude plugin` CLI (JSON), writes run as jobs. */
const path = require('path');
const P = require('./paths');
const jobs = require('./jobs');
const security = require('./security');
const { readJson, writeJson, exists, httpError, dirSize } = require('./fsutil');

const SCOPES = ['user', 'project', 'local'];
let cache = { at: 0, data: null };
const TTL = 5 * 60 * 1000; // writes invalidate it immediately

const PLUGIN_ID = /^[A-Za-z0-9._-]+(@[A-Za-z0-9._-]+)?$/;
function checkId(id) { if (!PLUGIN_ID.test(id || '')) throw httpError(400, 'Invalid plugin id'); return id; }
function checkScope(scope, projectPath) {
  if (!SCOPES.includes(scope)) throw httpError(400, 'Scope must be user, project or local');
  if (scope !== 'user' && !projectPath) throw httpError(400, 'Project/local scope needs a workspace');
  if (projectPath && !path.isAbsolute(projectPath)) throw httpError(400, 'Workspace path must be absolute');
}

/**
 * `claude plugin list --available` takes ~15s, so the catalog is cached in memory and on disk and refreshed in the
 * background (stale-while-revalidate). Writes call invalidate(), which forces the next read to wait for fresh data.
 */
const CATALOG_FILE = path.join(P.MANAGER_DIR, 'catalog-cache.json');
let inflight = null;
function fetchCatalog() {
  if (!inflight) inflight = jobs.run(['plugin', 'list', '--json', '--available'], { timeout: 180000 })
    .then(async out => { cache = { at: Date.now(), data: JSON.parse(out), stale: false }; await writeJson(CATALOG_FILE, cache, { backup: false }).catch(() => {}); return cache.data; })
    .finally(() => { inflight = null; });
  return inflight;
}
async function catalog(force = false) {
  if (!cache.data && !force) { const disk = await readJson(CATALOG_FILE); if (disk?.data) cache = { ...disk, stale: true }; }
  if (force || !cache.data || cache.stale === 'invalid') return fetchCatalog();
  if (cache.stale || Date.now() - cache.at > TTL) fetchCatalog().catch(e => console.error('[catalog]', e.message));
  return cache.data;
}
function warm() { return catalog().catch(e => console.error('[catalog warm]', e.message)); }
function invalidate() { cache.stale = 'invalid'; }

async function listInstalled(force) {
  const { installed } = await catalog(force);
  // installed_plugins.json carries project paths for project-scoped installs.
  const raw = (await readJson(P.INSTALLED_PLUGINS, { plugins: {} })).plugins || {};
  return installed.map(p => {
    const rec = (raw[p.id] || []).find(r => r.installPath === p.installPath) || {};
    const [name, marketplace] = p.id.split('@');
    return { ...p, name, marketplace, projectPath: rec.projectPath || null, gitCommitSha: rec.gitCommitSha, installPathExists: undefined };
  });
}

async function listAvailable({ q = '', marketplace = '', limit = 200, offset = 0 } = {}) {
  const { available, installed } = await catalog();
  const inst = new Set(installed.map(p => p.id));
  const needle = q.toLowerCase();
  const rows = available.filter(a => (!marketplace || a.marketplaceName === marketplace) &&
    (!needle || a.name.toLowerCase().includes(needle) || (a.description || '').toLowerCase().includes(needle)));
  return {
    total: rows.length,
    items: rows.slice(offset, offset + limit).map(a => ({
      id: a.pluginId, name: a.name, description: a.description, marketplace: a.marketplaceName,
      version: a.version, category: a.category, author: a.author?.name, homepage: a.homepage,
      installed: inst.has(a.pluginId), sourceType: a.source?.source || (typeof a.source === 'string' ? 'local' : undefined),
    })),
  };
}

async function health(p) {
  const okPath = p.installPath && await exists(p.installPath);
  const manifest = okPath && (await exists(path.join(p.installPath, '.claude-plugin', 'plugin.json')) || await exists(path.join(p.installPath, 'plugin.json')));
  return { installPathExists: !!okPath, manifest: !!manifest, size: okPath ? await dirSize(p.installPath) : 0 };
}

async function detail(id, installPath) {
  checkId(id);
  const all = await listInstalled();
  const p = all.find(x => x.id === id && (!installPath || x.installPath === installPath)) || all.find(x => x.id === id);
  if (!p) throw httpError(404, 'Plugin not installed');
  const h = await health(p);
  let details = '';
  try { details = await jobs.run(['plugin', 'details', id], { timeout: 30000 }); } catch (e) { details = e.message; }
  const risk = h.installPathExists ? await security.scan(p.installPath, { kind: 'plugin', marketplace: p.marketplace, version: p.version, commit: p.gitCommitSha }) : null;
  const manifest = h.installPathExists ? (await readJson(path.join(p.installPath, '.claude-plugin', 'plugin.json')) || await readJson(path.join(p.installPath, 'plugin.json'))) : null;
  const instances = all.filter(x => x.id === id);
  return { ...p, health: h, details, risk, manifest, instances };
}

function scopeArgs(scope) { return ['--scope', scope]; }
function cwdFor(scope, projectPath) { return scope === 'user' ? P.HOME : projectPath; }

function install(session, { id, scope = 'user', projectPath }) {
  checkId(id); checkScope(scope, projectPath);
  return jobs.start({ title: `Install ${id} (${scope})`, args: ['plugin', 'install', id, ...scopeArgs(scope), '-y'], cwd: cwdFor(scope, projectPath), session, action: 'plugin.install', target: id, onDone: invalidate });
}
function uninstall(session, { id, scope = 'user', projectPath, keepData = false, prune = false }) {
  checkId(id); checkScope(scope, projectPath);
  const args = ['plugin', 'uninstall', id, ...scopeArgs(scope), '-y'];
  if (keepData) args.push('--keep-data'); if (prune) args.push('--prune');
  return jobs.start({ title: `Uninstall ${id} (${scope})`, args, cwd: cwdFor(scope, projectPath), session, action: 'plugin.uninstall', target: id, onDone: invalidate });
}
function update(session, { id, scope = 'user', projectPath }) {
  checkId(id); checkScope(scope, projectPath);
  return jobs.start({ title: `Update ${id}`, args: ['plugin', 'update', id, ...scopeArgs(scope), '-y'], cwd: cwdFor(scope, projectPath), session, action: 'plugin.update', target: id, onDone: invalidate });
}
function setEnabled(session, { id, scope = 'user', projectPath, enabled }) {
  checkId(id); checkScope(scope, projectPath);
  return jobs.start({ title: `${enabled ? 'Enable' : 'Disable'} ${id}`, args: ['plugin', enabled ? 'enable' : 'disable', id, ...scopeArgs(scope)], cwd: cwdFor(scope, projectPath), session, action: enabled ? 'plugin.enable' : 'plugin.disable', target: id, onDone: invalidate });
}
/** Repair = reinstall in place, keeping the plugin's saved data. Runs as one shell job so the steps stay ordered. */
function repair(session, { id, scope = 'user', projectPath }) {
  checkId(id); checkScope(scope, projectPath);
  const bin = process.env.CLAUDE_BIN || 'claude';
  const script = `set -x; "${bin}" plugin uninstall "$1" --scope "$2" --keep-data -y; "${bin}" plugin install "$1" --scope "$2" -y`;
  return jobs.start({ title: `Repair ${id}`, cmd: 'bash', args: ['-c', script, 'repair', id, scope], cwd: cwdFor(scope, projectPath), session, action: 'plugin.repair', target: id, onDone: invalidate });
}
/**
 * Bulk uninstall / enable / disable. Runs as ONE ordered shell job so the CLI never edits its config files concurrently.
 * Every item is validated first; the ids, scopes and folders reach bash as positional arguments (never interpolated).
 * A failure on one item is reported and the job moves on to the next.
 */
const BULK_MAX = 300;
const BULK_SCRIPT = `
bin="$1"; verb="$2"; extra="$3"; shift 3
total=$(( $# / 3 )); n=0; fail=0
while [ $# -ge 3 ]; do
  n=$((n+1)); id="$1"; sc="$2"; dir="$3"; shift 3
  echo "[$n/$total] $verb $id ($sc)"
  if ( cd "$dir" && "$bin" plugin "$verb" "$id" --scope "$sc" $extra ); then echo "  ok"; else echo "  FAILED"; fail=$((fail+1)); fi
done
echo; echo "Done: $((total-fail)) succeeded, $fail failed of $total"
[ "$fail" -eq 0 ]`;
function bulk(session, { verb, items, keepData = false }) {
  if (!Array.isArray(items) || !items.length) throw httpError(400, 'Select at least one plugin');
  if (items.length > BULK_MAX) throw httpError(400, `At most ${BULK_MAX} plugins per batch`);
  const seen = new Set(); const args = [];
  for (const it of items) {
    const { id, scope = 'user', projectPath } = it || {};
    checkId(id); checkScope(scope, projectPath);
    const key = `${id}|${scope}|${projectPath || ''}`;
    if (seen.has(key)) continue; seen.add(key);
    args.push(id, scope, cwdFor(scope, projectPath));
  }
  const n = args.length / 3;
  const extra = verb === 'uninstall' ? `-y${keepData ? ' --keep-data' : ''}` : '';
  const label = { uninstall: 'Uninstall', enable: 'Enable', disable: 'Disable' }[verb];
  return jobs.start({
    title: `${label} ${n} plugin${n === 1 ? '' : 's'}`, cmd: 'bash', args: ['-c', BULK_SCRIPT, 'bulk', process.env.CLAUDE_BIN || 'claude', verb, extra, ...args],
    session, action: `plugin.${verb}.bulk`, target: [...seen].map(k => k.split('|').slice(0, 2).join(' ')).join(', ').slice(0, 2000),
    onDone: invalidate, timeoutMs: Math.max(10, n) * 60 * 1000,
    display: `claude plugin ${verb} ×${n}: ${[...seen].map(k => k.split('|')[0]).join(' ')}`.slice(0, 600),
  });
}
const uninstallMany = (session, { items, keepData }) => bulk(session, { verb: 'uninstall', items, keepData });
const setEnabledMany = (session, { items, enabled }) => bulk(session, { verb: enabled ? 'enable' : 'disable', items });

function validate(session, { installPath }) {
  if (typeof installPath !== 'string' || !path.isAbsolute(installPath)) throw httpError(400, 'installPath must be an absolute path');
  return jobs.start({ title: `Validate ${path.basename(installPath)}`, args: ['plugin', 'validate', installPath], session, action: 'plugin.validate', target: installPath });
}

/* ---------- marketplaces ---------- */
async function listMarketplaces() {
  const known = await readJson(P.KNOWN_MARKETPLACES, {});
  let cli = [];
  try { cli = JSON.parse(await jobs.run(['plugin', 'marketplace', 'list', '--json'])); } catch {}
  let counts = {}, installedCounts = {};
  try {
    const { available, installed } = await catalog();
    for (const a of available) counts[a.marketplaceName] = (counts[a.marketplaceName] || 0) + 1;
    for (const i of installed) { const m = i.id.split('@')[1]; installedCounts[m] = (installedCounts[m] || 0) + 1; }
  } catch {}
  const names = new Set([...Object.keys(known), ...cli.map(c => c.name)]);
  const out = [];
  for (const name of names) {
    const k = known[name] || {}; const c = cli.find(x => x.name === name) || {};
    const loc = k.installLocation || c.installLocation;
    const src = k.source || {};
    out.push({
      name, source: src.source || c.source, repo: src.repo || c.repo, url: src.url || c.url, path: src.path || c.path,
      installLocation: loc, lastUpdated: k.lastUpdated, healthy: loc ? await exists(loc) : false,
      pluginCount: counts[name] || 0, installedCount: installedCounts[name] || 0, declared: !!c.name,
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
function sourceString(m) { return m.repo || m.url || m.path; }
function checkSource(src) {
  // A leading "-" would be read by the CLI as an option, not a source.
  if (typeof src !== 'string' || !src.trim() || src.length > 500 || /[\s;&|`$<>]/.test(src) || src.trim().startsWith('-')) throw httpError(400, 'Source must be owner/repo, a git/https URL, or a path');
  return src.trim();
}
function checkMkt(name) { if (!/^[A-Za-z0-9._-]+$/.test(name || '')) throw httpError(400, 'Invalid marketplace name'); return name; }

function addMarketplace(session, { source, scope = 'user' }) {
  source = checkSource(source);
  if (!['user', 'project', 'local'].includes(scope)) throw httpError(400, 'Bad scope');
  return jobs.start({ title: `Add marketplace ${source}`, args: ['plugin', 'marketplace', 'add', source, '--scope', scope], session, action: 'marketplace.add', target: source, onDone: invalidate });
}
function removeMarketplace(session, { name }) {
  checkMkt(name);
  return jobs.start({ title: `Remove marketplace ${name}`, args: ['plugin', 'marketplace', 'remove', name], session, action: 'marketplace.remove', target: name, onDone: invalidate });
}
function updateMarketplace(session, { name }) {
  const args = ['plugin', 'marketplace', 'update']; if (name) args.push(checkMkt(name));
  return jobs.start({ title: `Update marketplace ${name || '(all)'}`, args, session, action: 'marketplace.update', target: name || '*', onDone: invalidate });
}
async function repairMarketplace(session, { name }) {
  checkMkt(name);
  const m = (await listMarketplaces()).find(x => x.name === name);
  if (!m) throw httpError(404, 'Unknown marketplace');
  if (m.healthy) return updateMarketplace(session, { name });
  const src = sourceString(m);
  if (!src) throw httpError(409, 'Cannot repair: no recorded source');
  const bin = process.env.CLAUDE_BIN || 'claude';
  return jobs.start({ title: `Repair marketplace ${name}`, cmd: 'bash', args: ['-c', `set -x; "${bin}" plugin marketplace remove "$1"; "${bin}" plugin marketplace add "$2"`, 'repair', name, checkSource(src)], session, action: 'marketplace.repair', target: name, onDone: invalidate });
}

module.exports = { catalog, uninstallMany, setEnabledMany, warm, listInstalled, listAvailable, detail, install, uninstall, update, setEnabled, repair, validate, listMarketplaces, addMarketplace, removeMarketplace, updateMarketplace, repairMarketplace, invalidate, health };
