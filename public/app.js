// Claude Code Manager — single-page UI. All DOM is built with h(); no innerHTML with data (XSS-safe).

/* ============ tiny DOM + API helpers ============ */
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v == null) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'checked' || k === 'value' || k === 'disabled' || k === 'selected') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
  return el;
}
const $ = (sel, root = document) => root.querySelector(sel);
const fill = (el, ...kids) => el.replaceChildren(...kids.flat(Infinity).filter(k => k != null && k !== false));
const ICONS = {
  overview: 'M3 13h8V3H3zm10 8h8V11h-8zM3 21h8v-6H3zm10-18v6h8V3z',
  plugin: 'M14 4a2 2 0 1 0-4 0v2H6v4h2a2 2 0 1 1 0 4H6v4h4v-2a2 2 0 1 1 4 0v2h4v-4h-2a2 2 0 1 1 0-4h2V6h-4z',
  skill: 'M12 3l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.4 6.8 19.1l1-5.8L3.5 9.2l5.9-.9z',
  store: 'M4 7l1.5-3h13L20 7M4 7v12h16V7M4 7h16M9 11a3 3 0 0 0 6 0',
  chat: 'M4 5h16v11H8l-4 4z',
  folder: 'M3 6h6l2 2h10v11H3z',
  shield: 'M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z',
  refresh: 'M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7',
  plus: 'M12 5v14M5 12h14',
  download: 'M12 4v11m0 0l-4-4m4 4l4-4M5 20h14',
  wrench: 'M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z',
  trash: 'M4 7h16M9 7V4h6v3m-8 0l1 13h8l1-13',
  sun: 'M12 4V2m0 20v-2m8-8h2M2 12h2m13.7-5.7L19 5M5 19l1.3-1.3m0-11.4L5 5m14 14l-1.3-1.3M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
  out: 'M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10',
  copy: 'M8 8h12v12H8zM4 16V4h12',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
};
function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(ns, 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('width', '16'); s.setAttribute('height', '16'); s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '1.8'); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round'); s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(ns, 'path'); p.setAttribute('d', ICONS[name] || ''); s.append(p);
  return s;
}

async function api(path, { method = 'GET', body, raw } = {}) {
  const opts = { method, headers: { 'X-CCM': '1' }, credentials: 'same-origin' };
  if (raw) { opts.body = raw; opts.headers['Content-Type'] = 'application/octet-stream'; }
  else if (body !== undefined) { opts.body = JSON.stringify(body); opts.headers['Content-Type'] = 'application/json'; }
  const res = await fetch(path, opts);
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('json') ? await res.json() : await res.text();
  if (!res.ok) {
    if (res.status === 401 && path !== '/api/login') { state.me = null; render(); }
    const e = new Error(data?.error || `HTTP ${res.status}`); e.status = res.status; throw e;
  }
  return data;
}
const post = (path, body) => api(path, { method: 'POST', body });

function toast(msg, bad = false) {
  const t = h('div', { class: `toast${bad ? ' bad' : ''}` }, msg);
  $('#toasts').append(t);
  setTimeout(() => t.remove(), bad ? 6000 : 3200);
}
const fail = e => toast(e.message || String(e), true);

/* ============ formatting ============ */
const ago = d => {
  if (!d) return '—';
  const s = (Date.now() - new Date(d).getTime()) / 1000;
  if (s < 60) return 'just now'; if (s < 3600) return `${Math.floor(s / 60)}m ago`; if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 30 * 86400) return `${Math.floor(s / 86400)}d ago`;
  return new Date(d).toLocaleDateString();
};
const bytes = n => !n ? '0 B' : n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(2)} GB`;
const base = p => (p || '').split('/').filter(Boolean).pop() || p;
const riskBadge = lvl => h('span', { class: `badge ${lvl === 'critical' || lvl === 'high' ? 'bad' : lvl === 'medium' ? 'warn' : 'ok'}${lvl === 'critical' ? ' crit' : ''}` }, `${lvl} risk`);
const scopeBadge = (scope, projectPath) => h('span', { class: `badge ${scope === 'user' ? 'info' : scope === 'plugin' ? '' : 'accent'}`, title: projectPath || '' }, scope + (projectPath ? ` · ${base(projectPath)}` : ''));

/* ============ state & roles ============ */
const state = { me: undefined, route: 'overview', jobs: [], jobsOpen: true, cache: {} };
const RANK = { viewer: 0, operator: 1, admin: 2 };
const can = role => state.me && RANK[state.me.role] >= RANK[role];
function gated(role, el) {
  if (!can(role)) { el.disabled = true; el.title = `Requires ${role} role`; }
  return el;
}
function btn(label, onClick, { cls = '', role = 'viewer', ic, title } = {}) {
  return gated(role, h('button', { class: `btn ${cls}`, onclick: onClick, title, type: 'button' }, ic ? icon(ic) : null, label));
}

/* ============ modal / drawer / confirm ============ */
function closeOverlays(which = 'all') {
  const root = $('#modal-root');
  if (which === 'modal') root.querySelectorAll('.modal, .backdrop.top').forEach(e => e.remove());
  else fill(root);
}
function drawer({ title, sub, body, foot, wide }) {
  closeOverlays();
  const bd = h('div', { class: 'backdrop', onclick: () => closeOverlays() });
  const d = h('aside', { class: `drawer${wide ? ' wide' : ''}`, role: 'dialog', 'aria-label': title },
    h('div', { class: 'drawer-head' }, h('div', { class: 'grow' }, h('h2', {}, title), sub ? h('div', { class: 'sub' }, sub) : null), h('button', { class: 'btn ghost', onclick: () => closeOverlays(), 'aria-label': 'Close' }, '✕')),
    h('div', { class: 'drawer-body' }, body),
    foot ? h('div', { class: 'drawer-foot' }, foot) : null);
  $('#modal-root').append(bd, d);
  return d;
}
function modal({ title, body, actions, wide }) {
  closeOverlays('modal');
  const bd = h('div', { class: 'backdrop top', onclick: () => closeOverlays('modal') });
  const m = h('div', { class: `modal${wide ? ' wide' : ''}`, role: 'dialog', 'aria-label': title },
    h('div', { class: 'modal-head' }, h('h2', {}, title)), h('div', { class: 'modal-body' }, body), h('div', { class: 'modal-foot' }, actions));
  $('#modal-root').append(bd, m);
  setTimeout(() => m.querySelector('input,textarea,select')?.focus(), 30);
  return m;
}
/** Typed confirmation for destructive actions. Resolves with the confirm text or null. */
function confirmDanger({ title, message, expect, cta = 'Delete', extra }) {
  return new Promise(resolve => {
    const needs = state.me?.policy?.requireConfirmForDestructive !== false;
    const input = h('input', { class: 'input', placeholder: expect, autocomplete: 'off' });
    const go = h('button', { class: 'btn primary danger', type: 'button', disabled: needs, onclick: () => { closeOverlays('modal'); resolve(needs ? input.value : expect); } }, cta);
    go.classList.remove('primary');
    input.addEventListener('input', () => { go.disabled = input.value !== expect; });
    input.addEventListener('keydown', e => { if (e.key === 'Enter' && !go.disabled) go.click(); });
    modal({
      title, body: [h('p', {}, message), extra || null, needs ? h('div', { class: 'field' }, h('label', {}, 'Type ', h('code', {}, expect), ' to confirm'), input) : null],
      actions: [h('button', { class: 'btn', type: 'button', onclick: () => { closeOverlays('modal'); resolve(null); } }, 'Cancel'), go],
    });
  });
}

/** POST that returns a file: streams it to a download without leaving the page. */
async function downloadPost(url, body) {
  const res = await fetch(url, { method: 'POST', headers: { 'X-CCM': '1', 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(body) });
  if (!res.ok) { let msg = `HTTP ${res.status}`; try { msg = (await res.json()).error || msg; } catch {} throw new Error(msg); }
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') || '')?.[1] || 'export';
  const blobUrl = URL.createObjectURL(await res.blob());
  const a = h('a', { href: blobUrl, download: name }); document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 30000);
  return name;
}

/** Export plugins / skills / marketplaces / catalog as ZIP, JSON, Markdown or CSV. */
function exportDialog({ types = ['plugins', 'skills', 'marketplaces'], ids = null, title = 'Export inventory' } = {}) {
  const TYPE_INFO = [
    ['plugins', ids ? `Plugins (${ids.length} selected)` : 'Installed plugins', 'Source, description, category, version, scope, plus every sub-agent, command, bundled skill, hook and MCP/LSP server'],
    ['skills', 'Skills', 'User, project and plugin skills: description, scope, source, version, allowed tools, problems'],
    ['marketplaces', 'Marketplaces', 'Source, owner, description, plugin counts, categories'],
    ['catalog', 'Catalog of all available plugins', 'Every plugin your marketplaces offer, installed or not (thousands of rows)'],
  ];
  const boxes = Object.fromEntries(TYPE_INFO.map(([k]) => [k, h('input', { type: 'checkbox', checked: types.includes(k) })]));
  const fmt = h('select', { class: 'input' },
    h('option', { value: 'xlsx' }, 'Excel workbook (.xlsx): one sheet per type'),
    h('option', { value: 'pdf' }, 'PDF report: tables and plugin components'),
    h('option', { value: 'zip' }, 'ZIP bundle: JSON + Markdown + Excel + CSV per type'),
    h('option', { value: 'json' }, 'JSON (everything, machine-readable)'),
    h('option', { value: 'md' }, 'Markdown report'),
    h('option', { value: 'csv' }, 'CSV spreadsheet (one type) / ZIP of CSVs (several)'));
  const withMd = h('input', { type: 'checkbox' });
  const note = h('div', { class: 'hint' });
  const sync = () => {
    fmt.disabled = withMd.checked;
    note.textContent = withMd.checked ? 'Includes the SKILL.md of every exported skill, so the download is a ZIP: skills/<user | project/<name> | plugin/<plugin>>/<skill>/SKILL.md.' : '';
  };
  withMd.addEventListener('change', sync);
  const go = h('button', { class: 'btn primary', type: 'button', onclick: async () => {
    const chosen = Object.keys(boxes).filter(k => boxes[k].checked);
    if (!chosen.length) return toast('Pick at least one thing to export', true);
    go.disabled = true; go.textContent = 'Preparing…';
    try {
      const name = await downloadPost('/api/export', { types: chosen, format: fmt.value, skillFiles: withMd.checked, ids });
      toast(`Downloaded ${name}`); closeOverlays('modal');
    } catch (e) { fail(e); go.disabled = false; go.textContent = 'Export'; }
  } }, 'Export');
  modal({ title, wide: true, body: [
    h('div', { class: 'section-title' }, 'What to include'),
    h('div', { class: 'list' }, TYPE_INFO.map(([k, label, desc]) => h('label', { class: 'list-item check-row' }, boxes[k], h('span', { class: 'grow' }, h('b', {}, label), h('div', { class: 'small muted' }, desc))))),
    h('label', { class: 'list-item check-row' }, withMd, h('span', { class: 'grow' }, h('b', {}, 'Include SKILL.md files'), h('div', { class: 'small muted' }, 'Copies each skill’s SKILL.md into the download. With only plugins selected, their bundled skills are included.'))),
    field('Format', fmt), note,
  ], actions: [h('button', { class: 'btn', type: 'button', onclick: () => closeOverlays('modal') }, 'Cancel'), go] });
  sync();
}

/* ============ jobs ============ */
function trackJob(job, onDone) {
  if (!job?.id) return;
  state.jobs.unshift({ ...job, onDone }); state.jobsOpen = true; renderJobs();
  const poll = async () => {
    try {
      const j = await api(`/api/jobs/${job.id}`);
      const idx = state.jobs.findIndex(x => x.id === job.id);
      if (idx >= 0) state.jobs[idx] = { ...state.jobs[idx], ...j };
      renderJobs();
      if (j.status === 'running') return setTimeout(poll, 1200);
      toast(`${j.title}: ${j.status}`, j.status !== 'succeeded');
      onDone?.(j);
    } catch (e) { fail(e); }
  };
  setTimeout(poll, 800);
}
function showJob(j) {
  const pre = h('pre', { class: 'log' }, j.output || '(no output yet)');
  modal({ title: j.title, wide: true, body: [h('p', { class: 'mono' }, j.cmd), h('div', { class: 'row small' }, h('span', { class: `dot ${j.status === 'running' ? 'run' : j.status === 'succeeded' ? 'ok' : 'bad'}` }), j.status, j.exitCode != null ? ` · exit ${j.exitCode}` : ''), h('div', { class: 'section-title' }, 'Output'), pre],
    actions: [h('button', { class: 'btn', onclick: () => closeOverlays('modal') }, 'Close')] });
  if (j.status === 'running') {
    const iv = setInterval(async () => {
      if (!pre.isConnected) return clearInterval(iv);
      const n = await api(`/api/jobs/${j.id}`).catch(() => null);
      if (n) { pre.textContent = n.output || ''; pre.scrollTop = pre.scrollHeight; if (n.status !== 'running') clearInterval(iv); }
    }, 1000);
  }
}
function renderJobs() {
  let tray = $('.jobs-tray');
  if (!state.jobs.length || !state.me) { tray?.remove(); return; }
  if (!tray) { tray = h('div', { class: 'jobs-tray' }); document.body.append(tray); }
  const running = state.jobs.filter(j => j.status === 'running').length;
  fill(tray, h('div', { class: 'card' },
    h('div', { class: 'head', onclick: () => { state.jobsOpen = !state.jobsOpen; renderJobs(); } }, running ? h('span', { class: 'spinner' }) : h('span', { class: 'dot ok' }), running ? `${running} job${running > 1 ? 's' : ''} running` : 'Jobs', h('span', { class: 'right faint' }, state.jobsOpen ? '▾' : '▴'),
      h('button', { class: 'btn ghost sm', onclick: e => { e.stopPropagation(); state.jobs = state.jobs.filter(j => j.status === 'running'); renderJobs(); } }, 'Clear')),
    state.jobsOpen ? h('div', { class: 'items' }, state.jobs.slice(0, 12).map(j => h('div', { class: 'job', onclick: async () => showJob(await api(`/api/jobs/${j.id}`)) },
      h('span', { class: `dot ${j.status === 'running' ? 'run' : j.status === 'succeeded' ? 'ok' : 'bad'}` }), h('span', { class: 'grow' }, j.title), h('span', { class: 'faint small' }, j.status)))) : null));
}

/* ============ shared widgets ============ */
function table(cols, rows, { onRow, empty = 'Nothing here yet.', rowClass } = {}) {
  if (!rows.length) return h('div', { class: 'empty' }, h('strong', {}, empty));
  return h('div', { class: 'table-wrap' }, h('table', { class: 't' },
    h('thead', {}, h('tr', {}, cols.map(c => h('th', { class: c.num ? 'num' : c.cls === 'check-cell' ? 'check-cell' : '' }, c.label)))),
    h('tbody', {}, rows.map(r => h('tr', { class: `${onRow ? 'click' : ''} ${rowClass ? rowClass(r) : ''}`.trim(), onclick: onRow ? e => { if (!e.target.closest('button,input,a,select')) onRow(r); } : null },
      cols.map(c => h('td', { class: c.num ? 'num' : c.cls || '' }, c.render(r))))))));
}
function titled(title, sub) { return [h('div', { class: 'cell-title' }, title), sub ? h('div', { class: 'cell-sub' }, sub) : null]; }
function loading() { return h('div', { class: 'loading' }, h('span', { class: 'spinner' }), ' Loading…'); }
function pageHead(title, sub, actions = []) { return h('div', { class: 'page-head' }, h('div', {}, h('h1', {}, title), sub ? h('p', {}, sub) : null), h('div', { class: 'actions' }, actions)); }
function tabs(items, active, onPick) {
  return h('div', { class: 'tabs', role: 'tablist' }, items.map(([k, label]) => h('button', { class: k === active ? 'active' : '', role: 'tab', 'aria-selected': String(k === active), onclick: () => onPick(k) }, label)));
}
function field(label, input, hint) { return h('div', { class: 'field' }, h('label', {}, label), input, hint ? h('div', { class: 'hint' }, hint) : null); }
function copy(text) { navigator.clipboard?.writeText(text).then(() => toast('Copied'), () => toast(text)); }
async function workspaceOptions(selected) {
  const ws = state.cache.workspaces || (state.cache.workspaces = await api('/api/workspaces'));
  return ws.filter(w => w.registered && w.exists).map(w => h('option', { value: w.path, selected: w.path === selected }, `${w.name} — ${w.path}`));
}
function download(url) { const a = h('a', { href: url, download: '' }); document.body.append(a); a.click(); a.remove(); }

/* ============ pages ============ */
/* ---------- CPGT brand (Clearpoint Global Technologies; logo and name are trademarks of CPGT) ---------- */
const CPGT = { name: 'Clearpoint Global Technologies', short: 'CPGT', url: 'https://clearpointgt.in/', tm: 'CPGT and the Clearpoint Global Technologies logo are trademarks of Clearpoint Global Technologies.' };
function cpgtLogo(width) {
  return [h('img', { class: 'cpgt-logo on-light', src: '/brand/cpgt-logo.png', alt: CPGT.name, width }), h('img', { class: 'cpgt-logo on-dark', src: '/brand/cpgt-logo-dark.png', alt: CPGT.name, width })];
}
const extLink = (href, ...kids) => h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, ...kids);

/* ---------- where things come from ---------- */
const ORIGIN_LABEL = { builtin: 'built-in', installed: 'installed', orphaned: 'orphaned', 'enabled-only': 'settings only', account: 'claude.ai account', cache: 'leftover files', local: 'local', 'skills-cli': 'npx skills', linked: 'linked', 'broken-link': 'broken link', plugin: 'plugin' };
const ORIGIN_HELP = {
  builtin: 'Ships inside Claude Code. It can be disabled, never uninstalled.',
  installed: 'Recorded as installed; `claude plugin uninstall` works (run in its scope).',
  orphaned: 'Installed for a project folder that no longer exists. The CLI cannot uninstall it (it must run inside that folder), so the dashboard removes the stale record directly.',
  'enabled-only': 'Switched on in a settings file but never recorded as installed, so `claude plugin uninstall` answers “not found”. Removing deletes the entry from that settings file.',
  account: 'Synced from your claude.ai account. Declining stops Claude Code loading it on this machine; remove it in claude.ai to remove it everywhere.',
  cache: 'Cached files nothing refers to. Not loaded by Claude Code; deleting frees disk space.',
  local: 'A folder in a skills directory.',
  'skills-cli': 'Installed with the `npx skills` tool: the real copy lives in ~/.agents/skills (shared with other AI agents) and Claude Code has a link to it.',
  linked: 'A link to a folder elsewhere on disk.',
  'broken-link': 'A link whose target no longer exists. Safe to remove.',
  plugin: 'Bundled inside a plugin: manage it through the plugin.',
};
const originBadge = (o, title) => h('span', { class: `badge origin-${o}`, title: title || ORIGIN_HELP[o] || '' }, ORIGIN_LABEL[o] || o || '—');

const PAGES = {};
const NAV = [
  ['overview', 'Overview', 'overview'],
  ['plugins', 'Plugins', 'plugin'],
  ['skills', 'Skills', 'skill'],
  ['marketplaces', 'Marketplaces', 'store'],
  ['chats', 'Chats', 'chat'],
  ['workspaces', 'Workspaces', 'folder'],
  ['security', 'Security', 'shield'],
];

/* ---------- Overview ---------- */
PAGES.overview = async root => {
  root.append(pageHead('Overview', 'Everything Claude Code has installed and remembered on this machine.'));
  const body = h('div', {}, loading()); root.append(body);
  const o = await api('/api/overview');
  const stat = (route, k, v, s, ic) => h('a', { class: 'card stat', href: `#${route}` }, h('div', { class: 'k' }, icon(ic), k), h('div', { class: 'v' }, v), h('div', { class: 's' }, s));
  fill(body, 
    h('div', { class: 'stats' },
      stat('plugins', 'Plugins', o.plugins.installed, `${o.plugins.enabled} enabled · ${o.plugins.instances} installs`, 'plugin'),
      stat('skills', 'Skills', o.skills.user + o.skills.project, `${o.skills.plugin} from plugins${o.skills.problems ? ` · ${o.skills.problems} need repair` : ''}`, 'skill'),
      stat('marketplaces', 'Marketplaces', o.marketplaces.total, `${o.marketplaces.available.toLocaleString()} plugins available${o.marketplaces.unhealthy ? ` · ${o.marketplaces.unhealthy} broken` : ''}`, 'store'),
      stat('chats', 'Chats', o.chats.claudeCode + o.chats.claudeAi, `${o.chats.claudeCode} Claude Code · ${o.chats.claudeAi} claude.ai`, 'chat'),
      stat('workspaces', 'Workspaces', o.workspaces.total, `${o.workspaces.missing ? `${o.workspaces.missing} missing on disk · ` : ''}${o.workspaces.orphans} orphaned histories`, 'folder'),
      stat('security/trash', 'In trash', o.trash, 'Restorable deletions', 'shield')),
    h('div', { class: 'grid-2' },
      h('div', { class: 'card card-pad' }, h('h3', {}, 'Recent Claude Code chats'),
        o.recentChats.length ? h('div', { class: 'list' }, o.recentChats.map(c => h('div', { class: 'list-item' }, h('a', { href: '#chats', onclick: () => setTimeout(() => openChat(c), 50) }, c.title), h('span', { class: 'faint small' }, base(c.cwd)), h('span', { class: 'when' }, ago(c.updated))))) : h('div', { class: 'empty' }, 'No sessions yet.')),
      h('div', { class: 'card card-pad' }, h('h3', {}, 'Recent activity'),
        o.recentAudit.length ? h('div', { class: 'list' }, o.recentAudit.map(a => h('div', { class: 'list-item' }, h('span', { class: `dot ${a.result === 'ok' || a.result === 'succeeded' ? 'ok' : 'bad'}` }), h('span', {}, h('b', {}, a.user), ' ', a.action, ' ', h('span', { class: 'muted' }, a.target)), h('span', { class: 'when' }, ago(a.ts))))) : h('div', { class: 'empty' }, 'No dashboard actions yet.'))),
  );
};

