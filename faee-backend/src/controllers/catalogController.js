/* ============================================================
   FAEE — Catalog & Storefront CMS Controller
   Auth-gated (role: "admin") product management with
   versioned backups on every write.

   POST   /api/admin/catalog            → create product (+ image upload)
   GET    /api/admin/catalog            → list all products (filters)
   PATCH  /api/admin/catalog/:id        → update product (+ image replace)
   DELETE /api/admin/catalog/:id        → permanent delete (snapshot kept)
   POST   /api/admin/catalog/images     → standalone image upload
   GET    /api/admin/catalog/snapshots  → list backup snapshots
   POST   /api/admin/catalog/snapshots  → manual snapshot
   POST   /api/admin/catalog/restore/:id→ restore catalog from snapshot
   ============================================================ */

const crypto = require('crypto');
const path = require('path');
const { admin } = require('../config/supabase');
const { ApiError } = require('../middleware/errorHandler');
const {
  snapshotCatalog, listSupabaseSnapshots, getSupabaseSnapshot,
  restoreFromSnapshot, listLocalSnapshots, readBackupSnapshot,
  getBackupStatus: getCatalogBackupStatus, exportBackupPayload,
  ensureBackupStorageReady, syncBackupStorageToDurable, saveProductToBackupStore, saveProductsToBackupStore,
  removeBackupStoredProduct, getBackupStorageStatus, restoreBackupProductToStore,
  restoreAllBackupProducts,
  SEASONS,
} = require('../services/catalogBackupService');
const { getBackupProduct: getBackupStoredEntry, putBackupEntry, removeBackupProduct: removeBackupEntry } = require('../services/backupStorageService');
const {
  normalizeProduct, normalizeProductList, normalizeCategoryKey, readLocalStoreProducts,
  readLatestVerifiedBackup, writeLocalStore, queryProducts,
  slugifyCategoryName, normalizeCustomCategory, readCustomCategories, writeCustomCategories,
} = require('../services/catalogStoreService');
const { storeImage } = require('../services/imageStorageService');
const { getDefaultCatalog } = require('../services/defaultCatalogService');
const { env } = require('../config/env');

const ROOT = path.resolve(__dirname, '..', '..');

const CATEGORIES = ['kaftan', 'hijabs', 'cordset', 'prayerwear', 'nightwear', 'maternity', 'kids', 'accessories'];
const CATEGORY_LABELS = {
  kaftan: 'Kaftan', hijabs: 'Hijabs', cordset: 'Cordsets',
  prayerwear: 'Prayer Wear', nightwear: 'Nightwear', maternity: 'Maternity',
  kids: 'Kids', accessories: 'Accessories',
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_PRICE = 999999.99;
const MAX_STOCK = 99999;
const MAX_NAME_LEN = 200;
const MAX_DESC_LEN = 3000;
const MAX_SIZES = 20;
const SEED_BATCH_SIZE = 50;
const DEFAULT_CATALOG_LIMIT = '200';
const MAX_CATALOG_PRODUCTS = Number(env.MAX_CATALOG_PRODUCTS) || 1000;
const CATALOG_SOFT_LIMIT = Math.min(
  MAX_CATALOG_PRODUCTS,
  Number(env.CATALOG_SOFT_LIMIT) || 500,
);

/* ---- helpers -------------------------------------------------------------- */
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

function isBlank(value) {
  return value === undefined || value === null
    || (typeof value === 'string' && value.trim() === '');
}

function sanitizeString(value, maxLen) {
  if (value == null) return '';
  const s = String(value).trim();
  /* reject control chars and common script injection patterns */
  if (/[\u0000-\u001f\u007f]/.test(s)) return '';
  if (/<script|javascript:|on\w+\s*=|data:text\/html/i.test(s)) return '';
  return s.slice(0, maxLen);
}

/* Strict price: JSON numbers or decimal numeric strings only.
   Blank / boolean / non-numeric / negative / above MAX_PRICE → null. */
function validatePrice(value) {
  if (value === null || value === undefined || typeof value === 'boolean') return null;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0 || value > MAX_PRICE) return null;
    return round2(value);
  }
  if (typeof value === 'string') {
    const raw = value.trim();
    if (!raw) return null;
    if (!/^[+]?(?:\d+\.?\d*|\.\d+)$/.test(raw)) return null;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0 || n > MAX_PRICE) return null;
    return round2(n);
  }
  return null;
}

/* Strict stock: blank / missing → 0; otherwise a whole number 0..MAX_STOCK. */
function validateStock(value) {
  if (isBlank(value)) return { valid: true, value: 0 };
  if (typeof value === 'boolean') return { valid: false, value: 0 };
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || !Number.isInteger(value) || value < 0 || value > MAX_STOCK) {
      return { valid: false, value: 0 };
    }
    return { valid: true, value };
  }
  if (typeof value === 'string') {
    const raw = value.trim();
    if (!/^\d+$/.test(raw)) return { valid: false, value: 0 };
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 0 || n > MAX_STOCK) return { valid: false, value: 0 };
    return { valid: true, value: n };
  }
  return { valid: false, value: 0 };
}

/* Strict sizes: array, JSON-encoded array string or comma-separated string.
   Rejects non-array JSON, non-string/number elements, empty/too-long entries
   and lists longer than MAX_SIZES. Blank / missing → []. */
function validateSizes(value) {
  if (value === undefined || value === null) return { valid: true, value: [] };
  if (typeof value === 'string') {
    const raw = value.trim();
    if (!raw) return { valid: true, value: [] };
    let list;
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) list = parsed;
      else if (typeof parsed === 'string' || typeof parsed === 'number') list = raw.split(',');
      else return { valid: false, value: [] };
    } catch {
      list = raw.split(',');
    }
    value = list;
  }
  if (!Array.isArray(value)) return { valid: false, value: [] };
  if (value.length > MAX_SIZES) return { valid: false, value: [] };
  const out = [];
  for (const item of value) {
    if (typeof item !== 'string' && typeof item !== 'number') return { valid: false, value: [] };
    if (typeof item === 'number' && !Number.isFinite(item)) return { valid: false, value: [] };
    const s = String(item).trim();
    if (!s || s.length > 20) return { valid: false, value: [] };
    out.push(s);
  }
  return { valid: true, value: out };
}

/* Strict season: blank / missing → 'All-Season'; non-empty must be one of SEASONS. */
function validateSeason(value) {
  if (isBlank(value)) return { valid: true, value: 'All-Season' };
  const raw = String(value).trim();
  const hit = SEASONS.find((season) => season.toLowerCase() === raw.toLowerCase());
  return hit ? { valid: true, value: hit } : { valid: false, value: 'All-Season' };
}

/* Strict boolean flag: boolean, 1/0, 'true'/'false', '1'/'0'.
   undefined → fallback; anything else (null, 'yes', 2, objects…) → invalid. */
function validateBoolean(value, fallback) {
  if (value === undefined) return { valid: true, value: fallback };
  if (typeof value === 'boolean') return { valid: true, value };
  if (typeof value === 'number') {
    if (value === 1) return { valid: true, value: true };
    if (value === 0) return { valid: true, value: false };
    return { valid: false, value: fallback };
  }
  if (typeof value === 'string') {
    const raw = value.trim().toLowerCase();
    if (raw === 'true' || raw === '1') return { valid: true, value: true };
    if (raw === 'false' || raw === '0') return { valid: true, value: false };
    return { valid: false, value: fallback };
  }
  return { valid: false, value: fallback };
}

/* Accept absolute http(s) URLs or safe relative storefront paths (./, ../, /rooted).
   The static storefront mount serves repo-root assets, so relative product
   photos (e.g. ./Products/Kaftan/...jpg) are valid storefront image URLs. */
function isValidImageUrl(value) {
  const u = String(value || '').trim();
  if (!u) return false;
  if (/^https?:\/\/[^\s]+$/i.test(u)) return true;
  /* relative path: safe characters only, no scheme, no backslash, no control chars */
  return /^[A-Za-z0-9\s._\-()\/]+$/.test(u)
    && !u.includes('://')
    && !u.includes('\\')
    && !/[\u0000-\u001f]/.test(u);
}

function sanitizeImageUrl(value) {
  const u = sanitizeString(value, 2048);
  return u && isValidImageUrl(u) ? u : null;
}

function getCategoryDefinitions() {
  try {
    return readCustomCategories();
  } catch {
    return [];
  }
}

function parseCategorySubcategories(value) {
  let raw = value;
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (!text) return [];
    try {
      const parsed = JSON.parse(text);
      raw = Array.isArray(parsed) ? parsed : text.split(/[\n,]+/);
    } catch {
      raw = text.split(/[\n,]+/);
    }
  }
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    const candidate = typeof item === 'string'
      ? item
      : (item && typeof item === 'object' ? (item.name || item.title || item.label || '') : '');
    const name = sanitizeString(candidate, 80).replace(/\s+/g, ' ').trim();
    if (!name) continue;
    const lower = name.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    out.push(name);
    if (out.length >= 40) break;
  }
  return out;
}

