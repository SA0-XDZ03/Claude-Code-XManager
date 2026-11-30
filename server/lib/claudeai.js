/**
 * claude.ai (online) chats. claude.ai has no public API for reading chat history, so this works from the
 * official data export (Settings → Privacy → Export data): a .zip containing conversations.json.
 *  - Manual import: upload the zip or conversations.json.
 *  - Auto-sync: watch a folder (e.g. Downloads) and import any new export that lands there. Imports merge by
 *    conversation uuid and keep the newest copy, so re-importing never duplicates.
 * No claude.ai credentials or cookies are ever stored.
 */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const P = require('./paths');
const zip = require('./zip');
const audit = require('./audit');
const { readJson, writeJson, exists, httpError } = require('./fsutil');

const STORE = path.join(P.CLAUDE_AI_STORE, 'conversations.json');
const PROJECTS = path.join(P.CLAUDE_AI_STORE, 'projects.json');
const SYNC = path.join(P.CLAUDE_AI_STORE, 'sync.json');
let mem = null;

async function load() { if (!mem) mem = await readJson(STORE, []); return mem; }
async function persist() { await writeJson(STORE, mem, { backup: false }); await fsp.chmod(STORE, 0o600).catch(() => {}); }

function textOf(m) {
  if (Array.isArray(m.content) && m.content.length) return m.content.map(c => c.text || (c.type === 'tool_use' ? `[tool: ${c.name}]` : c.type === 'tool_result' ? '[tool result]' : '')).filter(Boolean).join('\n\n');
  return m.text || '';
}

function parseBuffer(buf, filename = '') {
  let convs, projects;
  if (buf[0] === 0x50 && buf[1] === 0x4b) {
    const f = zip.files(buf, ['conversations.json', 'projects.json']);
    if (!f['conversations.json']) throw httpError(400, 'Zip does not contain conversations.json — is it a claude.ai export?');
    convs = JSON.parse(f['conversations.json'].toString('utf8'));
    if (f['projects.json']) projects = JSON.parse(f['projects.json'].toString('utf8'));
  } else {
    try { convs = JSON.parse(buf.toString('utf8')); } catch { throw httpError(400, `${filename || 'File'} is neither a claude.ai export .zip nor conversations.json`); }
  }
  if (!Array.isArray(convs) || (convs.length && !convs[0].uuid)) throw httpError(400, `${filename || 'File'} is not a claude.ai conversations export`);
  return { convs, projects };
}

async function importBuffer(buf, { filename, session, via = 'upload' }) {
  const { convs, projects } = parseBuffer(buf, filename);
  const store = await load();
  const byId = new Map(store.map(c => [c.uuid, c]));
  let added = 0, updated = 0, unchanged = 0;
  for (const c of convs) {
    const prev = byId.get(c.uuid);
    if (!prev) { byId.set(c.uuid, c); added++; }
    else if ((c.updated_at || '') > (prev.updated_at || '')) { byId.set(c.uuid, { ...c, _ccmTitle: prev._ccmTitle }); updated++; }
    else unchanged++;
  }
  mem = [...byId.values()];
  await fsp.mkdir(P.CLAUDE_AI_STORE, { recursive: true, mode: 0o700 });
  await persist();
  if (projects) await writeJson(PROJECTS, projects, { backup: false });
  const result = { added, updated, unchanged, total: mem.length, filename };
  await audit.log(session, 'claudeai.import', filename || via, 'ok', JSON.stringify(result));
  return result;
}

function summary(c) {
  const msgs = c.chat_messages || [];
  const first = msgs.find(m => m.sender === 'human');
  return {
    id: c.uuid, title: c._ccmTitle || c.name || (first ? textOf(first).slice(0, 80) : '(untitled)'),
    created: c.created_at, updated: c.updated_at, messages: msgs.length, source: 'claude.ai',
    preview: first ? textOf(first).slice(0, 200) : '',
  };
}

async function list({ q = '' } = {}) {
  const store = await load();
  const needle = q.toLowerCase();
  return store.filter(c => !needle || (c.name || '').toLowerCase().includes(needle) || (c.chat_messages || []).some(m => textOf(m).toLowerCase().includes(needle)))
    .map(summary).sort((a, b) => (b.updated || '').localeCompare(a.updated || ''));
}