/* ---------- Plugins ---------- */
PAGES.plugins = async (root, sub = 'installed') => {
  const refresh = () => navigate('plugins', sub, true);
  root.append(pageHead('Plugins', 'Install, update, repair, enable and remove plugins at user, project or local scope.', [
    btn('Export', () => exportDialog({ types: ['plugins'] }), { ic: 'download' }),
    btn('Refresh', async () => { await api('/api/plugins?refresh=1').catch(fail); refresh(); }, { ic: 'refresh' }),
  ]), tabs([['installed', 'Installed'], ['sources', 'All sources'], ['browse', 'Browse marketplaces']], sub, k => navigate('plugins', k)));
  const body = h('div', {}, loading()); root.append(body);

  if (sub === 'browse') return browsePlugins(body);
  if (sub === 'sources') return pluginSources(body);

  const list = await api('/api/plugins');
  let q = '', scopeF = '', stateF = '';
  const keyOf = p => `${p.id}|${p.scope}|${p.projectPath || ''}`;
  const selected = state.pluginSelection instanceof Set ? state.pluginSelection : (state.pluginSelection = new Set());
  for (const k of [...selected]) if (!list.some(p => keyOf(p) === k)) selected.delete(k); // drop removed installs
  let visible = [];
  const search = h('input', { class: 'input', placeholder: 'Filter installed plugins…', oninput: e => { q = e.target.value.toLowerCase(); draw(); } });
  const scopeSel = h('select', { class: 'input', onchange: e => { scopeF = e.target.value; draw(); } }, h('option', { value: '' }, 'All scopes'), ['user', 'project', 'local'].map(s => h('option', { value: s }, s)));
  const stateSel = h('select', { class: 'input', onchange: e => { stateF = e.target.value; draw(); } }, h('option', { value: '' }, 'Enabled & disabled'), h('option', { value: 'on' }, 'Enabled'), h('option', { value: 'off' }, 'Disabled'));
  const holder = h('div', { class: 'card' });
  const bar = h('div', { class: 'bulkbar', role: 'region', 'aria-label': 'Bulk actions' });
  fill(body, h('div', { class: 'toolbar' }, search, scopeSel, stateSel, h('span', { class: 'muted small right' }, `${list.length} installs`)), bar, holder);

  const chosen = () => list.filter(p => selected.has(keyOf(p)));
  const items = () => chosen().map(p => ({ id: p.id, scope: p.scope, projectPath: p.projectPath }));
  const done = () => { selected.clear(); refresh(); };
  async function bulkUninstall() {
    const sel = chosen(); const n = sel.length;
    const keep = h('input', { type: 'checkbox' });
    const preview = h('div', { class: 'bulk-preview' }, sel.map(p => h('div', { class: 'row small' }, h('b', {}, p.name), scopeBadge(p.scope, p.projectPath), h('span', { class: 'faint' }, p.marketplace))));
    const c = await confirmDanger({ title: `Uninstall ${n} plugin${n === 1 ? '' : 's'}?`, message: 'They are removed one after another in a single background job. If one fails, the rest still run; the job log shows each result.', expect: `uninstall ${n} plugins`, cta: `Uninstall ${n}`, extra: [preview, h('label', { class: 'row small' }, keep, 'Keep each plugin’s saved data')] });
    if (c == null) return;
    try { trackJob(await post('/api/plugins/uninstall-bulk', { items: items(), keepData: keep.checked, confirm: c }), done); } catch (e) { fail(e); }
  }
  async function bulkToggle(enabled) {
    try { trackJob(await post('/api/plugins/toggle-bulk', { items: items(), enabled }), done); } catch (e) { fail(e); }
  }
  function drawBar() {
    const n = selected.size;
    bar.classList.toggle('on', n > 0);
    if (!n) return fill(bar);
    const hidden = chosen().filter(p => !visible.includes(p)).length;
    fill(bar,
      h('b', {}, `${n} selected`), hidden ? h('span', { class: 'small muted' }, `(${hidden} hidden by filters)`) : null,
      h('span', { class: 'grow' }),
      btn('Enable', () => bulkToggle(true), { cls: 'sm', role: 'operator' }),
      btn('Disable', () => bulkToggle(false), { cls: 'sm', role: 'operator' }),
      btn('Export selected', () => exportDialog({ types: ['plugins'], ids: [...selected], title: `Export ${n} plugin${n === 1 ? '' : 's'}` }), { cls: 'sm', ic: 'download' }),
      btn(`Uninstall ${n}…`, bulkUninstall, { cls: 'sm danger', role: 'admin' }),
      btn('Clear', () => { selected.clear(); draw(); }, { cls: 'sm ghost' }));
  }
  function draw() {
    visible = list.filter(p => (!q || p.id.toLowerCase().includes(q)) && (!scopeF || p.scope === scopeF) && (!stateF || (stateF === 'on') === !!p.enabled));
    const nSel = visible.filter(p => selected.has(keyOf(p))).length;
    const all = h('input', { type: 'checkbox', class: 'rowcheck', 'aria-label': 'Select all shown plugins', checked: visible.length > 0 && nSel === visible.length, onchange: e => { for (const p of visible) e.target.checked ? selected.add(keyOf(p)) : selected.delete(keyOf(p)); draw(); } });
    all.indeterminate = nSel > 0 && nSel < visible.length;
    fill(holder, table([
      { label: all, cls: 'check-cell', render: p => h('input', { type: 'checkbox', class: 'rowcheck', 'aria-label': `Select ${p.id} (${p.scope})`, checked: selected.has(keyOf(p)), onchange: e => { e.target.checked ? selected.add(keyOf(p)) : selected.delete(keyOf(p)); draw(); } }) },
      { label: 'Plugin', render: p => titled(p.name, p.marketplace) },
      { label: 'Version', render: p => h('span', { class: 'mono small' }, (p.version || '').slice(0, 18)) },
      { label: 'Scope', render: p => scopeBadge(p.scope, p.projectPath) },
      { label: 'MCP', render: p => p.mcpServers ? h('span', { class: 'badge info' }, `${Object.keys(p.mcpServers).length} server${Object.keys(p.mcpServers).length > 1 ? 's' : ''}`) : h('span', { class: 'faint' }, '—') },
      { label: 'Updated', render: p => h('span', { class: 'nowrap muted' }, ago(p.lastUpdated)) },
      { label: 'Enabled', render: p => gated('operator', h('input', { type: 'checkbox', class: 'switch', checked: !!p.enabled, 'aria-label': `Enable ${p.id}`, onchange: async e => { try { trackJob(await post(e.target.checked ? '/api/plugins/enable' : '/api/plugins/disable', { id: p.id, scope: p.scope, projectPath: p.projectPath }), refresh); } catch (err) { fail(err); e.target.checked = !e.target.checked; } } })) },
      { label: '', cls: 'actions-cell', render: p => [btn('Update', () => pluginAction('update', p, refresh), { cls: 'sm', role: 'operator' }), ' ', btn('Details', () => openPlugin(p, refresh), { cls: 'sm' })] },
    ], visible, { onRow: p => openPlugin(p, refresh), empty: 'No plugins match.', rowClass: p => selected.has(keyOf(p)) ? 'selected' : '' }));
    drawBar();
  }
  draw();
};

/**
 * Every plugin Claude Code knows about, from every source, with the right way to remove each one.
 * This is where "claude plugin uninstall … not found" gets explained and fixed.
 */
async function pluginSources(body) {
  const again = () => navigate('plugins', 'sources', true);
  const inv = await api('/api/origins/plugins');
  let originF = state.originFilter || '', q = '', activeF = '';
  const selected = new Set();
  const holder = h('div', { class: 'card' });
  const bar = h('div', { class: 'bulkbar', role: 'region', 'aria-label': 'Bulk actions' });
  const order = ['builtin', 'installed', 'enabled-only', 'orphaned', 'account', 'cache'];
  const cards = h('div', { class: 'origin-grid' });
  const sessions = inv.claudeSessions;
  const drawCards = () => fill(cards, order.map(o => h('button', { type: 'button', class: `origin-card${originF === o ? ' on' : ''}`, onclick: () => { originF = originF === o ? '' : o; state.originFilter = originF; drawCards(); draw(); } },
    h('div', { class: 'row' }, originBadge(o), h('span', { class: 'grow' }), h('span', { class: 'n' }, inv.summary[o] || 0)), h('div', { class: 'd' }, ORIGIN_HELP[o]))));
  fill(body,
    h('div', { class: 'callout' }, h('b', {}, 'Why some plugins can’t be uninstalled. '), '`claude plugin uninstall` only knows plugins recorded in installed_plugins.json, and for project scope it must run inside the project folder. Plugins switched on only in a settings file, synced from your claude.ai account, or installed for a folder you have since deleted answer “not found” or fail. This view finds them all and removes each one the way that works for its source.'),
    sessions && sessions.length ? h('div', { class: 'callout warn' }, h('b', {}, `${sessions.length} Claude Code session${sessions.length === 1 ? ' is' : 's are'} running. `), 'Sessions load plugins when they start, and keep ~/.claude.json in memory. Changes apply to new sessions; restart running ones (', sessions.map(x => x.cwd ? x.cwd.split('/').pop() : `pid ${x.pid}`).join(', '), ') afterwards. If a change to account plugins does not stick, close Claude Code and apply it again.') : null,
    cards,
    h('div', { class: 'toolbar' }, h('input', { class: 'input', placeholder: 'Filter plugins…', oninput: e => { q = e.target.value.toLowerCase(); draw(); } }),
      h('select', { class: 'input', onchange: e => { activeF = e.target.value; draw(); } }, h('option', { value: '' }, 'Loaded & not loaded'), h('option', { value: 'on' }, 'Loaded by Claude Code'), h('option', { value: 'off' }, 'Not loaded')),
      h('span', { class: 'muted small right' }, `${inv.rows.length} entries · account marketplaces: ${inv.accountMarketplaces.join(', ') || 'none'}`)),
    bar, holder);

  async function remove(row) {
    const purge = h('input', { type: 'checkbox', checked: row.origin === 'account' });
    const msg = {
      installed: `Runs claude plugin uninstall ${row.id} --scope ${row.scope}${row.projectPath ? ` in ${row.projectPath}` : ''}.`,
      orphaned: `Removes the stale ${row.scope} install record for ${row.projectPath} from installed_plugins.json and moves the cached files to the trash.`,
      'enabled-only': `Deletes "${row.id}" from enabledPlugins in ${row.settingsFile}. A backup of the file is kept.`,
      account: `Adds ${row.id} to declinedPlugins in ~/.claude.json so Claude Code stops loading it on this machine. It stays in your claude.ai account (remove it there to remove it everywhere).`,
      cache: `Moves ${row.cacheDir || row.installPath} to the trash.`,
    }[row.origin];
    const c = await confirmDanger({ title: `${row.origin === 'account' ? 'Decline' : 'Remove'} ${row.name}?`, message: msg, expect: row.id, cta: row.origin === 'account' ? 'Decline' : 'Remove',
      extra: row.origin === 'account' ? h('label', { class: 'row small' }, purge, 'Also move its cached files to the trash') : null });
    if (c == null) return;
    try {
      const out = await post('/api/origins/plugins/remove', { key: row.key, confirm: c, purgeCache: purge.checked });
      if (out.job) trackJob(out.job, again); else { toast({ 'record-removed': 'Stale record removed', 'settings-entry-removed': 'Removed from settings', declined: 'Declined on this machine', 'cache-trashed': 'Moved to trash' }[out.mode] || 'Done'); again(); }
    } catch (e) { fail(e); }
  }
  async function toggle(row, enabled) {
    try { const out = await post('/api/origins/plugins/toggle', { key: row.key, enabled }); if (out.job) trackJob(out.job, again); else { toast(enabled ? 'Enabled' : 'Disabled'); again(); } } catch (e) { fail(e); }
  }
  async function bulkRemove() {
    const rows = inv.rows.filter(r => selected.has(r.key));
    const n = rows.length;
    const purge = h('input', { type: 'checkbox' });
    const c = await confirmDanger({ title: `Remove ${n} plugin entr${n === 1 ? 'y' : 'ies'}?`, message: 'Each is removed the way its source requires (uninstall, remove record, remove settings entry, decline, or trash cached files).', expect: `remove ${n} plugins`, cta: `Remove ${n}`,
      extra: [h('div', { class: 'bulk-preview' }, rows.map(r => h('div', { class: 'row small' }, originBadge(r.origin), h('b', {}, r.id), r.projectPath ? h('span', { class: 'faint' }, r.projectPath) : null))), h('label', { class: 'row small' }, purge, 'For account plugins, also move cached files to the trash')] });
    if (c == null) return;
    try {
      const res = await post('/api/origins/plugins/remove-bulk', { keys: rows.map(r => r.key), confirm: c, purgeCache: purge.checked });
      const bad = res.filter(x => x.error);
      toast(bad.length ? `${res.length - bad.length} done, ${bad.length} failed: ${bad.map(x => `${x.id}: ${x.error}`).join('; ')}` : `${res.length} removed`, !!bad.length);
      selected.clear(); again();
    } catch (e) { fail(e); }
  }
  function draw() {
    const rows = inv.rows.filter(r => (!originF || r.origin === originF) && (!q || r.id.toLowerCase().includes(q) || (r.description || '').toLowerCase().includes(q)) && (!activeF || (activeF === 'on') === !!r.active));
    const removable = rows.filter(r => r.removable);
    const nSel = removable.filter(r => selected.has(r.key)).length;
    const all = h('input', { type: 'checkbox', class: 'rowcheck', 'aria-label': 'Select all shown removable entries', checked: removable.length > 0 && nSel === removable.length, onchange: e => { for (const r of removable) e.target.checked ? selected.add(r.key) : selected.delete(r.key); draw(); } });
    all.indeterminate = nSel > 0 && nSel < removable.length;
    fill(holder, table([
      { label: all, cls: 'check-cell', render: r => r.removable ? h('input', { type: 'checkbox', class: 'rowcheck', 'aria-label': `Select ${r.id}`, checked: selected.has(r.key), onchange: e => { e.target.checked ? selected.add(r.key) : selected.delete(r.key); draw(); } }) : null },
      { label: 'Plugin', render: r => titled(r.name, r.description || r.marketplace) },
      { label: 'Source', render: r => [originBadge(r.origin), r.declined ? [' ', h('span', { class: 'badge', title: 'In declinedPlugins (~/.claude.json)' }, 'declined')] : null] },
      { label: 'Where', render: r => h('span', { class: 'small' }, r.origin === 'account' ? `claude.ai · ${r.marketplace}` : r.origin === 'cache' ? r.marketplace : [scopeBadge(r.scope || 'user', r.projectPath), r.settingsFile ? h('div', { class: 'cell-sub mono' }, r.settingsFile.replace(/^\/home\/[^/]+/, '~')) : null]) },
      { label: 'Loaded', render: r => r.active ? h('span', { class: 'badge ok' }, 'yes') : h('span', { class: 'faint' }, 'no') },
      { label: '', cls: 'actions-cell', render: r => [
        ['builtin', 'installed', 'enabled-only'].includes(r.origin) ? btn(r.enabled ? 'Disable' : 'Enable', () => toggle(r, !r.enabled), { cls: 'sm', role: 'operator' }) : null,
        r.origin === 'account' && r.declined ? btn('Allow again', () => toggle(r, true), { cls: 'sm', role: 'operator', title: 'Remove from declinedPlugins' }) : null, ' ',
        r.removable && !(r.origin === 'account' && r.declined) ? btn({ installed: 'Uninstall', orphaned: 'Remove record', 'enabled-only': 'Remove', account: 'Decline', cache: 'Delete files' }[r.origin], () => remove(r), { cls: 'sm danger', role: 'admin' }) : null,
        r.origin === 'builtin' ? h('span', { class: 'small faint' }, 'cannot be uninstalled') : null] },
    ], rows, { empty: 'Nothing matches.', rowClass: r => selected.has(r.key) ? 'selected' : '' }));
    bar.classList.toggle('on', selected.size > 0);
    fill(bar, selected.size ? [h('b', {}, `${selected.size} selected`), h('span', { class: 'grow' }), btn(`Remove ${selected.size}…`, bulkRemove, { cls: 'sm danger', role: 'admin' }), btn('Clear', () => { selected.clear(); draw(); }, { cls: 'sm ghost' })] : []);
  }
  drawCards(); draw();
}

