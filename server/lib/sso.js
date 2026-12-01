/**
 * Single sign-on with any OpenID Connect provider (Google Workspace, Microsoft Entra ID, Okta, Auth0, Keycloak…).
 *
 * Flow: authorization code + PKCE (S256), with one-time `state` and `nonce`. The ID token's signature is verified
 * against the provider's JWKS (RS256/384/512, PS256/384/512, ES256/384), then iss, aud/azp, exp, iat and nonce are
 * checked. The verified email must be on the dashboard's access list (same list and roles as Sign in with Claude),
 * optionally restricted to allowed email domains and optionally auto-added with a default role.
 * No dependencies: Node's fetch and crypto only. The client secret is stored in sso.json with mode 0600.
 */
const crypto = require('crypto');
const fsp = require('fs').promises;
const path = require('path');
const P = require('./paths');
const { readJson, writeJson, httpError } = require('./fsutil');

const FILE = path.join(P.MANAGER_DIR, 'sso.json');
const PRESETS = {
  google: { label: 'Google Workspace', issuer: 'https://accounts.google.com' },
  microsoft: { label: 'Microsoft Entra ID', issuer: 'https://login.microsoftonline.com/<tenant-id>/v2.0' },
  okta: { label: 'Okta', issuer: 'https://<your-domain>.okta.com' },
  custom: { label: 'Single sign-on', issuer: '' },
};
const DEFAULTS = { enabled: false, provider: 'custom', label: '', issuer: '', clientId: '', clientSecret: '', redirectUri: '', allowedDomains: [], autoProvisionRole: '', requireSso: false, scopes: 'openid email profile' };
const ALGS = { RS256: ['sha256'], RS384: ['sha384'], RS512: ['sha512'], PS256: ['sha256', 'pss'], PS384: ['sha384', 'pss'], PS512: ['sha512', 'pss'], ES256: ['sha256', 'ec'], ES384: ['sha384', 'ec'] };

let cfg = null;
async function load() { cfg = { ...DEFAULTS, ...((await readJson(FILE)) || {}) }; return cfg; }
async function config() { return cfg || load(); }
const strip = u => String(u || '').trim().replace(/\/+$/, '');

function publicConfig(c) { const { clientSecret, ...rest } = c; return { ...rest, hasSecret: !!clientSecret, presets: PRESETS }; }
async function status() { const c = await config(); return { enabled: !!(c.enabled && c.issuer && c.clientId), label: c.label || PRESETS[c.provider]?.label || 'SSO', requireSso: !!(c.enabled && c.requireSso) }; }

function checkUrl(u, what) {
  let x; try { x = new URL(u); } catch { throw httpError(400, `${what} must be a URL`); }
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(x.hostname);
  if (x.protocol !== 'https:' && !(x.protocol === 'http:' && local)) throw httpError(400, `${what} must use https (http is only allowed for localhost)`);
  return u;
}

async function setConfig(patch, defaultRedirect) {
  const c = { ...(await config()) };
  for (const k of Object.keys(patch)) if (!(k in DEFAULTS) && k !== 'clearSecret') throw httpError(400, `Unknown SSO setting ${k}`);
  Object.assign(c, patch);
  if (patch.clientSecret === '' || patch.clientSecret === undefined) c.clientSecret = cfg.clientSecret; // blank keeps the stored secret
  if (patch.clearSecret) c.clientSecret = '';
  c.issuer = strip(c.issuer);
  if (!PRESETS[c.provider]) throw httpError(400, 'Unknown provider');
  if (typeof c.allowedDomains === 'string') c.allowedDomains = c.allowedDomains.split(/[\s,]+/);
  c.allowedDomains = (c.allowedDomains || []).map(d => String(d).trim().toLowerCase().replace(/^@/, '')).filter(Boolean);
  if (c.allowedDomains.some(d => !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(d))) throw httpError(400, 'Allowed domains must look like example.com');
  if (!['', 'viewer', 'operator'].includes(c.autoProvisionRole)) throw httpError(400, 'Auto-provision role must be empty, viewer or operator (admins are always added by an admin)');
  if (c.autoProvisionRole && !c.allowedDomains.length) throw httpError(400, 'Auto-provisioning needs at least one allowed domain');
  c.redirectUri = c.redirectUri || defaultRedirect;
  if (c.enabled) {
    checkUrl(c.issuer, 'Issuer'); checkUrl(c.redirectUri, 'Redirect URI');
    if (/[<>]/.test(c.issuer)) throw httpError(400, 'Replace the placeholder in the issuer URL');
    if (!c.clientId) throw httpError(400, 'Client ID is required');
  }
  c.enabled = !!c.enabled; c.requireSso = !!c.requireSso;
  delete c.clearSecret;
  await fsp.mkdir(P.MANAGER_DIR, { recursive: true, mode: 0o700 });
  await writeJson(FILE, c, { backup: false });
  await fsp.chmod(FILE, 0o600).catch(() => {});
  cfg = c; discoCache.clear();
  return publicConfig(c);
}

