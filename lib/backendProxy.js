/* ============================================================
   FAEE — server-side backend proxy for Vercel API functions.
   Forwards requests to the real Express backend configured through
   environment variables (canonical production backend as fallback on
   deployed functions). It never fabricates data, tokens or sessions;
   when no backend resolves it answers 503 backend_not_configured.
   ============================================================ */

const BACKEND_ENV_KEYS = [
  'FAEE_BACKEND_URL',
  'FAEE_API_URL',
  'FAEE_BACKEND_ORIGIN',
  'BACKEND_URL',
  'API_BASE_URL',
  'FAEE_API_BASE',
];

const HOP_BY_HOP_HEADERS = new Set([
  'host', 'connection', 'content-length', 'transfer-encoding', 'accept-encoding',
  'keep-alive', 'upgrade', 'proxy-authorization', 'proxy-connection', 'te', 'trailer',
]);

const DEFAULT_PRODUCTION_BACKEND = 'https://faee-backend.vercel.app';

function resolveBackendBase() {
  for (const key of BACKEND_ENV_KEYS) {
    const raw = String(process.env[key] || '').trim();
    if (!raw) continue;
    try {
      const url = new URL(raw);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') continue;
      let pathname = url.pathname.replace(/\/+$/, '');
      if (pathname === '/api') pathname = '';
      return `${url.origin}${pathname}`.replace(/\/+$/, '');
    } catch { /* ignore malformed value and try next key */ }
  }
  /* Deployed storefront functions always have a canonical backend to reach,
     even if the explicit env variable is omitted or malformed. */
  if (process.env.VERCEL || process.env.VERCEL_ENV || process.env.NODE_ENV === 'production') {
    return DEFAULT_PRODUCTION_BACKEND;
  }
  return '';
}

function isMalformedJsonError(error) {
  if (!error) return false;
  const name = String(error.name || '');
  const type = String(error.type || '');
  const code = String(error.code || '').toLowerCase();
  const message = String(error.message || '').toLowerCase();
  if (name === 'SyntaxError' || type === 'entity.parse.failed' || code === 'malformed_json') return true;
  return message.includes('invalid json')
    || message.includes('unexpected token')
    || message.includes('unexpected end of json');
}

function sendJsonError(res, status, code, message) {
  return res.status(status).json({ status: 'error', ok: false, code, message });
}

function isAllowedCorsOrigin(origin) {
  if (!origin) return false;
  try {
    const url = new URL(origin);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    const host = url.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]') return true;
    return url.protocol === 'https:' && (host === 'faee.vercel.app' || host === 'www.faee.vercel.app');
  } catch {
    return false;
  }
}

function applyCors(req, res) {
  const origin = req && req.headers && req.headers.origin;
  if (!isAllowedCorsOrigin(origin)) return false;
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Max-Age', '600');
  return true;
}

const ROUTE_PARAM_KEYS = ['service', 'a', 'b', 'c', 'd', 'e'];

function decodePathSegment(value) {
  try { return decodeURIComponent(String(value || '')); } catch { return String(value || ''); }
}

/* Vercel appends dynamic route params (service, a, b, …) to req.url as
   query-string entries for depth-based proxy functions. Strip only that
   generated suffix so the real upstream path + query reach Express intact. */
function stripInjectedRouteParams(rawUrl) {
  const raw = String(rawUrl || '');
  const queryIndex = raw.indexOf('?');
  if (queryIndex === -1) return raw;

  const pathname = raw.slice(0, queryIndex);
  const segments = pathname.split('/').filter(Boolean);
  if (segments[0] !== 'api' || segments.length < 2) return raw;

  const depth = segments.length - 1;
  const keys = ROUTE_PARAM_KEYS.slice(0, depth);
  if (keys.length !== depth) return raw;

  const pairs = Array.from(new URLSearchParams(raw.slice(queryIndex + 1)).entries());
  let removed = 0;
  for (let i = depth - 1; i >= 0; i -= 1) {
    const last = pairs[pairs.length - 1];
    if (!last) break;
    if (last[0] !== keys[i] || last[1] !== decodePathSegment(segments[i + 1])) break;
    pairs.pop();
    removed += 1;
  }
  if (!removed) return raw;

  const query = new URLSearchParams();
  for (const [key, value] of pairs) query.append(key, value);
  const qs = query.toString();
  return qs ? `${pathname}?${qs}` : pathname;
}

