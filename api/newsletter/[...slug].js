/* ============================================================
   FAEE Newsletter API proxy (/api/newsletter/*)
   Forwards FAEE Circle subscriptions to the real Express
   backend. No subscribers are stored or simulated here.
   ============================================================ */

const { proxyRequest } = require('../../lib/backendProxy');

module.exports = async (req, res) => {
  try {
    return await proxyRequest(req, res, {
      prefixes: ['/api/newsletter'],
      timeoutMs: 30000,
    });
  } catch (error) {
    if (!res.headersSent) res.setHeader('Cache-Control', 'no-store, max-age=0');
    return res.status(500).json({
      status: 'error',
      ok: false,
      code: 'newsletter_proxy_error',
      message: 'The newsletter API proxy failed. Please retry.',
    });
  }
};