/* ---- Catalog capacity ---------------------------------------------------- */
function catalogCapacity(used) {
  const count = Math.max(0, Number(used) || 0);
  const max = MAX_CATALOG_PRODUCTS;
  const soft = CATALOG_SOFT_LIMIT;
  const remaining = Math.max(0, max - count);
  let status = 'ok';
  if (count >= max) status = 'full';
  else if (count >= Math.ceil(max * 0.9)) status = 'critical';
  else if (count >= soft) status = 'warning';

  const messages = {
    ok: `${count} of ${max} products — ${remaining} slots free.`,
    warning: `Storage headroom is shrinking — ${count} of ${max} products used (${remaining} left). Archive or remove older pieces before adding many more.`,
    critical: `Catalog almost full — ${count} of ${max} products used (${remaining} left). Delete or archive products before adding more.`,
    full: `Catalog capacity reached — ${max} products. Delete or archive products before adding more.`,
  };
  return {
    used: count,
    max,
    soft_limit: soft,
    remaining,
    percent: max ? Math.min(100, Math.round((count / max) * 100)) : 0,
    status,
    message: messages[status],
  };
}

async function getCatalogProductCount() {
  try {
    const res = await admin.from('products').select('id', { count: 'exact', head: true });
    if (res && !res.error && Number.isFinite(Number(res.count))) return Number(res.count);
  } catch { /* fall through to local mirror */ }
  const local = readLocalStoreProducts();
  if (Array.isArray(local)) return local.length;
  const backup = readLatestVerifiedBackup();
  return backup && Array.isArray(backup.products) ? backup.products.length : 0;
}

async function assertCatalogCapacity() {
  const used = await getCatalogProductCount();
  if (used >= MAX_CATALOG_PRODUCTS) {
    throw ApiError.conflict(
      `Catalog capacity reached (${used}/${MAX_CATALOG_PRODUCTS} products). Delete or archive products before adding more.`,
      'catalog_capacity_reached',
    );
  }
  return catalogCapacity(used);
}

function buildCategoryCounts(products) {
  const counts = { all: 0, new_in: 0 };
  CATEGORIES.forEach((key) => { counts[key] = 0; });
  for (const product of Array.isArray(products) ? products : []) {
    if (!product) continue;
    counts.all += 1;
    if (Object.prototype.hasOwnProperty.call(counts, product.category)) counts[product.category] += 1;
    if (product.new_in) counts.new_in += 1;
  }
  return counts;
}

function generateSku(name, category) {
  const prefix = (CATEGORY_LABELS[category] || category || 'GEN')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 12) || 'GEN';
  const stamp = Date.now().toString(36).toUpperCase().slice(-6);
  const rand = Math.random().toString(36).slice(2, 5).toUpperCase().padEnd(3, '0');
  return `${prefix}-${stamp}-${rand}`;
}

function chunkList(list, size) {
  const chunks = [];
  for (let i = 0; i < list.length; i += size) chunks.push(list.slice(i, i + size));
  return chunks;
}

function shapeProduct(row) {
  if (!row || typeof row !== 'object') return null;
  const product = normalizeProduct(row);
  return product.id ? product : null;
}

function isDatabaseUnavailable(error) {
  if (!error) return false;
  const code = String(error.code || '');
  const message = String(error.message || error);
  return code === 'db_not_configured'
    || /database is not configured/i.test(message)
    || /fetch failed|network|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|socket hang up/i.test(message);
}

/* ---- Backup Storage safety helpers --------------------------------------- */
function backupStorageFailure(message = 'Backup Storage is unavailable. Nothing was changed. Please try again.') {
  return new ApiError(503, message, 'backup_storage_unavailable');
}

function backupSnapshotFailure() {
  return new ApiError(
    503,
    'The catalog and its backup copy could not be saved together. Nothing was changed. Please try again.',
    'backup_snapshot_failed',
  );
}

async function prepareBackupStorage() {
  try {
    await ensureBackupStorageReady();
  } catch (err) {
    console.error('⌘ backup storage: initialisation failed:', String(err && err.message || err));
    throw backupStorageFailure();
  }
}

/* Pushes Backup Storage to the off-disk durable mirror (Supabase Storage).
   In production without a persistent volume the mirror is the only durable
   copy, so strict callers fail closed when it is unavailable. */
async function syncBackupStorageDurable({ strict = false, message } = {}) {
  try {
    const mirror = await syncBackupStorageToDurable();
    if (mirror && mirror.ok === false) {
      console.error('⌘ backup storage: durable mirror failed:', mirror.error || 'unknown error');
      if (strict && mirror.required) {
        throw backupStorageFailure(message || 'Backup Storage could not be saved to durable storage. Nothing was changed. Please try again.');
      }
    }
    return mirror;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    console.error('⌘ backup storage: durable mirror error:', String(err && err.message || err));
    if (strict) {
      throw backupStorageFailure(message || 'Backup Storage could not be saved to durable storage. Nothing was changed. Please try again.');
    }
    return null;
  }
}

async function mirrorProductToBackupStore(product, { beforeMutation = false } = {}) {
  let result;
  try {
    result = saveProductToBackupStore(product);
    if (beforeMutation && (!result || Number(result.saved) < 1)) {
      throw new Error('product copy was not persisted');
    }
  } catch (err) {
    console.error('⌘ backup storage: product save failed:', String(err && err.message || err));
    if (beforeMutation) throw backupStorageFailure();
    return null;
  }
  await syncBackupStorageDurable({ strict: beforeMutation });
  return result;
}

/* Reads the last-known-good catalog when the database is unreachable.
   Order: atomic local primary mirror → newest verified backup snapshot. */
function readCatalogFallback() {
  const local = readLocalStoreProducts();
  if (local && local.length) return { products: local, source: 'primary-mirror' };
  if (local) return { products: local, source: 'primary-mirror' };
  const backup = readLatestVerifiedBackup();
  if (backup && Array.isArray(backup.products)) {
    return { products: backup.products, source: 'backup-snapshot' };
  }
  return { products: [], source: 'unavailable' };
}

async function readAllProductsSafe() {
  try {
    const allRes = await admin.from('products').select('*');
    if (allRes && !allRes.error && Array.isArray(allRes.data)) {
      return normalizeProductList(allRes.data).filter((product) => product.id);
    }
  } catch { /* fall through to local */ }
  const local = readLocalStoreProducts();
  if (local) return local;
  const backup = readLatestVerifiedBackup();
  return backup ? backup.products : [];
}

/* ---- Server-side auto-seed of an empty products table ---------------------
   Shares one in-flight seed between concurrent requests so the first admin
   catalog load after a fresh deploy restores all 8 collections + New In. --- */
let autoSeedInFlight = null;

async function autoSeedCatalog(createdBy) {
  if (autoSeedInFlight) return autoSeedInFlight;

  autoSeedInFlight = (async () => {
    const defaults = getDefaultCatalog();
    if (!defaults.length) {
      console.error('⌘ catalog auto-seed: bundled default catalog is empty or unreadable');
      return { requested: 0, created: 0, updated: 0, skipped: 0 };
    }

    const outcome = await seedCatalogProducts(defaults, createdBy);
    const created = outcome.results.filter((r) => r.action === 'created').length;
    const updated = outcome.results.filter((r) => r.action === 'updated').length;
    const skipped = outcome.errors.length;

    try {
      const allProducts = await readAllProductsSafe();
      await snapshotCatalog({
        label: `Auto-seeded default storefront catalog (${outcome.results.length} products)`,
        snapshotType: 'import',
        productId: null,
        products: allProducts,
        createdBy,
      });
    } catch (snapErr) {
      /* non-fatal: products were already seeded */
      console.error('⌘ catalog auto-seed: backup snapshot failed:', String(snapErr && snapErr.message || snapErr));
    }

    if (skipped) {
      console.error(`⌘ catalog auto-seed: ${skipped} default product(s) skipped`,
        JSON.stringify(outcome.errors.slice(0, 3)));
    }
    return { requested: defaults.length, created, updated, skipped };
  })();

  try {
    return await autoSeedInFlight;
  } catch (err) {
    console.error('⌘ catalog auto-seed failed:', String(err && err.message || err));
    return null;
  } finally {
    autoSeedInFlight = null;
  }
}

