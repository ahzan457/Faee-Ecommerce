/* ============================================================
   FAEE — Try-On Controller
   POST /api/try-on   virtual try-on via FASHN AI / fal.ai
   GET  /api/try-on   public configuration status (no secrets)
   ============================================================ */

const { runTryOn, isConfigured, tryOnConfig } = require('../services/tryOnService');
const { ApiError, asyncWrap } = require('../middleware/errorHandler');

const tryOn = asyncWrap(async (req, res) => {
  const {
    user_image, model_image,
    garment_image, garment_url,
    category, garment_name, garment_type,
  } = req.body || {};

  if (!user_image && !model_image) {
    throw ApiError.badRequest('user_image (or model_image) is required', 'missing_user_image');
  }
  if (!garment_image && !garment_url) {
    throw ApiError.badRequest('garment_image (or garment_url) is required', 'missing_garment_image');
  }

  if (!isConfigured()) {
    const cfg = tryOnConfig();
    throw new ApiError(503,
      `Virtual try-on is not configured (TRYON_PROVIDER="${cfg.provider}"). ` +
      'Set TRYON_PROVIDER to fashn or fal with the matching API key in faee-backend/.env.',
      'tryon_not_configured');
  }

  const result = await runTryOn({
    user_image, model_image,
    garment_image, garment_url,
    category, garment_name, garment_type,
  });

  if (!result.configured) {
    return res.status(503).json({
      success: false, status: 'error', code: 'tryon_not_configured',
      provider: result.provider, message: result.message,
    });
  }

  return res.status(200).json({
    success: true, status: 'success', provider: result.provider,
    image_url: result.image_url,
    ...(result.garment_name ? { garment_name: result.garment_name } : {}),
    ...(result.category ? { category: result.category } : {}),
    ...(result.garment_type ? { garment_type: result.garment_type } : {}),
  });
});

const tryOnStatus = asyncWrap(async (req, res) => {
  const cfg = tryOnConfig();
  res.status(200).json({
    success: true, status: 'success',
    try_on: { configured: isConfigured(), provider: cfg.provider },
  });
});

module.exports = { tryOn, tryOnStatus };
