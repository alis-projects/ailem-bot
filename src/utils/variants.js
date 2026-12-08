import { baseSku, uniqueSku } from './variantSku';

export const variantNameKey = (value) => typeof value === 'string' ? value.trim().toLowerCase() : '';
/**
 * Variant Inventory Management Utilities
 * Handles stock tracking for color+size combinations
 */

/**
 * Generate all possible variants from colors and sizes
 * @param {Array} colors - Array of color strings
 * @param {Array} sizes - Array of size strings
 * @param {number} defaultStock - Default stock per variant
 * @returns {Array} Array of variant objects
 */
export const generateVariants = (colors = [], sizes = [], defaultStock = 0) => {
  const variants = [];

  if (colors.length === 0 || sizes.length === 0) {
    return variants;
  }

  colors.forEach(color => {
    sizes.forEach(size => {
      variants.push({
        color: color.trim(),
        size: size.trim(),
        stock: defaultStock,
        // unique within the product (KUL-5, KUL-5-2, …)
        sku: uniqueSku(generateSKU(color, size), variants.map(v => v.sku)),
        image: null // Optional: URL to variant-specific image
      });
    });
  });

  return variants;
};

/**
 * Generate SKU (Stock Keeping Unit) from color and size
 * @param {string} color - Color name
 * @param {string} size - Size name
 * @returns {string} SKU string
 */
export const generateSKU = (color, size) => baseSku(color, size);

/**
 * Find a specific variant by color and size
 * @param {Array} variants - Array of variants
 * @param {string} color - Color to find
 * @param {string} size - Size to find
 * @returns {Object|null} Variant object or null
 */
export const findVariant = (variants = [], color, size) => {
  const colorKey = variantNameKey(color);
  const sizeKey = variantNameKey(size);
  if (!Array.isArray(variants) || !colorKey || !sizeKey) return null;

  let match = null;
  for (const variant of variants) {
    if (variantNameKey(variant?.color) !== colorKey || variantNameKey(variant?.size) !== sizeKey) continue;
    // A name-only selection is safe only when it resolves to one variant.
    if (match) return null;
    match = variant;
  }
  return match;
};

/**
 * Get stock for a specific variant
 * @param {Array} variants - Array of variants
 * @param {string} color - Color
 * @param {string} size - Size
 * @returns {number} Stock count (0 if not found)
 */
export const getVariantStock = (variants = [], color, size) => {
  const variant = findVariant(variants, color, size);
  return variant ? variant.stock : 0;
};

/**
 * Update stock for a specific variant
 * @param {Array} variants - Array of variants
 * @param {string} color - Color
 * @param {string} size - Size
 * @param {number} newStock - New stock value
 * @returns {Array} Updated variants array
 */
export const updateVariantStock = (variants = [], color, size, newStock) => {
  const colorLower = color.toLowerCase();
  const sizeLower = size.toLowerCase();

  return variants.map(v => {
    const matches = v.color?.toLowerCase() === colorLower && v.size?.toLowerCase() === sizeLower;

    if (matches) {
      return { ...v, stock: newStock };
    }
    return v;
  });
};

/**
 * Update image for a specific variant
 * @param {Array} variants - Array of variants
 * @param {string} color - Color
 * @param {string} size - Size
 * @param {string} imageUrl - New image URL
 * @returns {Array} Updated variants array
 */
export const updateVariantImage = (variants = [], color, size, imageUrl) => {
  const colorLower = color.toLowerCase();
  const sizeLower = size.toLowerCase();

  return variants.map(v => {
    const matches = v.color?.toLowerCase() === colorLower && v.size?.toLowerCase() === sizeLower;

    if (matches) {
      return { ...v, image: imageUrl };
    }
    return v;
  });
};

/**
 * Decrease stock for a specific variant
 * @param {Array} variants - Array of variants
 * @param {string} color - Color
 * @param {string} size - Size
 * @param {number} quantity - Quantity to decrease
 * @returns {Array} Updated variants array
 */
export const decreaseVariantStock = (variants = [], color, size, quantity) => {
  const colorLower = color.toLowerCase();
  const sizeLower = size.toLowerCase();

  return variants.map(v => {
    const matches = v.color?.toLowerCase() === colorLower && v.size?.toLowerCase() === sizeLower;

    if (matches) {
      return { ...v, stock: Math.max(0, v.stock - quantity) };
    }
    return v;
  });
};