/* ---------------- discovery & keys ---------------- */
const discoCache = new Map(), jwksCache = new Map();
async function getJson(url, opts = {}) {
  const res = await fetch(url, { ...opts, signal: AbortSignal.timeout(15000), headers: { Accept: 'application/json', ...(opts.headers || {}) } });
  const text = await res.text();
  let body; try { body = JSON.parse(text); } catch { body = null; }
  if (!res.ok) throw httpError(502, `${new URL(url).host} answered ${res.status}${body?.error ? `: ${body.error}${body.error_description ? ` (${body.error_description})` : ''}` : ''}`);
  if (!body) throw httpError(502, `${new URL(url).host} did not return JSON`);
  return body;
}
async function discover(issuer) {
  const c = discoCache.get(issuer);
  if (c && Date.now() - c.at < 3600e3) return c.doc;
  const doc = await getJson(`${issuer}/.well-known/openid-configuration`);
  if (strip(doc.issuer) !== issuer) throw httpError(502, `Issuer mismatch: discovery says ${doc.issuer}`);
  for (const k of ['authorization_endpoint', 'token_endpoint', 'jwks_uri']) if (!doc[k]) throw httpError(502, `Discovery document has no ${k}`);
  discoCache.set(issuer, { at: Date.now(), doc });
  return doc;
}
async function keys(uri, force = false) {
  const c = jwksCache.get(uri);
  if (!force && c && Date.now() - c.at < 3600e3) return c.keys;
  const { keys: list = [] } = await getJson(uri);
  jwksCache.set(uri, { at: Date.now(), keys: list });
  return list;
}

/* ---------------- tokens ---------------- */
const b64 = s => Buffer.from(s, 'base64url');
async function verifyIdToken(token, { issuer, clientId, nonce, jwksUri, now = Date.now() / 1000 }) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw httpError(401, 'Malformed ID token');
  let header, claims;
  try { header = JSON.parse(b64(parts[0])); claims = JSON.parse(b64(parts[1])); } catch { throw httpError(401, 'Malformed ID token'); }
  const alg = ALGS[header.alg];
  if (!alg) throw httpError(401, `Unsupported ID token algorithm ${header.alg}`); // rejects "none" and HMAC
  const pick = list => list.find(k => (header.kid ? k.kid === header.kid : true) && (!k.use || k.use === 'sig') && (!k.alg || k.alg === header.alg));
  let jwk = pick(await keys(jwksUri));
  if (!jwk) jwk = pick(await keys(jwksUri, true)); // key rotation
  if (!jwk) throw httpError(401, 'No matching signing key');
  const key = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  const opts = { key };
  if (alg[1] === 'pss') { opts.padding = crypto.constants.RSA_PKCS1_PSS_PADDING; opts.saltLength = crypto.constants.RSA_PSS_SALTLEN_DIGEST; }
  if (alg[1] === 'ec') opts.dsaEncoding = 'ieee-p1363';
  if (!crypto.verify(alg[0], Buffer.from(`${parts[0]}.${parts[1]}`), opts, b64(parts[2]))) throw httpError(401, 'ID token signature is invalid');
  if (strip(claims.iss) !== issuer) throw httpError(401, 'ID token issuer does not match');
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.includes(clientId)) throw httpError(401, 'ID token audience does not match');
  if (aud.length > 1 && claims.azp && claims.azp !== clientId) throw httpError(401, 'ID token authorized party does not match');
  if (typeof claims.exp !== 'number' || claims.exp < now - 60) throw httpError(401, 'ID token expired');
  if (typeof claims.iat === 'number' && claims.iat > now + 300) throw httpError(401, 'ID token issued in the future');
  if (claims.nonce !== nonce) throw httpError(401, 'ID token nonce does not match');
  return claims;
}

