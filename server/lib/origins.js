/**
 * Where every plugin and skill comes from, whether Claude Code actually loads it, and how to remove it.
 *
 * Claude Code assembles its plugins from several places, and `claude plugin uninstall` only knows one of them
 * (installed_plugins.json). Everything else answers "Plugin … not found". This module finds them all:
 *
 *   builtin       ships inside Claude Code (`…@builtin`). Can be disabled, never uninstalled.
 *   installed     recorded in installed_plugins.json → `claude plugin uninstall` (run in the project folder).
 *   orphaned      install record for a project folder that no longer exists: the CLI cannot run there, so the
 *                 record is removed from installed_plugins.json directly (cached files go to the trash).
 *   enabled-only  switched on in a settings file's `enabledPlugins` but never recorded as installed: the CLI says
 *                 "not found"; removing it means deleting the key from that settings file.
 *   account       synced from your claude.ai account (a marketplace with source "claudeai"). Claude Code offers
 *                 these on every machine; "declining" one here adds it to `declinedPlugins` in ~/.claude.json.
 *                 To remove it everywhere, remove it in claude.ai.
 *   cache         files left in ~/.claude/plugins/cache that nothing references. Not loaded; safe to delete.
 *
 * Skills: local folders, links created by the `npx skills` tool (real copy in ~/.agents/skills, shared with other
 * agents), skills synced from the claude.ai account (~/.claude/skills/synced/<account>/…), and plugin skills.
 */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { execFile } = require('child_process');
const P = require('./paths');
const plugins = require('./plugins');
const { readJson, writeJson, exists, moveToTrash, httpError, safeName, within } = require('./fsutil');

const CACHE_DIR = path.join(P.PLUGINS_DIR, 'cache');
const SYNCED_DIR = path.join(P.PLUGINS_DIR, 'synced');
const AGENTS_SKILLS = path.join(P.HOME, '.agents', 'skills');
const AGENTS_LOCK = path.join(P.HOME, '.agents', '.skill-lock.json');
const ACCOUNT_SKILLS = path.join(P.SKILLS_DIR, 'synced');

const ORIGINS = {
  builtin: { label: 'Built into Claude Code', removable: false, how: 'Ships with Claude Code. It can be disabled, not uninstalled.' },
  installed: { label: 'Installed', removable: true, how: 'Uninstalled with `claude plugin uninstall`, run in its scope.' },
  orphaned: { label: 'Orphaned install', removable: true, how: 'Its project folder no longer exists, so the CLI cannot uninstall it. The record is removed from installed_plugins.json and the cached files go to the trash.' },
  'enabled-only': { label: 'Enabled in settings only', removable: true, how: 'Switched on in a settings file but never recorded as installed, so `claude plugin uninstall` says "not found". Removing deletes the entry from that settings file.' },
  account: { label: 'From your claude.ai account', removable: true, how: 'Synced from your claude.ai account. Declining stops Claude Code loading it on this machine; to remove it everywhere, remove it from your account in claude.ai.' },
  cache: { label: 'Leftover files', removable: true, how: 'Cached files nothing refers to. Claude Code does not load them; deleting frees disk space.' },
};

/* ---------------- sources ---------------- */
async function accountMarketplaces() {
  const out = new Set();
  for (const d of await fsp.readdir(SYNCED_DIR).catch(() => [])) {
    const m = await readJson(path.join(SYNCED_DIR, d, '.marketplaces.json'));
    for (const row of m?.rows || []) if (row.source?.source === 'claudeai' && row.name) out.add(row.name);
  }
  return out;
}
async function claudeJson() { return readJson(P.CLAUDE_JSON, {}); }