function buildUpstreamPath(req, prefixes) {
  const rawUrl = stripInjectedRouteParams(String(req.url || '').split('#')[0]);
  for (const prefix of prefixes) {
    if (rawUrl === prefix || rawUrl.startsWith(`${prefix}/`) || rawUrl.startsWith(`${prefix}?`)) {
      return rawUrl;
    }
  }

  const prefix = prefixes[0];
  const params = new URLSearchParams();
  let slug = '';
  const query = req.query && typeof req.query === 'object' ? req.query : {};
  for (const [key, value] of Object.entries(query)) {
    if (key === 'slug') {
      slug = Array.isArray(value) ? value.join('/') : String(value || '');
      continue;
    }
    if (Array.isArray(value)) value.forEach((entry) => params.append(key, String(entry)));
    else if (value !== undefined && value !== null) params.append(key, String(value));
  }
  const qs = params.toString();
  const path = stripInjectedRouteParams(slug ? `${prefix}/${slug}` : prefix);
  return qs ? `${path}?${qs}` : path;
}

function buildForwardHeaders(req) {
  const headers = {};
  const source = req.headers && typeof req.headers === 'object' ? req.headers : {};
  for (const [rawName, rawValue] of Object.entries(source)) {
    const name = String(rawName || '').toLowerCase();
    if (!name || HOP_BY_HOP_HEADERS.has(name)) continue;
    if (name === 'origin' || name === 'referer') continue;
    if (rawValue === undefined || rawValue === null) continue;
    headers[name] = Array.isArray(rawValue) ? rawValue.join(', ') : String(rawValue);
  }
  return headers;
}

