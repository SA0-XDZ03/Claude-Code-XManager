/** Runs `claude` CLI (and git) commands as background jobs; the UI polls for output. */
const { spawn } = require('child_process');
const crypto = require('crypto');
const audit = require('./audit');

const jobs = new Map();
const CLAUDE_BIN = process.env.CLAUDE_BIN || 'claude';

function start({ title, cmd = CLAUDE_BIN, args, cwd, session, action, target, onDone, timeoutMs = 10 * 60 * 1000, display }) {
  const id = crypto.randomBytes(6).toString('hex');
  const job = { id, title, cmd: display || [cmd, ...args].join(' '), cwd, status: 'running', output: '', startedAt: Date.now(), endedAt: null, exitCode: null, user: session?.user };
  jobs.set(id, job);
  const child = spawn(cmd, args, { cwd: cwd || process.env.HOME, env: { ...process.env, CI: '1', NO_COLOR: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  const append = d => { job.output += d.toString(); if (job.output.length > 200000) job.output = job.output.slice(-200000); };
  child.stdout.on('data', append);
  child.stderr.on('data', append);
  const timer = setTimeout(() => { append(`\n[timed out after ${Math.round(timeoutMs / 60000)} minutes]\n`); child.kill('SIGTERM'); }, timeoutMs);
  child.on('error', e => append(`\n[failed to start: ${e.message}]\n`));
  child.on('close', async code => {
    clearTimeout(timer);
    job.exitCode = code; job.status = code === 0 ? 'succeeded' : 'failed'; job.endedAt = Date.now();
    await audit.log(session, action || title, target || '', job.status, job.cmd);
    if (onDone) try { await onDone(job); } catch (e) { append(`\n[post-step failed: ${e.message}]\n`); }
  });
  // prune old jobs
  if (jobs.size > 100) for (const [k, j] of [...jobs].slice(0, jobs.size - 100)) if (j.status !== 'running') jobs.delete(k);
  return job;
}

/** Run a command to completion and return stdout (for reads like `plugin list --json`). */
function run(args, { cwd, cmd = CLAUDE_BIN, timeout = 60000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd: cwd || process.env.HOME, env: { ...process.env, CI: '1', NO_COLOR: '1' } });
    let out = '', err = '';
    child.stdout.on('data', d => out += d); child.stderr.on('data', d => err += d);
    const t = setTimeout(() => child.kill('SIGTERM'), timeout);
    child.on('error', reject);
    child.on('close', code => { clearTimeout(t); code === 0 ? resolve(out) : reject(new Error(err || out || `exit ${code}`)); });
  });
}

const list = () => [...jobs.values()].sort((a, b) => b.startedAt - a.startedAt).map(({ output, ...j }) => j);
const get = id => jobs.get(id);
module.exports = { start, run, list, get };
