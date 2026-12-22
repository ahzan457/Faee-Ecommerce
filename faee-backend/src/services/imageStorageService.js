/* ============================================================
   FAEE — Image Storage Service
   Product image uploads with MIME validation, generous safety
   caps, checksumming, and quality-safe local fallback in uploads/.
   Prefers Supabase Storage when SUPABASE_URL + service role
   key are configured; otherwise stores locally and serves
   from the same origin as the API.

   Quality-safe pipeline:
   · Small / medium photos (≤ 4 MB and ≤ 2048 px) are stored
     byte-for-byte — no re-encode, no quality loss.
   · Only very large photos (> 4 MB) or photos whose longest side
     exceeds 2048 px are re-encoded, at 0.92 quality (JPEG stays
     JPEG, PNG/WEBP become alpha-safe WEBP).
   · If optimization is unavailable or fails, the original file is
     stored untouched — uploads never fail because of compression.
   ============================================================ */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Module = require('module');
const { admin } = require('../config/supabase');
const { env, isProduction } = require('../config/env');
const storage = require('../config/storage');
const durableStorage = require('./durableStorageService');
const { ApiError } = require('../middleware/errorHandler');

const UPLOAD_DIR = storage.UPLOAD_DIR;
const SUPABASE_IMAGE_BUCKET = storage.SUPABASE_IMAGE_BUCKET;
/* Security safety ceiling only (never a "5 MB" rejection). The admin drawer
   can pick any real-world photo; 100 MB leaves generous headroom for RAW-ish
   camera exports while still protecting memory from abusive bodies. */
const MAX_IMAGE_BYTES = Math.max(
  10 * 1024 * 1024,
  Number(env.IMAGE_MAX_UPLOAD_BYTES) || 100 * 1024 * 1024,
);
const MAX_IMAGE_DIMENSION = Math.max(400, Number(env.IMAGE_MAX_DIMENSION) || 2048);
const OPTIMIZE_THRESHOLD_BYTES = Number.isFinite(Number(env.IMAGE_OPTIMIZE_THRESHOLD_BYTES))
  ? Number(env.IMAGE_OPTIMIZE_THRESHOLD_BYTES)
  : 4 * 1024 * 1024;
const OPTIMIZE_QUALITY = 0.92;
const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);
const ALLOWED_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp']);

/* sharp is optional: when it is installed the API normalises uploads even
   for clients that cannot resize (mobile browsers, API tools, imports). When
   it is absent the admin console still compresses >1.5 MB photos with canvas
   before sending, so the store never depends on a native module to boot.
   Loaded dynamically so `npm run verify` never fails on an optional package. */
const optionalRequire = Module.createRequire(__filename);
let sharp = null;
try {
  sharp = optionalRequire('sharp');
} catch {
  sharp = null;
}

function ensureUploadDir() {
  try { fs.mkdirSync(UPLOAD_DIR, { recursive: true }); } catch { /* dir exists */ }
}

/* ---- Validation ----------------------------------------------------------- */
function normalizeMime(mimetype) {
  const m = String(mimetype || '').trim().toLowerCase();
  if (m === 'image/jpg' || m === 'image/pjpeg') return 'image/jpeg';
  if (m === 'image/x-png') return 'image/png';
  return m;
}

function validateImageFile({ buffer, originalname, mimetype }) {
  const errors = [];

  if (!buffer || !Buffer.isBuffer(buffer) || buffer.length === 0) {
    errors.push('No image data received');
    return { ok: false, errors };
  }

  if (buffer.length > MAX_IMAGE_BYTES) {
    errors.push(`Image exceeds the ${Math.round(MAX_IMAGE_BYTES / 1024 / 1024)} MB upload safety limit`);
  }

  const mime = normalizeMime(mimetype);
  const rawExt = path.extname(originalname || '').toLowerCase();
  const ext = rawExt || extensionForMime(mime);
  if (!ALLOWED_EXT.has(ext)) {
    errors.push(`Unsupported image type "${rawExt || 'unknown'}" — allowed: .jpg, .jpeg, .png, .webp`);
  }

  if (!ALLOWED_MIME.has(mime)) {
    errors.push(`Invalid MIME type "${mimetype}" — allowed: image/jpeg, image/png, image/webp`);
  }

  /* Cross-check extension vs MIME (only when both are present) */
  const extToMime = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };
  if (rawExt && extToMime[rawExt] && ALLOWED_MIME.has(mime) && extToMime[rawExt] !== mime) {
    errors.push('File extension does not match detected image type');
  }

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true };
}

