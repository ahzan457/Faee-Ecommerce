/* ============================================================
   FAEE — Product-Level Backup Storage
   Persistent, atomic store of saved product copies used by the
   Admin Backup Storage drawer.

   Guarantees:
   · Every write is atomic (temp file + fsync + rename).
   · Entries are normalised products plus a saved_at timestamp.
   · Removing an entry only touches this store — never the live
     products catalog or storefront.
   · Write failures throw so callers can fail safely and never
     report success while a product copy is missing.
   ============================================================ */

const fs = require('fs');
const path = require('path');
const storage = require('../config/storage');
const store = require('./catalogStoreService');
const durableStorage = require('./durableStorageService');

const BACKUP_STORAGE_FILE = storage.BACKUP_STORAGE_FILE;
const BACKUP_STORAGE_KIND = 'faee-backup-storage';
const BACKUP_STORAGE_SCHEMA = 1;

function normalizeSavedAt(value, fallback) {
  const raw = store.asString(value, 40);
  if (raw) {
    const date = new Date(raw);
    if (!Number.isNaN(date.getTime())) return date.toISOString();
  }
  if (fallback) {
    const date = new Date(fallback);
    if (!Number.isNaN(date.getTime())) return date.toISOString();
  }
  return new Date().toISOString();
}

function normalizeEntry(raw, fallbackSavedAt) {
  if (!raw || typeof raw !== 'object') return null;
  const product = store.normalizeProduct(raw);
  if (!product.id) return null;
  return {
    ...product,
    saved_at: normalizeSavedAt(raw.saved_at || raw.savedAt, fallbackSavedAt || product.updated_at || product.created_at),
  };
}

function normalizeEntries(list, fallbackSavedAt) {
  const byId = new Map();
  for (const raw of Array.isArray(list) ? list : []) {
    const entry = normalizeEntry(raw, fallbackSavedAt);
    if (!entry) continue;
    byId.set(entry.id, entry);
  }
  return [...byId.values()];
}

