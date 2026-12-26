/* ============================================================
   FAEE — Public Catalog Controller
   GET /api/catalog → live, active storefront catalog

   Single public read surface for the storefront pages
   (collections.html, index.html, new-in.html). Always returns
   active products newest-first with optional filters:
     category, subcategory, new_in, search, sort, page, limit

   Resilience: when the database cannot be reached the last known
   good catalog is served from the atomic local primary mirror, or
   the newest verified backup snapshot, marked meta.degraded.
   Responses are never cached (Cache-Control: no-store) so admin
   writes are visible immediately on the next storefront request.
   ============================================================ */

const { admin } = require('../config/supabase');
const { ApiError } = require('../middleware/errorHandler');
const {
  CATEGORIES,
  SEASONS,
  normalizeCategoryKey,
  normalizeProductList,
  readLocalStoreProducts,
  readCustomCategories,
  readLatestVerifiedBackup,
  queryProducts,
} = require('../services/catalogStoreService');

const SORT_MAP = {
  newest: { column: 'created_at', ascending: false },
  price_asc: { column: 'price', ascending: true },
  price_desc: { column: 'price', ascending: false },
  name_asc: { column: 'name', ascending: true },
};
const MAX_PAGE_SIZE = 500;

function parseBool(value) {
  if (value === undefined || value === null || value === '') return null;
  const raw = String(value).trim().toLowerCase();
  if (raw === 'true' || raw === '1' || raw === 'yes') return true;
  if (raw === 'false' || raw === '0' || raw === 'no') return false;
  return undefined;
}

function readFallback() {
  const local = readLocalStoreProducts();
  if (local) return { products: local, source: 'primary-mirror' };
  const backup = readLatestVerifiedBackup();
  if (backup && Array.isArray(backup.products)) {
    return { products: backup.products, source: 'backup-snapshot' };
  }
  return { products: [], source: 'unavailable' };
}

const getPublicCatalog = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const {
      category, subcategory, search, sort,
      new_in, page = '1', limit = '200',
    } = req.query || {};

    const pageNum = Math.max(1, Number.parseInt(String(page), 10) || 1);
    const limitNum = Math.min(MAX_PAGE_SIZE, Math.max(1, Number.parseInt(String(limit), 10) || 200));
    const start = (pageNum - 1) * limitNum;
    const end = start + limitNum - 1;

    let categoryDefinitions = [];
    try { categoryDefinitions = readCustomCategories(); } catch { categoryDefinitions = []; }

    const categoryRaw = category === undefined ? '' : String(category).trim();
    const customCategory = categoryRaw
      ? categoryDefinitions.find((cat) => cat.key === categoryRaw.toLowerCase()
        || cat.title.toLowerCase() === categoryRaw.toLowerCase())
      : null;
    const categoryKey = categoryRaw ? (normalizeCategoryKey(categoryRaw) || (customCategory ? customCategory.key : null)) : undefined;
    if (categoryRaw && !categoryKey) {
      throw ApiError.badRequest(
        `Unknown category. Valid categories: ${CATEGORIES.join(', ')}`,
        'unknown_category',
      );
    }

    const newIn = parseBool(new_in);
    if (newIn === undefined) {
      throw ApiError.badRequest('new_in must be true or false', 'invalid_new_in');
    }

    const sortKey = sort !== undefined ? String(sort).trim().toLowerCase() : 'newest';
    if (!SORT_MAP[sortKey]) {
      throw ApiError.badRequest(
        `Unknown sort. Valid sorts: ${Object.keys(SORT_MAP).join(', ')}`,
        'unknown_sort',
      );
    }

    const subcategoryRaw = subcategory !== undefined ? String(subcategory).trim().slice(0, 100) : '';
    const subcategoryKey = subcategoryRaw || undefined;
    const searchRaw = search !== undefined ? String(search).trim().slice(0, 100) : '';
    const searchTerm = searchRaw || undefined;

    try {
      let query = admin
        .from('products')
        .select(`
          id, sku, name, description, category, subcategory,
          price, compare_at_price, currency, stock, sizes,
          image_url, images, season, new_in, is_active,
          created_at, updated_at
        `, { count: 'exact' })
        .eq('is_active', true);

      if (categoryKey) query = query.eq('category', categoryKey);
      if (subcategoryKey) query = query.ilike('subcategory', subcategoryKey);
      if (newIn !== null) query = query.eq('new_in', newIn);
      if (searchTerm && searchTerm.length >= 2) {
        const safe = searchTerm.replace(/[%_,()]/g, ' ').trim();
        if (safe.length >= 2) query = query.ilike('name', `%${safe}%`);
      }

      query = query
        .order(SORT_MAP[sortKey].column, { ascending: SORT_MAP[sortKey].ascending })
        .range(start, end);

      const { data, error, count } = await query;
      if (error) throw error;

      const list = normalizeProductList(Array.isArray(data) ? data : []);
      const total = typeof count === 'number' ? count : list.length;

      return res.status(200).json({
        status: 'success',
        data: list,
        meta: {
          page: pageNum,
          limit: limitNum,
          total,
          pages: Math.ceil(total / limitNum) || 0,
          source: 'database',
          degraded: false,
        },
        categories: CATEGORIES,
        category_definitions: categoryDefinitions,
        seasons: SEASONS,
      });
    } catch (dbErr) {
      if (dbErr instanceof ApiError) throw dbErr;

      const fallback = readFallback();
      const local = queryProducts(fallback.products, {
        category: categoryKey,
        subcategory: subcategoryKey,
        new_in: newIn === null ? undefined : String(newIn),
        is_active: 'true',
        search: searchTerm,
        sort: sortKey,
        page: pageNum,
        limit: limitNum,
      });

      return res.status(200).json({
        status: 'success',
        data: local.data,
        meta: {
          ...local.meta,
          source: fallback.source,
          degraded: true,
        },
        categories: CATEGORIES,
        category_definitions: categoryDefinitions,
        seasons: SEASONS,
      });
    }
  } catch (err) {
    if (err instanceof ApiError) {
      return res.status(err.statusCode).json({
        status: 'error',
        code: err.code,
        message: err.message,
      });
    }
    throw err;
  }
};

module.exports = { getPublicCatalog, CATEGORIES };
