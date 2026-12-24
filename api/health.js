/* ============================================================
   FAEE Health probe proxy (/api/health)
   Reports the real Express backend's health when configured; never
   claims the service is live while no backend is reachable.
   ============================================================ */

const { resolveBackendBase, proxyRequest } = require('../lib/backendProxy');

async function healthHandler(req, res) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  if (!resolveBackendBase()) {
    return res.status(503).json({
      ok: false,
      success: false,
      live: false,
      status: 'error',
      code: 'backend_not_configured',
      service: 'FAEE Luxury E-commerce API',
      environment: 'vercel',
      backendConfigured: false,
      message: 'The FAEE backend is not configured. Set FAEE_BACKEND_URL to enable live API requests.',
    });
  }
  try {
    return await proxyRequest(req, res, {
      prefixes: ['/api/health'],
      timeoutMs: 30000,
    });
  } catch (error) {
    if (res.headersSent) return res.end();
    res.setHeader('Cache-Control', 'no-store, max-age=0');
    return res.status(502).json({
      ok: false,
      success: false,
      live: false,
      status: 'error',
      code: 'health_proxy_error',
      service: 'FAEE Luxury E-commerce API',
      message: 'The health check proxy failed. Please retry.',
    });
  }
}

module.exports = healthHandler;
module.exports.config = { maxDuration: 30 };