function readRawStorage() {
  try {
    const parsed = JSON.parse(fs.readFileSync(BACKUP_STORAGE_FILE, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function readBackupStorage() {
  const parsed = readRawStorage();
  if (!parsed) return null;
  return {
    schema_version: BACKUP_STORAGE_SCHEMA,
    kind: BACKUP_STORAGE_KIND,
    initialized_at: parsed.initialized_at || null,
    updated_at: parsed.updated_at || null,
    products: normalizeEntries(parsed.products, parsed.updated_at),
  };
}

function isInitialized() {
  const parsed = readRawStorage();
  return Boolean(parsed && parsed.initialized_at && Array.isArray(parsed.products));
}

function writeBackupStorage(products, { initializedAt = null, updatedAt = new Date().toISOString() } = {}) {
  const stamp = normalizeSavedAt(updatedAt);
  const entries = normalizeEntries(products, stamp);
  const existing = readRawStorage();
  const payload = {
    schema_version: BACKUP_STORAGE_SCHEMA,
    kind: BACKUP_STORAGE_KIND,
    initialized_at: normalizeSavedAt(initializedAt || (existing && existing.initialized_at), stamp),
    updated_at: stamp,
    product_count: entries.length,
    products: entries,
  };
  store.atomicWriteJson(BACKUP_STORAGE_FILE, payload);
  /* Off-disk durable mirror (Supabase Storage). Non-strict callers rely on the
     background queue; strict catalog mutations await syncBackupStorageDurable. */
  durableStorage.scheduleMirrorBackupStorage();
  return payload;
}

/* Awaited by catalog mutations so a product save is never reported while the
   durable off-disk copy of Backup Storage is missing (production without a
   persistent volume). */
async function syncBackupStorageDurable() {
  return durableStorage.mirrorBackupStorageFile();
}

/* First-run seed from the live catalog. Once initialized, an empty file stays
   empty if the admin removes every saved product — we never silently refill it. */
function initializeBackupStorage(products) {
  if (isInitialized()) return readBackupStorage();
  const list = Array.isArray(products) ? products : [];
  if (!list.length) return null;
  const now = new Date().toISOString();
  const entries = [];
  for (const raw of list) {
    const product = store.normalizeProduct(raw);
    if (!product.id) continue;
    entries.push({
      ...product,
      saved_at: normalizeSavedAt(product.updated_at || product.created_at, now),
    });
  }
  return writeBackupStorage(entries, { initializedAt: now, updatedAt: now });
}

function listBackupProducts() {
  const storage = readBackupStorage();
  if (!storage) return [];
  return storage.products
    .slice()
    .sort((a, b) => (Date.parse(b.saved_at) || 0) - (Date.parse(a.saved_at) || 0));
}

function getBackupProduct(id) {
  const key = String(id || '').trim().toLowerCase();
  if (!key) return null;
  return listBackupProducts().find((entry) => String(entry.id).toLowerCase() === key) || null;
}

/* Saves / mirrors one or more product copies. Throws on any write failure. */
function saveBackupProducts(products, { savedAt = new Date().toISOString() } = {}) {
  const list = Array.isArray(products) ? products : [products];
  const current = readBackupStorage();
  const now = normalizeSavedAt(savedAt);
  const byId = new Map((current ? current.products : []).map((entry) => [entry.id, entry]));
  const savedEntries = [];

  for (const raw of list) {
    const product = store.normalizeProduct(raw);
    if (!product.id) continue;
    const entry = { ...product, saved_at: now };
    byId.set(entry.id, entry);
    savedEntries.push(entry);
  }

  if (!savedEntries.length) {
    return { saved: 0, product_count: byId.size, entries: [] };
  }

  const payload = writeBackupStorage([...byId.values()], {
    initializedAt: current && current.initialized_at ? current.initialized_at : now,
    updatedAt: now,
  });
  return { saved: savedEntries.length, product_count: payload.products.length, entries: savedEntries };
}

/* Restores an exact previous entry (used for rollback after a failed DB write). */
function putBackupEntry(entry) {
  if (!entry || !entry.id) return null;
  const current = readBackupStorage();
  const now = new Date().toISOString();
  const byId = new Map((current ? current.products : []).map((item) => [item.id, item]));
  byId.set(entry.id, normalizeEntry(entry, entry.saved_at || now));
  const payload = writeBackupStorage([...byId.values()], {
    initializedAt: current && current.initialized_at ? current.initialized_at : now,
    updatedAt: now,
  });
  return payload;
}

/* Removes ONLY from Backup Storage. Never touches the live product catalog. */
function removeBackupProduct(id) {
  const key = String(id || '').trim().toLowerCase();
  if (!key) return { removed: false, product_count: null, entry: null };
  const current = readBackupStorage();
  if (!current) return { removed: false, product_count: 0, entry: null };
  const target = current.products.find((entry) => String(entry.id).toLowerCase() === key) || null;
  if (!target) return { removed: false, product_count: current.products.length, entry: null };
  const remaining = current.products.filter((entry) => String(entry.id).toLowerCase() !== key);
  const now = new Date().toISOString();
  const payload = writeBackupStorage(remaining, {
    initializedAt: current.initialized_at || now,
    updatedAt: now,
  });
  return { removed: true, product_count: payload.products.length, entry: target };
}

function summarize(entry) {
  return {
    id: entry.id,
    sku: entry.sku,
    name: entry.name,
    category: entry.category,
    category_label: entry.category_label,
    price: entry.price,
    currency: entry.currency,
    saved_at: entry.saved_at,
  };
}

function getBackupStorageSummary() {
  const storage = readBackupStorage();
  const products = listBackupProducts();
  return {
    initialized: Boolean(storage && storage.initialized_at),
    updated_at: storage ? storage.updated_at : null,
    product_count: products.length,
    last_saved_at: products.length ? products[0].saved_at : null,
    products: products.map(summarize),
  };
}

module.exports = {
  BACKUP_STORAGE_FILE,
  BACKUP_STORAGE_KIND,
  BACKUP_STORAGE_SCHEMA,
  readBackupStorage,
  isInitialized,
  initializeBackupStorage,
  listBackupProducts,
  getBackupProduct,
  saveBackupProducts,
  putBackupEntry,
  removeBackupProduct,
  syncBackupStorageDurable,
  getBackupStorageSummary,
};
