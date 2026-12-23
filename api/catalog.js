/* ============================================================
   FAEE Public Catalog API proxy (/api/catalog)
   Forwards to the real Express backend. No hardcoded products.
   ============================================================ */

const { proxyRequest } = require('../lib/backendProxy');

module.exports = async (req, res) => {
  try {
    return await proxyRequest(req, res, {
      prefixes: ['/api/catalog'],
      timeoutMs: 20000,
    });
  } catch (error) {
    if (!res.headersSent) res.setHeader('Cache-Control', 'no-store, max-age=0');
    return res.status(500).json({
      status: 'error',
      ok: false,
      code: 'catalog_proxy_error',
      message: 'The catalog API proxy failed. Please retry.',
    });
  }
};
