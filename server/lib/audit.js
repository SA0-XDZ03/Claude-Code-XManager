const fsp = require('fs').promises;
const P = require('./paths');

async function log(session, action, target, result = 'ok', detail) {
  const entry = { ts: new Date().toISOString(), user: session?.user || 'system', role: session?.role, action, target, result, detail };
  await fsp.mkdir(P.MANAGER_DIR, { recursive: true });
  await fsp.appendFile(P.AUDIT_LOG, JSON.stringify(entry) + '\n');
}
async function read(limit = 500) {
  try {
    const lines = (await fsp.readFile(P.AUDIT_LOG, 'utf8')).trim().split('\n');
    return lines.slice(-limit).reverse().map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch { return []; }
}
module.exports = { log, read };
