/** Skills at user scope (~/.claude/skills), project scope (<project>/.claude/skills) and read-only plugin scope. */
const fsp = require('fs').promises;
const path = require('path');
const os = require('os');
const P = require('./paths');
const jobs = require('./jobs');
const security = require('./security');
const auth = require('./auth');
const origins = require('./origins');
const { readJson, writeJson, exists, moveToTrash, safeName, within, httpError, parseFrontmatter, dirSize } = require('./fsutil');

const SETTINGS_LOCAL = path.join(P.CLAUDE_DIR, 'settings.local.json');

async function projectPaths() {
  const cj = await readJson(P.CLAUDE_JSON, {});
  return Object.keys(cj.projects || {}).filter(p => p !== P.HOME);
}

function rootFor(scope, projectPath) {
  if (scope === 'user') return P.SKILLS_DIR;
  if (scope === 'project') {
    if (!projectPath || !path.isAbsolute(projectPath)) throw httpError(400, 'Project scope needs an absolute workspace path');
    return path.join(projectPath, '.claude', 'skills');
  }
  throw httpError(400, 'Scope must be user or project (plugin skills are managed through their plugin)');
}

async function readSkill(dir) {
  const file = path.join(dir, 'SKILL.md');
  const text = await fsp.readFile(file, 'utf8').catch(() => null);
  const st = await fsp.stat(dir).catch(() => null);
  const fm = text ? parseFrontmatter(text) : { data: {}, hasFrontmatter: false };
  const name = path.basename(dir);
  const problems = [];
  if (!text) problems.push('SKILL.md missing');
  else {
    if (!fm.hasFrontmatter) problems.push('No YAML frontmatter');
    if (!fm.data.name) problems.push('Frontmatter has no name');
    else if (fm.data.name !== name) problems.push(`Frontmatter name "${fm.data.name}" differs from folder "${name}"`);
    if (!fm.data.description) problems.push('Frontmatter has no description');
  }
  const src = await readJson(path.join(dir, '.ccm-source.json'));
  return {
    name, title: fm.data.name || name, description: fm.data.description || '', license: fm.data.license,
    version: (fm.data.metadata && fm.data.metadata.version) || fm.data.version, allowedTools: fm.data['allowed-tools'],
    path: dir, modified: st?.mtime, problems, isGit: await exists(path.join(dir, '.git')), source: src,
  };
}

async function listDir(root, scope, extra = {}) {
  let ents; try { ents = await fsp.readdir(root, { withFileTypes: true }); } catch { return []; }
  const out = [];
  for (const e of ents) {
    if (!(e.isDirectory() || e.isSymbolicLink()) || e.name.startsWith('.')) continue;
    const dir = path.join(root, e.name);
    if (dir === origins.ACCOUNT_SKILLS) continue; // container of account-synced skills, listed separately
    const o = scope === 'plugin' ? { origin: 'plugin' } : await origins.skillOrigin(dir);
    out.push({ ...(await readSkill(dir)), scope, ...extra, origin: o.origin, linkTarget: o.target, lock: o.lock });
  }
  return out;
}

async function list({ includePlugins = true } = {}) {
  const overrides = (await readJson(SETTINGS_LOCAL, {})).skillOverrides || {};
  const all = [...await listDir(P.SKILLS_DIR, 'user')];
  for (const pp of await projectPaths()) all.push(...await listDir(path.join(pp, '.claude', 'skills'), 'project', { projectPath: pp }));
  // Skills synced from the claude.ai account: managed there, read-only here.
  for (const dir of await origins.accountSkillDirs()) all.push({ ...(await readSkill(dir)), scope: 'account', readOnly: true, origin: 'account' });
  if (includePlugins) {
    const inst = (await readJson(P.INSTALLED_PLUGINS, { plugins: {} })).plugins || {};
    const seen = new Set();
    for (const [id, recs] of Object.entries(inst)) for (const r of recs) {
      if (seen.has(r.installPath)) continue; seen.add(r.installPath);
      all.push(...await listDir(path.join(r.installPath, 'skills'), 'plugin', { plugin: id, readOnly: true }));
    }
  }
  for (const s of all) {
    const key = s.scope === 'plugin' ? `${s.plugin.split('@')[0]}:${s.name}` : s.scope === 'account' ? `account:${s.name}` : s.name;
    s.key = key;
    s.enabled = overrides[key] !== 'off';
  }
  return all;
}

