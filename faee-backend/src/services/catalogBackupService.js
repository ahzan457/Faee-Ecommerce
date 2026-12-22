/* ============================================================
   FAEE — Catalog Backup Service
   Versioned snapshots on every create/update/delete/image/restore.

   Every snapshot is written twice:
     1 · backups/catalog/catalog-<timestamp>.json  (history)
     2 · backups/catalog/backup-latest.json        (last known good)
   and, when Supabase is configured, to catalog_snapshots.

   Each payload carries:
     · the complete, normalised product array
     · a SHA-256 checksum of that array
     · every uploaded / storefront image reference
     · created_at + verified_at timestamps

   Restore always snapshots the current catalog first, so a restore
   can itself be rolled back. If the database is unreachable the
   restore is applied to the local persistent mirror instead.
   ============================================================ */

const crypto = require('crypto');
const path = require('path');
const { admin } = require('../config/supabase');
const { env } = require('../config/env');
const store = require('./catalogStoreService');
const backupStorage = require('./backupStorageService');
const durableStorage = require('./durableStorageService');
const imageStorage = require('./imageStorageService');

const {
  BACKUP_DIR,
  LATEST_BACKUP_FILE,
  SEASONS,
  CATEGORIES,
  UUID_RE,
  normalizeProductList,
  normalizeProduct,
  checksumOf,
  asString,
  asPrice,
  asStock,
  safeImageUrl,
  writeLocalStore,
  readLocalStoreProducts,
  buildBackupPayload,
  writeBackupSnapshot,
  readLatestBackup,
  readLatestVerifiedBackup,
  readBackupSnapshot,
  listLocalSnapshots,
  getBackupStatus: getLocalBackupStatus,
} = store;

/* Supabase CHECK constraint allows these five values. Local snapshots keep
   richer types (import / image) and are mapped to "manual" on the DB side. */
const SUPABASE_TYPES = new Set(['create', 'update', 'delete', 'manual', 'restore']);
const SEED_BATCH_SIZE = 50;

function supabaseType(snapshotType) {
  const value = String(snapshotType || 'manual');
  return SUPABASE_TYPES.has(value) ? value : 'manual';
}

function dbUnavailableError(error) {
  if (!error) return false;
  const code = String(error.code || '');
  const message = String(error.message || error);
  return code === 'db_not_configured'
    || /database is not configured/i.test(message)
    || /fetch failed|network|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|socket hang up/i.test(message);
}

/* ---- Supabase snapshot persistence -------------------------------------- */
async function persistSupabaseSnapshot({ label, snapshotType, productId, products, createdBy }) {
  if (!env.SUPABASE_ENABLED) return null;
  const list = normalizeProductList(products);
  try {
    const { data, error } = await admin
      .from('catalog_snapshots')
      .insert([{
        label: asString(label, 200) || 'Catalog snapshot',
        snapshot_type: supabaseType(snapshotType),
        product_id: UUID_RE.test(String(productId || '')) ? productId : null,
        products: list,
        product_count: list.length,
        created_by: asString(createdBy, 200) || 'system',
      }])
      .select('id, created_at, label, snapshot_type, product_count, created_by')
      .single();
    if (error) throw error;
    return data;
  } catch (err) {
    console.error('⌘ catalog backup: Supabase snapshot write failed:', String(err && err.message || err));
    return null;
  }
}

async function listSupabaseSnapshots(limit = 50) {
  if (!env.SUPABASE_ENABLED) return [];
  try {
    const { data, error } = await admin
      .from('catalog_snapshots')
      .select('id, label, snapshot_type, product_id, product_count, created_by, created_at')
      .order('created_at', { ascending: false })
      .limit(Math.min(200, Math.max(1, Number(limit) || 50)));
    if (error) throw error;
    return Array.isArray(data) ? data : [];
  } catch (err) {
    console.error('⌘ catalog backup: Supabase snapshot list failed:', String(err && err.message || err));
    return [];
  }
}