function sha256Buffer(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function extensionForMime(mimetype) {
  if (mimetype === 'image/png') return '.png';
  if (mimetype === 'image/webp') return '.webp';
  return '.jpg';
}

function safeFilename(originalname, extOverride = '') {
  const base = path.basename(originalname || 'upload');
  const originalExt = path.extname(base).toLowerCase();
  const ext = extOverride || originalExt;
  const stemSource = originalExt ? base.slice(0, base.length - originalExt.length) : base;
  const name = stemSource.replace(/[^a-z0-9_-]/gi, '_').slice(0, 60) || 'upload';
  const stamp = Date.now().toString(36);
  return `${name}-${stamp}${ext}`;
}

/* ---- Optional sharp normalisation ---------------------------------------- */
/* Quality-safe policy:
   · Small / medium, already-crisp photos (≤ 4 MB and ≤ 2048 px longest side)
     are returned untouched so the original bytes are uploaded directly.
   · Only very large (> 4 MB) or oversized (> 2048 px) photos are re-encoded
     at 0.92 quality. PNG/WEBP inputs become WEBP (alpha preserved); JPEG
     stays JPEG at 4:4:4 chroma. If sharp is missing or throws, the caller
     safely falls back to the untouched original buffer. */
async function optimizeImageBuffer({ buffer, mimetype }) {
  const mime = normalizeMime(mimetype);
  if (!sharp) return { buffer, mimetype: mime, optimized: false, ext: extensionForMime(mime) };

  let metadata;
  try {
    metadata = await sharp(buffer, { failOn: 'none', animated: false }).metadata();
  } catch {
    return { buffer, mimetype: mime, optimized: false, ext: extensionForMime(mime) };
  }

  const width = Number(metadata && metadata.width) || 0;
  const height = Number(metadata && metadata.height) || 0;
  const longest = Math.max(width, height);
  const needsResize = longest > MAX_IMAGE_DIMENSION;
  const needsCompress = buffer.length > OPTIMIZE_THRESHOLD_BYTES;

  if (!needsResize && !needsCompress) {
    return { buffer, mimetype: mime, optimized: false, ext: extensionForMime(mime), width, height };
  }

  const outputMime = mime === 'image/jpeg' ? 'image/jpeg' : 'image/webp';
  let pipeline = sharp(buffer, { failOn: 'none', animated: false }).rotate();
  if (needsResize) {
    pipeline = pipeline.resize({
      width: MAX_IMAGE_DIMENSION,
      height: MAX_IMAGE_DIMENSION,
      fit: 'inside',
      withoutEnlargement: true,
      kernel: sharp.kernel ? sharp.kernel.lanczos3 : undefined,
    });
  }
  pipeline = outputMime === 'image/jpeg'
    ? pipeline.jpeg({ quality: Math.round(OPTIMIZE_QUALITY * 100), mozjpeg: true, chromaSubsampling: '4:4:4' })
    : pipeline.webp({ quality: Math.round(OPTIMIZE_QUALITY * 100), effort: 4 });

  const optimizedBuffer = await pipeline.toBuffer();
  if (!optimizedBuffer || optimizedBuffer.length === 0) {
    return { buffer, mimetype: mime, optimized: false, ext: extensionForMime(mime), width, height };
  }
  /* Never replace with a heavier re-encode when no dimension change was needed. */
  if (!needsResize && optimizedBuffer.length >= buffer.length) {
    return { buffer, mimetype: mime, optimized: false, ext: extensionForMime(mime), width, height };
  }

  const scale = needsResize && longest > 0 ? MAX_IMAGE_DIMENSION / longest : 1;
  return {
    buffer: optimizedBuffer,
    mimetype: outputMime,
    ext: extensionForMime(outputMime),
    optimized: true,
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    original_bytes: buffer.length,
    bytes: optimizedBuffer.length,
  };
}

/* ---- Supabase Storage upload ---------------------------------------------- */
async function uploadToSupabaseStorage({ buffer, filename, mimetype, bucket = SUPABASE_IMAGE_BUCKET }) {
  if (!env.SUPABASE_ENABLED) throw new Error('Supabase not configured');

  /* Ensure bucket exists (public product-image bucket). */
  await durableStorage.ensureBucket(bucket, { public: true });

  const uploaded = await durableStorage.uploadObject({
    bucket,
    key: filename,
    buffer,
    contentType: mimetype,
    cacheControl: '3600',
    upsert: false,
    public: true,
  });

  const { data: urlData } = admin.storage.from(bucket).getPublicUrl(uploaded.path);
  return {
    provider: 'supabase',
    storage_provider: 'supabase-storage',
    durable: true,
    path: uploaded.path,
    url: urlData.publicUrl,
    bucket,
  };
}

/* ---- Local filesystem upload (atomic: temp + fsync + rename) -------------- */
function uploadToLocal({ buffer, filename }) {
  ensureUploadDir();
  const dest = path.join(UPLOAD_DIR, filename);
  const tmp = `${dest}.tmp.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}`;
  let fd = null;
  try {
    fd = fs.openSync(tmp, 'w', 0o600);
    try {
      fs.writeFileSync(fd, buffer);
      try { fs.fsyncSync(fd); } catch { /* best effort */ }
    } finally {
      try { fs.closeSync(fd); } catch { /* already closed */ }
      fd = null;
    }
    fs.renameSync(tmp, dest);
  } catch (err) {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch { /* already closed */ }
    }
    try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch { /* best effort */ }
    throw err;
  }
  const relative = `uploads/${filename}`;
  const url = `/${relative}`; // served by express.static at root
  return {
    provider: 'local',
    storage_provider: storage.USING_PERSISTENT_VOLUME ? 'persistent-volume' : 'local-disk-ephemeral',
    durable: Boolean(storage.USING_PERSISTENT_VOLUME),
    path: dest,
    url,
    relative,
  };
}

