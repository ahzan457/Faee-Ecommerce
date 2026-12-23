/* ============================================================
   FAEE API proxy — three-segment routes (/api/:service/:a/:b)
   e.g. /api/orders/track/:order_number,
   /api/admin/orders/:id/status, /api/admin/catalog/:id,
   /api/admin/catalog/backup, /api/admin/catalog/restore/:id
   ============================================================ */

const { createProxyHandler } = require('../../../lib/backendProxy');

module.exports = createProxyHandler({
  prefixes: ['/api'],
  timeoutMs: 60000,
  code: 'api_proxy_error',
  message: 'The FAEE API proxy failed. Please retry.',
});
