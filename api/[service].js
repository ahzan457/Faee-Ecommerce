/* ============================================================
   FAEE API proxy — single-segment routes (/api/:service)
   e.g. /api/products, /api/catalog, /api/orders, /api/cart, /api/try-on
   Vercel Hobby allows at most 12 Serverless Functions, so every
   path depth shares one depth-specific proxy instead of adding a
   function per endpoint. All requests still go to the real Express
   backend through lib/backendProxy.js; nothing is fabricated here.
   ============================================================ */

const { createProxyHandler } = require('../lib/backendProxy');

module.exports = createProxyHandler({
  prefixes: ['/api'],
  timeoutMs: 60000,
  code: 'api_proxy_error',
  message: 'The FAEE API proxy failed. Please retry.',
});