async function pluginAction(kind, p, refresh) {
  const args = { id: p.id, scope: p.scope, projectPath: p.projectPath };
  try {
    if (kind === 'uninstall') {
      const keep = h('input', { type: 'checkbox' });
      const c = await confirmDanger({ title: `Uninstall ${p.name}?`, message: `Removes ${p.id} from ${p.scope} scope${p.projectPath ? ` in ${p.projectPath}` : ''}.`, expect: p.id, cta: 'Uninstall', extra: h('label', { class: 'row small' }, keep, 'Keep the plugin’s saved data') });
      if (c == null) return;
      Object.assign(args, { confirm: c, keepData: keep.checked });
    }
    trackJob(await post(`/api/plugins/${kind}`, args), refresh);
    closeOverlays();
  } catch (e) { fail(e); }
}

async function openPlugin(p, refresh) {
  const d = drawer({ title: p.name, sub: p.id, body: loading() });
  try {
    const x = await api(`/api/plugins/detail?id=${encodeURIComponent(p.id)}&installPath=${encodeURIComponent(p.installPath)}`);
    const body = d.querySelector('.drawer-body');
    const health = x.health.installPathExists && x.health.manifest;
    fill(body, 
      !health ? h('div', { class: 'callout bad' }, 'Install looks broken (files or manifest missing). Use Repair to reinstall it.') : null,
      h('dl', { class: 'kv' },
        h('dt', {}, 'Description'), h('dd', {}, x.manifest?.description || '—'),
        h('dt', {}, 'Version'), h('dd', { class: 'mono' }, x.version),
        h('dt', {}, 'Scope'), h('dd', {}, scopeBadge(x.scope, x.projectPath)),
        h('dt', {}, 'Status'), h('dd', {}, h('span', { class: `badge ${x.enabled ? 'ok' : ''}` }, x.enabled ? 'enabled' : 'disabled'), ' ', h('span', { class: `badge ${health ? 'ok' : 'bad'}` }, health ? 'healthy' : 'broken')),
        h('dt', {}, 'Installed'), h('dd', {}, new Date(x.installedAt).toLocaleString()),
        h('dt', {}, 'Size on disk'), h('dd', {}, bytes(x.health.size)),
        h('dt', {}, 'Location'), h('dd', { class: 'mono small' }, x.installPath),
        x.manifest?.author ? [h('dt', {}, 'Author'), h('dd', {}, x.manifest.author.name || String(x.manifest.author))] : null,
        x.manifest?.homepage || x.manifest?.repository ? [h('dt', {}, 'Homepage'), h('dd', {}, h('a', { href: x.manifest.homepage || x.manifest.repository, target: '_blank', rel: 'noopener noreferrer' }, x.manifest.homepage || x.manifest.repository))] : null),
      x.instances.length > 1 ? [h('div', { class: 'section-title' }, `Installed in ${x.instances.length} places`), h('div', { class: 'list' }, x.instances.map(i => h('div', { class: 'list-item' }, scopeBadge(i.scope, i.projectPath), h('span', { class: 'mono small faint' }, i.version), h('span', { class: 'when' }, ago(i.lastUpdated)))))] : null,
      x.mcpServers ? [h('div', { class: 'section-title' }, 'MCP servers'), h('div', { class: 'list' }, Object.entries(x.mcpServers).map(([n, s]) => h('div', { class: 'list-item' }, h('b', {}, n), h('span', { class: 'badge' }, s.type || 'stdio'), h('span', { class: 'mono small muted' }, s.url || s.command || ''))))] : null,
      riskSection(x.risk),
      h('div', { class: 'section-title' }, 'Components (claude plugin details)'), h('pre', { class: 'log' }, x.details.trim() || '—'),
    );
  } catch (e) { fill(d.querySelector('.drawer-body'), h('div', { class: 'callout bad' }, e.message)); }
  d.append(h('div', { class: 'drawer-foot' },
    btn('Update', () => pluginAction('update', p, refresh), { role: 'operator', ic: 'refresh' }),
    btn('Repair', () => pluginAction('repair', p, refresh), { role: 'operator', ic: 'wrench', title: 'Reinstall in place, keeping saved data' }),
    btn('Validate', async () => { try { trackJob(await post('/api/plugins/validate', { installPath: p.installPath })); } catch (e) { fail(e); } }, { role: 'operator' }),
    h('span', { class: 'grow' }),
    btn('Uninstall', () => pluginAction('uninstall', p, refresh), { role: 'admin', cls: 'danger', ic: 'trash' })));
}

async function browsePlugins(body, presetMarketplace = '') {
  const mkts = await api('/api/marketplaces');
  let q = '', mk = presetMarketplace, offset = 0;
  const holder = h('div', { class: 'card' }, loading());
  const count = h('span', { class: 'muted small right' });
  let tmr;
  const search = h('input', { class: 'input', placeholder: 'Search thousands of plugins…', oninput: e => { clearTimeout(tmr); tmr = setTimeout(() => { q = e.target.value; offset = 0; load(); }, 250); } });
  const sel = h('select', { class: 'input', onchange: e => { mk = e.target.value; offset = 0; load(); } }, h('option', { value: '' }, 'All marketplaces'), mkts.map(m => h('option', { value: m.name, selected: m.name === mk }, `${m.name} (${m.pluginCount})`)));
  const pager = h('div', { class: 'row' });
  fill(body, h('div', { class: 'toolbar' }, search, sel, count), holder, pager);
  async function load() {
    fill(holder, loading());
    try {
      const r = await api(`/api/plugins/available?q=${encodeURIComponent(q)}&marketplace=${encodeURIComponent(mk)}&limit=50&offset=${offset}`);
      count.textContent = `${r.total.toLocaleString()} plugins`;
      fill(holder, table([
        { label: 'Plugin', render: a => titled(a.name, a.description) },
        { label: 'Marketplace', render: a => h('span', { class: 'small muted' }, a.marketplace) },
        { label: 'Category', render: a => a.category ? h('span', { class: 'badge' }, a.category) : '—' },
        { label: '', cls: 'actions-cell', render: a => a.installed ? h('span', { class: 'badge ok' }, 'installed') : btn('Install', () => installDialog(a.id), { cls: 'sm primary', role: 'operator', ic: 'download' }) },
      ], r.items, { empty: 'No plugins match that search.' }));
      fill(pager, btn('← Prev', () => { offset = Math.max(0, offset - 50); load(); }, { cls: 'sm' }), h('span', { class: 'small muted' }, `${offset + 1}–${Math.min(offset + 50, r.total)} of ${r.total}`), btn('Next →', () => { offset += 50; load(); }, { cls: 'sm' }));
      pager.firstChild.disabled = offset === 0; pager.lastChild.disabled = offset + 50 >= r.total;
    } catch (e) { fill(holder, h('div', { class: 'callout bad' }, e.message)); }
  }
  load();
}

async function installDialog(id, presetScope = 'user', presetPath) {
  const scope = h('select', { class: 'input' }, ['user', 'project', 'local'].map(s => h('option', { value: s, selected: s === presetScope }, s)));
  const ws = h('select', { class: 'input' }, await workspaceOptions(presetPath));
  const wsField = field('Workspace', ws, 'Project scope is shared via the repo’s .claude/settings.json; local scope is just for you.');
  const sync = () => wsField.classList.toggle('hidden', scope.value === 'user');
  scope.addEventListener('change', sync); sync();
  modal({
    title: `Install ${id}`,
    body: [h('p', {}, 'Plugins can run code, hooks and MCP servers on your machine. Install only from sources you trust.'),
      field('Scope', scope, 'user = all your projects · project = this repo, shared · local = this repo, only you'), wsField],
    actions: [h('button', { class: 'btn', onclick: () => closeOverlays('modal') }, 'Cancel'), h('button', { class: 'btn primary', onclick: async () => {
      try { trackJob(await post('/api/plugins/install', { id, scope: scope.value, projectPath: scope.value === 'user' ? undefined : ws.value }), () => state.route === 'plugins' && navigate('plugins', 'browse', true)); closeOverlays('modal'); } catch (e) { fail(e); }
    } }, 'Install')],
  });
}

/* ---------- Marketplaces ---------- */
PAGES.marketplaces = async root => {
  const refresh = () => navigate('marketplaces', null, true);
  root.append(pageHead('Marketplaces', 'Plugin catalogs Claude Code installs from.', [
    btn('Export', () => exportDialog({ types: ['marketplaces'] }), { ic: 'download' }),
    btn('Update all', async () => { try { trackJob(await post('/api/marketplaces/update', {}), refresh); } catch (e) { fail(e); } }, { role: 'operator', ic: 'refresh' }),
    btn('Add marketplace', addMarketplace, { role: 'operator', cls: 'primary', ic: 'plus' }),
  ]));
  const body = h('div', { class: 'card' }, loading()); root.append(body);
  const list = await api('/api/marketplaces');
  fill(body, table([
    { label: 'Marketplace', render: m => titled(m.name, m.repo || m.url || m.path) },
    { label: 'Source', render: m => h('span', { class: 'badge' }, m.source || '?') },
    { label: 'Plugins', num: true, render: m => m.pluginCount.toLocaleString() },
    { label: 'Installed', num: true, render: m => m.installedCount },
    { label: 'Health', render: m => h('span', { class: `badge ${m.healthy ? 'ok' : 'bad'}` }, m.healthy ? 'healthy' : 'missing files') },
    { label: 'Updated', render: m => h('span', { class: 'muted nowrap' }, ago(m.lastUpdated)) },
    { label: '', cls: 'actions-cell', render: m => [
      btn('Update', async () => { try { trackJob(await post('/api/marketplaces/update', { name: m.name }), refresh); } catch (e) { fail(e); } }, { cls: 'sm', role: 'operator' }), ' ',
      btn('Repair', async () => { try { trackJob(await post('/api/marketplaces/repair', { name: m.name }), refresh); } catch (e) { fail(e); } }, { cls: 'sm', role: 'operator' }), ' ',
      btn('Remove', async () => {
        const c = await confirmDanger({ title: `Remove ${m.name}?`, message: `Plugins installed from it (${m.installedCount}) will no longer receive updates.`, expect: m.name, cta: 'Remove' });
        if (c == null) return;
        try { trackJob(await post('/api/marketplaces/remove', { name: m.name, confirm: c }), refresh); } catch (e) { fail(e); }
      }, { cls: 'sm danger', role: 'admin' })] },
  ], list, { onRow: m => { const d = drawer({ title: m.name, sub: m.installLocation, body: h('div') }); browsePlugins(d.querySelector('.drawer-body'), m.name); }, empty: 'No marketplaces configured.' }));
};
function addMarketplace() {
  const src = h('input', { class: 'input', placeholder: 'owner/repo, https://…/marketplace.json, or /local/path' });
  const scope = h('select', { class: 'input' }, ['user', 'project', 'local'].map(s => h('option', { value: s }, s)));
  modal({ title: 'Add marketplace', body: [field('Source', src, 'GitHub owner/repo, a git or https URL, or a local folder.'), field('Declare in', scope)],
    actions: [h('button', { class: 'btn', onclick: () => closeOverlays('modal') }, 'Cancel'), h('button', { class: 'btn primary', onclick: async () => {
      try { trackJob(await post('/api/marketplaces/add', { source: src.value.trim(), scope: scope.value }), () => navigate('marketplaces', null, true)); closeOverlays('modal'); } catch (e) { fail(e); }
    } }, 'Add')] });
}

/* ---------- Skills ---------- */
PAGES.skills = async root => {
  const refresh = () => navigate('skills', null, true);
  root.append(pageHead('Skills', 'Your own skills (user & project scope), skills installed with npx skills, skills synced from your claude.ai account, and read-only skills bundled in plugins.', [
    btn('Export', () => exportDialog({ types: ['skills'] }), { ic: 'download' }),
    btn('Install from source', () => installSkillDialog(refresh), { role: 'operator', ic: 'download' }),
    btn('New skill', () => newSkillDialog(refresh), { role: 'operator', cls: 'primary', ic: 'plus' }),
  ]));
  const body = h('div', {}, loading()); root.append(body);
  const all = await api('/api/skills');
  let q = '', scopeF = 'mine', onlyProblems = false;
  const holder = h('div', { class: 'card' });
  const count = h('span', { class: 'muted small right' });
  fill(body, h('div', { class: 'toolbar' },
    h('input', { class: 'input', placeholder: 'Search skills…', oninput: e => { q = e.target.value.toLowerCase(); draw(); } }),
    h('select', { class: 'input', onchange: e => { scopeF = e.target.value; draw(); } }, [['mine', 'User + project'], ['user', 'User'], ['project', 'Project'], ['account', 'From claude.ai account'], ['plugin', 'From plugins'], ['all', 'Everything']].map(([v, l]) => h('option', { value: v }, l))),
    h('label', { class: 'row small' }, h('input', { type: 'checkbox', onchange: e => { onlyProblems = e.target.checked; draw(); } }), 'Needs repair'), count), holder);
  function draw() {
    const rows = all.filter(s => (scopeF === 'all' || (scopeF === 'mine' ? ['user', 'project'].includes(s.scope) : s.scope === scopeF)) && (!q || s.name.includes(q) || s.description.toLowerCase().includes(q) || (s.plugin || '').includes(q)) && (!onlyProblems || s.problems.length));
    count.textContent = `${rows.length} skills`;
    fill(holder, table([
      { label: 'Skill', render: s => titled(s.name, s.description) },
      { label: 'Scope', render: s => s.scope === 'plugin' ? h('span', { class: 'badge', title: s.plugin }, `plugin · ${s.plugin.split('@')[0]}`) : s.scope === 'account' ? h('span', { class: 'badge origin-account' }, 'account') : scopeBadge(s.scope, s.projectPath) },
      { label: 'Health', render: s => s.problems.length ? h('span', { class: 'badge warn', title: s.problems.join('\n') }, `${s.problems.length} issue${s.problems.length > 1 ? 's' : ''}`) : h('span', { class: 'badge ok' }, 'ok') },
      { label: 'Source', render: s => s.isGit ? h('span', { class: 'badge info' }, 'git') : s.source ? h('span', { class: 'badge info', title: s.source.source }, 'tracked') : originBadge(s.origin, s.lock ? `npx skills · ${s.lock.source}` : undefined) },
      { label: 'Enabled', render: s => s.scope === 'account' ? h('span', { class: 'small faint', title: 'Turn account skills on or off in claude.ai' }, 'managed in claude.ai') : gated('operator', h('input', { type: 'checkbox', class: 'switch', checked: s.enabled, 'aria-label': `Enable ${s.key}`, onchange: async e => { try { await post('/api/skills/toggle', { key: s.key, enabled: e.target.checked }); s.enabled = e.target.checked; toast(`${s.key} ${s.enabled ? 'enabled' : 'disabled'} — applies to new sessions`); } catch (err) { fail(err); e.target.checked = !e.target.checked; } } })) },
    ], rows, { onRow: s => openSkill(s, refresh), empty: onlyProblems ? 'No skills need repair.' : 'No skills match.' }));
  }
  draw();
};

async function openSkill(s, refresh) {
  const qs = s.scope === 'plugin' || s.scope === 'account' ? `scope=${s.scope}&path=${encodeURIComponent(s.path)}` : `scope=${s.scope}&name=${encodeURIComponent(s.name)}&projectPath=${encodeURIComponent(s.projectPath || '')}`;
  const d = drawer({ title: s.name, sub: s.path, body: loading() });
  const ref = { scope: s.scope, projectPath: s.projectPath, name: s.name };
  try {
    const x = await api(`/api/skills/one?${qs}`);
    const ro = x.readOnly || !can('operator');
    const editor = h('textarea', { class: 'input', spellcheck: 'false', readonly: ro, 'aria-label': 'SKILL.md' }, x.content);
    const riskBox = h('div');
    fill(d.querySelector('.drawer-body'), 
      x.problems.length ? h('div', { class: 'callout warn' }, h('b', {}, 'Problems: '), x.problems.join(' · '), x.readOnly ? '' : ' — Repair can fix these.') : null,
      x.scope === 'account' ? h('div', { class: 'callout' }, 'Synced from your claude.ai account. Claude Code downloads it again on every sync, so it cannot be removed here: turn it off or remove it in claude.ai (Settings → Capabilities).') :
        x.readOnly ? h('div', { class: 'callout' }, `Bundled with plugin ${s.plugin}. Manage it from the Plugins page; you can still disable it here.`) : null,
      s.origin && !x.readOnly ? h('div', { class: `callout ${s.origin === 'broken-link' ? 'bad' : ''}` }, originBadge(s.origin), ' ', ORIGIN_HELP[s.origin], s.linkTarget ? [' Target: ', h('code', { class: 'small' }, s.linkTarget)] : null, s.lock ? [' Source: ', h('code', { class: 'small' }, s.lock.source)] : null) : null,
      h('dl', { class: 'kv' },
        h('dt', {}, 'Scope'), h('dd', {}, x.scope === 'plugin' ? s.plugin : scopeBadge(x.scope, x.projectPath)),
        x.version ? [h('dt', {}, 'Version'), h('dd', {}, x.version)] : null,
        x.allowedTools ? [h('dt', {}, 'Allowed tools'), h('dd', { class: 'mono small' }, x.allowedTools)] : null,
        x.source ? [h('dt', {}, 'Installed from'), h('dd', { class: 'mono small' }, `${x.source.source}${x.source.subpath ? ` (${x.source.subpath})` : ''}`)] : null,
        x.files ? [h('dt', {}, 'Files'), h('dd', {}, `${x.files.length} · ${bytes(x.size)}`)] : null,
        h('dt', {}, 'Modified'), h('dd', {}, x.modified ? new Date(x.modified).toLocaleString() : '—')),
      h('div', { class: 'section-title' }, 'SKILL.md'), editor,
      x.files && x.files.length > 1 ? [h('div', { class: 'section-title' }, 'Files'), h('pre', { class: 'log' }, x.files.join('\n'))] : null,
      riskBox);
    const foot = h('div', { class: 'drawer-foot' },
      x.readOnly ? null : btn('Save', async () => { try { await post('/api/skills/save', { ...ref, content: editor.value }); toast('Saved (previous version kept as SKILL.md.bak)'); refresh(); } catch (e) { fail(e); } }, { role: 'operator', cls: 'primary' }),
      btn('Security scan', async () => { fill(riskBox, loading()); try { fill(riskBox, ...riskSection(await post('/api/skills/scan', s.scope === 'plugin' ? { scope: 'plugin', path: s.path } : ref)).flat()); } catch (e) { fail(e); } }, { ic: 'shield' }),
      x.readOnly ? null : btn('Repair', async () => { try { const r = await post('/api/skills/repair', ref); toast(r.fixes.join(' · ')); closeOverlays(); refresh(); } catch (e) { fail(e); } }, { role: 'operator', ic: 'wrench' }),
      x.readOnly ? null : btn('Update', async () => { try { const r = await post('/api/skills/update', ref); toast(r.mode === 'git' ? (r.output.trim() || 'Up to date') : 'Reinstalled from source'); refresh(); } catch (e) { fail(e); refresh(); } }, { role: 'operator', ic: 'refresh', title: 'git pull, or reinstall from recorded source' }),
      h('span', { class: 'grow' }),
      x.readOnly ? null : btn('Delete', () => deleteSkill(s, ref, refresh), { role: 'admin', cls: 'danger', ic: 'trash' }));
    d.append(foot);
  } catch (e) { fill(d.querySelector('.drawer-body'), h('div', { class: 'callout bad' }, e.message)); }
}

