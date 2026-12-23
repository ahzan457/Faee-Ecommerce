/* ============================================================
   FAEE — Luxury E-commerce API · Server
   /api/auth        register · login                (public, limited)
   /api/products    catalog browsing                (public, limited)
   /api/newsletter  FAEE Circle subscription        (public, limited)
   /api/cart        bag management                  (JWT session)
   /api/orders      COD checkout & order history    (JWT session)
   /api/payments    Stripe Checkout (AED) + webhook  (JWT session / signed)
   /api/orders/track/:order_number  order tracking  (public / JWT enriched)
   /api/health      liveness for the storefront     (public, never limited)
   /faee-port.json  active-port discovery            (public, no secrets)

   Resilience contract:
   · Boots on process.env.PORT, automatically advancing to the next
     free port when the canonical one is busy (never exits on EADDRINUSE).
   · Publishes its real port to /faee-port.json + faee-port.json so the
     storefront can never guess the wrong origin.
   · Serves the static storefront from the repository root.
   · Every async route is wrapped; request errors become sanitized JSON.
   · Process guards keep the API alive through stray rejections and
     uncaught runtime errors (see middleware/processGuards.js).
   ============================================================ */

require('./middleware/processGuards').install();   // never crash on a stray rejection
require('./config/env');                           // validates everything or exits

const express = require('express');
const path = require('path');
const { env, isProduction } = require('./config/env');
const storageConfig = require('./config/storage');
const durableStorage = require('./services/durableStorageService');
const imageStorageService = require('./services/imageStorageService');
const runtime = require('./config/runtime');
const processGuards = require('./middleware/processGuards');
const { apiSecurityHeaders, corsRestrict } = require('./middleware/security');
const { notFoundHandler, errorHandler, asyncWrap } = require('./middleware/errorHandler');
const { rateLimit } = require('./middleware/rateLimit');
const { isConfigured: isTryOnConfigured, tryOnConfig } = require('./services/tryOnService');
const { describeMailConfig, logMailSetupInstructionsOnce } = require('./services/mailService');
const { stripeWebhook } = require('./controllers/paymentController');

const productRoutes = require('./routes/productRoutes');
const catalogPublicRoutes = require('./routes/catalogPublicRoutes');
const catalogRoutes = require('./routes/catalogRoutes');
const authRoutes = require('./routes/authRoutes');
const newsletterRoutes = require('./routes/newsletterRoutes');
const cartRoutes = require('./routes/cartRoutes');
const orderRoutes = require('./routes/orderRoutes');
const paymentRoutes = require('./routes/paymentRoutes');
const tryOnRoutes = require('./routes/tryOnRoutes');
const adminRoutes = require('./routes/adminRoutes');

/* Resolved once at boot — the health probe and startup banner share it. */
const tryOnConfigured = isTryOnConfigured();
const tryOnProvider = tryOnConfig().provider;
const publicDir = path.join(__dirname, '..', '..');

const app = express();
let server = null;

app.disable('x-powered-by');
app.set('trust proxy', false);                // single-node deployment — derive IP from socket

app.use(apiSecurityHeaders);
app.use(corsRestrict);

/* Stripe webhooks MUST see the exact raw bytes that were signed, so this
   route is mounted BEFORE express.json(). Everything else stays JSON. */
app.post(
  '/api/payments/webhook',
  express.raw({ type: 'application/json', limit: '256kb' }),
  asyncWrap(stripeWebhook),
);

/* Catalog uploads: the admin drawer now sends multipart/form-data (multer
   handles up to 100 MB per image), while legacy base64 JSON clients still
   post to the catalog routes. Mount a generous parser for those routes only,
   before the global 256 KB JSON cap, so large product photos never fail
   with 413. */
app.use('/api/admin/catalog', express.json({ limit: '128mb' }));

app.use(express.json({ limit: '256kb' }));    // cap: generous for carts, stingy for abuse

/* A request without a JSON body (or with an empty body) leaves req.body
   undefined in Express 4. Normalise it so controllers can never crash on
   `req.body.x` for bad/malformed client requests. */
app.use((req, res, next) => {
  if (req.body === undefined || req.body === null) req.body = {};
  next();
});

/*---- Request log (method, path, status, duration) ----
   Health/discovery probes are intentionally omitted so watchdog/uptime
   polling does not flood the log after days of inactivity. */
