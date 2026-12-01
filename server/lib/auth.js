/**
 * Sign in with Claude (Claude-only SSO).
 *
 * Identity comes from the Claude account this machine's Claude Code is signed in to (`claude auth status`),
 * which was established through Anthropic's own OAuth (`claude auth login`). The dashboard never sees a password,
 * cookie or token — it only reads the resulting account identity (email, organization, plan).
 *
 * Authorization is an allowlist of Claude account emails, each with a role:
 *   viewer   – read everything, export chats, run scans
 *   operator – + install / update / enable / disable / repair / create / edit / import / restore
 *   admin    – + uninstall / delete / remove / trust / purge / manage accounts & policy
 * The first Claude account to sign in becomes the admin (bootstrap). `npm run reset-access` clears the allowlist.
 *
 * Sessions are HttpOnly cookies, re-validated against `claude auth status` every minute: if Claude Code signs out
 * or switches to a different account, the dashboard session ends too.
 */
const crypto = require('crypto');
const fsp = require('fs').promises;
const P = require('./paths');
const jobs = require('./jobs');
const { readJson, writeJson, httpError } = require('./fsutil');

const ROLES = ['viewer', 'operator', 'admin'];
const rank = r => ROLES.indexOf(r);
const sessions = new Map(); // sid -> { user, role, name, orgId, orgName, plan, expires, checkedAt }
const SESSION_MS = 12 * 3600 * 1000;
const RECHECK_MS = 60 * 1000;

const DEFAULT_POLICY = {
  requireConfirmForDestructive: true,   // UI must send confirm: "<name>" for deletes
  blockHighRiskInstalls: false,         // refuse skill installs scored "high" unless admin overrides
  allowProjectFolderCreate: true,
  restrictToOrg: false,                 // only accept Claude accounts from the admin's organization
};

let config;
async function loadConfig() {
  config = await readJson(P.CONFIG) || {};
  let changed = false;
  if (config.users) { delete config.users; changed = true; }           // migrate away from v1 access tokens
  if (!Array.isArray(config.accounts)) { config.accounts = []; changed = true; }
  config.policy = { ...DEFAULT_POLICY, ...(config.policy || {}) };
  delete config.policy.trashRetentionDays;
  if (changed) await save();
  await fsp.rm(require('path').join(P.MANAGER_DIR, 'admin-token.txt'), { force: true });
  return { bootstrap: config.accounts.length === 0 };
}
async function save() {
  await fsp.mkdir(P.MANAGER_DIR, { recursive: true, mode: 0o700 });
  await writeJson(P.CONFIG, config, { backup: false });
  await fsp.chmod(P.CONFIG, 0o600).catch(() => {});
}

/* ---------- Claude identity ---------- */
let statusCache = { at: 0, data: null };
async function claudeStatus(force = false) {
  if (!force && statusCache.data && Date.now() - statusCache.at < 10000) return statusCache.data;
  let s;
  try { s = JSON.parse(await jobs.run(['auth', 'status', '--json'], { timeout: 20000 })); }
  catch (e) {
    // `claude auth status` exits non-zero when signed out but may still print JSON.
    try { s = JSON.parse(String(e.message).trim()); } catch { s = { loggedIn: false, error: 'Claude Code CLI not available' }; }
  }
  const data = {
    loggedIn: !!s.loggedIn && !!s.email,
    email: s.email ? String(s.email).toLowerCase() : null,
    orgId: s.orgId || null, orgName: s.orgName || null,
    plan: s.planTier || s.subscriptionType || null, authMethod: s.authMethod || null,
    expiresAt: s.loginExpiresAt || null, error: s.error,
  };
  statusCache = { at: Date.now(), data };
  return data;
}

/** Public view for the sign-in page. */
async function publicStatus() {
  const s = await claudeStatus(true);
  const acct = s.email && config.accounts.find(a => a.email === s.email);
  return { loggedIn: s.loggedIn, email: s.email, orgName: s.orgName, plan: s.plan, error: s.error, bootstrap: config.accounts.length === 0, allowed: !!acct || config.accounts.length === 0 };
}

async function loginWithClaude() {
  if ((await require('./sso').status()).requireSso) throw httpError(403, 'This dashboard requires single sign-on. Use the SSO button.');
  const s = await claudeStatus(true);
  if (!s.loggedIn) throw Object.assign(httpError(401, 'Claude Code is not signed in on this machine. Run `claude auth login`, then try again.'), { needsClaudeLogin: true });
  let acct = config.accounts.find(a => a.email === s.email);
  if (!acct && config.accounts.length === 0) {
    acct = { email: s.email, role: 'admin', orgId: s.orgId, addedAt: new Date().toISOString(), addedBy: 'first sign-in' };
    config.accounts.push(acct);
    await save();
  }
  if (!acct) throw httpError(403, `${s.email} is not allowed to use this dashboard. Ask an admin to add this Claude account.`);
  if (config.policy.restrictToOrg) {
    const orgs = new Set(config.accounts.filter(a => a.role === 'admin' && a.orgId).map(a => a.orgId));
    if (orgs.size && !orgs.has(s.orgId)) throw httpError(403, 'This Claude account belongs to a different organization.');
  }
  if (!acct.orgId && s.orgId) { acct.orgId = s.orgId; await save(); }
  acct.lastSignIn = new Date().toISOString(); await save();
  const sid = crypto.randomBytes(32).toString('base64url');
  const sess = { user: acct.email, role: acct.role, orgId: s.orgId, orgName: s.orgName, plan: s.plan, method: 'claude', expires: Date.now() + SESSION_MS, checkedAt: Date.now() };
  sessions.set(sid, sess);
  return { sid, ...sess };
}
/**
 * Sign in with an identity verified by single sign-on (OIDC). Same access list and roles as Sign in with Claude.
 * Unknown emails are refused unless the SSO settings auto-provision a role for allowed domains.
 * The first account ever (empty access list) becomes the admin, as with Claude sign-in.
 */