/** Delete a user/project skill; for `npx skills` links, optionally the shared copy too. */
async function deleteSkill(s, ref, refresh) {
  const everywhere = h('input', { type: 'checkbox' });
  const cli = s.origin === 'skills-cli';
  const c = await confirmDanger({ title: `Delete skill ${s.name}?`,
    message: cli ? 'This skill was installed with `npx skills`. By default only Claude Code’s link is removed; the shared copy in ~/.agents/skills stays for other AI agents.' : 'The folder moves to the dashboard trash; you can restore it from Security → Trash.',
    expect: s.name, extra: cli ? h('label', { class: 'row small' }, everywhere, 'Also remove the shared copy in ~/.agents/skills and its lock entry (all agents)') : null });
  if (c == null) return;
  try { await post('/api/skills/delete', { ...ref, confirm: c, everywhere: everywhere.checked }); toast('Moved to trash'); closeOverlays(); refresh(); } catch (e) { fail(e); }
}

async function scopePicker() {
  const scope = h('select', { class: 'input' }, h('option', { value: 'user' }, 'user — ~/.claude/skills'), h('option', { value: 'project' }, 'project — <workspace>/.claude/skills'));
  const ws = h('select', { class: 'input' }, await workspaceOptions());
  const wsField = field('Workspace', ws);
  const sync = () => wsField.classList.toggle('hidden', scope.value !== 'project');
  scope.addEventListener('change', sync); sync();
  return { nodes: [field('Scope', scope), wsField], value: () => ({ scope: scope.value, projectPath: scope.value === 'project' ? ws.value : undefined }) };
}
async function newSkillDialog(refresh) {
  const name = h('input', { class: 'input', placeholder: 'my-skill', pattern: '[a-z0-9-]+' });
  const desc = h('input', { class: 'input', placeholder: 'Use when … (Claude reads this to decide when to load the skill)' });
  const bodyTa = h('textarea', { class: 'input', placeholder: '# Instructions…' });
  bodyTa.style.minHeight = '160px';
  const sp = await scopePicker();
  modal({ title: 'New skill', wide: true, body: [field('Name', name, 'Lowercase letters, digits and hyphens.'), field('Description', desc), ...sp.nodes, field('Instructions (optional)', bodyTa)],
    actions: [h('button', { class: 'btn', onclick: () => closeOverlays('modal') }, 'Cancel'), h('button', { class: 'btn primary', onclick: async () => {
      try { await post('/api/skills/create', { name: name.value.trim(), description: desc.value.trim(), body: bodyTa.value || undefined, ...sp.value() }); toast('Skill created'); closeOverlays(); refresh(); } catch (e) { fail(e); }
    } }, 'Create')] });
}
async function installSkillDialog(refresh) {
  const src = h('input', { class: 'input', placeholder: 'owner/repo · https://github.com/… · /path/to/folder' });
  const subpath = h('input', { class: 'input', placeholder: 'optional, e.g. skills/pdf' });
  const override = h('input', { type: 'checkbox' });
  const sp = await scopePicker();
  const out = h('div');
  const go = h('button', { class: 'btn primary', onclick: async () => {
    go.disabled = true; fill(out, loading());
    try {
      const r = await post('/api/skills/install', { source: src.value.trim(), subpath: subpath.value.trim(), overrideRisk: override.checked, ...sp.value() });
      fill(out, h('div', { class: 'list' }, r.map(x => h('div', { class: 'list-item' }, h('b', {}, x.name), h('span', { class: `badge ${x.status === 'installed' ? 'ok' : x.status === 'blocked' ? 'bad' : ''}` }, x.status), riskBadge(x.risk), x.reason ? h('span', { class: 'small muted' }, x.reason) : null))));
      refresh();
    } catch (e) { fill(out, h('div', { class: 'callout bad' }, e.message)); }
    go.disabled = false;
  } }, 'Install');
  modal({ title: 'Install skills from a source', wide: true, body: [
    h('p', {}, 'Clones the source, finds every folder with a SKILL.md, runs a security scan on each, then copies them in. The source is recorded so you can Update later.'),
    field('Source', src), field('Sub-folder', subpath), ...sp.nodes,
    can('admin') ? h('label', { class: 'row small' }, override, 'Admin: install even if policy blocks high-risk skills') : null, out],
    actions: [h('button', { class: 'btn', onclick: () => closeOverlays('modal') }, 'Close'), go] });
}

/* ---------- Chats ---------- */
PAGES.chats = async (root, sub = 'code') => {
  root.append(pageHead('Chats', 'Claude Code sessions on this machine, and your claude.ai conversations imported from your data export.'),
    tabs([['code', 'Claude Code'], ['web', 'claude.ai (online)']], sub, k => navigate('chats', k)));
  const body = h('div', {}, loading()); root.append(body);
  if (sub === 'web') return claudeAiPage(body);
  const ws = await api('/api/workspaces');
  let q = '', project = '', hideEmpty = true;
  const holder = h('div', { class: 'card' }, loading());
  const count = h('span', { class: 'muted small right' });
  let tmr;
  fill(body, h('div', { class: 'toolbar' },
    h('input', { class: 'input', placeholder: 'Search titles and full transcripts…', oninput: e => { clearTimeout(tmr); tmr = setTimeout(() => { q = e.target.value; load(); }, 350); } }),
    h('select', { class: 'input', onchange: e => { project = e.target.value; load(); } }, h('option', { value: '' }, 'All workspaces'), ws.filter(w => w.sessions).map(w => h('option', { value: w.slug }, `${w.name} (${w.sessions})`))),
    h('label', { class: 'row small' }, h('input', { type: 'checkbox', checked: true, onchange: e => { hideEmpty = e.target.checked; load(); } }), 'Hide empty sessions'), count), holder);
  async function load() {
    fill(holder, loading());
    const list = (await api(`/api/chats?q=${encodeURIComponent(q)}&project=${encodeURIComponent(project)}`)).filter(c => !hideEmpty || c.userMessages + c.assistantMessages > 0);
    count.textContent = `${list.length} sessions`;
    fill(holder, table([
      { label: 'Session', render: c => titled(c.title, c.preview !== c.title ? c.preview : '') },
      { label: 'Workspace', render: c => h('span', { class: 'small', title: c.cwd || '' }, base(c.cwd) || c.slug) },
      { label: 'Messages', num: true, render: c => c.userMessages + c.assistantMessages },
      { label: 'Cost', num: true, render: c => c.cost != null ? `$${c.cost.toFixed(2)}` : '—' },
      { label: 'Size', num: true, render: c => bytes(c.size) },
      { label: 'Updated', render: c => h('span', { class: 'nowrap muted' }, ago(c.updated)) },
    ], list, { onRow: c => openChat(c, load), empty: q ? 'No sessions contain that text.' : 'No Claude Code sessions found.' }));
  }
  load();
};

async function openChat(c, reload) {
  const d = drawer({ title: c.title, sub: `${c.cwd || c.slug} · ${c.id}`, body: loading() });
  try {
    const x = await api(`/api/chats/one?slug=${encodeURIComponent(c.slug)}&id=${c.id}`);
    fill(d.querySelector('.drawer-body'), 
      h('dl', { class: 'kv' },
        h('dt', {}, 'Started'), h('dd', {}, x.created ? new Date(x.created).toLocaleString() : '—'),
        h('dt', {}, 'Last activity'), h('dd', {}, x.updated ? new Date(x.updated).toLocaleString() : '—'),
        x.branch ? [h('dt', {}, 'Git branch'), h('dd', { class: 'mono' }, x.branch)] : null,
        x.cost != null ? [h('dt', {}, 'Cost'), h('dd', {}, `$${x.cost.toFixed(4)}`)] : null,
        x.prs.length ? [h('dt', {}, 'Pull requests'), h('dd', {}, x.prs.map(u => h('div', {}, h('a', { href: u, target: '_blank', rel: 'noopener noreferrer' }, u))))] : null,
        h('dt', {}, 'Resume'), h('dd', {}, h('code', {}, x.resumeCommand), ' ', h('button', { class: 'btn sm ghost', onclick: () => copy(x.resumeCommand), 'aria-label': 'Copy resume command' }, icon('copy')))),
      transcript(x.messages));
  } catch (e) { fill(d.querySelector('.drawer-body'), h('div', { class: 'callout bad' }, e.message)); }
  d.append(h('div', { class: 'drawer-foot' },
    btn('Rename', () => renameDialog(c.title, async t => { await post('/api/chats/rename', { slug: c.slug, id: c.id, title: t }); toast('Renamed — also shows in claude --resume'); closeOverlays(); reload?.(); }), { role: 'operator' }),
    btn('Export Markdown', () => download(`/api/chats/export?slug=${encodeURIComponent(c.slug)}&id=${c.id}&format=md`), { ic: 'download' }),
    btn('Export JSON', () => download(`/api/chats/export?slug=${encodeURIComponent(c.slug)}&id=${c.id}&format=json`)),
    h('span', { class: 'grow' }),
    btn('Delete', async () => {
      const cc = await confirmDanger({ title: 'Delete this session?', message: 'The transcript moves to the dashboard trash and disappears from claude --resume.', expect: 'delete' });
      if (cc == null) return;
      try { await post('/api/chats/delete', { slug: c.slug, id: c.id, confirm: cc }); toast('Moved to trash'); closeOverlays(); reload?.(); } catch (e) { fail(e); }
    }, { role: 'admin', cls: 'danger', ic: 'trash' })));
}
function transcript(messages) {
  const LIMIT = 300;
  const box = h('div', { class: 'msgs' });
  let showTools = false;
  const draw = () => fill(box, ...messages.filter(m => showTools || m.role !== 'tool').slice(0, LIMIT).map(m => h('div', { class: `msg ${m.role}` }, h('div', { class: 'who' }, h('b', {}, m.role === 'user' ? 'You' : m.role === 'tool' ? 'Tool result' : 'Claude'), m.model ? h('span', {}, m.model) : null, m.at ? h('span', { class: 'right' }, new Date(m.at).toLocaleString()) : null), h('div', { class: 'body' }, m.text))));
  draw();
  const hasTools = messages.some(m => m.role === 'tool');
  return [h('div', { class: 'row' }, h('div', { class: 'section-title grow' }, `Transcript · ${messages.length} messages`), hasTools ? h('label', { class: 'row small' }, h('input', { type: 'checkbox', onchange: e => { showTools = e.target.checked; draw(); } }), 'Show tool results') : null), box,
    messages.length > LIMIT ? h('p', { class: 'small muted' }, `Showing first ${LIMIT}. Export to see everything.`) : null];
}
function renameDialog(current, save) {
  const input = h('input', { class: 'input', value: current });
  modal({ title: 'Rename', body: [field('Title', input)], actions: [h('button', { class: 'btn', onclick: () => closeOverlays('modal') }, 'Cancel'), h('button', { class: 'btn primary', onclick: async () => { try { await save(input.value.trim()); } catch (e) { fail(e); } } }, 'Save')] });
}