async function projectList(raw) {
  const cj = await claudeJson();
  const set = new Set(Object.keys(cj.projects || {}).filter(p => p !== P.HOME));
  for (const recs of Object.values(raw)) for (const r of recs) if (r.projectPath) set.add(r.projectPath);
  return [...set];
}
/** Every settings file that can switch plugins on, with the scope it represents. */
async function settingsFiles(projects) {
  const out = [{ file: path.join(P.CLAUDE_DIR, 'settings.json'), scope: 'user' }, { file: path.join(P.CLAUDE_DIR, 'settings.local.json'), scope: 'user' }];
  for (const p of projects) {
    out.push({ file: path.join(p, '.claude', 'settings.json'), scope: 'project', projectPath: p });
    out.push({ file: path.join(p, '.claude', 'settings.local.json'), scope: 'local', projectPath: p });
  }
  return out;
}
async function newestVersionDir(dir) {
  const ents = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
  let best = null;
  for (const e of ents) {
    if (!e.isDirectory()) continue;
    const st = await fsp.stat(path.join(dir, e.name)).catch(() => null);
    if (st && (!best || st.mtimeMs > best.mtimeMs)) best = { path: path.join(dir, e.name), mtimeMs: st.mtimeMs, version: e.name };
  }
  return best;
}
async function manifestOf(dir) {
  if (!dir) return {};
  return (await readJson(path.join(dir, '.claude-plugin', 'plugin.json'))) || (await readJson(path.join(dir, 'plugin.json'))) || {};
}

/** Running Claude Code sessions (they keep config in memory and load plugins only at start). */
async function claudeProcesses() {
  const own = new Set([process.pid, process.ppid]);
  if (process.platform === 'linux') {
    const out = [];
    for (const pid of await fsp.readdir('/proc').catch(() => [])) {
      if (!/^\d+$/.test(pid) || own.has(Number(pid))) continue;
      const cmd = await fsp.readFile(`/proc/${pid}/cmdline`, 'utf8').catch(() => '');
      const argv = cmd.split('\0').filter(Boolean);
      if (!argv.length) continue;
      const isClaude = path.basename(argv[0]) === 'claude' || argv.slice(0, 3).some(a => /claude-code[\\/]cli\.js$/.test(a));
      if (!isClaude || ['plugin', 'auth', 'mcp', '--version'].includes(argv[1])) continue; // our own short CLI calls
      out.push({ pid: Number(pid), cwd: await fsp.readlink(`/proc/${pid}/cwd`).catch(() => null) });
    }
    return out;
  }
  if (process.platform === 'darwin') {
    return new Promise(resolve => execFile('ps', ['-axo', 'pid=,command='], { timeout: 5000 }, (err, stdout) => {
      if (err) return resolve(null);
      resolve(stdout.split('\n').map(l => /^\s*(\d+)\s+(.*)$/.exec(l)).filter(Boolean)
        .filter(([, pid, c]) => !own.has(Number(pid)) && /(^|\/)claude(\s|$)|claude-code\/cli\.js/.test(c) && !/\bclaude (plugin|auth|mcp)\b/.test(c))
        .map(([, pid]) => ({ pid: Number(pid), cwd: null })));
    }));
  }
  return null; // unknown on this platform
}

/* ---------------- plugin inventory ---------------- */
const keyOf = r => [r.origin, r.id, r.scope || '', r.projectPath || '', r.settingsFile || ''].join('|');