async function getSupabaseSnapshot(snapshotId) {
  if (!env.SUPABASE_ENABLED || !UUID_RE.test(String(snapshotId || ''))) return null;
  try {
    const { data, error } = await admin
      .from('catalog_snapshots')
      .select('*')
      .eq('id', snapshotId)
      .maybeSingle();
    if (error) throw error;
    if (!data) return null;
    const products = normalizeProductList(data.products);
    const checksum = checksumOf(products);
    return {
      id: data.id,
      label: data.label,
      snapshot_type: data.snapshot_type,
      product_id: data.product_id,
      product_count: products.length,
      created_by: data.created_by,
      created_at: data.created_at,
      checksum,
      verified: true,
      source: 'supabase',
      products,
    };
  } catch (err) {
    console.error('⌘ catalog backup: Supabase snapshot read failed:', String(err && err.message || err));
    return null;
  }
}

/* ---- Snapshot the full catalog after a write ---------------------------- */
async function snapshotCatalog({ label, snapshotType, productId, products, primaryProducts = null, createdBy, image = null, extra = {}, strict = false }) {
  const list = normalizeProductList(products);
  const primaryList = primaryProducts ? normalizeProductList(primaryProducts) : list;
  const payload = buildBackupPayload({
    products: list,
    type: snapshotType || 'manual',
    label,
    productId,
    createdBy,
    source: 'server',
    image,
    extra,
  });

  let primary = null;
  let primaryError = null;
  try {
    primary = writeLocalStore(primaryList);
  } catch (err) {
    primaryError = err;
    console.error('⌘ catalog backup: primary store write failed:', String(err && err.message || err));
  }

  let local = null;
  let localError = null;
  try {
    local = writeBackupSnapshot(payload);
  } catch (err) {
    localError = err;
    console.error('⌘ catalog backup: local backup write failed:', String(err && err.message || err));
  }

  /* Strict mutations: both the primary mirror and the versioned backup
     snapshot are mandatory. On failure the caller rolls back the database
     row + Backup Storage copy so no write is ever reported as saved. */
  if (strict && (primaryError || localError)) {
    const failure = new Error('Could not persist the catalog primary store and backup snapshot');
    failure.code = 'backup_snapshot_failed';
    failure.primaryFailed = Boolean(primaryError);
    failure.localFailed = Boolean(localError);
    throw failure;
  }

  /* Off-disk durable mirror (Supabase Storage) of products.json,
     backup-storage.json, backup-latest.json and the new snapshot file. */
  let durable = {
    configured: false,
    required: false,
    ok: true,
    skipped: true,
    bucket: durableStorage.BUCKET,
    uploaded: [],
    errors: [],
  };
  if (!primaryError && !localError) {
    try {
      durable = await durableStorage.mirrorCatalogState({
        snapshotFile: local && local.file ? local.file : null,
      });
    } catch (err) {
      durable = {
        configured: durableStorage.isConfigured(),
        required: durableStorage.isMirrorRequired(),
        ok: false,
        bucket: durableStorage.BUCKET,
        uploaded: [],
        errors: [{ key: '*', error: String(err && err.message || err) }],
      };
    }
  } else if (strict) {
    durable.ok = false;
  }

  if (strict && durable.required && !durable.ok) {
    const failure = new Error('Could not mirror the catalog to durable storage');
    failure.code = 'backup_snapshot_failed';
    failure.durableFailed = true;
    failure.durable = durable;
    throw failure;
  }
  if (!durable.ok && !durable.skipped) {
    console.error(
      '⌘ catalog backup: durable Supabase Storage mirror incomplete:',
      durable.errors.map((item) => `${item.key}: ${item.error}`).join('; '),
    );
  }

  const supabase = await persistSupabaseSnapshot({
    label: payload.label,
    snapshotType: payload.type,
    productId,
    products: list,
    createdBy,
  });

  return {
    stored: Boolean(local && primary),
    local,
    primary: primary ? {
      file: store.STORE_FILE,
      product_count: primary.product_count,
      checksum: primary.checksum,
      updated_at: primary.updated_at,
    } : null,
    durable,
    supabase: supabase ? { id: supabase.id, created_at: supabase.created_at } : null,
    checksum: payload.checksum,
    product_count: payload.product_count,
    image_count: payload.image_count,
    created_at: payload.created_at,
  };
}

