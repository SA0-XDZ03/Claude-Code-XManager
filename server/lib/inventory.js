/**
 * Inventory export: every installed plugin (with its agents, commands, skills, hooks and MCP servers), every skill,
 * every marketplace and optionally the full catalog, as JSON, Markdown, CSV or a ZIP bundle that can also carry the
 * SKILL.md file of every skill.
 */
const fsp = require('fs/promises');
const path = require('path');
const P = require('./paths');
const plugins = require('./plugins');
const skills = require('./skills');
const security = require('./security');
const { createZip } = require('./zip');
const reports = require('./reports');
const { readJson, exists, parseFrontmatter, httpError } = require('./fsutil');

const TYPES = ['plugins', 'skills', 'marketplaces', 'catalog'];
const FORMATS = ['json', 'md', 'csv', 'zip', 'xlsx', 'pdf'];

/* ---------------- readers ---------------- */
async function mdFiles(dir, recursive = false, base = dir) {
  let ents; try { ents = await fsp.readdir(dir, { withFileTypes: true }); } catch { return []; }
  const out = [];
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory() && recursive && !e.name.startsWith('.')) out.push(...await mdFiles(p, true, base));
    else if (e.isFile() && e.name.endsWith('.md') && !/^readme\.md$/i.test(e.name)) out.push({ abs: p, rel: path.relative(base, p) });
  }
  return out;
}
async function frontmatterOf(file) {
  const text = await fsp.readFile(file, 'utf8').catch(() => '');
  const fm = parseFrontmatter(text);
  const firstLine = (fm.body || text).split('\n').map(l => l.trim()).find(l => l && !l.startsWith('#') && !l.startsWith('---')) || '';
  // Block scalars (`description: >`) parse as {}; treat them as missing so the body summary is used instead.
  const data = Object.fromEntries(Object.entries(fm.data || {}).map(([k, v]) => [k, v && typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length ? undefined : v]));
  return { data, summary: firstLine.slice(0, 300) };
}
const listify = v => Array.isArray(v) ? v.join(', ') : typeof v === 'string' ? v : v ? JSON.stringify(v) : undefined;

/** What a plugin ships: read once per install folder. */
const componentCache = new Map();
async function pluginComponents(dir) {
  if (componentCache.has(dir)) return componentCache.get(dir);
  const manifest = (await readJson(path.join(dir, '.claude-plugin', 'plugin.json'))) || (await readJson(path.join(dir, 'plugin.json'))) || {};
  const agents = [];
  for (const f of await mdFiles(path.join(dir, 'agents'), true)) {
    const { data, summary } = await frontmatterOf(f.abs);
    agents.push({ name: data.name || path.basename(f.rel, '.md'), description: data.description || summary, model: data.model, tools: listify(data.tools), file: `agents/${f.rel}` });
  }
  const commands = [];
  for (const f of await mdFiles(path.join(dir, 'commands'), true)) {
    const { data, summary } = await frontmatterOf(f.abs);
    commands.push({ name: `/${f.rel.replace(/\.md$/, '').split(path.sep).join(':')}`, description: data.description || summary, argumentHint: data['argument-hint'], file: `commands/${f.rel}` });
  }
  const skillList = [];
  let ents = []; try { ents = await fsp.readdir(path.join(dir, 'skills'), { withFileTypes: true }); } catch {}
  for (const e of ents) {
    if (!(e.isDirectory() || e.isSymbolicLink())) continue;
    const file = path.join(dir, 'skills', e.name, 'SKILL.md');
    if (!await exists(file)) continue;
    const { data, summary } = await frontmatterOf(file);
    skillList.push({ name: data.name || e.name, description: data.description || summary, file: `skills/${e.name}/SKILL.md` });
  }
  const { hooks } = await security.readHooks(dir).catch(() => ({ hooks: [] }));
  const mcp = await security.readMcp(dir).catch(() => []);
  const lsp = manifest.lspServers && typeof manifest.lspServers === 'object' ? Object.keys(manifest.lspServers) : [];
  const out = {
    manifest,
    agents, commands, skills: skillList,
    hooks: hooks.map(x => ({ event: x.event, matcher: x.matcher, command: x.command })),
    mcpServers: mcp.map(m => ({ name: m.name, transport: m.transport, remote: m.remote, target: m.target })),
    lspServers: lsp,
  };
  componentCache.set(dir, out);
  return out;
}

