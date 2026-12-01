/**
 * Response & remediation (the "XDR" part of the security page).
 *
 * For one scanned item, plan() lists what can be done, grouped like an EDR/XDR console:
 *   contain  – disable it (plugin: CLI / settings / decline on this machine; skill: skillOverrides)
 *   remove   – remove it the way its origin requires (see origins.js), restorable from the trash where possible
 *   fix      – change the item's own files (only for skills you own): drop world-writable bits, remove Bash
 *              pre-approval from SKILL.md
 *   harden   – machine-wide Claude Code settings that blunt a finding for every item: deny reading credential
 *              stores, block "bypass permissions" mode, protect Claude Code's own settings files
 *   manual   – what is left, with the fix and the file:line to look at
 * apply() runs the chosen actions, records each with an undo recipe in responses.json, audit-logs it, re-scans the
 * item and (optionally) marks the review "mitigated". undo() reverses a recorded response.
 */
const fsp = require('fs').promises;
const path = require('path');
const crypto = require('crypto');
const P = require('./paths');
const secops = require('./secops');
const origins = require('./origins');
const skills = require('./skills');
const audit = require('./audit');
const { readJson, writeJson, httpError, backupFile } = require('./fsutil');

const HISTORY = path.join(P.MANAGER_DIR, 'responses.json');
const ROLE_RANK = { viewer: 0, operator: 1, admin: 2 };

/* Machine-wide hardening rules (Claude Code permission rules in ~/.claude/settings.json). */
const DENY_SECRETS = ['Read(~/.ssh/**)', 'Read(~/.aws/**)', 'Read(~/.gnupg/**)', 'Read(~/.config/gcloud/**)', 'Read(~/.azure/**)', 'Read(~/.kube/**)',
  'Read(~/.docker/config.json)', 'Read(~/.netrc)', 'Read(~/.git-credentials)', 'Read(~/.npmrc)', 'Read(./.env)', 'Read(./.env.*)'];
const PROTECT_SETTINGS = ['Edit(~/.claude/settings.json)', 'Edit(~/.claude/settings.local.json)', 'Edit(~/.claude.json)'];
const SECRET_RULES = ['ssh-keys', 'cred-files', 'hardcoded-secret', 'env-exfil'];

const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const OWNED = ['local', 'skills-cli', 'linked'];