/* ---- GET /api/admin/catalog — list all products (admin sees everything) -- */
const getCatalog = async (req, res) => {
  try {
    const {
      category, season, new_in, min_price, max_price, search, is_active,
      sort = 'newest', page = '1', limit = DEFAULT_CATALOG_LIMIT,
    } = req.query;

    const pageNum = Math.max(1, Number.parseInt(String(page), 10) || 1);
    const limitNum = Math.min(200, Math.max(1, Number.parseInt(String(limit), 10) || 200));
    const start = (pageNum - 1) * limitNum;
    const end = start + limitNum - 1;

    const sortMap = {
      newest: { column: 'created_at', ascending: false },
      price_asc: { column: 'price', ascending: true },
      price_desc: { column: 'price', ascending: false },
      name_asc: { column: 'name', ascending: true },
    };
    const sortKey = sortMap[String(sort).trim().toLowerCase()] || sortMap.newest;

    const applyCommonFilters = (query, { includeCategory = true, includeNewIn = true } = {}) => {
      if (includeCategory && category !== undefined) {
        const cat = String(category).trim().toLowerCase();
        if (CATEGORIES.includes(cat)) query = query.eq('category', cat);
      }
      if (season !== undefined) {
        const s = String(season).trim();
        if (SEASONS.includes(s)) query = query.eq('season', s);
      }
      if (includeNewIn && new_in !== undefined) {
        const flag = String(new_in).trim().toLowerCase();
        if (flag === 'true' || flag === '1') query = query.eq('new_in', true);
        else if (flag === 'false' || flag === '0') query = query.eq('new_in', false);
      }
      if (is_active !== undefined) {
        const flag = String(is_active).trim().toLowerCase();
        if (flag === 'true' || flag === '1') query = query.eq('is_active', true);
        else if (flag === 'false' || flag === '0') query = query.eq('is_active', false);
      }
      const minP = validatePrice(min_price);
      if (minP !== null && min_price !== undefined) query = query.gte('price', minP);
      const maxP = validatePrice(max_price);
      if (maxP !== null && max_price !== undefined) query = query.lte('price', maxP);
      if (search !== undefined) {
        const term = String(search).trim().slice(0, 100);
        if (term.length >= 2) {
          const safe = term.replace(/[%_,()]/g, ' ').trim().replace(/\s+/g, ' ');
          if (safe.length >= 2) {
            /* Fast server-side search across the fields the admin searches. */
            query = query.or(
              `name.ilike.%${safe}%,sku.ilike.%${safe}%,description.ilike.%${safe}%,subcategory.ilike.%${safe}%`,
            );
          }
        }
      }
      return query;
    };

    const buildQuery = () => {
      const query = applyCommonFilters(admin.from('products').select('*', { count: 'exact' }));
      return query.order(sortKey.column, { ascending: sortKey.ascending }).range(start, end);
    };

    const buildFacetQuery = () => {
      const query = applyCommonFilters(
        admin.from('products').select('category, new_in'),
        { includeCategory: false, includeNewIn: false },
      );
      return query;
    };

    const unfiltered = category === undefined && season === undefined && new_in === undefined
      && is_active === undefined && min_price === undefined && max_price === undefined && search === undefined;

    let result;
    try {
      result = await buildQuery();
      if (result.error) throw result.error;
    } catch (dbErr) {
      if (!isDatabaseUnavailable(dbErr)) throw dbErr;
      const fallback = readCatalogFallback();
      const local = queryProducts(fallback.products, {
        category, season, new_in, is_active, min_price, max_price, search,
        sort, page: pageNum, limit: limitNum,
      });
      const searchTerm = search === undefined ? '' : String(search || '').trim().toLowerCase();
      const facetProducts = fallback.products.filter((product) => {
        if (season !== undefined) {
          const s = String(season).trim();
          if (SEASONS.includes(s) && product.season !== s) return false;
        }
        if (searchTerm.length >= 2) {
          const hay = [product.name, product.sku, product.description, product.category_label, product.subcategory]
            .filter(Boolean).join(' ').toLowerCase();
          if (!hay.includes(searchTerm)) return false;
        }
        return true;
      });
      return res.status(200).json({
        status: 'success',
        data: local.data,
        meta: {
          ...local.meta,
          source: fallback.source,
          degraded: true,
          counts: buildCategoryCounts(facetProducts),
          catalog_total: fallback.products.length,
          capacity: catalogCapacity(fallback.products.length),
        },
        categories: CATEGORIES,
        category_definitions: getCategoryDefinitions(),
        seasons: SEASONS,
        warning: 'Database unreachable — serving the last known good catalog snapshot.',
      });
    }

    let data = result.data;
    let count = result.count;
    let total = typeof count === 'number' ? count : (Array.isArray(data) ? data.length : 0);

    /* Empty catalog on the default first-page view → auto-seed the bundled
       default storefront catalog (8 collections + New In), then re-query. */
    if (unfiltered && pageNum === 1 && total === 0 && !req._catalogAutoSeedTried) {
      req._catalogAutoSeedTried = true;
      const createdBy = (req.user && req.user.email) || 'system:auto-seed';
      const seeded = await autoSeedCatalog(createdBy);
      if (seeded && (seeded.created > 0 || seeded.updated > 0)) {
        result = await buildQuery();
        if (result.error) throw result.error;
        data = result.data;
        count = result.count;
        total = typeof count === 'number' ? count : (Array.isArray(data) ? data.length : 0);
      }
    }

    const list = (Array.isArray(data) ? data : []).map(shapeProduct).filter(Boolean);

    /* Lightweight facet counts for the collection chips (search + season are
       respected, category itself is not so every chip shows its true count).
       Run both metadata reads in parallel so pagination stays snappy. */
    let counts = null;
    const [facetRes, catalogTotal] = await Promise.all([
      (async () => {
        try { return await buildFacetQuery(); } catch { return null; }
      })(),
      getCatalogProductCount(),
    ]);
    if (facetRes && !facetRes.error && Array.isArray(facetRes.data)) {
      counts = buildCategoryCounts(facetRes.data.map((row) => ({
        category: row && row.category,
        new_in: row && (row.new_in === true || row.new_in === 'true'),
      })));
    }
    const capacity = catalogCapacity(catalogTotal);

    /* Keep the atomic local primary mirror fresh with the complete catalog. */
    if (unfiltered && pageNum === 1 && total <= limitNum) {
      try { writeLocalStore(list); } catch (mirrorErr) {
        console.error('⌘ catalog: primary mirror refresh failed:', String(mirrorErr && mirrorErr.message || mirrorErr));
      }
    }

    return res.status(200).json({
      status: 'success',
      data: list,
      meta: {
        page: pageNum,
        limit: limitNum,
        total,
        pages: Math.ceil(total / limitNum),
        source: 'database',
        degraded: false,
        catalog_total: catalogTotal,
        capacity,
        ...(counts ? { counts } : {}),
      },
      categories: CATEGORIES,
      category_definitions: getCategoryDefinitions(),
      seasons: SEASONS,
    });
  } catch (err) {
    if (err instanceof ApiError) return res.status(err.statusCode).json({ status: 'error', code: err.code, message: err.message });
    throw err;
  }
};

/* ---- GET /api/admin/catalog/categories — list custom categories ---------- */
const listCategories = async (req, res) => {
  return res.status(200).json({
    status: 'success',
    data: getCategoryDefinitions(),
  });
};

/* ---- POST /api/admin/catalog/categories — add a custom category ----------
   Accepts multipart/form-data (fields: name, headline, description,
   subcategories + optional hero image file) or JSON with image_url. */
const createCategory = async (req, res) => {
  try {
    const body = req.body || {};
    const title = sanitizeString(body.title || body.name, 80).replace(/\s+/g, ' ').trim();
    if (!title || title.length < 2) {
      throw new ApiError(422, 'Category name must be at least 2 characters.', 'validation_failed');
    }
    const key = slugifyCategoryName(title);
    if (!key) {
      throw new ApiError(422, 'Category name could not be converted to a valid key.', 'validation_failed');
    }
    const reserved = ['all', 'new-in', 'new'];
    if (CATEGORIES.includes(key) || reserved.includes(key)
      || normalizeCategoryKey(title) || normalizeCategoryKey(key)) {
      throw new ApiError(409, 'That category name conflicts with an existing built-in collection.', 'category_exists');
    }
    const existing = getCategoryDefinitions();
    const crumb = title.toUpperCase();
    if (existing.some((cat) => cat.key === key
      || cat.title.toLowerCase() === title.toLowerCase()
      || String(cat.crumb || '').toUpperCase() === crumb)) {
      throw new ApiError(409, 'A category with this name already exists.', 'category_exists');
    }

    const headline = sanitizeString(body.headline || body.subtitle, 200).replace(/\s+/g, ' ').trim();
    if (!headline) {
      throw new ApiError(422, 'Headline is required.', 'validation_failed');
    }
    const description = sanitizeString(body.description || body.desc, 1200);
    if (!description) {
      throw new ApiError(422, 'Description is required.', 'validation_failed');
    }
    const subcategories = parseCategorySubcategories(body.subcategories !== undefined ? body.subcategories : body.subs);
    if (!subcategories.length) {
      throw new ApiError(422, 'Add at least one sub-category.', 'validation_failed');
    }

    let imageUrl = sanitizeImageUrl(body.image_url);
    let uploaded = null;
    if (req && req.file) {
      uploaded = {
        buffer: req.file.buffer,
        originalname: String(req.file.originalname || 'category-hero').slice(0, 100),
        mimetype: String(req.file.mimetype || 'image/jpeg'),
      };
    } else if (body.image_data && body.image_name) {
      const raw = String(body.image_data);
      const base64 = raw.replace(/^data:image\/[a-z0-9.+-]+;base64,/i, '').replace(/\s+/g, '');
      let buffer;
      try { buffer = Buffer.from(base64, 'base64'); } catch { buffer = null; }
      if (!buffer || buffer.length === 0) {
        throw new ApiError(422, 'Invalid image data', 'invalid_image');
      }
      uploaded = {
        buffer,
        originalname: String(body.image_name).slice(0, 100),
        mimetype: String(body.image_mimetype || 'image/jpeg'),
      };
    }
    if (uploaded) {
      const stored = await storeImage(uploaded);
      imageUrl = stored && stored.url ? stored.url : imageUrl;
    }
    if (!imageUrl) {
      throw new ApiError(422, 'Please upload a hero image for the category.', 'validation_failed');
    }

    const now = new Date().toISOString();
    const definition = normalizeCustomCategory({
      key,
      title,
      crumb,
      headline,
      description,
      image_url: imageUrl,
      subcategories,
      created_at: now,
      updated_at: now,
    });
    if (!definition) {
      throw new ApiError(422, 'Category details could not be validated.', 'validation_failed');
    }
    const nextList = [...existing, definition];
    writeCustomCategories(nextList);
    return res.status(201).json({
      status: 'success',
      data: definition,
      categories: nextList,
      message: `"${definition.title}" category saved.`,
    });
  } catch (err) {
    if (err && err.code === 'validation_failed') {
      return res.status(422).json({
        status: 'error',
        code: 'validation_failed',
        message: err.message,
      });
    }
    if (err instanceof ApiError) {
      return res.status(err.statusCode).json({ status: 'error', code: err.code, message: err.message });
    }
    throw err;
  }
};