function resolve(scope, projectPath, name) {
  const root = rootFor(scope, projectPath);
  return within(root, path.join(root, safeName(name)));
}

async function get({ scope, projectPath, name }) {
  const dir = resolve(scope, projectPath, name);
  if (!await exists(dir)) throw httpError(404, 'Skill not found');
  const s = await readSkill(dir);
  const files = [];
  async function walk(d, rel = '') {
    for (const e of await fsp.readdir(d, { withFileTypes: true })) {
      if (e.name === '.git') continue;
      const r = path.join(rel, e.name);
      if (e.isDirectory()) await walk(path.join(d, e.name), r); else files.push(r);
      if (files.length > 300) return;
    }
  }
  await walk(await fsp.realpath(dir));
  return { ...s, scope, projectPath, content: await fsp.readFile(path.join(dir, 'SKILL.md'), 'utf8').catch(() => ''), files, size: await dirSize(await fsp.realpath(dir)) };
}

/** Plugin skills are read-only, but viewing them is useful. */
async function getPluginSkill(dir) {
  const inst = (await readJson(P.INSTALLED_PLUGINS, { plugins: {} })).plugins || {};
  const ok = Object.values(inst).flat().some(r => path.resolve(dir).startsWith(path.resolve(r.installPath) + path.sep));
  if (!ok) throw httpError(400, 'Not a plugin skill path');
  return { ...(await readSkill(dir)), scope: 'plugin', readOnly: true, content: await fsp.readFile(path.join(dir, 'SKILL.md'), 'utf8').catch(() => '') };
}

/** Skills synced from the claude.ai account are read-only here. */
async function getAccountSkill(dir) {
  const d = path.resolve(String(dir || ''));
  if (!d.startsWith(origins.ACCOUNT_SKILLS + path.sep)) throw httpError(400, 'Not an account skill path');
  if (!(await origins.accountSkillDirs()).includes(d)) throw httpError(404, 'Skill not found');
  return { ...(await readSkill(d)), scope: 'account', readOnly: true, origin: 'account', content: await fsp.readFile(path.join(d, 'SKILL.md'), 'utf8').catch(() => '') };
}

function template(name, description, body) {
  const desc = String(description || '').replace(/\n/g, ' ').trim();
  return `---\nname: ${name}\ndescription: ${JSON.stringify(desc)}\n---\n\n${body || `# ${name}\n\nDescribe when and how Claude should use this skill.\n`}`;
}

async function create({ scope, projectPath, name, description, body }) {
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(name || '')) throw httpError(400, 'Skill name: lowercase letters, digits and hyphens');
  if (!description || description.length < 10) throw httpError(400, 'Description must say when to use the skill (10+ chars)');
  const dir = resolve(scope, projectPath, name);
  if (await exists(dir)) throw httpError(409, 'A skill with that name already exists');
  await fsp.mkdir(dir, { recursive: true });
  await fsp.writeFile(path.join(dir, 'SKILL.md'), template(name, description, body));
  return readSkill(dir);
}

async function save({ scope, projectPath, name, content }) {
  const dir = resolve(scope, projectPath, name);
  if (!await exists(dir)) throw httpError(404, 'Skill not found');
  if (typeof content !== 'string' || content.length > 1024 * 1024) throw httpError(400, 'Content missing or too large');
  if (!parseFrontmatter(content).hasFrontmatter) throw httpError(400, 'SKILL.md must start with --- frontmatter ---');
  const file = path.join(dir, 'SKILL.md');
  if (await exists(file)) await fsp.copyFile(file, file + '.bak');
  await fsp.writeFile(file, content);
  return readSkill(dir);
}

/**
 * Remove a user/project skill (to the trash). For links created by `npx skills`, `everywhere` also trashes the shared
 * copy in ~/.agents/skills and its lock entry (other AI agents that use that folder lose it too).
 * Broken links can be removed as well (existence is checked with lstat, not by following the link).
 */
