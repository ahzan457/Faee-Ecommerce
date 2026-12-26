/* ============================================================
   FAEE — Storefront Core · faee-api
   The single API layer shared by checkout.html, success.html,
   track.html and the boutique pages (via store/link.js).

   Talks to the FAEE backend (Express + Supabase) on :
     POST /api/auth/register                → 201 { user } | 200 { user, updated }
     POST /api/auth/login                   → 200 { token, user }
     GET  /api/products                     → { data, meta }
     POST /api/payments/create-checkout-session → { url, sessionId, orderId }
     GET  /api/payments/session-status      → paid order after Stripe returns
     POST /api/orders/cod                   → Cash on Delivery order
     GET  /api/orders/track/:order_number   → public / authed

   Security posture mirrors the server:
     · Bearer JWT (HS256) rides in Authorization — never in URLs.
     · ORDER TOTALS IN A REQUEST ARE NEVER SENT — the server
       re-prices the bag from its own database. Prices here are
       for display only.
     · Server errors arrive as { status:'error', code, message }.
   ============================================================ */

(() => {
  'use strict';

  if (window.FAEE_API) return; /* load once */

  /* ------------------------------------------------------------
     Configuration
     The API base resolves itself at runtime. An explicit page
     override is tried first, then the published active port
     (faee-port.json), then same-origin (when the storefront is
     served by this Express app or the Vercel proxy), then the
     remembered base, the canonical production backend, and the
     canonical 3001 pair. Only when all of those fail is the
     fallback port range probed. The first candidate that answers
     /api/health AND identifies itself as FAEE is remembered in
     localStorage, so auth/order calls always land on the live
     backend. When nothing answers, callers switch quietly to cached
     state and the connectivity monitor keeps probing for recovery.

     Because the backend automatically advances to the next free
     port when 3001 is busy, the port file is authoritative; the
     range scan is only a last-resort safety net.
     ------------------------------------------------------------ */
  const DEV_PORT = 3001;
  const PORT_SCAN_WINDOW = 12;        /* 3001 … 3013 */
  const HEALTH_TIMEOUT_MS = 2400;
  const RECONNECT_MS = 3500;

  const stripBase = (value) => String(value || '').replace(/\/+$/, '');
  const localBases = (port) => [
    `http://localhost:${port}`,
    `http://127.0.0.1:${port}`,
  ];

  /* file:// and sandboxed frames report a null origin — never probe them. */
  function sameOriginBase() {
    try {
      if (/^https?:$/i.test(window.location.protocol)) {
        const origin = window.location.origin;
        if (origin && origin !== 'null') return stripBase(origin);
      }
    } catch { /* no window.location access */ }
    return null;
  }

  const SAME_ORIGIN = sameOriginBase();
  const CANONICAL_PROD_BACKEND = 'https://faee-backend.vercel.app';
  const PROD_BACKENDS = (() => {
    try {
      const host = String(window.location.hostname || '').toLowerCase();
      const isProdStorefront = window.location.protocol === 'https:'
        && (host === 'faee.vercel.app' || host === 'www.faee.vercel.app');
      return isProdStorefront ? [CANONICAL_PROD_BACKEND] : [];
    } catch { return []; }
  })();
  const EXPLICIT_BASE = window.FAEE_API_BASE ? stripBase(window.FAEE_API_BASE) : null;
  const LOCAL_BACKEND = `http://localhost:${DEV_PORT}`;
  const TOKEN_KEY = 'faee_token';
  const USER_KEY = 'faee_user';
  const BAG_KEY = 'faee_bag_v1';
  const LAST_ORDER_KEY = 'faee_last_order';
  const ORDERS_CACHE_KEY = 'faee_orders_cache_v1';
  /* Retired demo / legacy credential caches — never read, purged on boot
     and on every sign-out so no old email/password can resurface. */
  const LEGACY_AUTH_KEYS = [
    'faee_session', 'faee_auth', 'faee_credentials', 'faee_credential',
    'faee_remember', 'faee_remember_me', 'faee_customer', 'faee_customer_token',
    'faee_customer_user', 'faee_customer_session', 'faee_demo', 'faee_demo_email',
    'faee_demo_password', 'faee_demo_credentials', 'faee_demo_user',
    'faee_last_email', 'faee_saved_email', 'faee_default_email', 'faee_login_email',
    'faee_login_password', 'faee_saved_password', 'faee_default_password',
    'faee_last_password', 'faee_remember_email', 'faee_remember_password',
    'faee_signin_email', 'faee_signin_password', 'faee_auth_email', 'faee_auth_password',
    'faee_admin_session_v1',
    'faee_admin_email', 'faee_admin_password', 'faee_admin_cred', 'faee_admin_credential',
    'faee_admin_credentials', 'faee_admin_remember', 'faee_admin_remember_me',
    'faee_admin_auth', 'faee_admin_user', 'faee_admin_login',
    'faee_admin_login_email', 'faee_admin_login_password', 'faee_admin_last_email',
    'faee_admin_default_email', 'faee_admin_saved_email',
    'admin_email', 'admin_password', 'adminEmail', 'adminPassword',
    'faee_last_admin_email', 'faee_remember_admin_email',
  ];
  /* Live non-credential keys that must survive every legacy purge. */
  const LIVE_STORAGE_KEYS = new Set([
    TOKEN_KEY, USER_KEY, BAG_KEY, LAST_ORDER_KEY, ORDERS_CACHE_KEY,
    'faee_cart', 'faee_catalogue_cache_v1', 'faee_order_actions_v1',
    'faee_circle_queue_v1', 'faee_api_base', 'faee.discover.collectionIndex',
    'faee_track_cache_v1', 'faee_admin_catalog_lkg_v1',
    /* Live admin session keys: restored and re-verified by admin.js via
       /api/admin/me; never purged by storefront boot or customer logout. */
    'faee_admin_token', 'faee_admin_session', 'faee_admin_autorefresh_v1',
  ]);
  const SESSION_AUTH_KEY_RE = /(?:^|[._-])(?:auth|token|session|jwt|cred|credential|credentials|remember|password)(?:[._-]|$)|^faee[._-]?(?:auth|token|user|session|cred)/i;

  const STORED_BASE = (() => {
    try { return localStorage.getItem('faee_api_base'); } catch { return null; }
  })();
  const SCAN_PORTS = Array.from(new Set([
    DEV_PORT,
    ...Array.from({ length: PORT_SCAN_WINDOW + 1 }, (_, i) => DEV_PORT + i),
    3000,
    5000,
  ]));

  /* A page served by the API itself (same origin on a backend port) cannot
     read faee-port.json while the backend is stopped — but its own URL would
     be dead too, so a blind port sweep would only add console noise. */
  const PAGE_IS_API_ORIGIN = Boolean(SAME_ORIGIN)
    && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/i.test(SAME_ORIGIN)
    && SCAN_PORTS.includes(Number(SAME_ORIGIN.split(':').pop()));

  const dedupeBases = (list) => {
    const seen = new Set();
    const out = [];
    for (const raw of list) {
      const base = stripBase(raw);
      if (!base || seen.has(base)) continue;
      seen.add(base);
      out.push(base);
    }
    return out;
  };

  let candidateBases = dedupeBases([
    EXPLICIT_BASE,
    SAME_ORIGIN,
    ...PROD_BACKENDS,
    STORED_BASE,
    ...SCAN_PORTS.flatMap(localBases),
  ]);

  let basePromise = null;
  let resolvedLive = false;             /* last discovery found a live API */
  let portHintBases = [];
  let portHintKnown = false;            /* a valid port file was read */
  let portHintChecked = false;
  let onlineState = null;               /* null = unknown, true/false = observed */
  let monitorTimer = null;
  let monitorTicks = 0;

  const cfg = {
    base: EXPLICIT_BASE || STORED_BASE || PROD_BACKENDS[0] || LOCAL_BACKEND,
    candidates: candidateBases,
    sameOrigin: SAME_ORIGIN,
    setBase(base) {
      cfg.base = stripBase(base || candidateBases[0] || LOCAL_BACKEND);
      cfg.candidates = candidateBases;
      try { localStorage.setItem('faee_api_base', cfg.base); } catch { /* private mode */ }
      basePromise = null; /* a manual override wins on the next request */
    },
    reset() { basePromise = null; },
  };

  /* ping one candidate base — resolves to the base only when the
     service answers /api/health AND identifies itself as FAEE (a
     foreign dev app squatting on the same port must never win) */
  function probeBase(base, timeoutMs = HEALTH_TIMEOUT_MS) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    return fetch(base + '/api/health', {
      method: 'GET',
      mode: 'cors',
      cache: 'no-store',
      credentials: 'omit',
      headers: { accept: 'application/json' },
      signal: ctrl.signal,
    })
      .then((r) => {
        if (!r || !r.ok) return null;
        return r.json().catch(() => null).then((b) => {
          const service = b && String(b.service || '');
          const healthy = b && (b.status === 'success' || b.ok === true)
            && service.toUpperCase().includes('FAEE');
          return healthy ? base : null;
        });
      })
      .catch(() => null)
      .finally(() => clearTimeout(timer));
  }

  function rememberBase(base) {
    const clean = stripBase(base);
    if (!clean) return clean;
    cfg.base = clean;
    if (!candidateBases.includes(clean)) {
      candidateBases = [clean, ...candidateBases];
      cfg.candidates = candidateBases;
    }
    try { localStorage.setItem('faee_api_base', clean); } catch { /* private mode */ }

    /* A base is only remembered after /api/health proved it is a live FAEE
       backend — so the discovery cache must be refreshed too. Without this,
       a backend that restarts after an outage leaves `resolvedLive` stuck on
       false and `basePromise` on the stale "nothing answered" result, so every
       request keeps short-circuiting as unreachable until a forced re-scan. */
    resolvedLive = true;
    basePromise = Promise.resolve(clean);
    return clean;
  }

  /* Same-origin pages can read the exact live port from the server.
     Live Server pages read the mirrored faee-port.json at the repo
     root. Either way the hint is verified through /api/health before
     a request is sent. Hint bases are probed FIRST so a normal cold
     page load costs exactly one request and never spams the console
     with failed probes on dead ports. */
  function ensurePortHint(force = false) {
    if (!SAME_ORIGIN) {
      portHintChecked = true;
      return Promise.resolve();
    }
    if (!force && portHintChecked) return Promise.resolve();
    portHintChecked = true;

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 1500);
    return fetch(SAME_ORIGIN + '/faee-port.json', {
      method: 'GET',
      mode: 'cors',
      cache: 'no-store',
      credentials: 'omit',
      headers: { accept: 'application/json' },
      signal: ctrl.signal,
    })
      .then((r) => (r && r.ok ? r.json() : null))
      .then((body) => {
        const port = Number(body && body.port);
        if (!Number.isInteger(port) || port < 1 || port > 65535) return;
        portHintKnown = true;
        portHintBases = localBases(port);
        candidateBases = dedupeBases([...portHintBases, SAME_ORIGIN, ...candidateBases]);
        cfg.candidates = candidateBases;
      })
      .catch(() => { /* no discovery file — the port scan covers it */ })
      .finally(() => clearTimeout(timer));
  }

  function orderedCandidates() {
    return dedupeBases([
      EXPLICIT_BASE,
      ...portHintBases,
      SAME_ORIGIN,
      ...PROD_BACKENDS,
      cfg.base,
      ...candidateBases,
    ]);
  }

  /* Discovery walks the cheap, likely candidates one at a time — explicit
     override → published port hint → page origin → remembered base →
     canonical 443 pair — so the common case is a single successful
     /api/health call and a clean console. A blind sweep of the fallback
     port range happens only when no port hint could be read at all. */
  async function discoverBase({ deep = true, refreshHint = false } = {}) {
    await ensurePortHint(refreshHint);

    const tried = new Set();
    const walk = async (list) => {
      for (const raw of list) {
        const base = stripBase(raw);
        if (!base || tried.has(base)) continue;
        tried.add(base);
        if (await probeBase(base)) return base;
      }
      return null;
    };

    const hinted = await walk([EXPLICIT_BASE, ...portHintBases]);
    if (hinted) return hinted;

    /* When the port file named the live port, the page origin can only be
       a static file server — probing it would just log a 404. */
    if (!portHintKnown) {
      const same = await walk([SAME_ORIGIN]);
      if (same) return same;
    }

    const canonical = await walk([STORED_BASE, ...PROD_BACKENDS, ...localBases(DEV_PORT)]);
    if (canonical) return canonical;

    if (!deep) return null;

    /* A published port file is authoritative. When it named a port and that
       port is not a live FAEE backend, the backend is simply not running —
       sweeping every neighbouring port would only produce CORS failures
       from whatever dev apps happen to sit there. The blind sweep is
       reserved for pages that could not read a port hint at all. */
    if (portHintKnown || PAGE_IS_API_ORIGIN) return null;

    const rest = orderedCandidates()
      .filter((base) => !tried.has(base))
      /* one host per port keeps a blind sweep quiet on a stopped backend */
      .filter((base) => !/^http:\/\/127\.0\.0\.1/i.test(base));
    for (let i = 0; i < rest.length; i += 3) {
      const batch = rest.slice(i, i + 3);
      const hits = await Promise.all(
        batch.map((candidate) => probeBase(candidate).then((ok) => (ok ? candidate : null))),
      );
      const hit = hits.find(Boolean);
      if (hit) return hit;
    }

    return null;
  }

  function resolveBase(force = false, deep = true) {
    if (force) {
      basePromise = null;
      portHintChecked = false;
    }
    if (!basePromise) {
      basePromise = (async () => {
        const found = await discoverBase({ deep });
        resolvedLive = Boolean(found);
        if (found) return rememberBase(found);
        /* Nothing answered. Never send the real request to the page's own
           static dev server (Live Server etc.) — that returns a confusing
           404/HTML error. Address the local backend instead so the failure
           surfaces as a typed network error that callers can handle quietly. */
        return cfg.base && cfg.base !== SAME_ORIGIN ? cfg.base : LOCAL_BACKEND;
      })();
    }
    return basePromise;
  }

  /* ------------------------------------------------------------
     Connectivity — shared online/offline state + auto-reconnect
     Every page can listen for `faee:api-online` / `faee:api-offline`
     (or use FAEE_API.connectivity.onStatus) and clear its banner the
     instant the backend answers again.
     ------------------------------------------------------------ */
  function emitConnectivity(online, base) {
    try {
      window.dispatchEvent(new CustomEvent(online ? 'faee:api-online' : 'faee:api-offline', {
        detail: { base: base || cfg.base, at: Date.now() },
      }));
    } catch { /* CustomEvent unavailable in ancient engines */ }
  }

  function setOnlineState(next, base) {
    const value = Boolean(next);
    if (onlineState === value) return;
    const firstObservation = onlineState === null;
    onlineState = value;
    if (firstObservation) return;      /* page load is not a recovery event */
    emitConnectivity(value, base);
  }

  function stopMonitor() {
    if (monitorTimer) clearTimeout(monitorTimer);
    monitorTimer = null;
  }

  function startMonitor() {
    if (monitorTimer) return;

    const schedule = () => {
      if (!monitorTimer) monitorTimer = setTimeout(tick, RECONNECT_MS);
    };

    async function tick() {
      monitorTimer = null;

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        schedule();
        return;
      }

      try {
        monitorTicks += 1;

        if (monitorTicks % 5 === 0) {
          /* Deep pass: full discovery of what is currently live. */
          const found = await discoverBase({ deep: true, refreshHint: true });
          if (found) {
            rememberBase(found);
            setOnlineState(true, found);
            return;                     /* recovered — stop polling */
          }
        } else {
          /* Quick pass: re-read the port file, then probe only the most
             likely base so a stopped backend does not flood the console
             with failed requests to every candidate. */
          await ensurePortHint(true);
          const quick = dedupeBases([portHintBases[0], cfg.base, ...PROD_BACKENDS, LOCAL_BACKEND]);
          for (const candidate of quick) {
            if (await probeBase(candidate)) {
              rememberBase(candidate);
              setOnlineState(true, candidate);
              return;
            }
          }
        }
      } catch { /* keep polling */ }

      schedule();
    }

    monitorTimer = setTimeout(tick, RECONNECT_MS);
  }

  async function checkConnection() {
    const base = await resolveBase(true);
    const healthy = await probeBase(base);
    if (healthy) {
      rememberBase(healthy);
      stopMonitor();
      setOnlineState(true, healthy);
      return true;
    }
    setOnlineState(false);
    startMonitor();
    return false;
  }

  /* Recover quickly when the OS/browser reports the network again, or when
     a backgrounded tab becomes visible while the API was down. */
  if (typeof window !== 'undefined') {
    window.addEventListener('online', () => {
      basePromise = null;
      portHintChecked = false;
      checkConnection().catch(() => { /* monitor already scheduled */ });
    });
    window.addEventListener('offline', () => {
      setOnlineState(false);
      startMonitor();
    });
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && onlineState === false) {
        checkConnection().catch(() => { /* non-fatal */ });
      }
    });
  }
  if (typeof window !== 'undefined') {
    /* Returning to a restored tab (back/forward cache) or refocusing the
       page after the backend came back should recover immediately. */
    const recheckIfDown = () => {
      if (onlineState !== false) return;
      basePromise = null;
      portHintChecked = false;
      checkConnection().catch(() => { /* monitor already scheduled */ });
    };
    window.addEventListener('pageshow', (event) => {
      if (event && event.persisted) recheckIfDown();
    });
    window.addEventListener('focus', recheckIfDown);
  }

  /* ------------------------------------------------------------
     Errors — the exact contract shape  { status, code, message }
     ------------------------------------------------------------ */
  function ApiError(code, message, status) {
    const err = new Error(message || 'Something went wrong');
    err.name = 'FAEEApiError';
    err.code = code || 'request_error';
    err.status = status || 0;
    return err;
  }

  /* ------------------------------------------------------------
     Fetch core
     One retry across a freshly re-discovered base. A network-level
     TypeError never escapes: it becomes a typed FAEEApiError with
     code api_unreachable / api_timeout, and the reconnect monitor
     starts immediately.
     ------------------------------------------------------------ */
  function networkFailure(err, attemptedBase) {
    const timedOut = Boolean(err && err.name === 'AbortError');
    const failure = ApiError(
      timedOut ? 'api_timeout' : 'api_unreachable',
      timedOut
        ? 'This is taking a little longer than expected — please try again in a moment.'
        : 'We could not reach the store just now — please try again in a moment.',
      0,
    );
    /* diagnostics for the UI (never thrown as an uncaught TypeError) */
    failure.base = attemptedBase || cfg.base;
    try { failure.origin = window.location.origin; } catch { failure.origin = null; }
    failure.hint = 'Connection will resume automatically as soon as the store API answers again.';
    return failure;
  }

  async function req(path, options = {}) {
    const { method = 'GET', body = null, auth = false, timeoutMs = 20000, token: explicitToken = null } = options;

    const headers = { accept: 'application/json' };
    if (body !== null) headers['content-type'] = 'application/json';
    if (auth) {
      const token = explicitToken || getToken();
      if (token) headers.authorization = `Bearer ${token}`;
    }

    let lastError = null;

    for (let attempt = 0; attempt < 2; attempt += 1) {
      /* first attempt may sweep the fallback range; the retry only
         re-reads the port hint and the cheap canonical candidates */
      const base = await resolveBase(attempt > 0, attempt === 0);

      /* Discovery already proved that nothing is answering /api/health.
         Firing the real request would add another guaranteed network error
         (and console noise) for no diagnostic value. */
      if (!resolvedLive && attempt === 0) {
        setOnlineState(false);
        startMonitor();
        throw networkFailure(null, base);
      }

      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);

      let res;
      try {
        res = await fetch(base + path, {
          method,
          headers,
          cache: 'no-store',
          body: body === null ? undefined : JSON.stringify(body),
          signal: ctrl.signal,
        });
      } catch (err) {
        clearTimeout(timer);
        lastError = err;
        /* network / CORS / offline — the server is effectively unreachable */
        basePromise = null;
        setOnlineState(false);
        startMonitor();
        /* Retrying only helps when discovery had found a live base that has
           since gone away. If nothing answered, a second round would just
           repeat the same failed probes. */
        if (attempt === 0 && resolvedLive) continue;
        throw networkFailure(err, base);
      }
      clearTimeout(timer);

      /* Any HTTP response proves the API is reachable — including 4xx. */
      setOnlineState(true, base);

      let payload = null;
      try { payload = await res.json(); } catch { /* non-JSON body */ }

      if (res.ok) return payload;

      /* A static dev server answering HTML/404 on a same-origin API path is
         a wrong-origin response, not an application error. Retry on the
         discovered local backend instead of surfacing a fake 404. */
      if (attempt === 0 && !payload && base === SAME_ORIGIN
          && (res.status === 404 || res.status === 405 || res.status === 501)) {
        basePromise = null;
        continue;
      }

      /* 401 with a session attached → the token is dead/expired.
         Only clear the local session when it still matches the token
         that was sent (an explicit logout token must never wipe a
         newer session started in another tab). */
      if (res.status === 401 && auth && (!explicitToken || explicitToken === getToken())) {
        clearSession();
      }

      const failure = ApiError(
        (payload && payload.code) || 'http_' + res.status,
        (payload && payload.message) || `Request failed (${res.status})`,
        res.status,
      );
      if (payload && Array.isArray(payload.errors)) failure.errors = payload.errors;
      throw failure;
    }

    throw networkFailure(lastError, cfg.base);
  }

  /* ------------------------------------------------------------
     Session (JWT)
     setSession / clearSession emit `faee:session-change` on window
     and refresh both the storefront profile header and the
     checkout-style header cluster, so every surface stays in sync
     (including other tabs via the storage event).
     ------------------------------------------------------------ */
  function readStored(key) {
    try { return localStorage.getItem(key); } catch { return null; }
  }
  function writeStored(key, value) {
    try { localStorage.setItem(key, value); } catch { /* private mode */ }
  }
  function removeStored(key) {
    try { localStorage.removeItem(key); } catch { /* private mode */ }
  }
  function removeSessionStored(key) {
    try { sessionStorage.removeItem(key); } catch { /* restricted */ }
  }
  function purgeStorageAuthKeys(storage) {
    if (!storage) return;
    try {
      const doomed = [];
      for (let i = 0; i < storage.length; i += 1) {
        const key = storage.key(i);
        if (key && !LIVE_STORAGE_KEYS.has(key) && SESSION_AUTH_KEY_RE.test(key)) doomed.push(key);
      }
      doomed.forEach((key) => { try { storage.removeItem(key); } catch { /* ignore */ } });
    } catch { /* restricted */ }
  }
  function clearAuthCookies() {
    try {
      const raw = String(document.cookie || '');
      if (!raw) return;
      const names = Array.from(new Set(
        raw.split(';').map((part) => part.trim().split('=')[0]).filter(Boolean),
      ));
      const dir = window.location.pathname.replace(/[^/]*$/, '') || '/';
      const paths = Array.from(new Set(['/', dir]));
      names.forEach((name) => {
        paths.forEach((path) => {
          document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=${path}`;
          document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=${path}; SameSite=Lax`;
        });
      });
    } catch { /* cookies unavailable (file:// / sandbox) */ }
  }
  function purgeLegacyAuthCaches() {
    LEGACY_AUTH_KEYS.forEach((key) => {
      if (LIVE_STORAGE_KEYS.has(key)) return;
      removeStored(key);
      removeSessionStored(key);
    });
    purgeStorageAuthKeys(localStorage);
    purgeStorageAuthKeys(sessionStorage);
  }

  function getToken() { return readStored(TOKEN_KEY) || ''; }
  function getUser() {
    try { return JSON.parse(readStored(USER_KEY) || 'null'); }
    catch { return null; }
  }
  function isSignedIn() { return Boolean(getToken()); }

  function dispatchSessionChange() {
    try {
      window.dispatchEvent(new CustomEvent('faee:session-change', {
        detail: { signedIn: isSignedIn(), user: getUser() },
      }));
    } catch { /* CustomEvent unavailable */ }
  }

  function setSession(token, user) {
    if (!token) return;
    writeStored(TOKEN_KEY, token);
    if (user) writeStored(USER_KEY, JSON.stringify(user));
    renderHeader();
    dispatchSessionChange();
  }
  /* Complete customer sign-out cleanup: token + user in localStorage,
     legacy/demo credential caches, cached order history, auth-like
     sessionStorage keys and accessible cookies. The shopping bag
     (faee_bag_v1 / faee_cart) and public catalogue cache are untouched
     so browsing and the cart keep working. */
  function clearSession() {
    const had = Boolean(getToken() || getUser());
    removeStored(TOKEN_KEY);
    removeStored(USER_KEY);
    removeStored(ORDERS_CACHE_KEY);
    purgeLegacyAuthCaches();
    clearAuthCookies();
    renderHeader();
    if (had) dispatchSessionChange();
  }

  /* ------------------------------------------------------------
     Shared header — top-right logged-in profile cluster
     · checkout-style headers: #stProfile / #stSignOut markup
     · storefront navigation: [data-faee-account] trigger gets a
       compact profile pill + Sign out button injected beside it
     ------------------------------------------------------------ */
  const storefrontTriggers = new Map();

  function userDisplay(user) {
    const name = String((user && user.full_name) || '').trim();
    const email = String((user && user.email) || '').trim();
    const label = name || email || 'Your account';
    const initial = (name || email || 'F').trim().charAt(0).toUpperCase() || 'F';
    return { name: label, email, initial };
  }

  function syncStorefrontTriggers() {
    if (typeof document === 'undefined') return;
    const buttons = document.querySelectorAll('[data-faee-account]');
    buttons.forEach((button) => {
      if (button.dataset && button.dataset.faeeAccountReady === '1') return;
      if (button.tagName === 'BUTTON' && !button.getAttribute('type')) button.setAttribute('type', 'button');
      const profile = document.createElement('a');
      profile.className = 'faee-nav-profile';
      profile.href = 'orders.html';
      profile.setAttribute('aria-label', 'Your account and orders');
      profile.hidden = true;
      const avatar = document.createElement('span');
      avatar.className = 'faee-nav-avatar';
      avatar.setAttribute('aria-hidden', 'true');
      avatar.textContent = 'F';
      const meta = document.createElement('span');
      meta.className = 'faee-nav-meta';
      const nameEl = document.createElement('span');
      nameEl.className = 'faee-nav-name';
      const emailEl = document.createElement('span');
      emailEl.className = 'faee-nav-email';
      meta.appendChild(nameEl);
      meta.appendChild(emailEl);
      profile.appendChild(avatar);
      profile.appendChild(meta);

      const signOut = document.createElement('button');
      signOut.type = 'button';
      signOut.className = 'faee-nav-signout';
      signOut.textContent = 'Sign out';
      signOut.hidden = true;

      button.insertAdjacentElement('afterend', profile);
      profile.insertAdjacentElement('afterend', signOut);

      /* Mobile drawer sign-out: the top-bar cluster stays compact on phones,
         while the menu still offers a clear way out of the session. */
      let mobileSignOut = null;
      const navbar = button.closest && button.closest('.navbar');
      const navLinks = navbar && navbar.querySelector('.nav-links');
      if (navLinks) {
        mobileSignOut = navLinks.querySelector('.faee-nav-mobile-signout');
        if (!mobileSignOut) {
          mobileSignOut = document.createElement('a');
          mobileSignOut.className = 'faee-nav-mobile-signout';
          mobileSignOut.href = '#';
          mobileSignOut.setAttribute('data-faee-signout', '');
          mobileSignOut.textContent = 'Sign out';
          mobileSignOut.hidden = true;
          navLinks.appendChild(mobileSignOut);
        }
      }

      if (button.dataset) button.dataset.faeeAccountReady = '1';
      storefrontTriggers.set(button, { profile, signOut, mobileSignOut, avatar, nameEl, emailEl });
    });
  }

  function renderHeader() {
    if (typeof document === 'undefined') return;
    syncStorefrontTriggers();

    const signed = isSignedIn();
    const user = getUser() || {};
    const info = userDisplay(user);

    /* storefront navbar layout switch (links flow between brand and profile) */
    document.querySelectorAll('.navbar').forEach((nav) => {
      nav.classList.toggle('is-account-in', signed);
    });

    /* storefront navigation profile pill */
    storefrontTriggers.forEach((refs, button) => {
      if (!button.isConnected) {
        storefrontTriggers.delete(button);
        return;
      }
      button.hidden = signed;
      refs.profile.hidden = !signed;
      refs.signOut.hidden = !signed;
      if (refs.mobileSignOut) refs.mobileSignOut.hidden = !signed;
      if (signed) {
        refs.avatar.textContent = info.initial;
        refs.nameEl.textContent = info.name;
        refs.emailEl.textContent = info.email;
        refs.profile.setAttribute('aria-label', `Account — ${info.name}`);
        refs.profile.title = info.email ? `${info.name} · ${info.email}` : info.name;
      }
    });

    /* checkout / orders / track / success headers */
    const profileBoxes = document.querySelectorAll('#stProfile');
    profileBoxes.forEach((box) => {
      box.hidden = !signed;
    });
    if (signed) {
      const avatar = document.getElementById('stProfileAvatar');
      const nameEl = document.getElementById('stProfileName');
      const emailEl = document.getElementById('stProfileEmail');
      if (avatar) avatar.textContent = info.initial;
      if (nameEl) nameEl.textContent = info.name;
      if (emailEl) emailEl.textContent = info.email;
    }
    document.querySelectorAll('#stSignOut').forEach((btn) => { btn.hidden = !signed; });

    /* legacy session chip support */
    document.querySelectorAll('#stSessionChip').forEach((chip) => {
      chip.hidden = !signed;
      chip.textContent = signed ? `SIGNED IN · ${info.email}` : '';
    });
  }

  /* one central sign-out handler — pages react to `faee:session-change` */
  function bindGlobalHeaderActions() {
    if (typeof document === 'undefined' || document.__faeeHeaderActionsBound) return;
    document.__faeeHeaderActionsBound = true;
    document.addEventListener('click', (event) => {
      const target = event.target && event.target.closest
        ? event.target.closest('[data-faee-signout], #stSignOut, .faee-nav-signout, [data-faee-account]')
        : null;
      if (!target) return;
      if (target.matches('[data-faee-signout], #stSignOut, .faee-nav-signout')) {
        event.preventDefault();
        api.logout();
        return;
      }
      if (target.matches('[data-faee-account]')) {
        event.preventDefault();
        window.location.href = isSignedIn() ? 'orders.html' : 'checkout.html';
      }
    });
    window.addEventListener('storage', (event) => {
      if (event.key === null || event.key === TOKEN_KEY || event.key === USER_KEY) {
        renderHeader();
        dispatchSessionChange();
      }
    });
  }

  /* normalise both message styles: 'Failed to fetch "x@y.z"' */
  const lc = (s) => String(s || '').trim().toLowerCase();

  /* ------------------------------------------------------------
     API surfaces
     ------------------------------------------------------------ */
  const api = {
    health() { return req('/api/health', { timeoutMs: 8000 }); },

    /* pages of the public catalogue: { data, meta } */
    async products({ page = 1, limit = 100 } = {}) {
      const body = await req(`/api/products?page=${page}&limit=${limit}&sort=newest`);
      return { data: Array.isArray(body && body.data) ? body.data : [], meta: (body && body.meta) || {} };
    },

    /* Live storefront catalog (active products, newest-first). One request
       serves the whole edit; filters are validated server-side. */
    async catalog({ category = '', new_in = '', subcategory = '', search = '', page = 1, limit = 500, sort = 'newest' } = {}) {
      const params = new URLSearchParams();
      if (category) params.set('category', category);
      if (new_in !== '' && new_in !== null && new_in !== undefined) params.set('new_in', String(new_in));
      if (subcategory) params.set('subcategory', subcategory);
      if (search) params.set('search', search);
      params.set('page', String(page));
      params.set('limit', String(limit));
      params.set('sort', sort);
      const body = await req(`/api/catalog?${params.toString()}`);
      return {
        data: Array.isArray(body && body.data) ? body.data : [],
        meta: (body && body.meta) || {},
        categories: Array.isArray(body && body.categories) ? body.categories : [],
        category_definitions: Array.isArray(body && body.category_definitions) ? body.category_definitions : [],
        seasons: Array.isArray(body && body.seasons) ? body.seasons : [],
      };
    },

    async login(email, password) {
      const body = await req('/api/auth/login', { method: 'POST', body: { email: lc(email), password } });
      if (body && body.token) setSession(body.token, body.user);
      return body;
    },

    async register(fullName, email, password) {
      const body = await req('/api/auth/register', {
        method: 'POST',
        body: { email: lc(email), password, full_name: (fullName || '').trim() || undefined },
      });
      /* register creates or refreshes the account only — never auto-login.
         The customer must complete a strict Sign In with the same
         email + password before a session token is issued. */
      return body;
    },

    /* GET /api/auth/me — authoritative account for the current token.
       A 401 is handled by req() (clears the dead local session). */
    async me() {
      const body = await req('/api/auth/me', { auth: true });
      if (body && body.user) {
        writeStored(USER_KEY, JSON.stringify(body.user));
        renderHeader();
      }
      return body;
    },

    /* POST /api/auth/logout — clears local state immediately (token,
       user, legacy credential caches, cached orders, auth-like
       sessionStorage keys and cookies), then asks the server to revoke
       every token issued before this sign-out (profiles.token_version
       is bumped). Even if the network fails, the local session is
       already gone so re-opening Your Orders requires signing in again
       with email + password. */
    async logout() {
      const token = getToken();
      clearSession();
      if (!token) return { status: 'success', revoked: false };
      try {
        const body = await req('/api/auth/logout', { method: 'POST', auth: true, token });
        return { status: 'success', revoked: true, server: body };
      } catch {
        return { status: 'success', revoked: false, localOnly: true };
      }
    },

    /* ---- Stripe Checkout (AED) ----
       createCheckoutSession writes a pending order server-side and returns
       the hosted Stripe Checkout URL. The browser never supplies a price.
       sessionStatus lets success.html finalize a paid session by server
       lookup when the local Stripe webhook is not being forwarded. */
    createCheckoutSession(payload) {
      return req('/api/payments/create-checkout-session', { method: 'POST', body: payload, auth: true });
    },
    sessionStatus(sessionId) {
      return req(`/api/payments/session-status?session_id=${encodeURIComponent(String(sessionId || ''))}`, { auth: true });
    },
    paymentConfig() {
      return req('/api/payments/config');
    },

    /* ---- Cash on Delivery ----
       payload: { items:[{product_id,quantity}],
                  customer:{full_name,email},
                  shipping:{phone,address_line_1,address_line_2,city,country,postal_code} } */
    cod(payload) {
      return req('/api/orders/cod', { method: 'POST', body: payload, auth: true });
    },

    /* Legacy COD alias — kept for older surfaces. */
    checkout(payload) {
      return req('/api/orders/checkout', { method: 'POST', body: payload, auth: true });
    },

    /* ---- public tracking ---- */
    track(orderNumber) {
      const clean = String(orderNumber || '').trim().toUpperCase();
      return req(`/api/orders/track/${encodeURIComponent(clean)}`, { auth: isSignedIn() });
    },

    /* ---- order history (owner only) ---- */
    orders() {
      return req('/api/orders', { auth: true });
    },

    /* ---- "Join the FAEE Circle" newsletter ----
       payload: { name, email } → 201 { subscriber, stored, delivery, email }
       Email delivery failures never reject here: the backend stores the
       subscription and reports delivery = 'sent' | 'not_configured' | 'stored_only'. */
    subscribeCircle(payload = {}) {
      return req('/api/newsletter/subscribe', {
        method: 'POST',
        body: {
          name: String(payload.name || '').replace(/\s+/g, ' ').trim(),
          email: lc(payload.email),
        },
        timeoutMs: 15000,
      });
    },
  };

  /* ------------------------------------------------------------
     Order placement orchestrator — the ONE flow every surface
     (dedicated page and boutique modal) shares.

     events: { stage } ∈ 'placing'|'redirect'|'confirm'
     COD    → POST /api/orders/cod          → { order }
     STRIPE → POST /api/payments/create-checkout-session
              then the browser leaves for the hosted Stripe page;
              success.html finalizes on return. Returns { redirect }.
     ------------------------------------------------------------ */
  const ORDER_NUMBER_RE = /^FAEE-[0-9]{4}-[A-F0-9]{8}$/;

  function buildPayload({ items, customer, shipping }) {
    return {
      items,
      customer: {
        full_name: String(customer.full_name || '').trim(),
        email: lc(customer.email),
      },
      shipping: {
        phone: String(shipping.phone || '').trim(),
        address_line_1: String(shipping.address_line_1 || '').trim(),
        address_line_2: shipping.address_line_2 ? String(shipping.address_line_2).trim() : null,
        city: String(shipping.city || '').trim(),
        country: String(shipping.country || '').trim(),
        postal_code: shipping.postal_code ? String(shipping.postal_code).trim() : null,
      },
    };
  }

  async function placeOrder(request, events = {}) {
    const emit = (stage) => { try { events.onStage && events.onStage(stage); } catch { /* UI only */ } };
    const items = normaliseItems(request.items);
    const payload = buildPayload({ items, customer: request.customer, shipping: request.shipping });

    if (request.paymentMethod === 'stripe') {
      emit('redirect');
      const session = await api.createCheckoutSession(payload).catch((err) => {
        if (err && (err.status === 503 || err.code === 'gateway_not_configured')) {
          throw ApiError('gateway_not_configured', 'Online card payment is not enabled yet — choose Cash on Delivery', 503);
        }
        throw err;
      });
      if (!session || !session.url) {
        throw ApiError('stripe_session_missing', 'The secure payment page could not be opened — please retry', 502);
      }
      emit('confirm');
      return {
        redirect: session.url,
        sessionId: session.sessionId,
        orderId: session.orderId,
        orderNumber: session.orderNumber,
        amount: session.amount,
        currency: session.currency,
        quoted: session.quoted || null,
        order: null,
        orders: session,
      };
    }

    /* Cash on Delivery — instant, server-priced placement */
    emit('placing');
    const body = await api.cod(payload);
    emit('confirm');
    return { order: body.order || body, orders: body, redirect: null };
  }

  function normaliseItems(raw) {
    const list = Array.isArray(raw) ? raw : [];
    const items = list
      .filter((it) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(it.product_id || '').trim()))
      .map((it) => {
        const line = {
          product_id: String(it.product_id).trim().toLowerCase(),
          quantity: Math.max(1, Math.min(20, Number(it.quantity ?? it.qty) || 1)),
        };
        const size = String(it.size || '').trim().slice(0, 60);
        if (size) line.size = size;
        return line;
      });
    if (!items.length) {
      throw ApiError('bag_invalid', 'Your bag needs live pieces to head to checkout — re-add them from the collection', 422);
    }
    if (items.length > 30) {
      throw ApiError('bag_too_large', 'A single FAEE order can carry up to 30 pieces', 422);
    }
    return items;
  }

  /* ------------------------------------------------------------
     BAG — the client-side cart (localStorage). Entries carry the
     live product_id (uuid) resolved from the catalogue at add
     time, so checkout can address them server-side verbatim.
       { product_id, name, display, sub, price, size, image, qty }
     All money is whole AED: unit price rounded once, line total is
     rounded unit price × quantity, and the subtotal is their exact sum.
     ------------------------------------------------------------ */
  const roundAed = (value) => {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return Math.round(n);
  };
  const bagQty = (value) => Math.max(1, Math.min(20, Math.floor(Number(value) || 1)));
  const bagUnitPrice = (item) => roundAed(
    item && typeof item === 'object' ? item.price : item,
  );
  const bagLineTotal = (item) => {
    if (!item || typeof item !== 'object') return 0;
    const rawQty = item.qty ?? item.quantity;
    return bagUnitPrice(item) * bagQty(rawQty);
  };

  const bag = {
    list() {
      try {
        const raw = JSON.parse(localStorage.getItem(BAG_KEY) || '[]');
        return Array.isArray(raw) ? raw : [];
      } catch { return []; }
    },
    save(list) {
      localStorage.setItem(BAG_KEY, JSON.stringify(list.filter(Boolean)));
      return list.filter(Boolean).length;
    },
    count() {
      return bag.list().reduce((n, it) => n + bagQty(it && (it.qty ?? it.quantity)), 0);
    },
    /* merge by product_id + size (same piece, different size = a line) */
    add(entry) {
      const list = bag.list();
      const productId = String(entry.product_id || '').trim().toLowerCase();
      if (productId) {
        const hit = list.find((it) => it.product_id === productId
          && String(it.size || '') === String(entry.size || ''));
        if (hit) {
          hit.qty = Math.min(20, (Number(hit.qty) || 1) + (Number(entry.qty) || 1));
          if (entry.price != null && Number(entry.price) > 0) hit.price = roundAed(entry.price);
          else hit.price = roundAed(hit.price);
          return bag.save(list);
        }
      }
      list.push({
        product_id: productId || null,
        name: entry.name || 'FAEE Piece',
        display: entry.display || entry.name || 'FAEE Piece',
        sub: entry.sub || '',
        price: roundAed(entry.price),
        size: entry.size || '',
        image: entry.image || '',
        qty: bagQty(entry.qty),
      });
      return bag.save(list);
    },
    setQty(index, qty) {
      const list = bag.list();
      const i = Number(index);
      if (!list[i]) return bag.count();
      list[i].qty = Math.max(0, Math.min(20, Number(qty) || 0));
      if (list[i].qty === 0) list.splice(i, 1);
      bag.save(list);
      return bag.count();
    },
    remove(index) {
      const list = bag.list();
      list.splice(Number(index), 1);
      bag.save(list);
      return bag.count();
    },
    clear() { bag.save([]); },
    unitPrice(itemOrPrice) { return bagUnitPrice(itemOrPrice); },
    lineTotal(item) { return bagLineTotal(item); },
    subtotal() {
      return bag.list().reduce((n, it) => n + bagLineTotal(it), 0);
    },
    /* AED shipping rule mirrored from create_cod_order / quote_order.
       TEMP WEBHOOK VERIFICATION TEST: AED 1 below AED 500.
       Original production fee was AED 20 — restore `: 1` to `: 20` after testing. */
    shippingFee(subtotal) {
      return (Math.round(Number(subtotal) || 0) >= 500) ? 0 : 1; /* restore 20 after test */
    },
    /* Try to resolve any unlinked bag lines against a live catalogue.
       Matching priority: existing product_id (kept) -> exact sku -> unique
       subcategory+name -> unique name. Returns number of lines resolved. */
    relinkFromCatalogue(catalogue) {
      const list = bag.list();
      if (!Array.isArray(catalogue) || !catalogue.length || !list.length) return 0;
      const byId = new Map();
      const bySku = new Map();
      const bySubName = new Map();
      const byName = new Map();
      for (const p of catalogue) {
        if (!p || !p.id) continue;
        byId.set(String(p.id).toLowerCase(), p);
        if (p.sku) {
          const k = String(p.sku).trim().toUpperCase();
          if (!bySku.has(k)) bySku.set(k, []);
          bySku.get(k).push(p);
        }
        const name = String(p.name || '').trim().toLowerCase();
        const sub = String(p.subcategory || '').trim().toLowerCase();
        const subKey = sub + '|' + name;
        if (name) {
          if (!bySubName.has(subKey)) bySubName.set(subKey, []);
          bySubName.get(subKey).push(p);
          if (!byName.has(name)) byName.set(name, []);
          byName.get(name).push(p);
        }
      }
      let changed = 0;
      for (const it of list) {
        const pid = String(it.product_id || '').trim().toLowerCase();
        if (pid && byId.has(pid)) continue; /* already valid */
        const sku = String(it.sku || '').trim().toUpperCase();
        let hit = null;
        if (sku && bySku.has(sku)) {
          const cands = bySku.get(sku);
          if (cands.length === 1) hit = cands[0];
          else {
            const sub = String(it.sub || '').trim().toLowerCase();
            hit = cands.find((p) => String(p.subcategory || '').trim().toLowerCase() === sub) || null;
          }
        }
        if (!hit) {
          const name = String(it.name || it.display || '').trim().toLowerCase();
          const sub = String(it.sub || '').trim().toLowerCase();
          const subHit = bySubName.get(sub + '|' + name);
          if (subHit && subHit.length === 1) hit = subHit[0];
          else {
            const nameHit = byName.get(name);
            if (nameHit && nameHit.length === 1) hit = nameHit[0];
          }
        }
        if (hit) {
          it.product_id = hit.id;
          if (!it.sku && hit.sku) it.sku = hit.sku;
          if (!it.price || Number(it.price) <= 0) it.price = roundAed(hit.price);
          else it.price = roundAed(it.price);
          if (!it.image && hit.image_url) it.image = hit.image_url;
          if (!it.sub && hit.subcategory) it.sub = hit.subcategory;
          changed += 1;
        }
      }
      if (changed) bag.save(list);
      return changed;
    },
    hasUnlinked() {
      return bag.list().some((it) => !String(it.product_id || '').trim());
    },
    lastOrder: {
      save(payload) { localStorage.setItem(LAST_ORDER_KEY, JSON.stringify(payload)); },
      read() {
        try { return JSON.parse(localStorage.getItem(LAST_ORDER_KEY) || 'null'); }
        catch { return null; }
      },
    },
  };

  /* ------------------------------------------------------------
     Network guard
     Some future surface may forget to catch a fetch rejection. A
     network-only rejection is downgraded to a handled state (and
     recovery is scheduled) so the console never shows an uncaught
     "TypeError: Failed to fetch". Genuine programming errors still
     surface normally.
     ------------------------------------------------------------ */
  if (typeof window !== 'undefined') {
    window.addEventListener('unhandledrejection', (event) => {
      const reason = event && event.reason;
      const message = String((reason && reason.message) || reason || '');
      const networkish = Boolean(reason) && (
        reason.name === 'FAEEApiError'
        || /failed to fetch|networkerror|load failed|err_connection|err_network|err_internet|aborted/i.test(message)
      );
      if (!networkish) return;
      if (event.preventDefault) event.preventDefault();
      basePromise = null;
      setOnlineState(false);
      startMonitor();
      /* handled quietly — no console noise while the backend restarts */
    });
  }

  /* ------------------------------------------------------------
     Non-blocking live-status chip
     Fixed bottom-left, pointer-events none, role="status". Used by
     the storefront pages only when the live catalog cannot be read
     and the 
     informational — never blocks scrolling, taps or checkout.
     ------------------------------------------------------------ */
  let liveNoticeEl = null;
  let liveNoticeTimer = null;

  function hideLiveNotice() {
    if (liveNoticeTimer) {
      clearTimeout(liveNoticeTimer);
      liveNoticeTimer = null;
    }
    if (liveNoticeEl) liveNoticeEl.hidden = true;
  }

  function liveNotice(message, options = {}) {
    if (typeof document === 'undefined') return null;
    if (!message) { hideLiveNotice(); return null; }
    if (!document.body) {
      document.addEventListener('DOMContentLoaded', () => liveNotice(message, options), { once: true });
      return null;
    }
    if (!liveNoticeEl) {
      liveNoticeEl = document.createElement('div');
      liveNoticeEl.id = 'faeeLiveNotice';
      liveNoticeEl.setAttribute('role', 'status');
      liveNoticeEl.setAttribute('aria-live', 'polite');
      liveNoticeEl.style.cssText = [
        'position:fixed', 'left:16px', 'bottom:16px', 'z-index:2147483000',
        'max-width:min(340px,calc(100vw - 32px))', 'padding:10px 14px',
        'border-radius:999px', 'background:rgba(36,6,10,.94)',
        'color:#f6e7c1', 'border:1px solid rgba(212,175,55,.6)',
        'font:600 11px/1.45 "Jost",system-ui,sans-serif',
        'letter-spacing:.08em', 'text-transform:uppercase',
        'box-shadow:0 10px 30px rgba(0,0,0,.35)',
        'pointer-events:none', 'text-align:center',
      ].join(';');
      document.body.appendChild(liveNoticeEl);
    }
    const sticky = Boolean(options && options.sticky);
    liveNoticeEl.textContent = String(message);
    liveNoticeEl.hidden = false;
    if (liveNoticeTimer) {
      clearTimeout(liveNoticeTimer);
      liveNoticeTimer = null;
    }
    if (!sticky) {
      liveNoticeTimer = setTimeout(() => {
        liveNoticeTimer = null;
        if (liveNoticeEl) liveNoticeEl.hidden = true;
      }, Number(options && options.durationMs) || 6500);
    }
    return liveNoticeEl;
  }

  const connectivity = {
    get state() { return onlineState; },      /* null · true · false */
    get online() { return onlineState === true; },
    get base() { return cfg.base; },
    check() { return checkConnection(); },
    onStatus(listener) {
      if (typeof listener !== 'function') return () => {};
      const handler = (event) => {
        try { listener(event.type === 'faee:api-online', event.detail); } catch { /* UI only */ }
      };
      window.addEventListener('faee:api-online', handler);
      window.addEventListener('faee:api-offline', handler);
      return () => {
        window.removeEventListener('faee:api-online', handler);
        window.removeEventListener('faee:api-offline', handler);
      };
    },
  };

  /* ------------------------------------------------------------
     Exposed facade
     ------------------------------------------------------------ */
  window.FAEE_API = {
    cfg,
    ApiError,
    ORDER_NUMBER_RE,
    api,
    placeOrder,
    bag,
    connectivity,
    liveNotice,
    hideLiveNotice,
    session: {
      getToken,
      getUser,
      isSignedIn,
      setSession,
      clearSession,
      logout: () => api.logout(),
      renderHeader,
      onChange(listener) {
        if (typeof listener !== 'function') return () => {};
        window.addEventListener('faee:session-change', listener);
        return () => window.removeEventListener('faee:session-change', listener);
      },
    },
  };

  purgeLegacyAuthCaches();
  bindGlobalHeaderActions();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', renderHeader);
  } else {
    renderHeader();
  }
})();
