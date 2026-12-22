/* ============================================================
   FAEE — Durable Storage Service (Supabase Storage mirror)

   Keeps an off-disk, encrypted-at-rest copy of everything FAEE cannot
   afford to lose on a restart/redeploy:
     · catalog/products.json             (primary catalog mirror)
     · catalog/backup-storage.json       (Backup Storage drawer copies)
     · catalog/backups/backup-latest.json + catalog-*.json snapshots

   Objects live in a PRIVATE Supabase Storage bucket (default
   "faee-catalog-backups"). The service-role key is the only key that
   can read or write it; product photos use the public "faee-catalog"
   bucket handled by imageStorageService.

   Guarantees:
     · Local atomic writes always happen first (fast path + offline).
     · Mutations await the mirror; strict production mutations fail
       closed when the mirror (the only off-disk copy) fails.
     · Boot hydration restores missing/newer files from Supabase before
       the API starts serving, so a fresh container/redeploy comes back
       with the full catalog, Backup Storage and snapshot history.
   ============================================================ */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { env, isProduction } = require('../config/env');
const storage = require('../config/storage');
const { admin } = require('../config/supabase');

const BUCKET = storage.SUPABASE_DATA_BUCKET;
const KEY_STORE = 'catalog/products.json';
const KEY_BACKUP_STORAGE = 'catalog/backup-storage.json';
const KEY_BACKUP_PREFIX = 'catalog/backups';
const KEY_BACKUP_LATEST = `${KEY_BACKUP_PREFIX}/backup-latest.json`;

const LIST_TIMEOUT_MS = 10000;
const TRANSFER_TIMEOUT_MS = 15000;
const HYDRATE_TIMEOUT_MS = 30000;

const bucketCache = new Map();
let lastHydration = { at: null, restored: [], errors: [], ok: null };

function isConfigured() {
  return Boolean(storage.SUPABASE_STORAGE_AVAILABLE && env.SUPABASE_ENABLED);
}

/* Strict production mutations require the Supabase mirror when there is no
   persistent volume — local disk would otherwise be the only copy. */
function isMirrorRequired() {
  return Boolean(isProduction && isConfigured() && !storage.USING_PERSISTENT_VOLUME);
}

function errorMessage(err) {
  if (!err) return 'unknown error';
  if (typeof err === 'string') return err;
  return String(err.message || err.error_description || err.code || err);
}

function withTimeout(promise, ms, label) {
  let timer = null;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    if (timer && typeof timer.unref === 'function') timer.unref();
  });
  return Promise.race([Promise.resolve(promise), timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/* ---- Buckets -------------------------------------------------------------- */
async function ensureBucket(bucket = BUCKET, { public: isPublic = false } = {}) {
  if (!isConfigured()) throw new Error('Supabase Storage is not configured');
  if (bucketCache.has(bucket)) return bucket;

  const listed = await withTimeout(admin.storage.listBuckets(), LIST_TIMEOUT_MS, 'storage.listBuckets');
  if (listed.error) throw listed.error;
  const buckets = Array.isArray(listed.data) ? listed.data : [];
  if (!buckets.some((item) => item && item.name === bucket)) {
    const created = await withTimeout(
      admin.storage.createBucket(bucket, { public: Boolean(isPublic) }),
      LIST_TIMEOUT_MS,
      `storage.createBucket(${bucket})`,
    );
    if (created.error && !/already exists|duplicate/i.test(errorMessage(created.error))) {
      throw created.error;
    }
  }
  bucketCache.set(bucket, { public: Boolean(isPublic) });
  return bucket;
}

/* ---- Object primitives ---------------------------------------------------- */
async function uploadObject({
  bucket = BUCKET,
  key,
  buffer,
  contentType = 'application/json',
  cacheControl = '0',
  upsert = true,
  public: isPublic = false,
}) {
  if (!isConfigured()) throw new Error('Supabase Storage is not configured');
  if (!key) throw new Error('uploadObject requires a key');
  const payload = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || '');
  let lastError = null;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      if (attempt > 0) bucketCache.delete(bucket);
      await ensureBucket(bucket, { public: isPublic });
      const result = await withTimeout(
        admin.storage.from(bucket).upload(key, payload, { contentType, cacheControl, upsert: Boolean(upsert) }),
        TRANSFER_TIMEOUT_MS,
        `storage.upload(${key})`,
      );
      if (result.error) throw result.error;
      return {
        bucket,
        key,
        path: result.data && result.data.path ? result.data.path : key,
        bytes: payload.length,
      };
    } catch (err) {
      lastError = err;
      if (attempt === 0) await sleep(250);
    }
  }
  throw lastError || new Error(`upload failed for ${key}`);
}

