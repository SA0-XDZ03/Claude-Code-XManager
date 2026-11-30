/** Claude Code chat sessions stored as ~/.claude/projects/<slug>/<sessionId>.jsonl */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const readline = require('readline');
const P = require('./paths');
const { exists, moveToTrash, safeName, httpError } = require('./fsutil');

const cache = new Map(); // file -> { mtimeMs, summary }
const UUID = /^[0-9a-f-]{36}$/;

function contentText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map(c => c.type === 'text' ? c.text : c.type === 'tool_use' ? `🔧 ${c.name}(${JSON.stringify(c.input).slice(0, 200)})` : c.type === 'tool_result' ? `↳ ${(typeof c.content === 'string' ? c.content : contentText(c.content)).slice(0, 400)}` : '').filter(Boolean).join('\n');
}
const isNoise = t => !t || /^<(local-command|command-|system-reminder)/.test(t.trim());

async function summarize(file, slug) {
  const st = await fsp.stat(file);
  const c = cache.get(file);
  if (c && c.mtimeMs === st.mtimeMs) return c.summary;
  let title = null, aiTitle = null, firstPrompt = null, cwd = null, user = 0, assistant = 0, cost = null, first = null, last = null, branch = null, prs = [];
  const rl = readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line) continue;
    let d; try { d = JSON.parse(line); } catch { continue; }
    if (d.timestamp) { first = first || d.timestamp; last = d.timestamp; }
    switch (d.type) {
      case 'custom-title': title = d.customTitle; break;
      case 'ai-title': aiTitle = d.aiTitle; break;
      case 'cost-state': cost = d.totalCostUSD; break;
      case 'pr-link': prs.push(d.prUrl); break;
      case 'user': if (!d.isMeta && !d.isSidechain) { const t = contentText(d.message?.content); if (!isNoise(t) && !Array.isArray(d.message?.content) || (Array.isArray(d.message?.content) && d.message.content.some(x => x.type === 'text'))) { user++; if (!firstPrompt && !isNoise(t)) firstPrompt = t; } } cwd = cwd || d.cwd; branch = branch || d.gitBranch; break;
      case 'assistant': if (!d.isSidechain) assistant++; break;
    }
  }
  const id = path.basename(file, '.jsonl');
  const summary = { id, slug, file, cwd, title: title || aiTitle || (firstPrompt || '(empty session)').slice(0, 90), customTitle: title, aiTitle, preview: (firstPrompt || '').slice(0, 200), userMessages: user, assistantMessages: assistant, cost, created: first, updated: last || st.mtime.toISOString(), size: st.size, branch, prs: [...new Set(prs)], source: 'claude-code' };
  cache.set(file, { mtimeMs: st.mtimeMs, summary });
  return summary;
}

async function list({ project = '', q = '' } = {}) {
  let slugs; try { slugs = await fsp.readdir(P.PROJECTS_DIR); } catch { return []; }
  if (project) slugs = slugs.filter(s => s === project);
  const out = [];
  for (const slug of slugs) {
    const dir = path.join(P.PROJECTS_DIR, slug);
    let files; try { files = (await fsp.readdir(dir)).filter(f => f.endsWith('.jsonl')); } catch { continue; }
    for (const f of files) try { out.push(await summarize(path.join(dir, f), slug)); } catch {}
  }
  let rows = out;
  if (q) {
    const needle = q.toLowerCase();
    rows = [];
    for (const s of out) {
      if (s.title.toLowerCase().includes(needle) || s.preview.toLowerCase().includes(needle)) { rows.push(s); continue; }
      const text = await fsp.readFile(s.file, 'utf8').catch(() => '');
      if (text.toLowerCase().includes(needle)) rows.push(s);
    }
  }
  return rows.sort((a, b) => (b.updated || '').localeCompare(a.updated || ''));
}

function fileFor(slug, id) {
  safeName(slug);
  if (!UUID.test(id)) throw httpError(400, 'Bad session id');
  return path.join(P.PROJECTS_DIR, slug, `${id}.jsonl`);
}

async function get(slug, id) {
  const file = fileFor(slug, id);
  if (!await exists(file)) throw httpError(404, 'Session not found');
  const summary = await summarize(file, slug);
  const messages = [];
  const rl = readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity });
  for await (const line of rl) {
    let d; try { d = JSON.parse(line); } catch { continue; }
    if ((d.type !== 'user' && d.type !== 'assistant') || d.isSidechain) continue;
    const content = d.message?.content;
    const isToolResult = Array.isArray(content) && content.every(c => c.type === 'tool_result');
    const text = contentText(content);
    if (!text || (d.isMeta)) continue;
    messages.push({ role: isToolResult ? 'tool' : d.type, text: text.slice(0, 20000), at: d.timestamp, model: d.message?.model });
  }
  return { ...summary, messages, resumeCommand: `cd ${JSON.stringify(summary.cwd || P.HOME)} && claude --resume ${id}` };
}

/** Rename uses Claude Code's own custom-title record, so the new name also shows in /resume. */
async function rename(slug, id, title) {
  const file = fileFor(slug, id);
  if (!await exists(file)) throw httpError(404, 'Session not found');
  title = String(title || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 200);
  if (!title) throw httpError(400, 'Title required');
  await fsp.appendFile(file, JSON.stringify({ type: 'custom-title', customTitle: title, sessionId: id }) + '\n');
}

async function remove(slug, id) {
  const file = fileFor(slug, id);
  if (!await exists(file)) throw httpError(404, 'Session not found');
  const st = await fsp.stat(file);
  if (Date.now() - st.mtimeMs < 2 * 60 * 1000) throw httpError(409, 'This session was written to in the last 2 minutes — it may be open. Close it first.');
  const trashIds = [await moveToTrash(file, 'chat', `${slug}/${id}`)];
  const side = path.join(P.PROJECTS_DIR, slug, id);
  if (await exists(side)) trashIds.push(await moveToTrash(side, 'chat-data', `${slug}/${id}/`));
  cache.delete(file);
  return trashIds;
}

function toMarkdown(chat) {
  const lines = [`# ${chat.title}`, '', `- Source: ${chat.source}`, `- Created: ${chat.created || ''}`, `- Updated: ${chat.updated || ''}`];
  if (chat.cwd) lines.push(`- Workspace: ${chat.cwd}`);
  lines.push('');
  for (const m of chat.messages) {
    const who = m.role === 'user' ? '🧑 User' : m.role === 'tool' ? '🔧 Tool' : '🤖 Claude';
    lines.push(`## ${who}${m.at ? ` · ${m.at}` : ''}`, '', m.text, '');
  }
  return lines.join('\n');
}

module.exports = { list, get, rename, remove, toMarkdown };