async function pluginInventory() {
  const raw = (await readJson(P.INSTALLED_PLUGINS, { plugins: {} })).plugins || {};
  const cli = await plugins.listInstalled().catch(() => []);
  const cj = await claudeJson();
  const declined = new Set(cj.declinedPlugins || []);
  const accountMkts = await accountMarketplaces();
  const projects = await projectList(raw);
  const rows = [];
  const referenced = new Set(); // "name@marketplace" with an install record or a settings entry

  for (const p of cli.filter(x => String(x.id).endsWith('@builtin'))) {
    rows.push({ id: p.id, name: p.displayName || p.id.split('@')[0], marketplace: 'builtin', origin: 'builtin', scope: 'user', enabled: !!p.enabled, active: !!p.enabled, description: p.summary || '', category: p.category, version: p.version, defaultEnabled: p.defaultEnabled });
  }
  for (const [id, recs] of Object.entries(raw)) {
    referenced.add(id);
    for (const rec of recs) {
      const projectExists = rec.scope === 'user' || !rec.projectPath || await exists(rec.projectPath);
      const live = cli.find(x => x.id === id && x.installPath === rec.installPath);
      const man = await manifestOf(rec.installPath);
      const enabled = live ? (rec.scope === 'user' ? !!live.enabled : !!(live.projectEnabled ?? live.enabled)) : false;
      rows.push({ id, name: id.split('@')[0], marketplace: id.split('@')[1], origin: projectExists ? 'installed' : 'orphaned', scope: rec.scope, projectPath: rec.projectPath || null,
        installPath: rec.installPath, installPathExists: await exists(rec.installPath || ''), version: rec.version, enabled, active: projectExists && enabled, description: man.description || '' });
    }
  }
  for (const sf of await settingsFiles(projects)) {
    const s = await readJson(sf.file);
    for (const [id, val] of Object.entries(s?.enabledPlugins || {})) {
      if (id.endsWith('@builtin')) continue;
      const covered = (raw[id] || []).some(r => (sf.scope === 'user' ? r.scope === 'user' : r.projectPath === sf.projectPath));
      if (covered) continue;
      referenced.add(id);
      const [name, mkt] = id.split('@');
      const ver = mkt ? await newestVersionDir(path.join(CACHE_DIR, mkt, name)) : null;
      const projectExists = !sf.projectPath || await exists(sf.projectPath);
      rows.push({ id, name, marketplace: mkt, origin: 'enabled-only', scope: sf.scope, projectPath: sf.projectPath || null, settingsFile: sf.file,
        installPath: ver?.path || null, installPathExists: !!ver, version: ver?.version, enabled: val === true, active: val === true && projectExists && !!ver, description: (await manifestOf(ver?.path)).description || '' });
    }
  }
  for (const mkt of await fsp.readdir(CACHE_DIR).catch(() => [])) {
    for (const name of await fsp.readdir(path.join(CACHE_DIR, mkt)).catch(() => [])) {
      const id = `${name}@${mkt}`;
      if (referenced.has(id)) continue;
      const ver = await newestVersionDir(path.join(CACHE_DIR, mkt, name));
      if (!ver) continue;
      const man = await manifestOf(ver.path);
      if (accountMkts.has(mkt)) {
        const isDeclined = declined.has(id);
        rows.push({ id, name, marketplace: mkt, origin: 'account', scope: 'account', installPath: ver.path, installPathExists: true, version: ver.version, declined: isDeclined, enabled: !isDeclined, active: !isDeclined, description: man.description || '' });
      } else {
        rows.push({ id, name, marketplace: mkt, origin: 'cache', scope: null, installPath: ver.path, cacheDir: path.join(CACHE_DIR, mkt, name), installPathExists: true, version: ver.version, enabled: false, active: false, description: man.description || '' });
      }
    }
  }
  for (const r of rows) { r.key = keyOf(r); r.originLabel = ORIGINS[r.origin].label; r.removable = ORIGINS[r.origin].removable; r.how = ORIGINS[r.origin].how; }
  const summary = {};
  for (const r of rows) summary[r.origin] = (summary[r.origin] || 0) + 1;
  return { rows, summary, accountMarketplaces: [...accountMkts], origins: ORIGINS, claudeSessions: await claudeProcesses() };
}

async function findPlugin(key) {
  const inv = await pluginInventory();
  const row = inv.rows.find(r => r.key === key);
  if (!row) throw httpError(404, 'That plugin entry no longer exists. Refresh the list.');
  return { row, inv };
}

/* ---------------- plugin actions ---------------- */
/** Edit ~/.claude.json's declinedPlugins (atomic, backed up). */
async function setDeclined(id, on) {
  const cj = await readJson(P.CLAUDE_JSON);
  if (!cj) throw httpError(500, `${P.CLAUDE_JSON} is missing or unreadable`);
  const list = new Set(cj.declinedPlugins || []);
  if (on) list.add(id); else list.delete(id);
  cj.declinedPlugins = [...list];
  await writeJson(P.CLAUDE_JSON, cj);
}

/**
 * Remove a plugin the way its origin requires. Returns { mode, job?, trashId?, undo? }.
 * `undo` describes how to reverse it (used by the response history).
 */