const QUIET_PATHS = new Set(['/api/health', '/health', '/healthz', '/faee-port.json']);
app.use((req, res, next) => {
  const started = Date.now();
  res.on('finish', () => {
    if (QUIET_PATHS.has(req.path)) return;
    const ms = Date.now() - started;
    const line = `${req.method} ${req.originalUrl} -> ${res.statusCode} ${ms}ms`;
    if (res.statusCode >= 500) console.error(line);
    else if (res.statusCode >= 400) console.warn(line);
    else console.log(line);
  });
  next();
});

/* Never expose server internals, dependencies or tooling through the
   static mount. Only the storefront is public. */
const PRIVATE_PATH = /^\/(faee-backend|backups|node_modules|\.git|scripts|supabase|\.env|package(?:-lock)?\.json|runtime\.json)(\/|$)/i;
app.use((req, res, next) => {
  if (PRIVATE_PATH.test(req.path)) {
    return res.status(404).json({
      success: false,
      status: 'error',
      code: 'route_not_found',
      message: `No route matches ${req.method} ${req.originalUrl}`,
    });
  }
  return next();
});

/*---- Active-port discovery (same-origin, never cached) ----
  A page served by this process can read the real port even after a
  fallback; a page served by Live Server reads the mirrored file at the
  repository root. Both validate through /api/health before use. */
app.get('/faee-port.json', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json(runtime.discovery());
});

/*---- Health probe (before rate limiting so monitors are never throttled) ----
  Fast, dependency-free and always JSON: the storefront uses it to discover
  the live backend and to clear its "unreachable" banner the moment the
  server is back. `status: 'success'` + a service name containing FAEE is the
  contract the frontend probe checks. */
function healthPayload() {
  const actualPort = runtime.state.port || env.PORT;
  return {
    success: true,
    ok: true,
    status: 'success',
    service: 'FAEE Luxury E-commerce API',
    environment: env.NODE_ENV,
    port: actualPort,
    requestedPort: runtime.state.requestedPort || env.PORT,
    portFallback: Boolean(runtime.state.fallback),
    uptime: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
    origins: env.CORS_ORIGINS,
    tryOn: { configured: tryOnConfigured, provider: tryOnProvider },
    circleMail: describeMailConfig(),
    db: {
      configured: Boolean(env.SUPABASE_ENABLED && env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY),
      host: (() => { try { return new URL(env.SUPABASE_URL).host; } catch { return null; } })(),
    },
    stripe: {
      configured: Boolean(env.STRIPE_SECRET_KEY),
      mode: env.STRIPE_MODE,
      webhookConfigured: Boolean(env.STRIPE_WEBHOOK_SECRET),
      testModeInProduction: Boolean(env.STRIPE_TEST_IN_PROD),
    },
    storage: storageConfig.getStorageReadiness(),
  };
}

app.get('/api/health', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json(healthPayload());
});
/* Friendly aliases for uptime monitors and reverse proxies. */
app.get('/health', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json(healthPayload());
});
app.get('/healthz', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json(healthPayload());
});

/*---- Uploaded product images (local / persistent-volume storage) ----*/
app.use('/uploads', express.static(imageStorageService.UPLOAD_DIR, {
  dotfiles: 'deny',
  index: false,
  fallthrough: true,
  maxAge: '7d',
  setHeaders(res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
  },
}));

/*---- Static storefront ----*/
app.use(express.static(publicDir, {
  dotfiles: 'ignore',
  index: 'index.html',
  extensions: ['html'],
  setHeaders(res, filePath) {
    if (/\.html?$/i.test(filePath)) res.setHeader('Cache-Control', 'no-cache');
  },
}));

