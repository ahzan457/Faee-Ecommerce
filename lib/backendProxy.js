/* ============================================================
   FAEE — server-side backend proxy for Vercel API functions.
   Forwards requests to the real Express backend configured through
   environment variables. It never fabricates data, tokens or sessions;
   when no backend is configured it answers 503 backend_not_configured.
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
  return '';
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

function buildUpstreamPath(req, prefixes) {
  const rawUrl = String(req.url || '').split('#')[0];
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
  const path = slug ? `${prefix}/${slug}` : prefix;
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
  } catch {
    clearTimeout(timer);
    return sendJsonError(res, 502, 'backend_response_failed', 'The FAEE backend response could not be read. Please retry.');
  }
  clearTimeout(timer);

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
  try {
    return res.json(JSON.parse(text));
  } catch {
    return res.send(text);
  }
}

module.exports = { resolveBackendBase, proxyRequest, BACKEND_ENV_KEYS };