/** Category / tags / declared source for each plugin, from every marketplace.json on disk. */
async function marketplaceManifests(mkts) {
  const dirs = new Set(mkts.map(m => m.installLocation).filter(Boolean));
  try { for (const e of await fsp.readdir(path.join(P.PLUGINS_DIR, 'marketplaces'), { withFileTypes: true })) if (e.isDirectory()) dirs.add(path.join(P.PLUGINS_DIR, 'marketplaces', e.name)); } catch {}
  const byMarket = {};
  for (const d of dirs) {
    const mj = await readJson(path.join(d, '.claude-plugin', 'marketplace.json')) || await readJson(path.join(d, 'marketplace.json'));
    if (!mj?.name) continue;
    byMarket[mj.name] = { dir: d, owner: mj.owner, description: mj.description || mj.metadata?.description, version: mj.metadata?.version || mj.version, plugins: Object.fromEntries((mj.plugins || []).map(p => [p.name, p])) };
  }
  return byMarket;
}
function sourceText(src) {
  if (!src) return undefined;
  if (typeof src === 'string') return src;
  const where = src.repo ? `github:${src.repo}` : src.url || src.path || src.source;
  const ref = src.ref || src.sha;
  return [where, src.path && src.repo ? `#${src.path}` : '', ref ? `@${String(ref).slice(0, 12)}` : ''].join('');
}

/** Claude Code's own directory cache (plugins/plugin-catalog-cache.json) carries category and install counts. */
async function directoryEntries() {
  const j = await readJson(path.join(P.PLUGINS_DIR, 'plugin-catalog-cache.json'));
  const byId = {}, byName = {};
  for (const [id, v] of Object.entries(j?.catalog?.plugins || {})) {
    const e = { category: v.marketplace_entry?.category || null, installs: v.unique_installs ?? null, author: v.marketplace_entry?.author?.name, homepage: v.marketplace_entry?.homepage, description: v.marketplace_entry?.description };
    byId[id] = e; const n = id.split('@')[0]; if (!byName[n]) byName[n] = e;
    if (v.plugin && !byName[v.plugin]) byName[v.plugin] = e;
  }
  return id => byId[id] || byName[id.split('@')[0]] || {};
}

