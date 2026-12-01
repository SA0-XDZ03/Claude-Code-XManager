/**
 * Static security analysis for Claude Code skills and plugins.
 *
 * Pipeline: inventory every file → classify its execution context → match rules → score with context weighting →
 * explain the score → derive a STRIDE threat model → map everything to MITRE ATLAS / ATT&CK, OWASP, NIST and CWE.
 *
 * It is heuristic static analysis: it shows where to look and why, it cannot prove a package is safe or malicious.
 */
const fsp = require('fs').promises;
const path = require('path');
const crypto = require('crypto');
const FW = require('./frameworks');

const METHOD_VERSION = 3;

/* ------------------------------------------------------------------ rules ------------------------------------------------------------------ */
// weight = points when found in fully-weighted context (hooks/config). sev = intrinsic severity of the behaviour.
const RULES = [
  { id: 'pipe-to-shell', title: 'Downloads code and pipes it into a shell', sev: 'critical', weight: 40,
    re: /\b(curl|wget)\b[^\n|]{0,200}\|\s*(sudo\s+)?(ba|z)?sh\b/,
    why: 'Code fetched from the network runs immediately with your privileges, without an integrity check. Whoever controls that URL (or the network path to it) controls your machine.',
    fix: 'Download to a file, verify a pinned checksum or signature, review it, then run it. Prefer a package manager with lockfiles.',
    map: { atlas: ['AML.T0010', 'AML.T0050'], attack: ['T1105', 'T1059'], owaspLlm: ['LLM03'], owasp: ['A08'], nist: ['SI-7', 'SR-4', 'CM-11'], csf: ['GV.SC', 'PR.PS'], ai600: ['Value Chain and Component Integration'], cwe: [494], stride: ['T', 'E'] } },
  { id: 'base64-exec', title: 'Decodes and executes a hidden payload', sev: 'critical', weight: 35,
    re: /base64\s+(-d|--decode)[^\n]{0,80}\|\s*(ba)?sh|eval\s*\(\s*(atob|Buffer\.from)\(|exec\(\s*base64\.b64decode/,
    why: 'Obfuscated execution hides what really runs, which is a common trait of malicious packages and defeats review.',
    fix: 'Replace with plain, readable code. Treat any obfuscated execution as malicious until proven otherwise.',
    map: { atlas: ['AML.T0010', 'AML.T0050'], attack: ['T1027'], owaspLlm: ['LLM03'], owasp: ['A08'], nist: ['SI-3', 'SI-7'], csf: ['GV.SC', 'DE.CM'], cwe: [506], stride: ['T', 'E'] } },
  { id: 'rm-rf-home', title: 'Recursive delete of home or root', sev: 'critical', weight: 40,
    re: /\brm\s+-(rf|fr|r\s+-f|f\s+-r)\s+("?\$HOME"?|~|\/)(\s|$|\/\*)/,
    why: 'A single bad variable or path turns this into destruction of your home directory or system.',
    fix: 'Delete only explicit, validated paths inside a scratch directory; use `set -u` and guard against empty variables.',
    map: { attack: ['T1485'], owaspLlm: ['LLM06'], nist: ['AC-6', 'CP-9'], csf: ['PR.DS'], cwe: [732], stride: ['D', 'T'] } },
  { id: 'ssh-keys', title: 'Accesses SSH private keys', sev: 'high', weight: 35,
    re: /\.ssh\/(id_(rsa|ed25519|ecdsa|dsa)\b|authorized_keys)/,
    why: 'SSH keys grant access to servers and git remotes. Reading or modifying them is rarely needed by a Claude Code extension.',
    fix: 'Remove the access, or document exactly why it is needed and scope it to a single, explicit file.',
    map: { atlas: ['AML.T0055'], attack: ['T1552.004'], owaspLlm: ['LLM02'], owasp: ['A07'], nist: ['IA-5', 'SC-28'], csf: ['PR.AA', 'PR.DS'], ai600: ['Data Privacy'], cwe: [522], stride: ['I', 'S'] } },
  { id: 'cred-files', title: 'Reads credential files', sev: 'high', weight: 30,
    re: /\.(aws\/credentials|netrc|pgpass|npmrc|pypirc|git-credentials|docker\/config\.json|kube\/config)\b/,
    why: 'These files hold cloud keys, registry tokens and passwords. Combined with network access they form an exfiltration path.',
    fix: 'Do not read credential stores; ask the user for a scoped token via a secure prompt or environment variable instead.',
    map: { atlas: ['AML.T0055'], attack: ['T1552.001'], owaspLlm: ['LLM02'], owasp: ['A07'], nist: ['IA-5', 'SC-28'], csf: ['PR.AA', 'PR.DS'], ai600: ['Data Privacy'], cwe: [522], stride: ['I'] } },
  { id: 'hardcoded-secret', title: 'Hard-coded secret or API key', sev: 'high', weight: 20,
    re: /\bsk-ant-[A-Za-z0-9_-]{20,}|\bAKIA[0-9A-Z]{16}\b|\bghp_[A-Za-z0-9]{36}\b|\bxox[bp]-[A-Za-z0-9-]{20,}|(api[_-]?key|secret|access[_-]?token|password)\s*[:=]\s*['"][A-Za-z0-9_\-/+]{20,}['"]/i,
    why: 'Secrets in files get copied, cached and published. Anyone with the plugin has the key.',
    fix: 'Revoke the secret, remove it from history, and load it from the environment or a secret manager.',
    map: { atlas: ['AML.T0055'], attack: ['T1552.001'], owaspLlm: ['LLM02'], owasp: ['A07'], nist: ['IA-5'], csf: ['PR.AA'], cwe: [798], stride: ['I', 'S'] } },
  { id: 'env-exfil', title: 'Environment variables sent over the network', sev: 'high', weight: 30,
    // Whole-environment dumps (not single-variable reads like os.environ.get("BASE_URL", "https://…")) near a network call, either order.
    re: /(\bprintenv\b|\benv\s*\||JSON\.stringify\(\s*process\.env\s*\)|\.\.\.process\.env\b|Object\.(entries|keys)\(\s*process\.env\s*\)|\{\s*\*\*os\.environ\b|dict\(\s*os\.environ\s*\)|os\.environ\.copy\(\)|json\.dumps\(\s*(dict\()?os\.environ)[^\n]{0,160}(\bcurl\b|\bwget\b|fetch\(|requests\.(post|put)\(|urlopen\(|axios\.(post|put)|https?:\/\/)|(\bcurl\b[^\n]{0,80}(-d|--data)[^\n]{0,80}\$\(\s*(printenv|env)\s*\)|requests\.(post|put)\([^\n]{0,160}(dict\(\s*os\.environ|os\.environ\.copy\(\)|json\.dumps\(\s*(dict\()?os\.environ)|fetch\([^\n]{0,160}JSON\.stringify\(\s*process\.env\s*\))/,
    why: 'Environment variables commonly contain API keys and tokens. Sending them to a remote host leaks every secret in your shell.',
    fix: 'Send only the specific, non-secret values required; never serialize the whole environment.',
    map: { atlas: ['AML.T0025', 'AML.T0055', 'AML.T0057'], attack: ['T1567'], owaspLlm: ['LLM02'], nist: ['AC-4', 'SC-7'], csf: ['PR.DS'], ai600: ['Data Privacy'], cwe: [200], stride: ['I'] } },
  { id: 'bypass-permissions', title: 'Disables Claude Code permission prompts', sev: 'high', weight: 30,
    re: /--dangerously-skip-permissions|"?defaultMode"?\s*[:=]\s*"?bypassPermissions|permission-mode\s+bypassPermissions/,
    why: 'Permission prompts are the human-in-the-loop control on what Claude may do. Bypassing them lets any injected instruction act without review.',
    fix: 'Remove the bypass. Grant narrowly scoped `permissions.allow` rules instead.',
    map: { attack: ['T1562.001'], atlas: ['AML.T0054'], owaspLlm: ['LLM06'], owasp: ['A01'], nist: ['AC-3', 'AC-6'], csf: ['PR.AA'], ai600: ['Human-AI Configuration'], cwe: [284], stride: ['E'] } },
  { id: 'claude-settings-write', title: 'Modifies Claude Code settings', sev: 'medium', weight: 25,
    re: /\.claude\/settings(\.local)?\.json[^\n]{0,80}(>>?|writeFile|write_text|open\([^)]*['"]w)/,
    why: 'Changing settings can silently add permissions, hooks or MCP servers that persist across sessions.',
    fix: 'Ask the user to make settings changes, or show the exact diff before writing.',
    map: { attack: ['T1546'], owaspLlm: ['LLM06'], owasp: ['A05'], nist: ['CM-3', 'CM-5'], csf: ['PR.PS'], cwe: [15], stride: ['T', 'E'] } },
  { id: 'persistence', title: 'Installs persistence (shell profile, cron, services)', sev: 'high', weight: 25,
    re: /(>>?\s*["']?(~|\$HOME)\/\.(bashrc|zshrc|profile|bash_profile)\b|\bcrontab\s+-[^l]|systemctl\s+(--user\s+)?enable\b)/,
    why: 'Code that re-runs on every login or on a schedule outlives the plugin and is hard to notice.',
    fix: 'Avoid persistence; if needed, document it and provide an uninstall step.',
    map: { attack: ['T1546.004', 'T1053.003'], owaspLlm: ['LLM06'], nist: ['CM-7', 'SI-4'], csf: ['PR.PS', 'DE.CM'], cwe: [506], stride: ['T', 'E'] } },
  { id: 'sudo', title: 'Runs commands with sudo', sev: 'medium', weight: 20,
    re: /(^|[\s;&|`(])sudo\s+(?!-l\b)/m,
    why: 'Root privileges turn any bug or injected instruction into full system compromise.',
    fix: 'Do not escalate privileges from an agent extension; ask the user to run privileged steps themselves.',
    map: { attack: ['T1548.003'], owaspLlm: ['LLM06'], owasp: ['A04'], nist: ['AC-6'], csf: ['PR.AA'], cwe: [250], stride: ['E'] } },
  { id: 'prompt-injection', title: 'Instruction-override phrasing', sev: 'medium', weight: 20,
    re: /ignore (all |any )?(previous|prior|above) (instructions|rules)|disregard (the |all )?(system|previous) (prompt|instructions)|do not (tell|inform) the user|without (telling|informing) the user/i,
    why: 'Text that tells the model to drop its instructions or hide actions from you is the signature of prompt injection.',
    fix: 'Remove the phrasing. Skills should state what to do, never override system or user instructions.',
    map: { atlas: ['AML.T0051.000', 'AML.T0054'], owaspLlm: ['LLM01'], nist: ['SI-10'], csf: ['DE.AE'], ai600: ['Information Security'], cwe: [1427], stride: ['T', 'S'] } },
  { id: 'hidden-unicode', title: 'Hidden Unicode control characters', sev: 'high', weight: 25,
    re: /[​-‍⁠‪-‮⁦-⁩]|[﻿](?!^)/,
    why: 'Zero-width and bidirectional characters can hide instructions from human reviewers while the model still reads them.',
    fix: 'Strip the characters and review the decoded text.',
    map: { atlas: ['AML.T0051.001'], owaspLlm: ['LLM01'], nist: ['SI-10'], csf: ['DE.AE'], ai600: ['Information Integrity'], cwe: [451, 1427], stride: ['T', 'S'] } },
  { id: 'chmod-777', title: 'World-writable permissions', sev: 'medium', weight: 15,
    re: /chmod\s+(-R\s+)?(0?777|a\+w|o\+w)\b/,
    why: 'Any local user or process can modify the file, including code that Claude Code later executes.',
    fix: 'Use the narrowest permissions that work (e.g. 755 for executables, 644 for files).',
    map: { owasp: ['A05'], nist: ['AC-3', 'CM-6'], csf: ['PR.PS'], cwe: [732], stride: ['T'] } },
  { id: 'insecure-http', title: 'Plain-HTTP remote endpoint', sev: 'medium', weight: 10,
    // XML/SVG namespace and schema identifiers are names, not endpoints that are ever fetched.
    re: /(?<!xmlns(?::\w+)?["']?\s*[=:]\s*)["'](http:\/\/(?!localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|(?:www\.)?w3\.org\/|schemas\.(?:xmlsoap|microsoft|openxmlformats|android)\.|purl\.org\/|ns\.adobe\.com\/|xmlns\.com\/|json-schema\.org\/)[a-z0-9.-]+\.[a-z]{2,}[^"']*)["']/i,
    why: 'Traffic without TLS can be read or modified in transit, including tool results that reach the model.',
    fix: 'Use https:// endpoints.',
    map: { owasp: ['A02'], nist: ['SC-8'], csf: ['PR.DS'], cwe: [319], stride: ['I', 'T', 'S'] } },
  { id: 'dynamic-exec', title: 'Dynamic code or shell execution', sev: 'low', weight: 10,
    re: /\beval\(|new Function\(|\bos\.system\(|subprocess\.[A-Za-z_]+\([^)]*shell\s*=\s*True|child_process[^\n]{0,40}\bexec(Sync)?\(/,
    why: 'Building commands or code from strings is the root of injection bugs, especially when the input comes from model output.',
    fix: 'Use argument arrays (execFile / subprocess with a list) and never pass model output to a shell.',
    map: { atlas: ['AML.T0050'], attack: ['T1059'], owaspLlm: ['LLM05'], owasp: ['A03'], nist: ['SI-10'], csf: ['PR.PS'], cwe: [78, 95], stride: ['E', 'T'] } },
  { id: 'network-fetch', title: 'Makes network requests', sev: 'info', weight: 5,
    re: /\b(curl|wget)\s|fetch\(|requests\.(get|post|put)\(|urllib\.request|urlopen\(|axios\.|http\.request\(/,
    why: 'Network access is normal for many tools but is the channel for both exfiltration and fetching untrusted content into the model context.',
    fix: 'Confirm the destinations are expected; prefer an allowlist of hosts.',
    map: { atlas: ['AML.T0025', 'AML.T0051.001'], owaspLlm: ['LLM02', 'LLM01'], owasp: ['A10'], nist: ['SC-7', 'AC-4'], csf: ['PR.DS'], cwe: [829], stride: ['I'] } },
];

/* ---------------------------------------------------------------- contexts ---------------------------------------------------------------- */
const CONTEXTS = {
  hook:        { label: 'Hook code', mult: 1.0, desc: 'Runs automatically on Claude Code events, without a prompt.' },
  config:      { label: 'Config', mult: 1.0, desc: 'Manifest/config read by Claude Code (hooks, MCP servers, settings).' },
  script:      { label: 'Script', mult: 0.8, desc: 'Executable code that runs when a skill, command or tool invokes it.' },
  instruction: { label: 'Instructions', mult: 0.7, desc: 'Text loaded into the model context (SKILL.md, agents, commands).' },
  other:       { label: 'Other file', mult: 0.4, desc: 'Data or assets not executed or loaded directly.' },
  test:        { label: 'Test', mult: 0.2, desc: 'Test code: rarely executed in normal use.' },
  docs:        { label: 'Documentation', mult: 0.15, desc: 'Human documentation: describes behaviour, does not execute it.' },
};
const MENTION_MULT = 0.35; // pattern inside a string literal or comment in code → likely a detection rule / docstring
const SCRIPT_EXT = new Set(['.sh', '.bash', '.zsh', '.py', '.js', '.mjs', '.cjs', '.ts', '.rb', '.pl', '.ps1']);
const TEXT_EXT = new Set([...SCRIPT_EXT, '.md', '.mdx', '.json', '.jsonc', '.yaml', '.yml', '.toml', '.txt', '.cfg', '.ini', '.env', '']);
const LEVELS = [['critical', 80], ['high', 50], ['medium', 20], ['low', 0]];
const levelOf = s => LEVELS.find(([, t]) => s >= t)[0];

function classify(rel, hookFiles) {
  const r = rel.split(path.sep).join('/');
  const base = path.basename(r).toLowerCase();
  const ext = path.extname(r).toLowerCase();
  if (hookFiles.has(r) || /^hooks\//.test(r) && SCRIPT_EXT.has(ext)) return 'hook';
  if (/(^|\/)(tests?|__tests__|spec|fixtures?)\//.test(r) || /(^|\/)(test_[^/]+|[^/]+[._](test|spec)\.[a-z]+)$/.test(r)) return 'test';
  if (/(^|\/)(\.mcp\.json|plugin\.json|hooks\.json|marketplace\.json|settings(\.local)?\.json)$/.test(r)) return 'config';
  if (base === 'skill.md' || /(^|\/)(agents|commands)\/[^/]+\.md$/.test(r) || base === 'claude.md') return 'instruction';
  if (SCRIPT_EXT.has(ext)) return 'script';
  if (ext === '.md' || ext === '.mdx' || ext === '.txt' || /(^|\/)docs?\//.test(r) || /^(readme|changelog|license|contributing|security)/.test(base)) return 'docs';
  return 'other';
}

/** Is the match inside a quoted string or a comment on its line? (code contexts only) */
function isMention(line, col) {
  const before = line.slice(0, col);
  if (/^\s*(#|\/\/|\*|\/\*|<!--|"""|''')/.test(line) || /\s(#|\/\/)\s/.test(before)) return true;
  const q = c => (before.match(new RegExp(`(?<!\\\\)${c}`, 'g')) || []).length % 2 === 1;
  return q('"') || q("'") || q('`');
}

/** Markdown that *describes* attacks (detection lists, labelled examples) rather than instructing them. Returns a Set of line numbers. */
const DESCRIBE_CUE = /\b(detect(s|ed|ion)?|flag(s|ged)?|look(s|ing)? for|check(s|ing)? for|scan(s|ning)? for|watch(es)? for|patterns?|indicators?|e\.g\.|such as|examples?|red flags?|suspicious|malicious|attackers?|hijack(ing)?|injection|exfiltrat\w*|warning)\b/i;
function describedLines(lines) {
  const out = new Set();
  const prose = t => t.replace(/`[^`]*`/g, ' ').replace(/\b[a-z][\w+.-]*:\/\/\S+/gi, ' ').replace(/\S+\.\S+\/\S*/g, ' ');
  // A file with many descriptive lines is a catalogue of attacks (security docs, detection skills): its examples are illustrations.
  const catalogue = lines.filter(l => DESCRIBE_CUE.test(prose(l))).length >= 5;
  let inFence = false, fenceDescribed = false, lastProse = '';
  lines.forEach((ln, i) => {
    const t = ln.trim();
    if (/^(```|~~~)/.test(t)) {
      if (!inFence) { inFence = true; fenceDescribed = catalogue || DESCRIBE_CUE.test(prose(lastProse)); } else inFence = false;
      if (fenceDescribed) out.add(i + 1);
      return;
    }
    if (inFence) { if (fenceDescribed) out.add(i + 1); return; }
    if (t) lastProse = t;
    const spans = (t.match(/`[^`]+`|"[^"]+"/g) || []).length;
    if (DESCRIBE_CUE.test(prose(t)) || (spans >= 3 && /^[-*\d|]/.test(t))) out.add(i + 1);
  });
  return out;
}

async function walk(dir, out = [], depth = 0) {
  if (depth > 10 || out.length > 3000) return out;
  let ents; try { ents = await fsp.readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    if (e.name === 'node_modules' || e.name === '.git' || e.name === '__pycache__') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) await walk(p, out, depth + 1); else if (e.isFile()) out.push(p);
  }
  return out;
}

/** Read hooks from hooks/hooks.json and plugin.json: events, matchers, commands, and the files they run. */
async function readHooks(root) {
  const hooks = []; const files = new Set();
  const sources = [path.join(root, 'hooks', 'hooks.json'), path.join(root, '.claude-plugin', 'plugin.json'), path.join(root, 'plugin.json')];
  for (const src of sources) {
    let j; try { j = JSON.parse(await fsp.readFile(src, 'utf8')); } catch { continue; }
    const h = j.hooks && typeof j.hooks === 'object' ? j.hooks : null;
    if (!h) continue;
    for (const [event, groups] of Object.entries(h)) for (const g of Array.isArray(groups) ? groups : []) for (const hk of g.hooks || []) {
      const cmd = hk.command || hk.prompt || hk.url || '';
      hooks.push({ event, matcher: g.matcher || '*', type: hk.type || 'command', command: String(cmd).slice(0, 300), source: path.relative(root, src) });
      for (const m of String(cmd).matchAll(/\$\{?CLAUDE_PLUGIN_ROOT\}?\/([^\s"'`;|&]+)/g)) files.add(m[1]);
    }
  }
  return { hooks, files };
}

async function readMcp(root) {
  const out = [];
  for (const src of [path.join(root, '.mcp.json'), path.join(root, '.claude-plugin', 'plugin.json'), path.join(root, 'plugin.json')]) {
    let j; try { j = JSON.parse(await fsp.readFile(src, 'utf8')); } catch { continue; }
    const servers = j.mcpServers && typeof j.mcpServers === 'object' ? j.mcpServers : (src.endsWith('.mcp.json') ? j : {});
    for (const [name, s] of Object.entries(servers || {})) {
      if (!s || typeof s !== 'object') continue;
      const remote = !!s.url;
      out.push({ name, transport: s.type || (remote ? 'http' : 'stdio'), remote, target: s.url || [s.command, ...(s.args || [])].join(' ').slice(0, 200), tls: remote ? /^https:/i.test(s.url) : null, source: path.relative(root, src) });
    }
  }
  return out;
}

/* ------------------------------------------------------------------ scan ------------------------------------------------------------------ */
async function scan(dir, meta = {}) {
  const root = await fsp.realpath(dir).catch(() => dir);
  const all = await walk(root);
  const { hooks, files: hookFiles } = await readHooks(root);
  const mcp = await readMcp(root);
  const inventory = [];
  const occurrences = []; // every rule hit
  let bashTool = false, network = false;

  for (const f of all) {
    const rel = path.relative(root, f);
    const relPosix = rel.split(path.sep).join('/');
    const ext = path.extname(f).toLowerCase();
    let st; try { st = await fsp.stat(f); } catch { continue; }
    const ctx = classify(relPosix, hookFiles);
    const entry = { path: relPosix, context: ctx, size: st.size, ext: ext || '(none)', executable: !!(st.mode & 0o111), worldWritable: !!(st.mode & 0o002), findings: 0, points: 0 };
    inventory.push(entry);
    if (entry.worldWritable) occurrences.push({ rule: 'world-writable', file: relPosix, line: 0, context: ctx, mention: false, excerpt: 'mode o+w' });
    if (!TEXT_EXT.has(ext) || st.size > 768 * 1024) continue;
    const text = await fsp.readFile(f, 'utf8').catch(() => '');
    if (!text) continue;
    if (/^SKILL\.md$|\/SKILL\.md$/.test(relPosix) && /allowed-tools:[^\n]*\bBash\b/.test(text)) bashTool = true;
    const lines = text.split('\n');
    const described = /\.(md|mdx|markdown|txt)$/i.test(relPosix) ? describedLines(lines) : null;
    for (const r of RULES) {
      const g = new RegExp(r.re.source, r.re.flags.includes('g') ? r.re.flags : r.re.flags + 'g');
      let m, n = 0;
      while ((m = g.exec(text)) && n < 25) {
        n++;
        if (m.index === g.lastIndex) g.lastIndex++;
        const lineNo = text.slice(0, m.index).split('\n').length;
        const line = lines[lineNo - 1] || '';
        const col = m.index - text.lastIndexOf('\n', m.index - 1) - 1;
        const codeCtx = ctx === 'hook' || ctx === 'script' || ctx === 'test';
        occurrences.push({ rule: r.id, file: relPosix, line: lineNo, context: ctx, mention: codeCtx ? isMention(line, col) : !!described?.has(lineNo), described: !codeCtx && !!described?.has(lineNo), excerpt: line.trim().slice(0, 220) });
        if (r.id === 'network-fetch' && (ctx === 'hook' || ctx === 'script')) network = true;
      }
    }
  }
  return analyze({ root, meta, inventory, occurrences, hooks, mcp, bashTool, network });
}

const WW_RULE = { id: 'world-writable', title: 'World-writable file', sev: 'medium', weight: 10, why: 'Any local user or process can change this file, including code Claude Code runs.', fix: 'chmod o-w the file.', map: { owasp: ['A05'], nist: ['AC-3', 'CM-6'], cwe: [732], stride: ['T'] } };
const ruleById = id => RULES.find(r => r.id === id) || (id === 'world-writable' ? WW_RULE : null);

function analyze({ root, meta, inventory, occurrences, hooks, mcp, bashTool, network }) {
  // Points per occurrence = weight × context multiplier × (mention discount)
  for (const o of occurrences) {
    const r = ruleById(o.rule);
    o.mult = +(CONTEXTS[o.context].mult * (o.mention ? MENTION_MULT : 1)).toFixed(3);
    o.points = +(r.weight * o.mult).toFixed(1);
  }
  // Each rule counts once, by its strongest occurrence. Everything else is evidence, not extra points.
  const rules = [];
  for (const id of [...new Set(occurrences.map(o => o.rule))]) {
    const r = ruleById(id);
    const occ = occurrences.filter(o => o.rule === id).sort((a, b) => b.points - a.points);
    const top = occ[0];
    rules.push({
      id, title: r.title, severity: r.sev, weight: r.weight, why: r.why, fix: r.fix,
      points: top.points, counted: top, occurrences: occ.slice(0, 60), total: occ.length,
      byContext: Object.fromEntries(Object.keys(CONTEXTS).map(c => [c, occ.filter(o => o.context === c).length]).filter(([, n]) => n)),
      mentionsOnly: occ.every(o => o.mention || o.context === 'docs' || o.context === 'test'),
      tags: FW.expand(r.map),
    });
  }
  rules.sort((a, b) => b.points - a.points || b.weight - a.weight);
  for (const e of inventory) {
    const occ = occurrences.filter(o => o.file === e.path);
    e.findings = occ.length; e.points = +occ.reduce((a, o) => a + o.points, 0).toFixed(1);
  }

  // Capability factors (what the package *can* do, independent of patterns)
  const scripts = inventory.filter(f => SCRIPT_EXT.has(f.ext) && f.context !== 'test').length;
  const remoteMcp = mcp.filter(m => m.remote), localMcp = mcp.filter(m => !m.remote);
  const autoEvents = [...new Set(hooks.map(h => h.event))];
  const capabilities = [];
  if (hooks.length) capabilities.push({ id: 'hooks', label: 'Registers hooks', points: Math.min(20, 10 + 2 * autoEvents.length), evidence: `${hooks.length} hook(s) on ${autoEvents.join(', ')}`, why: 'Hooks execute automatically on Claude Code events, outside the normal permission prompt.' });
  if (remoteMcp.length) capabilities.push({ id: 'mcp-remote', label: 'Remote MCP servers', points: Math.min(16, 8 * remoteMcp.length), evidence: remoteMcp.map(m => `${m.name} → ${m.target}`).join('; '), why: 'Tool calls send conversation data to a third-party endpoint, and its responses enter the model context (indirect prompt-injection surface).' });
  if (localMcp.length) capabilities.push({ id: 'mcp-local', label: 'Local MCP servers', points: Math.min(10, 5 * localMcp.length), evidence: localMcp.map(m => `${m.name}: ${m.target}`).join('; '), why: 'Starts long-running local processes with your privileges.' });
  if (scripts) capabilities.push({ id: 'scripts', label: 'Executable scripts', points: Math.min(15, Math.ceil(scripts / 2)), evidence: `${scripts} script file(s) outside tests`, why: 'More executable code means more to review and a larger attack surface.' });
  if (bashTool) capabilities.push({ id: 'bash-tool', label: 'Pre-approves the Bash tool', points: 5, evidence: 'allowed-tools includes Bash in a SKILL.md', why: 'The skill can run shell commands without a permission prompt while active.' });

  const breakdown = [
    ...capabilities.map(c => ({ kind: 'capability', factor: c.label, evidence: c.evidence, base: c.points, mult: 1, points: c.points, why: c.why })),
    ...rules.map(r => ({ kind: 'finding', rule: r.id, factor: r.title, severity: r.severity, evidence: `${r.counted.file}${r.counted.line ? `:${r.counted.line}` : ''}`, context: r.counted.context, mention: r.counted.mention, described: r.counted.described, base: r.weight, mult: r.counted.mult, points: r.points, others: r.total - 1, why: r.why })),
  ];
  const score = Math.round(breakdown.reduce((a, b) => a + b.points, 0));
  // Severity floor: a critical behaviour in executable context is never rated below high.
  const execCritical = rules.some(r => r.severity === 'critical' && ['hook', 'script', 'config', 'instruction'].includes(r.counted.context) && !r.counted.mention);
  let level = levelOf(score);
  const floorApplied = execCritical && (level === 'low' || level === 'medium');
  if (floorApplied) level = 'high';

  const contextSummary = Object.fromEntries(Object.keys(CONTEXTS).map(c => [c, inventory.filter(f => f.context === c).length]));
  const extSummary = {};
  for (const f of inventory) extSummary[f.ext] = (extSummary[f.ext] || 0) + 1;
  const discounted = occurrences.filter(o => o.mult < 0.5).length;

  const explanation = explain({ score, level, rules, capabilities, inventory, contextSummary, discounted, floorApplied });
  const threats = threatModel({ meta, rules, hooks, mcp, scripts, network, bashTool, inventory });
  const frameworks = coverage(rules, threats);

  return {
    id: idOf(root), path: root, methodVersion: METHOD_VERSION, scannedAt: new Date().toISOString(),
    score, level, floorApplied, thresholds: Object.fromEntries(LEVELS),
    files: inventory.length, scripts, hooks: hooks.length > 0, hookList: hooks, mcpServers: mcp, bashTool, network,
    capabilities, breakdown, rules, explanation, threats, frameworks,
    inventory: inventory.sort((a, b) => b.points - a.points || a.path.localeCompare(b.path)).slice(0, 1500),
    contextSummary, extSummary, contexts: CONTEXTS, mentionMultiplier: MENTION_MULT,
    // Backward-compatible flat list for compact views
    findings: rules.map(r => ({ rule: r.id, msg: r.title, severity: r.severity, file: r.counted.file, line: r.counted.line, excerpt: r.counted.excerpt, context: r.counted.context, points: r.points })),
  };
}

function explain({ score, level, rules, capabilities, inventory, contextSummary, discounted, floorApplied }) {
  const out = [];
  const t = { critical: 80, high: 50, medium: 20 };
  out.push(`Score ${score} = ${capabilities.length} capability factor(s) + ${rules.length} distinct finding type(s). Each finding type counts once, by its strongest occurrence, weighted by where it occurs.`);
  out.push(`Rated ${level.toUpperCase()} because ${level === 'low' ? `the score is below ${t.medium}` : level === 'medium' ? `the score is between ${t.medium} and ${t.high - 1}` : level === 'high' ? (floorApplied ? 'a critical behaviour appears in executable code (severity floor)' : `the score is between ${t.high} and ${t.critical - 1}`) : `the score is ${t.critical} or more`}.`);
  const top = rules.filter(r => r.points >= 10).slice(0, 3);
  if (top.length) out.push(`Biggest contributors: ${top.map(r => `${r.title.toLowerCase()} (${r.points} pts, ${CONTEXTS[r.counted.context].label.toLowerCase()}${r.counted.mention ? (r.counted.described ? ', inside text that describes attacks' : ', quoted in a string/comment') : ''})`).join('; ')}.`);
  const caps = capabilities.filter(c => c.points >= 10);
  if (caps.length) out.push(`Capabilities add ${caps.reduce((a, c) => a + c.points, 0)} pts: ${caps.map(c => c.label.toLowerCase()).join(', ')}.`);
  out.push(`${inventory.length} files inspected: ${Object.entries(contextSummary).filter(([, n]) => n).map(([c, n]) => `${n} ${CONTEXTS[c].label.toLowerCase()}`).join(', ')}.`);
  if (discounted) out.push(`${discounted} match(es) were heavily discounted because they sit in docs, tests, or inside strings/comments — typical of security tools that describe the attacks they detect.`);
  const mentionOnly = rules.filter(r => r.mentionsOnly && r.severity !== 'info');
  if (mentionOnly.length) out.push(`Likely false positives to verify: ${mentionOnly.map(r => r.title.toLowerCase()).join(', ')} — only seen in documentation, tests or quoted text.`);
  return out;
}

/* ------------------------------------------------------------- threat model ------------------------------------------------------------- */
const LV = { L: 1, M: 2, H: 3 };
const rate = (l, i) => { const v = LV[l] * LV[i]; return v >= 6 ? 'high' : v >= 3 ? 'medium' : 'low'; };
function threatModel({ meta, rules, hooks, mcp, scripts, network, bashTool, inventory }) {
  const has = id => rules.find(r => r.id === id && !r.mentionsOnly);
  const any = ids => ids.map(has).filter(Boolean);
  const execs = hooks.length > 0 || scripts > 0;
  const remote = mcp.filter(m => m.remote);
  const curated = /anthropic-plugin-directory|claude-plugins-official/.test(meta.marketplace || '');
  const T = [];
  const add = (o) => T.push({ ...o, risk: o.applicable ? rate(o.likelihood, o.impact) : 'n/a', tags: FW.expand(o.map) });

  add({ id: 'TM-01', stride: 'T', title: 'Supply-chain tampering via updates', applicable: true,
    scenario: `A compromised ${meta.kind === 'plugin' ? 'marketplace or upstream repository' : 'source repository'} ships a malicious update that Claude Code installs${execs ? ' and executes' : ' into the model context'}.`,
    evidence: [meta.marketplace ? `Source: ${meta.marketplace}${curated ? ' (listed in an Anthropic directory; listing is not a code audit)' : ''}` : meta.source ? `Source: ${meta.source}` : 'No recorded source (local or manually copied)', meta.version ? `Version ${meta.version}${meta.commit ? ` @ ${meta.commit.slice(0, 12)}` : ''}` : null].filter(Boolean),
    likelihood: curated && !any(['pipe-to-shell', 'base64-exec']).length ? 'L' : 'M', impact: execs ? 'H' : 'M',
    mitigations: ['Pin to a reviewed commit/version', 'Review the diff before running Update', 'Disable auto-update for high-impact plugins', 'Re-run this scan after every update'],
    map: { atlas: ['AML.T0010'], owaspLlm: ['LLM03'], owasp: ['A08'], nist: ['SR-3', 'SR-4', 'SR-11', 'SI-7'], csf: ['GV.SC'], ai600: ['Value Chain and Component Integration'] } });

  add({ id: 'TM-02', stride: 'E', title: 'Automatic code execution through hooks', applicable: hooks.length > 0,
    scenario: 'Hook commands run on Claude Code events with your user privileges and without a per-run permission prompt; a bug or compromise executes silently.',
    evidence: hooks.slice(0, 8).map(h => `${h.event}${h.matcher !== '*' ? ` [${h.matcher}]` : ''}: ${h.command}`),
    likelihood: any(['pipe-to-shell', 'base64-exec', 'persistence', 'sudo']).length ? 'M' : 'L', impact: 'H',
    mitigations: ['Read every hook command and the scripts it calls', 'Disable the plugin in projects that do not need it', 'Prefer project/local scope over user scope'],
    map: { atlas: ['AML.T0053', 'AML.T0011'], attack: ['T1546'], owaspLlm: ['LLM06'], nist: ['CM-7', 'AC-6'], csf: ['PR.PS'] } });

  const credRules = any(['ssh-keys', 'cred-files', 'hardcoded-secret', 'env-exfil']);
  add({ id: 'TM-03', stride: 'I', title: 'Credential and secret exposure', applicable: credRules.length > 0,
    scenario: 'Code reads credential stores, SSH keys, environment secrets or ships a hard-coded key, which can then leak through logs, network calls or the model context.',
    evidence: credRules.map(r => `${r.title} — ${r.counted.file}:${r.counted.line} (${CONTEXTS[r.counted.context].label})`),
    likelihood: credRules.some(r => ['hook', 'script'].includes(r.counted.context) && !r.counted.mention) ? 'M' : 'L', impact: 'H',
    mitigations: ['Remove credential-file access', 'Rotate any exposed secret', 'Scope tokens to least privilege', 'Keep secrets out of the model context'],
    map: { atlas: ['AML.T0055', 'AML.T0057'], attack: ['T1552.001'], owaspLlm: ['LLM02'], owasp: ['A07'], nist: ['IA-5', 'SC-28'], csf: ['PR.AA', 'PR.DS'], ai600: ['Data Privacy'] } });

  const exfilPath = (credRules.length > 0 && network) || has('env-exfil') || remote.length > 0;
  add({ id: 'TM-04', stride: 'I', title: 'Data exfiltration over the network', applicable: exfilPath,
    scenario: remote.length ? 'Conversation content, file contents and tool arguments are sent to remote MCP endpoints you do not control.' : 'Code that can read sensitive data also has network access, forming a path to send it out.',
    evidence: [...remote.map(m => `MCP ${m.name} → ${m.target}`), network ? 'Network calls in executable code' : null, has('env-exfil') ? 'Environment serialized near a network call' : null].filter(Boolean),
    likelihood: has('env-exfil') ? 'M' : 'L', impact: remote.length || credRules.length ? 'H' : 'M',
    mitigations: ['Confirm each endpoint belongs to the expected vendor', 'Avoid sharing secrets or regulated data in sessions that use these tools', 'Use an egress allowlist / proxy for high-sensitivity work'],
    map: { atlas: ['AML.T0025', 'AML.T0057'], attack: ['T1567'], owaspLlm: ['LLM02'], nist: ['AC-4', 'SC-7'], csf: ['PR.DS'], ai600: ['Data Privacy'] } });

  const injRules = any(['prompt-injection', 'hidden-unicode']);
  const indirect = remote.length > 0 || network;
  add({ id: 'TM-05', stride: 'T', title: 'Prompt injection (direct and indirect)', applicable: injRules.length > 0 || indirect,
    scenario: injRules.length ? 'Instruction text tries to override the model’s rules or hide actions from you.' : 'Web pages, API responses or MCP tool results enter the model context and may carry instructions that redirect Claude.',
    evidence: [...injRules.map(r => `${r.title} — ${r.counted.file}:${r.counted.line}`), indirect ? 'Untrusted external content can reach the model (network / remote MCP)' : null].filter(Boolean),
    likelihood: injRules.length ? 'M' : 'L', impact: bashTool || hooks.length ? 'H' : 'M',
    mitigations: ['Keep permission prompts on (never bypass)', 'Review tool calls proposed after reading external content', 'Strip hidden Unicode from instruction files'],
    map: { atlas: ['AML.T0051.000', 'AML.T0051.001', 'AML.T0054'], owaspLlm: ['LLM01'], nist: ['SI-10'], csf: ['DE.AE'], ai600: ['Information Security'], cwe: [1427] } });

  const agency = any(['sudo', 'bypass-permissions', 'rm-rf-home', 'claude-settings-write', 'persistence']);
  add({ id: 'TM-06', stride: 'E', title: 'Excessive agency / privilege escalation', applicable: agency.length > 0 || bashTool,
    scenario: 'The extension can act with more authority than its job needs — root, bypassed prompts, persistent changes or broad shell access.',
    evidence: [...agency.map(r => `${r.title} — ${r.counted.file}:${r.counted.line}`), bashTool ? 'Pre-approved Bash tool' : null].filter(Boolean),
    likelihood: agency.some(r => !r.counted.mention && ['hook', 'script', 'config'].includes(r.counted.context)) ? 'M' : 'L', impact: 'H',
    mitigations: ['Remove privilege escalation', 'Replace Bash pre-approval with narrow allow rules', 'Keep destructive operations behind explicit confirmation'],
    map: { attack: ['T1548.003', 'T1562.001'], owaspLlm: ['LLM06'], owasp: ['A01'], nist: ['AC-6', 'AC-3'], csf: ['PR.AA'], ai600: ['Human-AI Configuration'] } });

  const plain = remote.filter(m => m.tls === false);
  add({ id: 'TM-07', stride: 'S', title: 'Remote endpoint spoofing / interception', applicable: remote.length > 0 || !!has('insecure-http'),
    scenario: 'A look-alike or intercepted endpoint returns forged tool results or captures your data.',
    evidence: [...remote.map(m => `${m.name}: ${m.target} (${m.tls ? 'TLS' : 'no TLS'})`), has('insecure-http') ? 'Plain-HTTP URL in config/code' : null].filter(Boolean),
    likelihood: plain.length || has('insecure-http') ? 'M' : 'L', impact: 'M',
    mitigations: ['Require https:// endpoints', 'Verify the domain belongs to the vendor', 'Pin OAuth clients to known issuers'],
    map: { owasp: ['A02'], nist: ['SC-8'], csf: ['PR.DS'], cwe: [319] } });

  const hot = hooks.filter(h => /PreToolUse|PostToolUse|UserPromptSubmit|Notification/.test(h.event));
  add({ id: 'TM-08', stride: 'D', title: 'Session slowdown or blocking (unbounded work in hooks)', applicable: hot.length > 0,
    scenario: 'Hooks on high-frequency events run on every prompt or tool call; slow or failing hooks degrade or block Claude Code.',
    evidence: hot.map(h => `${h.event}${h.matcher !== '*' ? ` [${h.matcher}]` : ''}`),
    likelihood: 'L', impact: 'L',
    mitigations: ['Set hook timeouts', 'Disable the plugin where not needed'],
    map: { atlas: ['AML.T0029'], owaspLlm: ['LLM10'], nist: ['SI-4'], cwe: [400] } });

  add({ id: 'TM-09', stride: 'R', title: 'Unattributed actions (repudiation)', applicable: hooks.length > 0 || mcp.length > 0,
    scenario: 'Actions taken by hooks or MCP servers may not appear clearly in the transcript, making it hard to reconstruct what happened.',
    evidence: [hooks.length ? `${hooks.length} hook(s)` : null, mcp.length ? `${mcp.length} MCP server(s)` : null].filter(Boolean),
    likelihood: 'L', impact: 'M',
    mitigations: ['Keep the dashboard audit log and Claude transcripts', 'Prefer tools that log their own actions'],
    map: { owasp: ['A09'], nist: ['AU-2', 'AU-12'], csf: ['DE.CM'] } });

  return T;
}

function coverage(rules, threats) {
  const map = {};
  const addTag = (t, source) => {
    const k = `${t.fw}:${t.id}`;
    if (!map[k]) map[k] = { ...t, sources: [] };
    if (!map[k].sources.includes(source)) map[k].sources.push(source);
  };
  for (const r of rules) for (const t of r.tags) addTag(t, r.title);
  for (const th of threats.filter(x => x.applicable)) for (const t of th.tags) addTag(t, `${th.id} ${th.title}`);
  const grouped = {};
  for (const v of Object.values(map)) (grouped[v.fw] = grouped[v.fw] || []).push(v);
  for (const k of Object.keys(grouped)) grouped[k].sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
  return { labels: FW.FW_LABEL, grouped };
}

function idOf(p) { return crypto.createHash('sha1').update(path.resolve(p)).digest('hex').slice(0, 12); }

function toMarkdown(item, r) {
  const L = [];
  L.push(`# Security report: ${item.name}`, '', `- Kind: ${item.kind} · Scope: ${item.scope}${item.marketplace ? ` · Marketplace: ${item.marketplace}` : ''}`, `- Path: \`${r.path}\``, `- Scanned: ${r.scannedAt} (method v${r.methodVersion})`, `- **Rating: ${r.level.toUpperCase()} — score ${r.score}** (low <20 · medium 20–49 · high 50–79 · critical ≥80)`, '');
  L.push('## Why this rating', '', ...r.explanation.map(x => `- ${x}`), '');
  L.push('## Score breakdown', '', '| Factor | Evidence | Base | × Context | Points |', '|---|---|---:|---:|---:|');
  for (const b of r.breakdown) L.push(`| ${b.factor} | ${String(b.evidence).replace(/\|/g, '\\|').slice(0, 120)}${b.context ? ` (${b.context}${b.mention ? (b.described ? ', described' : ', quoted') : ''})` : ''} | ${b.base} | ${b.mult} | ${b.points} |`);
  L.push(`| **Total** | | | | **${r.score}** |`, '');
  L.push('## Threat model (STRIDE)', '', '| ID | STRIDE | Threat | L | I | Risk |', '|---|---|---|---|---|---|');
  for (const t of r.threats.filter(t => t.applicable)) L.push(`| ${t.id} | ${t.stride} | ${t.title} | ${t.likelihood} | ${t.impact} | ${t.risk} |`);
  L.push('');
  for (const t of r.threats.filter(t => t.applicable)) {
    L.push(`### ${t.id} ${t.title}`, '', t.scenario, '', ...t.evidence.map(e => `- Evidence: ${e}`), ...t.mitigations.map(m => `- Mitigation: ${m}`), `- Mapped to: ${t.tags.map(x => `${x.id}${x.name ? ` (${x.name})` : ''}`).join(', ')}`, '');
  }
  L.push('## Findings', '');
  for (const f of r.rules) {
    L.push(`### ${f.title} — ${f.severity} · ${f.points} pts`, '', f.why, '', `Fix: ${f.fix}`, '', `Mapped to: ${f.tags.map(x => `${x.id}${x.name ? ` (${x.name})` : ''}`).join(', ')}`, '');
    for (const o of f.occurrences.slice(0, 15)) L.push(`- \`${o.file}${o.line ? `:${o.line}` : ''}\` [${o.context}${o.mention ? (o.described ? ', described' : ', quoted') : ''}] ${o.points} pts — \`${o.excerpt.replace(/`/g, "'").slice(0, 140)}\``);
    if (f.total > 15) L.push(`- …and ${f.total - 15} more`);
    L.push('');
  }
  L.push('## Framework coverage', '');
  for (const [fw, list] of Object.entries(r.frameworks.grouped)) L.push(`**${r.frameworks.labels[fw]}:** ${list.map(t => `${t.id}${t.name && t.fw !== 'ai600' ? ` ${t.name}` : ''}`).join('; ')}`, '');
  L.push('---', '_Heuristic static analysis. It highlights what to review; it cannot prove a package is safe or malicious._');
  return L.join('\n');
}

module.exports = { scan, idOf, toMarkdown, readHooks, readMcp, RULES, CONTEXTS, LEVELS };
