/* ============================================================
   FAEE Admin API proxy (/api/admin/*)
   Forwards every admin request to the real Express backend. Login and
   every dashboard read require the real backend to answer; no bundled
   orders, customers or synthetic tokens exist here.
   ============================================================ */

const { proxyRequest } = require('../../lib/backendProxy');

module.exports = async (req, res) => {
  try {
    return await proxyRequest(req, res, {
      prefixes: ['/api/admin'],
      timeoutMs: 60000,
    });
  } catch (error) {
    if (!res.headersSent) res.setHeader('Cache-Control', 'no-store, max-age=0');
    return res.status(500).json({
      status: 'error',
      ok: false,
      code: 'admin_proxy_error',
      message: 'The admin API proxy failed. Please retry.',
    });
  }
};
