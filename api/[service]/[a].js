/* ============================================================
   FAEE API proxy — two-segment routes (/api/:service/:a)
   e.g. /api/auth/login, /api/orders/cod, /api/payments/config,
   /api/products/:id, /api/admin/orders, /api/admin/catalog
   ============================================================ */

const { createProxyHandler } = require('../../lib/backendProxy');

module.exports = createProxyHandler({
  prefixes: ['/api'],
  timeoutMs: 60000,
  code: 'api_proxy_error',
  message: 'The FAEE API proxy failed. Please retry.',
});
