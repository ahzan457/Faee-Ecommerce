/* ============================================================
   FAEE API proxy — four-segment routes (/api/:service/:a/:b/:c)
   e.g. /api/admin/orders/:id/archive, /api/admin/orders/:id/eta,
   /api/admin/catalog/backup/export
   ============================================================ */

const { createProxyHandler } = require('../../../../lib/backendProxy');

module.exports = createProxyHandler({
  prefixes: ['/api'],
  timeoutMs: 60000,
  code: 'api_proxy_error',
  message: 'The FAEE API proxy failed. Please retry.',
});
