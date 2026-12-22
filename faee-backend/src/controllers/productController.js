/* ============================================================
   FAEE — Product Controller
   GET  /api/products          → paginated collection browsing
   GET  /api/products/:id      → product detail
   Filters: category (whitelisted), subcategory, search, price
   range. Sorting is mapped server-side — client input never
   reaches the query builder as a column name.

   Resilience: when the database is unreachable the storefront is
   served from the atomic local primary mirror or the newest
   verified backup snapshot, so the shop never renders empty.
   ============================================================ */

const { admin } = require('../config/supabase');
const { ApiError } = require('../middleware/errorHandler');
const {
  normalizeProductList,
  readLocalStoreProducts,
  readLatestVerifiedBackup,
  writeLocalStore,
  queryProducts,
} = require('../services/catalogStoreService');

/* Authoritative category list — mirrors schema.sql CHECK */
const CATEGORIES = ['kaftan', 'hijabs', 'cordset', 'prayerwear', 'nightwear', 'maternity', 'kids', 'accessories'];

const SORT_MAP = {
  newest: { column: 'created_at', ascending: false },
  price_asc: { column: 'price', ascending: true },
  price_desc: { column: 'price', ascending: false },
  name_asc: { column: 'name', ascending: true },
};

const MAX_PAGE_SIZE = 100;

function toNumber(value) {
  if (value === undefined || value === null || value === '') return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : NaN;
}

function isDatabaseUnavailable(error) {
  if (!error) return false;
  const code = String(error.code || '');
  const message = String(error.message || error);
  return code === 'db_not_configured'
    || /database is not configured/i.test(message)
    || /fetch failed|network|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|socket hang up/i.test(message);
}

function readFallback() {
  const local = readLocalStoreProducts();
  if (local) return { products: local, source: 'primary-mirror' };
  const backup = readLatestVerifiedBackup();
  if (backup && Array.isArray(backup.products)) return { products: backup.products, source: 'backup-snapshot' };
  return { products: [], source: 'unavailable' };
}

