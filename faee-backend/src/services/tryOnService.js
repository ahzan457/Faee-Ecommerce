/* ============================================================
   FAEE — Virtual Try-On Service (FASHN AI · fal.ai)
   ------------------------------------------------------------
   Server-side only. Provider API keys never leave this process,
   are never logged and are never echoed to clients.

   Providers:
   · FASHN AI   POST https://api.fashn.ai/v1/run   → poll GET /v1/status/:id
   · fal.ai     POST <FAL_ENDPOINT>               → poll <endpoint>/requests/:id

   TRYON_PROVIDER=off (default) disables the feature gracefully:
   the API answers 503 with a clear configuration message instead
   of failing silently.

   Image inputs accepted: base64 data URI · absolute URL ·
   local/relative project path for garment catalogue photos
   (/images/..., ./Products/... — resolved on the server so
   relative FAEE dress images work reliably).
   ============================================================ */

const fs = require('fs');
const path = require('path');

const PROJECT_ROOT = path.join(__dirname, '..', '..', '..'); /* Ecommerce repo root */


const DATA_URI_RE = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/i;
const ABSOLUTE_URL_RE = /^https?:\/\/[^\s]+$/i;
const { ApiError } = require('../middleware/errorHandler');

const EXT_MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };
const ALLOWED_MIME = ['image/jpeg', 'image/png', 'image/webp'];

const MAX_IMAGE_MB = 8;
const MAX_IMAGE_BYTES = MAX_IMAGE_MB * 1024 * 1024;

/* Category values the virtual try-on providers understand. */
const TRYON_CATEGORIES = ['tops', 'one-pieces', 'bottoms'];