async function remove({ scope, projectPath, name, everywhere = false }) {
  const dir = resolve(scope, projectPath, name);
  return origins.removeSkill(dir, { everywhere: !!everywhere, label: `${name} (${scope})` });
}

async function setEnabled({ key, enabled }) {
  if (!/^[A-Za-z0-9._:-]{1,200}$/.test(key || '')) throw httpError(400, 'Bad skill key');
  const s = await readJson(SETTINGS_LOCAL, {});
  s.skillOverrides = s.skillOverrides || {};
  if (enabled) delete s.skillOverrides[key]; else s.skillOverrides[key] = 'off';
  await writeJson(SETTINGS_LOCAL, s);
  return { key, enabled };
}

/** Repair: create missing frontmatter / fix name mismatch / add placeholder description. */
async function repair({ scope, projectPath, name }) {
  const dir = resolve(scope, projectPath, name);
  const file = path.join(dir, 'SKILL.md');
  const fixes = [];
  let text = await fsp.readFile(file, 'utf8').catch(() => null);
  if (text === null) {
    const mds = (await fsp.readdir(dir)).filter(f => /\.md$/i.test(f));
    if (mds.length === 1) { await fsp.rename(path.join(dir, mds[0]), file); text = await fsp.readFile(file, 'utf8'); fixes.push(`Renamed ${mds[0]} to SKILL.md`); }
    else { await fsp.writeFile(file, template(name, `Use when working with ${name}. (Edit this description.)`)); fixes.push('Created SKILL.md'); return { fixes, skill: await readSkill(dir) }; }
  }
  await fsp.copyFile(file, file + '.bak');
  const fm = parseFrontmatter(text);
  if (!fm.hasFrontmatter) {
    const firstPara = text.replace(/^#.*\n/, '').trim().split(/\n\s*\n/)[0]?.replace(/\s+/g, ' ').slice(0, 300) || `Use when working with ${name}.`;
    text = template(name, firstPara, text); fixes.push('Added frontmatter');
  } else {
    let head = text.slice(0, text.length - fm.body.length);
    if (!fm.data.name) { head = head.replace(/^---\r?\n/, `---\nname: ${name}\n`); fixes.push('Added name'); }
    else if (fm.data.name !== name) { head = head.replace(/^name:.*$/m, `name: ${name}`); fixes.push(`Renamed frontmatter name to ${name}`); }
    if (!fm.data.description) { head = head.replace(/^---\r?\n/, `---\ndescription: "Use when working with ${name}. (Edit this description.)"\n`); fixes.push('Added placeholder description'); }
    text = head + fm.body;
  }
  // Remove world-writable bits.
  for (const f of await fsp.readdir(dir)) { const p = path.join(dir, f); const st = await fsp.stat(p); if (st.mode & 0o002) { await fsp.chmod(p, st.mode & ~0o002); fixes.push(`Removed world-write on ${f}`); } }
  await fsp.writeFile(file, text);
  if (!fixes.length) fixes.push('Nothing to fix');
  return { fixes, skill: await readSkill(dir) };
}

/**
 * Install from a git repo (owner/repo or URL) or local folder. Clones into a temp dir, finds SKILL.md folders,
 * risk-scans them, and copies them in. Blocks "high" risk if policy says so.
 */
async function installFrom(session, { source, subpath = '', scope = 'user', projectPath, overrideRisk = false }) {
  if (typeof source !== 'string' || !source.trim() || /[\s;&|`$<>]/.test(source)) throw httpError(400, 'Invalid source');
  if (subpath && (/\.\./.test(subpath) || path.isAbsolute(subpath))) throw httpError(400, 'Invalid subpath');
  const root = rootFor(scope, projectPath);
  let base, tmp;
  if (source.startsWith('/') || source.startsWith('~')) {
    base = source.replace(/^~/, P.HOME);
    if (!await exists(base)) throw httpError(404, 'Local folder not found');
  } else {
    const url = /^[\w.-]+\/[\w.-]+$/.test(source) ? `https://github.com/${source}.git` : source;
    if (!/^(https:\/\/|git@)/.test(url)) throw httpError(400, 'Only https:// or git@ URLs, or owner/repo');
    tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'ccm-skill-'));
    await jobs.run(['clone', '--depth', '1', '--', url, path.join(tmp, 'repo')], { cmd: 'git', timeout: 180000 });
    base = path.join(tmp, 'repo');
  }
  try {
    const start = within(base, path.join(base, subpath));
    const found = [];
    async function find(d, depth) {
      if (depth > 4) return;
      if (await exists(path.join(d, 'SKILL.md'))) { found.push(d); return; }
      for (const e of await fsp.readdir(d, { withFileTypes: true }).catch(() => [])) if (e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules') await find(path.join(d, e.name), depth + 1);
    }
    await find(start, 0);
    if (!found.length) throw httpError(404, 'No SKILL.md found at that source');
    const results = [];
    for (const dir of found.slice(0, 100)) {
      const name = path.basename(dir === base ? source.split('/').pop().replace(/\.git$/, '') : dir).toLowerCase().replace(/[^a-z0-9-]/g, '-');
      const risk = await security.scan(dir, { kind: 'skill', source });
      const dest = path.join(root, name);
      if (await exists(dest)) { results.push({ name, status: 'skipped', reason: 'already installed', risk: risk.level }); continue; }
      if ((risk.level === 'high' || risk.level === 'critical') && auth.getPolicy().blockHighRiskInstalls && !(overrideRisk && session.role === 'admin')) {
        results.push({ name, status: 'blocked', reason: 'high risk (policy)', risk: risk.level, findings: risk.findings.slice(0, 5) }); continue;
      }
      await fsp.mkdir(root, { recursive: true });
      await fsp.cp(dir, dest, { recursive: true, filter: s => !s.split(path.sep).includes('.git') });
      await fsp.writeFile(path.join(dest, '.ccm-source.json'), JSON.stringify({ source, subpath: path.relative(base, dir), installedAt: new Date().toISOString() }, null, 2));
      results.push({ name, status: 'installed', risk: risk.level });
    }
    return results;
  } finally { if (tmp) await fsp.rm(tmp, { recursive: true, force: true }); }
}

/** Update: git pull if it's a checkout, otherwise reinstall from the recorded source (old copy goes to trash). */
async function updateSkill(session, { scope, projectPath, name }) {
  const dir = resolve(scope, projectPath, name);
  if (await exists(path.join(dir, '.git'))) {
    return { mode: 'git', output: await jobs.run(['-C', dir, 'pull', '--ff-only'], { cmd: 'git', timeout: 120000 }) };
  }
  const src = await readJson(path.join(dir, '.ccm-source.json'));
  if (!src) throw httpError(409, 'No update source recorded for this skill (it was not installed through the dashboard and is not a git checkout)');
  const { restoreTrash } = require('./fsutil');
  const trashId = await moveToTrash(dir, 'skill', `${name} (pre-update)`);
  let res;
  try { res = await installFrom(session, { source: src.source, subpath: src.subpath, scope, projectPath }); }
  catch (e) { await restoreTrash(trashId).catch(() => {}); throw e; }
  // A blocked (policy), skipped or renamed reinstall must not leave the user without the skill: put the old copy back.
  const mine = res.find(r => r.name === name);
  if (mine?.status !== 'installed') {
    await restoreTrash(trashId);
    const why = mine ? `${mine.status}${mine.reason ? `: ${mine.reason}` : ''}` : 'the source no longer provides a skill with this name';
    throw Object.assign(httpError(409, `Update not applied (${why}). The installed version was kept.`), { results: res });
  }
  return { mode: 'reinstall', results: res, previousVersionInTrash: trashId };
}

async function scan({ scope, projectPath, name }) {
  return security.scan(resolve(scope, projectPath, name), { kind: 'skill', scope, name });
}

module.exports = { getAccountSkill, list, get, getPluginSkill, create, save, remove, setEnabled, repair, installFrom, updateSkill, scan, projectPaths };
