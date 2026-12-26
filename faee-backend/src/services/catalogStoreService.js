/* ============================================================
   FAEE — Catalog Persistent Store + Versioned Backup Storage
   Single source of truth for the on-disk catalog mirror and the
   versioned backup snapshots used by the Admin Catalog Manager.

   Guarantees:
   · Every write is atomic (temp file + fsync + rename).
   · Product arrays are always normalised — never null / undefined.
   · Each snapshot carries a SHA-256 checksum, product count and
     the full set of uploaded image references.
   · The newest verified snapshot is mirrored to
     backups/catalog/backup-latest.json.
   ============================================================ */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const storage = require('../config/storage');
const durableStorage = require('./durableStorageService');

const BACKEND_ROOT = storage.BACKEND_ROOT;
const REPO_ROOT = storage.REPO_ROOT;

/* Primary persistent mirror (never publicly served). Paths resolve from
   config/storage so a mounted persistent volume (FAEE_PERSISTENT_DIR) keeps
   products.json, Backup Storage and backups/catalog outside ephemeral disk. */
const DATA_DIR = storage.DATA_DIR;
const STORE_FILE = storage.STORE_FILE;

/* Versioned backup storage (blocked from the static storefront). */
const BACKUP_DIR = storage.BACKUP_DIR;
const LATEST_BACKUP_FILE = storage.LATEST_BACKUP_FILE;
const LEGACY_BACKUP_DIR = storage.LEGACY_BACKUP_DIR;
const LEGACY_LATEST_FILE = storage.LEGACY_LATEST_FILE;

const SCHEMA_VERSION = 2;
const MAX_BACKUPS = 100;
/* Safety ceiling only (matches imageStorageService) — no 5 MB rejection. */
const MAX_IMAGE_BYTES = storage.MAX_IMAGE_BYTES;
const MAX_CUSTOM_CATEGORIES = 100;
const MAX_CATEGORY_SUBCATEGORIES = 40;

const CATEGORIES = ['kaftan', 'hijabs', 'cordset', 'prayerwear', 'nightwear', 'maternity', 'kids', 'accessories'];
const CATEGORY_LABELS = {
  kaftan: 'Kaftan',
  hijabs: 'Hijabs',
  cordset: 'Cordsets',
  prayerwear: 'Prayer Wear',
  nightwear: 'Nightwear',
  maternity: 'Maternity',
  kids: 'Kids',
  accessories: 'Accessories',
};

/* Storefront/category aliases fold onto the canonical schema values:
   "Kaftan" → kaftan, "Cordsets" → cordset, "Prayer Wear" → prayerwear,
   "Co-Ords" → cordset, "Maternity Collections" → maternity, etc. */
const CATEGORY_ALIASES = {
  kaftan: 'kaftan', kaftans: 'kaftan', kaftancollection: 'kaftan', kaftancollections: 'kaftan',
  hijab: 'hijabs', hijabs: 'hijabs', hijabcollection: 'hijabs', hijabcollections: 'hijabs',
  cordset: 'cordset', cordsets: 'cordset', coord: 'cordset', coords: 'cordset',
  coordset: 'cordset', coordsets: 'cordset', cordsetcollection: 'cordset', cordsetcollections: 'cordset',
  prayer: 'prayerwear', prayers: 'prayerwear', prayerwear: 'prayerwear',
  prayerwearcollection: 'prayerwear', prayerwearcollections: 'prayerwear',
  nightwear: 'nightwear', nightwears: 'nightwear', nightwearcollection: 'nightwear',
  maternity: 'maternity', maternitycollection: 'maternity', maternitycollections: 'maternity',
  kid: 'kids', kids: 'kids', kidscollection: 'kids', kidscollections: 'kids',
  accessory: 'accessories', accessories: 'accessories',
  accessoriescollection: 'accessories', accessoriescollections: 'accessories',
};

function normalizeCategoryKey(value) {
  const raw = String(value == null ? '' : value).trim().toLowerCase();
  if (!raw) return null;
  if (CATEGORIES.includes(raw)) return raw;
  const compact = raw.replace(/[^a-z0-9]+/g, '');
  return Object.prototype.hasOwnProperty.call(CATEGORY_ALIASES, compact)
    ? CATEGORY_ALIASES[compact]
    : null;
}
const SEASONS = ['All-Season', 'Winter', 'Ramadan/Eid', 'Summer', 'Autumn', 'Spring'];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RESERVED_CATEGORY_KEYS = ['all', 'new-in', 'new', 'new-in-products'];