class TryOnError extends ApiError {
  constructor(statusCode, code, message) {
    super(statusCode, message, code);
    this.name = 'TryOnError';
    Error.captureStackTrace(this, this.constructor);
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function tryOnConfig() {
  const rawProvider = String(process.env.TRYON_PROVIDER || 'off').toLowerCase().trim();
  const provider = ['off', 'fashn', 'fal'].includes(rawProvider) ? rawProvider : 'off';
  return {
    provider,
    fashnKey: String(process.env.FASHN_API_KEY || ''),
    falKey: String(process.env.FAL_KEY || ''),
    fashnApiBase: String(process.env.FASHN_API_BASE || 'https://api.fashn.ai/v1'),
    falEndpoint: String(process.env.FAL_ENDPOINT || 'https://fal.run/fal-ai/virtual-try-on/try-on-diffusion'),
    timeoutMs: Number.parseInt(process.env.TRYON_TIMEOUT_MS, 10) || 180000,
    pollIntervalMs: Number.parseInt(process.env.TRYON_POLL_INTERVAL_MS, 10) || 3000,
    maxAttempts: Number.parseInt(process.env.TRYON_MAX_POLL_ATTEMPTS, 10) || 60,
  };
}

/* Public config status — safe to expose, no secrets. */
function isConfigured() {
  const cfg = tryOnConfig();
  if (cfg.provider === 'fashn') return Boolean(cfg.fashnKey);
  if (cfg.provider === 'fal') return Boolean(cfg.falKey);
  return false;
}

/* ----------------------------------------------------------------
   Image input normalisation
   data:image/jpeg;base64,…   → passed straight to the provider
   https://…                  → provider fetches it directly
   /images/… | ./… | …        → resolved inside the project root,
                                read, validated and base64-encoded
   ---------------------------------------------------------------- */
function normaliseImage(input, { allowLocalPath = false } = {}) {
  if (typeof input !== 'string' || input.trim() === '') {
    throw new TryOnError(
      400,
      'invalid_image',
      'Image must be a base64 data URI, a URL, or (garment only) a local project path.',
    );
  }
  const value = input.trim();

  /* 1 · base64 data URI */
  const dataMatch = value.match(DATA_URI_RE);
  if (dataMatch) {
    const mime = `image/${dataMatch[1]}`;
    const base64 = dataMatch[2];
    const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
    const byteLen = Math.floor((base64.length * 3) / 4) - padding;
    if (byteLen > MAX_IMAGE_BYTES) {
      throw new TryOnError(413, 'image_too_large', `Image exceeds ${MAX_IMAGE_MB} MB.`);
    }
    return { kind: 'data', dataUri: value, mime, sizeBytes: byteLen };
  }

  /* 2 · absolute URL the provider can fetch directly */
  if (ABSOLUTE_URL_RE.test(value)) {
    return { kind: 'url', url: value };
  }

  /* 3 · local / relative path inside the FAEE project (garment photos) */
  if (allowLocalPath) {
    const resolved = resolveProjectPath(value);
    if (!resolved) {
      throw new TryOnError(400, 'invalid_image', `Local image path not found or outside the project: ${value}`);
    }
    let stat;
    try { stat = fs.statSync(resolved.path); }
    catch (err) { throw new TryOnError(400, 'invalid_image', `Local image path not found: ${value}`); }
    if (!stat.isFile()) {
      throw new TryOnError(400, 'invalid_image', 'Local image path is not a file.');
    }
    if (stat.size > MAX_IMAGE_BYTES) {
      throw new TryOnError(413, 'image_too_large', `Image exceeds ${MAX_IMAGE_MB} MB.`);
    }
    const ext = path.extname(resolved.path).toLowerCase();
    const mime = EXT_MIME[ext];
    if (!mime || !ALLOWED_MIME.includes(mime)) {
      throw new TryOnError(400, 'invalid_image', `Unsupported image type "${ext || 'none'}". Use JPEG, PNG or WEBP.`);
    }
    const buffer = fs.readFileSync(resolved.path);
    return {
      kind: 'data',
      dataUri: `data:${mime};base64,${buffer.toString('base64')}`,
      mime,
      sizeBytes: buffer.length,
      localPath: resolved.display,
    };
  }

  throw new TryOnError(
    400,
    'invalid_image',
    'Unsupported image input — use a base64 data URI, a URL, or a local project path (garment images only).',
  );
}

/* Resolve a relative project path, never allowing escape of the root. */
function resolveProjectPath(raw) {
  const cleaned = String(raw).trim().replace(/\\/g, '/');
  const withoutLead = cleaned.replace(/^\/+/, '');   /* /images/x.jpg → images/x.jpg */
  const resolved = path.resolve(PROJECT_ROOT, withoutLead);
  const root = PROJECT_ROOT.endsWith(path.sep) ? PROJECT_ROOT : PROJECT_ROOT + path.sep;
  if (resolved !== PROJECT_ROOT && !resolved.startsWith(root)) return null; /* block ../ escapes */
  return { path: resolved, display: withoutLead };
}

/* ----------------------------------------------------------------
   HTTP helpers (native Node 18+/22 fetch — no node-fetch needed)
   ---------------------------------------------------------------- */
function providerHeaders(provider, key) {
  const headers = { 'Content-Type': 'application/json' };
  headers[provider === 'fashn' ? 'Authorization' : 'authorization'] =
    provider === 'fashn' ? `Bearer ${key}` : `Key ${key}`;
  return headers;
}

async function fetchJson(url, { method = 'POST', headers = {}, body, signal }) {
  const init = { method, headers, signal };
  if (body !== undefined) init.body = JSON.stringify(body);
  let res;
  try {
    res = await fetch(url, init);
  } catch (err) {
    throw new TryOnError(503, 'tryon_network_error', 'Unable to reach the virtual try-on provider right now. Please retry.');
  }
  let payload = null;
  try { payload = await res.json(); } catch { /* non-JSON body */ }
  return { res, payload };
}

function providerError(res, payload, providerName) {
  const msg = (payload && (payload.error || payload.message || payload.detail)) || String(res.status);
  if (res.status === 401 || res.status === 403) {
    return new TryOnError(502, 'tryon_provider_error', `${providerName}: invalid or missing API key.`);
  }
  if (res.status === 429) {
    return new TryOnError(429, 'tryon_rate_limited', `${providerName}: rate limit reached — please retry shortly.`);
  }
  if (res.status === 413) {
    return new TryOnError(413, 'image_too_large', `${providerName}: image too large.`);
  }
  return new TryOnError(502, 'tryon_provider_error', `${providerName} request failed (${res.status}).`);
}

/* ----------------------------------------------------------------
   FASHN AI — https://fashn.ai
   POST /v1/run  → { id }  |  GET /v1/status/:id → { status, output: { image_url } }
   ---------------------------------------------------------------- */
async function runFashn(params, cfg, signal) {
  const body = { model_image: params.modelImage, garment_image: params.garmentImage };
  if (params.category) body.category = params.category;
  if (params.garmentName) body.garment_name = params.garmentName;

  const { res, payload } = await fetchJson(`${cfg.fashnApiBase}/run`, {
    method: 'POST', headers: providerHeaders('fashn', cfg.fashnKey), body, signal,
  });

  if (!res.ok) throw providerError(res, payload, 'FASHN AI');

  const runId = payload && (payload.id || payload.run_id);
  if (!runId) throw new TryOnError(502, 'tryon_provider_error', 'FASHN AI: no run id returned.');

  const statusUrl = `${cfg.fashnApiBase}/status/${encodeURIComponent(String(runId))}`;
  let attempts = 0;
  const deadline = Date.now() + cfg.timeoutMs;

  for (;;) {
    if (Date.now() >= deadline || attempts >= cfg.maxAttempts) {
      throw new TryOnError(504, 'tryon_timeout', 'The virtual try-on provider is taking too long — please retry.');
    }
    attempts += 1;
    await sleep(cfg.pollIntervalMs);
    if (signal.aborted) throw new TryOnError(504, 'tryon_timeout', 'The try-on request was cancelled.');

    const { res: sRes, payload: sPayload } = await fetchJson(statusUrl, {
      method: 'GET', headers: { Authorization: `Bearer ${cfg.fashnKey}` }, signal,
    });
    if (!sRes.ok) throw providerError(sRes, sPayload, 'FASHN AI');

    const status = String((sPayload && sPayload.status) || '').toLowerCase();
    if (status === 'completed') {
      const output = sPayload && (sPayload.output || sPayload.output_image || sPayload.result || sPayload);
      const first = Array.isArray(output) ? output[0] : output;
      const imageUrl = output && (output.image_url || output.imageUrl || (first && first.image_url) || first);
      if (!imageUrl) throw new TryOnError(502, 'tryon_provider_error', 'FASHN AI completed but returned no image.');
      return { image_url: String(imageUrl), provider: 'fashn' };
    }
    if (status === 'failed' || status === 'error' || status === 'rejected') {
      const msg = (sPayload && (sPayload.error || sPayload.message || sPayload.reason)) || 'provider reported failure';
      throw new TryOnError(502, 'tryon_provider_error', `FASHN AI try-on failed: ${msg}.`);
    }
    /* pending / processing → keep polling */
  }
}

/* ----------------------------------------------------------------
   fal.ai — https://fal.ai
   POST <endpoint> → inline result or { request_id }
   GET  <endpoint>/requests/:id → { status, data: { image: { url } } }
   ---------------------------------------------------------------- */
async function runFal(params, cfg, signal) {
  const body = { image: params.modelImage, garment_image: params.garmentImage };
  if (params.category) body.category = params.category;
  if (params.garmentName) body.garment_name = params.garmentName;

  const { res, payload } = await fetchJson(cfg.falEndpoint, {
    method: 'POST', headers: providerHeaders('fal', cfg.falKey), body, signal,
  });

  if (!res.ok) throw providerError(res, payload, 'fal.ai');

  const data = payload && payload.data;
  const inlineUrl = data && (data.image?.url || data.image_url || data.output?.image?.url || data.output?.image_url);
  if (inlineUrl) return { image_url: String(inlineUrl), provider: 'fal' };

  const requestId = payload && (payload.request_id || payload.id);
  if (!requestId) throw new TryOnError(502, 'tryon_provider_error', 'fal.ai: no request id returned.');

  const statusUrl = `${cfg.falEndpoint.replace(/\/$/, '')}/requests/${encodeURIComponent(String(requestId))}`;
  let attempts = 0;
  const deadline = Date.now() + cfg.timeoutMs;

  for (;;) {
    if (Date.now() >= deadline || attempts >= cfg.maxAttempts) {
      throw new TryOnError(504, 'tryon_timeout', 'The virtual try-on provider is taking too long — please retry.');
    }
    attempts += 1;
    await sleep(cfg.pollIntervalMs);
    if (signal.aborted) throw new TryOnError(504, 'tryon_timeout', 'The try-on request was cancelled.');

    const { res: sRes, payload: sPayload } = await fetchJson(statusUrl, {
      method: 'GET', headers: { Authorization: `Key ${cfg.falKey}` }, signal,
    });
    if (!sRes.ok) throw providerError(sRes, sPayload, 'fal.ai');

    const sData = sPayload && sPayload.data;
    const status = String((sPayload && sPayload.status) || (sData && sData.status) || '').toLowerCase();
    if (status === 'completed') {
      const imageUrl = sData && (sData.image?.url || sData.image_url || sData.output?.image?.url || sData.output?.image_url);
      if (!imageUrl) throw new TryOnError(502, 'tryon_provider_error', 'fal.ai completed but returned no image.');
      return { image_url: String(imageUrl), provider: 'fal' };
    }
    if (status === 'failed' || status === 'error') {
      const msg = (sPayload && (sPayload.error || sPayload.message)) || 'provider reported failure';
      throw new TryOnError(502, 'tryon_provider_error', `fal.ai try-on failed: ${msg}.`);
    }
  }
}

/* ----------------------------------------------------------------
   Entry point — validates, normalises, runs the provider, polls
   until a final output image URL is ready (or fails diagnostically).
   ---------------------------------------------------------------- */
async function runTryOn(params) {
  const cfg = tryOnConfig();
  if (!isConfigured()) {
    return {
      configured: false,
      provider: cfg.provider,
      message: `Virtual try-on is not configured (TRYON_PROVIDER="${cfg.provider}"). ` +
        `Set TRYON_PROVIDER to fashn or fal with the matching API key in faee-backend/.env.`,
    };
  }

  const modelImage = params.user_image || params.model_image;
  const garmentImage = params.garment_image || params.garment_url;
  if (!modelImage) throw new TryOnError(400, 'missing_user_image', 'user_image (or model_image) is required.');
  if (!garmentImage) throw new TryOnError(400, 'missing_garment_image', 'garment_image (or garment_url) is required.');

  const category = params.category ? String(params.category).trim().toLowerCase() : undefined;
  if (category && !TRYON_CATEGORIES.includes(category)) {
    throw new TryOnError(400, 'invalid_category', `category must be one of: ${TRYON_CATEGORIES.join(', ')}.`);
  }
  const garmentName = params.garment_name ? String(params.garment_name).slice(0, 100) : undefined;
  const garmentType = params.garment_type ? String(params.garment_type).slice(0, 100) : undefined;

  /* user photos arrive as uploads → data URI or URL only (no local paths) */
  const model = normaliseImage(modelImage, { allowLocalPath: false });
  /* garment catalogue photos may be relative project paths → resolved here */
  const garment = normaliseImage(garmentImage, { allowLocalPath: true });

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), cfg.timeoutMs);
  try {
    const result = cfg.provider === 'fashn'
      ? await runFashn({ modelImage: model.dataUri, garmentImage: garment.dataUri, category, garmentName }, cfg, controller.signal)
      : await runFal({ modelImage: model.dataUri, garmentImage: garment.dataUri, category, garmentName }, cfg, controller.signal);
    return {
      configured: true,
      provider: cfg.provider,
      ...result,
      ...(garmentName ? { garment_name: garmentName } : {}),
      ...(category ? { category } : {}),
      ...(garmentType ? { garment_type: garmentType } : {}),
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

module.exports = { runTryOn, isConfigured, tryOnConfig, normaliseImage, TryOnError };
