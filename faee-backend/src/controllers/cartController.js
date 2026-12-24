/* ============================================================
   FAEE — Cart Controller
   GET    /api/cart          → full cart with product detail
   POST   /api/cart          → add { product_id, quantity }
   PUT    /api/cart/:id      → change quantity (0 removes)
   DELETE /api/cart/:id      → remove one item
   DELETE /api/cart          → clear the cart
   Every write checks live product stock and availability;
   quantities are clamped to what the boutique can fulfil.
   Empty/null joined rows are tolerated so a sparse database can
   never crash a request.
   ============================================================ */

const { admin } = require('../config/supabase');
const { ApiError } = require('../middleware/errorHandler');

const MAX_QTY = 20;

const roundAed = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n);
};

const safeStock = (product) => {
  const n = Number(product && product.stock);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
};

/* GET /api/cart */
const getCart = async (req, res) => {
  try {
    const { data, error } = await admin
      .from('cart_items')
      .select(`
        id,
        quantity,
        created_at,
        product: product_id (
          id, name, price, currency, image_url, category, subcategory, stock, is_active
        )
      `)
      .eq('user_id', req.user.id)
      .order('created_at', { ascending: true });

    if (error) throw error;

    const rows = (Array.isArray(data) ? data : [])
      .filter((item) => item && item.product)
      .map((item) => {
        const quantity = Math.max(1, Number(item.quantity) || 1);
        const unitPrice = roundAed(item.product.price);
        return {
          ...item,
          quantity,
          unit_price: unitPrice,
          line_total: unitPrice * quantity,
          product: { ...item.product, price: unitPrice },
        };
      });

    const subtotal = rows.reduce((sum, item) => sum + item.line_total, 0);

    return res.status(200).json({
      status: 'success',
      data: rows,
      meta: {
        items: rows.length,
        currency: (rows[0] && rows[0].product && rows[0].product.currency) || 'AED',
        subtotal,
      },
    });
  } catch (err) {
    throw err;
  }
};

/* POST /api/cart */
const addToCart = async (req, res) => {
  try {
    const body = req.body || {};
    const productId = String(body.product_id || '').trim();
    const parsedQty = Number(body.quantity ?? 1);
    const requestedQty = Number.isFinite(parsedQty) && parsedQty > 0
      ? Math.min(MAX_QTY, Math.floor(parsedQty))
      : 1;

    if (!productId) throw ApiError.badRequest('product_id is required', 'validation_failed');

    /*---- Product must be live and in stock ----*/
    const { data: product, error: productErr } = await admin
      .from('products')
      .select('id, name, stock, is_active')
      .eq('id', productId)
      .maybeSingle();

    if (productErr) throw productErr;
    if (!product || !product.is_active) {
      throw ApiError.notFound('This piece is not available', 'product_missing');
    }

    const stock = safeStock(product);

    /*---- Merge into an existing line, honouring stock ceiling ----*/
    const { data: existing, error: existingErr } = await admin
      .from('cart_items')
      .select('id, quantity')
      .eq('user_id', req.user.id)
      .eq('product_id', productId)
      .maybeSingle();

    if (existingErr) throw existingErr;

    const currentQty = existing ? Math.max(0, Number(existing.quantity) || 0) : 0;
    const nextQty = Math.min(requestedQty + currentQty, Math.min(stock, MAX_QTY));

    if (nextQty <= 0) {
      throw ApiError.conflict('This piece is currently out of stock', 'stock_unavailable');
    }

    if (nextQty !== requestedQty + currentQty) {
      /* clamp informed the client instead of a silent surge */
      if (stock <= currentQty) {
        throw ApiError.conflict(
          `Only ${Math.max(stock - currentQty, 0)} more of "${product.name || 'this piece'}" can be added`,
          'stock_limit',
        );
      }
    }

    let saved;
    if (existing) {
      const { data, error } = await admin
        .from('cart_items')
        .update({ quantity: nextQty, updated_at: new Date().toISOString() })
        .eq('id', existing.id)
        .select('id, quantity, product_id')
        .single();
      if (error) throw error;
      saved = data;
    } else {
      const { data, error } = await admin
        .from('cart_items')
        .insert([{ user_id: req.user.id, product_id: productId, quantity: nextQty }])
        .select('id, quantity, product_id')
        .single();
      if (error) throw error;
      saved = data;
    }

    return res.status(existing ? 200 : 201).json({
      status: 'success',
      message: existing ? 'Your FAEE bag has been updated ✦' : 'Added to your FAEE bag ✦',
      data: saved || null,
    });
  } catch (err) {
    throw err;
  }
};

/* PUT /api/cart/:id */
const updateCartItem = async (req, res) => {
  try {
    const body = req.body || {};
    const itemId = String(req.params.id || '');
    const quantity = Number(body.quantity);

    if (!Number.isInteger(quantity) || quantity < 0 || quantity > MAX_QTY) {
      throw ApiError.badRequest(`quantity must be a whole number between 0 and ${MAX_QTY}`);
    }

    if (quantity === 0) {
      const { error } = await admin
        .from('cart_items')
        .delete()
        .eq('id', itemId)
        .eq('user_id', req.user.id);
      if (error) throw error;
      return res.status(200).json({ status: 'success', message: 'Item removed from your FAEE bag ✦', data: null });
    }

    /*---- Ensure the line belongs to this user and fetch stock ----*/
    const { data: line, error: lineErr } = await admin
      .from('cart_items')
      .select('id, product_id')
      .eq('id', itemId)
      .eq('user_id', req.user.id)
      .maybeSingle();

    if (lineErr) throw lineErr;
    if (!line) throw ApiError.notFound('That cart line does not exist', 'cart_item_missing');

    const { data: product, error: productErr } = await admin
      .from('products')
      .select('stock, is_active')
      .eq('id', line.product_id)
      .maybeSingle();

    if (productErr) throw productErr;
    if (!product || !product.is_active) {
      throw ApiError.conflict('This piece is no longer available', 'product_unavailable');
    }

    const finalQty = Math.min(quantity, Math.min(safeStock(product), MAX_QTY));
    if (finalQty === 0) throw ApiError.conflict('This piece is currently out of stock', 'stock_unavailable');

    const { data, error } = await admin
      .from('cart_items')
      .update({ quantity: finalQty, updated_at: new Date().toISOString() })
      .eq('id', itemId)
      .eq('user_id', req.user.id)
      .select('id, quantity')
      .single();

    if (error) throw error;

    return res.status(200).json({ status: 'success', message: 'Quantity updated ✦', data: data || null });
  } catch (err) {
    throw err;
  }
};

/* DELETE /api/cart/:id */
const removeCartItem = async (req, res) => {
  try {
    const { data, error } = await admin
      .from('cart_items')
      .delete()
      .eq('id', req.params.id)
      .eq('user_id', req.user.id)
      .select('id');

    if (error) throw error;
    if (!data || data.length === 0) throw ApiError.notFound('That cart line does not exist', 'cart_item_missing');

    return res.status(200).json({ status: 'success', message: 'Item removed from your FAEE bag ✦' });
  } catch (err) {
    throw err;
  }
};

/* DELETE /api/cart */
const clearCart = async (req, res) => {
  try {
    const { error } = await admin
      .from('cart_items')
      .delete()
      .eq('user_id', req.user.id);

    if (error) throw error;
    return res.status(200).json({ status: 'success', message: 'Your FAEE bag is now empty ✦' });
  } catch (err) {
    throw err;
  }
};

module.exports = { getCart, addToCart, updateCartItem, removeCartItem, clearCart };
