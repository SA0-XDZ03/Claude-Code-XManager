/** Workspaces = folders Claude Code has been used in (~/.claude.json "projects") plus their session history. */
const fsp = require('fs').promises;
const path = require('path');
const P = require('./paths');
const { readJson, writeJson, exists, moveToTrash, within, safeName, httpError, dirSize } = require('./fsutil');

const slugOf = p => p.replace(/[^A-Za-z0-9]/g, '-');

async function list() {
  const cj = await readJson(P.CLAUDE_JSON, {});
  const projects = cj.projects || {};
  const installed = (await readJson(P.INSTALLED_PLUGINS, { plugins: {} })).plugins || {};
  let slugs = []; try { slugs = await fsp.readdir(P.PROJECTS_DIR); } catch {}
  const paths = new Set(Object.keys(projects));
  const out = [];
  for (const p of paths) {
    const slug = slugOf(p);
    const sessDir = path.join(P.PROJECTS_DIR, slug);
    let sessions = 0, lastActive = null;
    try {
      for (const f of await fsp.readdir(sessDir)) if (f.endsWith('.jsonl')) {
        sessions++; const st = await fsp.stat(path.join(sessDir, f));
        if (!lastActive || st.mtime > lastActive) lastActive = st.mtime;
      }
    } catch {}
    const cfg = projects[p] || {};
    const plugins = Object.entries(installed).flatMap(([id, recs]) => recs.filter(r => r.projectPath === p).map(r => ({ id, scope: r.scope })));
    let skills = 0; try { skills = (await fsp.readdir(path.join(p, '.claude', 'skills'))).filter(n => !n.startsWith('.')).length; } catch {}
    out.push({
      path: p, name: path.basename(p) || p, slug, exists: await exists(p), registered: true,
      hasClaudeMd: await exists(path.join(p, 'CLAUDE.md')), hasSettings: await exists(path.join(p, '.claude', 'settings.json')), hasMcp: await exists(path.join(p, '.mcp.json')),
      isGit: await exists(path.join(p, '.git')), sessions, lastActive, plugins, skills,
      trusted: !!cfg.hasTrustDialogAccepted, allowedTools: cfg.allowedTools || [], mcpServers: Object.keys(cfg.mcpServers || {}),
      lastCost: cfg.lastCost, isHome: p === P.HOME,
    });
  }
  // History folders whose workspace is no longer registered (orphans)
  const known = new Set(out.map(w => w.slug));
  for (const s of slugs) if (!known.has(s)) {
    let n = 0; try { n = (await fsp.readdir(path.join(P.PROJECTS_DIR, s))).filter(f => f.endsWith('.jsonl')).length; } catch {}
    out.push({ path: null, name: s, slug: s, exists: false, registered: false, orphan: true, sessions: n, plugins: [], skills: 0 });
  }
  return out.sort((a, b) => String(b.lastActive || '').localeCompare(String(a.lastActive || '')));
}

function checkPath(p) {
  if (typeof p !== 'string' || !path.isAbsolute(p)) throw httpError(400, 'Absolute path required');
  return path.resolve(p);
}

async function get(p) {
  p = checkPath(p);
  const w = (await list()).find(x => x.path === p);
  if (!w) throw httpError(404, 'Workspace not registered');
  const read = f => fsp.readFile(path.join(p, f), 'utf8').catch(() => null);
  const historySize = await dirSize(path.join(P.PROJECTS_DIR, w.slug));
  return { ...w, claudeMd: await read('CLAUDE.md'), settings: await read('.claude/settings.json'), settingsLocal: await read('.claude/settings.local.json'), mcp: await read('.mcp.json'), historySize, openCommand: `cd ${JSON.stringify(p)} && claude` };
}

async function create({ path: p, name, claudeMd, register = true }) {
  p = checkPath(p);
  within(P.HOME, p); // new folders only under the home directory
  const existed = await exists(p);
  await fsp.mkdir(path.join(p, '.claude'), { recursive: true });
  if (!await exists(path.join(p, 'CLAUDE.md'))) await fsp.writeFile(path.join(p, 'CLAUDE.md'), claudeMd || `# ${name || path.basename(p)}\n\nProject notes and instructions for Claude Code.\n`);
  if (!await exists(path.join(p, '.claude', 'settings.json'))) await fsp.writeFile(path.join(p, '.claude', 'settings.json'), '{\n  "permissions": { "allow": [], "deny": [] }\n}\n');
  if (register) {
    const cj = await readJson(P.CLAUDE_JSON, {});
    cj.projects = cj.projects || {};
    if (!cj.projects[p]) { cj.projects[p] = { allowedTools: [], mcpServers: {}, hasTrustDialogAccepted: false }; await writeJson(P.CLAUDE_JSON, cj); }
  }
  return { path: p, created: !existed };
}

const EDITABLE = { claudeMd: 'CLAUDE.md', settings: '.claude/settings.json', settingsLocal: '.claude/settings.local.json', mcp: '.mcp.json' };
async function saveFile(p, which, content) {
  p = checkPath(p);
  const rel = EDITABLE[which];
  if (!rel) throw httpError(400, 'Unknown file');
  if (!(await readJson(P.CLAUDE_JSON, {})).projects?.[p]) throw httpError(404, 'Workspace not registered');
  if (typeof content !== 'string' || content.length > 2 * 1024 * 1024) throw httpError(400, 'Bad content');
  if (which !== 'claudeMd') try { JSON.parse(content); } catch (e) { throw httpError(400, `Invalid JSON: ${e.message}`); }
  const f = path.join(p, rel);
  await fsp.mkdir(path.dirname(f), { recursive: true });
  if (await exists(f)) await fsp.copyFile(f, f + '.bak');
  await fsp.writeFile(f, content);
}

async function setTrust(p, trusted) {
  p = checkPath(p);
  const cj = await readJson(P.CLAUDE_JSON, {});
  if (!cj.projects?.[p]) throw httpError(404, 'Workspace not registered');
  cj.projects[p].hasTrustDialogAccepted = !!trusted;
  await writeJson(P.CLAUDE_JSON, cj);
}

/**
 * Delete levels:
 *   forget   – unregister from ~/.claude.json (history and files kept)
 *   history  – move the workspace's chat history to trash (files kept)
 *   both     – forget + history
 * The project folder itself is never deleted by the dashboard.
 */
async function remove({ path: p, slug, mode = 'forget' }) {
  const trash = [];
  if (p) p = checkPath(p);
  slug = slug || (p && slugOf(p));
  if (mode === 'forget' || mode === 'both') {
    if (!p) throw httpError(400, 'Path required to forget a workspace');
    const cj = await readJson(P.CLAUDE_JSON, {});
    if (cj.projects?.[p]) { delete cj.projects[p]; await writeJson(P.CLAUDE_JSON, cj); }
  }
  if (mode === 'history' || mode === 'both') {
    // safeName rejects "", "." and ".." — any of those would resolve to the whole projects folder (every chat history).
    const dir = within(P.PROJECTS_DIR, path.join(P.PROJECTS_DIR, safeName(slug)));
    if (await exists(dir)) trash.push(await moveToTrash(dir, 'workspace-history', slug));
  }
  return { trash };
}

module.exports = { list, get, create, saveFile, setTrust, remove, slugOf };
