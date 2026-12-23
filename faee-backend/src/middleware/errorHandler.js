/* ============================================================
   FAEE — Error Architecture
   - ApiError            : operational, client-visible errors
   - asyncWrap           : routes never lose rejections
   - notFoundHandler     : 404 for unknown routes
   - errorHandler        : logs internals, returns sanitized JSON,
                           maps Supabase/Postgres codes to HTTP
   ============================================================ */

const { env, isProduction } = require('../config/env');

class ApiError extends Error {
  constructor(statusCode, message, code = 'request_error') {
    super(message);
    this.name = 'ApiError';
    this.statusCode = statusCode;
    this.code = code;
    this.isOperational = true;
    Error.captureStackTrace(this, this.constructor);
  }

  static badRequest(message, code = 'bad_request') { return new ApiError(400, message, code); }
  static unauthorized(message = 'Unauthorized') { return new ApiError(401, message, 'unauthorized'); }
  static forbidden(message = 'Forbidden') { return new ApiError(403, message, 'forbidden'); }
  static notFound(message = 'Resource not found', code = 'not_found') { return new ApiError(404, message, code); }
  static conflict(message, code = 'conflict') { return new ApiError(409, message, code); }
  static unprocessable(message, code = 'validation_failed') { return new ApiError(422, message, code); }
  static tooManyRequests(message = 'Too many requests — slow down') { return new ApiError(429, message, 'rate_limited'); }
}

/* Wrap async controllers so rejections land in error middleware */
const asyncWrap = (fn) => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

/* Map Supabase / Postgres error codes onto precise HTTP responses */
function mapDatabaseError(err) {
  if (!err) return null;
  const pgCode = err.code || '';           // Postgres error code
  const pgDetail = String(err.message || err || '');

  if (pgCode === 'db_not_configured' || pgCode === 'supabase_not_configured') {
    return new ApiError(
      503,
      'The store database is temporarily unavailable. Please try again in a moment.',
      'service_unavailable',
    );
  }

  /* Schema drift / pending migration: never leak a generic 500 to checkout
     or admin writes. The server log carries the exact Postgres detail. */
  if (['42883', '42P01', '42703', 'PGRST202', 'PGRST205'].includes(pgCode)) {
    console.error(`⌘ Database schema mismatch [${pgCode}]: ${pgDetail}`);
    return new ApiError(
      503,
      'The store database schema is not ready — please try it again in a moment.',
      'database_schema_mismatch',
    );
  }

  switch (pgCode) {
    case '23505':                          // unique_violation
      return ApiError.conflict('That record already exists', 'duplicate_record');
    case '23503':                          // foreign_key_violation
      return ApiError.conflict('The referenced record does not exist', 'invalid_reference');
    case '23514':                          // check_violation
      return ApiError.badRequest('One of the values failed a database constraint', 'constraint_violation');
    case '22P02':                          // invalid_text_representation (bad uuid)
      return ApiError.badRequest('Identifiers must be valid UUIDs', 'invalid_identifier');
    case '42501':                          // insufficient_privilege / RLS denial
      console.error('⌘ RLS denial reached the API — verify the service_role key is in use.', pgDetail);
      return new ApiError(500, 'Internal server error', 'db_policy');
    default:
      break;
  }
  if (pgDetail.includes('PGRST204')) return ApiError.badRequest('Request payload is not recognized by the database', 'schema_mismatch');
  if (pgDetail.includes('PGRST116')) return ApiError.notFound('Record not found', 'record_missing');
  return null; // unexpected — handled generically below
}

function notFoundHandler(req, res) {
  res.status(404).json({
    ok: false,
    success: false,
    status: 'error',
    code: 'route_not_found',
    message: `No route matches ${req.method} ${req.originalUrl}`,
  });
}

/* eslint-disable no-unused-vars */
function errorHandler(err, req, res, next) {
  /* Once a response has started streaming, Express must close the socket. */
  if (res.headersSent) {
    if (typeof next === 'function') return next(err);
    try { res.end(); } catch { /* already closed */ }
    return undefined;
  }

  /*---- 0. Bad URL encoding / malformed request syntax ----*/
  if (err instanceof URIError || err.type === 'charset.unsupported' || err.type === 'encoding.unsupported') {
    return res.status(400).json({
      success: false,
      status: 'error',
      code: 'bad_request',
      message: 'The request could not be understood',
    });
  }
  if (err && (err.status === 400 || err.statusCode === 400) && !(err instanceof ApiError)) {
    return res.status(400).json({
      success: false,
      status: 'error',
      code: err.code || 'bad_request',
      message: 'The request could not be understood',
    });
  }

  /*---- 1. Operational errors → respond exactly as designed ----*/
  if (err instanceof ApiError) {
    if (err.statusCode >= 500) {
      console.error(`⌘ Operational ${err.statusCode} [${err.code}]: ${err.message}`);
    }
    return res.status(err.statusCode).json({
      ok: false,
      success: false,
    status: 'error',
      code: err.code,
      message: err.message,
      ...(err.errors ? { errors: err.errors } : {}),
    });
  }

  /*---- 2. JSON body parser failures ----*/
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ success: false,
    status: 'error', code: 'malformed_json', message: 'Request body is not valid JSON' });
  }
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({ success: false,
    status: 'error', code: 'payload_too_large', message: 'Request body exceeds the allowed size' });
  }

  /*---- 3. Known database violations ----*/
  const mapped = mapDatabaseError(err);
  if (mapped) return res.status(mapped.statusCode).json({ success: false,
    status: 'error', code: mapped.code, message: mapped.message });

  /*---- 4. Network / upstream fetch failures (e.g. Supabase unreachable) ----*/
  const msg = String((err && err.message) || '');
  const causeCode = String((err && err.cause && err.cause.code) || (err && err.code) || '').toUpperCase();
  const isFetchFailed = /fetch failed/i.test(msg);
  const isNetworkCode = ['ENOTFOUND', 'ECONNREFUSED', 'ETIMEDOUT', 'EAI_AGAIN', 'ECONNRESET', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET'].includes(causeCode);
  if (isFetchFailed || isNetworkCode) {
    console.error(`Upstream network failure: ${msg}${causeCode ? ` [${causeCode}]` : ''}`);
    return res.status(503).json({
      success: false,
    status: 'error',
      code: 'service_unavailable',
      message: 'A required service is temporarily unavailable. Please try again in a moment.',
    });
  }

  /*---- 5. Unknown -- log the full chain server-side ----*/
  console.error(`Unhandled internal error: ${err.name || 'Error'} - ${msg || String(err)}`);
  /* supabase-js network failures have no stack -- serialise the cause chain */
  console.error((err && err.stack) || (err && typeof err.cause !== 'undefined' ? String(err.cause) : ''));

  const safeDevMessage = /fetch failed/i.test(msg)
    ? 'A required service is temporarily unavailable. Please try again in a moment.'
    : (msg || 'Unexpected error');
  return res.status(500).json({
    success: false,
    status: 'error',
    code: 'internal_error',
    /* Never leak internals to clients -- full detail stays in the logs */
    message: isProduction ? 'Internal server error' : `Internal server error: ${safeDevMessage}`,
  });
}

/* Process-level guards live in middleware/processGuards.js and are installed
   once, before any application module. Keeping a second uncaughtException
   handler here would exit the process after the guard deliberately kept it
   alive — so this module stays purely request-scoped. */

module.exports = { ApiError, asyncWrap, notFoundHandler, errorHandler, mapDatabaseError };
