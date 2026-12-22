/* ============================================================
   FAEE — Catalog Backup & Restore E2E verification
   Run with:  node scripts/verify-catalog-e2e.js
   Requires the FAEE backend to be running (default http://localhost:3001).

   Flow verified against the live API + on-disk backup storage:
     login → baseline → Add Product (+ backup stored + checksum verified)
     → Storefront Visible → Reload → Edit (+ backup) → Image Upload (+ backup)
     → Delete (+ snapshot kept) → Restore from Backup → Reload
     → Backup status / Export JSON → cleanup (delete test product + clean snapshot).
   The test product is always removed in `finally` so the catalog returns to
   its original product count.
   ============================================================ */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const BACKEND_ROOT = path.join(ROOT, 'faee-backend');
const BACKUP_DIR = path.join(ROOT, 'backups', 'catalog');
const LATEST_BACKUP = path.join(BACKUP_DIR, 'backup-latest.json');
const BASE = String(process.env.FAEE_E2E_BASE || 'http://localhost:3001').replace(/\/+$/, '');

const store = require(path.join(BACKEND_ROOT, 'src', 'services', 'catalogStoreService.js'));

const results = [];
function check(label, ok, detail = '') {
  const state = ok ? 'PASS' : 'FAIL';
  results.push({ state, label, detail });
  console.log(` ${ok ? '✓' : '✗'} [${state}] ${label}${detail ? ` — ${detail}` : ''}`);
  return ok;
}

function readEnvFile() {
  const out = {};
  try {
    const text = fs.readFileSync(path.join(BACKEND_ROOT, '.env'), 'utf8');
    for (const line of text.split(/\r?\n/)) {
      const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
      if (!m) continue;
      let value = m[2].trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      out[m[1]] = value;
    }
  } catch { /* env file missing */ }
  return out;
}