/**
 * Calculate total stock across all variants
 * @param {Array} variants - Array of variants
 * @returns {number} Total stock
 */
export const getTotalVariantStock = (variants = []) => {
  return variants.reduce((total, v) => total + (v.stock || 0), 0);
};

/**
 * Is the product available to buy at all? With variants: at least one
 * variant has stock (the product's own `stock` is not used — the admin form
 * leaves it at 0 for products with variants). Without variants: its stock.
 * Same rule as the server (src/lib/orderPricing.js takes variant stock).
 * @param {Object} product
 * @returns {boolean}
 */
export const isProductAvailable = (product) => {
  if (!product) return false;
  if (Array.isArray(product.variants) && product.variants.length > 0) {
    return product.variants.some(v => Number(v?.stock) > 0);
  }
  return Number(product.stock) > 0;
};

/**
 * Size to select when the buyer picks another colour: keep the current size
 * if the new colour has it in stock; otherwise the first size of the new
 * colour that is in stock (null if none).
 * @returns {{ size: string|null, kept: boolean }}
 */
export const pickSizeForColor = (variants = [], color, currentSize) => {
  const available = getAvailableSizesForColor(variants, color);
  const same = currentSize ? available.find(s => variantNameKey(s) === variantNameKey(currentSize)) : null;
  if (same) return { size: same, kept: true };
  return { size: available[0] ?? null, kept: false };
};

/**
 * Get low stock variants (stock < threshold)
 * @param {Array} variants - Array of variants
 * @param {number} threshold - Stock threshold (default: 10)
 * @returns {Array} Array of low stock variants
 */
export const getLowStockVariants = (variants = [], threshold = 10) => {
  return variants.filter(v => v.stock < threshold && v.stock > 0);
};

/**
 * Get out of stock variants
 * @param {Array} variants - Array of variants
 * @returns {Array} Array of out of stock variants
 */
export const getOutOfStockVariants = (variants = []) => {
  return variants.filter(v => v.stock === 0);
};

/**
 * Check if a variant is available
 * @param {Array} variants - Array of variants
 * @param {string} color - Color
 * @param {string} size - Size
 * @param {number} quantity - Desired quantity
 * @returns {boolean} True if available
 */
export const isVariantAvailable = (variants = [], color, size, quantity = 1) => {
  const stock = getVariantStock(variants, color, size);
  return stock >= quantity;
};

/**
 * Get available colors (colors that have stock in at least one size)
 * @param {Array} variants - Array of variants
 * @returns {Array} Array of available color strings
 */
export const getAvailableColors = (variants = []) => {
  const colorsWithStock = variants
    .filter(v => v?.stock > 0 && findVariant(variants, v.color, v.size) === v)
    .map(v => v.color);

  // Remove duplicates and filter out null/undefined
  return [...new Set(colorsWithStock)].filter(Boolean);
};

/**
 * Get available sizes for a specific color
 * @param {Array} variants - Array of variants
 * @param {string} color - Color to check
 * @returns {Array} Array of available size strings
 */
export const getAvailableSizesForColor = (variants = [], color) => {
  const colorKey = variantNameKey(color);
  if (!colorKey) return [];

  const sizesWithStock = variants
    .filter(v => variantNameKey(v?.color) === colorKey && v.stock > 0 && findVariant(variants, v.color, v.size) === v)
    .map(v => v.size);
  
  // Remove duplicates and filter out null/undefined
  return [...new Set(sizesWithStock)].filter(Boolean);
};

/**
 * Validate variants array structure
 * @param {Array} variants - Array to validate
 * @returns {boolean} True if valid
 */
export const validateVariants = (variants) => {
  if (!Array.isArray(variants)) return false;

  return variants.every(v =>
    v.color &&
    v.size &&
    typeof v.stock === 'number' &&
    v.stock >= 0
  );
};

/**
 * Merge old variants with new color/size arrays
 * Preserves stock from old variants where matches exist
 * @param {Array} oldVariants - Existing variants
 * @param {Array} newColors - New colors array
 * @param {Array} newSizes - New sizes array
 * @returns {Array} Merged variants
 */
export const mergeVariants = (oldVariants = [], newColors = [], newSizes = []) => {
  const newVariants = generateVariants(newColors, newSizes, 0);

  return newVariants.map(newV => {
    const existing = findVariant(oldVariants, newV.color, newV.size);
    return existing ? { ...newV, stock: existing.stock, image: existing.image || null } : newV;
  });
};

