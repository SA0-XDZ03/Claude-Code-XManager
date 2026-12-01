<div align="center">

<img src="public/favicon.svg" width="72" height="72" alt="Claude Code Manager logo">

<p align="center"><a href="https://clearpointgt.in/"><img src="public/brand/cpgt-logo.png" alt="Clearpoint Global Technologies" width="260"></a></p>

# Claude Code Manager

**One local dashboard for everything Claude Code installs and remembers.**
Plugins, skills, marketplaces, chats and workspaces: browse, install, update, repair and remove them from one place. You sign in with your Claude account.

![Node](https://img.shields.io/badge/node-%E2%89%A520-387500?style=flat-square)
![Dependencies](https://img.shields.io/badge/dependencies-0-5fbf00?style=flat-square)
![Sign in](https://img.shields.io/badge/sign--in-Claude%20SSO-448d00?style=flat-square)
![Runs on](https://img.shields.io/badge/runs-127.0.0.1%20only-2c5e00?style=flat-square)
![License](https://img.shields.io/badge/license-MIT-204800?style=flat-square)

[Quick start](#-quick-start) ·
[Features](#-features) ·
[Sign in with Claude](#-sign-in-with-claude) ·
[claude.ai chats](#-claudeai-chats-import--auto-sync) ·
[Security](#-security-model) ·
[Configuration](#%EF%B8%8F-configuration) ·
[API](#-http-api) ·
[Troubleshooting](#-troubleshooting)

</div>

---

## ✨ Highlights

- **Full lifecycle management.** Install, update, repair, enable/disable and uninstall plugins, skills and marketplaces, at **user**, **project** or **local** scope.
- **Sign in with Claude.** Single sign-on with the Claude account Claude Code already uses. There are no passwords and no tokens to copy.
- **Three roles.** *viewer*, *operator* and *admin*, set per Claude account, with an optional same-organization restriction.
- **Every chat in one place.** Search Claude Code sessions in full text, rename them, export them and resume them. Import your claude.ai conversations and keep them synced automatically from a folder.
- **Workspace control.** Edit `CLAUDE.md`, `settings.json` and `.mcp.json`, change folder trust, and clean up old histories.
- **Hard to break things by accident.** Deletes go to a trash you can restore from, config is backed up before every change, destructive actions need typed confirmation, and every action is audit-logged.
- **Security operations dashboard**: an explainable risk score per skill and plugin, a STRIDE threat model, mappings to MITRE ATLAS, MITRE ATT&CK, OWASP Top 10 for LLM Apps (2025), OWASP Top 10, NIST SP 800-53, NIST CSF 2.0, NIST AI 600-1 and CWE, plus review tracking and Markdown/JSON reports.
- **No dependencies, no build step.** You need Node 20+ and the `claude` CLI. Fonts are bundled; nothing loads from a CDN.

---

## 🚀 Quick start

```bash
git clone <this-repo-url> Claude-Code-Manager-GUI
cd Claude-Code-Manager-GUI
npm start
```

Open **http://127.0.0.1:4317** and click **Sign in with Claude**. The first Claude account to sign in becomes the **admin**.

> If Claude Code isn't signed in on this machine yet, the sign-in page asks you to run `claude auth login` (or `claude auth login --sso` for organization SSO). When you've done that, the page continues on its own.

---

## 📦 Requirements

| Requirement | Version | Check |
|---|---|---|
| Node.js | **20 or newer** | `node -v` |
| Claude Code CLI | any recent version | `claude --version` |
| Signed-in Claude account | Claude subscription or Console | `claude auth status` |
| git | only for installing skills from repos | `git --version` |

Runs on **Linux**, **macOS** and **Windows via WSL2**.

---

## 🧰 Installation methods

<details open>
<summary><b>1. Clone and run (recommended)</b></summary>

```bash
git clone <this-repo-url> Claude-Code-Manager-GUI
cd Claude-Code-Manager-GUI
npm start              # production
npm run dev            # auto-restarts when server files change
```
There is nothing to `npm install`: the project has zero dependencies.
</details>

<details>
<summary><b>2. Download a ZIP</b></summary>

Download the repository as a ZIP, extract it, then:
```bash
cd Claude-Code-Manager-GUI
node server/index.js
```
</details>

<details>
<summary><b>3. Run in the background (systemd user service, Linux or WSL with systemd)</b></summary>

```bash
mkdir -p ~/.config/systemd/user
cat > ~/.config/systemd/user/claude-code-manager.service <<'EOF'
[Unit]
Description=Claude Code Manager dashboard

[Service]
WorkingDirectory=%h/Claude-Code-Manager-GUI
ExecStart=/usr/bin/env node server/index.js
Environment=PATH=%h/.local/bin:/usr/local/bin:/usr/bin:/bin
Restart=on-failure

[Install]
WantedBy=default.target
EOF
systemctl --user daemon-reload
systemctl --user enable --now claude-code-manager
journalctl --user -u claude-code-manager -f     # logs
```
Make sure `PATH` includes the folder that holds the `claude` binary (`which claude`).
</details>

<details>
<summary><b>4. Quick background run (no service manager)</b></summary>

```bash
nohup npm start > ~/.claude-manager/server.log 2>&1 &
```
</details>

<details>
<summary><b>5. Shell alias</b></summary>

```bash
echo 'alias ccm="node ~/Claude-Code-Manager-GUI/server/index.js"' >> ~/.bashrc
ccm
```
</details>

**WSL users:** open `http://localhost:4317` in your Windows browser. WSL forwards localhost automatically.

### Uninstall
```bash
systemctl --user disable --now claude-code-manager 2>/dev/null
rm -rf ~/Claude-Code-Manager-GUI      # the app
rm -rf ~/.claude-manager              # its data: access list, audit log, trash, backups, imported claude.ai chats
```
Uninstalling doesn't touch Claude Code or anything in `~/.claude`.

---

## ▶️ Running

| Command | What it does |
|---|---|
| `npm start` | Start the dashboard on `http://127.0.0.1:4317` |
| `npm run dev` | Start with auto-restart on server changes (`node --watch`) |
| `npm run reset-access` | Clear the Claude-account access list. The next Claude sign-in becomes the admin. Restart the dashboard afterwards. |
| `CCM_PORT=8080 npm start` | Use a different port |

At startup the server loads the plugin catalog (about 15 seconds the first time) and caches it on disk, so later starts are instant.

---

## 🧩 Features

### Overview
A summary of your setup: plugin, skill, marketplace, chat and workspace counts, items that need repair, broken marketplaces, missing workspace folders, recent chats and recent dashboard activity.

### 🔌 Plugins
| Action | Details | Role |
|---|---|---|
| **Browse** | Search the full catalog from every marketplace (thousands of plugins), 50 per page | viewer |
| **Install** | Choose a scope: **user** (all projects), **project** (shared through the repo) or **local** (this repo, just you) | operator |
| **Details** | Version, scope, every place it's installed, MCP servers, component inventory (`claude plugin details`), manifest, size, health, security scan | viewer |
| **Enable / Disable** | Per scope, with one toggle | operator |
| **Update** | `claude plugin update` | operator |
| **Repair** | Reinstalls in place and **keeps the plugin's saved data**. Use it when files or the manifest are missing. | operator |
| **Validate** | `claude plugin validate` on the install folder | operator |
| **Uninstall** | Optionally keep the plugin's data; requires typed confirmation | admin |
| **Select many** | A checkbox on every installed plugin, plus *select all shown* in the header (it follows your filters). A bar shows how many are selected, including any hidden by the current filter. | viewer |
| **Bulk uninstall** | Uninstall every selected plugin in **one ordered background job**: each item is logged as `[3/12] … ok` or `FAILED`, a failure doesn't stop the rest, and you can keep each plugin's data. Requires typing `uninstall N plugins`. | admin |
| **Bulk enable / disable** | Same, for enabling or disabling the selection | operator |
| **Export** | All installed plugins, or only the selected ones (see [Export](#-export-inventory)) | viewer |

Every plugin operation runs the real `claude plugin …` command as a **background job**. The job tray (bottom right) shows live output and the exit status.

### ⭐ Skills
| Action | Details | Role |
|---|---|---|
| **List** | User skills (`~/.claude/skills`), project skills (`<workspace>/.claude/skills`) and read-only skills bundled in plugins | viewer |
| **Create** | Form with name, description, scope and instructions; writes a valid `SKILL.md` | operator |
| **Edit** | Built-in `SKILL.md` editor. Frontmatter is checked and the previous version is kept as `SKILL.md.bak`. | operator |
| **Install from source** | `owner/repo`, an HTTPS or git URL, or a local folder, with an optional sub-folder. Finds every `SKILL.md`, **risk-scans each one**, copies them in and records the source. | operator |
| **Update** | `git pull` for git checkouts; otherwise reinstalls from the recorded source. The old copy goes to trash and comes back automatically if the update fails. | operator |
| **Repair** | Adds missing frontmatter, fixes a name that doesn't match the folder, adds a placeholder description, renames a lone `.md` to `SKILL.md`, removes world-writable permissions | operator |
| **Enable / Disable** | Writes `skillOverrides` in `~/.claude/settings.local.json`; plugin skills are included | operator |
| **Security scan** | On demand, per skill | viewer |
| **Delete** | Moves the folder to trash | admin |

### 📤 Export inventory
**Export** on the Plugins, Skills and Marketplaces pages (and **Export selected** in the plugin bulk bar) opens one dialog:

| Include | What you get |
|---|---|
| **Installed plugins** | id, name, marketplace, version, scope, project, enabled, description, **category**, keywords, author, **source** (repo / URL + commit), homepage, repository, licence, install path and dates, and every component it ships: **sub-agents** (name, description, model, tools), **commands**, **bundled skills**, **hooks** (event, matcher, command), **MCP servers** (local or remote, target) and LSP servers |
| **Skills** | User, project and plugin skills: description, scope, plugin / project, enabled, version, licence, allowed tools, source, problems, path |
| **Marketplaces** | Source, owner, description, plugins available / installed, categories, health, last update |
| **Catalog** | Every plugin your marketplaces offer, installed or not |
| **SKILL.md files** | Copies each exported skill's `SKILL.md` into `skills/<user \| project/<name> \| plugin/<plugin>>/<skill>/SKILL.md` |

Formats: **Excel** (`.xlsx`: a Summary sheet plus one sheet per type, and a *Plugin components* sheet listing every sub-agent, command, skill, hook and MCP server; frozen header row and filters on every sheet), **PDF** (landscape tables, one section per type, with the components of each plugin), **ZIP bundle** (`inventory.json` + `inventory.md` + `inventory.xlsx` + one CSV per type, plus SKILL.md files), **JSON**, **Markdown** report, or **CSV** (one type → a `.csv`, several → a ZIP of CSVs). CSVs open directly in Excel, Numbers or Google Sheets (UTF-8 with BOM; cells starting with `= + - @` are escaped to block formula injection). Categories come from marketplace manifests or, failing that, Claude Code's own directory cache, so some plugins have none. Every export is recorded in the audit log.

### 🏪 Marketplaces
| Action | Details | Role |
|---|---|---|
| **List** | Source, plugin count, installed count, health, last update | viewer |
| **Browse** | Click a marketplace to see its plugins and install them | viewer |
| **Add** | `owner/repo`, a git or HTTPS URL, or a local path; declared at user, project or local scope | operator |
| **Update** | One, or all at once | operator |
| **Repair** | Updates it, or removes and re-adds it from its recorded source if the checkout is missing | operator |
| **Remove** | Requires typed confirmation | admin |

### 💬 Chats: Claude Code
| Action | Details | Role |
|---|---|---|
| **Browse and search** | Every session in `~/.claude/projects`, filtered by workspace, with **full-text search across transcripts** | viewer |
| **Read** | Full transcript with an optional view of tool calls and results; model, cost, git branch, linked PRs | viewer |
| **Resume** | Copy the exact `cd … && claude --resume <id>` command | viewer |
| **Rename** | Writes Claude Code's own `custom-title` record, so the new name also shows in `claude --resume` | operator |
| **Export** | Markdown or JSON | viewer |
| **Delete** | Moves the transcript and its side files to trash. Refuses if the session was active in the last 2 minutes. | admin |

### 🌐 Chats: claude.ai (online)
Import, auto-sync, search, read, rename locally, export (Markdown, JSON, or everything as one JSON file) and remove. See [claude.ai chats](#-claudeai-chats-import--auto-sync).

### 📁 Workspaces
| Action | Details | Role |
|---|---|---|
| **List** | Every folder Claude Code knows about: trust, git, config files, plugins, project skills, chat count, last activity. Flags folders that no longer exist and orphaned histories. | viewer |
| **Create** | Creates the folder (inside your home directory), `CLAUDE.md` and `.claude/settings.json`, and registers it with Claude Code. Existing files are never overwritten. | operator |
| **Edit files** | `CLAUDE.md`, `.claude/settings.json`, `.claude/settings.local.json`, `.mcp.json`. JSON is validated before saving and a `.bak` is kept. | operator |
| **Trust** | Toggle whether Claude Code skips the "trust this folder" prompt | admin |
| **Remove** | **Forget** (unregister), **Delete history** (to trash), or **both**. The project folder itself is **never** deleted. | admin |

### 🛡️ Security

| Tab | What it does |
|---|---|
| **Accounts & roles** | The Claude accounts allowed to sign in and their roles; add, change or remove accounts |
| **Posture** | Fleet view of every user skill, project skill and installed plugin: counts per risk level, review progress, STRIDE totals, OWASP LLM Top 10 coverage, MITRE ATLAS techniques observed, the most common findings, every hook that auto-runs and every remote MCP endpoint (with TLS status). Every bar is clickable and opens the filtered findings. |
| **Findings** | Filterable table (risk, kind, review status, finding type, OWASP LLM ID, search). Click a row for the full report. |
| **Audit log** | Who did what, when, to what, and with what result |
| **Trash** | Restore deleted skills, chats and workspace histories to their original location, or purge them permanently |
| **Policy** | Typed confirmations, blocking high- and critical-risk skill installs, workspace-folder creation, same-organization restriction |

**Item report** (click any item; also linked from every plugin and skill drawer):

| Tab | Answers |
|---|---|
| **Summary** | The score on a gauge with the thresholds, why it got this rating in plain sentences, what the package can do (files, scripts, hooks, MCP servers, network, Bash), each hook's event and command, each MCP server's transport and TLS, provenance (marketplace, version, commit) |
| **How the score works** | Every point, line by line: factor, evidence (`file:line`), base weight × context multiplier = points, and the total |
| **Findings** | One card per finding type: severity, why it matters, how to fix it, framework tags (click to open the official page), and every occurrence with its execution context |
| **Threat model** | STRIDE threats TM-01…TM-09 with likelihood × impact heat map, a trust-boundary diagram, scenario, evidence, mitigations and mappings for each |
| **Frameworks** | Every ATLAS / ATT&CK / OWASP / NIST / CWE / STRIDE item the package maps to and what triggered it |
| **Files** | The full inventory (that's what "112 files" means): each file's context, type, size, exec / world-writable flags, matches and points; filter by context |
| **Review** | Record *accepted*, *mitigated* or *needs action* with a note; disable the plugin/skill; download the report as **PDF**, Markdown or JSON |

#### 📄 Deep security report (PDF)

**Security → Posture → Deep report (PDF)** builds one document for the whole machine:

1. **Executive summary**: items and files scanned, counts per risk level, review progress, hooks and remote MCP endpoints, items that combine credential access with a network path.
2. **All items, highest risk first**: score, level, top findings, high-risk threats and review status.
3. **Fleet posture**: STRIDE totals and per-threat counts, OWASP LLM Top 10 (2025), MITRE ATLAS techniques, most common findings, hooks that auto-run, remote MCP endpoints with TLS status.
4. **Item details**: for each medium/high/critical item (or every item), the full report: gauge, why-this-rating, capabilities, score breakdown, findings with `file:line` evidence, STRIDE heat map and threats, framework mappings and, optionally, the file inventory.
5. **Appendix**: the scoring method, context multipliers and every rule with its framework mappings.

The PDF has bookmarks, page numbers and clickable framework links. Each item's own report can also be downloaded as PDF from its drawer. Generation is audit-logged.

#### How a score is calculated (method v3)

```
score = capability points + Σ over finding types ( rule weight × context multiplier of its strongest occurrence )
```

- **Capabilities** — hooks `min(20, 10 + 2×events)`, remote MCP `8` each (max 16), local MCP `5` each (max 10), scripts `⌈n/2⌉` (max 15), Bash pre-approved `5`.
- **Each finding type counts once**, by its strongest occurrence. 40 matches of the same pattern don't make something 40× riskier; the other matches are shown as evidence.
- **Context multipliers** — hook code `1.0`, config `1.0`, scripts `0.8`, instructions (SKILL.md, agents, commands) `0.7`, other files `0.4`, tests `0.2`, docs `0.15`.
- **Mentions are discounted** (`× 0.35`): patterns inside strings or comments in code, and Markdown that *describes* attacks (detection lists, examples introduced by "e.g.", "flag", "malicious"…, and code fences in files that catalogue attacks). Security tools quote the attacks they detect; this stops them looking like malware. Cue words are only read from prose, never from URLs or code spans.
- **Levels** — low `< 20` · medium `20–49` · high `50–79` · critical `≥ 80`.
- **Severity floor** — a critical behaviour (pipe-to-shell, hidden payload, SSH keys, home deletion…) in hook code, scripts, config or instructions, not discounted as a mention, is never rated below **high**.
- Reviews remember the score and method version; when either changes the review is marked **changed since review**.

---

## 🔐 Sign in with Claude

Sign in with Claude, or with your organization's [single sign-on](#-single-sign-on-oidc). There are no local passwords and no API tokens.

```mermaid
sequenceDiagram
    autonumber
    actor You
    participant UI as Dashboard (browser)
    participant S as Dashboard server (127.0.0.1)
    participant CC as Claude Code CLI
    participant A as Anthropic (OAuth)

    Note over CC,A: once per machine: claude auth login
    CC->>A: OAuth sign-in in your browser
    A-->>CC: Claude account session (stored by Claude Code)

    You->>UI: Open dashboard
    UI->>S: GET /api/auth/claude/status
    S->>CC: claude auth status --json
    CC-->>S: email · organization · plan
    S-->>UI: "Continue as you@example.com"
    You->>UI: Sign in with Claude
    UI->>S: POST /api/auth/claude
    S->>S: email on the access list? organization allowed?
    S-->>UI: HttpOnly session cookie (12 h)
    loop every minute
        S->>CC: still signed in as the same account?
    end
```

**How it works**

1. Claude Code holds the Claude login. You create it with `claude auth login`, which uses Anthropic's own OAuth (or `--sso` for organization SSO).
2. The dashboard asks Claude Code **which account** is signed in. It only reads the email, organization and plan; it never sees a password, cookie or token.
3. That email must be on the dashboard's **access list**. The first account to sign in is added automatically as **admin**.
4. The session is **re-checked every minute**. If Claude Code signs out or switches to a different account, the dashboard session ends too.

**Roles**

| Role | Can do |
|---|---|
| `viewer` | Browse everything, export chats, run security scans |
| `operator` | Everything a viewer can, plus install, update, enable/disable, repair, create and edit, import chats, restore from trash |
| `admin` | Everything an operator can, plus uninstall, delete, remove marketplaces, forget workspaces, change trust, purge trash, manage accounts and policy |

**Adding people.** Go to **Security → Accounts & roles → Add Claude account**, enter their Claude email and pick a role. They sign in on this machine with their own Claude account (`claude auth login`), then click **Sign in with Claude**.

**Organization lock.** Turn on **Policy → Restrict to my Claude organization** to accept only Claude accounts from the same organization as an admin.

**Locked out?** Run `npm run reset-access` and restart. The next Claude account to sign in becomes the admin. Your data, trash and audit log are kept.

> **Threat model, in plain words:** the dashboard trusts the Claude account signed in to Claude Code **for the OS user running the server**. Anyone who can already use your OS account can use Claude Code as you, and the dashboard doesn't change that. The server listens only on `127.0.0.1`. On a machine shared with other people, run it under your own OS account and don't expose the port.

---

## 🔑 Single sign-on (OIDC)

Besides Claude sign-in, people can sign in with your organization's identity provider. Admins set it up under **Security → Single sign-on**.

1. In your identity provider, create a **Web / OpenID Connect** application.
2. Register this redirect URI: `http://127.0.0.1:4317/api/auth/sso/callback` (use your `CCM_PORT`).
3. Copy the client ID (and secret, if the app has one) into the dashboard, set the issuer, **Save**, then **Test connection**.

| Provider | Issuer URL |
|---|---|
| Google Workspace | `https://accounts.google.com` |
| Microsoft Entra ID | `https://login.microsoftonline.com/<tenant-id>/v2.0` |
| Okta | `https://<your-domain>.okta.com` (or a custom authorization server) |
| Auth0, Keycloak, others | The issuer from the provider's `/.well-known/openid-configuration` |

- **Flow:** authorization code with PKCE (S256), `state` and `nonce`. The ID token's signature is checked against the provider's JWKS (RS/PS/ES256–512; `none` and HMAC are refused), along with issuer, audience, `azp`, expiry and nonce.
- **Who gets in:** the email must be on **Accounts & roles**, unless **New users** auto-adds people from the **allowed domains** as viewer or operator. Admins are always added by an admin.
- **Require single sign-on** hides and refuses "Sign in with Claude". Sign in with SSO once before you turn it on.
- The settings, including the client secret, are stored in `~/.claude-manager/sso.json` (mode 600). The secret is never sent back to the browser.

---

## 🌐 claude.ai chats: import and auto-sync

claude.ai has **no public API** for reading chat history. A "live" connection would mean storing your claude.ai session cookie and calling undocumented endpoints. That's insecure, against the terms of service, and breaks without warning, so this dashboard doesn't do it. It uses the **official data export** instead:

1. On claude.ai, go to **Settings → Privacy → Export data**.
2. Download the `.zip` from the email link.
3. Either:
   - **Import manually.** Drag the zip (or `conversations.json`) onto **Chats → claude.ai**.
   - **Use auto-sync.** Turn it on, choose a folder to watch (default `~/Downloads`) and an interval. Any new claude.ai export that lands there is imported automatically.

Imports **merge by conversation ID** and keep the newest copy, so importing the same export twice never creates duplicates. Renames are stored locally and survive re-imports. Imported data lives in `~/.claude-manager/claude-ai/` with file mode `600`. No claude.ai credentials are ever stored.

---

## 🛡️ Security model

| Protection | How |
|---|---|
| **Local only** | Binds to `127.0.0.1`; requests with any other `Host` header are rejected (blocks DNS rebinding) |
| **Authentication** | Sign in with Claude, re-checked every minute |
| **Authorization** | Three roles checked on the server for every endpoint |
| **CSRF** | Every write needs a custom `X-CCM` header, and cross-origin `Origin` headers are rejected. Cookies are `HttpOnly; SameSite=Strict`. |
| **XSS** | A strict Content-Security-Policy (no inline scripts or styles); the UI never builds HTML from data |
| **Injection** | Shell commands use argument arrays, never string concatenation; names, scopes, IDs and sources are validated; file paths are confined to their parent folder |
| **Mistakes** | Typed confirmation for destructive actions; deletes go to trash; `~/.claude.json` and settings are backed up before every change; `.bak` copies are kept on edits |
| **Accountability** | Every sign-in and change is recorded in `~/.claude-manager/audit.jsonl` |
| **Supply chain** | Skills installed from a source are risk-scanned first; a policy can block high/critical installs; every package gets a threat model and framework mapping |

The **security scan** is a static, explainable heuristic. It tells you what's worth reading and why; it can't prove a package is safe, and a low score is not a guarantee. Every point traces back to a file and line, so you can verify it.

---

## ⚙️ Configuration

| Environment variable | Default | Purpose |
|---|---|---|
| `CCM_PORT` | `4317` | Port to listen on |
| `CCM_HOST` | `127.0.0.1` | Interface to bind (keep it local) |
| `CCM_DATA_DIR` | `~/.claude-manager` | Where the dashboard keeps its own data |
| `CLAUDE_CONFIG_DIR` | `~/.claude` | Claude Code's config folder |
| `CLAUDE_BIN` | `claude` | Path to the Claude Code CLI |

### Where data lives

| Path | Contents |
|---|---|
| `~/.claude-manager/config.json` | Access list (Claude emails and roles) and policy, mode `600` |
| `~/.claude-manager/audit.jsonl` | Audit log |
| `~/.claude-manager/trash/` | Restorable deletions |
| `~/.claude-manager/backups/` | Timestamped copies of `~/.claude.json` and settings files |
| `~/.claude-manager/claude-ai/` | Imported claude.ai conversations and auto-sync state |
| `~/.claude-manager/catalog-cache.json` | Plugin catalog cache |
| `~/.claude-manager/security-reviews.json` | Security review decisions (status, note, who, when, score at review) |

---

## 🎨 Design system

- **Font:** [Figtree](https://github.com/erikdkennedy/figtree), a variable font bundled in `public/fonts` under the SIL OFL, with **Arial** as the fallback.
- **Colors:** the `cffy` palette. Primary green `#5fbf00` → `#204800`, light surfaces `#f6ffe8` → `#b9beb3`, success `#12c233`, warning `#e09a00`, danger `#ec2622`, info `#1f93e6`. All tokens are defined at the top of `public/app.css`.
- **Contrast:** text and buttons use the darker steps (for example `primary-a30` `#387500` behind white text) so they stay readable. `primary-a0` is the brand and highlight colour.
- **Themes:** light, and a dark theme derived from the same palette. It follows your OS setting, or use the **Theme** toggle.

**Design system v1.0 export.** One self-contained HTML file (fonts embedded, no scripts, works offline) documenting the whole visual language: principles, colour palette with contrast against white and black, semantic tokens resolved in light and dark, WCAG contrast of every text/background pair the components use, typography and type scale, spacing, radius, elevation, z-index layers, layout and breakpoints, motion, all icons, **every component rendered live in both themes with its HTML**, patterns, the `app.js` UI helpers, content and voice, a CSS class index and the full token reference. It is generated from `public/app.css` and `public/app.js`, so it never drifts from the app.

- In the dashboard: sidebar → **Design system**.
- From the command line: `npm run design-system` → `docs/design-system/claude-code-manager-design-system-v1.0.html`.

Alignment with the corporate CPGT design system is planned; see [`TODO.md`](TODO.md).

---

## 🔌 HTTP API

Every endpoint is under `/api`. Writes are `POST` with a JSON body and need the `X-CCM: 1` header plus a signed-in session cookie.

<details>
<summary><b>Show all endpoints</b></summary>

| Method | Path | Role | Purpose |
|---|---|---|---|
| GET | `/auth/claude/status` | none | Which Claude account is signed in on this machine |
| POST | `/auth/claude` | none | Sign in with Claude |
| POST | `/logout` | none | End the session |
| GET | `/me` | none | Current user, role, plan, policy |
| GET | `/overview` | viewer | Dashboard summary |
| GET | `/plugins` · `/plugins/available` · `/plugins/detail` | viewer | Installed, catalog, details |
| POST | `/plugins/install` · `update` · `enable` · `disable` · `repair` · `validate` | operator | Plugin jobs |
| POST | `/plugins/uninstall` | admin | Uninstall |
| POST | `/plugins/uninstall-bulk` | admin | `{ items: [{ id, scope, projectPath }], keepData, confirm: "uninstall N plugins" }` → one job |
| POST | `/plugins/toggle-bulk` | operator | `{ items, enabled }` → one job |
| POST | `/export` | viewer | `{ types: [plugins, skills, marketplaces, catalog], format: zip\|json\|md\|csv\|xlsx\|pdf, skillFiles, ids? }` → file download |
| GET | `/marketplaces` | viewer | List |
| POST | `/marketplaces/add` · `update` · `repair` | operator | Manage |
| POST | `/marketplaces/remove` | admin | Remove |
| GET | `/skills` · `/skills/one` | viewer | List, read |
| POST | `/skills/scan` | viewer | Security scan of one skill |
| POST | `/skills/create` · `save` · `toggle` · `repair` · `install` · `update` | operator | Manage |
| POST | `/skills/delete` | admin | Move to trash |
| GET | `/chats` · `/chats/one` · `/chats/export` | viewer | Claude Code sessions |
| POST | `/chats/rename` | operator | Rename |
| POST | `/chats/delete` | admin | Move to trash |
| GET | `/claudeai` · `/claudeai/one` · `/claudeai/export` · `/claudeai/sync` | viewer | claude.ai chats |
| POST | `/claudeai/import` (raw body) · `rename` · `sync` · `sync/run` | operator | Import and sync |
| POST | `/claudeai/delete` | admin | Remove local copies |
| GET | `/workspaces` · `/workspaces/one` | viewer | List, read |
| POST | `/workspaces/create` · `save` | operator | Create, edit files |
| POST | `/workspaces/trust` · `delete` | admin | Trust, remove |
| GET | `/jobs` · `/jobs/:id` | viewer | Background jobs and output |
| GET | `/security/users` | admin | Access list |
| POST | `/security/users` · `users/update` · `users/delete` | admin | Manage accounts |
| GET / POST | `/security/policy` | viewer / admin | Read / change policy |
| GET | `/security/audit` | viewer | Audit log |
| GET | `/security/posture[?refresh=1]` | viewer | Fleet posture: aggregates + one row per item |
| GET | `/security/item?id=[&refresh=1]` | viewer | Full report for one item: score breakdown, findings, threats, frameworks, files, review |
| GET | `/security/report?id=&format=md\|json\|pdf` | viewer | Download one item's report |
| GET | `/security/fleet-report?detail=risky\|all[&files=1][&refresh=1]` | viewer | Deep security report for every item (PDF) |
| GET | `/design-system` | viewer | Design system v1.0 as one HTML file |
| POST | `/security/review` | operator | `{ id, status: accepted\|mitigated\|needs-action\|unreviewed, note }` |
| GET | `/origins/plugins` | viewer | Every plugin from every source, with origin, scope, loaded state and running Claude sessions |
| POST | `/origins/plugins/remove` | admin | `{ key, confirm, purgeCache }`: remove one entry the way its origin requires |
| POST | `/origins/plugins/toggle` | operator | `{ key, enabled }`: enable/disable, or decline/allow an account plugin |
| POST | `/origins/plugins/remove-bulk` | admin | `{ keys[], confirm: "remove N plugins" }` |
| GET | `/xdr/plan?id=` | viewer | Response plan for an item: contain / remove / fix / harden / manual actions |
| POST | `/xdr/apply` | operator* | `{ id, actions[], confirm, markMitigated }` (*each action checks its own role) |
| POST | `/xdr/contain` | admin | `{ ids[], confirm: "contain N items" }`: disable many items |
| GET | `/xdr/history` | viewer | Recorded responses |
| POST | `/xdr/undo` | admin | `{ rid }`: reverse a response |
| GET | `/auth/sso/status` | none | Whether SSO is on and required |
| GET | `/auth/sso/start`, `/auth/sso/callback` | none | Browser redirects of the OIDC flow |
| GET/POST | `/security/sso` | admin | Read / save SSO settings (secret is write-only) |
| POST | `/security/sso/test` | admin | Fetch the provider's discovery document and keys |
| GET | `/trash` | viewer | Trash contents |
| POST | `/trash/restore` / `/trash/purge` | operator / admin | Restore / purge |

</details>

---

## 🏗️ Architecture

```mermaid
flowchart LR
    B[Browser UI<br/>public/app.js] -- fetch + cookie --> S[Node server<br/>server/index.js]
    S --> AU[auth.js<br/>Claude SSO · roles]
    S --> PL[plugins.js] --> CLI[(claude CLI)]
    S --> SK[skills.js] --> FS[(~/.claude/skills<br/>project/.claude/skills)]
    S --> CH[chats.js] --> PR[(~/.claude/projects)]
    S --> CA[claudeai.js] --> ZIP[(claude.ai export .zip)]
    S --> WS[workspaces.js] --> CJ[(~/.claude.json)]
    S --> SEC[security.js · audit.js · trash]
    AU --> CLI
```

```
server/
  index.js            HTTP server: routes, roles, CSRF, CSP, static files
  lib/auth.js         Sign in with Claude, access list, sessions, policy
  lib/plugins.js      plugins + marketplaces (claude CLI, cached catalog)
  lib/skills.js       skills: create / edit / install / update / repair / enable
  lib/chats.js        Claude Code transcripts: list / search / read / rename / delete
  lib/claudeai.js     claude.ai export import + folder auto-sync
  lib/workspaces.js   workspaces: list / create / edit / trust / remove
  lib/security.js     scanner: inventory → context → rules → score → STRIDE threat model
  lib/frameworks.js   MITRE ATLAS / ATT&CK, OWASP, NIST, CWE catalogues and links
  lib/secops.js       fleet posture, per-item reports, reviews
  lib/inventory.js    inventory export: plugin components, skills, marketplaces → JSON / Markdown / CSV / Excel / PDF / ZIP
  lib/reports.js      PDF security reports (item + deep fleet report) and inventory PDF / Excel
  lib/pdf.js          dependency-free PDF writer: text, tables, pills, links, bookmarks, page numbers
  lib/xlsx.js         dependency-free Excel (.xlsx) writer: styled header, frozen panes, filters
  lib/designsystem.js design system v1.0 HTML export, generated from app.css / app.js
  lib/jobs.js         background CLI jobs
  lib/audit.js        audit log
  lib/fsutil.js       atomic writes, backups, trash, path safety, frontmatter
  lib/zip.js          minimal zip reader (claude.ai exports) and writer (inventory bundles)
public/
  index.html · app.js · app.css · favicon.svg · fonts/
```

---

## 🧪 Tests

```bash
npm test
```

Runs `test/*.test.js` with Node's built-in test runner (no dependencies):

- **Unit**: PDF writer (wrapping, pagination, valid cross-reference table), Excel writer (package parts, frozen header, filters, formula-like text stays text), zip round trip, path safety, the security scanner, report builders, design-system colour resolution and contrast.
- **Integration**: starts the real server on a random port with a temporary `HOME` and a fake `claude` CLI, then checks sign-in, CSRF/Origin/Host protections, role enforcement, the security regressions fixed in this version, and every export (Excel, PDF, deep report, design system). Your real `~/.claude` is never touched.

---

## 🧯 Where plugins and skills come from, and why some won't uninstall

Claude Code builds its plugin list from several places, but `claude plugin uninstall` only knows one of them (`~/.claude/plugins/installed_plugins.json`). Everything else answers *"Plugin … not found"*. **Plugins → All sources** shows every entry with its origin and removes each one the way that works:

| Origin | What it is | How the dashboard removes it |
|---|---|---|
| **Built-in** (`…@builtin`) | Ships inside Claude Code | Disable only; it can't be uninstalled |
| **Installed** | Recorded in `installed_plugins.json` | `claude plugin uninstall`, run in its scope and project folder |
| **Orphaned** | Installed for a project folder that was deleted or moved; the CLI must run inside that folder, so it fails | Removes the stale record and moves the cached files to the trash |
| **Settings only** | Switched on in a `settings.json` `enabledPlugins` entry but never installed | Deletes that key from the settings file (backed up) |
| **claude.ai account** | Synced from your account's marketplace (e.g. the Anthropic directory) to every machine | **Declines** it on this machine (`declinedPlugins` in `~/.claude.json`); remove it in claude.ai to remove it everywhere |
| **Leftover files** | Cache folders nothing refers to | Moves them to the trash |

Skills have origins too: local folders; links made by **`npx skills`** (the real copy is in `~/.agents/skills`, shared with other agents, and deleting can remove the link only or the shared copy and its lock entry as well); **broken links** (now deletable); and **account skills** synced from claude.ai (`~/.claude/skills/synced/…`, read-only: Claude Code downloads them again, so turn them off in claude.ai).

**Running sessions.** Claude Code loads plugins when a session starts and keeps `~/.claude.json` in memory, rewriting it as it runs. The dashboard warns when sessions are running. Changes apply to new sessions. If a change to `~/.claude.json` (declines, trust) is undone, close Claude Code, apply it again, then reopen it. Slash commands such as `/init`, `/review` and `/security-review` are compiled into Claude Code itself and are not files you can remove.

## 🛡️ Respond: contain, remove, remediate (XDR)

Every item in **Security → Findings** has a **Respond** tab with a plan built from its findings and origin:

| Group | Actions |
|---|---|
| **Contain** | Disable (skill override, plugin disable, or decline for account plugins) |
| **Remove** | Remove the way its origin requires; for `npx skills` links, optionally everywhere |
| **Fix the files** (your own skills only) | Remove world-writable bits; strip `Bash` grants from `allowed-tools` |
| **Harden Claude Code** (machine-wide) | Add `permissions.deny` rules for SSH keys, cloud credentials and `.env` files; block bypass-permissions mode; deny writes to Claude settings files |
| **Needs a person** | Each remaining finding with its fix and the file to look at |

Each action checks its own role (operator or admin), destructive ones need the typed item name, and everything is backed up or moved to the trash. **Security → Responses** lists every response with **Undo**. After a fix, the item is rescanned and its review marked *mitigated* (optional). **Posture → Contain critical & high** disables every critical and high item in one step.

## 🩺 Troubleshooting

| Symptom | Fix |
|---|---|
| "Claude Code is not signed in on this machine" | Run `claude auth login` (or `--sso`). The sign-in page continues automatically. |
| "…is not allowed to use this dashboard" | An admin needs to add that Claude email under **Security → Accounts & roles**. Locked out completely? Run `npm run reset-access` and restart. |
| Signed out unexpectedly | Claude Code signed out or switched accounts. Sign in to Claude again. |
| Plugin pages are slow the first time | The plugin catalog takes about 15 seconds to load the first time; after that it's cached. |
| Workspace trust or registration change didn't stick | Claude Code rewrites `~/.claude.json` while it's running. Close Claude Code, make the change, then reopen it. A backup is in `~/.claude-manager/backups/`. |
| Plugin or skill changes don't show up in Claude Code | Restart your Claude Code session, or run `/reload-plugins`. |
| `claude: command not found` in jobs | Start the server with `CLAUDE_BIN=$(which claude)`, or fix `PATH` in your service file. |
| Port already in use | `CCM_PORT=4318 npm start` |
| Restore something I deleted | **Security → Trash → Restore** |
| `claude plugin uninstall` says "not found", or fails for a project | See [Where plugins and skills come from](#-where-plugins-and-skills-come-from-and-why-some-wont-uninstall), then use **Plugins → All sources**. |
| SSO: "This sign-in link expired or was already used" | Start again from the sign-in page; links are single-use and expire after 10 minutes, and a server restart clears them. |
| SSO: "…ID token audience does not match" | The client ID in the dashboard is not the one the provider issued the token for. |

---

## 📄 License

MIT for the code. Figtree is licensed under the SIL Open Font License 1.1 (`public/fonts/OFL.txt`).

<div align="center"><sub>A <a href="https://clearpointgt.in/">Clearpoint Global Technologies (CPGT)</a> product. CPGT and the Clearpoint Global Technologies logo are trademarks of Clearpoint Global Technologies.<br>Not affiliated with Anthropic. "Claude" and "Claude Code" are trademarks of Anthropic.</sub></div>