/* Kept for callers that only have a raw snapshot object. */
function writeLatestLocalSnapshot(snapshot) {
  const payload = snapshot && snapshot.products
    ? {
      ...buildBackupPayload({
        products: snapshot.products,
        type: snapshot.type || snapshot.snapshot_type || 'manual',
        label: snapshot.label,
        productId: snapshot.product_id,
        createdBy: snapshot.createdBy || snapshot.created_by,
      }),
      ...snapshot,
    }
    : buildBackupPayload({ products: snapshot });
  return writeBackupSnapshot(payload);
}

function readLatestLocalSnapshot() {
  return readLatestBackup();
}

/* ---- Restore helpers ---------------------------------------------------- */
function skuScopeKey(category, sku) {
  return `${String(category || 'accessories').toLowerCase()}::${String(sku || '').toUpperCase()}`;
}

function uniqueSku(base, used, category) {
  const scope = String(category || 'accessories').toLowerCase();
  let sku = asString(base, 40);
  if (!sku) sku = `FAEE-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  let candidate = sku.slice(0, 34);
  let n = 1;
  while (used.has(skuScopeKey(scope, candidate))) {
    const suffix = `-R${n}`;
    candidate = `${sku.slice(0, 40 - suffix.length)}${suffix}`;
    n += 1;
  }
  used.add(skuScopeKey(scope, candidate));
  return candidate;
}

function snapshotRow(product, usedSkus) {
  const id = UUID_RE.test(product.id) ? product.id : crypto.randomUUID();
  const name = product.name && product.name.length >= 2 ? product.name : 'FAEE Piece';
  const category = CATEGORIES.includes(product.category) ? product.category : 'accessories';
  const imageUrl = safeImageUrl(product.image_url);
  const images = Array.isArray(product.images) ? product.images.map(safeImageUrl).filter(Boolean) : [];
  if (imageUrl && !images.includes(imageUrl)) images.unshift(imageUrl);

  return {
    id,
    sku: uniqueSku(product.sku, usedSkus, category),
    name,
    description: product.description || null,
    category,
    subcategory: product.subcategory || null,
    price: asPrice(product.price, 0),
    compare_at_price: product.compare_at_price == null ? null : asPrice(product.compare_at_price, null),
    currency: product.currency === 'USD' ? 'USD' : 'AED',
    stock: asStock(product.stock),
    image_url: imageUrl,
    images,
    sizes: JSON.stringify(Array.isArray(product.sizes) ? product.sizes : []),
    season: SEASONS.includes(product.season) ? product.season : 'All-Season',
    new_in: Boolean(product.new_in),
    is_active: true,
    ...(product.created_at ? { created_at: product.created_at } : {}),
  };
}

async function readCurrentCatalog() {
  if (env.SUPABASE_ENABLED) {
    try {
      const { data, error } = await admin.from('products').select('*');
      if (error) throw error;
      if (Array.isArray(data)) return normalizeProductList(data);
    } catch (err) {
      console.error('⌘ catalog restore: current catalog read failed:', String(err && err.message || err));
    }
  }
  const local = readLocalStoreProducts();
  if (local) return local;
  const latest = readLatestVerifiedBackup();
  return latest ? latest.products : [];
}

async function restoreToDatabase(products) {
  const list = normalizeProductList(products);
  const usedSkus = new Set();
  const rows = list.map((product) => snapshotRow(product, usedSkus));

  /* Read the existing ids first so extras can be deactivated only after the
     restore has succeeded. This avoids leaving an empty storefront if the
     upsert fails midway. */
  const existingRes = await admin.from('products').select('id');
  if (existingRes.error) throw existingRes.error;
  const existingIds = (Array.isArray(existingRes.data) ? existingRes.data : [])
    .map((row) => row && row.id)
    .filter((id) => UUID_RE.test(String(id || '')));

  for (let i = 0; i < rows.length; i += SEED_BATCH_SIZE) {
    const chunk = rows.slice(i, i + SEED_BATCH_SIZE);
    const { error } = await admin.from('products').upsert(chunk, { onConflict: 'id' });
    if (!error) continue;

    /* Per-row fallback so one bad snapshot row cannot block the whole restore. */
    for (const row of chunk) {
      const { error: rowError } = await admin.from('products').upsert([row], { onConflict: 'id' });
      if (rowError) {
        throw new Error(`Restore failed for "${row.name}": ${rowError.message || rowError}`);
      }
    }
  }

  const restoredIds = new Set(rows.map((row) => row.id));
  const extras = existingIds.filter((id) => !restoredIds.has(id));
  for (let i = 0; i < extras.length; i += SEED_BATCH_SIZE) {
    const chunk = extras.slice(i, i + SEED_BATCH_SIZE);
    const { error } = await admin.from('products').update({ is_active: false }).in('id', chunk);
    if (error) {
      console.error('⌘ catalog restore: could not hide extra products:', String(error.message || error));
    }
  }

  const allRes = await admin.from('products').select('*');
  if (allRes.error) throw allRes.error;
  return normalizeProductList(allRes.data);
}

/* ---- Restore catalog from a snapshot payload ---------------------------- */
async function restoreFromSnapshot(products, createdBy, options = {}) {
  const requested = normalizeProductList(products);
  const source = options.source || 'snapshot';

  /* 0 · Make uploaded photos durable before restoring: /uploads/* references
     are copied to Supabase Storage and rewritten to public durable URLs. */
  const imageMigration = await imageStorage.ensureDurableImageReferences(requested);
  const list = imageMigration.products;
  const snapshotLabel = asString(options.label, 200) || `Restore from backup (${list.length} products)`;

  /* 1 · Safety snapshot of the current catalog before anything changes. */
  const current = await readCurrentCatalog();
  await snapshotCatalog({
    label: `Pre-restore safety snapshot (${current.length} products)`,
    snapshotType: 'manual',
    productId: null,
    products: current,
    createdBy,
    extra: { reason: 'pre-restore' },
  });

  /* 2 · Apply to the database, or to the local mirror when the DB is down. */
  if (env.SUPABASE_ENABLED) {
    try {
      const restored = await restoreToDatabase(list);
      const result = await snapshotCatalog({
        label: snapshotLabel,
        snapshotType: 'restore',
        productId: null,
        products: restored,
        createdBy,
        extra: { restored_from: source, restored_count: list.length },
      });
      return {
        restored: list.length,
        mode: 'database',
        source,
        backup: result,
        checksum: result.checksum,
        product_count: result.product_count,
        image_migration: imageMigrationSummary(imageMigration),
      };
    } catch (err) {
      if (!dbUnavailableError(err)) throw err;
      console.error('⌘ catalog restore: database unavailable, applying to local mirror:', String(err && err.message || err));
    }
  }

  const local = writeLocalStore(list);
  const result = await snapshotCatalog({
    label: snapshotLabel,
    snapshotType: 'restore',
    productId: null,
    products: list,
    createdBy,
    extra: { restored_from: source, restored_count: list.length, mode: 'local' },
  });
  return {
    restored: list.length,
    mode: 'local',
    source,
    backup: result,
    checksum: local.checksum,
    product_count: local.product_count,
    image_migration: imageMigrationSummary(imageMigration),
    warning: 'Database unavailable — restored to the local persistent mirror. It will be served until the database returns.',
  };
}

function imageMigrationSummary(migration) {
  if (!migration) return null;
  return {
    configured: Boolean(migration.configured),
    skipped: Boolean(migration.skipped),
    rewritten: Number(migration.rewritten) || 0,
    uploaded: Number(migration.uploaded) || 0,
    missing: Array.isArray(migration.missing) ? migration.missing.length : 0,
    errors: Array.isArray(migration.errors) ? migration.errors.length : 0,
  };
}

/* ---- Product-level Backup Storage -------------------------------------- */
/* Seeds the persistent backup store from the live catalog on first use. */
async function ensureBackupStorageReady() {
  if (backupStorage.isInitialized()) return;
  const current = await readCurrentCatalog();
  if (current && current.length) {
    backupStorage.initializeBackupStorage(current);
    /* First-run seed: push the durable off-disk copy once. */
    const mirror = await backupStorage.syncBackupStorageDurable();
    if (mirror && mirror.ok === false) {
      console.error('⌘ backup storage: durable mirror of initial seed failed:', mirror.error || 'unknown error');
    }
  }
}

/* Awaited by catalog mutations so Backup Storage is mirrored off-disk. */
function syncBackupStorageToDurable() {
  return backupStorage.syncBackupStorageDurable();
}

function saveProductToBackupStore(product, options = {}) {
  return backupStorage.saveBackupProducts([product], options);
}

function saveProductsToBackupStore(products, options = {}) {
  return backupStorage.saveBackupProducts(products, options);
}

function removeBackupStoredProduct(id) {
  return backupStorage.removeBackupProduct(id);
}

async function getBackupStorageStatus() {
  await ensureBackupStorageReady();
  return backupStorage.getBackupStorageSummary();
}

function backupStorageError(message, code) {
  const err = new Error(message);
  err.code = code;
  err.statusCode = 404;
  return err;
}

async function readDatabaseProducts() {
  const res = await admin.from('products').select('*');
  if (res.error) throw res.error;
  return normalizeProductList(res.data);
}

/* Upserts products into the live catalog. Existing products that are not in
   the restore list are left untouched, so restoring never removes live data. */
async function upsertRestoreRowsIntoDatabase(products) {
  const list = normalizeProductList(products);
  const existingRes = await admin.from('products').select('*');
  if (existingRes.error) throw existingRes.error;
  const existingRows = Array.isArray(existingRes.data) ? existingRes.data : [];

  const restoredIds = new Set(list.map((product) => String(product.id || '').toLowerCase()));
  const usedSkus = new Set();
  for (const row of existingRows) {
    if (!row || !row.sku) continue;
    if (restoredIds.has(String(row.id || '').toLowerCase())) continue;
    usedSkus.add(skuScopeKey(row.category, row.sku));
  }

  const rows = list.map((product) => snapshotRow(product, usedSkus));
  for (let i = 0; i < rows.length; i += SEED_BATCH_SIZE) {
    const chunk = rows.slice(i, i + SEED_BATCH_SIZE);
    const { error } = await admin.from('products').upsert(chunk, { onConflict: 'id' });
    if (!error) continue;
    for (const row of chunk) {
      const { error: rowError } = await admin.from('products').upsert([row], { onConflict: 'id' });
      if (rowError) throw new Error(`Restore failed for "${row.name}": ${rowError.message || rowError}`);
    }
  }

  return readDatabaseProducts();
}

async function restoreBackupProductToStore(productId, createdBy) {
  await ensureBackupStorageReady();
  const id = String(productId || '').trim();
  if (!UUID_RE.test(id)) {
    const err = backupStorageError('This product is not in Backup Storage.', 'backup_product_missing');
    err.statusCode = 400;
    throw err;
  }
  const entry = backupStorage.getBackupProduct(id);
  if (!entry) throw backupStorageError('This product is not in Backup Storage.', 'backup_product_missing');

  const productBeforeMigration = normalizeProduct(entry);
  productBeforeMigration.is_active = true;
  const imageMigration = await imageStorage.ensureDurableImageReferences([productBeforeMigration]);
  const product = imageMigration.products[0] || productBeforeMigration;
  const label = `Restored to store: ${product.name}`;

  if (env.SUPABASE_ENABLED) {
    try {
      const allProducts = await upsertRestoreRowsIntoDatabase([product]);
      const restoredProduct = allProducts.find((item) => String(item.id).toLowerCase() === id.toLowerCase()) || product;
      try { writeLocalStore(allProducts); } catch (mirrorErr) {
        console.error('⌘ backup storage restore: primary mirror refresh failed:', String(mirrorErr && mirrorErr.message || mirrorErr));
      }
      const backup = await snapshotCatalog({
        label,
        snapshotType: 'restore',
        productId: restoredProduct.id,
        products: allProducts,
        createdBy,
        extra: { restored_from: 'backup-storage', restored_count: 1 },
      });
      return {
        restored: 1,
        mode: 'database',
        product: restoredProduct,
        backup,
        checksum: backup.checksum,
        product_count: backup.product_count,
        image_migration: imageMigrationSummary(imageMigration),
      };
    } catch (err) {
      if (!dbUnavailableError(err)) throw err;
      console.error('⌘ backup storage restore: database unavailable, applying to local mirror:', String(err && err.message || err));
    }
  }

  const current = normalizeProductList(readLocalStoreProducts() || []);
  const index = current.findIndex((item) => String(item.id).toLowerCase() === id.toLowerCase());
  const restoredProduct = normalizeProduct(product);
  restoredProduct.is_active = true;
  if (index >= 0) current[index] = restoredProduct;
  else current.unshift(restoredProduct);
  writeLocalStore(current);
  const backup = await snapshotCatalog({
    label,
    snapshotType: 'restore',
    productId: restoredProduct.id,
    products: current,
    createdBy,
    extra: { restored_from: 'backup-storage', restored_count: 1, mode: 'local' },
  });
  return {
    restored: 1,
    mode: 'local',
    product: restoredProduct,
    backup,
    checksum: backup.checksum,
    product_count: backup.product_count,
    image_migration: imageMigrationSummary(imageMigration),
    warning: 'Database unavailable — restored to the local persistent mirror.',
  };
}

async function restoreAllBackupProducts(createdBy) {
  await ensureBackupStorageReady();
  const entries = backupStorage.listBackupProducts();
  const savedProducts = normalizeProductList(entries.map((entry) => normalizeProduct(entry)));
  if (!savedProducts.length) {
    const err = new Error('Backup Storage has no saved products to restore.');
    err.code = 'backup_storage_empty';
    err.statusCode = 400;
    throw err;
  }
  const imageMigration = await imageStorage.ensureDurableImageReferences(savedProducts);
  const products = imageMigration.products;

  const label = `Restored all saved products (${products.length} products)`;

  if (env.SUPABASE_ENABLED) {
    try {
      const allProducts = await upsertRestoreRowsIntoDatabase(products);
      try { writeLocalStore(allProducts); } catch (mirrorErr) {
        console.error('⌘ backup storage restore-all: primary mirror refresh failed:', String(mirrorErr && mirrorErr.message || mirrorErr));
      }
      const backup = await snapshotCatalog({
        label,
        snapshotType: 'restore',
        productId: null,
        products: allProducts,
        createdBy,
        extra: { restored_from: 'backup-storage', restored_count: products.length },
      });
      return {
        restored: products.length,
        mode: 'database',
        source: 'backup-storage',
        backup,
        checksum: backup.checksum,
        product_count: backup.product_count,
        image_migration: imageMigrationSummary(imageMigration),
      };
    } catch (err) {
      if (!dbUnavailableError(err)) throw err;
      console.error('⌘ backup storage restore-all: database unavailable, applying to local mirror:', String(err && err.message || err));
    }
  }

  const byId = new Map(normalizeProductList(readLocalStoreProducts() || []).map((product) => [product.id, product]));
  for (const product of products) {
    const restored = normalizeProduct(product);
    restored.is_active = true;
    byId.set(restored.id, restored);
  }
  const merged = [...byId.values()];
  writeLocalStore(merged);
  const backup = await snapshotCatalog({
    label,
    snapshotType: 'restore',
    productId: null,
    products: merged,
    createdBy,
    extra: { restored_from: 'backup-storage', restored_count: products.length, mode: 'local' },
  });
  return {
    restored: products.length,
    mode: 'local',
    source: 'backup-storage',
    backup,
    checksum: backup.checksum,
    product_count: backup.product_count,
    image_migration: imageMigrationSummary(imageMigration),
    warning: 'Database unavailable — restored to the local persistent mirror.',
  };
}

/* ---- Backup status / export --------------------------------------------- */
async function getBackupStatus() {
  const local = getLocalBackupStatus();
  const supabaseSnapshots = await listSupabaseSnapshots(200);
  const latestSupabase = supabaseSnapshots.length ? supabaseSnapshots[0] : null;
  return {
    ...local,
    supabase_snapshot_count: supabaseSnapshots.length,
    latest_supabase: latestSupabase ? {
      id: latestSupabase.id,
      label: latestSupabase.label,
      type: latestSupabase.snapshot_type,
      created_at: latestSupabase.created_at,
      product_count: latestSupabase.product_count,
      source: 'supabase',
    } : null,
    storage: {
      primary: 'atomic JSON mirror + Supabase',
      backups: 'backups/catalog + backup-latest.json',
      supabase: env.SUPABASE_ENABLED ? 'configured' : 'not configured',
      durable: {
        mirror: durableStorage.isConfigured() ? 'supabase-storage' : 'not configured',
        bucket: durableStorage.BUCKET,
        mirror_required: durableStorage.isMirrorRequired(),
        last_hydration: durableStorage.getHydrationStatus(),
      },
    },
  };
}

async function exportBackupPayload(createdBy) {
  let snapshot = readLatestVerifiedBackup();
  if (!snapshot) {
    const current = await readCurrentCatalog();
    const result = await snapshotCatalog({
      label: 'Export snapshot',
      snapshotType: 'manual',
      productId: null,
      products: current,
      createdBy,
      extra: { reason: 'export' },
    });
    snapshot = {
      id: result.local ? `local-${path.basename(result.local.file)}` : 'latest',
      label: 'Export snapshot',
      snapshot_type: 'manual',
      product_count: result.product_count,
      checksum: result.checksum,
      created_at: result.created_at,
      verified: true,
      products: current,
      images: store.collectImageReferences(current),
      image_count: result.image_count,
    };
  }
  return {
    ...snapshot,
    exported_at: new Date().toISOString(),
    exported_by: createdBy || 'admin',
    kind: 'faee-catalog-backup-export',
    schema_version: store.SCHEMA_VERSION,
  };
}

module.exports = {
  SEASONS,
  BACKUP_DIR,
  SNAPSHOT_FILE: LATEST_BACKUP_FILE,
  ensureBackupDir: store.ensureBackupDir,
  atomicWriteJson: store.atomicWriteJson,
  listLocalSnapshots,
  readLatestLocalSnapshot,
  writeLatestLocalSnapshot,
  persistSupabaseSnapshot,
  listSupabaseSnapshots,
  getSupabaseSnapshot,
  restoreFromSnapshot,
  snapshotCatalog,
  readBackupSnapshot,
  getBackupStatus,
  exportBackupPayload,
  readCurrentCatalog,
  ensureBackupStorageReady,
  syncBackupStorageToDurable,
  saveProductToBackupStore,
  saveProductsToBackupStore,
  removeBackupStoredProduct,
  getBackupStorageStatus,
  restoreBackupProductToStore,
  restoreAllBackupProducts,
  backupStorage,
};
