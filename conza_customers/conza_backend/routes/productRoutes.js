// conzacsb/routes/productRoutes.js
const express = require('express');
const router  = express.Router();
const {
  getMyProducts, createProduct, updateProduct, deleteProduct,
  toggleAvailability, getPublicProducts, getProductById,
  getUploadSignature, getMaterialCategories, getRentalCategories,
} = require('../controllers/productController');
const { protectSeller } = require('../middleware/sellerAuthMiddleware');
const { publicReadLimiter } = require('../middleware/rateLimiter');

// Public (customer browsing) protected by publicReadLimiter (Issue #42)
router.get('/public',      publicReadLimiter, getPublicProducts);
router.get('/public/:id',  publicReadLimiter, getProductById);

// Public category lists (managed from the admin panel)
router.get('/categories/materials', publicReadLimiter, getMaterialCategories);
router.get('/categories/rentals',   publicReadLimiter, getRentalCategories);

// Seller protected
router.get('/upload-signature', protectSeller, getUploadSignature);
router.get('/',            protectSeller, getMyProducts);
router.post('/',           protectSeller, createProduct);
router.put('/:id',         protectSeller, updateProduct);
router.delete('/:id',      protectSeller, deleteProduct);
router.patch('/:id/availability', protectSeller, toggleAvailability);

module.exports = router;