/*---- Routes ----*/
app.use('/api/products', productRoutes);
app.use('/api/catalog', catalogPublicRoutes);
app.use('/api/admin/catalog', catalogRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/newsletter', newsletterRoutes);
app.use('/api/cart', cartRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/payments', paymentRoutes);
app.use('/api/try-on', tryOnRoutes);
app.use('/api/admin', adminRoutes);

/*---- Terminal middleware ----*/
app.use(notFoundHandler);
app.use(errorHandler);

/* ============================================================
   Boot — bind reliably with automatic port fallback
   ============================================================ */

function listenOnce(port, host) {
  return new Promise((resolve, reject) => {
    const candidate = app.listen(port, host);

    function cleanup() {
      candidate.removeListener('listening', onListening);
      candidate.removeListener('error', onError);
    }
    function onListening() {
      cleanup();
      resolve(candidate);
    }
    function onError(err) {
      cleanup();
      try { candidate.close(); } catch { /* already closed */ }
      reject(err);
    }

    candidate.once('listening', onListening);
    candidate.once('error', onError);
  });
}

async function listenWithFallback(requestedPort, host) {
  const limit = env.PORT_FALLBACK_LIMIT;
  let lastError = null;

  for (let offset = 0; offset <= limit; offset += 1) {
    const port = requestedPort + offset;
    if (port > 65535) break;

    try {
      const listener = await listenOnce(port, host);
      return { server: listener, port, requestedPort, fallback: offset > 0 };
    } catch (err) {
      lastError = err;
      const recoverable = err && (err.code === 'EADDRINUSE' || err.code === 'EACCES');
      if (!recoverable) throw err;
      if (offset === 0) {
        console.warn(`⌘ Port ${port} is unavailable (${err.code}) — searching for the next free port…`);
      }
    }
  }

  const err = new Error(
    `No free port between ${requestedPort} and ${requestedPort + limit}. `
    + 'Stop the process holding the port or set PORT in faee-backend/.env.',
  );
  err.code = (lastError && lastError.code) || 'EADDRINUSE';
  throw err;
}

/** Keep Stripe's return URLs pointing at the port this process actually owns. */
function alignFrontendUrl(port) {
  try {
    const url = new URL(env.FRONTEND_URL);
    const local = /^(localhost|127\.0\.0\.1|\[::1\])$/i.test(url.hostname);
    const currentPort = Number(url.port || (url.protocol === 'https:' ? 443 : 80));
    if (local && currentPort === Number(env.PORT)) {
      url.port = String(port);
      env.FRONTEND_URL = url.origin;
      console.warn(`⌘ FRONTEND_URL aligned to the active port: ${env.FRONTEND_URL}`);
    }
  } catch {
    /* already validated in config/env.js */
  }
}

function printBanner(port, requestedPort, fallback) {
  const stripeReady = Boolean(env.STRIPE_SECRET_KEY);
  const circleMail = describeMailConfig();
  const circleMailLine = circleMail.configured
    ? `${circleMail.provider} → ${circleMail.inboxMasked || 'webhook recipient'}`
    : `not configured — subscriptions stored only (${circleMail.reason || 'set FAEE_MAIN_INBOX + a mail provider'})`;
  const webhookMode = env.STRIPE_WEBHOOK_SECRET
    ? 'signed webhook'
    : 'session lookup only (webhook refused — STRIPE_WEBHOOK_SECRET not set)';
  const paymentsLine = !stripeReady
    ? 'COD only (STRIPE_SECRET_KEY not set)'
    : env.STRIPE_TEST_IN_PROD
      ? 'Stripe Checkout · AED · TEST MODE IN PRODUCTION (ALLOW_TEST_STRIPE_IN_PROD=true — staging only)'
      : `Stripe Checkout · AED (${env.STRIPE_MODE || 'unknown'} keys)`;
  const banner = [
    '────────────────────────────────────────────',
    '  F A E E  ·  Luxury E-commerce API',
    `  local      : http://localhost:${port}`,
    `  loopback   : http://127.0.0.1:${port}`,
    `  health     : http://localhost:${port}/api/health`,
    `  discovery  : http://localhost:${port}/faee-port.json`,
    `  orders     : http://localhost:${port}/orders.html`,
    `  admin      : http://localhost:${port}/admin.html`,
    `  host       : ${env.HOST} (all interfaces)`,
    `  env        : ${env.NODE_ENV}`,
    fallback
      ? `  port       : ${port} (fallback — ${requestedPort} was busy)`
      : `  port       : ${port} (canonical)`,
    `  origins    : ${env.CORS_ORIGINS.join(', ')}`,
    `  payments   : ${paymentsLine}`,
    `  webhook    : ${stripeReady ? webhookMode : 'inactive'}`,
    `  storage    : ${storageConfig.describeStorage()}`,
    `  try-on     : POST /api/try-on (${tryOnProvider}, ${tryOnConfigured ? 'configured' : 'disabled — set TRYON_PROVIDER/FASHN_API_KEY or FAL_KEY'})`,
    `  circle mail: ${circleMailLine}`,
    '  routes     : /api/auth · /api/products ·',
    '               /api/newsletter · /api/cart ·',
    '               /api/orders · /api/payments · /api/try-on ·',
    '               /api/admin',
    '────────────────────────────────────────────',
  ].join('\n');
  console.log(banner);
  for (const warning of storageConfig.startupWarnings()) {
    console.warn(`⌘ STORAGE WARNING: ${warning}`);
  }
}

/* Non-blocking DB connectivity probe (diagnostic only). */
function probeDatabase() {
  if (!env.SUPABASE_ENABLED || !env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) {
    console.warn('⌘ DB probe skipped: Supabase credentials are not configured (static storefront + /api/health still up).');
    return;
  }
  (async () => {
    try {
      const host = new URL(env.SUPABASE_URL).host;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5000);
      const response = await fetch(`${env.SUPABASE_URL}/rest/v1/`, {
        method: 'GET',
        headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: `Bearer ${env.SUPABASE_ANON_KEY}` },
        signal: ctrl.signal,
      }).finally(() => clearTimeout(timer));
      console.log(`DB probe: reachable (${host}) status=${response.status}`);
    } catch (err) {
      const msg = String((err && err.message) || err);
      console.error(`DB probe FAILED: ${msg}`);
      console.error('Auth/orders/products will return 503 until Supabase is reachable. Check DNS/network and SUPABASE_URL in faee-backend/.env.');
    }
  })();
}