/* ---------------- build ---------------- */
async function build({ types = ['plugins', 'skills', 'marketplaces'], ids = null } = {}) {
  types = types.filter(t => TYPES.includes(t));
  if (!types.length) throw httpError(400, 'Pick at least one of plugins, skills, marketplaces, catalog');
  componentCache.clear();
  const out = { generatedAt: new Date().toISOString(), generator: 'Claude Code Manager', claudeDir: P.CLAUDE_DIR, counts: {} };
  const mkts = await plugins.listMarketplaces().catch(() => []);
  const manifests = await marketplaceManifests(mkts);
  const cat = await plugins.catalog().catch(() => ({ available: [], installed: [] }));
  const availById = Object.fromEntries((cat.available || []).map(a => [a.pluginId, a]));
  const dirEntry = await directoryEntries().catch(() => () => ({}));

  if (types.includes('plugins')) {
    let installed = await plugins.listInstalled();
    if (ids?.length) { const want = new Set(ids); installed = installed.filter(p => want.has(`${p.id}|${p.scope}|${p.projectPath || ''}`)); }
    const raw = (await readJson(P.INSTALLED_PLUGINS, { plugins: {} })).plugins || {};
    out.plugins = [];
    for (const p of installed) {
      const rec = (raw[p.id] || []).find(r => r.installPath === p.installPath) || {};
      const c = p.installPath && await exists(p.installPath) ? await pluginComponents(p.installPath) : { manifest: {}, agents: [], commands: [], skills: [], hooks: [], mcpServers: [], lspServers: [] };
      const m = c.manifest; const av = availById[p.id] || {}; const mp = manifests[p.marketplace]?.plugins?.[p.name] || {}; const de = dirEntry(p.id);
      out.plugins.push({
        id: p.id, name: p.name, marketplace: p.marketplace, version: p.version, scope: p.scope, projectPath: p.projectPath || null, enabled: !!p.enabled,
        description: m.description || av.description || mp.description || de.description || '',
        category: mp.category || av.category || m.category || de.category || null, directoryInstalls: de.installs ?? null,
        keywords: m.keywords || mp.keywords || mp.tags || [],
        author: m.author?.name || (typeof m.author === 'string' ? m.author : undefined) || mp.author?.name,
        homepage: m.homepage || mp.homepage, repository: typeof m.repository === 'object' ? m.repository?.url : m.repository, license: m.license || mp.license,
        source: sourceText(av.source || mp.source) || (rec.directoryRepositoryKey || '').replace(/#$/, '') || null,
        gitCommitSha: rec.gitCommitSha || p.gitCommitSha || null,
        installPath: p.installPath, installedAt: p.installedAt || rec.installedAt, lastUpdated: p.lastUpdated || rec.lastUpdated,
        counts: { agents: c.agents.length, commands: c.commands.length, skills: c.skills.length, hooks: c.hooks.length, mcpServers: c.mcpServers.length, lspServers: c.lspServers.length },
        agents: c.agents, commands: c.commands, skills: c.skills, hooks: c.hooks, mcpServers: c.mcpServers, lspServers: c.lspServers,
      });
    }
    out.counts.plugins = out.plugins.length;
  }

  if (types.includes('skills')) {
    const all = await skills.list({ includePlugins: true });
    out.skills = all.map(s => ({
      name: s.name, title: s.title, key: s.key, scope: s.scope, plugin: s.plugin || null, projectPath: s.projectPath || null, enabled: s.enabled,
      description: s.description, version: s.version || null, license: s.license || null, allowedTools: listify(s.allowedTools) || null,
      source: s.source ? `${sourceText(s.source.source || s.source) || JSON.stringify(s.source)}${s.source.subpath ? `#${s.source.subpath}` : ''}` : s.isGit ? 'git checkout' : s.scope === 'plugin' ? `plugin ${s.plugin}` : 'local',
      problems: s.problems, path: s.path, modified: s.modified,
    }));
    out.counts.skills = out.skills.length;
  }

  if (types.includes('marketplaces')) {
    out.marketplaces = mkts.map(m => {
      const mj = manifests[m.name] || {};
      const cats = {};
      for (const p of Object.values(mj.plugins || {})) if (p.category) cats[p.category] = (cats[p.category] || 0) + 1;
      return {
        name: m.name, sourceType: m.source, source: m.repo || m.url || m.path || null, owner: mj.owner?.name || null, description: mj.description || null, version: mj.version || null,
        installLocation: m.installLocation, lastUpdated: m.lastUpdated || null, healthy: m.healthy, pluginCount: m.pluginCount, installedCount: m.installedCount,
        categories: Object.entries(cats).sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count })),
      };
    });
    out.counts.marketplaces = out.marketplaces.length;
  }

  if (types.includes('catalog')) {
    const inst = new Set((cat.installed || []).map(p => p.id));
    out.catalog = (cat.available || []).map(a => {
      const mp = manifests[a.marketplaceName]?.plugins?.[a.name] || {};
      const de = dirEntry(a.pluginId);
      return { id: a.pluginId, name: a.name, marketplace: a.marketplaceName, version: a.version || null, description: a.description || '', category: a.category || mp.category || de.category || null, directoryInstalls: de.installs ?? null, source: sourceText(a.source) || null, installed: inst.has(a.pluginId) };
    });
    out.counts.catalog = out.catalog.length;
  }
  return out;
}

