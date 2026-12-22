/* ============================================================
   FAEE — Authentication Middleware
   Verifies HS256 JWTs issued by this API (authController), checks
   the profile's live token_version (so sign-out revokes every old
   token immediately), enriches req.user, and offers role-gating.

   Tokens for other purposes (alg confusion / cross-service
   escalation) cannot pass: the algorithm allowlist is explicit,
   the claims must match our shape, and Supabase/GoTrue tokens are
   structurally rejected.
   ============================================================ */

const jwt = require('jsonwebtoken');
const { admin } = require('../config/supabase');
const { env } = require('../config/env');
const { ApiError } = require('./errorHandler');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function decodeToken(token) {
  /* Explicit algorithm allowlist defeats "alg: none" / key-confusion attacks */
  const decoded = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] });
  if (typeof decoded !== 'object' || !decoded) {
    throw new Error('malformed_claims');
  }
  const tv = Number(decoded.tv);
  if (!decoded.id || !UUID_RE.test(String(decoded.id))
      || typeof decoded.email !== 'string' || !decoded.email
      || !('role' in decoded)
      || decoded.tv === undefined || decoded.tv === null
      || !Number.isInteger(tv) || tv < 0) {
    throw new Error('malformed_claims');
  }
  return { id: String(decoded.id), email: decoded.email, role: decoded.role, tv };
}

/* Load the live profile and confirm the token's tv matches the account's
   current credential generation. Returns the enriched user or throws. */
async function verifyActiveSession(claims) {
  const { data, error } = await admin
    .from('profiles')
    .select('id, email, full_name, role, token_version')
    .eq('id', claims.id)
    .maybeSingle();

  if (error) throw error;
  if (!data) throw ApiError.unauthorized('Session no longer exists — please sign in again');

  const liveVersion = Number(data.token_version) || 0;
  if (liveVersion !== claims.tv) {
    throw ApiError.unauthorized('Your session has ended — please sign in again');
  }
  if (String(data.email || '').toLowerCase() !== String(claims.email || '').toLowerCase()) {
    throw ApiError.unauthorized('Session token is not recognized');
  }

  return {
    id: data.id,
    email: data.email,
    full_name: data.full_name || null,
    role: data.role || 'customer',
    tokenVersion: liveVersion,
  };
}

function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const scheme = header.slice(0, 7);

  if (scheme.toLowerCase() !== 'bearer ' || header.length <= 7) {
    return next(ApiError.unauthorized('Authentication required — provide a Bearer token'));
  }

  const token = header.slice(7).trim();

  let claims;
  try {
    claims = decodeToken(token);
  } catch (err) {
    const isExpired = err && err.name === 'TokenExpiredError';
    return next(ApiError.unauthorized(
      isExpired ? 'Your session has expired — please sign in again' : 'Invalid session token',
    ));
  }

  verifyActiveSession(claims)
    .then((user) => {
      req.user = user;
      return next();
    })
    .catch((err) => {
      if (err instanceof ApiError) return next(err);
      return next(err); // db/network errors → sanitized 503 via errorHandler
    });
}

/** Anonymous-tolerant variant: attaches req.user when a VALID, active bearer
    token is present; silently continues as anonymous otherwise (expired,
    revoked or foreign tokens earn the public, limited view — nothing more). */
function optionalAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const scheme = header.slice(0, 7);

  if (scheme.toLowerCase() !== 'bearer ' || header.length <= 7) {
    return next();
  }

  let claims;
  try {
    claims = decodeToken(header.slice(7).trim());
  } catch {
    return next();
  }

  verifyActiveSession(claims)
    .then((user) => {
      req.user = user;
      return next();
    })
    .catch(() => next()); // any failure → anonymous public view
}

/** Factory: restrict a route to users holding a specific role. */
function requireRole(role) {
  return (req, res, next) => {
    if (!req.user) return next(ApiError.unauthorized('Authentication required'));
    if (req.user.role !== role) return next(ApiError.forbidden('You do not have access to this resource'));
    return next();
  };
}

module.exports = { requireAuth, optionalAuth, requireRole };
