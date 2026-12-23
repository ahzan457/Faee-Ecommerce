/* ============================================================
   FAEE Backend — Vercel serverless entrypoint
   Exposes the full Express application (auth, products, cart, orders,
   payments, admin, catalog, health) as one Node function. The Express
   app itself remains the single source of truth; nothing here fabricates
   responses or bypasses authentication.
   ============================================================ */

/* Vercel's function filesystem is read-only except /tmp. Point the local
   mirror at a writable temp folder; Supabase Storage remains the durable
   copy because SUPABASE_* credentials are configured on the project. */
if (!process.env.FAEE_PERSISTENT_DIR) {
  process.env.FAEE_PERSISTENT_DIR = '/tmp/faee';
}

const storageConfig = require('../src/config/storage');
const durableStorage = require('../src/services/durableStorageService');
const { app } = require('../src/server');

let readyPromise = null;

/* Prepare storage directories and hydrate the catalog mirror from
   Supabase Storage once per cold-started function instance. */
function ensureReady() {
  if (!readyPromise) {
    readyPromise = (async () => {
      try {
        storageConfig.ensureStorageDirs();
        const cleaned = storageConfig.cleanupStaleTempFiles();
        if (cleaned.length) {
          console.log(`FAEE serverless storage: removed ${cleaned.length} stale temp file(s).`);
        }
      } catch (err) {
        console.warn('FAEE serverless storage: directory setup warning:', String((err && err.message) || err));
      }
      try {
        const hydration = await durableStorage.hydrateOnBoot();
        if (durableStorage.isConfigured()) {
          await durableStorage.mirrorLocalStateOnBoot({
            skipKeys: new Set((hydration && hydration.restored) || []),
          });
        }
      } catch (err) {
        console.warn('FAEE serverless storage: hydration warning:', String((err && err.message) || err));
      }
    })();
  }
  return readyPromise;
}

async function handler(req, res) {
  await ensureReady();
  return app(req, res);
}

module.exports = handler;
module.exports.default = handler;
module.exports.config = { maxDuration: 60 };