/* ---- DELETE /api/admin/catalog/categories/:key — remove a custom category - */
const deleteCategory = async (req, res) => {
  try {
    const rawValue = (req.params && req.params.key)
      || (req.body && (req.body.key || req.body.slug || req.body.name || req.body.title))
      || (req.query && (req.query.key || req.query.slug))
      || '';
    const key = slugifyCategoryName(rawValue);
    if (!key) {
      throw new ApiError(422, 'Category key is required.', 'validation_failed');
    }
    const existing = getCategoryDefinitions();
    const target = existing.find((cat) => cat && cat.key === key);
    if (!target) {
      throw new ApiError(404, 'Category not found.', 'category_not_found');
    }
    const nextList = existing.filter((cat) => cat && cat.key !== target.key);
    writeCustomCategories(nextList);
    return res.status(200).json({
      status: 'success',
      data: { key: target.key, title: target.title },
      categories: nextList,
      message: `"${target.title}" category removed.`,
    });
  } catch (err) {
    if (err instanceof ApiError) {
      return res.status(err.statusCode).json({ status: 'error', code: err.code, message: err.message });
    }
    throw err;
  }
};

/* ---- POST /api/admin/catalog — create product ----------------------------- */
const createProduct = async (req, res) => {
  try {
    const body = req.body || {};
    const createdBy = (req.user && req.user.email) || 'admin';

    /* ---- Field extraction & validation ---- */
    const name = sanitizeString(body.name, MAX_NAME_LEN);
    if (!name || name.length < 2) throw ApiError.badRequest('Product title must be at least 2 characters', 'invalid_name');

    const category = normalizeCategoryKey(body.category);
    if (!category) throw ApiError.badRequest(`Category must be one of: ${CATEGORIES.join(', ')}`, 'invalid_category');

    const seasonCheck = validateSeason(body.season);
    if (!seasonCheck.valid) throw ApiError.badRequest(`Season must be one of: ${SEASONS.join(', ')}`, 'invalid_season');
    const season = seasonCheck.value;

    const price = validatePrice(body.price);
    if (price === null || price < 0) throw ApiError.badRequest('Price must be a non-negative number', 'invalid_price');

    const compareProvided = !(body.compare_at_price === undefined || body.compare_at_price === null || body.compare_at_price === '');
    const compareAtPrice = compareProvided ? validatePrice(body.compare_at_price) : null;
    if (compareProvided && (compareAtPrice === null || compareAtPrice < 0)) {
      throw ApiError.badRequest('Compare price must be a non-negative number', 'invalid_compare_price');
    }

    const stockCheck = validateStock(body.stock);
    if (!stockCheck.valid) throw ApiError.badRequest(`Stock must be a whole number between 0 and ${MAX_STOCK}`, 'invalid_stock');
    const stock = stockCheck.value;

    const sizesCheck = validateSizes(body.sizes);
    if (!sizesCheck.valid) throw ApiError.badRequest(`Sizes must be up to ${MAX_SIZES} entries of 1–20 characters each`, 'invalid_sizes');
    const sizes = sizesCheck.value;

    const newInCheck = validateBoolean(body.new_in, false);
    if (!newInCheck.valid) throw ApiError.badRequest('new_in must be true or false', 'invalid_new_in');
    const newIn = newInCheck.value;

    const isActiveCheck = validateBoolean(body.is_active, true);
    if (!isActiveCheck.valid) throw ApiError.badRequest('is_active must be true or false', 'invalid_is_active');
    const isActive = isActiveCheck.value;

    const description = sanitizeString(body.description, MAX_DESC_LEN);
    const subcategory = sanitizeString(body.subcategory, 100) || null;

    const sku = sanitizeString(body.sku, 40) || generateSku(name, category);

    /* Hard capacity guard: default ceiling 1,000 (store target 500–700). */
    const capacityBefore = await assertCatalogCapacity();

    /* ---- Image handling (multipart file or URL fallback) ------------------ */
    let imageUrl = null;
    let images = [];
    let imageMeta = null;

    /* 1 · Uploaded file (multer puts it in req.file) */
    const uploadedFile = req && req.file ? req.file : null;
    if (uploadedFile) {
      const stored = await storeImage({
        buffer: uploadedFile.buffer,
        originalname: String(uploadedFile.originalname || 'upload').slice(0, 100),
        mimetype: String(uploadedFile.mimetype || 'image/jpeg'),
      });
      imageUrl = stored.url;
      images = [stored.url];
      imageMeta = {
        optimized: Boolean(stored.optimized),
        original_bytes: stored.original_bytes || uploadedFile.size || null,
        bytes: stored.bytes || uploadedFile.size || null,
        width: stored.width || null,
        height: stored.height || null,
      };
    }
    /* 2 · Validated URL fallback (any supplied non-blank URL must be valid) */
    else if (!isBlank(body.image_url)) {
      imageUrl = sanitizeImageUrl(body.image_url);
      if (!imageUrl) throw ApiError.badRequest('Invalid image URL', 'invalid_image');
      images = [imageUrl];
    }
    /* 3 · Base64 image data (non-multipart clients) */
    else if (body.image_data && body.image_name) {
      const m64 = String(body.image_data);
      const base64 = m64.replace(/^data:image\/\w+;base64,/, '');
      let buffer;
      try { buffer = Buffer.from(base64, 'base64'); } catch { buffer = null; }
      if (!buffer || buffer.length === 0) throw ApiError.badRequest('Invalid image data', 'invalid_image');
      const stored = await storeImage({
        buffer,
        originalname: String(body.image_name).slice(0, 100),
        mimetype: String(body.image_mimetype || 'image/jpeg'),
      });
      imageUrl = stored.url;
      images = [stored.url];
      imageMeta = {
        optimized: Boolean(stored.optimized),
        original_bytes: stored.original_bytes || buffer.length,
        bytes: stored.bytes || buffer.length,
        width: stored.width || null,
        height: stored.height || null,
      };
    }

    if (!imageUrl) throw ApiError.badRequest('A product image (upload or URL) is required', 'image_required');

    /* ---- Backup Storage copy is saved BEFORE the catalog write, so a
       backup failure can never leave a saved product unprotected. ---- */
    await prepareBackupStorage();
    const productId = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    const productForBackup = shapeProduct({
      id: productId, sku, name, description, category, subcategory,
      price, compare_at_price: compareAtPrice, currency: 'AED', stock, sizes,
      image_url: imageUrl, images, season, new_in: newIn, is_active: isActive,
      created_at: nowIso, updated_at: nowIso,
    });
    await mirrorProductToBackupStore(productForBackup, { beforeMutation: true });

    /* ---- Insert + mandatory snapshot; any failure after the insert rolls
       the catalog row, Backup Storage copy and primary mirror back. ---- */
    let inserted = false;
    let product = null;
    let backup = null;
    try {
      const { data, error } = await admin
        .from('products')
        .insert([{
          id: productId,
          sku, name, description, category, subcategory,
          price, compare_at_price: compareAtPrice, currency: 'AED', stock, sizes: JSON.stringify(sizes),
          image_url: imageUrl, images, season, new_in: newIn, is_active: isActive,
        }])
        .select('*')
        .single();

      if (error) throw error;
      inserted = true;

      product = shapeProduct(data) || productForBackup;
      /* Refresh the saved copy with the database timestamps (already protected). */
      await mirrorProductToBackupStore(product);

      /* ---- Primary mirror + versioned backup snapshot (mandatory) ---- */
      let allProducts = await readAllProductsSafe();
      if (!allProducts.some((item) => item.id === product.id)) allProducts = [product, ...allProducts];
      try {
        backup = await snapshotCatalog({
          label: `Created: ${name} (${sku})`,
          snapshotType: 'create',
          productId: product.id,
          products: allProducts,
          createdBy,
          strict: true,
        });
      } catch (snapErr) {
        if (snapErr && snapErr.code === 'backup_snapshot_failed') throw backupSnapshotFailure();
        throw snapErr;
      }
    } catch (writeErr) {
      if (inserted) {
        try { await admin.from('products').delete().eq('id', productId); } catch (rollbackErr) {
          console.error('⌘ catalog rollback: failed to remove inserted product:', String(rollbackErr && rollbackErr.message || rollbackErr));
        }
        try {
          removeBackupEntry(productId);
          await syncBackupStorageDurable();
        } catch (rollbackErr) {
          console.error('⌘ backup storage: rollback after failed create failed:', String(rollbackErr && rollbackErr.message || rollbackErr));
        }
        try {
          const restored = await readAllProductsSafe();
          writeLocalStore(restored);
        } catch (rollbackErr) {
          console.error('⌘ catalog rollback: primary mirror refresh failed:', String(rollbackErr && rollbackErr.message || rollbackErr));
        }
      }
      throw writeErr;
    }

    return res.status(201).json({
      status: 'success',
      data: product,
      capacity: catalogCapacity(capacityBefore.used + 1),
      ...(imageMeta ? { image: imageMeta } : {}),
      backup: {
        stored: Boolean(backup && backup.stored),
        checksum: backup && backup.checksum,
        product_count: backup && backup.product_count,
        snapshot_file: backup && backup.local && backup.local.file ? path.basename(backup.local.file) : null,
        storage_saved: true,
      },
    });
  } catch (err) {
    if (err && err.code === 'validation_failed') {
      return res.status(422).json({
        status: 'error',
        code: 'validation_failed',
        message: err.message,
        ...(Array.isArray(err.errors) ? { errors: err.errors } : {}),
      });
    }
    if (err instanceof ApiError) return res.status(err.statusCode).json({ status: 'error', code: err.code, message: err.errors ? { errors: err.errors, message: err.message } : err.message });
    throw err;
  }
};