async function claudeAiPage(body) {
  const sync = await api('/api/claudeai/sync');
  const reload = () => navigate('chats', 'web', true);
  // import + sync panel
  const file = h('input', { type: 'file', accept: '.zip,.json', class: 'hidden' });
  const dz = h('div', { class: 'dropzone', tabindex: '0', role: 'button', onclick: () => can('operator') ? file.click() : toast('Requires operator role', true), onkeydown: e => e.key === 'Enter' && file.click() },
    h('b', {}, 'Drop your claude.ai export here'), h('div', { class: 'small' }, 'data-….zip or conversations.json · re-importing merges, never duplicates'));
  const upload = async f => {
    if (!f) return;
    fill(dz, loading());
    try { const r = await api(`/api/claudeai/import?filename=${encodeURIComponent(f.name)}`, { method: 'POST', raw: f }); toast(`Imported: ${r.added} new, ${r.updated} updated (${r.total} total)`); reload(); }
    catch (e) { fail(e); reload(); }
  };
  file.addEventListener('change', () => upload(file.files[0]));
  dz.addEventListener('dragover', e => { e.preventDefault(); dz.classList.add('over'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('over'));
  dz.addEventListener('drop', e => { e.preventDefault(); dz.classList.remove('over'); upload(e.dataTransfer.files[0]); });

  const folder = h('input', { class: 'input', value: sync.folder });
  const interval = h('input', { class: 'input', type: 'number', min: '1', max: '1440', value: sync.intervalMin });
  interval.style.maxWidth = '90px';
  const enabled = gated('operator', h('input', { type: 'checkbox', class: 'switch', checked: sync.enabled, 'aria-label': 'Auto-sync' }));
  const saveSync = async () => { try { await post('/api/claudeai/sync', { folder: folder.value.trim(), intervalMin: Number(interval.value), enabled: enabled.checked }); toast(`Auto-sync ${enabled.checked ? 'on' : 'off'}`); } catch (e) { fail(e); enabled.checked = !enabled.checked; } };
  enabled.addEventListener('change', saveSync);
  const last = sync.lastRun ? `Last check ${ago(sync.lastRun)}: ${Array.isArray(sync.lastResult) ? sync.lastResult.map(r => r.error ? `${r.filename}: ${r.error}` : `${r.filename}: +${r.added} new, ${r.updated} updated`).join('; ') : sync.lastResult}` : 'Not run yet.';

  fill(body, 
    h('div', { class: 'grid-2' },
      h('div', { class: 'card card-pad' }, h('h3', {}, 'Import'),
        h('ol', { class: 'steps small' }, h('li', {}, 'On claude.ai open Settings → Privacy → ', h('b', {}, 'Export data'), '.'), h('li', {}, 'Open the emailed link and download the .zip.'), h('li', {}, 'Drop it below, or let auto-sync pick it up from your Downloads folder.')),
        dz, file),
      h('div', { class: 'card card-pad' }, h('div', { class: 'row' }, h('h3', { class: 'grow' }, 'Auto-sync from a folder'), enabled),
        h('p', { class: 'small muted' }, 'Checks the folder on a timer and imports any new claude.ai export it finds. Nothing signs in to claude.ai, and no cookies or passwords are stored. Chats appear here once you export them.'),
        h('div', { class: 'row' }, h('div', { class: 'grow' }, field('Watch folder', folder)), field('Every (min)', interval)),
        h('div', { class: 'row' }, btn('Save settings', saveSync, { role: 'operator', cls: 'sm' }), btn('Check now', async () => { try { const r = await post('/api/claudeai/sync/run'); toast(r.results.length ? `Imported ${r.results.length} export(s)` : 'No new exports found'); reload(); } catch (e) { fail(e); } }, { role: 'operator', cls: 'sm', ic: 'refresh' })),
        h('p', { class: 'small faint' }, last))),
    h('div', { class: 'section-title' }, 'Conversations'));
  let q = '', tmr;
  const holder = h('div', { class: 'card' }, loading());
  const count = h('span', { class: 'muted small right' });
  body.append(h('div', { class: 'toolbar' }, h('input', { class: 'input', placeholder: 'Search conversations…', oninput: e => { clearTimeout(tmr); tmr = setTimeout(() => { q = e.target.value; load(); }, 300); } }),
    btn('Export all (JSON)', () => download('/api/claudeai/export'), { ic: 'download', cls: 'sm' }), count), holder);
  async function load() {
    const list = await api(`/api/claudeai?q=${encodeURIComponent(q)}`);
    count.textContent = `${list.length} conversations`;
    fill(holder, table([
      { label: 'Conversation', render: c => titled(c.title, c.preview) },
      { label: 'Messages', num: true, render: c => c.messages },
      { label: 'Created', render: c => h('span', { class: 'nowrap muted' }, c.created ? new Date(c.created).toLocaleDateString() : '—') },
      { label: 'Updated', render: c => h('span', { class: 'nowrap muted' }, ago(c.updated)) },
    ], list, { onRow: c => openAiChat(c, load), empty: q ? 'No conversations match.' : 'No claude.ai conversations imported yet.' }));
  }
  load();
}
async function openAiChat(c, reload) {
  const d = drawer({ title: c.title, sub: c.id, body: loading() });
  try {
    const x = await api(`/api/claudeai/one?id=${c.id}`);
    fill(d.querySelector('.drawer-body'), h('dl', { class: 'kv' },
      h('dt', {}, 'Created'), h('dd', {}, x.created ? new Date(x.created).toLocaleString() : '—'),
      h('dt', {}, 'Updated'), h('dd', {}, x.updated ? new Date(x.updated).toLocaleString() : '—'),
      h('dt', {}, 'On claude.ai'), h('dd', {}, h('a', { href: x.url, target: '_blank', rel: 'noopener noreferrer' }, 'Open original ↗'))), transcript(x.messages));
  } catch (e) { fill(d.querySelector('.drawer-body'), h('div', { class: 'callout bad' }, e.message)); }
  d.append(h('div', { class: 'drawer-foot' },
    btn('Rename', () => renameDialog(c.title, async t => { await post('/api/claudeai/rename', { id: c.id, title: t }); toast('Renamed locally'); closeOverlays(); reload(); }), { role: 'operator' }),
    btn('Export Markdown', () => download(`/api/claudeai/export?id=${c.id}&format=md`), { ic: 'download' }),
    btn('Export JSON', () => download(`/api/claudeai/export?id=${c.id}&format=json`)),
    h('span', { class: 'grow' }),
    btn('Remove from dashboard', async () => {
      const cc = await confirmDanger({ title: 'Remove this conversation?', message: 'Removes the local copy only. It stays on claude.ai, and comes back if you import an export that contains it.', expect: 'delete', cta: 'Remove' });
      if (cc == null) return;
      try { await post('/api/claudeai/delete', { ids: [c.id], confirm: cc }); toast('Removed'); closeOverlays(); reload(); } catch (e) { fail(e); }
    }, { role: 'admin', cls: 'danger', ic: 'trash' })));
}

/* ---------- Workspaces ---------- */
PAGES.workspaces = async root => {
  const refresh = () => { state.cache.workspaces = null; navigate('workspaces', null, true); };
  root.append(pageHead('Workspaces', 'Project folders Claude Code knows about: their CLAUDE.md, settings, MCP servers, plugins, skills and history.', [
    btn('New workspace', () => newWorkspaceDialog(refresh), { role: 'operator', cls: 'primary', ic: 'plus' })]));
  const body = h('div', { class: 'card' }, loading()); root.append(body);
  const list = await api('/api/workspaces');
  state.cache.workspaces = list;
  fill(body, table([
    { label: 'Workspace', render: w => titled(w.name, w.path || 'history folder with no registered workspace') },
    { label: 'Status', render: w => w.orphan ? h('span', { class: 'badge warn' }, 'orphaned history') : !w.exists ? h('span', { class: 'badge bad' }, 'folder missing') : [w.trusted ? h('span', { class: 'badge ok' }, 'trusted') : h('span', { class: 'badge' }, 'untrusted'), ' ', w.isGit ? h('span', { class: 'badge' }, 'git') : null] },
    { label: 'Config', render: w => w.orphan ? '—' : h('span', { class: 'small muted' }, [w.hasClaudeMd && 'CLAUDE.md', w.hasSettings && 'settings', w.hasMcp && '.mcp.json'].filter(Boolean).join(' · ') || 'none') },
    { label: 'Plugins', num: true, render: w => w.plugins.length },
    { label: 'Skills', num: true, render: w => w.skills },
    { label: 'Chats', num: true, render: w => w.sessions },
    { label: 'Last active', render: w => h('span', { class: 'nowrap muted' }, ago(w.lastActive)) },
  ], list, { onRow: w => openWorkspace(w, refresh) }));
};

async function openWorkspace(w, refresh) {
  if (w.orphan) {
    const d = drawer({ title: w.name, sub: 'Orphaned history', body: [h('div', { class: 'callout warn' }, `Chat history for a folder Claude Code no longer has registered. ${w.sessions} session(s).`), h('p', {}, 'You can browse these sessions on the Chats page, or move the history to trash.')] });
    d.append(h('div', { class: 'drawer-foot' }, btn('View chats', () => { closeOverlays(); location.hash = 'chats'; }), h('span', { class: 'grow' }), btn('Delete history', () => deleteWorkspace(w, refresh, 'history'), { role: 'admin', cls: 'danger', ic: 'trash' })));
    return;
  }
  const d = drawer({ title: w.name, sub: w.path, body: loading() });
  try {
    const x = await api(`/api/workspaces/one?path=${encodeURIComponent(w.path)}`);
    let file = 'claudeMd';
    const files = { claudeMd: ['CLAUDE.md', x.claudeMd], settings: ['.claude/settings.json', x.settings], settingsLocal: ['.claude/settings.local.json', x.settingsLocal], mcp: ['.mcp.json', x.mcp] };
    const ed = h('textarea', { class: 'input', spellcheck: 'false', readonly: !can('operator') });
    const fileTabs = h('div');
    const drawTabs = () => { fill(fileTabs, tabs(Object.entries(files).map(([k, [label, v]]) => [k, v == null ? `${label} (new)` : label]), file, k => { file = k; drawTabs(); })); ed.value = files[file][1] ?? (file === 'claudeMd' ? `# ${x.name}\n` : '{\n}\n'); };
    drawTabs();
    fill(d.querySelector('.drawer-body'), 
      !x.exists ? h('div', { class: 'callout bad' }, 'This folder no longer exists on disk.') : null,
      h('dl', { class: 'kv' },
        h('dt', {}, 'Trust'), h('dd', {}, gated('admin', h('input', { type: 'checkbox', class: 'switch', checked: x.trusted, 'aria-label': 'Trusted', onchange: async e => { try { await post('/api/workspaces/trust', { path: x.path, trusted: e.target.checked }); toast(e.target.checked ? 'Marked trusted' : 'Trust revoked — Claude Code will ask again'); } catch (err) { fail(err); e.target.checked = !e.target.checked; } } })), h('span', { class: 'small muted' }, ' Whether Claude Code skips the “trust this folder” prompt')),
        h('dt', {}, 'Open'), h('dd', {}, h('code', {}, x.openCommand), ' ', h('button', { class: 'btn sm ghost', onclick: () => copy(x.openCommand), 'aria-label': 'Copy' }, icon('copy'))),
        h('dt', {}, 'Chats'), h('dd', {}, `${x.sessions} sessions · ${bytes(x.historySize)} of history`),
        h('dt', {}, 'Plugins here'), h('dd', {}, x.plugins.length ? x.plugins.map(p => h('span', { class: 'badge accent' }, `${p.id.split('@')[0]} (${p.scope})`)).reduce((a, b) => [a, ' ', b]) : '—'),
        h('dt', {}, 'Project skills'), h('dd', {}, x.skills || '—'),
        h('dt', {}, 'MCP servers'), h('dd', {}, x.mcpServers.length ? x.mcpServers.join(', ') : '—'),
        h('dt', {}, 'Allowed tools'), h('dd', { class: 'mono small' }, x.allowedTools.length ? x.allowedTools.join(', ') : '—')),
      h('div', { class: 'row' }, btn('Install plugin here…', () => { closeOverlays(); location.hash = 'plugins/browse'; toast('Pick a plugin, then choose project or local scope'); }, { cls: 'sm', role: 'operator' })),
      h('div', { class: 'section-title' }, 'Files'), fileTabs, ed,
      h('div', { class: 'row' }, btn('Save file', async () => { try { await post('/api/workspaces/save', { path: x.path, file, content: ed.value }); files[file][1] = ed.value; drawTabs(); toast(`Saved ${files[file][0]}`); } catch (e) { fail(e); } }, { role: 'operator', cls: 'primary sm' }), h('span', { class: 'small faint' }, 'Previous version kept as .bak · JSON is validated before saving')));
  } catch (e) { fill(d.querySelector('.drawer-body'), h('div', { class: 'callout bad' }, e.message)); }
  d.append(h('div', { class: 'drawer-foot' }, btn('View chats', () => { closeOverlays(); location.hash = 'chats'; }), h('span', { class: 'grow' }),
    btn('Remove…', () => deleteWorkspace(w, refresh), { role: 'admin', cls: 'danger', ic: 'trash' })));
}
async function deleteWorkspace(w, refresh, presetMode) {
  let mode = presetMode;
  if (!mode) {
    mode = await new Promise(resolve => {
      const opt = (v, title, desc) => h('label', { class: 'list-item' }, h('input', { type: 'radio', name: 'wsmode', value: v, checked: v === 'forget' }), h('span', {}, h('b', {}, title), h('div', { class: 'small muted' }, desc)));
      const m = modal({ title: `Remove ${w.name}`, body: [h('p', {}, 'The project folder and its files are never deleted by the dashboard.'),
        opt('forget', 'Forget workspace', 'Unregister it from Claude Code (~/.claude.json). History is kept.'),
        opt('history', 'Delete chat history', 'Move its sessions to the dashboard trash. Stays registered.'),
        opt('both', 'Forget and delete history', 'Both of the above.')],
        actions: [h('button', { class: 'btn', onclick: () => { closeOverlays('modal'); resolve(null); } }, 'Cancel'), h('button', { class: 'btn danger', onclick: () => { const v = m.querySelector('input[name=wsmode]:checked').value; closeOverlays('modal'); resolve(v); } }, 'Continue')] });
    });
    if (!mode) return;
  }
  const expect = w.path ? base(w.path) : w.slug;
  const c = await confirmDanger({ title: 'Confirm removal', message: mode === 'forget' ? 'Unregister this workspace.' : 'Session transcripts will move to the trash (restorable).', expect, cta: 'Remove' });
  if (c == null) return;
  try { await post('/api/workspaces/delete', { path: w.path, slug: w.slug, mode, confirm: c }); toast('Done'); closeOverlays(); refresh(); } catch (e) { fail(e); }
}
function newWorkspaceDialog(refresh) {
  const p = h('input', { class: 'input', placeholder: '/home/you/my-project' });
  const name = h('input', { class: 'input', placeholder: 'My Project' });
  const md = h('textarea', { class: 'input', placeholder: '# Project notes for Claude…' });
  md.style.minHeight = '140px';
  modal({ title: 'New workspace', wide: true, body: [
    h('p', {}, 'Creates the folder if needed (inside your home directory), adds CLAUDE.md and .claude/settings.json, and registers it with Claude Code. Existing files are never overwritten.'),
    field('Folder path', p), field('Display name', name), field('CLAUDE.md (optional)', md)],
    actions: [h('button', { class: 'btn', onclick: () => closeOverlays('modal') }, 'Cancel'), h('button', { class: 'btn primary', onclick: async () => {
      try { const r = await post('/api/workspaces/create', { path: p.value.trim(), name: name.value.trim(), claudeMd: md.value || undefined }); toast(r.created ? 'Workspace created' : 'Existing folder registered'); closeOverlays(); refresh(); } catch (e) { fail(e); }
    } }, 'Create')] });
}

/* ============ Security operations UI ============ */
const LEVEL_CLS = { critical: 'bad', high: 'bad', medium: 'warn', low: 'ok', info: '' };
const SEV_CLS = { critical: 'bad', high: 'bad', medium: 'warn', low: 'info', info: '' };
const FW_CLS = { atlas: 'fw-atlas', attack: 'fw-attack', owaspLlm: 'fw-owasp', owasp: 'fw-owasp', nist: 'fw-nist', csf: 'fw-nist', ai600: 'fw-nist', cwe: 'fw-cwe', stride: 'fw-stride' };
const FW_SHORT = { atlas: 'ATLAS', attack: 'ATT&CK', owaspLlm: 'OWASP LLM', owasp: 'OWASP', nist: 'NIST 800-53', csf: 'NIST CSF', ai600: 'NIST AI 600-1', cwe: 'CWE', stride: 'STRIDE' };
const STRIDE_NAMES = { S: 'Spoofing', T: 'Tampering', R: 'Repudiation', I: 'Information disclosure', D: 'Denial of service', E: 'Elevation of privilege' };
const REVIEW_LABEL = { unreviewed: 'Unreviewed', accepted: 'Risk accepted', mitigated: 'Mitigated', 'needs-action': 'Needs action', changed: 'Changed since review' };
const REVIEW_CLS = { unreviewed: '', accepted: 'info', mitigated: 'ok', 'needs-action': 'bad', changed: 'warn' };

function fwTag(t) {
  const label = t.fw === 'cwe' ? `CWE-${t.id}` : t.fw === 'stride' ? `${t.id} · ${STRIDE_NAMES[t.id]}` : t.id;
  const title = `${FW_SHORT[t.fw]}: ${t.fw === 'ai600' ? t.id : `${t.id}${t.name ? ` — ${t.name}` : ''}`}`;
  return t.url ? h('a', { class: `tag ${FW_CLS[t.fw] || ''}`, href: t.url, target: '_blank', rel: 'noopener noreferrer', title }, label) : h('span', { class: `tag ${FW_CLS[t.fw] || ''}`, title }, label);
}
function fwTags(tags, only) { return h('div', { class: 'tags' }, tags.filter(t => !only || only.includes(t.fw)).map(fwTag)); }
function reviewBadge(rv) { const st = rv?.status || 'unreviewed'; return h('span', { class: `badge ${REVIEW_CLS[st]}`, title: rv?.note || '' }, REVIEW_LABEL[st]); }

function gauge(score, level) {
  const max = 120, pct = v => `${Math.min(100, (v / max) * 100)}%`;
  const marker = h('div', { class: 'gauge-marker' }); marker.style.left = pct(score);
  const segs = [['low', 0, 20], ['medium', 20, 50], ['high', 50, 80], ['critical', 80, max]].map(([l, a, b]) => { const s = h('div', { class: `gauge-seg ${l}`, title: `${l}: ${a}${b === max ? '+' : `–${b - 1}`}` }); s.style.width = pct(b - a); return s; });
  return h('div', { class: 'gauge' },
    h('div', { class: 'gauge-head' }, h('div', { class: `gauge-score ${level}` }, String(score)), h('div', {}, h('div', { class: `badge ${LEVEL_CLS[level]} lg` }, `${level} risk`), h('div', { class: 'small muted' }, 'Score out of an open scale · thresholds 20 / 50 / 80'))),
    h('div', { class: 'gauge-track' }, segs, marker),
    h('div', { class: 'gauge-scale small faint' }, h('span', {}, '0'), h('span', {}, 'medium 20'), h('span', {}, 'high 50'), h('span', {}, 'critical 80'), h('span', {}, '120+')));
}

/** Compact block used inside plugin/skill drawers. */
function riskSection(r) {
  if (!r) return null;
  return [h('div', { class: 'section-title' }, 'Security scan'),
    h('div', { class: 'row' }, riskBadge(r.level), h('b', {}, `score ${r.score}`), h('span', { class: 'small muted' }, `${r.files} files · ${r.scripts} scripts${r.hookList?.length ? ` · ${r.hookList.length} hooks` : ''}${r.mcpServers.length ? ` · ${r.mcpServers.length} MCP` : ''}`)),
    h('ul', { class: 'explain small' }, (r.explanation || []).slice(1, 4).map(x => h('li', {}, x))),
    r.id ? btn('Open full security report', () => openRiskItem(r.id), { cls: 'sm primary', ic: 'shield' }) : null];
}

/* ---------- Posture ---------- */
async function securityPosture(body) {
  fill(body, h('div', { class: 'card' }, h('div', { class: 'loading' }, h('span', { class: 'spinner' }), ' Scanning every skill and installed plugin… (first run can take a few seconds)')));
  const p = await api('/api/security/posture');
  const a = p.aggregate;
  const kpi = (k, v, s, cls = '') => h('div', { class: `card stat ${cls}` }, h('div', { class: 'k' }, k), h('div', { class: 'v' }, v), h('div', { class: 's' }, s));
  const bar = (n, max, cls) => { const b = h('div', { class: `minibar-fill ${cls || ''}` }); b.style.width = `${max ? Math.max(3, (n / max) * 100) : 0}%`; return h('div', { class: 'minibar' }, b); };
  const maxL = Math.max(...Object.values(a.levels), 1);
  const maxLlm = Math.max(...a.allOwaspLlm.map(x => x.items), 1);
  const maxAtlas = Math.max(...a.atlas.map(x => x.items), 1);
  const goFindings = q => { state.findingsFilter = q; navigate('security', 'findings'); };
  fill(body,
    h('div', { class: 'toolbar' }, h('span', { class: 'small muted' }, `${p.total} items · ${a.files.toLocaleString()} files scanned · ${ago(p.scannedAt)}`), h('span', { class: 'grow' }),
      btn('Contain critical & high…', () => containDialog(p.items), { ic: 'shield', cls: 'sm danger', role: 'admin' }),
      btn('Deep report (PDF)', deepReportDialog, { ic: 'download', cls: 'sm primary' }),
      btn('Rescan everything', async () => { fill(body, loading()); await api('/api/security/posture?refresh=1').catch(fail); securityPosture(body); }, { ic: 'refresh', cls: 'sm' })),
    h('div', { class: 'stats' },
      kpi('Critical', a.levels.critical, 'score ≥ 80', 'lvl-critical'), kpi('High', a.levels.high, 'score 50–79', 'lvl-high'),
      kpi('Medium', a.levels.medium, 'score 20–49', 'lvl-medium'), kpi('Low', a.levels.low, 'score < 20', 'lvl-low'),
      kpi('Reviewed', `${a.reviewed}/${p.total}`, `${a.needsAction} need action · ${a.changed} changed since review`)),
    h('div', { class: 'grid-2' },
      h('div', { class: 'card card-pad' }, h('h3', {}, 'Risk distribution'),
        h('div', { class: 'bars' }, ['critical', 'high', 'medium', 'low'].map(l => h('button', { class: 'bar-row', type: 'button', onclick: () => goFindings({ level: l }) }, h('span', { class: 'bar-label' }, l), bar(a.levels[l], maxL, l), h('span', { class: 'bar-n' }, a.levels[l]))))),
      h('div', { class: 'card card-pad' }, h('h3', {}, 'Threat model across all items (STRIDE)'),
        h('div', { class: 'stride-grid' }, Object.entries(STRIDE_NAMES).map(([k, n]) => h('div', { class: 'stride-cell' }, h('div', { class: 'stride-k' }, k), h('div', { class: 'small' }, n), h('div', { class: 'stride-n' }, a.stride[k] || 0)))),
        h('div', { class: 'list small' }, a.threats.slice(0, 6).map(t => h('div', { class: 'list-item' }, h('span', { class: 'tag fw-stride' }, t.stride), h('span', { class: 'grow' }, t.title), h('span', { class: 'muted' }, `${t.items} items`), t.high ? h('span', { class: 'badge bad' }, `${t.high} high`) : null))))),
    h('div', { class: 'grid-2' },
      h('div', { class: 'card card-pad' }, h('h3', {}, 'OWASP Top 10 for LLM Applications (2025)'),
        h('div', { class: 'bars' }, a.allOwaspLlm.map(x => h('button', { class: 'bar-row', type: 'button', onclick: () => goFindings({ owaspLlm: x.id }), title: `${x.id} ${x.name}` }, h('span', { class: 'bar-label' }, h('b', {}, x.id), ` ${x.name}`), bar(x.items, maxLlm), h('span', { class: 'bar-n' }, x.items))))),
      h('div', { class: 'card card-pad' }, h('h3', {}, 'MITRE ATLAS techniques observed'),
        a.atlas.length ? h('div', { class: 'bars' }, a.atlas.slice(0, 10).map(x => h('button', { class: 'bar-row', type: 'button', onclick: () => goFindings({ atlas: x.id }), title: x.name }, h('span', { class: 'bar-label' }, h('b', {}, x.id), ` ${x.name}`), bar(x.items, maxAtlas), h('span', { class: 'bar-n' }, x.items)))) : h('div', { class: 'empty' }, 'None observed.'))),
    h('div', { class: 'card card-pad' }, h('h3', {}, 'Most common findings'), h('div', { class: 'small muted' }, '“In executable code” counts items where the strongest match is in hooks, scripts or config, not docs, tests or quoted text.'),
      table([
        { label: 'Finding', render: r => h('b', {}, r.title) },
        { label: 'Severity', render: r => h('span', { class: `badge ${SEV_CLS[r.severity]}` }, r.severity) },
        { label: 'Items', num: true, render: r => r.items },
        { label: 'In executable code', num: true, render: r => r.executable },
      ], a.rules.slice(0, 12), { onRow: r => goFindings({ rule: r.id }) })),
    h('div', { class: 'grid-2' },
      h('div', { class: 'card card-pad' }, h('h3', {}, `Automatic execution: ${a.hooks.length} item(s) register hooks`),
        a.hooks.length ? h('div', { class: 'list small' }, a.hooks.slice(0, 12).map(x => h('div', { class: 'list-item clickable', onclick: () => openRiskItem(x.id) }, h('b', {}, x.name), h('span', { class: 'muted grow' }, x.events.join(', ')), h('span', { class: 'badge' }, `${x.count}`)))) : h('div', { class: 'empty' }, 'No hooks.')),
      h('div', { class: 'card card-pad' }, h('h3', {}, `Data leaves the machine: ${a.remoteMcp.length} remote MCP endpoint(s)`),
        a.remoteMcp.length ? h('div', { class: 'list small' }, a.remoteMcp.slice(0, 14).map(x => h('div', { class: 'list-item clickable', onclick: () => openRiskItem(x.id) }, h('span', { class: `dot ${x.tls ? 'ok' : 'bad'}`, title: x.tls ? 'TLS' : 'no TLS' }), h('b', {}, x.server), h('span', { class: 'mono muted grow ellipsis' }, x.url), h('span', { class: 'faint' }, x.plugin.split('@')[0])))) : h('div', { class: 'empty' }, 'No remote MCP servers.'))));
}

/** Deep security report: posture, every item ranked, a detailed section per item and the scoring method, as one PDF. */
function deepReportDialog() {
  const detail = h('select', { class: 'input' }, h('option', { value: 'risky' }, 'Medium, high and critical items'), h('option', { value: 'all' }, 'Every item'));
  const files = h('input', { type: 'checkbox' });
  const fresh = h('input', { type: 'checkbox' });
  modal({ title: 'Deep security report (PDF)', body: [
    h('p', {}, 'One PDF with an executive summary, fleet posture (STRIDE, OWASP LLM Top 10, MITRE ATLAS, hooks, remote MCP endpoints), every item ranked by risk, a full report per item (score breakdown, findings with file:line evidence, threat model, framework mappings) and the scoring method.'),
    field('Detailed sections for', detail),
    h('label', { class: 'list-item check-row' }, files, h('span', { class: 'grow' }, h('b', {}, 'Include file inventories'), h('div', { class: 'small muted' }, 'Lists every file of each detailed item. Makes the report much longer.'))),
    h('label', { class: 'list-item check-row' }, fresh, h('span', { class: 'grow' }, h('b', {}, 'Rescan first'), h('div', { class: 'small muted' }, 'Otherwise scans from the last 10 minutes are reused.')))],
  actions: [h('button', { class: 'btn', type: 'button', onclick: () => closeOverlays('modal') }, 'Cancel'), h('button', { class: 'btn primary', type: 'button', onclick: () => {
    download(`/api/security/fleet-report?detail=${detail.value}&files=${files.checked ? 1 : 0}${fresh.checked ? '&refresh=1' : ''}`);
    toast('Preparing the report: the download starts when it is ready'); closeOverlays('modal');
  } }, 'Download PDF')] });
}

/* ---------- Findings table ---------- */
async function securityFindings(body) {
  fill(body, h('div', { class: 'card' }, h('div', { class: 'loading' }, h('span', { class: 'spinner' }), ' Scanning…')));
  const p = await api('/api/security/posture');
  const f = { q: '', level: '', kind: '', review: '', rule: '', owaspLlm: '', atlas: '', ...(state.findingsFilter || {}) };
  state.findingsFilter = null;
  const holder = h('div', { class: 'card' });
  const count = h('span', { class: 'small muted right' });
  const sel = (key, label, opts) => h('select', { class: 'input', 'aria-label': label, onchange: e => { f[key] = e.target.value; draw(); } }, h('option', { value: '' }, label), opts.map(([v, l]) => h('option', { value: v, selected: f[key] === v }, l)));
  const ruleOpts = p.aggregate.rules.map(r => [r.id, r.title]);
  fill(body, h('div', { class: 'toolbar' },
    h('input', { class: 'input', placeholder: 'Search items…', value: f.q, oninput: e => { f.q = e.target.value.toLowerCase(); draw(); } }),
    sel('level', 'Any risk', ['critical', 'high', 'medium', 'low'].map(l => [l, `${l} (${p.aggregate.levels[l]})`])),
    sel('kind', 'Plugins & skills', [['plugin', 'Plugins'], ['skill', 'Skills']]),
    sel('review', 'Any review status', Object.entries(REVIEW_LABEL)),
    sel('rule', 'Any finding', ruleOpts),
    sel('owaspLlm', 'Any OWASP LLM', p.aggregate.allOwaspLlm.map(x => [x.id, `${x.id} ${x.name}`])),
    count), holder);
  function draw() {
    const rows = p.items.filter(r => (!f.q || r.name.toLowerCase().includes(f.q)) && (!f.level || r.level === f.level) && (!f.kind || r.kind === f.kind) &&
      (!f.review || r.review.status === f.review) && (!f.rule || (r.rules || []).includes(f.rule)) &&
      (!f.owaspLlm || r.owaspLlm.includes(f.owaspLlm)) && (!f.atlas || r.atlas.includes(f.atlas)));
    count.textContent = `${rows.length} of ${p.total}`;
    fill(holder, table([
      { label: 'Item', cls: 'item-cell', render: r => titled(r.name, r.top.join(' · ') || 'No notable findings') },
      { label: 'Kind', render: r => [h('span', { class: 'badge' }, r.kind), ' ', r.scope === 'account' ? h('span', { class: 'badge origin-account' }, 'account') : scopeBadge(r.scope, r.projectPath), r.origin && !['installed', 'local'].includes(r.origin) ? [' ', originBadge(r.origin)] : null, r.active === false ? [' ', h('span', { class: 'badge', title: 'Claude Code does not load it' }, 'not loaded')] : null] },
      { label: 'Score', num: true, render: r => h('b', {}, r.score) },
      { label: 'Risk', render: r => riskBadge(r.level) },
      { label: 'Threats', render: r => r.threatsHigh ? h('span', { class: 'badge bad' }, `${r.threatsHigh} high`) : h('span', { class: 'faint' }, '—') },
      { label: 'Surface', render: r => h('span', { class: 'small muted nowrap' }, [`${r.files} files`, r.hooks && `${r.hooks} hook${r.hooks === 1 ? '' : 's'}`, r.remoteMcp && `${r.remoteMcp} remote MCP`].filter(Boolean).join(' · ')) },
      { label: 'Review', render: r => reviewBadge(r.review) },
    ], rows, { onRow: r => openRiskItem(r.id, () => navigate('security', 'findings', true)), empty: 'No items match these filters.' }));
  }
  draw();
}

/* ---------- Item report drawer ---------- */
async function openRiskItem(id, onChange) {
  const d = drawer({ title: 'Security report', sub: 'Scanning…', body: loading(), wide: true });
  let data;
  try { data = await api(`/api/security/item?id=${id}`); } catch (e) { fill(d.querySelector('.drawer-body'), h('div', { class: 'callout bad' }, e.message)); return; }
  const { item, report: r } = data;
  let review = data.review;
  d.querySelector('.drawer-head h2').textContent = item.name;
  d.querySelector('.drawer-head .sub').textContent = `${item.kind} · ${item.scope}${item.marketplace ? ` · ${item.marketplace}` : ''}${item.origin ? ` · ${ORIGIN_LABEL[item.origin] || item.origin}` : ''}${item.active === false ? ' · not loaded' : ''} · ${r.path}`;
  const body = d.querySelector('.drawer-body');
  let tab = 'summary';
  const T = [['summary', 'Summary'], ['respond', 'Respond'], ['score', 'How the score works'], ['findings', `Findings (${r.rules.length})`], ['threats', `Threat model (${r.threats.filter(t => t.applicable).length})`], ['frameworks', 'Frameworks'], ['files', `Files (${r.files})`], ['review', 'Review']];
  const tabBar = h('div');
  const pane = h('div');
  const show = k => { tab = k; fill(tabBar, tabs(T, tab, show)); fill(pane, VIEWS[k]()); body.scrollTop = 0; };

  const ctxBadge = c => h('span', { class: `badge ctx-${c}`, title: r.contexts[c]?.desc }, r.contexts[c]?.label || c);
  const VIEWS = {
    summary: () => [
      gauge(r.score, r.level),
      h('div', { class: 'section-title' }, 'Why this rating'),
      h('ul', { class: 'explain' }, r.explanation.map(x => h('li', {}, x))),
      h('div', { class: 'section-title' }, 'What this can do'),
      h('div', { class: 'cap-grid' },
        h('div', { class: 'cap' }, h('div', { class: 'cap-n' }, r.files), h('div', { class: 'small muted' }, 'files inspected')),
        h('div', { class: 'cap' }, h('div', { class: 'cap-n' }, r.scripts), h('div', { class: 'small muted' }, 'executable scripts')),
        h('div', { class: 'cap' }, h('div', { class: 'cap-n' }, r.hookList.length), h('div', { class: 'small muted' }, 'hooks (auto-run)')),
        h('div', { class: 'cap' }, h('div', { class: 'cap-n' }, r.mcpServers.length), h('div', { class: 'small muted' }, 'MCP servers')),
        h('div', { class: 'cap' }, h('div', { class: 'cap-n' }, r.network ? 'yes' : 'no'), h('div', { class: 'small muted' }, 'network in code')),
        h('div', { class: 'cap' }, h('div', { class: 'cap-n' }, r.bashTool ? 'yes' : 'no'), h('div', { class: 'small muted' }, 'Bash pre-approved'))),
      r.hookList.length ? [h('div', { class: 'section-title' }, 'Hooks: run automatically on these events'), table([
        { label: 'Event', render: x => h('b', {}, x.event) }, { label: 'Matcher', render: x => h('span', { class: 'mono small' }, x.matcher) },
        { label: 'Runs', render: x => h('code', { class: 'small wrap' }, x.command) }], r.hookList)] : null,
      r.mcpServers.length ? [h('div', { class: 'section-title' }, 'MCP servers'), table([
        { label: 'Server', render: x => h('b', {}, x.name) }, { label: 'Transport', render: x => h('span', { class: `badge ${x.remote ? 'warn' : ''}` }, x.remote ? 'remote' : 'local process') },
        { label: 'Target', render: x => h('code', { class: 'small wrap' }, x.target) }, { label: 'TLS', render: x => x.tls == null ? '—' : h('span', { class: `badge ${x.tls ? 'ok' : 'bad'}` }, x.tls ? 'https' : 'plain http') }], r.mcpServers)] : null,
      h('div', { class: 'section-title' }, 'Provenance'),
      h('dl', { class: 'kv' },
        h('dt', {}, 'Source'), h('dd', {}, item.marketplace || item.source || 'Local / unknown'),
        item.version ? [h('dt', {}, 'Version'), h('dd', { class: 'mono' }, item.version)] : null,
        item.commit ? [h('dt', {}, 'Commit'), h('dd', { class: 'mono' }, item.commit)] : null,
        h('dt', {}, 'Scanned'), h('dd', {}, `${new Date(r.scannedAt).toLocaleString()} · method v${r.methodVersion}`),
        h('dt', {}, 'Review'), h('dd', {}, reviewBadge(review), review.by ? h('span', { class: 'small muted' }, ` by ${review.by} ${ago(review.at)}`) : null)),
    ],

    respond: () => { const box = h('div', {}, loading()); respondPanel(box, id, () => { onChange?.(); }); return box; },

    score: () => [
      h('div', { class: 'callout' }, h('b', {}, 'Method. '), 'Score = capability points (what the package can do) + finding points. Each finding type counts once, by its strongest occurrence: rule weight × context multiplier. A pattern quoted inside a string or comment in code is multiplied by ', h('b', {}, r.mentionMultiplier), ' because security tools often quote the patterns they detect. The same discount applies to Markdown lines that describe attacks (detection lists, examples introduced by “e.g.”, “flag”, “malicious”…). Any critical behaviour in executable code sets a floor of “high”.'),
      table([
        { label: 'Factor', render: b => [h('div', { class: 'cell-title' }, b.factor), h('div', { class: 'cell-sub' }, b.why)] },
        { label: 'Evidence', render: b => [h('code', { class: 'small wrap' }, b.evidence), b.context ? h('div', { class: 'row small' }, ctxBadge(b.context), b.mention ? h('span', { class: 'badge', title: b.described ? 'In Markdown that describes or lists attacks (detection docs, labelled examples)' : 'Inside a string or comment' }, b.described ? 'described' : 'quoted') : null, b.others ? h('span', { class: 'faint' }, `+${b.others} more, not counted`) : null) : h('div', { class: 'small faint' }, 'capability')] },
        { label: 'Base', num: true, render: b => b.base },
        { label: '× Context', num: true, render: b => b.mult },
        { label: 'Points', num: true, render: b => h('b', {}, b.points) },
      ], r.breakdown),
      h('div', { class: 'score-total' }, h('span', {}, 'Total'), h('b', {}, r.score), riskBadge(r.level), r.floorApplied ? h('span', { class: 'badge warn' }, 'severity floor applied') : null),
      h('div', { class: 'section-title' }, 'Context multipliers'),
      table([
        { label: 'Context', render: c => ctxBadge(c[0]) }, { label: 'Meaning', render: c => h('span', { class: 'small' }, c[1].desc) },
        { label: 'Multiplier', num: true, render: c => c[1].mult }, { label: 'Files here', num: true, render: c => r.contextSummary[c[0]] || 0 }], Object.entries(r.contexts)),
      h('div', { class: 'section-title' }, 'Rating thresholds'),
      h('p', { class: 'small muted' }, 'low < 20 · medium 20–49 · high 50–79 · critical ≥ 80'),
    ],

    findings: () => r.rules.length ? r.rules.map(f => h('div', { class: `card finding-card sev-${f.severity}` },
      h('div', { class: 'row' }, h('span', { class: `badge ${SEV_CLS[f.severity]}` }, f.severity), h('h3', { class: 'grow finding-title' }, f.title), h('span', { class: 'small muted' }, `${f.total} match${f.total === 1 ? '' : 'es'}`), h('b', {}, `${f.points} pts`)),
      f.mentionsOnly && f.severity !== 'info' ? h('div', { class: 'callout warn small' }, 'Only seen in docs, tests or quoted text: likely a false positive. Verify before acting.') : null,
      h('p', { class: 'small' }, h('b', {}, 'Why it matters: '), f.why),
      h('p', { class: 'small' }, h('b', {}, 'Fix: '), f.fix),
      fwTags(f.tags),
      h('details', { open: f.total <= 3 },
        h('summary', { class: 'small' }, `Occurrences (${f.total}) · by context: ${Object.entries(f.byContext).map(([c, n]) => `${n} ${r.contexts[c].label.toLowerCase()}`).join(', ')}`),
        table([
          { label: 'Location', render: o => h('code', { class: 'small' }, `${o.file}${o.line ? `:${o.line}` : ''}`) },
          { label: 'Context', render: o => [ctxBadge(o.context), o.mention ? [' ', h('span', { class: 'badge', title: o.described ? 'In Markdown that describes or lists attacks' : 'Inside a string or comment' }, o.described ? 'described' : 'quoted')] : null] },
          { label: 'Line', render: o => h('code', { class: 'small wrap excerpt' }, o.excerpt) },
          { label: 'Pts', num: true, render: o => o === f.counted || (o.file === f.counted.file && o.line === f.counted.line) ? h('b', { title: 'Counted' }, o.points) : h('span', { class: 'faint', title: 'Evidence only, not counted' }, o.points) },
        ], f.occurrences)),
    )) : h('div', { class: 'empty' }, h('strong', {}, 'No risky patterns found.'), 'Capabilities may still contribute to the score.'),

    threats: () => {
      const ap = r.threats.filter(t => t.applicable);
      const cell = (l, i) => { const c = ap.filter(t => t.likelihood === l && t.impact === i); return h('div', { class: `hm-cell hm-${({ LL: 1, LM: 2, ML: 2, LH: 3, HL: 3, MM: 4, MH: 6, HM: 6, HH: 9 })[l + i]}` }, c.map(t => h('span', { class: 'hm-id', title: t.title }, t.id))); };
      return [
        h('p', { class: 'small muted' }, 'STRIDE threats derived from what this package contains and can reach. Risk = likelihood × impact. Trust boundaries: Claude Code ↔ package code (runs as you) · package ↔ your files & secrets · package ↔ the internet / MCP endpoints.'),
        h('div', { class: 'tm-top' },
          h('div', { class: 'heatmap' },
            h('div', { class: 'hm-ylab small muted' }, 'Impact ↑'),
            h('div', { class: 'hm-grid' }, ['H', 'M', 'L'].map(i => ['L', 'M', 'H'].map(l => cell(l, i)))),
            h('div', { class: 'hm-xlab small muted' }, 'Likelihood →')),
          h('div', { class: 'boundary' },
            h('div', { class: 'bnd-box' }, h('b', {}, 'Claude Code'), h('div', { class: 'small muted' }, 'model + permission prompts')),
            h('div', { class: 'bnd-arrow' }, '↓ loads'),
            h('div', { class: 'bnd-box zone' }, h('b', {}, item.name.split('@')[0]), h('div', { class: 'small muted' }, [`${r.contextSummary.instruction || 0} instruction`, `${r.hookList.length} hooks`, `${r.scripts} scripts`].join(' · '))),
            h('div', { class: 'bnd-split' },
              h('div', { class: 'bnd-box' }, h('b', {}, 'Your files & secrets'), h('div', { class: 'small muted' }, r.rules.some(x => ['cred-files', 'ssh-keys', 'hardcoded-secret'].includes(x.id)) ? 'credential access found' : 'no credential access found')),
              h('div', { class: 'bnd-box' }, h('b', {}, 'Internet / MCP'), h('div', { class: 'small muted' }, `${r.mcpServers.filter(m => m.remote).length} remote endpoint(s)${r.network ? ' · network calls' : ''}`))))),
        table([
          { label: 'ID', render: t => h('b', { class: 'nowrap' }, t.id) },
          { label: 'STRIDE', render: t => h('span', { class: 'tag fw-stride', title: STRIDE_NAMES[t.stride] }, t.stride) },
          { label: 'Threat', render: t => [h('div', { class: 'cell-title' }, t.title), h('div', { class: 'small muted' }, t.applicable ? t.scenario : 'Not applicable: no supporting capability or evidence found.')] },
          { label: 'L × I', render: t => t.applicable ? h('span', { class: 'mono nowrap' }, `${t.likelihood} × ${t.impact}`) : '—' },
          { label: 'Risk', render: t => t.applicable ? h('span', { class: `badge ${LEVEL_CLS[t.risk]}` }, t.risk) : h('span', { class: 'faint' }, 'n/a') },
        ], r.threats, { onRow: t => t.applicable && modal({ title: `${t.id} · ${t.title}`, wide: true, body: [
          h('p', {}, t.scenario),
          h('div', { class: 'row' }, h('span', { class: 'tag fw-stride' }, `${t.stride} · ${STRIDE_NAMES[t.stride]}`), h('span', { class: 'badge' }, `Likelihood ${t.likelihood}`), h('span', { class: 'badge' }, `Impact ${t.impact}`), h('span', { class: `badge ${LEVEL_CLS[t.risk]}` }, `${t.risk} risk`)),
          h('div', { class: 'section-title' }, 'Evidence'), h('ul', { class: 'small' }, t.evidence.map(e => h('li', {}, h('code', { class: 'wrap' }, e)))),
          h('div', { class: 'section-title' }, 'Mitigations'), h('ul', { class: 'small' }, t.mitigations.map(m => h('li', {}, m))),
          h('div', { class: 'section-title' }, 'Mapped to'), fwTags(t.tags)],
          actions: h('button', { class: 'btn', onclick: () => closeOverlays('modal') }, 'Close') }) }),
      ];
    },

    frameworks: () => [
      h('p', { class: 'small muted' }, 'Every framework item linked to this package, and the findings or threats that triggered it. Click a tag to open the official reference.'),
      Object.entries(r.frameworks.grouped).map(([fw, list]) => h('div', { class: 'fw-block' },
        h('div', { class: 'section-title' }, r.frameworks.labels[fw]),
        table([
          { label: 'ID', render: t => fwTag(t) },
          { label: 'Name', render: t => h('span', { class: 'small' }, t.fw === 'ai600' ? t.id : t.name) },
          { label: 'Triggered by', render: t => h('span', { class: 'small muted' }, t.sources.join(' · ')) },
        ], list))),
    ],

    files: () => {
      let q = '', ctx = '';
      const holder = h('div');
      const draw = () => fill(holder, table([
        { label: 'File', render: x => h('code', { class: 'small wrap' }, x.path) },
        { label: 'Context', render: x => ctxBadge(x.context) },
        { label: 'Type', render: x => h('span', { class: 'small muted' }, x.ext) },
        { label: 'Size', num: true, render: x => bytes(x.size) },
        { label: 'Flags', render: x => [x.executable ? h('span', { class: 'badge' }, 'exec') : null, x.worldWritable ? h('span', { class: 'badge bad' }, 'o+w') : null] },
        { label: 'Matches', num: true, render: x => x.findings || h('span', { class: 'faint' }, '0') },
        { label: 'Pts', num: true, render: x => x.points ? h('b', {}, x.points) : h('span', { class: 'faint' }, '0') },
      ], r.inventory.filter(x => (!q || x.path.toLowerCase().includes(q)) && (!ctx || x.context === ctx)), { empty: 'No files match.' }));
      draw();
      return [
        h('div', { class: 'cap-grid' }, Object.entries(r.contextSummary).filter(([, n]) => n).map(([c, n]) => h('button', { class: 'cap clickable', type: 'button', onclick: () => { ctx = ctx === c ? '' : c; draw(); }, title: r.contexts[c].desc }, h('div', { class: 'cap-n' }, n), ctxBadge(c)))),
        h('p', { class: 'small muted' }, `By type: ${Object.entries(r.extSummary).sort((a, b) => b[1] - a[1]).map(([e, n]) => `${e} ${n}`).join(' · ')}. Click a context to filter. “Pts” is the sum of all matches in the file (evidence); the score counts each finding type once.`),
        h('div', { class: 'toolbar' }, h('input', { class: 'input', placeholder: 'Filter files…', oninput: e => { q = e.target.value.toLowerCase(); draw(); } })),
        holder];
    },

    review: () => {
      const status = h('select', { class: 'input' }, ['unreviewed', 'accepted', 'mitigated', 'needs-action'].map(s => h('option', { value: s, selected: (review.stale ? 'unreviewed' : review.status) === s }, REVIEW_LABEL[s])));
      const note = h('textarea', { class: 'input note', placeholder: 'Rationale, compensating controls, ticket link…' }, review.note || '');
      return [
        review.stale ? h('div', { class: 'callout warn' }, `The score changed since this was reviewed (${review.score} → ${r.score}). Please review again.`) : null,
        h('p', { class: 'small muted' }, 'Record a decision for this package. A review is automatically flagged “changed” when the score or scan method changes.'),
        field('Decision', status, 'Accepted: risk understood and tolerated · Mitigated: compensating controls in place · Needs action: must be fixed, disabled or removed'),
        field('Notes', note),
        h('div', { class: 'row' },
          btn('Save review', async () => { try { review = await post('/api/security/review', { id, status: status.value, note: note.value }); toast('Review saved'); onChange?.(); show('review'); } catch (e) { fail(e); } }, { role: 'operator', cls: 'primary' }),
          review.by ? h('span', { class: 'small muted' }, `Last: ${REVIEW_LABEL[review.status]} by ${review.by} ${ago(review.at)} at score ${review.score}`) : null),
        h('div', { class: 'section-title' }, 'Respond & export'),
        h('div', { class: 'row' },
          btn('Contain, remove or remediate…', () => show('respond'), { cls: 'primary', ic: 'shield' }),
          btn('Download report (PDF)', () => download(`/api/security/report?id=${id}&format=pdf`), { ic: 'download' }),
          btn('Markdown', () => download(`/api/security/report?id=${id}`)),
          btn('JSON', () => download(`/api/security/report?id=${id}&format=json`))),
      ];
    },
  };
  fill(body, tabBar, pane);
  show('summary');
  d.append(h('div', { class: 'drawer-foot' },
    btn('Respond', () => show('respond'), { ic: 'shield', cls: 'primary' }),
    btn('Rescan', async () => { closeOverlays(); await api(`/api/security/item?id=${id}&refresh=1`).catch(fail); openRiskItem(id, onChange); }, { ic: 'refresh' }),
    btn('Download PDF', () => download(`/api/security/report?id=${id}&format=pdf`), { ic: 'download' }),
    btn('Markdown', () => download(`/api/security/report?id=${id}`)),
    h('span', { class: 'grow' }), reviewBadge(review)));
}

/* ---------- Respond: contain, remove, fix, harden (XDR) ---------- */
const XDR_GROUPS = [['contain', 'Contain', 'Stop it running without deleting anything.'], ['remove', 'Remove', 'Take it off this machine, the way its source requires.'], ['fix', 'Fix the files', 'Change the item’s own files (only for skills you own).'], ['harden', 'Harden Claude Code (all projects)', 'Machine-wide settings that blunt this finding for every plugin and skill.'], ['manual', 'Needs a person', 'What cannot be fixed automatically, with where to look.']];
async function respondPanel(box, id, onDone) {
  let p;
  try { p = await api(`/api/xdr/plan?id=${id}`); } catch (e) { return fill(box, h('div', { class: 'callout bad' }, e.message)); }
  const picked = new Set();
  const mark = h('input', { type: 'checkbox', checked: true });
  const go = h('button', { class: 'btn primary', type: 'button', disabled: true }, 'Apply selected');
  const results = h('div');
  const actRow = a => {
    const cb = a.manual ? h('span', { class: `badge ${SEV_CLS[a.severity] || ''}` }, a.severity) : h('input', { type: 'checkbox', class: 'rowcheck', disabled: !a.applicable || !can(a.role), 'aria-label': a.title, onchange: e => { e.target.checked ? picked.add(a.id) : picked.delete(a.id); go.disabled = !picked.size; } });
    return h('div', { class: `xdr-act${a.manual ? ' manual' : ''}${!a.manual && !a.applicable ? ' na' : ''}` }, cb,
      h('div', {}, h('div', { class: 't' }, a.title, a.mentionsOnly ? h('span', { class: 'badge', title: 'Only in docs, tests or quoted text' }, ' likely false positive') : null),
        a.detail ? h('div', { class: 'd' }, a.detail) : null, a.where ? h('div', { class: 'd' }, 'Look at ', h('code', {}, a.where)) : null,
        !a.manual && !a.applicable ? h('div', { class: 'd' }, h('b', {}, 'Not available: '), a.reason) : null),
      a.manual ? null : h('span', { class: `badge ${a.role === 'admin' ? 'accent' : 'info'}`, title: `Requires ${a.role}` }, a.role));
  };
  go.onclick = async () => {
    const acts = p.actions.filter(a => picked.has(a.id));
    const need = acts.find(a => a.confirm);
    let confirmText;
    if (need) { confirmText = await confirmDanger({ title: `Apply ${acts.length} action${acts.length === 1 ? '' : 's'} to ${p.item.name}?`, message: acts.map(a => a.title).join(' · '), expect: need.confirm, cta: 'Apply' }); if (confirmText == null) return; }
    go.disabled = true;
    try {
      const out = await post('/api/xdr/apply', { id, actions: [...picked], confirm: confirmText, markMitigated: mark.checked });
      for (const r of out.results) if (r.job) trackJob({ id: r.job.id, title: r.job.title, status: r.job.status });
      fill(results, h('div', { class: 'card card-pad result-list' }, h('h3', {}, 'Result'),
        h('div', { class: 'list' }, out.results.map(r => h('div', { class: 'list-item' }, h('span', { class: `dot ${r.ok ? 'ok' : 'bad'}` }), h('span', { class: 'grow' }, h('b', {}, r.title), h('div', { class: 'small muted' }, r.ok ? r.summary : r.error))))),
        out.removed ? h('p', { class: 'small' }, 'The item was removed. ', h('span', { class: 'muted' }, 'Undo it from Security → Responses.')) :
          out.scoreAfter != null ? h('p', { class: 'small' }, `Score ${out.scoreBefore} → `, h('b', {}, out.scoreAfter), ` (${out.levelAfter}). Harden and contain actions do not change the package itself, so its score may stay the same.`) : null,
        h('div', { class: 'row' }, btn('Undo this response', async () => { try { await post('/api/xdr/undo', { rid: out.rid }); toast('Undone'); onDone?.(); respondPanel(box, id, onDone); } catch (e) { fail(e); } }, { cls: 'sm', role: 'admin' }))));
      onDone?.();
      if (out.removed) toast('Removed');
    } catch (e) { fail(e); go.disabled = false; }
  };
  fill(box,
    h('div', { class: 'callout' }, h('b', {}, 'Where it comes from: '), p.origin?.label || '—', p.origin?.how ? h('div', { class: 'small muted' }, p.origin.how) : null),
    XDR_GROUPS.map(([g, title, desc]) => { const list = p.actions.filter(a => a.group === g); return list.length ? h('div', { class: 'xdr-group' }, h('h3', {}, title), h('div', { class: 'small muted' }, desc), list.map(actRow)) : null; }),
    h('div', { class: 'xdr-bar' }, go, h('label', { class: 'row small' }, mark, 'Mark the review “mitigated” after fixes'), h('span', { class: 'grow' }), h('span', { class: 'small muted' }, 'Everything is backed up or moved to the trash, and recorded with an undo.')),
    results,
    p.history.length ? [h('div', { class: 'section-title' }, 'Previous responses'), h('div', { class: 'list small' }, p.history.map(x => h('div', { class: 'list-item' }, h('span', { class: 'grow' }, h('b', {}, x.results.map(r => r.title).join(', ')), h('div', { class: 'muted' }, `${x.by} · ${ago(x.at)}${x.undoneAt ? ` · undone ${ago(x.undoneAt)}` : ''}`)))))] : null);
}

/** Bulk containment from the posture page: disable every critical/high item at once. */
async function containDialog(items) {
  const risky = items.filter(i => ['critical', 'high'].includes(i.level) && i.active !== false);
  if (!risky.length) return toast('No enabled critical or high item to contain');
  const c = await confirmDanger({ title: `Contain ${risky.length} critical/high item${risky.length === 1 ? '' : 's'}?`, message: 'Disables each one (skills via skillOverrides, plugins via the CLI or settings, account plugins by declining them on this machine). Nothing is deleted; every change is recorded with an undo.', expect: `contain ${risky.length} items`, cta: 'Contain',
    extra: h('div', { class: 'bulk-preview' }, risky.map(i => h('div', { class: 'row small' }, riskBadge(i.level), h('b', {}, i.name), originBadge(i.origin)))) });
  if (c == null) return;
  try {
    const res = await post('/api/xdr/contain', { ids: risky.map(i => i.id), confirm: c });
    const ok = res.filter(x => x.ok).length, skipped = res.filter(x => x.skipped).length, bad = res.filter(x => x.error || x.ok === false).length;
    toast(`${ok} contained${skipped ? `, ${skipped} skipped` : ''}${bad ? `, ${bad} failed` : ''}`, !!bad);
    navigate('security', 'responses');
  } catch (e) { fail(e); }
}

async function ssoSettings(body) {
  const again = () => navigate('security', 'sso', true);
  const c = await api('/api/security/sso');
  const provider = h('select', { class: 'input' }, Object.entries(c.presets).map(([k, v]) => h('option', { value: k, selected: c.provider === k }, v.label)));
  const issuer = h('input', { class: 'input mono', value: c.issuer, placeholder: 'https://accounts.google.com' });
  const label = h('input', { class: 'input', value: c.label, placeholder: 'Sign in with CPGT SSO' });
  const clientId = h('input', { class: 'input mono', value: c.clientId, autocomplete: 'off' });
  const secret = h('input', { class: 'input mono', type: 'password', autocomplete: 'new-password', placeholder: c.hasSecret ? '•••••• stored (leave blank to keep)' : 'optional for public clients (PKCE)' });
  const redirect = h('input', { class: 'input mono', value: c.redirectUri || `${location.origin}/api/auth/sso/callback` });
  const domains = h('input', { class: 'input', value: c.allowedDomains.join(', '), placeholder: 'clearpointgt.in' });
  const auto = h('select', { class: 'input' }, [['', 'Off: only accounts on the access list'], ['viewer', 'Add new users from allowed domains as viewer'], ['operator', 'Add new users from allowed domains as operator']].map(([v, l]) => h('option', { value: v, selected: c.autoProvisionRole === v }, l)));
  const enabled = h('input', { type: 'checkbox', class: 'switch', checked: c.enabled, 'aria-label': 'Enable SSO' });
  const requireSso = h('input', { type: 'checkbox', class: 'switch', checked: c.requireSso, 'aria-label': 'Require SSO' });
  provider.onchange = () => { const pr = c.presets[provider.value]; if (pr.issuer && (!issuer.value || Object.values(c.presets).some(x => x.issuer === issuer.value))) issuer.value = pr.issuer; };
  const out = h('div');
  const payload = () => ({ provider: provider.value, issuer: issuer.value.trim(), label: label.value.trim(), clientId: clientId.value.trim(), clientSecret: secret.value, redirectUri: redirect.value.trim(), allowedDomains: domains.value, autoProvisionRole: auto.value, enabled: enabled.checked, requireSso: requireSso.checked });
  fill(body,
    h('div', { class: 'card card-pad' }, h('h3', {}, 'Single sign-on (OpenID Connect)'),
      h('p', { class: 'small muted' }, 'Let people sign in with your company identity provider (Google Workspace, Microsoft Entra ID, Okta, Auth0, Keycloak…). The dashboard uses the authorization-code flow with PKCE and verifies the ID token’s signature, issuer, audience, expiry and nonce. Signed-in users still need to be on the access list (Accounts & roles), unless you auto-add users from your domains.'),
      h('ol', { class: 'small' }, h('li', {}, 'In your identity provider, create a Web/OIDC application.'), h('li', {}, 'Add this redirect URI: ', h('code', {}, redirect.value)), h('li', {}, 'Copy its client ID (and secret, if it has one) here, set the issuer, Save, then Test.'))),
    h('div', { class: 'card card-pad' },
      h('div', { class: 'grid-2' }, field('Provider', provider), field('Button label', label, 'Shown on the sign-in page.')),
      field('Issuer URL', issuer, 'Google: https://accounts.google.com · Microsoft: https://login.microsoftonline.com/<tenant-id>/v2.0 · Okta: https://<domain>.okta.com'),
      h('div', { class: 'grid-2' }, field('Client ID', clientId), field('Client secret', secret)),
      field('Redirect URI', redirect, 'Must match the one registered with the provider exactly.'),
      h('div', { class: 'grid-2' }, field('Allowed email domains', domains, 'Comma-separated. Empty = any domain (access list still applies).'), field('New users', auto)),
      h('div', { class: 'list' },
        h('div', { class: 'list-item' }, h('span', { class: 'grow' }, h('b', {}, 'Enable single sign-on'), h('div', { class: 'small muted' }, 'Shows the SSO button on the sign-in page.')), enabled),
        h('div', { class: 'list-item' }, h('span', { class: 'grow' }, h('b', {}, 'Require single sign-on'), h('div', { class: 'small muted' }, 'Hides and refuses “Sign in with Claude”. Make sure SSO works first (sign in with it once).')), requireSso)),
      h('div', { class: 'row' },
        btn('Save', async () => { try { await post('/api/security/sso', payload()); toast('SSO settings saved'); again(); } catch (e) { fail(e); } }, { cls: 'primary', role: 'admin' }),
        btn('Test connection', async () => { fill(out, loading()); try { const t = await post('/api/security/sso/test'); fill(out, h('div', { class: 'callout' }, h('b', {}, 'Provider reachable. '), `Issuer ${t.issuer} · ${t.keys} signing key(s) · PKCE ${t.pkce ? 'supported' : 'not advertised'} · redirect ${t.redirectUri}`)); } catch (e) { fill(out, h('div', { class: 'callout bad' }, e.message)); } }, { role: 'admin' })),
      out));
}

/* ---------- Security ---------- */
PAGES.security = async (root, sub = 'posture') => {
  if (sub === 'risk') sub = 'findings';
  const items = [['posture', 'Posture'], ['findings', 'Findings'], ['responses', 'Responses'], ['audit', 'Audit log'], ['trash', 'Trash'], ['policy', 'Policy']];
  if (can('admin')) items.splice(3, 0, ['users', 'Accounts & roles'], ['sso', 'Single sign-on']);
  root.append(pageHead('Security', 'Who can do what, what’s risky, what happened, and what can be restored.'), tabs(items, sub, k => navigate('security', k)));
  const body = h('div', {}, loading()); root.append(body);
  const again = () => navigate('security', sub, true);

  if (sub === 'users') {
    const users = await api('/api/security/users');

    fill(body,
      h('div', { class: 'card card-pad' }, h('h3', {}, 'Who can sign in'),
        h('p', { class: 'small muted' }, 'People sign in with the Claude account Claude Code uses on this machine, or with single sign-on if it is set up. Add their email here and pick a role; the same list applies to both.'),
        h('dl', { class: 'kv' }, h('dt', {}, h('span', { class: 'badge' }, 'viewer')), h('dd', {}, 'Browse everything, export chats, run security scans.'),
          h('dt', {}, h('span', { class: 'badge info' }, 'operator')), h('dd', {}, 'Also install, update, enable/disable, repair, create and edit; import chats; restore from trash.'),
          h('dt', {}, h('span', { class: 'badge accent' }, 'admin')), h('dd', {}, 'Also uninstall, delete, remove marketplaces, forget workspaces, change trust, purge trash, manage accounts and policy.'))),
      h('div', { class: 'toolbar' }, h('span', { class: 'grow' }), btn('Add Claude account', () => {
        const n = h('input', { class: 'input', type: 'email', placeholder: 'name@example.com', autocomplete: 'off' });
        const r = h('select', { class: 'input' }, ['viewer', 'operator', 'admin'].map(x => h('option', { value: x }, x)));
        modal({ title: 'Add Claude account', body: [field('Claude account email', n, 'The email they use to sign in to claude.ai / Claude Code.'), field('Role', r)],
          actions: [h('button', { class: 'btn', onclick: () => closeOverlays('modal') }, 'Cancel'), h('button', { class: 'btn primary', onclick: async () => { try { await post('/api/security/users', { email: n.value.trim(), role: r.value }); toast('Account added'); closeOverlays('modal'); again(); } catch (e) { fail(e); } } }, 'Add')] });
      }, { role: 'admin', cls: 'primary', ic: 'plus' })),
      h('div', { class: 'card' }, table([
        { label: 'Claude account', render: u => [h('div', { class: 'cell-title' }, u.email, u.email === state.me.user ? h('span', { class: 'faint' }, ' (you)') : ''), h('div', { class: 'cell-sub' }, `Added ${ago(u.addedAt)}${u.addedBy ? ` by ${u.addedBy}` : ''}`)] },
        { label: 'Role', render: u => h('select', { class: 'input', disabled: u.email === state.me.user, 'aria-label': `Role for ${u.email}`, onchange: async e => { try { await post('/api/security/users/update', { email: u.email, role: e.target.value }); toast('Role updated'); } catch (err) { fail(err); again(); } } }, ['viewer', 'operator', 'admin'].map(x => h('option', { value: x, selected: x === u.role }, x))) },
        { label: 'Last sign-in', render: u => h('span', { class: 'muted nowrap' }, u.lastSignIn ? `${ago(u.lastSignIn)}${u.lastMethod === 'sso' ? ' · SSO' : ''}` : 'never') },
        { label: '', cls: 'actions-cell', render: u => u.email === state.me.user ? null : btn('Remove', async () => { const c = await confirmDanger({ title: `Remove ${u.email}?`, message: 'They are signed out immediately and can no longer sign in.', expect: u.email, cta: 'Remove' }); if (c == null) return; try { await post('/api/security/users/delete', { email: u.email, confirm: c }); again(); } catch (e) { fail(e); } }, { cls: 'sm danger', role: 'admin' }) },
      ], users)));
  }

  if (sub === 'policy') {
    const pol = await api('/api/security/policy');
    const row = (k, label, desc) => h('div', { class: 'list-item' }, h('span', { class: 'grow' }, h('b', {}, label), h('div', { class: 'small muted' }, desc)),
      gated('admin', h('input', { type: 'checkbox', class: 'switch', checked: !!pol[k], 'aria-label': label, onchange: async e => { try { state.me.policy = await post('/api/security/policy', { [k]: e.target.checked }); toast('Policy saved'); } catch (err) { fail(err); e.target.checked = !e.target.checked; } } })));
    fill(body, h('div', { class: 'card card-pad' }, h('div', { class: 'list' },
      row('requireConfirmForDestructive', 'Typed confirmation for destructive actions', 'Uninstall, delete and remove ask you to type the item’s name.'),
      row('blockHighRiskInstalls', 'Block high-risk skill installs', 'Skills whose scan rates “high” or “critical” are refused unless an admin overrides.'),
      row('allowProjectFolderCreate', 'Allow creating workspace folders', 'Operators can create new project folders under your home directory.'),
      row('restrictToOrg', 'Restrict to my Claude organization', 'Only Claude accounts in the same organization as an admin can sign in.'))),
      h('div', { class: 'callout' }, 'Always on: sign-in is with Claude (re-checked every minute) or your SSO provider (Security → Single sign-on); the server listens on 127.0.0.1 only; every write needs a signed-in session plus a CSRF header; deletes go to trash; config files are backed up to ~/.claude-manager/backups before every change.'));
  }

  if (sub === 'sso') await ssoSettings(body);

  if (sub === 'responses') {
    const hist = await api('/api/xdr/history');
    fill(body, h('div', { class: 'callout' }, 'Every contain, remove, fix and harden action, who ran it and what changed. Undo reverses a whole response (restores files and settings, re-enables, un-declines). A CLI uninstall cannot be undone automatically: reinstall the plugin instead.'),
      h('div', { class: 'card' }, table([
        { label: 'When', render: x => h('span', { class: 'nowrap', title: x.at }, ago(x.at)) },
        { label: 'Item', render: x => titled(x.item.name, x.item.kind) },
        { label: 'Actions', render: x => h('div', { class: 'small' }, x.results.map(r => h('div', {}, h('span', { class: `dot ${r.ok ? 'ok' : 'bad'}` }), ' ', h('b', {}, r.title), ': ', r.ok ? r.summary : r.error))) },
        { label: 'By', render: x => h('span', { class: 'small' }, x.by) },
        { label: '', cls: 'actions-cell', render: x => x.undoneAt ? h('span', { class: 'badge' }, `undone ${ago(x.undoneAt)}`) : btn('Undo', async () => { try { const u = await post('/api/xdr/undo', { rid: x.rid }); const bad = u.undo.filter(z => !z.ok); toast(bad.length ? `Partly undone: ${bad.map(z => z.error).join('; ')}` : 'Undone', !!bad.length); again(); } catch (e) { fail(e); } }, { cls: 'sm', role: 'admin' }) },
      ], hist, { empty: 'No responses yet. Open an item in Findings and use Respond.' })));
  }

  if (sub === 'posture') await securityPosture(body);
  if (sub === 'findings') await securityFindings(body);

  if (sub === 'audit') {
    const log = await api('/api/security/audit');
    fill(body, h('div', { class: 'card' }, table([
      { label: 'When', render: a => h('span', { class: 'nowrap', title: a.ts }, ago(a.ts)) },
      { label: 'User', render: a => [h('b', {}, a.user), a.role ? h('span', { class: 'faint small' }, ` ${a.role}`) : null] },
      { label: 'Action', render: a => h('span', { class: 'mono small' }, a.action) },
      { label: 'Target', render: a => h('span', { class: 'small' }, a.target) },
      { label: 'Result', render: a => h('span', { class: `badge ${['ok', 'succeeded'].includes(a.result) ? 'ok' : 'bad'}` }, a.result) },
    ], log, { onRow: a => a.detail && modal({ title: a.action, body: h('pre', { class: 'log' }, a.detail), actions: h('button', { class: 'btn', onclick: () => closeOverlays('modal') }, 'Close') }), empty: 'No actions recorded yet.' })));
  }

  if (sub === 'trash') {
    const items = await api('/api/trash');
    fill(body, h('div', { class: 'callout' }, 'Deleted skills, chats and histories land here. Restore puts them back exactly where they were.'), h('div', { class: 'card' }, table([
      { label: 'Item', render: t => titled(t.label, t.original) },
      { label: 'Kind', render: t => h('span', { class: 'badge' }, t.kind) },
      { label: 'Deleted', render: t => h('span', { class: 'muted nowrap' }, ago(t.trashedAt)) },
      { label: '', cls: 'actions-cell', render: t => [btn('Restore', async () => { try { await post('/api/trash/restore', { id: t.id }); toast('Restored'); again(); } catch (e) { fail(e); } }, { cls: 'sm', role: 'operator' }), ' ',
        btn('Delete forever', async () => { const c = await confirmDanger({ title: 'Permanently delete?', message: 'This cannot be undone.', expect: 'purge', cta: 'Delete forever' }); if (c == null) return; try { await post('/api/trash/purge', { id: t.id, confirm: c }); again(); } catch (e) { fail(e); } }, { cls: 'sm danger', role: 'admin' })] },
    ], items, { empty: 'Trash is empty.' })));
  }
};

/* ============ shell, routing, login ============ */
function navigate(route, sub, force) {
  const hash = sub ? `${route}/${sub}` : route;
  if (force || location.hash.slice(1) === hash) renderPage(); else location.hash = hash;
}
function parseHash() { const [route, sub] = (location.hash.slice(1) || 'overview').split('/'); return { route: PAGES[route] ? route : 'overview', sub }; }

async function renderPage() {
  const { route, sub } = parseHash();
  state.route = route;
  document.querySelectorAll('.nav a').forEach(a => a.classList.toggle('active', a.dataset.route === route));
  const main = $('.main');
  if (!main) return;
  const page = h('div', { class: 'page' });
  fill(main, page);
  main.scrollTop = 0;
  try { await PAGES[route](page, sub); }
  catch (e) { page.append(h('div', { class: 'callout bad' }, e.message)); }
}

function setTheme(t) { if (t) document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme; localStorage.setItem('ccm-theme', t || ''); }
setTheme(localStorage.getItem('ccm-theme') || '');

/* ---------- Sign in with Claude ---------- */
const CLAUDE_MARK = () => {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg'); svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('width', '18'); svg.setAttribute('height', '18'); svg.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < 8; i++) { const l = document.createElementNS(ns, 'line'); const a = i * Math.PI / 4; l.setAttribute('x1', 12 + Math.cos(a) * 3); l.setAttribute('y1', 12 + Math.sin(a) * 3); l.setAttribute('x2', 12 + Math.cos(a) * 10); l.setAttribute('y2', 12 + Math.sin(a) * 10); l.setAttribute('stroke', 'currentColor'); l.setAttribute('stroke-width', '2.4'); l.setAttribute('stroke-linecap', 'round'); svg.append(l); }
  return svg;
};
let loginPoll = null;
async function renderLogin() {
  clearInterval(loginPoll);
  const status = h('div', { class: 'signin-status' }, loading());
  const err = h('div', { class: 'callout bad hidden', role: 'alert' });
  const ssoBox = h('div', { class: 'signin-status' });
  const card = h('div', { class: 'card signin' },
    h('div', { class: 'signin-cpgt' }, extLink(CPGT.url, ...cpgtLogo(168)), h('div', { class: 'signin-brand' }, h('img', { src: '/favicon.svg', width: '34', height: '34', alt: '' }))),
    h('h1', {}, 'Claude Code Manager'),
    h('p', { class: 'muted' }, 'Manage plugins, skills, marketplaces, chats and workspaces from one place.'),
    err, ssoBox, status,
    h('p', { class: 'signin-fine' }, 'Sign in with your Claude account (the dashboard reads which Claude account Claude Code is signed in to on this machine) or with your organization’s single sign-on. It never sees your password.'),
    h('p', { class: 'tm-note' }, `A ${CPGT.name} (${CPGT.short}) product · `, extLink(CPGT.url, 'clearpointgt.in'), h('br'), CPGT.tm));
  fill($('#app'), h('div', { class: 'login' }, card));
  const ssoErr = new URLSearchParams(location.search).get('sso_error');
  if (ssoErr) { err.textContent = ssoErr; err.classList.remove('hidden'); history.replaceState(null, '', location.pathname + location.hash); }
  const sso = await api('/api/auth/sso/status').catch(() => ({ enabled: false }));
  if (sso.enabled) fill(ssoBox, h('a', { class: 'btn primary sso-btn', href: '/api/auth/sso/start' }, icon('shield'), sso.label || 'Sign in with SSO'), sso.requireSso ? null : h('div', { class: 'or-sep' }, 'or'));
  if (sso.requireSso) { fill(status); return; }

  const draw = async () => {
    let st;
    try { st = await api('/api/auth/claude/status'); } catch (e) { fill(status, h('div', { class: 'callout bad' }, e.message)); return; }
    if (!st.loggedIn) {
      fill(status,
        h('div', { class: 'callout warn' }, h('b', {}, 'Claude Code isn’t signed in on this machine.'), h('div', {}, 'Sign in once in a terminal; this page continues automatically.')),
        h('div', { class: 'cmd' }, h('code', {}, 'claude auth login'), h('button', { class: 'btn sm ghost', type: 'button', onclick: () => copy('claude auth login'), 'aria-label': 'Copy command' }, icon('copy'))),
        h('p', { class: 'small muted' }, 'Your organization uses SSO? Run ', h('code', {}, 'claude auth login --sso'), '.'),
        h('div', { class: 'row signin-wait' }, h('span', { class: 'spinner' }), h('span', { class: 'small muted' }, 'Waiting for Claude sign-in…')));
      if (!loginPoll) loginPoll = setInterval(async () => { const s2 = await api('/api/auth/claude/status').catch(() => null); if (s2?.loggedIn) { clearInterval(loginPoll); loginPoll = null; draw(); } }, 3000);
      return;
    }
    const go = h('button', { class: 'btn primary claude-btn', type: 'button', onclick: async () => {
      go.disabled = true; err.classList.add('hidden');
      try { await post('/api/auth/claude'); state.me = await api('/api/me'); render(); }
      catch (x) { err.textContent = x.message; err.classList.remove('hidden'); go.disabled = false; }
    } }, CLAUDE_MARK(), 'Sign in with Claude');
    fill(status,
      h('div', { class: 'account' }, h('div', { class: 'avatar', 'aria-hidden': 'true' }, (st.email || '?')[0].toUpperCase()),
        h('div', { class: 'grow' }, h('div', { class: 'cell-title' }, st.email), h('div', { class: 'small muted' }, [st.orgName, st.plan && `${st.plan[0].toUpperCase()}${st.plan.slice(1)} plan`].filter(Boolean).join(' · '))),
        st.allowed ? h('span', { class: 'badge ok' }, 'allowed') : h('span', { class: 'badge bad' }, 'not on list')),
      st.bootstrap ? h('div', { class: 'callout' }, 'First sign-in: this Claude account becomes the dashboard admin.') : null,
      !st.allowed ? h('div', { class: 'callout bad' }, 'This Claude account isn’t on the dashboard’s access list. Ask an admin to add it, or switch accounts with ', h('code', {}, 'claude auth login'), '.') : null,
      go,
      h('p', { class: 'small muted center' }, 'Not you? Switch accounts with ', h('code', {}, 'claude auth login'), '.'));
    if (!st.allowed) go.disabled = true;
    go.focus();
  };
  draw();
}

function render() {
  if (!state.me?.user) { closeOverlays(); renderJobs(); return renderLogin(); }
  const nav = h('nav', { class: 'nav', 'aria-label': 'Main' }, h('div', { class: 'nav-label' }, 'Manage'), NAV.map(([r, label, ic]) => h('a', { href: `#${r}`, 'data-route': r }, icon(ic), label)));
  const roleCls = { admin: 'accent', operator: 'info', viewer: '' }[state.me.role];
  fill($('#app'), h('div', { class: 'shell' },
    h('aside', { class: 'side' },
      h('div', { class: 'brand' }, h('img', { src: '/favicon.svg', alt: '' }), h('div', {}, 'Claude Code', h('small', {}, 'Manager'))),
      nav,
      h('div', { class: 'side-foot' },
        h('div', { class: 'me' }, h('div', { class: 'avatar sm', 'aria-hidden': 'true' }, state.me.user[0].toUpperCase()), h('div', { class: 'grow me-text' }, h('div', { class: 'me-email', title: state.me.user }, state.me.user), h('div', { class: 'me-sub' }, h('span', { class: `badge ${roleCls}` }, state.me.role), h('span', { class: 'small muted' }, state.me.method === 'sso' ? `SSO · ${state.me.provider || ''}` : state.me.plan ? `Claude ${state.me.plan}` : 'Claude')))),
        h('div', { class: 'row' },
          h('button', { class: 'btn sm ghost', onclick: () => { download('/api/design-system'); toast('Downloading design system v1.0 (HTML)'); }, title: 'Download the design system v1.0 as one HTML file' }, icon('download'), 'Design system'),
          h('button', { class: 'btn sm ghost', onclick: () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'), 'aria-label': 'Toggle theme' }, icon('sun'), 'Theme'),
          h('button', { class: 'btn sm ghost', onclick: async () => { await post('/api/logout').catch(() => {}); state.me = null; render(); } }, icon('out'), 'Sign out')),
        h('a', { class: 'cpgt-foot', href: CPGT.url, target: '_blank', rel: 'noopener noreferrer', title: CPGT.tm }, h('img', { src: '/brand/cpgt-mark.png', alt: '' }), h('span', {}, h('b', {}, CPGT.name), 'clearpointgt.in')))),
    h('main', { class: 'main' })));
  renderPage();
  renderJobs();
}

window.addEventListener('hashchange', () => { closeOverlays(); renderPage(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') { if ($('.modal')) closeOverlays('modal'); else closeOverlays(); } });
(async () => { try { state.me = await api('/api/me'); } catch { state.me = null; } render(); })();
