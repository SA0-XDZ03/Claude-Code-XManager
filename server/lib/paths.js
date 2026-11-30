const os = require('os');
const path = require('path');

const HOME = os.homedir();
const CLAUDE_DIR = process.env.CLAUDE_CONFIG_DIR || path.join(HOME, '.claude');
const MANAGER_DIR = process.env.CCM_DATA_DIR || path.join(HOME, '.claude-manager');

module.exports = {
  HOME,
  CLAUDE_DIR,
  CLAUDE_JSON: path.join(HOME, '.claude.json'),
  SETTINGS: path.join(CLAUDE_DIR, 'settings.json'),
  SKILLS_DIR: path.join(CLAUDE_DIR, 'skills'),
  PROJECTS_DIR: path.join(CLAUDE_DIR, 'projects'),
  PLUGINS_DIR: path.join(CLAUDE_DIR, 'plugins'),
  INSTALLED_PLUGINS: path.join(CLAUDE_DIR, 'plugins', 'installed_plugins.json'),
  KNOWN_MARKETPLACES: path.join(CLAUDE_DIR, 'plugins', 'known_marketplaces.json'),
  MANAGER_DIR,
  TRASH_DIR: path.join(MANAGER_DIR, 'trash'),
  BACKUP_DIR: path.join(MANAGER_DIR, 'backups'),
  AUDIT_LOG: path.join(MANAGER_DIR, 'audit.jsonl'),
  CONFIG: path.join(MANAGER_DIR, 'config.json'),
  CLAUDE_AI_STORE: path.join(MANAGER_DIR, 'claude-ai'),
  META: path.join(MANAGER_DIR, 'meta.json'),
};