/* ---------------- renderers ---------------- */
const esc = s => String(s ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
const cut = (s, n = 160) => { s = String(s ?? ''); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const names = list => (list || []).map(x => x.name || x.event).filter(Boolean);

function toMarkdown(inv) {
  const L = [`# Claude Code inventory`, '', `Generated ${inv.generatedAt} by ${inv.generator} from \`${inv.claudeDir}\`.`, ''];
  L.push(Object.entries(inv.counts).map(([k, v]) => `**${v}** ${k}`).join(' · '), '');
  if (inv.plugins) {
    L.push('## Plugins', '', '| Plugin | Marketplace | Version | Scope | Enabled | Category | Agents | Commands | Skills | Hooks | MCP | Description |', '|---|---|---|---|---|---|--:|--:|--:|--:|--:|---|');
    for (const p of inv.plugins) L.push(`| ${esc(p.name)} | ${esc(p.marketplace)} | ${esc(p.version)} | ${esc(p.scope)}${p.projectPath ? ` (${esc(path.basename(p.projectPath))})` : ''} | ${p.enabled ? 'yes' : 'no'} | ${esc(p.category || '')} | ${p.counts.agents} | ${p.counts.commands} | ${p.counts.skills} | ${p.counts.hooks} | ${p.counts.mcpServers} | ${esc(cut(p.description))} |`);
    L.push('');
    for (const p of inv.plugins) {
      L.push(`### ${p.id} — ${p.scope}${p.projectPath ? ` · ${p.projectPath}` : ''}`, '', p.description || '_No description._', '');
      const meta = [['Version', p.version], ['Enabled', p.enabled ? 'yes' : 'no'], ['Category', p.category], ['Keywords', (p.keywords || []).join(', ')], ['Author', p.author], ['Source', p.source], ['Commit', p.gitCommitSha], ['Homepage', p.homepage], ['Repository', p.repository], ['License', p.license], ['Installed', p.installedAt], ['Updated', p.lastUpdated], ['Path', p.installPath]].filter(([, v]) => v);
      for (const [k, v] of meta) L.push(`- **${k}:** ${k === 'Path' || k === 'Commit' || k === 'Source' ? `\`${v}\`` : v}`);
      const section = (title, list, fmt) => { if (list?.length) { L.push('', `**${title} (${list.length})**`, ''); for (const x of list) L.push(`- ${fmt(x)}`); } };
      section('Sub-agents', p.agents, a => `\`${a.name}\`${a.model ? ` _(${a.model})_` : ''} — ${cut(a.description, 220)}`);
      section('Commands', p.commands, c => `\`${c.name}\`${c.description ? ` — ${cut(c.description, 220)}` : ''}`);
      section('Skills', p.skills, s => `\`${s.name}\` — ${cut(s.description, 220)}`);
      section('Hooks', p.hooks, h => `${h.event}${h.matcher && h.matcher !== '*' ? ` [${h.matcher}]` : ''}: \`${cut(h.command, 140)}\``);
      section('MCP servers', p.mcpServers, m => `\`${m.name}\` — ${m.remote ? 'remote' : 'local'} ${m.transport}: \`${cut(m.target, 140)}\``);
      section('LSP servers', p.lspServers.map(n => ({ name: n })), x => `\`${x.name}\``);
      L.push('');
    }
  }
  if (inv.skills) {
    L.push('## Skills', '', '| Skill | Scope | Plugin / project | Enabled | Version | Source | Description |', '|---|---|---|---|---|---|---|');
    for (const s of inv.skills) L.push(`| ${esc(s.name)} | ${s.scope} | ${esc(s.plugin || (s.projectPath ? path.basename(s.projectPath) : ''))} | ${s.enabled ? 'yes' : 'no'} | ${esc(s.version || '')} | ${esc(s.source || '')} | ${esc(cut(s.description, 200))} |`);
    L.push('');
  }
  if (inv.marketplaces) {
    L.push('## Marketplaces', '');
    if (!inv.marketplaces.length) L.push('_No marketplaces registered._', '');
    for (const m of inv.marketplaces) {
      L.push(`### ${m.name}`, '', m.description || '', '', `- **Source:** \`${m.source || '—'}\` (${m.sourceType || 'unknown'})`, `- **Owner:** ${m.owner || '—'}`, `- **Plugins:** ${m.pluginCount} available, ${m.installedCount} installed`, `- **Updated:** ${m.lastUpdated || '—'}`, `- **Location:** \`${m.installLocation || '—'}\``);
      if (m.categories.length) L.push(`- **Categories:** ${m.categories.map(c => `${c.name} (${c.count})`).join(', ')}`);
      L.push('');
    }
  }
  if (inv.catalog) {
    L.push('## Catalog (all available plugins)', '', '| Plugin | Marketplace | Version | Category | Installed | Source | Description |', '|---|---|---|---|---|---|---|');
    for (const a of inv.catalog) L.push(`| ${esc(a.name)} | ${esc(a.marketplace)} | ${esc(a.version || '')} | ${esc(a.category || '')} | ${a.installed ? 'yes' : ''} | ${esc(cut(a.source || '', 80))} | ${esc(cut(a.description, 200))} |`);
    L.push('');
  }
  return L.join('\n');
}

/** CSV cell: quoted, and neutralised against spreadsheet formula injection (=, +, -, @, tab, CR). */
function cell(v) {
  let s = v == null ? '' : Array.isArray(v) ? v.join('; ') : typeof v === 'object' ? JSON.stringify(v) : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}
function csv(headers, rows) { return '﻿' + [headers.map(h => cell(h[0])).join(','), ...rows.map(r => headers.map(h => cell(h[1](r))).join(','))].join('\r\n') + '\r\n'; }

const CSV = {
  plugins: rows => csv([
    ['id', r => r.id], ['name', r => r.name], ['marketplace', r => r.marketplace], ['version', r => r.version], ['scope', r => r.scope], ['project', r => r.projectPath], ['enabled', r => r.enabled],
    ['category', r => r.category], ['directory_installs', r => r.directoryInstalls], ['keywords', r => r.keywords], ['description', r => r.description], ['author', r => r.author], ['source', r => r.source], ['commit', r => r.gitCommitSha],
    ['homepage', r => r.homepage], ['repository', r => r.repository], ['license', r => r.license],
    ['agents_count', r => r.counts.agents], ['agents', r => names(r.agents)], ['commands_count', r => r.counts.commands], ['commands', r => names(r.commands)],
    ['skills_count', r => r.counts.skills], ['skills', r => names(r.skills)], ['hooks_count', r => r.counts.hooks], ['hook_events', r => [...new Set(names(r.hooks))]],
    ['mcp_count', r => r.counts.mcpServers], ['mcp_servers', r => r.mcpServers.map(m => `${m.name} (${m.remote ? 'remote' : 'local'})`)], ['lsp_servers', r => r.lspServers],
    ['installed_at', r => r.installedAt], ['updated_at', r => r.lastUpdated], ['install_path', r => r.installPath],
  ], rows),
  skills: rows => csv([
    ['name', r => r.name], ['key', r => r.key], ['scope', r => r.scope], ['plugin', r => r.plugin], ['project', r => r.projectPath], ['enabled', r => r.enabled], ['description', r => r.description],
    ['version', r => r.version], ['license', r => r.license], ['allowed_tools', r => r.allowedTools], ['source', r => r.source], ['problems', r => r.problems], ['modified', r => r.modified], ['path', r => r.path],
  ], rows),
  marketplaces: rows => csv([
    ['name', r => r.name], ['source_type', r => r.sourceType], ['source', r => r.source], ['owner', r => r.owner], ['description', r => r.description], ['version', r => r.version],
    ['plugins_available', r => r.pluginCount], ['plugins_installed', r => r.installedCount], ['categories', r => r.categories.map(c => `${c.name} (${c.count})`)],
    ['healthy', r => r.healthy], ['last_updated', r => r.lastUpdated], ['location', r => r.installLocation],
  ], rows),
  catalog: rows => csv([
    ['id', r => r.id], ['name', r => r.name], ['marketplace', r => r.marketplace], ['version', r => r.version], ['category', r => r.category], ['directory_installs', r => r.directoryInstalls], ['installed', r => r.installed], ['source', r => r.source], ['description', r => r.description],
  ], rows),
};

/* ---------------- packaging ---------------- */
const safe = s => String(s || 'unknown').replace(/[^\w.@-]+/g, '_').slice(0, 80);
async function skillFileEntries(inv) {
  const out = []; const seen = new Set();
  const add = async (abs, rel) => {
    if (seen.has(rel)) return; seen.add(rel);
    const st = await fsp.stat(abs).catch(() => null);
    if (!st?.isFile() || st.size > 2 * 1024 * 1024) return;
    out.push({ name: rel, data: await fsp.readFile(abs) });
  };
  for (const s of inv.skills || []) {
    const where = s.scope === 'plugin' ? `plugin/${safe(s.plugin)}` : s.scope === 'project' ? `project/${safe(path.basename(s.projectPath || ''))}` : 'user';
    await add(path.join(s.path, 'SKILL.md'), `skills/${where}/${safe(s.name)}/SKILL.md`);
  }
  // Selected plugins' bundled skills even when the skills list itself was not exported.
  if (!inv.skills) for (const p of inv.plugins || []) for (const s of p.skills) await add(path.join(p.installPath, s.file), `skills/plugin/${safe(p.id)}/${safe(s.name)}/SKILL.md`);
  return out;
}

/** Returns { body, type, filename } for the requested format. SKILL.md files force a ZIP. */
async function exportInventory({ types, format = 'json', skillFiles = false, ids }) {
  if (!FORMATS.includes(format)) throw httpError(400, `Format must be one of ${FORMATS.join(', ')}`);
  const inv = await build({ types, ids });
  const stamp = inv.generatedAt.slice(0, 19).replace(/[:T]/g, '-');
  const present = TYPES.filter(t => inv[t]);
  if (skillFiles) format = 'zip';
  if (format === 'json') return { body: JSON.stringify(inv, null, 2), type: 'application/json', filename: `claude-inventory-${stamp}.json` };
  if (format === 'md') return { body: toMarkdown(inv), type: 'text/markdown; charset=utf-8', filename: `claude-inventory-${stamp}.md` };
  if (format === 'xlsx') return { body: reports.inventoryXlsx(inv), type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', filename: `claude-inventory-${stamp}.xlsx` };
  if (format === 'pdf') return { body: reports.inventoryPdf(inv), type: 'application/pdf', filename: `claude-inventory-${stamp}.pdf` };
  if (format === 'csv' && present.length === 1) return { body: CSV[present[0]](inv[present[0]]), type: 'text/csv; charset=utf-8', filename: `claude-${present[0]}-${stamp}.csv` };
  const entries = [
    { name: 'inventory.json', data: JSON.stringify(inv, null, 2) },
    { name: 'inventory.md', data: toMarkdown(inv) },
    { name: 'inventory.xlsx', data: reports.inventoryXlsx(inv) },
    ...present.map(t => ({ name: `csv/${t}.csv`, data: CSV[t](inv[t]) })),
  ];
  if (skillFiles) entries.push(...await skillFileEntries(inv));
  entries.push({ name: 'README.txt', data: `Claude Code inventory, generated ${inv.generatedAt}.\n\ninventory.json  everything, machine-readable\ninventory.md    human-readable report\ninventory.xlsx  Excel workbook, one sheet per type\ncsv/            one spreadsheet per type (opens in Excel, Numbers, Sheets)\n${skillFiles ? 'skills/         SKILL.md of every exported skill: skills/<user|project/<project>|plugin/<plugin>>/<skill>/SKILL.md\n' : ''}` });
  return { body: createZip(entries), type: 'application/zip', filename: `claude-inventory-${stamp}.zip`, files: entries.length };
}

module.exports = { build, toMarkdown, exportInventory, TYPES, FORMATS };
