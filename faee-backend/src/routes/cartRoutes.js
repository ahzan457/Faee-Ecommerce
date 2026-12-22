/* ============================================================
   FAEE — Cart Routes (all require an authenticated session)
   ============================================================ */

const express = require('express');
const router = express.Router();
const {
  getCart, addToCart, updateCartItem, removeCartItem, clearCart,
} = require('../controllers/cartController');
const { asyncWrap } = require('../middleware/errorHandler');
const { requireAuth } = require('../middleware/requireAuth');
const { field, validate } = require('../middleware/validation');

router.get('/', requireAuth, asyncWrap(getCart));

router.post(
  '/',
  requireAuth,
  validate(
    field('body', 'product_id', 'Product id').required().isUuid(),
    field('body', 'quantity', 'Quantity').optional().isQuantity(),
  ),
  asyncWrap(addToCart),
);

router.put(
  '/:id',
  requireAuth,
  validate(
    field('params', 'id', 'Cart item id').required().isUuid(),
    field('body', 'quantity', 'Quantity').required().isQuantity(),
  ),
  asyncWrap(updateCartItem),
);

/* route order matters: 'clear' before 'parametrised delete' is not an
   issue here since methods differ in path — explicit anyway */
router.delete(
  '/:id',
  requireAuth,
  validate(field('params', 'id', 'Cart item id').required().isUuid()),
  asyncWrap(removeCartItem),
);
router.delete('/', requireAuth, asyncWrap(clearCart));

module.exports = router;
