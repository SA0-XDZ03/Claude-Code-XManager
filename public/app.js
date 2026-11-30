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
const riskBadge = lvl => h('span', { class: `badge ${lvl === 'high' ? 'bad' : lvl === 'medium' ? 'warn' : 'ok'}` }, `${lvl} risk`);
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
function drawer({ title, sub, body, foot }) {
  closeOverlays();
  const bd = h('div', { class: 'backdrop', onclick: () => closeOverlays() });
  const d = h('aside', { class: 'drawer', role: 'dialog', 'aria-label': title },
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
function table(cols, rows, { onRow, empty = 'Nothing here yet.' } = {}) {
  if (!rows.length) return h('div', { class: 'empty' }, h('strong', {}, empty));
  return h('div', { class: 'table-wrap' }, h('table', { class: 't' },
    h('thead', {}, h('tr', {}, cols.map(c => h('th', { class: c.num ? 'num' : '' }, c.label)))),
    h('tbody', {}, rows.map(r => h('tr', { class: onRow ? 'click' : '', onclick: onRow ? e => { if (!e.target.closest('button,input,a,select')) onRow(r); } : null },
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
      stat('security', 'In trash', o.trash, 'Restorable deletions', 'shield')),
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
    btn('Refresh', async () => { await api('/api/plugins?refresh=1').catch(fail); refresh(); }, { ic: 'refresh' }),
  ]), tabs([['installed', 'Installed'], ['browse', 'Browse marketplaces']], sub, k => navigate('plugins', k)));
  const body = h('div', {}, loading()); root.append(body);

  if (sub === 'browse') return browsePlugins(body);

  const list = await api('/api/plugins');
  let q = '', scopeF = '', stateF = '';
  const search = h('input', { class: 'input', placeholder: 'Filter installed plugins…', oninput: e => { q = e.target.value.toLowerCase(); draw(); } });
  const scopeSel = h('select', { class: 'input', onchange: e => { scopeF = e.target.value; draw(); } }, h('option', { value: '' }, 'All scopes'), ['user', 'project', 'local'].map(s => h('option', { value: s }, s)));
  const stateSel = h('select', { class: 'input', onchange: e => { stateF = e.target.value; draw(); } }, h('option', { value: '' }, 'Enabled & disabled'), h('option', { value: 'on' }, 'Enabled'), h('option', { value: 'off' }, 'Disabled'));
  const holder = h('div', { class: 'card' });
  fill(body, h('div', { class: 'toolbar' }, search, scopeSel, stateSel, h('span', { class: 'muted small right' }, `${list.length} installs`)), holder);
  function draw() {
    const rows = list.filter(p => (!q || p.id.toLowerCase().includes(q)) && (!scopeF || p.scope === scopeF) && (!stateF || (stateF === 'on') === !!p.enabled));
    fill(holder, table([
      { label: 'Plugin', render: p => titled(p.name, p.marketplace) },
      { label: 'Version', render: p => h('span', { class: 'mono small' }, (p.version || '').slice(0, 18)) },
      { label: 'Scope', render: p => scopeBadge(p.scope, p.projectPath) },
      { label: 'MCP', render: p => p.mcpServers ? h('span', { class: 'badge info' }, `${Object.keys(p.mcpServers).length} server${Object.keys(p.mcpServers).length > 1 ? 's' : ''}`) : h('span', { class: 'faint' }, '—') },
      { label: 'Updated', render: p => h('span', { class: 'nowrap muted' }, ago(p.lastUpdated)) },
      { label: 'Enabled', render: p => gated('operator', h('input', { type: 'checkbox', class: 'switch', checked: !!p.enabled, 'aria-label': `Enable ${p.id}`, onchange: async e => { try { trackJob(await post(e.target.checked ? '/api/plugins/enable' : '/api/plugins/disable', { id: p.id, scope: p.scope, projectPath: p.projectPath }), refresh); } catch (err) { fail(err); e.target.checked = !e.target.checked; } } })) },
      { label: '', cls: 'actions-cell', render: p => [btn('Update', () => pluginAction('update', p, refresh), { cls: 'sm', role: 'operator' }), ' ', btn('Details', () => openPlugin(p, refresh), { cls: 'sm' })] },
    ], rows, { onRow: p => openPlugin(p, refresh), empty: 'No plugins match.' }));
  }
  draw();
};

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

function riskSection(r) {
  if (!r) return null;
  return [h('div', { class: 'section-title' }, 'Security scan'),
    h('div', { class: 'row' }, riskBadge(r.level), h('span', { class: 'small muted' }, `score ${r.score} · ${r.files} files · ${r.scripts} scripts${r.hooks ? ' · registers hooks' : ''}${r.mcpServers.length ? ` · ${r.mcpServers.length} MCP server(s)` : ''}${r.bashTool ? ' · Bash tool' : ''}`)),
    r.findings.length ? h('div', { class: 'list' }, h('div', {}, r.findings.map(f => h('div', { class: 'finding' }, h('b', {}, f.msg), f.file ? h('code', {}, `${f.file}${f.line ? `:${f.line}` : ''}${f.excerpt ? ` — ${f.excerpt}` : ''}`) : null)))) : h('p', { class: 'small muted' }, 'No risky patterns found.'),
    h('p', { class: 'small faint' }, 'Heuristic scan: it flags things worth reading, it cannot prove a package is safe.')];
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
  root.append(pageHead('Skills', 'Your own skills (user & project scope) plus read-only skills bundled in plugins.', [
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
    h('select', { class: 'input', onchange: e => { scopeF = e.target.value; draw(); } }, [['mine', 'User + project'], ['user', 'User'], ['project', 'Project'], ['plugin', 'From plugins'], ['all', 'Everything']].map(([v, l]) => h('option', { value: v }, l))),
    h('label', { class: 'row small' }, h('input', { type: 'checkbox', onchange: e => { onlyProblems = e.target.checked; draw(); } }), 'Needs repair'), count), holder);
  function draw() {
    const rows = all.filter(s => (scopeF === 'all' || (scopeF === 'mine' ? s.scope !== 'plugin' : s.scope === scopeF)) && (!q || s.name.includes(q) || s.description.toLowerCase().includes(q) || (s.plugin || '').includes(q)) && (!onlyProblems || s.problems.length));
    count.textContent = `${rows.length} skills`;
    fill(holder, table([
      { label: 'Skill', render: s => titled(s.name, s.description) },
      { label: 'Scope', render: s => s.scope === 'plugin' ? h('span', { class: 'badge', title: s.plugin }, `plugin · ${s.plugin.split('@')[0]}`) : scopeBadge(s.scope, s.projectPath) },
      { label: 'Health', render: s => s.problems.length ? h('span', { class: 'badge warn', title: s.problems.join('\n') }, `${s.problems.length} issue${s.problems.length > 1 ? 's' : ''}`) : h('span', { class: 'badge ok' }, 'ok') },
      { label: 'Source', render: s => s.isGit ? h('span', { class: 'badge info' }, 'git') : s.source ? h('span', { class: 'badge info', title: s.source.source }, 'tracked') : h('span', { class: 'faint' }, 'local') },
      { label: 'Enabled', render: s => gated('operator', h('input', { type: 'checkbox', class: 'switch', checked: s.enabled, 'aria-label': `Enable ${s.key}`, onchange: async e => { try { await post('/api/skills/toggle', { key: s.key, enabled: e.target.checked }); s.enabled = e.target.checked; toast(`${s.key} ${s.enabled ? 'enabled' : 'disabled'} — applies to new sessions`); } catch (err) { fail(err); e.target.checked = !e.target.checked; } } })) },
    ], rows, { onRow: s => openSkill(s, refresh), empty: onlyProblems ? 'No skills need repair.' : 'No skills match.' }));
  }
  draw();
};

async function openSkill(s, refresh) {
  const qs = s.scope === 'plugin' ? `scope=plugin&path=${encodeURIComponent(s.path)}` : `scope=${s.scope}&name=${encodeURIComponent(s.name)}&projectPath=${encodeURIComponent(s.projectPath || '')}`;
  const d = drawer({ title: s.name, sub: s.path, body: loading() });
  const ref = { scope: s.scope, projectPath: s.projectPath, name: s.name };
  try {
    const x = await api(`/api/skills/one?${qs}`);
    const ro = x.readOnly || !can('operator');
    const editor = h('textarea', { class: 'input', spellcheck: 'false', readonly: ro, 'aria-label': 'SKILL.md' }, x.content);
    const riskBox = h('div');
    fill(d.querySelector('.drawer-body'), 
      x.problems.length ? h('div', { class: 'callout warn' }, h('b', {}, 'Problems: '), x.problems.join(' · '), x.readOnly ? '' : ' — Repair can fix these.') : null,
      x.readOnly ? h('div', { class: 'callout' }, `Bundled with plugin ${s.plugin}. Manage it from the Plugins page; you can still disable it here.`) : null,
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
      x.readOnly ? null : btn('Update', async () => { try { const r = await post('/api/skills/update', ref); toast(r.mode === 'git' ? (r.output.trim() || 'Up to date') : 'Reinstalled from source'); refresh(); } catch (e) { fail(e); } }, { role: 'operator', ic: 'refresh', title: 'git pull, or reinstall from recorded source' }),
      h('span', { class: 'grow' }),
      x.readOnly ? null : btn('Delete', async () => {
        const c = await confirmDanger({ title: `Delete skill ${s.name}?`, message: 'The folder moves to the dashboard trash; you can restore it from Security → Trash.', expect: s.name });
        if (c == null) return;
        try { await post('/api/skills/delete', { ...ref, confirm: c }); toast('Moved to trash'); closeOverlays(); refresh(); } catch (e) { fail(e); }
      }, { role: 'admin', cls: 'danger', ic: 'trash' }));
    d.append(foot);
  } catch (e) { fill(d.querySelector('.drawer-body'), h('div', { class: 'callout bad' }, e.message)); }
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

/* ---------- Security ---------- */
PAGES.security = async (root, sub = can('admin') ? 'users' : 'risk') => {
  const items = [['risk', 'Risk scan'], ['audit', 'Audit log'], ['trash', 'Trash'], ['policy', 'Policy']];
  if (can('admin')) items.unshift(['users', 'Accounts & roles']);
  root.append(pageHead('Security', 'Who can do what, what’s risky, what happened, and what can be restored.'), tabs(items, sub, k => navigate('security', k)));
  const body = h('div', {}, loading()); root.append(body);
  const again = () => navigate('security', sub, true);

  if (sub === 'users') {
    const users = await api('/api/security/users');

    fill(body,
      h('div', { class: 'card card-pad' }, h('h3', {}, 'Who can sign in'),
        h('p', { class: 'small muted' }, 'Access is Claude-only: people sign in with the Claude account Claude Code uses on this machine. Add their Claude account email here and pick a role.'),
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
        { label: 'Last sign-in', render: u => h('span', { class: 'muted nowrap' }, u.lastSignIn ? ago(u.lastSignIn) : 'never') },
        { label: '', cls: 'actions-cell', render: u => u.email === state.me.user ? null : btn('Remove', async () => { const c = await confirmDanger({ title: `Remove ${u.email}?`, message: 'They are signed out immediately and can no longer sign in.', expect: u.email, cta: 'Remove' }); if (c == null) return; try { await post('/api/security/users/delete', { email: u.email, confirm: c }); again(); } catch (e) { fail(e); } }, { cls: 'sm danger', role: 'admin' }) },
      ], users)));
  }

  if (sub === 'policy') {
    const pol = await api('/api/security/policy');
    const row = (k, label, desc) => h('div', { class: 'list-item' }, h('span', { class: 'grow' }, h('b', {}, label), h('div', { class: 'small muted' }, desc)),
      gated('admin', h('input', { type: 'checkbox', class: 'switch', checked: !!pol[k], 'aria-label': label, onchange: async e => { try { state.me.policy = await post('/api/security/policy', { [k]: e.target.checked }); toast('Policy saved'); } catch (err) { fail(err); e.target.checked = !e.target.checked; } } })));
    fill(body, h('div', { class: 'card card-pad' }, h('div', { class: 'list' },
      row('requireConfirmForDestructive', 'Typed confirmation for destructive actions', 'Uninstall, delete and remove ask you to type the item’s name.'),
      row('blockHighRiskInstalls', 'Block high-risk skill installs', 'Skills whose scan scores “high” are refused unless an admin overrides.'),
      row('allowProjectFolderCreate', 'Allow creating workspace folders', 'Operators can create new project folders under your home directory.'),
      row('restrictToOrg', 'Restrict to my Claude organization', 'Only Claude accounts in the same organization as an admin can sign in.'))),
      h('div', { class: 'callout' }, 'Always on: sign-in is Claude-only and re-checked every minute; the server listens on 127.0.0.1 only; every write needs a signed-in session plus a CSRF header; deletes go to trash; config files are backed up to ~/.claude-manager/backups before every change.'));
  }

  if (sub === 'risk') {
    fill(body, h('div', { class: 'card' }, h('div', { class: 'loading' }, h('span', { class: 'spinner' }), ' Scanning every user skill, project skill and installed plugin…')));
    const rows = await api('/api/security/risk');
    let lvl = '';
    const holder = h('div', { class: 'card' });
    const counts = l => rows.filter(r => r.level === l).length;
    fill(body, h('div', { class: 'toolbar' }, h('select', { class: 'input', onchange: e => { lvl = e.target.value; draw(); } }, h('option', { value: '' }, `All (${rows.length})`), ['high', 'medium', 'low'].map(l => h('option', { value: l }, `${l} (${counts(l)})`))), h('span', { class: 'small muted right' }, 'Heuristic static scan, not a guarantee.')), holder);
    function draw() {
      fill(holder, table([
        { label: 'Item', render: r => titled(r.name, [...new Set(r.findings.map(f => f.msg))].slice(0, 3).join(' · ')) },
        { label: 'Kind', render: r => h('span', { class: 'badge' }, r.kind) },
        { label: 'Scope', render: r => scopeBadge(r.scope, r.projectPath) },
        { label: 'Risk', render: r => riskBadge(r.level) },
        { label: 'Score', num: true, render: r => r.score },
        { label: 'Signals', render: r => h('span', { class: 'small muted' }, [r.hooks && 'hooks', r.mcpServers.length && `${r.mcpServers.length} MCP`, r.scripts && `${r.scripts} scripts`, r.bashTool && 'Bash'].filter(Boolean).join(' · ') || '—') },
      ], rows.filter(r => !lvl || r.level === lvl), { onRow: r => drawer({ title: r.name, sub: `${r.kind} · ${r.scope}`, body: riskSection(r) }) }));
    }
    draw();
  }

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
  const card = h('div', { class: 'card signin' },
    h('div', { class: 'signin-brand' }, h('img', { src: '/favicon.svg', width: '40', height: '40', alt: '' })),
    h('h1', {}, 'Claude Code Manager'),
    h('p', { class: 'muted' }, 'Manage plugins, skills, marketplaces, chats and workspaces from one place.'),
    err, status,
    h('p', { class: 'signin-fine' }, 'Single sign-on with your Claude account. The dashboard reads which Claude account Claude Code is signed in to on this machine. It never sees your password or tokens.'));
  fill($('#app'), h('div', { class: 'login' }, card));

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
        h('div', { class: 'me' }, h('div', { class: 'avatar sm', 'aria-hidden': 'true' }, state.me.user[0].toUpperCase()), h('div', { class: 'grow me-text' }, h('div', { class: 'me-email', title: state.me.user }, state.me.user), h('div', { class: 'me-sub' }, h('span', { class: `badge ${roleCls}` }, state.me.role), h('span', { class: 'small muted' }, state.me.plan ? `Claude ${state.me.plan}` : 'Claude')))),
        h('div', { class: 'row' },
          h('button', { class: 'btn sm ghost', onclick: () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'), 'aria-label': 'Toggle theme' }, icon('sun'), 'Theme'),
          h('button', { class: 'btn sm ghost', onclick: async () => { await post('/api/logout').catch(() => {}); state.me = null; render(); } }, icon('out'), 'Sign out')))),
    h('main', { class: 'main' })));
  renderPage();
  renderJobs();
}

window.addEventListener('hashchange', () => { closeOverlays(); renderPage(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') { if ($('.modal')) closeOverlays('modal'); else closeOverlays(); } });
(async () => { try { state.me = await api('/api/me'); } catch { state.me = null; } render(); })();
