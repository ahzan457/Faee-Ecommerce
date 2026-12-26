/* ============================================================
   FAEE — Catalog & Storefront CMS Routes  (mounted at /api/admin/catalog)
   All routes require role: "admin" JWT (requireAuth + requireRole('admin')).
   Image uploads use multipart/form-data via multer.
   ============================================================ */

const express = require('express');
const router = express.Router();
const multer = require('multer');
const { requireAuth, requireRole } = require('../middleware/requireAuth');
const { validate, field } = require('../middleware/validation');
const { ApiError, asyncWrap } = require('../middleware/errorHandler');
const { rateLimit } = require('../middleware/rateLimit');
const {
  getCatalog,
  listCategories,
  createCategory,
  deleteCategory,
  createProduct,
  updateProduct,
  deleteProduct,
  uploadImage,
  listSnapshots,
  createSnapshot,
  getBackup,
  exportBackup,
  restoreBackupStorageProduct,
  removeBackupStorageProduct,
  restoreSnapshot,
  seedProducts,
  getCategoryDefinitions,
  CATEGORIES,
  SEASONS,
} = require('../controllers/catalogController');

/* Uploads arrive as multipart/form-data (field: image) from the admin drawer.
   There is NO 5 MB client/server rejection: real-world camera photos are
   accepted up to a generous 100 MB safety ceiling (also raised in Express's
   JSON parser for legacy base64 clients in server.js). Quality handling
   happens inside imageStorageService — small/medium photos are stored
   untouched, only very large or > 2048px photos are re-encoded at 0.92. */
const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 40, fieldSize: 2 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const mime = String(file.mimetype || '').toLowerCase();
    const allowed = ['image/jpeg', 'image/jpg', 'image/pjpeg', 'image/png', 'image/webp'];
    if (!allowed.includes(mime)) {
      return cb(new ApiError(422, 'Unsupported image type — allowed: JPEG, PNG, WEBP', 'validation_failed'), false);
    }
    cb(null, true);
  },
});

/* Wraps multer so its errors (LIMIT_FILE_SIZE, unexpected field, etc.) become
   clean JSON API errors instead of falling through as a generic 500. */
function uploadSingle(req, res, next) {
  upload.single('image')(req, res, (err) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return next(new ApiError(
          413,
          `Image exceeds the ${Math.round(MAX_UPLOAD_BYTES / 1024 / 1024)} MB upload safety limit.`,
          'image_too_large',
        ));
      }
      return next(new ApiError(422, `Image upload could not be processed (${err.code || 'upload_error'}).`, 'invalid_upload'));
    }
    return next(err);
  });
}

/* Write-heavy admin endpoint: tighter rate limit than general */
const catalogWriteLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  message: 'Too many catalog write requests — please slow down',
  keyPrefix: 'catalog_write',
});

const catalogReadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  message: 'Too many catalog read requests — please slow down',
  keyPrefix: 'catalog_read',
});

/* Everything here is admin-only. */
router.use(requireAuth, requireRole('admin'));

/* ---- Catalog listing (read, with filters) ---- */
router.get('/', catalogReadLimiter, asyncWrap(getCatalog));

/* ---- Catalog metadata (categories, seasons) ---- */
router.get('/meta', catalogReadLimiter, (req, res) => {
  return res.status(200).json({
    status: 'success',
    data: {
      categories: CATEGORIES,
      category_definitions: getCategoryDefinitions(),
      seasons: SEASONS,
    },
  });
});

/* ---- Custom categories (Catalog / Storefront Manager) ---- */
router.get('/categories', catalogReadLimiter, asyncWrap(listCategories));
router.post('/categories', catalogWriteLimiter, uploadSingle, asyncWrap(createCategory));
router.delete('/categories/:key', catalogWriteLimiter, asyncWrap(deleteCategory));

/* ---- Image upload (standalone, multipart) ---- */
router.post(
  '/images',
  catalogWriteLimiter,
  uploadSingle,
  asyncWrap(uploadImage),
);

/* ---- Create product (multipart: fields + optional image file) ---- */
router.post(
  '/',
  catalogWriteLimiter,
  uploadSingle,
  asyncWrap(createProduct),
);

/* ---- Batch import/sync the default storefront catalog ------------------ */
router.post(
  '/seed',
  catalogWriteLimiter,
  asyncWrap(seedProducts),
);

/* ---- Update product (multipart: fields + optional replacement image) ----
   PUT is the canonical verb used by the admin drawer; PATCH stays as a
   backwards-compatible alias for older clients / API tools. */
const updateProductMiddlewares = [
  catalogWriteLimiter,
  validate(field('params', 'id', 'Product id').required().isUuid()),
  uploadSingle,
  asyncWrap(updateProduct),
];
router.patch('/:id', ...updateProductMiddlewares);
router.put('/:id', ...updateProductMiddlewares);

/* ---- Permanent delete (confirmation in body) ---- */
router.delete(
  '/:id',
  catalogWriteLimiter,
  validate(field('params', 'id', 'Product id').required().isUuid()),
  asyncWrap(deleteProduct),
);

/* ---- Backup Storage ---- */
router.get('/backup', catalogReadLimiter, asyncWrap(getBackup));
router.get('/backup/export', catalogReadLimiter, asyncWrap(exportBackup));
router.post(
  '/backup/storage/:id/restore',
  catalogWriteLimiter,
  validate(field('params', 'id', 'Backup product id').required().isUuid()),
  asyncWrap(restoreBackupStorageProduct),
);
router.delete(
  '/backup/storage/:id',
  catalogWriteLimiter,
  validate(field('params', 'id', 'Backup product id').required().isUuid()),
  asyncWrap(removeBackupStorageProduct),
);
router.get('/snapshots', catalogReadLimiter, asyncWrap(listSnapshots));
router.post('/snapshots', catalogWriteLimiter, asyncWrap(createSnapshot));
/* latest → restore all Backup Storage products; other ids remain snapshot-specific. */
router.post('/restore/:id', catalogWriteLimiter, asyncWrap(restoreSnapshot));

module.exports = router;