/* ---- Shared catalog seeding (used by POST /seed AND empty-table auto-seed) - */
function validateSeedProduct(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const name = sanitizeString(source.name, MAX_NAME_LEN);
  if (!name || name.length < 2) {
    return { error: { name: String(source.name || ''), error: 'invalid_name' } };
  }
  const category = normalizeCategoryKey(source.category);
  if (!category) {
    return { error: { name, error: 'invalid_category' } };
  }
  const price = validatePrice(source.price);
  if (price === null || price < 0) {
    return { error: { name, error: 'invalid_price' } };
  }
  const compareProvided = !(source.compare_at_price === undefined || source.compare_at_price === null || source.compare_at_price === '');
  const compareAtPrice = compareProvided ? validatePrice(source.compare_at_price) : null;
  if (compareProvided && (compareAtPrice === null || compareAtPrice < 0)) {
    return { error: { name, error: 'invalid_compare_price' } };
  }
  const stockCheck = validateStock(source.stock);
  if (!stockCheck.valid) {
    return { error: { name, error: 'invalid_stock' } };
  }
  const sizesCheck = validateSizes(source.sizes);
  if (!sizesCheck.valid) {
    return { error: { name, error: 'invalid_sizes' } };
  }
  const seasonCheck = validateSeason(source.season);
  if (!seasonCheck.valid) {
    return { error: { name, error: 'invalid_season' } };
  }
  const newInCheck = validateBoolean(source.new_in, false);
  if (!newInCheck.valid) {
    return { error: { name, error: 'invalid_new_in' } };
  }
  const isActiveCheck = validateBoolean(source.is_active, true);
  if (!isActiveCheck.valid) {
    return { error: { name, error: 'invalid_is_active' } };
  }
  const stock = stockCheck.value;
  const sizes = sizesCheck.value;
  const description = sanitizeString(source.description, MAX_DESC_LEN);
  const newIn = newInCheck.value;
  const isActive = isActiveCheck.value;
  const season = seasonCheck.value;
  const imageUrl = sanitizeImageUrl(source.image_url) || null;
  if (!imageUrl) {
    return { error: { name, error: 'image_required' } };
  }
  const images = Array.isArray(source.images) && source.images.length
    ? source.images.map((x) => sanitizeImageUrl(x)).filter(Boolean)
    : [imageUrl];
  const rawSku = sanitizeString(source.sku, 40);
  const subcategory = sanitizeString(source.subcategory, 100) || null;

  return {
    payload: {
      sku: rawSku || null,
      name,
      description,
      category,
      subcategory,
      price,
      compare_at_price: compareAtPrice,
      currency: 'AED',
      stock,
      image_url: imageUrl,
      images,
      sizes: JSON.stringify(sizes),
      season,
      new_in: newIn,
      is_active: isActive,
    },
  };
}

function generateUniqueSku(category, usedSkuKeys) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const sku = generateSku('', category);
    const key = `${category}::${sku.toUpperCase()}`;
    if (!usedSkuKeys.has(key)) {
      usedSkuKeys.add(key);
      return sku;
    }
  }
  const prefix = String(CATEGORY_LABELS[category] || category || 'GEN')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 10) || 'GEN';
  const stamp = Date.now().toString(36).toUpperCase().slice(-6);
  let n = 1;
  let sku = '';
  do {
    sku = `${prefix}-${stamp}-${n}`;
    n += 1;
  } while (usedSkuKeys.has(`${category}::${sku.toUpperCase()}`));
  usedSkuKeys.add(`${category}::${sku.toUpperCase()}`);
  return sku;
}

/* Creates (or updates by exact name) every product in the payload using
   batched writes (chunks of 50) so a full 140-product import stays fast.
   Returns { results: [{ action: 'created'|'updated', product }], errors }. */
async function seedCatalogProducts(input, createdBy) {
  const rows = Array.isArray(input) ? input : [];
  const errors = [];
  const validated = [];

  for (const raw of rows) {
    const checked = validateSeedProduct(raw);
    if (checked.error) errors.push(checked.error);
    else validated.push(checked.payload);
  }

  const results = [];
  if (!validated.length) return { results, errors };

  /* One read of existing products for name matching + SKU ownership. */
  const existingRes = await admin.from('products').select('id, sku, name, category');
  if (existingRes.error) throw existingRes.error;
  const existingRows = Array.isArray(existingRes.data) ? existingRes.data : [];

  const existingByName = new Map();
  const usedSkuKeys = new Set();
  const skuKeyOwner = new Map();
  for (const row of existingRows) {
    if (!row) continue;
    if (row.name && !existingByName.has(row.name)) existingByName.set(row.name, row);
    if (row.sku) {
      const key = `${row.category || ''}::${String(row.sku).toUpperCase()}`;
      usedSkuKeys.add(key);
      if (row.id != null) skuKeyOwner.set(key, row.id);
    }
  }

  const updates = [];
  const creates = [];

  for (const item of validated) {
    const existing = existingByName.get(item.name) || null;

    if (existing) {
      let sku = item.sku;
      if (sku) {
        const key = `${item.category}::${sku.toUpperCase()}`;
        const owner = skuKeyOwner.get(key);
        if (owner != null && owner !== existing.id) sku = existing.sku || null;
      }
      if (!sku) sku = existing.sku || generateUniqueSku(item.category, usedSkuKeys);
      const key = `${item.category}::${sku.toUpperCase()}`;
      usedSkuKeys.add(key);
      skuKeyOwner.set(key, existing.id);
      updates.push({ id: existing.id, name: item.name, row: { ...item, id: existing.id, sku } });
    } else {
      let sku = item.sku;
      if (sku && usedSkuKeys.has(`${item.category}::${sku.toUpperCase()}`)) sku = null;
      if (!sku) sku = generateUniqueSku(item.category, usedSkuKeys);
      usedSkuKeys.add(`${item.category}::${sku.toUpperCase()}`);
      creates.push({ name: item.name, row: { ...item, sku } });
    }
  }

  /* Hard catalog ceiling: stop new rows at MAX_CATALOG_PRODUCTS. Updates to
     existing products are still processed so a sync never blocks. */
  const remainingSlots = Math.max(0, MAX_CATALOG_PRODUCTS - existingRows.length);
  if (creates.length > remainingSlots) {
    const skipped = creates.splice(remainingSlots);
    for (const item of skipped) {
      errors.push({
        name: item.name || '',
        error: `catalog_capacity_reached — max ${MAX_CATALOG_PRODUCTS} products`,
      });
    }
  }

  /* ---- Batched upserts for existing products (fallback per-row on error) -- */
  for (const chunk of chunkList(updates, SEED_BATCH_SIZE)) {
    const rowsPayload = chunk.map((u) => u.row);
    const { data, error } = await admin
      .from('products')
      .upsert(rowsPayload, { onConflict: 'id' })
      .select('*');

    if (!error && Array.isArray(data)) {
      for (const row of data) results.push({ action: 'updated', product: shapeProduct(row) });
      continue;
    }

    const nameById = new Map(chunk.map((u) => [u.id, u.name]));
    for (const rowPayload of rowsPayload) {
      try {
        const updateFields = { ...rowPayload };
        delete updateFields.id;
        const { data: one, error: oneErr } = await admin
          .from('products')
          .update(updateFields)
          .eq('id', rowPayload.id)
          .select('*')
          .single();
        if (oneErr) throw oneErr;
        results.push({ action: 'updated', product: shapeProduct(one) });
      } catch (rowErr) {
        errors.push({
          name: nameById.get(rowPayload.id) || rowPayload.name || '',
          error: String(rowErr && rowErr.message || rowErr),
        });
      }
    }
  }

  /* ---- Batched inserts for new products (fallback per-row on error) ------- */
  for (const chunk of chunkList(creates, SEED_BATCH_SIZE)) {
    const rowsPayload = chunk.map((c) => c.row);
    const { data, error } = await admin
      .from('products')
      .insert(rowsPayload)
      .select('*');

    if (!error && Array.isArray(data)) {
      for (const row of data) results.push({ action: 'created', product: shapeProduct(row) });
      continue;
    }

    for (const item of chunk) {
      try {
        const { data: one, error: oneErr } = await admin
          .from('products')
          .insert([item.row])
          .select('*')
          .single();
        if (oneErr) throw oneErr;
        results.push({ action: 'created', product: shapeProduct(one) });
      } catch (rowErr) {
        errors.push({ name: item.name || '', error: String(rowErr && rowErr.message || rowErr) });
      }
    }
  }

  /* Mirror every created / updated product into persistent Backup Storage. */
  const produced = results.map((item) => item.product).filter(Boolean);
  if (produced.length) {
    saveProductsToBackupStore(produced);
    await syncBackupStorageDurable();
  }

  return { results, errors };
}