function slugifyCategoryName(value) {
  return String(value == null ? '' : value)
    .toLowerCase()
    .replace(/['\u2019`]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
}

function normalizeCustomCategory(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const title = asString(source.title || source.name || source.label, 80).replace(/\s+/g, ' ');
  if (!title) return null;
  const keyRaw = asString(source.key || source.slug, 80) || title;
  const key = slugifyCategoryName(keyRaw);
  if (!key || CATEGORIES.includes(key) || RESERVED_CATEGORY_KEYS.includes(key)) return null;
  const subcategories = parseArray(source.subcategories || source.subs)
    .map((sub) => asString(
      typeof sub === 'string' ? sub : (sub && (sub.name || sub.title || sub.label)),
      80,
    ).replace(/\s+/g, ' '))
    .filter((sub, index, list) => {
      if (!sub) return false;
      const lower = sub.toLowerCase();
      return list.findIndex((item) => item.toLowerCase() === lower) === index;
    })
    .slice(0, MAX_CATEGORY_SUBCATEGORIES);
  const imageUrl = safeImageUrl(source.image_url || source.hero_image || source.image || '');
  const crumb = (asString(source.crumb, 80) || title).toUpperCase();
  const now = new Date().toISOString();
  return {
    key,
    title,
    crumb,
    headline: asString(source.headline || source.subtitle, 200).replace(/\s+/g, ' '),
    description: asString(source.description || source.desc, 1200),
    image_url: imageUrl,
    subcategories,
    created_at: asDateString(source.created_at) || now,
    updated_at: asDateString(source.updated_at) || now,
  };
}

function normalizeCustomCategoryList(input) {
  const list = Array.isArray(input) ? input : parseArray(input);
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const definition = normalizeCustomCategory(item);
    if (!definition || seen.has(definition.key)) continue;
    seen.add(definition.key);
    out.push(definition);
    if (out.length >= MAX_CUSTOM_CATEGORIES) break;
  }
  return out;
}

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

function ensureDir(dir) {
  try { fs.mkdirSync(dir, { recursive: true }); } catch { /* already exists */ }
}

function ensureBackupDir() {
  ensureDir(BACKUP_DIR);
  ensureDir(DATA_DIR);
}

/* ---- Atomic JSON write (temp file → fsync → retried rename) --------------
   On Windows, antivirus/indexers can briefly lock the destination file and
   make rename fail with EPERM/EBUSY. We retry a few times, and always remove
   the temp file on failure so no orphaned *.tmp.* files accumulate. */
function sleepSync(ms) {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch {
    const end = Date.now() + ms;
    while (Date.now() < end) { /* tiny fallback wait */ }
  }
}

function renameWithRetry(tmp, target, attempts = 6) {
  let lastError = null;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      fs.renameSync(tmp, target);
      return;
    } catch (err) {
      lastError = err;
      const transient = ['EPERM', 'EACCES', 'EBUSY', 'ENOTEMPTY'].includes(err && err.code);
      if (!transient || attempt === attempts - 1) throw err;
      sleepSync(25 * (attempt + 1));
    }
  }
  throw lastError;
}

