/* ============================================================
   FAEE API proxy — six-segment routes (/api/:service/:a/:b/:c/:d/:e)
   e.g. /api/admin/catalog/backup/storage/:id/restore
   ============================================================ */

const { createProxyHandler } = require('../../../../../../lib/backendProxy');

module.exports = createProxyHandler({
  prefixes: ['/api'],
  timeoutMs: 60000,
  code: 'api_proxy_error',
  message: 'The FAEE API proxy failed. Please retry.',
});
