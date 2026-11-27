const Product = require('../models/Product');
const MaterialCategory = require('../models/MaterialCategory');
const RentalCategory   = require('../models/RentalCategory');
const Seller            = require('../models/Seller');
const { withCache, withSWR, invalidateCache } = require('../utils/cacheHelpers');
const { uploadToCloudinary, deleteFromCloudinary } = require('../middleware/cloudinaryUpload');
const crypto = require('crypto');

// Helper to encode/decode cursor pagination (Issue #37)
const encodeCursor = (doc) => {
  if (!doc || !doc.createdAt || !doc._id) return null;
  return Buffer.from(JSON.stringify({ createdAt: doc.createdAt, _id: doc._id.toString() })).toString('base64');
};

const decodeCursor = (cursorStr) => {
  try {
    const raw = Buffer.from(cursorStr, 'base64').toString('utf8');
    return JSON.parse(raw);
  } catch (_) {
    return null;
  }
};

// GET /api/seller/products  (seller's own products)
const getMyProducts = async (req, res) => {
  try {
    let { type, search, page = 1, limit = 20, available } = req.query;
    const cleanLimit = Math.min(Math.max(1, parseInt(limit, 10) || 20), 50);
    const cleanPage  = Math.max(1, parseInt(page, 10) || 1);

    const query = { seller: req.seller._id };
    if (type)   query.type = type;
    if (available !== undefined) query.isAvailable = available === 'true';
    if (search) query.$text = { $search: search };

    const skip = (cleanPage - 1) * cleanLimit;

    const [products, total] = await Promise.all([
      Product.find(query)
        .select('title brand category unit type price mrp rentalPrice deposit minRentalDays stock sku isAvailable lowStockAt images createdAt')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(cleanLimit)
        .lean(),
      Product.countDocuments(query),
    ]);

    res.json({ success: true, products, total, page: cleanPage, pages: Math.ceil(total / cleanLimit) });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// GET /api/products  (public — customer browsing)
// Supports SWR (Issue #26), response projection (Issue #35), populate projection (Issue #36),
// cursor & skip/limit pagination (Issue #37), and strict limit caps (Issue #41).
const getPublicProducts = async (req, res) => {
  try {
    const { type, search, category, cursor } = req.query;
    const cleanLimit = Math.min(Math.max(1, parseInt(req.query.limit, 10) || 20), 50);
    const cleanPage  = Math.max(1, parseInt(req.query.page, 10) || 1);

    const cacheKey = `products:catalog:${type || 'all'}:${category || 'all'}:${cursor || cleanPage}:${cleanLimit}:${search || ''}`;
    const TTL       = search ? 0 : 60;
    const SWR_WINDOW = 120; // 2 minutes stale window

    const fetchCatalog = async () => {
      const query = { isAvailable: true };
      if (type)     query.type     = type;
      if (category) query.category = category;
      if (search)   query.$text    = { $search: search };
      if (type === 'material') query.stock = { $gt: 0 };

      query.isSellerVerified = true;

      // Handle cursor pagination if requested (Issue #37)
      if (cursor) {
        const decoded = decodeCursor(cursor);
        if (decoded && decoded.createdAt && decoded._id) {
          query.$or = [
            { createdAt: { $lt: new Date(decoded.createdAt) } },
            { createdAt: new Date(decoded.createdAt), _id: { $lt: decoded._id } },
          ];
        }
      }

      const skip = cursor ? 0 : (cleanPage - 1) * cleanLimit;

      const [products, total] = await Promise.all([
        Product.find(query)
          .select('title brand category unit type price mrp rentalPrice deposit minRentalDays stock isAvailable images seller createdAt')
          .populate('seller', 'name shopName phone city profileImage')
          .sort({ createdAt: -1, _id: -1 })
          .skip(skip)
          .limit(cleanLimit)
          .lean(),
        cursor ? null : Product.countDocuments(query),
      ]);

      const lastDoc = products.length ? products[products.length - 1] : null;
      const nextCursor = (products.length === cleanLimit && lastDoc) ? encodeCursor(lastDoc) : null;
      const hasMore = cursor
        ? Boolean(nextCursor)
        : ((cleanPage * cleanLimit) < (total || 0));

      return {
        products,
        total: total !== null ? total : products.length,
        page: cleanPage,
        pages: total !== null ? Math.ceil(total / cleanLimit) : 1,
        hasMore,
        nextPage: hasMore && !cursor ? cleanPage + 1 : null,
        nextCursor,
      };
    };

    const data = TTL > 0
      ? await withSWR(cacheKey, TTL, SWR_WINDOW, fetchCatalog)
      : await fetchCatalog();

    res.json({ success: true, ...data });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// GET /api/products/:id
// SWR (Issue #26) and projected populate (Issue #36)
const getProductById = async (req, res) => {
  try {
    const cacheKey = `products:detail:${req.params.id}`;
    const TTL      = 180;
    const SWR_WINDOW = 360;

    const product = await withSWR(cacheKey, TTL, SWR_WINDOW, async () => {
      return Product.findById(req.params.id)
        .populate('seller', 'name shopName phone city profileImage address')
        .lean();
    });

    if (!product) return res.status(404).json({ success: false, message: 'Product not found' });
    res.json({ success: true, product });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// POST /api/seller/products
const createProduct = async (req, res) => {
  try {
    const {
      title, description, brand, category, unit, type,
      price, mrp, rentalPrice, deposit, minRentalDays,
      stock, sku, minOrder, weight, hsnCode, lowStockAt,
      images,
    } = req.body;

    if (!title || !category || !type || price === undefined) {
      return res.status(400).json({ success: false, message: 'title, category, type, price required' });
    }

    const product = await Product.create({
      seller:           req.seller._id,
      title, description, brand, category,
      unit:             unit         || 'piece',
      type,
      price:            Number(price),
      mrp:              (mrp !== undefined && mrp !== null && mrp !== '') ? Number(mrp) : null,
      rentalPrice:      rentalPrice ? Number(rentalPrice) : null,
      deposit:          deposit     ? Number(deposit)     : 0,
      minRentalDays:    minRentalDays ? Number(minRentalDays) : 1,
      stock:            stock       !== undefined ? Number(stock)       : 0,
      sku:              sku         || '',
      minOrder:         minOrder    ? Number(minOrder)    : 1,
      weight:           weight      || '',
      hsnCode:          hsnCode     || '',
      lowStockAt:       lowStockAt  ? Number(lowStockAt)  : 5,
      images:           Array.isArray(images) ? images : [],
      isAvailable:      true,
      isSellerVerified: req.seller.isVerified || false,
    });

    await invalidateCache(
      `products:seller:${req.seller._id}:*`,
      'products:catalog:*'
    );

    res.status(201).json({ success: true, product });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// PUT /api/seller/products/:id
const updateProduct = async (req, res) => {
  try {
    const product = await Product.findOne({ _id: req.params.id, seller: req.seller._id });
    if (!product) return res.status(404).json({ success: false, message: 'Product not found' });

    const allowed = [
      'title', 'description', 'brand', 'category', 'unit', 'type',
      'price', 'mrp', 'rentalPrice', 'deposit', 'minRentalDays',
      'stock', 'sku', 'minOrder', 'weight', 'hsnCode', 'lowStockAt',
      'isAvailable', 'images',
    ];

    allowed.forEach((field) => {
      if (req.body[field] !== undefined) {
        if (['price', 'mrp', 'rentalPrice', 'deposit', 'minRentalDays', 'stock', 'minOrder', 'lowStockAt'].includes(field)) {
          product[field] = req.body[field] !== null && req.body[field] !== '' ? Number(req.body[field]) : null;
        } else {
          product[field] = req.body[field];
        }
      }
    });

    await product.save();
    await invalidateCache(
      `products:detail:${product._id}`,
      `products:seller:${req.seller._id}:*`,
      'products:catalog:*'
    );

    res.json({ success: true, product });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// DELETE /api/seller/products/:id
const deleteProduct = async (req, res) => {
  try {
    const product = await Product.findOneAndDelete({ _id: req.params.id, seller: req.seller._id });
    if (!product) return res.status(404).json({ success: false, message: 'Product not found' });

    await invalidateCache(
      `products:detail:${product._id}`,
      `products:seller:${req.seller._id}:*`,
      'products:catalog:*'
    );

    res.json({ success: true, message: 'Product deleted' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// PATCH /api/seller/products/:id/availability
const toggleAvailability = async (req, res) => {
  try {
    const product = await Product.findOne({ _id: req.params.id, seller: req.seller._id });
    if (!product) return res.status(404).json({ success: false, message: 'Product not found' });

    product.isAvailable = !product.isAvailable;
    await product.save();
    await invalidateCache(
      `products:detail:${product._id}`,
      `products:seller:${req.seller._id}:*`,
      'products:catalog:*'
    );
    res.json({ success: true, isAvailable: product.isAvailable });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// GET /api/seller/products/upload-signature
const getUploadSignature = (req, res) => {
  const apiSecret = process.env.CLOUDINARY_API_SECRET;
  const apiKey    = process.env.CLOUDINARY_API_KEY;
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
  const folder    = 'conza/products';

  if (!apiSecret || !apiKey || !cloudName) {
    return res.status(500).json({ success: false, message: 'Cloudinary not configured' });
  }

  const timestamp = Math.floor(Date.now() / 1000).toString();
  const signature = crypto
    .createHash('sha256')
    .update(`folder=${folder}&timestamp=${timestamp}${apiSecret}`)
    .digest('hex');

  res.json({ success: true, signature, timestamp, apiKey, cloudName, folder });
};

// GET /api/products/categories/materials
// SWR cache (Issue #26)
const getMaterialCategories = async (req, res) => {
  try {
    const categories = await withSWR('categories:materials:active', 300, 600, async () => {
      const docs = await MaterialCategory.find({ active: true })
        .select('name image')
        .sort({ name: 1 })
        .lean();
      return docs.map((c) => ({ id: c._id, name: c.name, image: c.image }));
    });

    res.json({
      success: true,
      categories,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// GET /api/products/categories/rentals
// SWR cache (Issue #26)
const getRentalCategories = async (req, res) => {
  try {
    const categories = await withSWR('categories:rentals:active', 300, 600, async () => {
      const docs = await RentalCategory.find({ active: true })
        .select('name image')
        .sort({ name: 1 })
        .lean();
      return docs.map((c) => ({ id: c._id, name: c.name, image: c.image }));
    });

    res.json({
      success: true,
      categories,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

module.exports = {
  getMyProducts, getPublicProducts, getProductById,
  createProduct, updateProduct, deleteProduct, toggleAvailability, getUploadSignature,
  getMaterialCategories, getRentalCategories,
};
