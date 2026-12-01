# TODO — Claude Code Manager

Planned enhancements, changes, additions and removals. The newest decisions are at the top of each section.
Status: `[ ]` open · `[~]` in progress · `[x]` done.

---

## 1. CPGT brand integration (next)

### 1.1 Integrated design system: CPGT × Claude Code Manager
- [ ] Get the CPGT design system source (tokens, typography, colour palette, component specs, usage rules) and its licence terms.
- [ ] Map CPGT tokens onto the **semantic layer** in `public/app.css` (`--bg`, `--panel`, `--text`, `--accent*`, `--ok/warn/bad/info*`, `--radius`, `--shadow`). Components use only semantic tokens, so no component code should need to change.
- [ ] Decide whether CPGT replaces the `cffy` palette or becomes a selectable theme (`data-brand="cpgt"` next to `data-theme`).
- [ ] Typography: replace or pair Figtree with the CPGT typeface (bundle it locally in `public/fonts`; the CSP forbids external fonts).
- [ ] Re-check WCAG AA contrast after mapping. The design-system export measures every text/background pair automatically. Known gap today: `--faint` on `--panel` is below AA (3.55:1 light, 4.13:1 dark).
- [x] Design system **v1.1**: CPGT logo on the cover, trademark notice and usage rules, changelog row.
- [ ] Bump the design system to **v2.0** once CPGT tokens are mapped (`VERSION` in `server/lib/designsystem.js`), add a changelog row, regenerate with `npm run design-system`.
- [x] CPGT logo on PDF report covers (PNG embedding in `pdf.js`), trademark line in every PDF footer, CPGT note on the Excel summary sheet.
- [ ] Apply CPGT colours to the PDF and Excel exports (`theme` in `server/lib/pdf.js`, header fill in `server/lib/xlsx.js`, cover band in `server/lib/reports.js`).

### 1.2 CPGT logo (trademark)
- [x] Logo added under `public/brand/` (generated from the supplied PNG by `scripts/build-brand-assets.js`: transparent, dark-plate and mark-only variants).
- [x] Shown on the sign-in card, sidebar footer, design-system cover and PDF cover band; trademark notice on sign-in, sidebar tooltip, PDF footers, design system and README.
- [ ] Get the official **SVG** logo and the written trademark guidelines (clear space, minimum size, ™/® mark) and replace the PNG-derived files.
- [ ] Favicon: decide whether the CPGT mark may replace the app icon.
- [ ] Keep the logo out of the code repository if the licence does not allow redistribution (load it from a configurable path instead).

### 1.3 CPGT website
- [x] https://clearpointgt.in/ linked from the sign-in card, sidebar footer, design-system cover and PDF cover (clickable) and footers.
- [ ] Make the URL configurable (`CCM_BRAND_URL`) instead of hard-coded (`CPGT` in `public/app.js`, `BRAND` in `server/lib/reports.js`).
- [ ] If the site is linked from the app, add it to the CSP only where needed (links do not need CSP changes; embedded assets do).

---

## 2. Security hardening (from the December 2026 review)

Fixed in this version: viewer could scan any folder (`/api/skills/scan {dir}`), `slug "."` could trash all chat histories, a policy-blocked skill update left the skill uninstalled, `Origin: null` caused a 500, IPv6 loopback `Host` was rejected, `X-Content-Type-Options` was missing, plugin `installPath` / source `-` checks. All of these have regression tests in `test/server.test.js`.

Still open:
- [ ] **DNS-rebinding guard only applies to 127.0.0.1.** With `CCM_HOST` set to anything else the `Host` check is skipped. Enforce an allow-list (`CCM_ALLOWED_HOSTS`) for every bind address.
- [ ] **Operator role is effectively code execution.** Operators can edit workspace `settings.json` (hooks) and install skills from local paths. Document this clearly, and/or move hook editing and local-path installs to admin.
- [ ] **Viewers can read `.mcp.json` and settings files**, which may contain tokens. Redact values that look like secrets for viewers, or restrict these files to operator.
- [ ] **Plugin manifest `homepage`** links are only blocked from `javascript:` by the CSP. Validate the scheme server-side (`http`/`https` only).
- [ ] **claude.ai import** holds up to 1 GB in memory and the zip-bomb limit is 1 GB. Stream the upload to disk and lower the decompressed limit.
- [ ] `within()` accepts the parent path itself; `workspaces.create` accepts `HOME` itself. Reject both.
- [ ] Sessions live in memory: a restart signs everyone out. Optional persisted sessions (signed, short-lived).
- [ ] Rate-limit sign-in and expensive endpoints (deep report, rescan).

- [ ] **XDR "Harden" actions write `~/.claude/settings.json`** for every project. They are operator-level today; consider admin-only, or a policy switch.
- [ ] **SSO**: sessions from SSO are not re-validated with the provider after sign-in (12 h cookie). Add optional refresh-token re-checks or a shorter lifetime for SSO sessions.
- [ ] **SSO**: only the `email` claim is used; optionally map an IdP group claim to roles.

## 3. Quality

- [ ] Operator-precedence oddity when counting user messages in `server/lib/chats.js`: add parentheses and a test.
- [ ] Extend tests: plugin install/uninstall jobs with the fake CLI, claude.ai import/sync, trash restore, CSV escaping.
- [ ] Run `npm test` in CI (GitHub Actions, Node 20 and 22).
- [ ] Browser smoke test of the UI (Playwright) once a browser is available in CI.

## 4. Exports and reports — ideas

- [ ] Deep report: trend over time (store a posture snapshot per scan, chart score changes).
- [ ] Deep report: "what changed since the last report" section.
- [ ] Excel export of security findings (one row per finding occurrence) for spreadsheet triage.
- [ ] Scheduled deep report (daily/weekly) written to a folder.
- [ ] PDF: Unicode font embedding (the built-in fonts cover Latin-1 only; other scripts are transliterated or dropped).

## 5. Removals / simplifications to consider

- [ ] Drop the per-type CSV ZIP once the Excel export is the default (CSV stays as a single-type option).
- [ ] Remove the duplicate "Download report" buttons once the PDF report replaces Markdown as the main format.