/* ---------------- flow ---------------- */
const pending = new Map(); // state -> { nonce, verifier, at }
function sweep() { for (const [k, v] of pending) if (Date.now() - v.at > 600e3) pending.delete(k); while (pending.size > 200) pending.delete(pending.keys().next().value); }

async function start() {
  const c = await config();
  if (!(await status()).enabled) throw httpError(400, 'Single sign-on is not configured');
  const d = await discover(c.issuer);
  sweep();
  const state = crypto.randomBytes(24).toString('base64url'), nonce = crypto.randomBytes(24).toString('base64url'), verifier = crypto.randomBytes(48).toString('base64url');
  pending.set(state, { nonce, verifier, at: Date.now() });
  const u = new URL(d.authorization_endpoint);
  const q = { response_type: 'code', client_id: c.clientId, redirect_uri: c.redirectUri, scope: c.scopes || DEFAULTS.scopes, state, nonce, code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' };
  if (c.provider === 'google' && c.allowedDomains.length === 1) q.hd = c.allowedDomains[0];
  if (c.provider === 'microsoft' || c.provider === 'google') q.prompt = 'select_account';
  for (const [k, v] of Object.entries(q)) u.searchParams.set(k, v);
  return u.toString();
}

/** Handle the provider's redirect. Returns the verified identity { email, name, sub, issuer }. */
async function callback(query) {
  const c = await config();
  if (query.get('error')) throw httpError(401, `Sign-in was not completed: ${query.get('error_description') || query.get('error')}`);
  const st = pending.get(query.get('state') || '');
  pending.delete(query.get('state') || '');
  if (!st || Date.now() - st.at > 600e3) throw httpError(400, 'This sign-in link expired or was already used. Start again.');
  const code = query.get('code');
  if (!code) throw httpError(400, 'No authorization code returned');
  const d = await discover(c.issuer);
  const form = new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: c.redirectUri, client_id: c.clientId, code_verifier: st.verifier });
  const headers = { 'Content-Type': 'application/x-www-form-urlencoded' };
  if (c.clientSecret) {
    const methods = d.token_endpoint_auth_methods_supported || ['client_secret_basic'];
    if (methods.includes('client_secret_post')) form.set('client_secret', c.clientSecret);
    else headers.Authorization = `Basic ${Buffer.from(`${encodeURIComponent(c.clientId)}:${encodeURIComponent(c.clientSecret)}`).toString('base64')}`;
  }
  const tok = await getJson(d.token_endpoint, { method: 'POST', headers, body: form.toString() });
  if (!tok.id_token) throw httpError(502, 'The provider returned no ID token (is the "openid" scope allowed?)');
  const claims = await verifyIdToken(tok.id_token, { issuer: c.issuer, clientId: c.clientId, nonce: st.nonce, jwksUri: d.jwks_uri });
  const email = String(claims.email || (/@/.test(claims.preferred_username || '') ? claims.preferred_username : '') || '').toLowerCase();
  if (!email) throw httpError(403, 'The provider did not share an email address (add the "email" scope)');
  if (claims.email_verified === false || claims.email_verified === 'false') throw httpError(403, `${email} is not verified by the provider`);
  const domain = email.split('@')[1];
  if (c.allowedDomains.length && !c.allowedDomains.includes(domain)) throw httpError(403, `Accounts from ${domain} are not allowed`);
  return { email, name: claims.name || '', sub: claims.sub, issuer: c.issuer, provider: c.label || PRESETS[c.provider].label, autoProvisionRole: c.autoProvisionRole || null, orgName: domain };
}

async function test() {
  const c = await config();
  if (!c.issuer) throw httpError(400, 'Set the issuer first');
  discoCache.delete(c.issuer);
  const d = await discover(c.issuer);
  const k = await keys(d.jwks_uri, true);
  return { ok: true, issuer: d.issuer, authorization: d.authorization_endpoint, token: d.token_endpoint, keys: k.length, pkce: (d.code_challenge_methods_supported || []).includes('S256'), redirectUri: c.redirectUri };
}

module.exports = { load, config, publicConfig, status, setConfig, start, callback, test, verifyIdToken, PRESETS };
