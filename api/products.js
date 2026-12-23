/* ============================================================
   FAEE Products API proxy (/api/products)
   Forwards to the real Express backend. No hardcoded products.
   ============================================================ */

const { proxyRequest } = require('../lib/backendProxy');

module.exports = async (req, res) => {
  try {
    return await proxyRequest(req, res, {
      prefixes: ['/api/products'],
      timeoutMs: 20000,
    });
  } catch (error) {
    if (!res.headersSent) res.setHeader('Cache-Control', 'no-store, max-age=0');
    return res.status(500).json({
      status: 'error',
      ok: false,
      code: 'products_proxy_error',
      message: 'The products API proxy failed. Please retry.',
    });
  }
};
