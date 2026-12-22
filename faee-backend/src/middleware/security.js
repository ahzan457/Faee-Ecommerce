/* ============================================================
   FAEE — Security & Platform Hardening
   - apiSecurityHeaders : strict response headers on every reply
   - corsRestrict       : origin allowlist (env: CORS_ORIGINS)

   Development additionally accepts any loopback origin on ANY
   port. That single rule removes the classic "served on :5500,
   API on :3001/:3002" origin mismatch without weakening the
   production allowlist, which stays strict.
   ============================================================ */

const { ApiError } = require('./errorHandler');
const { env, isProduction } = require('../config/env');

function apiSecurityHeaders(req, res, next) {
  res.removeHeader('X-Powered-By');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
  if (isProduction) {
    /* HTTPS-only policy in production; disabled in dev (http://localhost) */
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
}

const LOOPBACK_V4 = /^127(?:\.\d{1,3}){3}$/;
const LOCAL_HOSTNAMES = new Set(['localhost', '::1', '[::1]', '0.0.0.0']);

/** True for http(s)://localhost[:port], http://127.0.0.1[:port], [::1]… */
function isLoopbackOrigin(origin) {
  if (!origin) return false;
  try {
    const url = new URL(origin);
    if (!/^https?:$/.test(url.protocol)) return false;
    const host = url.hostname.toLowerCase();
    return LOCAL_HOSTNAMES.has(host) || LOOPBACK_V4.test(host);
  } catch {
    return false;
  }
}

function corsRestrict(req, res, next) {
  const origin = req.headers.origin;
  const isNull = origin === 'null' && !isProduction;     // VS Live Server / file:// in dev only
  const allowlisted = env.CORS_ORIGINS.includes(origin);
  const localDev = !isProduction && isLoopbackOrigin(origin);
  const allowed = !origin || allowlisted || localDev || isNull;

  if (allowed) {
    if (origin) {
      /* Echo the exact caller (including the literal "null" origin used by
         file:// and sandboxed frames in development). */
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Vary', 'Origin');
    } else {
      /* No Origin header: not a browser CORS request. A wildcard keeps
         non-browser probes (curl, monitors) working. */
      res.setHeader('Access-Control-Allow-Origin', '*');
    }
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Max-Age', '600');
    /* Chrome Private Network Access: lets a loopback page call this API
       without a failed preflight on recent Chromium builds. */
    if (req.headers['access-control-request-private-network'] === 'true') {
      res.setHeader('Access-Control-Allow-Private-Network', 'true');
    }
    if (req.method === 'OPTIONS') return res.status(204).end();
    return next();
  }
  return next(ApiError.forbidden('Origin is not allowed to call this API'));
}

module.exports = { apiSecurityHeaders, corsRestrict, isLoopbackOrigin };
