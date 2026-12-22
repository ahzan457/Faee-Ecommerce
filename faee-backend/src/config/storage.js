/* ============================================================
   FAEE — Durable Storage Configuration

   Resolves where the zero-loss data lives:
     · products.json           (catalog primary mirror)
     · backup-storage.json     (Backup Storage copies)
     · backups/catalog/*.json  (versioned snapshots + backup-latest)
     · uploads/*               (uploaded product photos)

   Two durable options (either is enough, both together is strongest):
     1 · Supabase Storage — env.SUPABASE_ENABLED with the service-role key.
           images bucket : FAEE_IMAGE_BUCKET (default "faee-catalog", public)
           data bucket   : FAEE_DATA_BUCKET  (default "faee-catalog-backups",
                           private — catalog + backups mirror)
     2 · Persistent volume — FAEE_PERSISTENT_DIR points at a mounted durable
           disk. All four paths above are then resolved INSIDE that folder:
             <dir>/data/catalog/... , <dir>/backups/catalog/... , <dir>/uploads/...

   When neither is configured:
     · development/test → allowed, but a loud startup warning is printed and
       uploads fall back to local disk (ephemeral) only in dev.
     · production → fatal at boot (fail-closed) — local disk alone is never
       accepted as the only home for catalog data or photos.
   ============================================================ */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { env, isProduction } = require('./env');

const BACKEND_ROOT = path.resolve(__dirname, '..', '..');
const REPO_ROOT = path.resolve(BACKEND_ROOT, '..');

const DEFAULT_DATA_DIR = path.join(BACKEND_ROOT, 'data', 'catalog');
const DEFAULT_BACKUP_DIR = path.join(REPO_ROOT, 'backups', 'catalog');
const DEFAULT_UPLOAD_DIR = path.join(BACKEND_ROOT, 'uploads');
const LEGACY_BACKUP_DIR = path.join(BACKEND_ROOT, 'backups');

const MAX_IMAGE_BYTES = 100 * 1024 * 1024; /* safety ceiling only */

function fatalStorage(message) {
  console.error('──────────────────────────────────────────────────────');
  console.error(`⌘ FATAL: ${message}`);
  console.error('⌘ Configure Supabase Storage credentials or set FAEE_PERSISTENT_DIR to a mounted persistent volume.');
  console.error('──────────────────────────────────────────────────────');
  process.exit(1);
}

function probeWritable(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, `.faee-write-probe-${process.pid}-${crypto.randomBytes(4).toString('hex')}`);
    fs.writeFileSync(probe, 'ok', 'utf8');
    fs.unlinkSync(probe);
    return true;
  } catch {
    return false;
  }
}

/* ---- Resolve an optional persistent volume -------------------------------- */
let persistentDir = null;
let usingPersistentVolume = false;

if (env.FAEE_PERSISTENT_DIR) {
  const raw = String(env.FAEE_PERSISTENT_DIR).trim();
  const resolved = path.isAbsolute(raw) ? path.normalize(raw) : path.resolve(BACKEND_ROOT, raw);
  const subdirs = ['data/catalog', 'backups/catalog', 'uploads'];
  const usable = probeWritable(resolved) && subdirs.every((sub) => probeWritable(path.join(resolved, sub)));
  if (usable) {
    persistentDir = resolved;
    usingPersistentVolume = true;
  } else if (isProduction) {
    fatalStorage(`FAEE_PERSISTENT_DIR "${resolved}" is not writable — refusing to boot on ephemeral local disk.`);
  } else {
    console.warn(`⌘ WARNING: FAEE_PERSISTENT_DIR "${resolved}" is not writable — development falls back to local project folders (NOT durable).`);
  }
}

const DATA_DIR = usingPersistentVolume ? path.join(persistentDir, 'data', 'catalog') : DEFAULT_DATA_DIR;
const STORE_FILE = path.join(DATA_DIR, 'products.json');
const BACKUP_STORAGE_FILE = path.join(DATA_DIR, 'backup-storage.json');
const BACKUP_DIR = usingPersistentVolume ? path.join(persistentDir, 'backups', 'catalog') : DEFAULT_BACKUP_DIR;
const LATEST_BACKUP_FILE = path.join(BACKUP_DIR, 'backup-latest.json');
const LEGACY_LATEST_FILE = path.join(LEGACY_BACKUP_DIR, 'catalog_snapshot.json');
const UPLOAD_DIR = usingPersistentVolume ? path.join(persistentDir, 'uploads') : DEFAULT_UPLOAD_DIR;

const SUPABASE_IMAGE_BUCKET = env.FAEE_IMAGE_BUCKET || 'faee-catalog';
const SUPABASE_DATA_BUCKET = env.FAEE_DATA_BUCKET || 'faee-catalog-backups';
const SUPABASE_STORAGE_AVAILABLE = Boolean(
  env.SUPABASE_ENABLED && env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY,
);
const DURABLE_STORAGE_CONFIGURED = SUPABASE_STORAGE_AVAILABLE || usingPersistentVolume;

/* Fail closed: production must never rely on ephemeral local disk alone. */
if (isProduction && !DURABLE_STORAGE_CONFIGURED) {
  fatalStorage('No durable storage is configured for catalog data, Backup Storage or uploaded photos.');
}

function ensureDir(dir) {
  try { fs.mkdirSync(dir, { recursive: true }); } catch { /* already exists */ }
}