/* ---- POST /api/admin/catalog/seed — batch import/sync of default catalog ---
   Creates (or updates by exact name) every product in the payload. One
   request = one rate-limit hit, so a full default storefront import stays
   under the write throttle. Returns the created/updated products. ---------- */
const seedProducts = async (req, res) => {
  try {
    const body = req.body || {};
    const createdBy = (req.user && req.user.email) || 'admin';
    const input = Array.isArray(body.products) ? body.products : [];
    if (!input.length) {
      throw ApiError.badRequest('No products to import', 'empty_seed');
    }

    await prepareBackupStorage();
    const { results, errors } = await seedCatalogProducts(input, createdBy);

    /* One backup snapshot for the whole import. */
    try {
      const allProducts = await readAllProductsSafe();
      await snapshotCatalog({
        label: `Imported/Synced default storefront catalog (${results.length} products)`,
        snapshotType: 'import',
        productId: null,
        products: allProducts,
        createdBy,
      });
    } catch (snapErr) {
      /* non-fatal: import already succeeded */
      console.error('⌘ catalog seed: backup snapshot failed:', String(snapErr && snapErr.message || snapErr));
    }

    return res.status(200).json({
      status: 'success',
      data: {
        requested: input.length,
        created: results.filter((r) => r.action === 'created').length,
        updated: results.filter((r) => r.action === 'updated').length,
        skipped: errors.length,
        results,
        errors,
      },
      message: `Catalog import complete — ${results.length} of ${input.length} products synced.`,
    });
  } catch (err) {
    if (err instanceof ApiError) return res.status(err.statusCode).json({ status: 'error', code: err.code, message: err.message });
    throw err;
  }
};