async function removePlugin(session, row, { purgeCache = false } = {}) {
  switch (row.origin) {
    case 'builtin': throw httpError(409, `${row.id} is built into Claude Code: it can be disabled, not uninstalled.`);
    case 'installed':
      return { mode: 'cli-uninstall', job: plugins.uninstall(session, { id: row.id, scope: row.scope, projectPath: row.projectPath }), undo: null };
    case 'orphaned': {
      const data = await readJson(P.INSTALLED_PLUGINS, { plugins: {} });
      const recs = data.plugins[row.id] || [];
      const keep = recs.filter(r => !(r.installPath === row.installPath && r.scope === row.scope && (r.projectPath || null) === row.projectPath));
      if (keep.length === recs.length) throw httpError(409, 'Install record already gone');
      if (keep.length) data.plugins[row.id] = keep; else delete data.plugins[row.id];
      await writeJson(P.INSTALLED_PLUGINS, data);
      const stillUsed = Object.values(data.plugins).flat().some(r => r.installPath === row.installPath);
      const trashId = !stillUsed && row.installPath && await exists(row.installPath) ? await moveToTrash(row.installPath, 'plugin-cache', `${row.id} (orphaned ${row.scope} install)`) : null;
      plugins.invalidate();
      return { mode: 'record-removed', trashId, undo: { type: 'reinsert-record', id: row.id, record: recs.find(r => r.installPath === row.installPath), trashId } };
    }
    case 'enabled-only': {
      const s = await readJson(row.settingsFile);
      if (!s?.enabledPlugins || !(row.id in s.enabledPlugins)) throw httpError(409, 'The settings entry is already gone');
      const prev = s.enabledPlugins[row.id];
      delete s.enabledPlugins[row.id];
      await writeJson(row.settingsFile, s);
      plugins.invalidate();
      return { mode: 'settings-entry-removed', undo: { type: 'settings-entry', file: row.settingsFile, id: row.id, value: prev } };
    }
    case 'account': {
      await setDeclined(row.id, true);
      const trashId = purgeCache && row.installPath ? await moveToTrash(path.dirname(row.installPath), 'plugin-cache', `${row.id} (account plugin cache)`) : null;
      return { mode: 'declined', trashId, undo: { type: 'undecline', id: row.id, trashId } };
    }
    case 'cache': {
      const trashId = await moveToTrash(row.cacheDir, 'plugin-cache', `${row.id} (leftover cache)`);
      return { mode: 'cache-trashed', trashId, undo: { type: 'trash', trashId } };
    }
    default: throw httpError(400, 'Unknown origin');
  }
}

/** Turn a plugin off without removing it. */
async function disablePlugin(session, row, enabled = false) {
  switch (row.origin) {
    case 'builtin': case 'installed':
      return { mode: 'cli', job: plugins.setEnabled(session, { id: row.id, scope: row.scope, projectPath: row.projectPath, enabled }), undo: { type: 'enable', key: row.key, enabled: !enabled } };
    case 'enabled-only': {
      const s = (await readJson(row.settingsFile)) || {};
      const prev = s.enabledPlugins?.[row.id];
      s.enabledPlugins = { ...(s.enabledPlugins || {}), [row.id]: enabled };
      await writeJson(row.settingsFile, s); plugins.invalidate();
      return { mode: 'settings', undo: { type: 'settings-entry', file: row.settingsFile, id: row.id, value: prev } };
    }
    case 'account': await setDeclined(row.id, !enabled); return { mode: enabled ? 'undeclined' : 'declined', undo: { type: enabled ? 'decline' : 'undecline', id: row.id } };
    default: return { mode: 'noop', note: 'Not loaded by Claude Code; nothing to disable.' };
  }
}

/* ---------------- skill origins ---------------- */
async function skillsLock() { return readJson(AGENTS_LOCK, { skills: {} }); }

/** Classify one user/project skill folder. */
async function skillOrigin(dir) {
  const st = await fsp.lstat(dir).catch(() => null);
  if (!st) return { origin: 'missing' };
  if (!st.isSymbolicLink()) return { origin: 'local' };
  const target = await fsp.realpath(dir).catch(() => null);
  if (!target) return { origin: 'broken-link', link: await fsp.readlink(dir).catch(() => null) };
  const agentsReal = await fsp.realpath(AGENTS_SKILLS).catch(() => AGENTS_SKILLS);
  if (target.startsWith(agentsReal + path.sep)) {
    const lock = (await skillsLock()).skills?.[path.basename(target)];
    return { origin: 'skills-cli', target, lock: lock ? { source: lock.source, sourceUrl: lock.sourceUrl, installedAt: lock.installedAt } : null };
  }
  return { origin: 'linked', target };
}