function ensureStorageDirs() {
  ensureDir(DATA_DIR);
  ensureDir(BACKUP_DIR);
  ensureDir(UPLOAD_DIR);
}

/* Remove abandoned temp files left by earlier crashes / failed renames.
   Only files matching our own atomic-write temp pattern and older than
   10 minutes are touched, so a concurrent writer's in-flight temp file
   is never deleted. */
function cleanupStaleTempFiles({ maxAgeMs = 10 * 60 * 1000 } = {}) {
  const pattern = /\.tmp\.\d+\.[0-9a-z]+(?:\.[0-9a-f]+)?$/i;
  const removed = [];
  const now = Date.now();
  for (const dir of [DATA_DIR, BACKUP_DIR]) {
    let entries = [];
    try { entries = fs.readdirSync(dir); } catch { continue; }
    for (const name of entries) {
      if (!pattern.test(name)) continue;
      const full = path.join(dir, name);
      try {
        const stat = fs.statSync(full);
        if (!stat.isFile()) continue;
        if (now - stat.mtimeMs < maxAgeMs) continue;
        fs.unlinkSync(full);
        removed.push(name);
      } catch { /* best effort */ }
    }
  }
  return removed;
}

function startupWarnings() {
  const warnings = [];
  if (!DURABLE_STORAGE_CONFIGURED) {
    warnings.push(
      'DURABLE STORAGE NOT CONFIGURED — catalog mirror, Backup Storage, backups/catalog and uploads/ live on LOCAL DISK ONLY '
      + `(${DATA_DIR}, ${BACKUP_DIR}, ${UPLOAD_DIR}). They will be LOST if this machine/redeploy discards local files. `
      + 'Configure Supabase credentials (Storage buckets) or FAEE_PERSISTENT_DIR before going live.',
    );
  }
  if (!usingPersistentVolume && !SUPABASE_STORAGE_AVAILABLE && isProduction) {
    warnings.push('Production has no durable storage — this state is refused at boot.');
  }
  if (usingPersistentVolume && !SUPABASE_STORAGE_AVAILABLE) {
    warnings.push(
      `Durable storage is the persistent volume at ${persistentDir}; Supabase Storage mirror is not configured, `
      + 'so the volume itself must be backed up by the hosting provider.',
    );
  }
  return warnings;
}

function getStorageReadiness({ includePaths = false } = {}) {
  const durable = DURABLE_STORAGE_CONFIGURED;
  const imagesProvider = SUPABASE_STORAGE_AVAILABLE
    ? 'supabase-storage'
    : usingPersistentVolume ? 'persistent-volume' : 'local-disk-ephemeral';
  let catalogProvider;
  if (SUPABASE_STORAGE_AVAILABLE && usingPersistentVolume) catalogProvider = 'supabase-storage+persistent-volume';
  else if (SUPABASE_STORAGE_AVAILABLE) catalogProvider = 'supabase-storage+local-mirror';
  else if (usingPersistentVolume) catalogProvider = 'persistent-volume';
  else catalogProvider = 'local-disk-ephemeral';

  const payload = {
    durable,
    images: imagesProvider,
    catalog_and_backups: catalogProvider,
    supabase_storage: SUPABASE_STORAGE_AVAILABLE,
    persistent_volume: usingPersistentVolume,
    image_bucket: SUPABASE_IMAGE_BUCKET,
    data_bucket: SUPABASE_DATA_BUCKET,
    warnings: startupWarnings(),
  };
  if (includePaths) {
    payload.paths = {
      persistent_dir: persistentDir,
      data_dir: DATA_DIR,
      backup_dir: BACKUP_DIR,
      upload_dir: UPLOAD_DIR,
    };
  }
  return payload;
}

function describeStorage() {
  if (SUPABASE_STORAGE_AVAILABLE && usingPersistentVolume) {
    return `durable — Supabase Storage (images: ${SUPABASE_IMAGE_BUCKET}, catalog/backups: ${SUPABASE_DATA_BUCKET}) + persistent volume (${persistentDir})`;
  }
  if (SUPABASE_STORAGE_AVAILABLE) {
    return `durable — Supabase Storage (images: ${SUPABASE_IMAGE_BUCKET}, catalog/backups: ${SUPABASE_DATA_BUCKET}) + local mirror`;
  }
  if (usingPersistentVolume) {
    return `durable — persistent volume (${persistentDir})`;
  }
  return `LOCAL DISK ONLY — NOT durable (dev only: data=${DATA_DIR}, uploads=${UPLOAD_DIR})`;
}

module.exports = {
  BACKEND_ROOT,
  REPO_ROOT,
  MAX_IMAGE_BYTES,
  PERSISTENT_DIR: persistentDir,
  USING_PERSISTENT_VOLUME: usingPersistentVolume,
  DATA_DIR,
  STORE_FILE,
  BACKUP_STORAGE_FILE,
  BACKUP_DIR,
  LATEST_BACKUP_FILE,
  LEGACY_BACKUP_DIR,
  LEGACY_LATEST_FILE,
  UPLOAD_DIR,
  SUPABASE_IMAGE_BUCKET,
  SUPABASE_DATA_BUCKET,
  SUPABASE_STORAGE_AVAILABLE,
  DURABLE_STORAGE_CONFIGURED,
  ensureStorageDirs,
  cleanupStaleTempFiles,
  startupWarnings,
  getStorageReadiness,
  describeStorage,
};