async function loginWithIdentity(id) {
  let acct = config.accounts.find(a => a.email === id.email);
  if (!acct && config.accounts.length === 0) acct = { email: id.email, role: 'admin', addedAt: new Date().toISOString(), addedBy: 'first sign-in (SSO)' };
  else if (!acct && id.autoProvisionRole) acct = { email: id.email, role: id.autoProvisionRole, addedAt: new Date().toISOString(), addedBy: `SSO auto-provisioning (${id.provider})` };
  if (!acct) throw httpError(403, `${id.email} is not on the access list. Ask an admin to add it.`);
  if (!config.accounts.includes(acct)) config.accounts.push(acct);
  acct.lastSignIn = new Date().toISOString(); acct.lastMethod = 'sso';
  await save();
  const sid = crypto.randomBytes(32).toString('base64url');
  const sess = { user: acct.email, role: acct.role, name: id.name, orgName: id.orgName, plan: null, method: 'sso', provider: id.provider, expires: Date.now() + SESSION_MS, checkedAt: Date.now() };
  sessions.set(sid, sess);
  return { sid, ...sess };
}

function logout(sid) { sessions.delete(sid); }

async function sessionFromReq(req) {
  const m = /(?:^|;\s*)ccm_sid=([^;]+)/.exec(req.headers.cookie || '');
  if (!m) return null;
  const s = sessions.get(m[1]);
  if (!s || s.expires < Date.now()) { sessions.delete(m[1]); return null; }
  const acct = config.accounts.find(a => a.email === s.user);
  if (!acct) { sessions.delete(m[1]); return null; }
  // Claude sign-ins follow the local Claude Code login; SSO sessions are independent of it.
  if (s.method !== 'sso' && Date.now() - s.checkedAt > RECHECK_MS) {
    const st = await claudeStatus();
    if (!st.loggedIn || st.email !== s.user) { sessions.delete(m[1]); return null; }
    s.checkedAt = Date.now();
  }
  s.role = acct.role; // role changes apply immediately
  return { ...s, sid: m[1] };
}

function require_(session, role) {
  if (!session) throw httpError(401, 'Not signed in');
  if (rank(session.role) < rank(role)) throw httpError(403, `Requires ${role} role (you are ${session.role})`);
}

/* ---------- allowlist management ---------- */
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
function listUsers() { return config.accounts.map(({ email, role, addedAt, addedBy, lastSignIn, lastMethod }) => ({ email, role, addedAt, addedBy, lastSignIn, lastMethod })); }
async function createUser(email, role, by) {
  email = String(email || '').trim().toLowerCase();
  if (!EMAIL.test(email)) throw httpError(400, 'Enter the email address of a Claude account');
  if (!ROLES.includes(role)) throw httpError(400, 'Unknown role');
  if (config.accounts.some(a => a.email === email)) throw httpError(409, 'That Claude account is already on the list');
  config.accounts.push({ email, role, addedAt: new Date().toISOString(), addedBy: by });
  await save();
  return { email, role };
}
const admins = () => config.accounts.filter(a => a.role === 'admin').length;
async function updateUser(email, { role }) {
  const a = config.accounts.find(x => x.email === email);
  if (!a) throw httpError(404, 'No such account');
  if (!ROLES.includes(role)) throw httpError(400, 'Unknown role');
  if (a.role === 'admin' && role !== 'admin' && admins() === 1) throw httpError(409, 'Cannot demote the last admin');
  a.role = role;
  await save();
  return { email, role };
}
async function deleteUser(email, self) {
  if (email === self) throw httpError(409, 'You cannot remove your own account');
  const a = config.accounts.find(x => x.email === email);
  if (!a) throw httpError(404, 'No such account');
  if (a.role === 'admin' && admins() === 1) throw httpError(409, 'Cannot remove the last admin');
  config.accounts = config.accounts.filter(x => x.email !== email);
  for (const [sid, s] of sessions) if (s.user === email) sessions.delete(sid);
  await save();
}
async function resetAccess() {
  await loadConfig();
  config.accounts = [];
  await save();
}

const getPolicy = () => config.policy;
async function setPolicy(patch) {
  for (const k of Object.keys(patch)) if (!(k in DEFAULT_POLICY)) throw httpError(400, `Unknown policy key ${k}`);
  config.policy = { ...config.policy, ...patch };
  await save();
  return config.policy;
}

module.exports = { ROLES, loadConfig, claudeStatus, publicStatus, loginWithClaude, loginWithIdentity, logout, sessionFromReq, require: require_, listUsers, createUser, updateUser, deleteUser, resetAccess, getPolicy, setPolicy };