/**
 * Format variant for display
 * @param {Object} variant - Variant object
 * @returns {string} Formatted string
 */
export const formatVariantName = (variant) => {
  if (!variant) return '';
  return `${variant.color} - ${variant.size}`;
};

/**
 * The variant's OWN price: a positive number, or null when it has none
 * (null, empty, 0, negative or not a number). The single rule for the
 * storefront and the server (src/lib/orderPricing.js): a variant without its
 * own price is sold at the product price.
 * @param {Object} variant
 * @returns {number|null}
 */
export const ownVariantPrice = (variant) => {
  const raw = variant?.price;
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
};

/**
 * Price a variant is sold at: its own price, else the product price
 * @param {Object} variant
 * @param {number} basePrice - product (selling) price
 * @returns {number}
 */
export const effectiveVariantPrice = (variant, basePrice) => ownVariantPrice(variant) ?? basePrice;

/**
 * Get price for a specific variant
 * Falls back to product base price if variant has no own price (null/empty/0)
 * @param {Array} variants - Array of variants
 * @param {string} color - Color
 * @param {string} size - Size
 * @param {number} basePrice - Base product price to fall back to
 * @returns {number} Variant price or base price
 */
export const getVariantPrice = (variants = [], color, size, basePrice = 0) =>
  effectiveVariantPrice(findVariant(variants, color, size), basePrice);

/**
 * Update price for a specific variant
 * @param {Array} variants - Array of variants
 * @param {string} color - Color
 * @param {string} size - Size
 * @param {number} newPrice - New price value
 * @returns {Array} Updated variants array
 */
export const updateVariantPrice = (variants = [], color, size, newPrice) => {
  const colorLower = color.toLowerCase();
  const sizeLower = size.toLowerCase();

  return variants.map(v => {
    const matches = v.color?.toLowerCase() === colorLower && v.size?.toLowerCase() === sizeLower;

    if (matches) {
      return { ...v, price: newPrice };
    }
    return v;
  });
};

/**
 * Update barcode for a specific variant
 * @param {Array} variants - Array of variants
 * @param {string} color - Color
 * @param {string} size - Size
 * @param {string} barcode - Barcode value
 * @returns {Array} Updated variants array
 */
export const updateVariantBarcode = (variants = [], color, size, barcode) => {
  const colorLower = color.toLowerCase();
  const sizeLower = size.toLowerCase();

  return variants.map(v => {
    const matches = v.color?.toLowerCase() === colorLower && v.size?.toLowerCase() === sizeLower;

    if (matches) {
      return { ...v, barcode: barcode || null };
    }
    return v;
  });
};

/**
 * Find variant by barcode
 * @param {Array} variants - Array of variants
 * @param {string} barcode - Barcode to search
 * @returns {Object|null} Variant object or null
 */
/**
 * The live variant a cart line refers to: by its permanent variant_id when
 * the line has one (renames do not matter), else by colour + size (old carts).
 */
export const findCartVariant = (variants = [], item = {}) => {
  if (!Array.isArray(variants) || variants.length === 0 || !item) return null;
  if (item.variantId) {
    const id = variantNameKey(item.variantId);
    return id ? variants.find(v => variantNameKey(v?.variant_id) === id) || null : null;
  }
  return findVariant(variants, item.selectedColor, item.selectedSize);
};

export const findVariantByBarcode = (variants = [], barcode) => {
  if (!variants || variants.length === 0 || !barcode) {
    return null;
  }
  return variants.find(v => v.barcode === barcode);
};

/**
 * Get price range for variants (min and max)
 * @param {Array} variants - Array of variants
 * @param {number} basePrice - Base product price
 * @returns {Object} { min, max } price range
 */
export const getVariantPriceRange = (variants = [], basePrice = 0) => {
  if (!variants || variants.length === 0) {
    return { min: basePrice, max: basePrice };
  }

  const prices = variants
    .map(v => effectiveVariantPrice(v, basePrice))
    .filter(p => p > 0);

  if (prices.length === 0) {
    return { min: basePrice, max: basePrice };
  }

  return {
    min: Math.min(...prices),
    max: Math.max(...prices)
  };
};

/**
 * Check if variants have different prices
 * @param {Array} variants - Array of variants
 * @returns {boolean} True if variants have different prices
 */
export const hasVariantPricing = (variants = []) => {
  if (!variants || variants.length === 0) return false;

  // Only a positive own price counts (null / empty / 0 = the product price)
  return variants.some(v => ownVariantPrice(v) !== null);
};