async function get(id) {
  const c = (await load()).find(x => x.uuid === id);
  if (!c) throw httpError(404, 'Conversation not found');
  return { ...summary(c), url: `https://claude.ai/chat/${c.uuid}`, messages: (c.chat_messages || []).map(m => ({ role: m.sender === 'human' ? 'user' : 'assistant', text: textOf(m), at: m.created_at, attachments: (m.attachments || []).map(a => a.file_name).concat((m.files || []).map(f => f.file_name)).filter(Boolean) })) };
}

async function rename(id, title) {
  const c = (await load()).find(x => x.uuid === id);
  if (!c) throw httpError(404, 'Conversation not found');
  c._ccmTitle = String(title || '').slice(0, 200) || undefined;
  await persist();
}

async function remove(ids) {
  await load();
  const set = new Set(ids);
  const before = mem.length;
  mem = mem.filter(c => !set.has(c.uuid));
  await persist();
  return before - mem.length;
}

async function rawAll() { return load(); }

/* ---------- auto-sync from a watched folder ---------- */
let timer = null;
async function getSync() { return { enabled: false, folder: path.join(P.HOME, 'Downloads'), intervalMin: 10, seen: {}, lastRun: null, lastResult: null, ...(await readJson(SYNC, {})) }; }

async function setSync(patch) {
  const s = await getSync();
  if (patch.folder !== undefined) {
    if (!path.isAbsolute(patch.folder)) throw httpError(400, 'Folder must be an absolute path');
    if (!await exists(patch.folder)) throw httpError(404, 'Folder does not exist');
    s.folder = patch.folder;
  }
  if (patch.intervalMin !== undefined) s.intervalMin = Math.max(1, Math.min(1440, Number(patch.intervalMin) || 10));
  if (patch.enabled !== undefined) s.enabled = !!patch.enabled;
  await writeJson(SYNC, s, { backup: false });
  schedule(s);
  return s;
}

/** Looks for claude.ai export zips (data-*.zip containing conversations.json) or conversations*.json. */
async function syncNow(session) {
  const s = await getSync();
  const results = [];
  let ents = [];
  try { ents = await fsp.readdir(s.folder, { withFileTypes: true }); } catch (e) { throw httpError(404, `Cannot read ${s.folder}: ${e.message}`); }
  for (const e of ents) {
    if (!e.isFile() || !/(\.zip|conversations.*\.json)$/i.test(e.name)) continue;
    const p = path.join(s.folder, e.name);
    const st = await fsp.stat(p);
    if (st.size > 2 * 1024 * 1024 * 1024) continue;
    const key = `${e.name}:${st.size}:${st.mtimeMs}`;
    if (s.seen[key]) continue;
    const buf = await fsp.readFile(p);
    if (buf[0] === 0x50 && buf[1] === 0x4b) {
      // only zips that are actually claude.ai exports
      try { if (!require('./zip').files(buf, ['conversations.json'])['conversations.json']) { s.seen[key] = 'not-export'; continue; } } catch { s.seen[key] = 'not-zip'; continue; }
    }
    try { results.push(await importBuffer(buf, { filename: e.name, session: session || { user: 'auto-sync' }, via: 'auto-sync' })); s.seen[key] = 'imported'; }
    catch (err) { results.push({ filename: e.name, error: err.message }); s.seen[key] = 'error'; }
  }
  s.lastRun = new Date().toISOString();
  s.lastResult = results.length ? results : 'no new exports';
  await writeJson(SYNC, s, { backup: false });
  return { lastRun: s.lastRun, results };
}

function schedule(s) {
  if (timer) clearInterval(timer);
  timer = null;
  if (s.enabled) timer = setInterval(() => syncNow().catch(e => console.error('[claude.ai sync]', e.message)), s.intervalMin * 60000);
}
async function startAutoSync() { const s = await getSync(); schedule(s); if (s.enabled) syncNow().catch(() => {}); }

module.exports = { importBuffer, list, get, rename, remove, rawAll, getSync, setSync, syncNow, startAutoSync, textOf };