async function downloadObject({ bucket = BUCKET, key }) {
  if (!isConfigured()) return null;
  const result = await withTimeout(
    admin.storage.from(bucket).download(key),
    TRANSFER_TIMEOUT_MS,
    `storage.download(${key})`,
  );
  if (result.error) {
    const message = errorMessage(result.error);
    if (/not found|does not exist|no such object|404/i.test(message) || result.error.statusCode === '404') return null;
    throw result.error;
  }
  const data = result.data;
  if (!data) return null;
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  if (typeof data.arrayBuffer === 'function') return Buffer.from(await data.arrayBuffer());
  if (typeof data === 'string') return Buffer.from(data);
  return Buffer.from(data);
}

async function listObjects({ bucket = BUCKET, prefix = '' } = {}) {
  if (!isConfigured()) return [];
  const result = await withTimeout(
    admin.storage.from(bucket).list(prefix, {
      limit: 1000,
      offset: 0,
      sortBy: { column: 'name', order: 'asc' },
    }),
    LIST_TIMEOUT_MS,
    `storage.list(${prefix})`,
  );
  if (result.error) throw result.error;
  return Array.isArray(result.data) ? result.data.filter((item) => item && item.name) : [];
}

async function removeObject({ bucket = BUCKET, key }) {
  if (!isConfigured() || !key) return { ok: true, skipped: true };
  try {
    const result = await withTimeout(
      admin.storage.from(bucket).remove([key]),
      TRANSFER_TIMEOUT_MS,
      `storage.remove(${key})`,
    );
    if (result.error) throw result.error;
    return { ok: true, key };
  } catch (err) {
    console.error(`⌘ durable storage: could not remove ${key}:`, errorMessage(err));
    return { ok: false, key, error: errorMessage(err) };
  }
}

/* ---- JSON file mirroring -------------------------------------------------- */
function resultBase(key) {
  return { configured: isConfigured(), required: isMirrorRequired(), bucket: BUCKET, key };
}

async function mirrorLocalFile(localPath, key, { quiet = false } = {}) {
  const base = resultBase(key);
  if (!base.configured) {
    return { ...base, ok: true, skipped: true, reason: 'supabase storage not configured' };
  }
  let buffer;
  try {
    buffer = fs.readFileSync(localPath);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return { ...base, ok: true, skipped: true, reason: 'file not present locally' };
    }
    console.error(`⌘ durable storage: could not read ${path.basename(localPath)}:`, errorMessage(err));
    return { ...base, ok: false, error: errorMessage(err) };
  }
  try {
    const uploaded = await uploadObject({
      bucket: BUCKET,
      key,
      buffer,
      contentType: 'application/json',
      cacheControl: '0',
      upsert: true,
      public: false,
    });
    if (!quiet) {
      console.log(`⌘ durable storage: mirrored ${key} (${uploaded.bytes} bytes)`);
    }
    return { ...base, ok: true, uploaded: true, bytes: uploaded.bytes, path: uploaded.path };
  } catch (err) {
    const message = errorMessage(err);
    console.error(`⌘ durable storage: mirror failed for ${key}: ${message}`);
    return { ...base, ok: false, error: message };
  }
}

function backupKey(filename) {
  return `${KEY_BACKUP_PREFIX}/${path.basename(filename)}`;
}

/* Mirror the primary catalog store, Backup Storage and latest snapshot (+ the
   newly written snapshot file when supplied). Awaited by snapshotCatalog. */
