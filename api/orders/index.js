/* ============================================================
   FAEE Orders API proxy (/api/orders)
   Forwards the signed-in customer's order history request to
   the real Express backend.
   ============================================================ */

const { proxyRequest } = require('../../lib/backendProxy');

module.exports = async (req, res) => {
  try {
    return await proxyRequest(req, res, {
      prefixes: ['/api/orders'],
      timeoutMs: 30000,
    });
  } catch (error) {
    if (!res.headersSent) res.setHeader('Cache-Control', 'no-store, max-age=0');
    return res.status(500).json({
      status: 'error',
      ok: false,
      code: 'orders_proxy_error',
      message: 'The orders API proxy failed. Please retry.',
    });
  }
};