/* GET /api/products */
const getProducts = async (req, res) => {
  try {
    const {
      category, subcategory, search, sort,
      min_price, max_price,
      page = '1', limit = '24',
    } = req.query;

    const pageNum = Math.max(1, Number.parseInt(String(page), 10) || 1);
    const limitNum = Math.min(MAX_PAGE_SIZE, Math.max(1, Number.parseInt(String(limit), 10) || 24));
    const start = (pageNum - 1) * limitNum;
    const end = start + limitNum - 1;

    /*---- Validate filters up front so fallback honours the same contract ----*/
    let categoryKey;
    if (category !== undefined) {
      categoryKey = String(category).trim().toLowerCase();
      if (!CATEGORIES.includes(categoryKey)) {
        throw ApiError.badRequest(
          `Unknown category. Valid categories: ${CATEGORIES.join(', ')}`, 'unknown_category',
        );
      }
    }

    const subcategoryKey = subcategory !== undefined ? String(subcategory).trim().slice(0, 100) : undefined;
    const searchTerm = search !== undefined ? String(search).trim().slice(0, 100) : undefined;

    const minPrice = toNumber(min_price);
    if (minPrice !== undefined) {
      if (Number.isNaN(minPrice) || minPrice < 0) throw ApiError.badRequest('min_price must be a non-negative number');
    }
    const maxPrice = toNumber(max_price);
    if (maxPrice !== undefined) {
      if (Number.isNaN(maxPrice) || maxPrice < 0) throw ApiError.badRequest('max_price must be a non-negative number');
    }

    const sortKey = sort !== undefined ? String(sort).trim().toLowerCase() : 'newest';
    if (!SORT_MAP[sortKey]) {
      throw ApiError.badRequest(`Unknown sort. Valid sorts: ${Object.keys(SORT_MAP).join(', ')}`, 'unknown_sort');
    }

    const unfiltered = categoryKey === undefined && subcategoryKey === undefined
      && searchTerm === undefined && minPrice === undefined && maxPrice === undefined;

    try {
      let query = admin
        .from('products')
        .select(`
          id, sku, name, description, category, subcategory,
          price, compare_at_price, currency, stock,
          image_url, images, is_active, season, new_in, created_at
        `, { count: 'exact' })
        .eq('is_active', true);

      if (categoryKey) query = query.eq('category', categoryKey);
      if (subcategoryKey) query = query.ilike('subcategory', subcategoryKey);
      if (searchTerm && searchTerm.length >= 2) {
        const safe = searchTerm.replace(/[%_,()]/g, ' ').trim();
        if (safe.length >= 2) query = query.ilike('name', `%${safe}%`);
      }
      if (minPrice !== undefined) query = query.gte('price', minPrice);
      if (maxPrice !== undefined) query = query.lte('price', maxPrice);

      query = query.order(SORT_MAP[sortKey].column, { ascending: SORT_MAP[sortKey].ascending })
        .range(start, end);

      const { data, error, count } = await query;
      if (error) throw error;

      /* Supabase returns `data: null` for an empty result set. Normalise to an
         array so an empty catalogue never crashes on `data.length`. */
      const list = normalizeProductList(Array.isArray(data) ? data : [])
        .map((product) => ({
          id: product.id,
          sku: product.sku,
          name: product.name,
          description: product.description,
          category: product.category,
          subcategory: product.subcategory,
          price: product.price,
          compare_at_price: product.compare_at_price,
          currency: product.currency,
          stock: product.stock,
          image_url: product.image_url,
          images: product.images,
          is_active: product.is_active,
          season: product.season,
          new_in: product.new_in,
          created_at: product.created_at,
        }))
        .filter((product) => product.id);
      const total = typeof count === 'number' ? count : list.length;

      /* Refresh the local primary mirror when this response is the whole catalog. */
      if (unfiltered && pageNum === 1 && total <= limitNum) {
        try { writeLocalStore(list); } catch { /* non-fatal mirror refresh */ }
      }

      return res.status(200).json({
        status: 'success',
        data: list,
        meta: { page: pageNum, limit: limitNum, total, pages: Math.ceil(total / limitNum), source: 'database' },
      });
    } catch (dbErr) {
      if (!isDatabaseUnavailable(dbErr)) throw dbErr;

      const fallback = readFallback();
      const local = queryProducts(fallback.products, {
        category: categoryKey,
        subcategory: subcategoryKey,
        is_active: 'true',
        min_price: minPrice,
        max_price: maxPrice,
        search: searchTerm,
        sort: sortKey,
        page: pageNum,
        limit: limitNum,
      });
      const list = local.data.map((product) => ({
        id: product.id,
        sku: product.sku,
        name: product.name,
        description: product.description,
        category: product.category,
        subcategory: product.subcategory,
        price: product.price,
        compare_at_price: product.compare_at_price,
        currency: product.currency,
        stock: product.stock,
        image_url: product.image_url,
        images: product.images,
        is_active: product.is_active,
        season: product.season,
        new_in: product.new_in,
        created_at: product.created_at,
      }));

      return res.status(200).json({
        status: 'success',
        data: list,
        meta: { ...local.meta, source: fallback.source, degraded: true },
      });
    }
  } catch (err) {
    if (err instanceof ApiError) {
      return res.status(err.statusCode).json({ status: 'error', code: err.code, message: err.message });
    }
    throw err;
  }
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/* GET /api/products/:id */
const getProductById = async (req, res) => {
  try {
    const id = String((req.params && req.params.id) || '').trim().toLowerCase();
    if (!UUID_RE.test(id)) {
      throw ApiError.badRequest('Identifiers must be valid UUIDs', 'invalid_identifier');
    }

    try {
      const { data, error } = await admin
        .from('products')
        .select('*')
        .eq('id', id)
        .eq('is_active', true)
        .maybeSingle();

      if (error) throw error;
      if (!data) throw ApiError.notFound('This piece is not available', 'product_missing');

      const product = normalizeProductList([data])[0];
      return res.status(200).json({ status: 'success', data: product });
    } catch (dbErr) {
      if (dbErr instanceof ApiError) throw dbErr;
      if (!isDatabaseUnavailable(dbErr)) throw dbErr;

      const fallback = readFallback();
      const product = fallback.products.find((item) => item.id.toLowerCase() === id && item.is_active);
      if (!product) throw ApiError.notFound('This piece is not available', 'product_missing');
      return res.status(200).json({
        status: 'success',
        data: product,
        meta: { source: fallback.source, degraded: true },
      });
    }
  } catch (err) {
    if (err instanceof ApiError) {
      return res.status(err.statusCode).json({ status: 'error', code: err.code, message: err.message });
    }
    throw err;
  }
};

module.exports = { getProducts, getProductById, CATEGORIES };