async function mirrorCatalogState({ snapshotFile = null } = {}) {
  if (!isConfigured()) {
    return {
      configured: false,
      required: false,
      ok: true,
      skipped: true,
      bucket: BUCKET,
      uploaded: [],
      errors: [],
    };
  }
  const jobs = [
    mirrorLocalFile(storage.STORE_FILE, KEY_STORE, { quiet: true }),
    mirrorLocalFile(storage.BACKUP_STORAGE_FILE, KEY_BACKUP_STORAGE, { quiet: true }),
    mirrorLocalFile(storage.LATEST_BACKUP_FILE, KEY_BACKUP_LATEST, { quiet: true }),
  ];
  if (snapshotFile) {
    jobs.push(mirrorLocalFile(snapshotFile, backupKey(snapshotFile), { quiet: true }));
  }
  const results = await Promise.all(jobs);
  const uploaded = results.filter((item) => item.ok && item.uploaded).map((item) => item.key);
  const errors = results.filter((item) => !item.ok).map((item) => ({ key: item.key, error: item.error }));
  return {
    configured: true,
    required: isMirrorRequired(),
    ok: errors.length === 0,
    bucket: BUCKET,
    uploaded,
    errors,
  };
}

async function mirrorBackupStorageFile() {
  return mirrorLocalFile(storage.BACKUP_STORAGE_FILE, KEY_BACKUP_STORAGE, { quiet: true });
}

/* ---- Background mirror queue (non-strict refreshes) ----------------------- */
const pendingMirrors = new Map();

function scheduleMirror(localPath, key) {
  if (!isConfigured() || !localPath || !key) return;
  try {
    if (!fs.existsSync(localPath)) return;
  } catch {
    return;
  }
  const previous = pendingMirrors.get(key) || Promise.resolve();
  const next = previous
    .then(() => mirrorLocalFile(localPath, key, { quiet: true }))
    .then((result) => {
      if (result && result.ok === false) {
        console.error(`⌘ durable storage: background mirror failed for ${key}: ${result.error}`);
      }
    })
    .catch((err) => {
      console.error(`⌘ durable storage: background mirror error for ${key}:`, errorMessage(err));
    })
    .finally(() => {
      if (pendingMirrors.get(key) === next) pendingMirrors.delete(key);
    });
  pendingMirrors.set(key, next);
}

function scheduleMirrorCatalogStore() {
  scheduleMirror(storage.STORE_FILE, KEY_STORE);
}

function scheduleMirrorBackupStorage() {
  scheduleMirror(storage.BACKUP_STORAGE_FILE, KEY_BACKUP_STORAGE);
}

function scheduleMirrorBackupSnapshot(snapshotFile) {
  if (snapshotFile) scheduleMirror(snapshotFile, backupKey(snapshotFile));
  scheduleMirror(storage.LATEST_BACKUP_FILE, KEY_BACKUP_LATEST);
}

function scheduleRemoveBackupSnapshot(filename) {
  const name = path.basename(String(filename || ''));
  if (!name || !isConfigured()) return;
  const key = backupKey(name);
  const previous = pendingMirrors.get(key) || Promise.resolve();
  const next = previous
    .then(() => removeObject({ bucket: BUCKET, key }))
    .catch(() => {})
    .finally(() => {
      if (pendingMirrors.get(key) === next) pendingMirrors.delete(key);
    });
  pendingMirrors.set(key, next);
}

async function flushPendingMirrors(timeoutMs = 4000) {
  if (!pendingMirrors.size) return true;
  try {
    await withTimeout(Promise.allSettled([...pendingMirrors.values()]), timeoutMs, 'flush pending mirrors');
    return true;
  } catch {
    return false;
  }
}