/* ---- Main upload entry point ---------------------------------------------- */
async function storeImage({ buffer, originalname, mimetype }) {
  const mime = normalizeMime(mimetype);
  const validation = validateImageFile({ buffer, originalname, mimetype: mime });
  if (!validation.ok) {
    const err = new Error(validation.errors.join(' · '));
    err.code = 'validation_failed';
    err.status = 422;
    err.errors = validation.errors;
    throw err;
  }

  /* Normalise oversized / heavy photos before they touch disk or Supabase.
     Safe fallback: if optimization throws for any reason the untouched
     original buffer is stored so an upload can never fail on compression. */
  let normalised;
  try {
    normalised = await optimizeImageBuffer({ buffer, mimetype: mime });
  } catch (err) {
    console.error('⌘ image storage: optimisation skipped:', String(err && err.message || err));
    normalised = { buffer, mimetype: mime, optimized: false, ext: extensionForMime(mime) };
  }

  const payload = normalised.buffer;
  const payloadMime = normalizeMime(normalised.mimetype) || mime;
  const checksum = sha256Buffer(payload);
  const filename = safeFilename(originalname, normalised.ext || extensionForMime(payloadMime));

  const decorate = (result) => ({
    ...result,
    checksum,
    optimized: Boolean(normalised.optimized),
    original_bytes: normalised.original_bytes || buffer.length,
    bytes: payload.length,
    width: normalised.width || null,
    height: normalised.height || null,
  });

  const supabaseConfigured = Boolean(storage.SUPABASE_STORAGE_AVAILABLE);

  if (supabaseConfigured) {
    try {
      return decorate(await uploadToSupabaseStorage({ buffer: payload, filename, mimetype: payloadMime }));
    } catch (err) {
      const detail = String(err && err.message || err);
      console.error('⌘ image storage: Supabase upload failed:', detail);

      /* A mounted persistent volume is durable off-ephemeral storage, so it is
         an acceptable fallback. Production without one must fail closed. */
      if (storage.USING_PERSISTENT_VOLUME) {
        console.warn('⌘ image storage: falling back to the persistent volume (durable).');
        const result = decorate(uploadToLocal({ buffer: payload, filename }));
        result.fallback = 'persistent-volume';
        result.warning = `Supabase upload failed (${detail}); stored on the persistent volume.`;
        return result;
      }
      if (isProduction) {
        throw new ApiError(
          503,
          'Image storage is temporarily unavailable. No file was saved — please try again in a moment.',
          'durable_storage_unavailable',
        );
      }
      console.warn('⌘ image storage: DEVELOPMENT ONLY fallback to ephemeral local uploads/ — configure durable storage before production.');
      const result = decorate(uploadToLocal({ buffer: payload, filename }));
      result.fallback = 'local-ephemeral';
      result.warning = `Supabase upload failed (${detail}); stored on ephemeral local disk (development only).`;
      return result;
    }
  }

  if (storage.USING_PERSISTENT_VOLUME) {
    return decorate(uploadToLocal({ buffer: payload, filename }));
  }
  if (isProduction) {
    throw new ApiError(
      503,
      'Image storage is not configured for durable persistence.',
      'durable_storage_unavailable',
    );
  }
  console.warn('⌘ image storage: DEVELOPMENT ONLY — no durable storage configured; saved to ephemeral local uploads/.');
  return decorate(uploadToLocal({ buffer: payload, filename }));
}

/* ---- Delete a stored image ------------------------------------------------ */
async function deleteImage({ provider, path: filePath, bucket = SUPABASE_IMAGE_BUCKET }) {
  if (provider === 'supabase' && env.SUPABASE_ENABLED) {
    try {
      await admin.storage.from(bucket).remove([filePath]);
    } catch (err) {
      console.error('⌘ image storage: Supabase delete failed:', String(err && err.message || err));
    }
    return;
  }
  if (provider === 'local' && filePath) {
    try {
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    } catch { /* best effort */ }
  }
}

