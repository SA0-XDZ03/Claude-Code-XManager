const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const P = require('./paths');

async function exists(p) { try { await fsp.access(p); return true; } catch { return false; } }

async function readJson(p, fallback = null) {
  try { return JSON.parse(await fsp.readFile(p, 'utf8')); } catch { return fallback; }
}

/** Atomic JSON write with an automatic timestamped backup of the previous file. */
async function writeJson(p, data, { backup = true } = {}) {
  if (backup && await exists(p)) await backupFile(p);
  await fsp.mkdir(path.dirname(p), { recursive: true });
  const tmp = `${p}.ccm-${process.pid}-${Date.now()}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(data, null, 2) + '\n');
  await fsp.rename(tmp, p);
}

async function backupFile(p) {
  await fsp.mkdir(P.BACKUP_DIR, { recursive: true });
  const name = path.basename(p).replace(/^\./, '') + '.' + new Date().toISOString().replace(/[:.]/g, '-') + '.bak';
  const dest = path.join(P.BACKUP_DIR, name);
  await fsp.copyFile(p, dest);
  return dest;
}

/** Move a file/dir into the manager trash instead of deleting it. Returns a trash id. */
async function moveToTrash(src, kind, label) {
  await fsp.mkdir(P.TRASH_DIR, { recursive: true });
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const dir = path.join(P.TRASH_DIR, id);
  await fsp.mkdir(dir);
  const dest = path.join(dir, path.basename(src));
  try { await fsp.rename(src, dest); }
  catch (e) {
    if (e.code !== 'EXDEV') throw e;
    await fsp.cp(src, dest, { recursive: true });
    await fsp.rm(src, { recursive: true, force: true });
  }
  await fsp.writeFile(path.join(dir, '.ccm-trash.json'), JSON.stringify({ id, kind, label, original: src, item: path.basename(src), trashedAt: new Date().toISOString() }, null, 2));
  return id;
}

async function listTrash() {
  if (!await exists(P.TRASH_DIR)) return [];
  const out = [];
  for (const id of await fsp.readdir(P.TRASH_DIR)) {
    const meta = await readJson(path.join(P.TRASH_DIR, id, '.ccm-trash.json'));
    if (meta) out.push(meta);
  }
  return out.sort((a, b) => b.trashedAt.localeCompare(a.trashedAt));
}

async function restoreTrash(id) {
  safeName(id);
  const dir = path.join(P.TRASH_DIR, id);
  const meta = await readJson(path.join(dir, '.ccm-trash.json'));
  if (!meta) throw httpError(404, 'Trash item not found');
  if (await exists(meta.original)) throw httpError(409, `Cannot restore: ${meta.original} already exists`);
  await fsp.mkdir(path.dirname(meta.original), { recursive: true });
  await fsp.rename(path.join(dir, meta.item), meta.original);
  await fsp.rm(dir, { recursive: true, force: true });
  return meta;
}

async function purgeTrash(id) {
  safeName(id);
  await fsp.rm(path.join(P.TRASH_DIR, id), { recursive: true, force: true });
}

async function dirSize(p) {
  let total = 0;
  try {
    const st = await fsp.lstat(p);
    if (!st.isDirectory()) return st.size;
    for (const e of await fsp.readdir(p, { withFileTypes: true })) {
      if (e.isSymbolicLink()) continue;
      total += await dirSize(path.join(p, e.name));
    }
  } catch {}
  return total;
}

/** Reject anything that could escape a directory: slashes, dots, nulls. */
function safeName(name) {
  if (typeof name !== 'string' || !/^[A-Za-z0-9._@:+-]{1,200}$/.test(name) || name === '.' || name === '..' || name.includes('..'))
    throw httpError(400, `Invalid name: ${name}`);
  return name;
}

/** Ensure `child` resolves inside `parent`. */
function within(parent, child) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw httpError(400, 'Path escapes allowed directory');
  return path.resolve(child);
}

function httpError(status, message) { const e = new Error(message); e.status = status; return e; }

/** Parse YAML-ish frontmatter (flat keys + one level of nesting) without a YAML dependency. */
function parseFrontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!m) return { data: {}, body: text, hasFrontmatter: false };
  const data = {}; let parent = null;
  for (const line of m[1].split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const nested = /^\s+([\w-]+):\s*(.*)$/.exec(line);
    const top = /^([\w-]+):\s*(.*)$/.exec(line);
    if (top) {
      const v = unquote(top[2]);
      if (v === '') { data[top[1]] = {}; parent = top[1]; } else { data[top[1]] = v; parent = null; }
    } else if (nested && parent && typeof data[parent] === 'object') {
      data[parent][nested[1]] = unquote(nested[2]);
    }
  }
  return { data, body: text.slice(m[0].length), hasFrontmatter: true };
}
function unquote(v) { v = v.trim(); return /^(['"]).*\1$/.test(v) ? v.slice(1, -1) : v; }

module.exports = { exists, readJson, writeJson, backupFile, moveToTrash, listTrash, restoreTrash, purgeTrash, dirSize, safeName, within, httpError, parseFrontmatter };