async function readRequestBody(req, headers) {
  const method = String(req.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD') return undefined;

  let body = req.body;
  if (body === undefined || body === null) body = req.rawBody;
  if ((body === undefined || body === null) && req && typeof req[Symbol.asyncIterator] === 'function' && !req.readableEnded) {
    const chunks = [];
    for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    if (chunks.length) body = Buffer.concat(chunks);
  }
  if (body === undefined || body === null) return undefined;
  if (typeof body === 'string' || Buffer.isBuffer(body) || body instanceof Uint8Array) return body;

  const contentType = String(headers['content-type'] || '').toLowerCase();
  if (contentType.startsWith('multipart/form-data')) {
    const failure = new Error('The multipart request body could not be forwarded to the backend.');
    failure.code = 'multipart_body_unavailable';
    throw failure;
  }
  if (!headers['content-type'] && !headers['Content-Type']) headers['content-type'] = 'application/json';
  return JSON.stringify(body);
}

async function proxyRequest(req, res, options = {}) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  applyCors(req, res);

  const prefixes = Array.isArray(options.prefixes) && options.prefixes.length
    ? options.prefixes
    : ['/api'];
  const timeoutMs = Number.isFinite(Number(options.timeoutMs)) && Number(options.timeoutMs) > 0
    ? Number(options.timeoutMs)
    : 60000;
  const method = String(req.method || 'GET').toUpperCase();

  if (method === 'OPTIONS') {
    return res.status(204).end();
  }

  const base = resolveBackendBase();
  if (!base) {
    return sendJsonError(
      res,
      503,
      'backend_not_configured',
      'The FAEE backend is not configured. Set FAEE_BACKEND_URL to enable live API requests.',
    );
  }

  const upstreamPath = buildUpstreamPath(req, prefixes);
  const headers = buildForwardHeaders(req);

  let body;
  try {
    body = await readRequestBody(req, headers);
  } catch (error) {
    if (isMalformedJsonError(error)) {
      return sendJsonError(
        res,
        400,
        'malformed_json',
        'Request body is not valid JSON.',
      );
    }
    return sendJsonError(
      res,
      error && error.code === 'multipart_body_unavailable' ? 400 : 502,
      (error && error.code) || 'request_body_unavailable',
      (error && error.message) || 'The request body could not be forwarded.',
    );
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let upstream;
  try {
    upstream = await fetch(`${base}${upstreamPath}`, {
      method,
      headers,
      body: method === 'GET' || method === 'HEAD' ? undefined : body,
      redirect: 'manual',
      signal: controller.signal,
    });
  } catch (error) {
    clearTimeout(timer);
    const aborted = Boolean(error && error.name === 'AbortError') || controller.signal.aborted;
    return sendJsonError(
      res,
      aborted ? 504 : 502,
      aborted ? 'backend_timeout' : 'backend_unreachable',
      aborted
        ? 'The FAEE backend took too long to respond. Please retry.'
        : 'The FAEE backend could not be reached. Please retry.',
    );
  }

  let text = '';
  try {
    text = await upstream.text();
  } catch (error) {
    clearTimeout(timer);
    const aborted = Boolean(error && error.name === 'AbortError') || controller.signal.aborted;
    return sendJsonError(
      res,
      aborted ? 504 : 502,
      aborted ? 'backend_timeout' : 'backend_response_failed',
      aborted
        ? 'The FAEE backend took too long to respond. Please retry.'
        : 'The FAEE backend response could not be read. Please retry.',
    );
  }
  clearTimeout(timer);

  let parsed;
  let isValidJson = false;
  if (text) {
    try {
      parsed = JSON.parse(text);
      isValidJson = true;
    } catch {
      isValidJson = false;
    }
  }

  const isStructuredJson = isValidJson && parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed);
  if (upstream.status >= 400 && !isStructuredJson) {
    return sendJsonError(
      res,
      upstream.status,
      upstream.status >= 500 ? 'backend_upstream_error' : 'backend_request_failed',
      upstream.status >= 500
        ? 'The FAEE backend returned an unexpected error. Please retry.'
        : 'The FAEE backend could not complete this request.',
    );
  }

  res.status(upstream.status);
  const contentType = upstream.headers.get('content-type');
  if (contentType) res.setHeader('Content-Type', contentType);
  const location = upstream.headers.get('location');
  if (location) res.setHeader('Location', location);
  const retryAfter = upstream.headers.get('retry-after');
  if (retryAfter) res.setHeader('Retry-After', retryAfter);
  const cookies = typeof upstream.headers.getSetCookie === 'function' ? upstream.headers.getSetCookie() : [];
  if (cookies.length) res.setHeader('Set-Cookie', cookies);

  if (upstream.status === 204 || upstream.status === 304 || !text) return res.end();
  if (isValidJson) return res.json(parsed);
  return res.send(text);
}

function createProxyHandler(options = {}) {
  const prefixes = Array.isArray(options.prefixes) && options.prefixes.length
    ? options.prefixes
    : ['/api'];
  const timeoutMs = Number.isFinite(Number(options.timeoutMs)) && Number(options.timeoutMs) > 0
    ? Number(options.timeoutMs)
    : 60000;
  const code = String(options.code || 'proxy_error');
  const message = String(options.message || 'The API proxy failed. Please retry.');

  const proxyHandler = async function proxyHandler(req, res) {
    try {
      return await proxyRequest(req, res, { prefixes, timeoutMs });
    } catch (error) {
      if (res.headersSent) {
        try { res.end(); } catch { /* already closed */ }
        return undefined;
      }
      try { res.setHeader('Cache-Control', 'no-store, max-age=0'); } catch { /* headers closed */ }
      return res.status(500).json({
        status: 'error',
        ok: false,
        code,
        message,
      });
    }
  };
  proxyHandler.config = { maxDuration: Math.ceil(timeoutMs / 1000) };
  return proxyHandler;
}

module.exports = {
  resolveBackendBase,
  proxyRequest,
  createProxyHandler,
  BACKEND_ENV_KEYS,
  DEFAULT_PRODUCTION_BACKEND,
};
