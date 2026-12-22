/* ============================================================
   FAEE — Bundled Default Catalog Service
   Loads the storefront's single source of truth for the default
   catalogue (repo-root store/catalog-defaults.js) and overlays
   the New In flags from new-in-data.js so the backend can
   auto-seed an empty products table with all 8 collections +
   New In without relying on the admin browser.
   ============================================================ */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const DEFAULTS_FILE = path.join(REPO_ROOT, 'store', 'catalog-defaults.js');
const NEW_IN_FILE = path.join(REPO_ROOT, 'new-in-data.js');

let cachedCatalog = null;

function loadWindowValue(file, property) {
  try {
    const src = fs.readFileSync(file, 'utf8');
    const sandbox = { window: {} };
    vm.runInNewContext(src, sandbox, { filename: file, timeout: 1000 });
    return sandbox.window ? sandbox.window[property] : undefined;
  } catch (err) {
    try {
      console.error(`⌘ default catalog: failed to load ${path.basename(file)}:`, String(err && err.message || err));
    } catch { /* ignore logging failure */ }
    return undefined;
  }
}

function getDefaultCatalog() {
  if (!cachedCatalog) {
    const defaults = loadWindowValue(DEFAULTS_FILE, 'FAEE_CATALOG_DEFAULTS');
    const list = Array.isArray(defaults) ? defaults.filter((p) => p && typeof p === 'object') : [];

    const newInConfig = loadWindowValue(NEW_IN_FILE, 'FAEE_NEW_IN');
    const newInProducts = newInConfig && Array.isArray(newInConfig.products) ? newInConfig.products : [];
    const newInNames = new Set(
      newInProducts
        .map((p) => String((p && (p.catalogName || p.title)) || '').trim().toLowerCase())
        .filter(Boolean),
    );

    cachedCatalog = list.map((p) => ({
      ...p,
      new_in: Boolean(p.new_in) || newInNames.has(String(p.name || '').trim().toLowerCase()),
    }));
  }

  return cachedCatalog.map((p) => ({ ...p }));
}

module.exports = {
  DEFAULTS_FILE,
  NEW_IN_FILE,
  getDefaultCatalog,
};