const SKILL_ORIGINS = {
  local: 'Local folder',
  'skills-cli': 'Installed with `npx skills` (real copy in ~/.agents/skills, shared with other AI agents)',
  linked: 'Symbolic link to a folder elsewhere',
  'broken-link': 'Broken link (its target is gone)',
  account: 'Synced from your claude.ai account',
  plugin: 'Part of a plugin',
};

/** Skills synced from the claude.ai account: ~/.claude/skills/synced/<account>/<skill>/SKILL.md */
async function accountSkillDirs() {
  const out = [];
  for (const bucket of await fsp.readdir(ACCOUNT_SKILLS).catch(() => [])) {
    const root = path.join(ACCOUNT_SKILLS, bucket);
    const st = await fsp.stat(root).catch(() => null);
    if (!st?.isDirectory()) continue;
    for (const e of await fsp.readdir(root, { withFileTypes: true }).catch(() => [])) if (e.isDirectory() && !e.name.startsWith('.')) out.push(path.join(root, e.name));
  }
  return out;
}

/**
 * Remove a user/project skill. Links made by `npx skills` lose only the link unless `everywhere` is set, in which
 * case the shared copy in ~/.agents/skills goes to the trash too and its lock entry is removed.
 */
async function removeSkill(dir, { everywhere = false, label } = {}) {
  const o = await skillOrigin(dir);
  if (o.origin === 'missing') throw httpError(404, 'Skill not found');
  const trash = [await moveToTrash(dir, 'skill', label || path.basename(dir))];
  let lockEntry = null;
  if (everywhere && o.origin === 'skills-cli') {
    trash.push(await moveToTrash(o.target, 'skill', `${path.basename(o.target)} (shared copy, ~/.agents/skills)`));
    const lock = await skillsLock();
    const name = path.basename(o.target);
    if (lock.skills?.[name]) { lockEntry = { name, value: lock.skills[name] }; delete lock.skills[name]; await writeJson(AGENTS_LOCK, lock); }
  }
  return { origin: o.origin, trash, lockEntry };
}

/* ---------------- undo ---------------- */
async function undo(session, u) {
  const { restoreTrash } = require('./fsutil');
  switch (u.type) {
    case 'trash': return restoreTrash(u.trashId);
    case 'undecline': await setDeclined(u.id, false); if (u.trashId) await restoreTrash(u.trashId); return { ok: true };
    case 'decline': await setDeclined(u.id, true); return { ok: true };
    case 'settings-entry': {
      const s = (await readJson(u.file)) || {};
      s.enabledPlugins = s.enabledPlugins || {};
      if (u.value === undefined) delete s.enabledPlugins[u.id]; else s.enabledPlugins[u.id] = u.value;
      await writeJson(u.file, s); plugins.invalidate(); return { ok: true };
    }
    case 'reinsert-record': {
      if (u.trashId) await restoreTrash(u.trashId);
      const data = await readJson(P.INSTALLED_PLUGINS, { plugins: {} });
      data.plugins[u.id] = [...(data.plugins[u.id] || []), u.record];
      await writeJson(P.INSTALLED_PLUGINS, data); plugins.invalidate(); return { ok: true };
    }
    case 'skill-remove': {
      for (const id of [...u.trash].reverse()) await restoreTrash(id);
      if (u.lockEntry) { const lock = await skillsLock(); lock.skills = { ...(lock.skills || {}), [u.lockEntry.name]: u.lockEntry.value }; await writeJson(AGENTS_LOCK, lock); }
      return { ok: true };
    }
    case 'enable': {
      const { row } = await findPlugin(u.key).catch(() => ({}));
      if (!row) throw httpError(404, 'Plugin entry not found');
      return disablePlugin(session, row, u.enabled);
    }
    default: throw httpError(400, 'This action cannot be undone automatically');
  }
}

module.exports = { ORIGINS, SKILL_ORIGINS, pluginInventory, findPlugin, removePlugin, disablePlugin, skillOrigin, accountSkillDirs, removeSkill, claudeProcesses, accountMarketplaces, undo, setDeclined, AGENTS_SKILLS, ACCOUNT_SKILLS, safeName, within };
