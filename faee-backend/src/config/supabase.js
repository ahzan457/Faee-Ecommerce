/* ============================================================
   FAEE — Supabase Clients (no placeholders, no silent fallback)

   Requires ./env.js to have validated credentials first.
   When Supabase is intentionally degraded (development environment
   with missing/partial credentials), a safe stub client answers every
   query with a structured "database_not_configured" error instead of
   letting the process crash at boot. Express turns that into a clean
   503 JSON response while the static storefront and /api/health keep
   working.
   ============================================================ */

const { createClient } = require('@supabase/supabase-js');
const { env, isProduction } = require('./env');

function disabledClient(capability) {
  const errorPayload = {
    data: null,
    error: {
      message: 'Database is not configured on this server',
      code: 'db_not_configured',
      details: null,
      hint: capability,
    },
    count: null,
    status: 503,
    statusText: 'Service Unavailable',
  };

  /* Any chain of query-builder calls (from().select().eq()…) resolves to the
     same safe error payload; awaiting a builder works because `then` is the
     method JS looks up. */
  const makeBuilder = () => {
    const builder = new Proxy(function builderFn() {}, {
      get(_target, prop) {
        if (prop === 'then') {
          return (resolve) => Promise.resolve(resolve(errorPayload));
        }
        if (prop === 'catch' || prop === 'finally') return () => builder;
        return () => builder;
      },
      apply() { return builder; },
    });
    return builder;
  };

  return {
    from() { return makeBuilder(); },
    rpc() { return makeBuilder(); },
    auth: {
      getUser: async () => ({ data: { user: null }, error: errorPayload.error }),
    },
  };
}

const commonOptions = {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  global: { headers: { 'x-faee-client': 'faee-backend/2.0' } },
};

let admin;
let anon;

if (env.SUPABASE_ENABLED) {
  admin = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    ...commonOptions,
    ...(isProduction ? {} : { global: { ...commonOptions.global, log: { level: 'warn' } } }),
  });
  anon = createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, commonOptions);
} else {
  admin = disabledClient('admin');
  anon = disabledClient('anon');
}

module.exports = { admin, anon };
