/* ============================================================
   FAEE API proxy — five-segment routes (/api/:service/:a/:b/:c/:d)
   e.g. /api/admin/catalog/backup/storage/:id
   ============================================================ */

const { createProxyHandler } = require('../../../../../lib/backendProxy');

module.exports = createProxyHandler({
  prefixes: ['/api'],
  timeoutMs: 60000,
  code: 'api_proxy_error',
  message: 'The FAEE API proxy failed. Please retry.',
});