/* ---- PATCH /api/admin/catalog/:id — update product ------------------------ */
const updateProduct = async (req, res) => {
  try {
    const id = String((req.params && req.params.id) || '').trim().toLowerCase();
    if (!UUID_RE.test(id)) throw ApiError.badRequest('Identifiers must be valid UUIDs', 'invalid_identifier');

    const body = req.body || {};
    const createdBy = (req.user && req.user.email) || 'admin';

    /* ---- Fetch existing ---- */
    const { data: existing, error: readError } = await admin
      .from('products').select('*').eq('id', id).maybeSingle();
    if (readError) throw readError;
    if (!existing) throw ApiError.notFound('Product not found', 'product_missing');

    /* ---- Build update payload (only fields provided) ---------------------- */
    const update = {};

    if (body.name !== undefined) {
      const name = sanitizeString(body.name, MAX_NAME_LEN);
      if (!name || name.length < 2) throw ApiError.badRequest('Product title must be at least 2 characters', 'invalid_name');
      update.name = name;
    }
    if (body.category !== undefined) {
      const cat = normalizeCategoryKey(body.category);
      if (!cat) throw ApiError.badRequest('Invalid category', 'invalid_category');
      update.category = cat;
    }
    if (body.season !== undefined) {
      const seasonCheck = validateSeason(body.season);
      if (!seasonCheck.valid) throw ApiError.badRequest(`Season must be one of: ${SEASONS.join(', ')}`, 'invalid_season');
      update.season = seasonCheck.value;
    }
    if (body.price !== undefined) {
      const p = validatePrice(body.price);
      if (p === null || p < 0) throw ApiError.badRequest('Price must be a non-negative number', 'invalid_price');
      update.price = p;
    }
    if (body.compare_at_price !== undefined) {
      if (body.compare_at_price === null || body.compare_at_price === '') {
        update.compare_at_price = null;
      } else {
        const cp = validatePrice(body.compare_at_price);
        if (cp === null || cp < 0) throw ApiError.badRequest('Compare price must be a non-negative number', 'invalid_compare_price');
        update.compare_at_price = cp;
      }
    }
    if (body.stock !== undefined) {
      const stockCheck = validateStock(body.stock);
      if (!stockCheck.valid) throw ApiError.badRequest(`Stock must be a whole number between 0 and ${MAX_STOCK}`, 'invalid_stock');
      update.stock = stockCheck.value;
    }
    if (body.sizes !== undefined) {
      const sizesCheck = validateSizes(body.sizes);
      if (!sizesCheck.valid) throw ApiError.badRequest(`Sizes must be up to ${MAX_SIZES} entries of 1–20 characters each`, 'invalid_sizes');
      update.sizes = JSON.stringify(sizesCheck.value);
    }
    if (body.description !== undefined) update.description = sanitizeString(body.description, MAX_DESC_LEN);
    if (body.new_in !== undefined) {
      const newInCheck = validateBoolean(body.new_in, false);
      if (!newInCheck.valid) throw ApiError.badRequest('new_in must be true or false', 'invalid_new_in');
      update.new_in = newInCheck.value;
    }
    if (body.is_active !== undefined) {
      const isActiveCheck = validateBoolean(body.is_active, true);
      if (!isActiveCheck.valid) throw ApiError.badRequest('is_active must be true or false', 'invalid_is_active');
      update.is_active = isActiveCheck.value;
    }
    if (body.subcategory !== undefined) update.subcategory = sanitizeString(body.subcategory, 100) || null;

    /* ---- Image replacement (multipart file, URL, or clear) ---------------- */
    let newImageUrl = null;
    let newImages = null;
    let imageMeta = null;

    const uploadedFile = req && req.file ? req.file : null;
    if (uploadedFile) {
      const stored = await storeImage({
        buffer: uploadedFile.buffer,
        originalname: String(uploadedFile.originalname || 'upload').slice(0, 100),
        mimetype: String(uploadedFile.mimetype || 'image/jpeg'),
      });
      newImageUrl = stored.url;
      newImages = [stored.url];
      imageMeta = {
        optimized: Boolean(stored.optimized),
        original_bytes: stored.original_bytes || uploadedFile.size || null,
        bytes: stored.bytes || uploadedFile.size || null,
        width: stored.width || null,
        height: stored.height || null,
      };
      /* Previous uploaded files are retained so backup snapshots can restore
         every image reference without broken paths. */
    } else if (body.image_url !== undefined) {
      if (body.image_url === null || body.image_url === '') {
        newImageUrl = null;
        newImages = [];
      } else {
        const imageUrl = sanitizeImageUrl(body.image_url);
        if (!imageUrl) throw ApiError.badRequest('Invalid image URL', 'invalid_image');
        newImageUrl = imageUrl;
        newImages = [imageUrl];
      }
    } else if (body.image_data && body.image_name) {
      const m64 = String(body.image_data);
      const base64 = m64.replace(/^data:image\/[a-z0-9.+-]+;base64,/i, '').replace(/\s+/g, '');
      let buffer;
      try { buffer = Buffer.from(base64, 'base64'); } catch { buffer = null; }
      if (!buffer || buffer.length === 0) throw ApiError.badRequest('Invalid image data', 'invalid_image');
      const stored = await storeImage({
        buffer, originalname: String(body.image_name).slice(0, 100),
        mimetype: String(body.image_mimetype || 'image/jpeg'),
      });
      newImageUrl = stored.url;
      newImages = [stored.url];
      imageMeta = {
        optimized: Boolean(stored.optimized),
        original_bytes: stored.original_bytes || buffer.length,
        bytes: stored.bytes || buffer.length,
        width: stored.width || null,
        height: stored.height || null,
      };
    }

    if (newImageUrl !== null) update.image_url = newImageUrl;
    if (newImages !== null) update.images = newImages;

    if (Object.keys(update).length === 0) {
      return res.status(200).json({ status: 'success', data: shapeProduct(existing), message: 'No changes' });
    }

    /* ---- Save the updated copy to Backup Storage BEFORE the catalog write.
       If the database update then fails, the previous saved copy is restored. ---- */
    await prepareBackupStorage();
    const previousBackupEntry = getBackupStoredEntry(id);
    const productForBackup = shapeProduct({ ...existing, ...update, id });
    await mirrorProductToBackupStore(productForBackup, { beforeMutation: true });

    const previousRow = {
      name: existing.name,
      description: existing.description,
      category: existing.category,
      subcategory: existing.subcategory,
      price: existing.price,
      compare_at_price: existing.compare_at_price,
      currency: existing.currency,
      stock: existing.stock,
      sizes: existing.sizes,
      image_url: existing.image_url,
      images: existing.images,
      season: existing.season,
      new_in: existing.new_in,
      is_active: existing.is_active,
    };

    let updated = false;
    let product = null;
    let backup = null;
    try {
      const { data, error } = await admin
        .from('products')
        .update(update)
        .eq('id', id)
        .select('*')
        .single();
      if (error) throw error;
      updated = true;

      product = shapeProduct(data) || productForBackup;
      /* Refresh the saved copy with the database timestamps (already protected). */
      await mirrorProductToBackupStore(product);

      /* ---- Primary mirror + versioned backup snapshot (mandatory) ---- */
      let allProducts = await readAllProductsSafe();
      if (!allProducts.some((item) => item.id === product.id)) allProducts = [product, ...allProducts];
      try {
        backup = await snapshotCatalog({
          label: `Updated: ${product.name} (${product.sku})`,
          snapshotType: 'update',
          productId: product.id,
          products: allProducts,
          createdBy,
          image: (newImageUrl && /^\/uploads\//.test(newImageUrl)) ? { url: newImageUrl } : null,
          strict: true,
        });
      } catch (snapErr) {
        if (snapErr && snapErr.code === 'backup_snapshot_failed') throw backupSnapshotFailure();
        throw snapErr;
      }
    } catch (writeErr) {
      /* Restore the previous Backup Storage copy (and, after a successful DB
         update, the previous catalog row + primary mirror) so a failed strict
         snapshot never leaves a half-saved product behind. */
      try {
        if (previousBackupEntry) putBackupEntry(previousBackupEntry);
        else removeBackupEntry(id);
        await syncBackupStorageDurable();
      } catch (rollbackErr) {
        console.error('⌘ backup storage: rollback after failed update failed:', String(rollbackErr && rollbackErr.message || rollbackErr));
      }
      if (updated) {
        try { await admin.from('products').update(previousRow).eq('id', id); } catch (rollbackErr) {
          console.error('⌘ catalog rollback: failed to restore previous product row:', String(rollbackErr && rollbackErr.message || rollbackErr));
        }
        try {
          const restored = await readAllProductsSafe();
          writeLocalStore(restored);
        } catch (rollbackErr) {
          console.error('⌘ catalog rollback: primary mirror refresh failed:', String(rollbackErr && rollbackErr.message || rollbackErr));
        }
      }
      throw writeErr;
    }

    return res.status(200).json({
      status: 'success',
      data: product,
      ...(imageMeta ? { image: imageMeta } : {}),
      backup: {
        stored: Boolean(backup && backup.stored),
        checksum: backup && backup.checksum,
        product_count: backup && backup.product_count,
        snapshot_file: backup && backup.local && backup.local.file ? path.basename(backup.local.file) : null,
        storage_saved: true,
      },
    });
  } catch (err) {
    if (err && err.code === 'validation_failed') {
      return res.status(422).json({
        status: 'error',
        code: 'validation_failed',
        message: err.message,
        ...(Array.isArray(err.errors) ? { errors: err.errors } : {}),
      });
    }
    if (err instanceof ApiError) return res.status(err.statusCode).json({ status: 'error', code: err.code, message: err.errors ? { errors: err.errors, message: err.message } : err.message });
    throw err;
  }
};

/* ---- DELETE /api/admin/catalog/:id — permanent delete --------------------- */
const deleteProduct = async (req, res) => {
  try {
    const id = String((req.params && req.params.id) || '').trim().toLowerCase();
    if (!UUID_RE.test(id)) throw ApiError.badRequest('Identifiers must be valid UUIDs', 'invalid_identifier');

    const body = req.body || {};
    const createdBy = (req.user && req.user.email) || 'admin';
    const confirm = body.confirm === true || body.confirm === 'true';

    if (!confirm) throw ApiError.badRequest('Permanent deletion requires explicit confirmation', 'confirmation_required');

    /* ---- Fetch existing before deleting ---- */
    const { data: existing, error: readError } = await admin
      .from('products').select('*').eq('id', id).maybeSingle();
    if (readError) throw readError;
    if (!existing) throw ApiError.notFound('Product not found', 'product_missing');

    /* Capture full catalog before deletion for the snapshot. Uploaded image
       files are intentionally retained so a restore brings the image back. */
    const allProductsBefore = await readAllProductsSafe();
    const snapshotProducts = allProductsBefore.some((item) => item.id === id)
      ? allProductsBefore
      : [shapeProduct(existing), ...allProductsBefore].filter(Boolean);

    /* Keep the product copy in Backup Storage so it can be restored later.
       If saving the copy fails, abort the delete so the product is never lost. */
    await prepareBackupStorage();
    await mirrorProductToBackupStore(shapeProduct(existing), { beforeMutation: true });

    /* ---- Delete product + mandatory snapshot; a failed snapshot restores
       the catalog row and primary mirror so the delete never half-applies. ---- */
    let deleted = false;
    let backup = null;
    try {
      const { error: deleteError } = await admin.from('products').delete().eq('id', id);
      if (deleteError) throw deleteError;
      deleted = true;

      /* ---- Backup snapshot (keeps the deleted product + image ref in history) ---- */
      try {
        backup = await snapshotCatalog({
          label: `Deleted: ${existing.name} (${existing.sku})`,
          snapshotType: 'delete',
          productId: id,
          products: snapshotProducts,
          primaryProducts: snapshotProducts.filter((item) => item && item.id !== id),
          createdBy,
          strict: true,
        });
      } catch (snapErr) {
        if (snapErr && snapErr.code === 'backup_snapshot_failed') throw backupSnapshotFailure();
        throw snapErr;
      }
    } catch (writeErr) {
      if (deleted) {
        try { await admin.from('products').insert([existing]); } catch (rollbackErr) {
          console.error('⌘ catalog rollback: failed to restore deleted product:', String(rollbackErr && rollbackErr.message || rollbackErr));
        }
        try {
          const restored = await readAllProductsSafe();
          writeLocalStore(restored);
        } catch (rollbackErr) {
          console.error('⌘ catalog rollback: primary mirror refresh failed:', String(rollbackErr && rollbackErr.message || rollbackErr));
        }
      }
      throw writeErr;
    }

    return res.status(200).json({
      status: 'success',
      data: { id, deleted: true, name: existing.name, sku: existing.sku },
      backup: {
        stored: Boolean(backup && backup.stored),
        checksum: backup && backup.checksum,
        product_count: backup && backup.product_count,
      },
      message: `"${existing.name}" permanently deleted from the catalog. A copy was kept in Backup Storage for recovery.`,
    });
  } catch (err) {
    if (err instanceof ApiError) return res.status(err.statusCode).json({ status: 'error', code: err.code, message: err.message });
    throw err;
  }
};

/* ---- POST /api/admin/catalog/images — standalone image upload -------------
   Accepts multipart/form-data (field: image) OR JSON
   { image_data: base64, image_name, image_mimetype } from the admin drawer. */
const uploadImage = async (req, res) => {
  try {
    const body = req.body || {};
    let upload = null;

    if (req && req.file) {
      upload = {
        buffer: req.file.buffer,
        originalname: String(req.file.originalname || 'upload').slice(0, 100),
        mimetype: String(req.file.mimetype || 'image/jpeg'),
      };
    } else if (body.image_data && body.image_name) {
      const raw = String(body.image_data);
      const base64 = raw.replace(/^data:image\/[a-z0-9.+-]+;base64,/i, '').replace(/\s+/g, '');
      let buffer;
      try { buffer = Buffer.from(base64, 'base64'); } catch { buffer = null; }
      if (!buffer || buffer.length === 0) throw ApiError.badRequest('Invalid image data', 'invalid_image');
      upload = {
        buffer,
        originalname: String(body.image_name).slice(0, 100),
        mimetype: String(body.image_mimetype || 'image/jpeg'),
      };
    }

    if (!upload) throw ApiError.badRequest('No image file provided', 'missing_image');

    const stored = await storeImage({
      buffer: upload.buffer,
      originalname: upload.originalname,
      mimetype: upload.mimetype,
    });

    /* Image uploads are catalog mutations too: mirror + snapshot them. */
    const createdBy = (req.user && req.user.email) || 'admin';
    const allProducts = await readAllProductsSafe();
    const backup = await snapshotCatalog({
      label: `Image uploaded: ${upload.originalname}`,
      snapshotType: 'image',
      productId: null,
      products: allProducts,
      createdBy,
      image: {
        url: stored.url,
        provider: stored.provider,
        checksum: stored.checksum,
        originalname: upload.originalname,
      },
    });

    return res.status(200).json({
      status: 'success',
      data: {
        url: stored.url,
        path: stored.path,
        provider: stored.provider,
        checksum: stored.checksum,
        optimized: Boolean(stored.optimized),
        original_bytes: stored.original_bytes || upload.buffer.length,
        bytes: stored.bytes || upload.buffer.length,
        width: stored.width || null,
        height: stored.height || null,
        backup: {
          stored: Boolean(backup && backup.stored),
          checksum: backup && backup.checksum,
          snapshot_file: backup && backup.local && backup.local.file ? path.basename(backup.local.file) : null,
        },
      },
    });
  } catch (err) {
    if (err && err.code === 'validation_failed') {
      return res.status(422).json({
        status: 'error',
        code: 'validation_failed',
        message: err.message,
        ...(Array.isArray(err.errors) ? { errors: err.errors } : {}),
      });
    }
    if (err instanceof ApiError) return res.status(err.statusCode).json({ status: 'error', code: err.code, message: err.message });
    throw err;
  }
};

/* ---- GET /api/admin/catalog/snapshots — list backup snapshots ------------- */
const listSnapshots = async (req, res) => {
  try {
    const supabaseSnaps = await listSupabaseSnapshots(50);
    const localSnaps = listLocalSnapshots(50).map((snap) => ({
      id: snap.id,
      label: snap.label,
      snapshot_type: snap.snapshot_type,
      product_id: snap.product_id,
      product_count: snap.product_count,
      created_by: snap.created_by,
      created_at: snap.created_at,
      source: snap.source,
      checksum: snap.checksum,
      verified: snap.verified,
      image_count: snap.image_count,
    }));

    const merged = [
      ...supabaseSnaps.map((snap) => ({ ...snap, source: 'supabase', verified: true })),
      ...localSnaps,
    ]
      .sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0))
      .slice(0, 100);

    return res.status(200).json({
      status: 'success',
      data: merged,
      meta: { local_count: localSnaps.length, supabase_count: supabaseSnaps.length },
    });
  } catch (err) {
    throw err;
  }
};