/* ---- Durable image references for restore ---------------------------------
   Any product photo still referenced as "/uploads/<file>" is uploaded from
   local disk (or verified remotely) into the public Supabase Storage bucket
   and the URL is rewritten to its durable public URL. In production, upload
   failures abort the restore; in development they are logged and skipped. */
function mimeForUploadFile(filename) {
  const ext = path.extname(String(filename || '')).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  return 'image/jpeg';
}

async function remoteImageExists(filename) {
  try {
    const listed = await durableStorage.listObjects({ bucket: SUPABASE_IMAGE_BUCKET, prefix: filename });
    return listed.some((item) => item && item.name === filename);
  } catch {
    return false;
  }
}

async function ensureDurableImageReferences(products) {
  const source = Array.isArray(products) ? products : [];
  const base = {
    configured: false,
    ok: true,
    skipped: true,
    rewritten: 0,
    uploaded: 0,
    missing: [],
    errors: [],
  };
  if (!storage.SUPABASE_STORAGE_AVAILABLE) {
    return { ...base, products: source.map((product) => ({ ...product })) };
  }

  const bucket = SUPABASE_IMAGE_BUCKET;
  const urlCache = new Map(); // local filename -> durable public URL or null
  const result = { ...base, configured: true, skipped: false, bucket };

  const resolveOne = async (rawUrl) => {
    const match = /^\/uploads\/([^/?#]+)$/.exec(String(rawUrl || ''));
    if (!match) return rawUrl;
    const filename = path.basename(match[1]);
    if (urlCache.has(filename)) return urlCache.get(filename);
    const localPath = path.join(UPLOAD_DIR, filename);
    let uploadedNow = false;
    try {
      if (fs.existsSync(localPath)) {
        try {
          await durableStorage.uploadObject({
            bucket,
            key: filename,
            buffer: fs.readFileSync(localPath),
            contentType: mimeForUploadFile(filename),
            cacheControl: '3600',
            upsert: false,
            public: true,
          });
          uploadedNow = true;
          result.uploaded += 1;
        } catch (err) {
          const message = String(err && err.message || err);
          if (!/already exists|duplicate/i.test(message)) throw err;
        }
      } else if (!(await remoteImageExists(filename))) {
        result.missing.push(rawUrl);
        console.warn(`⌘ image storage: restore reference ${rawUrl} has no local file and no durable remote object.`);
        urlCache.set(filename, rawUrl);
        return rawUrl;
      }
      const { data } = admin.storage.from(bucket).getPublicUrl(filename);
      const publicUrl = data && data.publicUrl ? data.publicUrl : rawUrl;
      result.rewritten += 1;
      urlCache.set(filename, publicUrl);
      return publicUrl;
    } catch (err) {
      result.errors.push({ url: rawUrl, error: String(err && err.message || err) });
      urlCache.set(filename, rawUrl);
      return rawUrl;
    }
  };

  const rewrittenProducts = [];
  for (const product of source) {
    if (!product || typeof product !== 'object') continue;
    const next = { ...product };
    if (next.image_url) next.image_url = await resolveOne(next.image_url);
    if (Array.isArray(next.images)) {
      const mapped = [];
      for (const url of next.images) {
        const nextUrl = await resolveOne(url);
        if (nextUrl && !mapped.includes(nextUrl)) mapped.push(nextUrl);
      }
      next.images = mapped;
    }
    rewrittenProducts.push(next);
  }

  result.products = rewrittenProducts;
  result.ok = result.errors.length === 0;
  if (!result.ok) {
    const summary = result.errors.map((item) => `${item.url}: ${item.error}`).join('; ');
    if (isProduction && !storage.USING_PERSISTENT_VOLUME) {
      const err = new ApiError(
        503,
        'Could not copy uploaded product photos to durable storage. Restore was cancelled so no product loses its photo.',
        'durable_storage_unavailable',
      );
      err.details = result.errors;
      err.code = 'durable_storage_unavailable';
      throw err;
    }
    console.error('⌘ image storage: restore image migration had errors (continuing in dev):', summary);
  }
  return result;
}

/* ---- Serve local images (Express static fallback) ------------------------- */
function localImageUrl(filename) {
  return `/uploads/${filename}`;
}

module.exports = {
  UPLOAD_DIR,
  MAX_IMAGE_BYTES,
  MAX_IMAGE_DIMENSION,
  OPTIMIZE_THRESHOLD_BYTES,
  OPTIMIZE_QUALITY,
  ALLOWED_MIME,
  normalizeMime,
  ensureUploadDir,
  validateImageFile,
  sha256Buffer,
  safeFilename,
  optimizeImageBuffer,
  ensureDurableImageReferences,
  storeImage,
  deleteImage,
  localImageUrl,
};