/* ---- Boot hydration ------------------------------------------------------- */
function writeLocalBufferAtomic(filePath, buffer) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}`;
  let fd = null;
  try {
    fd = fs.openSync(tmp, 'w', 0o600);
    fs.writeFileSync(fd, buffer);
    try { fs.fsyncSync(fd); } catch { /* best effort */ }
  } finally {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch { /* already closed */ }
    }
  }
  try {
    fs.renameSync(tmp, filePath);
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch { /* already gone */ }
    throw err;
  }
}

function localFileExists(filePath) {
  try {
    const stat = fs.statSync(filePath);
    return stat.isFile() && stat.size > 0;
  } catch {
    return false;
  }
}

function remoteTimeMs(entry) {
  const raw = entry && (entry.updated_at || entry.created_at);
  const parsed = raw ? Date.parse(raw) : NaN;
  return Number.isFinite(parsed) ? parsed : 0;
}

async function hydrateAll({ timeoutMs = HYDRATE_TIMEOUT_MS } = {}) {
  const restored = [];
  const errors = [];

  const hydrateOne = async (localPath, key, remoteEntry) => {
    if (!remoteEntry) return;
    const localExists = localFileExists(localPath);
    let localTime = 0;
    if (localExists) {
      try { localTime = fs.statSync(localPath).mtimeMs; } catch { localTime = 0; }
    }
    const remoteTime = remoteTimeMs(remoteEntry);
    if (localExists && (!remoteTime || remoteTime <= localTime + 1500)) return;
    const buffer = await downloadObject({ bucket: BUCKET, key });
    if (!buffer || !buffer.length) return;
    writeLocalBufferAtomic(localPath, buffer);
    restored.push(key);
  };

  await ensureBucket(BUCKET, { public: false });
  const [topLevel, backupLevel] = await Promise.all([
    listObjects({ bucket: BUCKET, prefix: 'catalog' }),
    listObjects({ bucket: BUCKET, prefix: KEY_BACKUP_PREFIX }),
  ]);

  const topMap = new Map(
    topLevel.filter((item) => /\.json$/i.test(item.name)).map((item) => [item.name, item]),
  );
  const backupMap = new Map(
    backupLevel.filter((item) => /\.json$/i.test(item.name)).map((item) => [item.name, item]),
  );

  await hydrateOne(storage.STORE_FILE, KEY_STORE, topMap.get('products.json'));
  await hydrateOne(storage.BACKUP_STORAGE_FILE, KEY_BACKUP_STORAGE, topMap.get('backup-storage.json'));
  await hydrateOne(storage.LATEST_BACKUP_FILE, KEY_BACKUP_LATEST, backupMap.get('backup-latest.json'));

  const snapshotEntries = [...backupMap.entries()].filter(([name]) => name !== 'backup-latest.json');
  const concurrency = 4;
  for (let i = 0; i < snapshotEntries.length; i += concurrency) {
    const batch = snapshotEntries.slice(i, i + concurrency);
    await Promise.all(batch.map(async ([name, entry]) => {
      try {
        await hydrateOne(path.join(storage.BACKUP_DIR, name), `${KEY_BACKUP_PREFIX}/${name}`, entry);
      } catch (err) {
        errors.push(`${name}: ${errorMessage(err)}`);
      }
    }));
  }

  return { restored, errors };
}

async function hydrateOnBoot({ timeoutMs = HYDRATE_TIMEOUT_MS } = {}) {
  if (!isConfigured()) {
    lastHydration = { at: new Date().toISOString(), restored: [], errors: [], ok: true, skipped: true };
    return { configured: false, ok: true, skipped: true, restored: [], errors: [] };
  }
  const startedAt = new Date().toISOString();
  try {
    const outcome = await withTimeout(hydrateAll({ timeoutMs }), timeoutMs + 2500, 'durable storage hydration');
    const result = {
      configured: true,
      ok: outcome.errors.length === 0,
      bucket: BUCKET,
      restored: outcome.restored,
      errors: outcome.errors,
    };
    lastHydration = { at: startedAt, ...result };
    if (outcome.restored.length > 0) {
      console.log(`⌘ durable storage: hydrated ${outcome.restored.length} file(s) from Supabase Storage bucket ${BUCKET}`);
    }
    for (const error of outcome.errors) {
      console.error('⌘ durable storage: hydration warning:', error);
    }
    if (outcome.restored.length === 0 && outcome.errors.length === 0) {
      console.log(`⌘ durable storage: local catalog/backup files already up to date with Supabase Storage (${BUCKET})`);
    }
    return result;
  } catch (err) {
    const message = errorMessage(err);
    console.error('⌘ durable storage: hydration incomplete (continuing with local files):', message);
    lastHydration = { at: startedAt, configured: true, ok: false, bucket: BUCKET, restored: [], errors: [message] };
    return { configured: true, ok: false, bucket: BUCKET, restored: [], errors: [message] };
  }
}

/* ---- Initial / catch-up push of local state to durable storage -----------
   On boot (after hydration) any local catalog / Backup Storage / snapshot file
   that is missing remotely — or newer locally — is uploaded to Supabase
   Storage. This protects data that existed before durable mirroring was
   enabled, and catches up changes made while offline. Keys restored from
   remote during hydration are skipped (they are already the remote copy). */
async function mirrorLocalStateOnBoot({ skipKeys = new Set(), timeoutMs = HYDRATE_TIMEOUT_MS } = {}) {
  if (!isConfigured()) {
    return { configured: false, ok: true, skipped: true, uploaded: [], errors: [] };
  }
  const skip = skipKeys instanceof Set ? skipKeys : new Set(skipKeys || []);
  const work = (async () => {
    await ensureBucket(BUCKET, { public: false });
    const [topLevel, backupLevel] = await Promise.all([
      listObjects({ bucket: BUCKET, prefix: 'catalog' }),
      listObjects({ bucket: BUCKET, prefix: KEY_BACKUP_PREFIX }),
    ]);
    const remote = new Map();
    for (const item of topLevel) {
      if (!item || !/\.json$/i.test(item.name)) continue;
      if (item.name === 'products.json') remote.set(KEY_STORE, item);
      else if (item.name === 'backup-storage.json') remote.set(KEY_BACKUP_STORAGE, item);
    }
    for (const item of backupLevel) {
      if (!item || !/\.json$/i.test(item.name)) continue;
      remote.set(`${KEY_BACKUP_PREFIX}/${item.name}`, item);
    }

    const candidates = [
      [storage.STORE_FILE, KEY_STORE],
      [storage.BACKUP_STORAGE_FILE, KEY_BACKUP_STORAGE],
      [storage.LATEST_BACKUP_FILE, KEY_BACKUP_LATEST],
    ];
    let snapshotFiles = [];
    try {
      snapshotFiles = fs.readdirSync(storage.BACKUP_DIR)
        .filter((name) => /^catalog-.*\.json$/i.test(name))
        .sort();
    } catch { snapshotFiles = []; }
    for (const name of snapshotFiles) {
      candidates.push([path.join(storage.BACKUP_DIR, name), `${KEY_BACKUP_PREFIX}/${name}`]);
    }

    const pending = [];
    for (const [localPath, key] of candidates) {
      if (skip.has(key)) continue;
      let stat;
      try { stat = fs.statSync(localPath); } catch { continue; }
      if (!stat.isFile() || stat.size === 0) continue;
      const entry = remote.get(key);
      if (entry) {
        const remoteMs = remoteTimeMs(entry);
        /* Remote is already at least as new as the local copy. */
        if (!remoteMs || stat.mtimeMs <= remoteMs + 1500) continue;
      }
      pending.push({ localPath, key });
    }

    const uploaded = [];
    const errors = [];
    const concurrency = 4;
    for (let i = 0; i < pending.length; i += concurrency) {
      const batch = pending.slice(i, i + concurrency);
      await Promise.all(batch.map(async ({ localPath, key }) => {
        try {
          await uploadObject({
            bucket: BUCKET,
            key,
            buffer: fs.readFileSync(localPath),
            contentType: 'application/json',
            cacheControl: '0',
            upsert: true,
            public: false,
          });
          uploaded.push(key);
        } catch (err) {
          errors.push({ key, error: errorMessage(err) });
        }
      }));
    }
    return { configured: true, ok: errors.length === 0, uploaded, errors };
  })();

  try {
    const outcome = await withTimeout(work, timeoutMs + 2500, 'durable storage boot mirror');
    if (outcome.uploaded.length > 0) {
      console.log(`⌘ durable storage: backed up ${outcome.uploaded.length} local file(s) to Supabase Storage bucket ${BUCKET}`);
    }
    for (const error of outcome.errors) {
      console.error(`⌘ durable storage: boot mirror failed for ${error.key}: ${error.error}`);
    }
    return outcome;
  } catch (err) {
    const message = errorMessage(err);
    console.error('⌘ durable storage: boot mirror incomplete:', message);
    return { configured: true, ok: false, uploaded: [], errors: [{ key: '*', error: message }] };
  }
}

function getHydrationStatus() {
  return lastHydration;
}

module.exports = {
  BUCKET,
  KEY_STORE,
  KEY_BACKUP_STORAGE,
  KEY_BACKUP_LATEST,
  KEY_BACKUP_PREFIX,
  isConfigured,
  isMirrorRequired,
  ensureBucket,
  uploadObject,
  downloadObject,
  listObjects,
  removeObject,
  mirrorLocalFile,
  mirrorCatalogState,
  mirrorBackupStorageFile,
  scheduleMirrorCatalogStore,
  scheduleMirrorBackupStorage,
  scheduleMirrorBackupSnapshot,
  scheduleRemoveBackupSnapshot,
  flushPendingMirrors,
  hydrateOnBoot,
  mirrorLocalStateOnBoot,
  getHydrationStatus,
};