async function api(method, apiPath, { body, token } = {}) {
  const headers = { accept: 'application/json' };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;
  let res;
  try {
    res = await fetch(`${BASE}${apiPath}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (error) {
    return { status: 0, json: null, text: String(error && error.message || error), networkError: true };
  }
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  return { status: res.status, json, text };
}

function readLatestBackupFile() {
  try { return JSON.parse(fs.readFileSync(LATEST_BACKUP, 'utf8')); } catch { return null; }
}

function checksumMatchesSnapshot(filePath) {
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const products = store.normalizeProductList(raw.products);
    return {
      raw,
      products,
      ok: store.checksumOf(products) === raw.checksum,
    };
  } catch {
    return { raw: null, products: [], ok: false };
  }
}

function catalogSnapshotFiles() {
  try {
    return fs.readdirSync(BACKUP_DIR)
      .filter((f) => f.startsWith('catalog-') && f.endsWith('.json'))
      .map((f) => {
        const full = path.join(BACKUP_DIR, f);
        return { file: f, full, mtime: fs.statSync(full).mtimeMs };
      })
      .sort((a, b) => b.mtime - a.mtime);
  } catch {
    return [];
  }
}

const TINY_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

async function main() {
  const env = readEnvFile();
  const email = env.ADMIN_EMAIL;
  const password = env.ADMIN_PASSWORD;
  if (!email || !password) {
    check('Admin credentials available in faee-backend/.env', false, 'ADMIN_EMAIL / ADMIN_PASSWORD missing');
    return;
  }

  /* 0 · health */
  const health = await api('GET', '/api/health');
  if (!check('Backend reachable', health.status === 200 && health.json && health.json.ok === true, `${BASE}/api/health → ${health.status}`)) return;

  /* 1 · login */
  const login = await api('POST', '/api/admin/login', { body: { email, password } });
  const token = login.json && (login.json.token || (login.json.data && login.json.data.token));
  if (!check('Admin login', login.status === 200 && Boolean(token), `HTTP ${login.status}`)) return;

  const stamp = Date.now().toString(36);
  const testName = `E2E Backup Test ${stamp}`;
  const testImage = `https://placehold.co/240x320.jpg?text=FAEE-${stamp}`;
  let testId = null;
  let initialCount = 0;

  try {
    /* 2 · baseline */
    const baseline = await api('GET', '/api/admin/catalog?limit=200', { token });
    const baselineProducts = baseline.json && Array.isArray(baseline.json.data) ? baseline.json.data : [];
    initialCount = baselineProducts.length;
    check('Baseline catalog loaded', baseline.status === 200 && initialCount > 0, `${initialCount} products`);

    const statusBefore = await api('GET', '/api/admin/catalog/backup', { token });
    const beforeCount = statusBefore.status === 200 && statusBefore.json && statusBefore.json.data
      ? Number(statusBefore.json.data.snapshot_count || 0) : 0;
    check('Backup status endpoint', statusBefore.status === 200 && Boolean(statusBefore.json.data), `snapshots before: ${beforeCount}`);

    const snapshotList = await api('GET', '/api/admin/catalog/snapshots', { token });
    check('Snapshot history endpoint lists local/legacy snapshots',
      snapshotList.status === 200 && snapshotList.json && Array.isArray(snapshotList.json.data)
      && snapshotList.json.data.length > 0 && snapshotList.json.data.every((snap) => !snap.products),
      snapshotList.json && Array.isArray(snapshotList.json.data) ? `${snapshotList.json.data.length} snapshots listed` : `HTTP ${snapshotList.status}`);

    /* 3 · Add Product → backup stored */
    const create = await api('POST', '/api/admin/catalog', {
      token,
      body: {
        name: testName,
        category: 'accessories',
        season: 'All-Season',
        price: 149.5,
        stock: 3,
        sizes: ['M', 'L'],
        description: 'Temporary product created by scripts/verify-catalog-e2e.js',
        image_url: testImage,
        new_in: false,
        is_active: true,
      },
    });
    testId = create.json && create.json.data ? create.json.data.id : null;
    const createBackup = create.json && create.json.backup;
    check('Add Product succeeds', create.status === 201 && Boolean(testId), `HTTP ${create.status}${testId ? ` id=${testId}` : ''}`);
    check('Add Product reports backup stored', Boolean(createBackup && createBackup.stored === true && createBackup.checksum), createBackup ? `checksum ${String(createBackup.checksum).slice(0, 12)}… · ${createBackup.product_count} products` : 'no backup metadata');

    const latestAfterCreate = readLatestBackupFile();
    const createSnapCheck = checksumMatchesSnapshot(LATEST_BACKUP);
    check('backup-latest.json written + checksum matches', Boolean(latestAfterCreate) && createSnapCheck.ok,
      latestAfterCreate ? `${latestAfterCreate.type} · ${latestAfterCreate.product_count} products · ${latestAfterCreate.image_count} image refs` : 'missing file');
    check('backup-latest.json contains the new product', createSnapCheck.products.some((p) => p.id === testId && p.name === testName));
    check('Backup snapshot carries image references', Array.isArray(latestAfterCreate && latestAfterCreate.images)
      && latestAfterCreate.images.some((ref) => ref && ref.url === testImage));

    const afterCreateFiles = catalogSnapshotFiles();
    const matchingFile = afterCreateFiles.find((f) => checksumMatchesSnapshot(f.full).raw
      && checksumMatchesSnapshot(f.full).raw.checksum === createBackup.checksum);
    check('Versioned snapshot file stored in backups/catalog/', Boolean(matchingFile), matchingFile ? matchingFile.file : 'no checksum match');

    const statusAfterCreate = await api('GET', '/api/admin/catalog/backup', { token });
    const afterCreateCount = statusAfterCreate.json && statusAfterCreate.json.data ? Number(statusAfterCreate.json.data.snapshot_count || 0) : 0;
    /* Local snapshot history is capped at 100 entries; once full the count
       stays at the cap while the newest snapshot rotates in. */
    check('Snapshot count increased (or history cap maintained)',
      afterCreateCount > beforeCount || (beforeCount >= 100 && afterCreateCount === 100),
      `${beforeCount} → ${afterCreateCount}${beforeCount >= 100 ? ' (100-entry history cap)' : ''}`);
    check('Primary persistent store mirrored', fs.existsSync(store.STORE_FILE), path.relative(ROOT, store.STORE_FILE));

    /* 4 · Storefront Visible */
    const publicList = await api('GET', '/api/products?limit=100&page=1');
    const publicHit = publicList.json && Array.isArray(publicList.json.data)
      ? publicList.json.data.find((p) => p.id === testId) : null;
    check('Storefront listing shows the new product', publicList.status === 200 && Boolean(publicHit), publicHit ? `price ${publicHit.price}` : `HTTP ${publicList.status}`);
    const publicOne = await api('GET', `/api/products/${encodeURIComponent(testId || '00000000-0000-0000-0000-000000000000')}`);
    check('Storefront product detail returns the new product', publicOne.status === 200 && publicOne.json && publicOne.json.data && publicOne.json.data.id === testId);

    /* 5 · Reload */
    const reload = await api('GET', '/api/admin/catalog?limit=200', { token });
    const reloadHit = reload.json && Array.isArray(reload.json.data) ? reload.json.data.find((p) => p.id === testId) : null;
    check('Reload (GET /api/admin/catalog) returns the new product', reload.status === 200 && Boolean(reloadHit) && Number(reloadHit.price) === 149.5);

    /* 6 · Edit → backup stored */
    const edit = await api('PATCH', `/api/admin/catalog/${encodeURIComponent(testId)}`, {
      token,
      body: { price: 199.99, stock: 7 },
    });
    check('Edit Product succeeds and stores backup', edit.status === 200 && edit.json && edit.json.backup && edit.json.backup.stored === true && Number(edit.json.data.price) === 199.99,
      `HTTP ${edit.status} · price ${edit.json && edit.json.data ? edit.json.data.price : '?'}`);
    const latestAfterEdit = readLatestBackupFile();
    check('Edited price present in backup-latest.json', Boolean(latestAfterEdit)
      && latestAfterEdit.products.some((p) => p.id === testId && Number(p.price) === 199.99)
      && checksumMatchesSnapshot(LATEST_BACKUP).ok);

    /* 7 · Image upload (base64 JSON, same as admin drawer) → backup stored */
    const upload = await api('POST', '/api/admin/catalog/images', {
      token,
      body: { image_data: TINY_PNG_BASE64, image_name: `e2e-${stamp}.png`, image_mimetype: 'image/png' },
    });
    const uploadedUrl = upload.json && upload.json.data ? upload.json.data.url : null;
    check('Image upload succeeds and stores backup', upload.status === 200 && Boolean(uploadedUrl) && Boolean(upload.json.data.backup && upload.json.data.backup.stored === true),
      uploadedUrl ? String(uploadedUrl).slice(0, 70) : `HTTP ${upload.status} ${upload.text.slice(0, 120)}`);
    if (uploadedUrl) {
      if (String(uploadedUrl).startsWith('/uploads/')) {
        const imgRes = await fetch(`${BASE}${uploadedUrl}`);
        check('Uploaded local image is served', imgRes.status === 200, `${uploadedUrl} → ${imgRes.status}`);
      }
      const latestAfterUpload = readLatestBackupFile();
      check('Image reference recorded in latest snapshot', Boolean(latestAfterUpload)
        && Array.isArray(latestAfterUpload.images)
        && latestAfterUpload.images.some((ref) => ref && ref.url === uploadedUrl));
      const attach = await api('PATCH', `/api/admin/catalog/${encodeURIComponent(testId)}`, {
        token,
        body: { image_url: uploadedUrl },
      });
      check('Attach uploaded image to product', attach.status === 200 && attach.json && attach.json.data && attach.json.data.image_url === uploadedUrl
        && Boolean(attach.json.backup && attach.json.backup.stored === true));
    }

    /* 8 · Delete → snapshot keeps the product for recovery */
    const del = await api('DELETE', `/api/admin/catalog/${encodeURIComponent(testId)}`, { token, body: { confirm: true } });
    check('Delete Product succeeds and stores backup', del.status === 200 && del.json && del.json.backup && del.json.backup.stored === true, `HTTP ${del.status}`);
    const gone = await api('GET', `/api/products/${encodeURIComponent(testId)}`);
    check('Deleted product is hidden from storefront', gone.status === 404, `HTTP ${gone.status}`);
    const latestAfterDelete = readLatestBackupFile();
    check('Delete snapshot keeps the deleted product', Boolean(latestAfterDelete)
      && latestAfterDelete.products.some((p) => p.id === testId)
      && latestAfterDelete.type === 'delete'
      && checksumMatchesSnapshot(LATEST_BACKUP).ok,
      latestAfterDelete ? `${latestAfterDelete.type} · ${latestAfterDelete.product_count} products` : 'missing');

    /* 9 · Restore All Products from latest backup */
    const restore = await api('POST', '/api/admin/catalog/restore/latest', { token, body: {} });
    const restoreData = restore.json && restore.json.data ? restore.json.data : null;
    check('Restore from Backup succeeds', restore.status === 200 && Boolean(restoreData) && Number(restoreData.restored) >= initialCount + 1,
      restoreData ? `restored ${restoreData.restored} · mode ${restoreData.mode}` : `HTTP ${restore.status} ${restore.text.slice(0, 160)}`);
    const publicAfterRestore = await api('GET', `/api/products/${encodeURIComponent(testId)}`);
    check('Restored product visible on storefront', publicAfterRestore.status === 200 && publicAfterRestore.json && publicAfterRestore.json.data && publicAfterRestore.json.data.id === testId,
      `HTTP ${publicAfterRestore.status}${publicAfterRestore.json && publicAfterRestore.json.data ? ` · image ${String(publicAfterRestore.json.data.image_url || '').slice(0, 50)}` : ''}`);
    const reloadAfterRestore = await api('GET', '/api/admin/catalog?limit=200', { token });
    const restoredRow = reloadAfterRestore.json && Array.isArray(reloadAfterRestore.json.data)
      ? reloadAfterRestore.json.data.find((p) => p.id === testId) : null;
    check('Reload after restore shows the product', reloadAfterRestore.status === 200 && Boolean(restoredRow) && Number(restoredRow.price) === 199.99,
      restoredRow ? `price ${restoredRow.price}` : 'not found');
    const latestAfterRestore = readLatestBackupFile();
    check('Restore snapshot is verified + newest', Boolean(latestAfterRestore)
      && latestAfterRestore.type === 'restore'
      && latestAfterRestore.products.some((p) => p.id === testId)
      && checksumMatchesSnapshot(LATEST_BACKUP).ok);

    /* 10 · Backup status + export */
    const statusFinal = await api('GET', '/api/admin/catalog/backup', { token });
    const st = statusFinal.json && statusFinal.json.data ? statusFinal.json.data : null;
    check('Backup status reports count + last verified', statusFinal.status === 200 && Boolean(st)
      && Number(st.snapshot_count) > 0 && Boolean(st.last_verified_at) && Number(st.verified_snapshot_count) > 0,
      st ? `${st.snapshot_count} snapshots (${st.verified_snapshot_count} verified) · last verified ${st.last_verified_at}` : 'no data');

    const exported = await api('GET', '/api/admin/catalog/backup/export', { token });
    const exportData = exported.json && exported.json.data ? exported.json.data : null;
    const exportProducts = exportData && Array.isArray(exportData.products) ? store.normalizeProductList(exportData.products) : [];
    check('Export Backup JSON returns full payload', exported.status === 200 && Boolean(exportData)
      && exportProducts.length >= initialCount + 1
      && exportProducts.some((p) => p.id === testId)
      && store.checksumOf(exportProducts) === exportData.checksum,
      exportData ? `${exportProducts.length} products · checksum ${String(exportData.checksum || '').slice(0, 12)}…` : `HTTP ${exported.status}`);
  } finally {
    /* 11 · Cleanup: remove test product, leave a clean latest snapshot */
    if (testId) {
      const current = await api('GET', '/api/admin/catalog?limit=200', { token });
      const stillThere = current.json && Array.isArray(current.json.data)
        && current.json.data.some((p) => p.id === testId);
      if (stillThere) {
        const cleanupDel = await api('DELETE', `/api/admin/catalog/${encodeURIComponent(testId)}`, { token, body: { confirm: true } });
        check('Cleanup: test product deleted', cleanupDel.status === 200, `HTTP ${cleanupDel.status}`);
      }
      /* Remove the test product's Backup Storage copy too, otherwise the next
         Restore All would bring this test product back into the catalog. */
      const cleanupBackup = await api('DELETE', `/api/admin/catalog/backup/storage/${encodeURIComponent(testId)}`, { token, body: {} });
      check('Cleanup: test product removed from Backup Storage', cleanupBackup.status === 200 || cleanupBackup.status === 404, `HTTP ${cleanupBackup.status}`);
    }
    const cleanSnap = await api('POST', '/api/admin/catalog/snapshots', { token, body: { label: 'E2E cleanup — clean catalog' } });
    check('Cleanup: clean manual snapshot stored', cleanSnap.status === 200 && cleanSnap.json && cleanSnap.json.data && cleanSnap.json.data.stored !== false);
    const finalList = await api('GET', '/api/admin/catalog?limit=200', { token });
    const finalProducts = finalList.json && Array.isArray(finalList.json.data) ? finalList.json.data : [];
    const finalLatest = readLatestBackupFile();
    check('Catalog restored to original product count', finalList.status === 200 && finalProducts.length === initialCount
      && !finalProducts.some((p) => p.id === testId || p.name === testName),
      `${initialCount} → ${finalProducts.length}`);
    check('Latest backup is clean and checksum-verified', Boolean(finalLatest)
      && finalLatest.product_count === initialCount
      && checksumMatchesSnapshot(LATEST_BACKUP).ok
      && !finalLatest.products.some((p) => p.id === testId),
      finalLatest ? `${finalLatest.product_count} products · ${finalLatest.type}` : 'missing');
    const publicClean = await api('GET', '/api/products?limit=100&page=1');
    const publicIds = publicClean.json && Array.isArray(publicClean.json.data) ? publicClean.json.data.map((p) => p.id) : [];
    check('Storefront no longer lists the test product', publicClean.status === 200 && !publicIds.includes(testId));
    void crypto;
  }
}

main()
  .catch((error) => {
    check('E2E run completed without unexpected exception', false, String(error && error.stack || error));
  })
  .finally(() => {
    const failed = results.filter((r) => r.state !== 'PASS');
    console.log('\n──────────────────────────────────────────────────────────────');
    console.log(` FAEE · Catalog Backup & Restore E2E — ${results.length - failed.length}/${results.length} passed`);
    console.log('──────────────────────────────────────────────────────────────');
    process.exit(failed.length ? 1 : 0);
  });
