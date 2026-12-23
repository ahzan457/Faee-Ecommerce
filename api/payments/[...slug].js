/* ============================================================
   FAEE Payments API proxy (/api/payments/*)
   Forwards real Stripe Checkout session creation, session
   status lookup and gateway capability checks to the Express
   backend. No payment state is simulated here.
   ============================================================ */

const { proxyRequest } = require('../../lib/backendProxy');

module.exports = async (req, res) => {
  try {
    return await proxyRequest(req, res, {
      prefixes: ['/api/payments'],
      timeoutMs: 60000,
    });
  } catch (error) {
    if (!res.headersSent) res.setHeader('Cache-Control', 'no-store, max-age=0');
    return res.status(500).json({
      status: 'error',
      ok: false,
      code: 'payments_proxy_error',
      message: 'The payments API proxy failed. Please retry.',
    });
  }
};