function atomicWriteJson(filePath, data) {
  ensureDir(path.dirname(filePath));
  const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}`;
  const payload = JSON.stringify(data, null, 2);
  let fd = null;
  try {
    fd = fs.openSync(tmp, 'w', 0o600);
    try {
      fs.writeFileSync(fd, payload, { encoding: 'utf8' });
      try { fs.fsyncSync(fd); } catch { /* best effort on exotic filesystems */ }
    } finally {
      try { fs.closeSync(fd); } catch { /* already closed */ }
      fd = null;
    }
    renameWithRetry(tmp, filePath);
    return filePath;
  } catch (err) {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch { /* already closed */ }
    }
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch { /* best effort */ }
    throw err;
  }
}

function sha256Buffer(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

/* Deterministic stringify so checksums survive key-order changes. */
function stableStringify(value) {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
}

function checksumOf(value) {
  return crypto.createHash('sha256').update(stableStringify(value)).digest('hex');
}

/* ---- Safe coercion ------------------------------------------------------- */
function asString(value, maxLen = 2048) {
  if (value === null || value === undefined) return '';
  return String(value).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, maxLen);
}

function asDateString(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function asPrice(value, fallback = 0) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return round2(n);
}

function asStock(value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) return 0;
  return Math.min(n, 99999);
}

function asBoolean(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  if (value === false || value === 0) return false;
  const s = String(value).trim().toLowerCase();
  if (s === 'false' || s === '0' || s === 'off' || s === 'no') return false;
  return true;
}

function parseArray(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch { return []; }
  }
  return [];
}

function asSizes(value) {
  return parseArray(value)
    .map((size) => asString(size, 20))
    .filter(Boolean)
    .slice(0, 20);
}

function isSafeImageUrl(value) {
  const url = asString(value, 2048);
  if (!url) return false;
  if (/^https?:\/\/[^\s]+$/i.test(url)) return true;
  if (url.includes('://') || url.includes('\\')) return false;
  if (/[\u0000-\u001f\u007f]/.test(url)) return false;
  return /^[A-Za-z0-9\s._\-()/%]+$/.test(url);
}

function safeImageUrl(value) {
  const url = asString(value, 2048);
  return url && isSafeImageUrl(url) ? url : null;
}

/* ---- Product normalisation (strict, non-throwing) ----------------------- */
function normalizeProduct(row) {
  const source = row && typeof row === 'object' ? row : {};
  const category = normalizeCategoryKey(source.category) || 'accessories';

  const imageUrl = safeImageUrl(source.image_url);
  const images = parseArray(source.images)
    .map((url) => safeImageUrl(url))
    .filter(Boolean);
  if (imageUrl && !images.includes(imageUrl)) images.unshift(imageUrl);

  const compareRaw = source.compare_at_price;
  const compareAtPrice = compareRaw === null || compareRaw === undefined || compareRaw === ''
    ? null
    : asPrice(compareRaw, null);

  const season = SEASONS.includes(String(source.season || '')) ? String(source.season) : 'All-Season';

  return {
    id: asString(source.id, 64),
    sku: asString(source.sku, 40),
    name: asString(source.name, 200) || 'Untitled piece',
    description: asString(source.description, 3000),
    category,
    category_label: CATEGORY_LABELS[category] || 'Accessories',
    subcategory: asString(source.subcategory, 100),
    price: asPrice(source.price, 0),
    compare_at_price: compareAtPrice,
    currency: asString(source.currency, 8) || 'AED',
    stock: asStock(source.stock),
    sizes: asSizes(source.sizes),
    image_url: imageUrl,
    images,
    season,
    new_in: asBoolean(source.new_in, false),
    is_active: asBoolean(source.is_active, true),
    created_at: asDateString(source.created_at),
    updated_at: asDateString(source.updated_at),
  };
}

/* Accepts an array, { products }, { data }, { data: { products } } or a JSON
   string. Always returns a non-null array of normalised products. */
function extractProductArray(payload, depth = 0) {
  if (depth > 4 || payload === null || payload === undefined) return [];
  if (Array.isArray(payload)) return payload;
  if (typeof payload === 'string') {
    try { return extractProductArray(JSON.parse(payload), depth + 1); } catch { return []; }
  }
  if (typeof payload !== 'object') return [];

  for (const key of ['products', 'data', 'items', 'catalog', 'catalogue']) {
    const value = payload[key];
    if (Array.isArray(value)) return value;
    if (value && typeof value === 'object') {
      const nested = extractProductArray(value, depth + 1);
      if (nested.length) return nested;
    }
  }
  return [];
}

function normalizeProductList(payload) {
  return extractProductArray(payload)
    .filter((row) => row && typeof row === 'object')
    .map(normalizeProduct)
    .filter((product) => Boolean(product.id || product.name || product.sku));
}

/* ---- Uploaded image references ------------------------------------------ */
function describeImageReference(rawUrl) {
  const url = safeImageUrl(rawUrl);
  if (!url) return null;

  if (/^https?:\/\//i.test(url)) {
    return { url, kind: 'remote', exists: true, checksum: null, bytes: null, path: null };
  }

  if (url.startsWith('/uploads/')) {
    const absolute = path.join(storage.UPLOAD_DIR, path.basename(url));
    try {
      const buffer = fs.readFileSync(absolute);
      return {
        url,
        kind: 'upload',
        path: absolute,
        exists: true,
        bytes: buffer.length,
        checksum: sha256Buffer(buffer),
      };
    } catch {
      return { url, kind: 'upload', path: absolute, exists: false, bytes: null, checksum: null };
    }
  }

  const absolute = path.resolve(REPO_ROOT, url.replace(/^\.?\//, ''));
  return {
    url,
    kind: 'storefront-asset',
    path: absolute,
    exists: fs.existsSync(absolute),
    bytes: null,
    checksum: null,
  };
}

function collectImageReferences(products) {
  const map = new Map();
  for (const product of normalizeProductList(products)) {
    const urls = [product.image_url, ...product.images].filter(Boolean);
    for (const url of urls) {
      if (map.has(url)) continue;
      const ref = describeImageReference(url);
      if (ref) map.set(url, ref);
    }
  }
  return [...map.values()];
}

/* ---- Primary persistent store ------------------------------------------- */
function readLocalStore() {
  try {
    const raw = fs.readFileSync(STORE_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    const products = normalizeProductList(parsed);
    return {
      products,
      product_count: products.length,
      checksum: parsed && parsed.checksum ? String(parsed.checksum) : checksumOf(products),
      categories: normalizeCustomCategoryList(parsed && parsed.categories),
      updated_at: parsed && parsed.updated_at ? parsed.updated_at : null,
      file: STORE_FILE,
    };
  } catch {
    return null;
  }
}

function readLocalStoreProducts() {
  const store = readLocalStore();
  return store ? store.products : null;
}

function readCustomCategories() {
  const store = readLocalStore();
  return store && Array.isArray(store.categories) ? store.categories : [];
}

function writeLocalStore(products, options = {}) {
  const list = normalizeProductList(products);
  const checksum = checksumOf(list);
  const existing = readLocalStore();
  const hasCategoriesOption = Object.prototype.hasOwnProperty.call(options, 'categories');
  const categories = hasCategoriesOption
    ? normalizeCustomCategoryList(options.categories)
    : (existing && Array.isArray(existing.categories) ? existing.categories : []);
  const categoriesSame = !existing
    || !hasCategoriesOption
    || checksumOf(existing.categories || []) === checksumOf(categories);
  /* Read-only GET endpoints refresh this mirror; skip the disk write (and its
     Live Server file-watch event) when the product list is byte-identical. */
  if (existing && existing.product_count === list.length && existing.checksum === checksum && categoriesSame) {
    return {
      schema_version: SCHEMA_VERSION,
      kind: 'faee-catalog-primary-store',
      products: list,
      product_count: list.length,
      checksum,
      categories,
      updated_at: existing.updated_at || new Date().toISOString(),
    };
  }
  const payload = {
    schema_version: SCHEMA_VERSION,
    kind: 'faee-catalog-primary-store',
    products: list,
    product_count: list.length,
    checksum,
    categories,
    updated_at: new Date().toISOString(),
  };
  atomicWriteJson(STORE_FILE, payload);
  durableStorage.scheduleMirrorCatalogStore();
  return payload;
}

/* Persist custom category definitions alongside the existing primary store
   without touching the product rows or their checksum. */
function writeCustomCategories(categories) {
  const list = normalizeCustomCategoryList(categories);
  const parsed = readJsonFile(STORE_FILE);
  const rawProducts = parsed && Array.isArray(parsed.products) ? parsed.products : [];
  const products = normalizeProductList(rawProducts);
  const checksum = parsed && parsed.checksum ? String(parsed.checksum) : checksumOf(products);
  const existingCategories = parsed ? normalizeCustomCategoryList(parsed.categories) : [];
  if (parsed && checksumOf(existingCategories) === checksumOf(list)) {
    return {
      schema_version: parsed.schema_version || SCHEMA_VERSION,
      kind: parsed.kind || 'faee-catalog-primary-store',
      products: rawProducts,
      product_count: typeof parsed.product_count === 'number' ? parsed.product_count : products.length,
      checksum,
      categories: list,
      updated_at: parsed.updated_at || new Date().toISOString(),
    };
  }
  const payload = {
    schema_version: parsed && parsed.schema_version ? parsed.schema_version : SCHEMA_VERSION,
    kind: (parsed && parsed.kind) || 'faee-catalog-primary-store',
    products: rawProducts,
    product_count: parsed && typeof parsed.product_count === 'number' ? parsed.product_count : products.length,
    checksum,
    categories: list,
    updated_at: new Date().toISOString(),
  };
  atomicWriteJson(STORE_FILE, payload);
  durableStorage.scheduleMirrorCatalogStore();
  return payload;
}

/* ---- Backup payloads ---------------------------------------------------- */
function buildBackupPayload({
  products,
  type = 'manual',
  label = 'Catalog snapshot',
  productId = null,
  createdBy = 'system',
  source = 'server',
  image = null,
  extra = {},
} = {}) {
  const list = normalizeProductList(products);
  const images = collectImageReferences(list);
  /* Standalone uploads are not attached to a product yet — record the
     uploaded image reference in the snapshot alongside product images. */
  if (image && typeof image === 'object' && image.url) {
    const ref = describeImageReference(image.url);
    if (ref && !images.some((item) => item.url === ref.url)) {
      images.push({
        ...ref,
        ...(image.checksum ? { checksum: String(image.checksum) } : {}),
        ...(image.originalname ? { originalname: String(image.originalname) } : {}),
      });
    }
  }
  const now = new Date().toISOString();
  return {
    schema_version: SCHEMA_VERSION,
    kind: 'faee-catalog-backup',
    type,
    label: asString(label, 200) || 'Catalog snapshot',
    product_id: productId || null,
    products: list,
    product_count: list.length,
    images,
    image_count: images.length,
    checksum: checksumOf(list),
    created_at: now,
    verified_at: now,
    verified: true,
    created_by: asString(createdBy, 200) || 'system',
    source,
    ...(image && typeof image === 'object' ? { image } : {}),
    ...(extra && typeof extra === 'object' ? extra : {}),
  };
}

function backupFiles() {
  ensureBackupDir();
  try {
    return fs.readdirSync(BACKUP_DIR)
      .filter((file) => file.startsWith('catalog-') && file.endsWith('.json'))
      .map((file) => {
        const full = path.join(BACKUP_DIR, file);
        const stat = fs.statSync(full);
        return { file, path: full, mtime: stat.mtimeMs, size: stat.size, source: 'catalog' };
      })
      .sort((a, b) => b.mtime - a.mtime);
  } catch {
    return [];
  }
}

function legacyBackupFiles() {
  try {
    return fs.readdirSync(LEGACY_BACKUP_DIR)
      .filter((file) => (file === 'catalog_snapshot.json' || file.startsWith('catalog_snapshot-')) && file.endsWith('.json'))
      .map((file) => {
        const full = path.join(LEGACY_BACKUP_DIR, file);
        const stat = fs.statSync(full);
        return { file, path: full, mtime: stat.mtimeMs, size: stat.size, source: 'legacy' };
      })
      .sort((a, b) => b.mtime - a.mtime);
  } catch {
    return [];
  }
}

function readJsonFile(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function payloadToSnapshot(entry, parsed) {
  const rawProducts = parsed ? extractProductArray(parsed) : [];
  const products = normalizeProductList(rawProducts);
  const checksum = parsed && parsed.checksum ? String(parsed.checksum) : checksumOf(products);
  const verified = checksumOf(products) === checksum;
  const createdAt = (parsed && (parsed.created_at || parsed.createdAt))
    || new Date(entry.mtime).toISOString();
  return {
    id: `local-${entry.file}`,
    file: entry.file,
    label: (parsed && (parsed.label || parsed.type)) || `Local snapshot ${entry.file}`,
    snapshot_type: (parsed && (parsed.type || parsed.snapshot_type)) || 'manual',
    product_id: (parsed && parsed.product_id) || null,
    product_count: products.length,
    created_by: (parsed && (parsed.created_by || parsed.createdBy)) || 'system',
    created_at: createdAt,
    verified_at: (parsed && parsed.verified_at) || createdAt,
    checksum,
    verified,
    image_count: Array.isArray(parsed && parsed.images) ? parsed.images.length : collectImageReferences(products).length,
    source: entry.source === 'legacy' ? 'legacy-local' : 'local',
    products,
  };
}

function listLocalSnapshots(limit = 100) {
  const entries = [...backupFiles(), ...legacyBackupFiles()]
    .sort((a, b) => b.mtime - a.mtime)
    .slice(0, Math.max(1, limit));
  return entries.map((entry) => payloadToSnapshot(entry, readJsonFile(entry.path)));
}

function pruneBackups() {
  const files = backupFiles();
  while (files.length > MAX_BACKUPS) {
    const oldest = files.pop();
    try { fs.unlinkSync(oldest.path); } catch { /* best effort */ }
    durableStorage.scheduleRemoveBackupSnapshot(oldest.file);
  }
}

function writeBackupSnapshot(payload) {
  ensureBackupDir();
  const snapshot = payload && payload.products
    ? payload
    : buildBackupPayload({ products: payload });
  const stamp = String(snapshot.created_at || new Date().toISOString()).replace(/[:.]/g, '-');
  const suffix = crypto.randomBytes(3).toString('hex');
  const file = path.join(BACKUP_DIR, `catalog-${stamp}-${suffix}.json`);
  atomicWriteJson(file, snapshot);
  atomicWriteJson(LATEST_BACKUP_FILE, snapshot);
  pruneBackups();
  durableStorage.scheduleMirrorBackupSnapshot(file);
  return {
    stored: true,
    file,
    latest_file: LATEST_BACKUP_FILE,
    checksum: snapshot.checksum,
    product_count: snapshot.product_count,
    image_count: snapshot.image_count,
    created_at: snapshot.created_at,
  };
}

function readBackupFile(filePath) {
  const parsed = readJsonFile(filePath);
  if (!parsed) return null;
  const entry = { file: path.basename(filePath), path: filePath, mtime: Date.now(), source: 'local' };
  return payloadToSnapshot(entry, parsed);
}

function readLatestBackup() {
  const latest = readBackupFile(LATEST_BACKUP_FILE);
  if (latest) return latest;
  const legacy = readBackupFile(LEGACY_LATEST_FILE);
  if (legacy) return legacy;
  const snapshots = listLocalSnapshots(1);
  return snapshots.length ? snapshots[0] : null;
}

/* Newest snapshot whose checksum still matches. Corrupt files are skipped. */
function readLatestVerifiedBackup() {
  const candidates = [LATEST_BACKUP_FILE, ...backupFiles().map((entry) => entry.path), LEGACY_LATEST_FILE];
  const seen = new Set();
  for (const filePath of candidates) {
    if (!filePath || seen.has(filePath)) continue;
    seen.add(filePath);
    const snapshot = readBackupFile(filePath);
    if (snapshot && snapshot.verified) return snapshot;
  }
  const snapshots = listLocalSnapshots(20);
  return snapshots.find((snapshot) => snapshot.verified) || null;
}

function safeBackupFileName(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const base = path.basename(raw);
  return base === raw && base.endsWith('.json') ? base : '';
}

function readBackupSnapshot(idOrFile) {
  const id = String(idOrFile || '').trim();
  if (!id || id === 'latest' || id === 'backup-latest.json') {
    return readLatestVerifiedBackup();
  }
  if (id.startsWith('local-')) {
    const file = safeBackupFileName(id.slice('local-'.length));
    if (!file) return null;
    const candidates = [path.join(BACKUP_DIR, file), path.join(LEGACY_BACKUP_DIR, file)];
    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) return readBackupFile(candidate);
    }
    return null;
  }
  const file = safeBackupFileName(id);
  if (file) {
    const candidates = [path.join(BACKUP_DIR, file), path.join(LEGACY_BACKUP_DIR, file)];
    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) return readBackupFile(candidate);
    }
  }
  return null;
}

function getBackupStatus() {
  const snapshots = listLocalSnapshots(MAX_BACKUPS);
  const latest = readLatestVerifiedBackup();
  const store = readLocalStore();
  return {
    snapshot_count: snapshots.length,
    verified_snapshot_count: snapshots.filter((snapshot) => snapshot.verified).length,
    latest_snapshot: latest ? {
      id: latest.id,
      label: latest.label,
      type: latest.snapshot_type,
      created_at: latest.created_at,
      verified_at: latest.verified_at,
      product_count: latest.product_count,
      image_count: latest.image_count,
      checksum: latest.checksum,
      source: latest.source,
    } : null,
    last_verified_at: latest ? (latest.verified_at || latest.created_at) : null,
    products_protected: latest ? latest.product_count : (store ? store.product_count : 0),
    image_references: latest ? latest.image_count : 0,
    primary_store: store ? {
      file: STORE_FILE,
      product_count: store.product_count,
      checksum: store.checksum,
      updated_at: store.updated_at,
    } : {
      file: STORE_FILE,
      product_count: 0,
      checksum: null,
      updated_at: null,
    },
    backup_dir: BACKUP_DIR,
    latest_backup_file: LATEST_BACKUP_FILE,
  };
}

/* ---- Local query helper (fallback when the database is unreachable) ----- */
function queryProducts(input, options = {}) {
  const products = normalizeProductList(input);
  const {
    category, subcategory, season, new_in, is_active, min_price, max_price, search,
    sort = 'newest', page = 1, limit = 24,
  } = options;

  const pageNum = Math.max(1, Number.parseInt(String(page), 10) || 1);
  const limitNum = Math.min(200, Math.max(1, Number.parseInt(String(limit), 10) || 24));

  const minP = min_price === undefined || min_price === '' ? null : Number(min_price);
  const maxP = max_price === undefined || max_price === '' ? null : Number(max_price);
  const term = search === undefined ? '' : String(search || '').trim().toLowerCase();
  const categoryKey = category === undefined ? '' : String(category || '').trim().toLowerCase();
  const subcategoryKey = subcategory === undefined ? '' : String(subcategory || '').trim().toLowerCase();
  const seasonKey = season === undefined ? '' : String(season || '').trim();
  const newIn = new_in === undefined ? null : asBoolean(new_in, false);
  const active = is_active === undefined ? null : asBoolean(is_active, false);

  let list = products.filter((product) => {
    if (categoryKey && product.category !== categoryKey) return false;
    if (subcategoryKey && product.subcategory.toLowerCase() !== subcategoryKey) return false;
    if (seasonKey && product.season !== seasonKey) return false;
    if (newIn !== null && product.new_in !== newIn) return false;
    if (active !== null && product.is_active !== active) return false;
    if (Number.isFinite(minP) && product.price < minP) return false;
    if (Number.isFinite(maxP) && product.price > maxP) return false;
    if (term.length >= 2) {
      const haystack = [product.name, product.sku, product.description, product.category_label, product.subcategory]
        .filter(Boolean).join(' ').toLowerCase();
      if (!haystack.includes(term)) return false;
    }
    return true;
  });

  const sortKey = String(sort || 'newest').trim().toLowerCase();
  const time = (value) => Date.parse(value) || 0;
  if (sortKey === 'price_asc') list = list.sort((a, b) => a.price - b.price);
  else if (sortKey === 'price_desc') list = list.sort((a, b) => b.price - a.price);
  else if (sortKey === 'name_asc') list = list.sort((a, b) => a.name.localeCompare(b.name));
  else list = list.sort((a, b) => time(b.created_at) - time(a.created_at));

  const total = list.length;
  const start = (pageNum - 1) * limitNum;
  return {
    data: list.slice(start, start + limitNum),
    meta: {
      page: pageNum,
      limit: limitNum,
      total,
      pages: Math.ceil(total / limitNum) || 0,
    },
  };
}

module.exports = {
  SCHEMA_VERSION,
  MAX_IMAGE_BYTES,
  BACKEND_ROOT,
  REPO_ROOT,
  DATA_DIR,
  STORE_FILE,
  BACKUP_DIR,
  LATEST_BACKUP_FILE,
  LEGACY_BACKUP_DIR,
  LEGACY_LATEST_FILE,
  CATEGORIES,
  CATEGORY_LABELS,
  CATEGORY_ALIASES,
  normalizeCategoryKey,
  slugifyCategoryName,
  normalizeCustomCategory,
  normalizeCustomCategoryList,
  readCustomCategories,
  writeCustomCategories,
  SEASONS,
  UUID_RE,
  ensureDir,
  ensureBackupDir,
  atomicWriteJson,
  sha256Buffer,
  stableStringify,
  checksumOf,
  asString,
  asPrice,
  asStock,
  asBoolean,
  safeImageUrl,
  normalizeProduct,
  normalizeProductList,
  describeImageReference,
  collectImageReferences,
  readLocalStore,
  readLocalStoreProducts,
  writeLocalStore,
  buildBackupPayload,
  listLocalSnapshots,
  writeBackupSnapshot,
  readLatestBackup,
  readLatestVerifiedBackup,
  readBackupSnapshot,
  getBackupStatus,
  queryProducts,
};
