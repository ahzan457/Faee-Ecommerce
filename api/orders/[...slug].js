/* ============================================================
   FAEE Orders API proxy (/api/orders/*)
   Forwards Cash on Delivery placement, tracking, order history
   and order detail requests to the real Express backend. No
   orders are fabricated or cached here.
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