/* ---- POST /api/admin/catalog/snapshots — manual snapshot ------------------ */
const createSnapshot = async (req, res) => {
  try {
    const body = req.body || {};
    const createdBy = (req.user && req.user.email) || 'admin';
    const label = sanitizeString(body.label || 'Manual catalog snapshot', 200) || 'Manual catalog snapshot';

    const allProducts = await readAllProductsSafe();
    const snap = await snapshotCatalog({
      label,
      snapshotType: 'manual',
      productId: null,
      products: allProducts,
      createdBy,
    });

    return res.status(200).json({
      status: 'success',
      message: `Snapshot stored — ${snap.product_count} products protected (checksum ${String(snap.checksum || '').slice(0, 12)}…).`,
      data: snap,
    });
  } catch (err) {
    throw err;
  }
};

/* ---- GET /api/admin/catalog/backup — Backup Storage drawer status --------- */
const getBackup = async (req, res) => {
  try {
    const status = await getCatalogBackupStatus();
    const storage = await getBackupStorageStatus();
    return res.status(200).json({
      status: 'success',
      data: {
        ...status,
        stored_count: storage.product_count,
        last_saved_at: storage.last_saved_at,
        saved_products: storage.products,
        backup_storage: {
          initialized: storage.initialized,
          updated_at: storage.updated_at,
          product_count: storage.product_count,
          last_saved_at: storage.last_saved_at,
        },
      },
    });
  } catch (err) {
    throw err;
  }
};

/* ---- POST /api/admin/catalog/backup/storage/:id/restore -------------------
   Pushes one saved product copy back into the live catalog / storefront. ---- */
const restoreBackupStorageProduct = async (req, res) => {
  try {
    const id = String((req.params && req.params.id) || '').trim().toLowerCase();
    if (!UUID_RE.test(id)) throw ApiError.badRequest('Identifiers must be valid UUIDs', 'invalid_identifier');
    const createdBy = (req.user && req.user.email) || 'admin';

    await prepareBackupStorage();
    let result;
    try {
      result = await restoreBackupProductToStore(id, createdBy);
    } catch (err) {
      if (err && err.code === 'backup_product_missing') {
        throw ApiError.notFound('This product is not in Backup Storage.', 'backup_product_missing');
      }
      throw err;
    }

    return res.status(200).json({
      status: 'success',
      message: `"${result.product.name}" restored to your store.`,
      data: result,
    });
  } catch (err) {
    if (err instanceof ApiError) return res.status(err.statusCode).json({ status: 'error', code: err.code, message: err.message });
    throw err;
  }
};

/* ---- DELETE /api/admin/catalog/backup/storage/:id -------------------------
   Removes ONLY the saved copy from Backup Storage. The live catalog and
   storefront are never touched. ------------------------------------------- */
const removeBackupStorageProduct = async (req, res) => {
  try {
    const id = String((req.params && req.params.id) || '').trim().toLowerCase();
    if (!UUID_RE.test(id)) throw ApiError.badRequest('Identifiers must be valid UUIDs', 'invalid_identifier');

    await prepareBackupStorage();
    let result;
    try {
      result = removeBackupStoredProduct(id);
    } catch (err) {
      console.error('⌘ backup storage: remove failed:', String(err && err.message || err));
      throw backupStorageFailure('Backup Storage could not be updated. Please try again.');
    }
    if (!result.removed) throw ApiError.notFound('This product is not in Backup Storage.', 'backup_product_missing');

    /* Durable copy must reflect the removal too; restore locally if it fails. */
    try {
      await syncBackupStorageDurable({
        strict: true,
        message: 'Backup Storage could not be saved to durable storage. Nothing was changed. Please try again.',
      });
    } catch (syncErr) {
      try { putBackupEntry(result.entry); } catch (rollbackErr) {
        console.error('⌘ backup storage: rollback after failed remove failed:', String(rollbackErr && rollbackErr.message || rollbackErr));
      }
      throw syncErr;
    }

    return res.status(200).json({
      status: 'success',
      message: `"${result.entry.name}" removed from Backup Storage. Your website was not changed.`,
      data: {
        id,
        removed: true,
        product_count: result.product_count,
        live_catalog_changed: false,
      },
    });
  } catch (err) {
    if (err instanceof ApiError) return res.status(err.statusCode).json({ status: 'error', code: err.code, message: err.message });
    throw err;
  }
};

/* ---- GET /api/admin/catalog/backup/export — Export Backup JSON ------------ */
const exportBackup = async (req, res) => {
  try {
    const createdBy = (req.user && req.user.email) || 'admin';
    const payload = await exportBackupPayload(createdBy);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    res.setHeader('Content-Disposition', `attachment; filename="faee-catalog-backup-${stamp}.json"`);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({ status: 'success', data: payload });
  } catch (err) {
    throw err;
  }
};

/* ---- POST /api/admin/catalog/restore/:id — restore products ---------------
   id "latest" restores every product saved in Backup Storage back into the
   live catalog (Restore All Products). Other ids remain snapshot-specific
   for API compatibility: local-<file>.json | <supabase uuid>. ------------- */
const restoreSnapshot = async (req, res) => {
  try {
    const snapshotId = String((req.params && req.params.id) || '').trim();
    const createdBy = (req.user && req.user.email) || 'admin';

    if (snapshotId === 'latest') {
      await prepareBackupStorage();
      let result;
      try {
        result = await restoreAllBackupProducts(createdBy);
      } catch (err) {
        if (err && err.code === 'backup_storage_empty') {
          throw ApiError.badRequest('Backup Storage has no saved products to restore.', 'backup_storage_empty');
        }
        throw err;
      }
      return res.status(200).json({
        status: 'success',
        message: `All ${result.restored} saved products restored to your store.`,
        data: result,
      });
    }

    let snapshot = null;
    if (snapshotId.startsWith('local-') || snapshotId.endsWith('.json')) {
      snapshot = readBackupSnapshot(snapshotId);
    } else if (UUID_RE.test(snapshotId)) {
      snapshot = await getSupabaseSnapshot(snapshotId);
    } else {
      throw ApiError.badRequest('Snapshot id must be a UUID, local-<file>.json, or latest', 'invalid_snapshot_id');
    }

    /* An explicitly requested snapshot that is missing or unreadable must
       NOT silently restore some other (newer) backup. */
    if (!snapshot || !Array.isArray(snapshot.products)) {
      throw ApiError.notFound('The requested backup snapshot could not be found — nothing was restored', 'snapshot_not_found');
    }

    const result = await restoreFromSnapshot(snapshot.products, createdBy, {
      source: snapshot.id || snapshotId || 'latest',
      label: `Restored from ${snapshot.label || 'backup'} (${snapshot.products.length} products)`,
    });

    return res.status(200).json({
      status: 'success',
      message: `Catalog restored — ${result.restored} products recovered from ${snapshot.label || 'backup'}.`,
      data: result,
    });
  } catch (err) {
    if (err instanceof ApiError) return res.status(err.statusCode).json({ status: 'error', code: err.code, message: err.message });
    throw err;
  }
};

module.exports = {
  getCatalog,
  listCategories,
  createCategory,
  deleteCategory,
  createProduct,
  updateProduct,
  deleteProduct,
  uploadImage,
  listSnapshots,
  createSnapshot,
  getBackup,
  exportBackup,
  restoreBackupStorageProduct,
  removeBackupStorageProduct,
  restoreSnapshot,
  seedProducts,
  getCategoryDefinitions,
  CATEGORIES,
  SEASONS,
};