/** Remove Bash entries from allowed-tools in SKILL.md frontmatter (inline list, [list] or YAML block list). */
function stripBash(text) {
  const m = /^(---\r?\n)([\s\S]*?)(\r?\n---)/.exec(text);
  if (!m) return { text, removed: [] };
  const lines = m[2].split('\n'); const removed = [];
  for (let i = 0; i < lines.length; i++) {
    const km = /^(allowed-tools\s*:\s*)(.*)$/.exec(lines[i]);
    if (!km) continue;
    let val = km[2].trim();
    if (!val) { // block list on following lines
      let j = i + 1; const keep = [];
      while (j < lines.length && /^\s+-\s*/.test(lines[j])) { if (/^\s+-\s*["']?Bash\b/.test(lines[j])) removed.push(lines[j].replace(/^\s+-\s*/, '')); else keep.push(lines[j]); j++; }
      lines.splice(i + 1, j - i - 1, ...keep);
      if (!keep.length) lines.splice(i, 1);
      break;
    }
    const bracket = val.startsWith('[') && val.endsWith(']');
    if (bracket) val = val.slice(1, -1);
    const quoted = /^(["'])(.*)\1$/.exec(val); if (quoted) val = quoted[2];
    const comma = val.includes(',');
    const toks = []; let cur = '', depth = 0;
    for (const ch of val) {
      if (ch === '(') depth++; if (ch === ')') depth--;
      if (!depth && (ch === ',' || (!comma && /\s/.test(ch)))) { if (cur.trim()) toks.push(cur.trim()); cur = ''; } else cur += ch;
    }
    if (cur.trim()) toks.push(cur.trim());
    const keep = toks.filter(t => { const bash = /^["']?Bash\b/.test(t); if (bash) removed.push(t); return !bash; });
    if (!removed.length) break;
    if (!keep.length) lines.splice(i, 1);
    else { let v = keep.join(comma || bracket ? ', ' : ' '); if (bracket) v = `[${v}]`; else if (quoted) v = `${quoted[1]}${v}${quoted[1]}`; lines[i] = km[1] + v; }
    break;
  }
  return { text: text.slice(0, m.index) + m[1] + lines.join('\n') + m[3] + text.slice(m.index + m[0].length), removed };
}

async function settings() { return (await readJson(P.SETTINGS)) || {}; }
const missing = (s, rules) => rules.filter(r => !(s.permissions?.deny || []).includes(r));

/* ---------------- plan ---------------- */
async function context(id) {
  const item = await secops.itemById(id);
  const report = await secops.scanItem(item, false);
  const row = item.kind === 'plugin' && item.pluginKey ? (await origins.findPlugin(item.pluginKey).catch(() => ({}))).row : null;
  return { item, report, row };
}

async function plan(id) {
  const { item, report: r, row } = await context(id);
  const s = await settings();
  const ruleIds = new Set(r.rules.map(f => f.id));
  const acts = [];
  const add = (a) => acts.push({ applicable: true, ...a });

  // contain
  if (item.kind === 'plugin') {
    const o = row?.origin || item.origin;
    if (o === 'account') add({ id: 'disable', group: 'contain', role: 'operator', title: 'Decline on this machine', detail: 'Adds it to declinedPlugins in ~/.claude.json, so Claude Code stops loading it here. Your claude.ai account keeps it.', applicable: !row?.declined, reason: 'Already declined' });
    else if (o === 'orphaned') add({ id: 'disable', group: 'contain', role: 'operator', title: 'Disable', applicable: false, reason: 'Not loaded: its project folder no longer exists. Remove the stale record instead.' });
    else add({ id: 'disable', group: 'contain', role: 'operator', title: 'Disable', detail: o === 'enabled-only' ? `Sets it to false in ${row?.settingsFile}.` : `claude plugin disable ${item.name} --scope ${item.scope}`, applicable: !!item.enabled, reason: 'Already disabled' });
  } else if (item.origin === 'account') {
    add({ id: 'disable', group: 'contain', role: 'operator', title: 'Disable', applicable: false, reason: 'Synced from your claude.ai account: turn it off in claude.ai (Settings → Capabilities → Skills).' });
  } else {
    add({ id: 'disable', group: 'contain', role: 'operator', title: 'Disable', detail: `Turns the skill off in ~/.claude/settings.local.json (skillOverrides["${item.key}"] = "off"). Files stay in place.`, applicable: item.enabled !== false, reason: 'Already disabled' });
  }

  // remove
  if (item.kind === 'plugin') {
    const o = row?.origin || item.origin;
    const how = origins.ORIGINS[o]?.how || '';
    const title = { installed: 'Uninstall', orphaned: 'Remove stale install record', 'enabled-only': 'Remove from settings', account: 'Decline and delete cached files' }[o] || 'Remove';
    add({ id: 'remove', group: 'remove', role: 'admin', title, detail: how, confirm: item.name, applicable: !!row, reason: 'Plugin entry not found; refresh.' });
  } else if (item.origin === 'account') {
    add({ id: 'remove', group: 'remove', role: 'admin', title: 'Remove', applicable: false, reason: 'Managed by your claude.ai account; a local delete would come back on the next sync. Remove it in claude.ai.' });
  } else {
    add({ id: 'remove', group: 'remove', role: 'admin', title: item.origin === 'skills-cli' ? 'Remove from Claude Code' : 'Move to trash', confirm: item.name,
      detail: item.origin === 'skills-cli' ? 'Removes the link in Claude Code\'s skills folder. The shared copy in ~/.agents/skills stays for other AI agents.' : 'Moves the folder to the manager trash (restorable).' });
    if (item.origin === 'skills-cli') add({ id: 'remove-everywhere', group: 'remove', role: 'admin', title: 'Remove everywhere', confirm: item.name, detail: `Also moves ${item.linkTarget} to the trash and removes it from ~/.agents/.skill-lock.json. Other AI agents that use ~/.agents/skills lose it too.` });
  }

  // fix (only skills whose files belong to you)
  const owned = item.kind === 'skill' && OWNED.includes(item.origin);
  const ww = r.inventory.filter(f => f.worldWritable);
  if (ww.length) add({ id: 'fix-permissions', group: 'fix', role: 'operator', title: `Remove world-write permission from ${ww.length} file(s)`, detail: ww.slice(0, 8).map(f => f.path).join(', '), applicable: owned, reason: 'Only possible for skills you own; for plugins, report it to the publisher.' });
  if (r.bashTool) add({ id: 'strip-bash', group: 'fix', role: 'operator', title: 'Remove Bash pre-approval from SKILL.md', detail: 'Deletes Bash entries from allowed-tools, so Claude asks before running shell commands for this skill. A copy of SKILL.md is kept.', applicable: owned, reason: 'Only possible for skills you own.' });
  if (owned && item.origin === 'skills-cli') for (const a of acts.filter(a => a.group === 'fix')) a.detail += ' Note: `npx skills update` may restore the original.';

  // harden (machine-wide)
  if (SECRET_RULES.some(x => ruleIds.has(x))) {
    const m = missing(s, DENY_SECRETS);
    add({ id: 'deny-secrets', group: 'harden', role: 'admin', title: 'Deny Claude reading credential stores (all projects)', detail: `Adds ${m.length} rule(s) to permissions.deny in ~/.claude/settings.json: ${m.join(', ')}. Limits Claude's own tools; hook scripts and MCP servers run outside these rules.`, applicable: m.length > 0, reason: 'Already in place' });
  }
  if (ruleIds.has('bypass-permissions')) {
    add({ id: 'block-bypass', group: 'harden', role: 'admin', title: 'Block "bypass permissions" mode (all projects)', detail: 'Sets permissions.disableBypassPermissionsMode = "disable" in ~/.claude/settings.json, so nothing can switch off permission prompts.', applicable: s.permissions?.disableBypassPermissionsMode !== 'disable', reason: 'Already in place' });
  }
  if (ruleIds.has('claude-settings-write') || ruleIds.has('persistence')) {
    const m = missing(s, PROTECT_SETTINGS);
    add({ id: 'protect-settings', group: 'harden', role: 'admin', title: 'Stop Claude editing its own settings files', detail: `Adds ${m.join(', ')} to permissions.deny. You can still edit them yourself.`, applicable: m.length > 0, reason: 'Already in place' });
  }

  // manual guidance
  for (const f of r.rules.filter(x => x.severity !== 'info')) {
    const o = f.counted || f.occurrences?.[0] || {};
    acts.push({ id: `manual:${f.id}`, group: 'manual', role: 'viewer', applicable: false, manual: true, title: f.title, severity: f.severity, detail: f.fix, where: o.file ? `${o.file}${o.line ? `:${o.line}` : ''}` : null, mentionsOnly: !!f.mentionsOnly });
  }
  return { item, origin: row ? { origin: row.origin, label: row.originLabel, how: row.how, settingsFile: row.settingsFile, declined: row.declined } : { origin: item.origin, label: origins.SKILL_ORIGINS[item.origin] }, score: r.score, level: r.level, actions: acts, history: (await history()).filter(h => h.item.id === id).slice(0, 20) };
}

/* ---------------- apply ---------------- */
async function history() { return (await readJson(HISTORY)) || []; }
async function record(entry) { const h = await history(); h.unshift(entry); await writeJson(HISTORY, h.slice(0, 500), { backup: false }); }

async function editSettings(fn) {
  const s = await settings();
  const before = JSON.parse(JSON.stringify(s));
  fn(s);
  await writeJson(P.SETTINGS, s);
  return before;
}

async function runAction(session, a, { item, report: r, row }, opts) {
  switch (a.id) {
    case 'disable': {
      if (item.kind === 'plugin') { const out = await origins.disablePlugin(session, row, false); return { summary: out.mode === 'declined' ? 'Declined on this machine' : 'Disabled', job: out.job, undo: out.undo }; }
      await skills.setEnabled({ key: item.key, enabled: false });
      return { summary: 'Skill disabled', undo: { type: 'skill-enable', key: item.key } };
    }
    case 'remove': case 'remove-everywhere': {
      if (item.kind === 'plugin') {
        const out = await origins.removePlugin(session, row, { purgeCache: row.origin === 'account' });
        return { summary: { 'cli-uninstall': 'Uninstall started', 'record-removed': 'Stale install record removed', 'settings-entry-removed': 'Removed from settings', declined: 'Declined; cached files moved to trash', 'cache-trashed': 'Cached files moved to trash' }[out.mode], job: out.job, undo: out.undo };
      }
      const out = await skills.remove({ scope: item.scope, projectPath: item.projectPath, name: item.name, everywhere: a.id === 'remove-everywhere' });
      return { summary: a.id === 'remove-everywhere' ? 'Removed from Claude Code and ~/.agents (trash)' : 'Moved to trash', undo: { type: 'skill-remove', trash: out.trash, lockEntry: out.lockEntry } };
    }
    case 'fix-permissions': {
      const root = await fsp.realpath(item.path);
      const changed = [];
      for (const f of r.inventory.filter(x => x.worldWritable)) {
        const fp = path.join(root, f.path);
        if (!fp.startsWith(root + path.sep)) continue;
        const st = await fsp.lstat(fp).catch(() => null);
        if (!st || st.isSymbolicLink()) continue;
        await fsp.chmod(fp, st.mode & 0o7775); changed.push({ file: fp, mode: st.mode & 0o7777 });
      }
      return { summary: `Removed o+w from ${changed.length} file(s)`, undo: { type: 'chmod', files: changed } };
    }
    case 'strip-bash': {
      const file = path.join(await fsp.realpath(item.path), 'SKILL.md');
      const text = await fsp.readFile(file, 'utf8');
      const out = stripBash(text);
      if (!out.removed.length) return { summary: 'No Bash entry found in allowed-tools', undo: null };
      const backup = await backupFile(file);
      await fsp.copyFile(file, file + '.bak');
      await fsp.writeFile(file, out.text);
      return { summary: `Removed ${out.removed.join(', ')} from allowed-tools`, undo: { type: 'restore-file', file, backup, written: sha(out.text) } };
    }
    case 'deny-secrets': case 'protect-settings': {
      const rules = a.id === 'deny-secrets' ? DENY_SECRETS : PROTECT_SETTINGS;
      let added = [];
      await editSettings(s => { s.permissions = s.permissions || {}; const deny = s.permissions.deny || []; added = rules.filter(x => !deny.includes(x)); s.permissions.deny = [...deny, ...added]; });
      return { summary: `Added ${added.length} deny rule(s) to ~/.claude/settings.json`, undo: { type: 'settings-deny', rules: added } };
    }
    case 'block-bypass': {
      const before = await editSettings(s => { s.permissions = s.permissions || {}; s.permissions.disableBypassPermissionsMode = 'disable'; });
      return { summary: 'Bypass-permissions mode blocked', undo: { type: 'settings-bypass', value: before.permissions?.disableBypassPermissionsMode } };
    }
    default: throw httpError(400, `Unknown action ${a.id}`);
  }
}

/**
 * Apply actions to one item. Each action is checked against its own role; destructive ones need the typed item name.
 * Returns the per-action results, the recorded response id and the item's new score.
 */
async function apply(session, { id, actions = [], confirm, markMitigated = true }) {
  if (!Array.isArray(actions) || !actions.length) throw httpError(400, 'Choose at least one action');
  const p = await plan(id);
  const ctx = await context(id);
  const chosen = actions.map(aid => p.actions.find(a => a.id === aid));
  for (const [i, a] of chosen.entries()) {
    if (!a) throw httpError(400, `Unknown action ${actions[i]}`);
    if (!a.applicable) throw httpError(409, `${a.title}: ${a.reason || 'not applicable'}`);
    if (ROLE_RANK[session.role] < ROLE_RANK[a.role]) throw httpError(403, `${a.title} requires the ${a.role} role`);
    if (a.confirm && confirm !== a.confirm) throw httpError(428, `Type "${a.confirm}" to confirm`);
  }
  // Removal makes every other action on the item pointless: run it last.
  chosen.sort((x, y) => (x.group === 'remove') - (y.group === 'remove'));
  const results = [];
  for (const a of chosen) {
    try {
      const out = await runAction(session, a, ctx, {});
      results.push({ action: a.id, title: a.title, ok: true, ...out });
      await audit.log(session, `xdr.${a.id}`, ctx.item.name, 'ok', out.summary);
    } catch (e) {
      results.push({ action: a.id, title: a.title, ok: false, error: e.message });
      await audit.log(session, `xdr.${a.id}`, ctx.item.name, 'failed', e.message);
    }
  }
  const rid = `${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;
  await record({ rid, at: new Date().toISOString(), by: session.user, item: { id, name: ctx.item.name, kind: ctx.item.kind }, scoreBefore: p.score, results: results.map(({ job, ...x }) => ({ ...x, jobId: job?.id })) });
  secops.invalidate();
  const fixed = results.some(x => x.ok && ['fix', 'harden', 'contain'].includes(p.actions.find(a => a.id === x.action)?.group));
  const removed = results.some(x => x.ok && x.action.startsWith('remove'));
  let after = null;
  if (!removed) {
    after = await secops.detail(id, true).catch(() => null);
    if (after && fixed && markMitigated) await secops.setReview(session, { id, status: 'mitigated', note: `Response ${rid}: ${results.filter(x => x.ok).map(x => x.summary).join('; ')}` }).catch(() => {});
  }
  return { rid, results, scoreBefore: p.score, scoreAfter: after?.report.score ?? null, levelAfter: after?.report.level ?? null, removed };
}

/** Disable many items at once (bulk containment), e.g. every critical and high item. */
async function containMany(session, ids) {
  const out = [];
  for (const id of ids.slice(0, 500)) {
    try {
      const p = await plan(id);
      const a = p.actions.find(x => x.id === 'disable');
      if (!a?.applicable) { out.push({ id, name: p.item.name, skipped: a?.reason || 'Nothing to disable' }); continue; }
      const res = await apply(session, { id, actions: ['disable'], markMitigated: false });
      out.push({ id, name: p.item.name, ok: res.results[0].ok, summary: res.results[0].summary || res.results[0].error });
    } catch (e) { out.push({ id, error: e.message }); }
  }
  return out;
}

/** Reverse a recorded response (all its actions, newest first). */
async function undo(session, rid) {
  const h = await history();
  const entry = h.find(x => x.rid === rid);
  if (!entry) throw httpError(404, 'Response not found');
  if (entry.undoneAt) throw httpError(409, 'Already undone');
  const done = [];
  for (const res of [...entry.results].reverse()) {
    if (!res.ok || !res.undo) { if (res.ok) done.push({ action: res.action, ok: false, error: 'Cannot be undone automatically (for a CLI uninstall, reinstall the plugin)' }); continue; }
    try { await undoOne(session, res.undo); done.push({ action: res.action, ok: true }); }
    catch (e) { done.push({ action: res.action, ok: false, error: e.message }); }
  }
  entry.undoneAt = new Date().toISOString(); entry.undoneBy = session.user; entry.undo = done;
  await writeJson(HISTORY, h, { backup: false });
  await audit.log(session, 'xdr.undo', entry.item.name, done.every(d => d.ok) ? 'ok' : 'partial', rid);
  secops.invalidate();
  return { rid, undo: done };
}

async function undoOne(session, u) {
  switch (u.type) {
    case 'skill-enable': return skills.setEnabled({ key: u.key, enabled: true });
    case 'chmod': for (const f of u.files) await fsp.chmod(f.file, f.mode); return;
    case 'restore-file': {
      const cur = await fsp.readFile(u.file, 'utf8').catch(() => null);
      if (cur !== null && sha(cur) !== u.written) throw httpError(409, `${u.file} changed since the fix; restore it by hand from ${u.backup}`);
      await fsp.copyFile(u.backup, u.file); return;
    }
    case 'settings-deny': await editSettings(s => { if (s.permissions?.deny) s.permissions.deny = s.permissions.deny.filter(x => !u.rules.includes(x)); }); return;
    case 'settings-bypass': await editSettings(s => { s.permissions = s.permissions || {}; if (u.value === undefined) delete s.permissions.disableBypassPermissionsMode; else s.permissions.disableBypassPermissionsMode = u.value; }); return;
    default: return origins.undo(session, u);
  }
}

module.exports = { plan, apply, undo, containMany, history, stripBash, DENY_SECRETS, PROTECT_SETTINGS };