/*---- Graceful shutdown: stop accepting, drain, exit ----*/
let shuttingDown = false;
function shutdown(signal, code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n⌘ ${signal} received — closing FAEE API gracefully…`);
  runtime.markStopped();

  if (!server) {
    process.exit(code);
    return;
  }

  server.close(() => {
    Promise.resolve()
      .then(() => durableStorage.flushPendingMirrors(3000))
      .catch(() => {})
      .finally(() => {
        console.log('⌘ FAEE API closed. All the best.');
        process.exit(code);
      });
  });
  /* force-exit if connections refuse to drain */
  setTimeout(() => {
    console.error('⌘ Forced shutdown after drain timeout.');
    process.exit(code);
  }, 10_000).unref();
}

async function start() {
  /* Prepare storage before binding the API: create the durable folders, clear
     abandoned temp files from crashes, then hydrate products.json, Backup
     Storage, backup-latest and snapshots from Supabase Storage when missing or
     newer remotely. Hydration never blocks boot on a network error. */
  try {
    storageConfig.ensureStorageDirs();
    const cleaned = storageConfig.cleanupStaleTempFiles();
    if (cleaned.length) {
      console.log(`⌘ storage: removed ${cleaned.length} abandoned temp file(s) from earlier writes.`);
    }
  } catch (err) {
    console.error('⌘ storage: startup folder preparation warning:', String(err && err.message || err));
  }
  let hydration = null;
  try {
    hydration = await durableStorage.hydrateOnBoot();
    /* Push any local-only or newer files (existing catalog data, offline
       edits) up to the durable bucket so nothing is left only on local disk. */
    if (durableStorage.isConfigured()) {
      await durableStorage.mirrorLocalStateOnBoot({
        skipKeys: new Set((hydration && hydration.restored) || []),
      });
    }
  } catch (err) {
    console.error('⌘ durable storage: boot hydration error (continuing with local files):', String(err && err.message || err));
  }

  let binding;
  try {
    binding = await listenWithFallback(env.PORT, env.HOST);
  } catch (err) {
    console.error(`⌘ FATAL: could not bind a port — ${err.message}`);
    console.error('⌘ Free the port or set PORT / PORT_FALLBACK_LIMIT in faee-backend/.env.');
    processGuards.arm();
    process.exitCode = 1;
    return null;
  }

  server = binding.server;
  const activePort = binding.port;

  /* Keep idle keep-alive sockets healthy across long periods of inactivity
     and let Node evict stale connections long before a reverse proxy does. */
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  server.requestTimeout = 300_000;

  runtime.publish(activePort, env.HOST, binding.requestedPort);
  if (binding.fallback) alignFrontendUrl(activePort);
  processGuards.arm();

  printBanner(activePort, binding.requestedPort, binding.fallback);
  const circleMail = describeMailConfig();
  if (!circleMail.configured) logMailSetupInstructionsOnce(circleMail.reason);

  server.on('error', (err) => {
    if (err && err.code === 'EADDRINUSE') {
      /* Cannot happen on the bound socket, but a late duplicate bind must
         never take the process down. */
      console.error(`⌘ Listener error: ${err.message}`);
      return;
    }
    console.error('⌘ Server error:', err);
  });

  server.on('clientError', (err, socket) => {
    if (socket && socket.writable) {
      socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    }
  });

  probeDatabase();

  if (!isProduction) {
    console.log('⌘ Development mode: full internal error text is included in 500 responses.');
  }

  return server;
}

/* Start listening only when this file is the process entrypoint. Vercel
   serverless imports `app` directly and must not bind a port at module load. */
let bootPromise = null;
if (require.main === module) {
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  /* Exported for tests and tooling; `server` resolves after start(). */
  bootPromise = start();
}

module.exports = {
  app,
  start,
  boot: bootPromise,
  get server() { return server; },
  get port() { return runtime.state.port; },
};
