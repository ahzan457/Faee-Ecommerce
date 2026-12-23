/* ============================================================
   FAEE Auth API proxy (/api/auth/*)
   Forwards customer/admin auth requests (including Sign Out token
   revocation) to the real Express backend. No tokens or sessions are
   fabricated here.
   ============================================================ */

const { proxyRequest } = require('../../lib/backendProxy');

module.exports = async (req, res) => {
  try {
    return await proxyRequest(req, res, {
      prefixes: ['/api/auth'],
      timeoutMs: 30000,
    });
  } catch (error) {
    if (!res.headersSent) res.setHeader('Cache-Control', 'no-store, max-age=0');
    return res.status(500).json({
      status: 'error',
      ok: false,
      code: 'auth_proxy_error',
      message: 'The auth API proxy failed. Please retry.',
    });
  }
};
