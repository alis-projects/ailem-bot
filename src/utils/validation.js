/**
 * Validation Utilities for API Endpoints
 * Ensures data integrity before sending to the database
 */

// Custom validation error class
class ValidationError extends Error {
  constructor(field, message) {
    super(message);
    this.name = 'ValidationError';
    this.field = field;
  }
}

/**
 * Validate a string field
 */
const validateString = (value, fieldName, { required = false, minLength = 0, maxLength = Infinity, pattern = null } = {}) => {
  if (required && (!value || (typeof value === 'string' && !value.trim()))) {
    throw new ValidationError(fieldName, `${fieldName} is required`);
  }

  if (value) {
    if (typeof value !== 'string') {
      throw new ValidationError(fieldName, `${fieldName} must be a string`);
    }

    const trimmed = value.trim();

    if (trimmed.length < minLength) {
      throw new ValidationError(fieldName, `${fieldName} must be at least ${minLength} characters`);
    }

    if (trimmed.length > maxLength) {
      throw new ValidationError(fieldName, `${fieldName} must be no more than ${maxLength} characters`);
    }

    if (pattern && !pattern.test(trimmed)) {
      throw new ValidationError(fieldName, `${fieldName} has invalid format`);
    }
  }

  return value?.trim() || null;
};

/**
 * Validate a number field
 */
const validateNumber = (value, fieldName, { required = false, min = -Infinity, max = Infinity, integer = false } = {}) => {
  if (required && (value === null || value === undefined || value === '')) {
    throw new ValidationError(fieldName, `${fieldName} is required`);
  }

  if (value !== null && value !== undefined && value !== '') {
    const num = Number(value);

    if (isNaN(num)) {
      throw new ValidationError(fieldName, `${fieldName} must be a valid number`);
    }

    if (integer && !Number.isInteger(num)) {
      throw new ValidationError(fieldName, `${fieldName} must be a whole number`);
    }

    if (num < min) {
      throw new ValidationError(fieldName, `${fieldName} must be at least ${min}`);
    }

    if (num > max) {
      throw new ValidationError(fieldName, `${fieldName} must be no more than ${max}`);
    }

    return num;
  }

  return null;
};

// ============================================
// ENTITY-SPECIFIC VALIDATORS
// ============================================

/**
 * Validate product data
 */
export const validateProduct = (product) => {
  const errors = [];

  try {
    validateString(product.name, 'name', { required: true, minLength: 1, maxLength: 200 });
  } catch (e) {
    errors.push(e.message);
  }

  try {
    validateNumber(product.price, 'price', { required: true, min: 0 });
  } catch (e) {
    errors.push(e.message);
  }

  try {
    if (product.originalPrice || product.salePrice) {
      const original = validateNumber(product.originalPrice || product.price, 'originalPrice', { min: 0 });
      const sale = validateNumber(product.salePrice || product.price, 'salePrice', { min: 0 });

      if (sale >= original) {
        errors.push('Sale price must be less than original price');
      }
    }
  } catch (e) {
    errors.push(e.message);
  }

  try {
    validateString(product.category, 'category', { required: true });
  } catch (e) {
    errors.push(e.message);
  }

  try {
    if (product.stock !== undefined) {
      validateNumber(product.stock, 'stock', { min: 0, integer: true });
    }
  } catch (e) {
    errors.push(e.message);
  }

  try {
    if (product.weight) {
      validateNumber(product.weight, 'weight', { min: 0 });
    }
  } catch (e) {
    errors.push(e.message);
  }

  if (errors.length > 0) {
    throw new ValidationError('product', errors.join('; '));
  }

  return true;
};

export const CATEGORY_NAME_MAX_LENGTH = 100;

/**
 * Normalize a category name once, the same way for create and update:
 * Unicode NFC, collapse internal whitespace, trim the ends.
 */
export const normalizeCategoryName = (name) =>
  String(name ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();

// Comparison key for duplicate detection (matches the DB index lower(btrim(name)))
export const categoryNameKey = (name) => normalizeCategoryName(name).toLowerCase();

/**
 * Validate category data. Expects an already-normalized name.
 * partial=true (updates) only checks the fields that are present.
 */
export const validateCategory = (category, { partial = false } = {}) => {
  const errors = [];

  if (!partial || category.name !== undefined) {
    try {
      validateString(category.name, 'name', { required: true, minLength: 1, maxLength: CATEGORY_NAME_MAX_LENGTH });
    } catch (e) {
      errors.push(e.message);
    }
  }

  // Image is required: categories.image is NOT NULL in the database
  if (!partial || category.image !== undefined) {
    try {
      validateString(category.image, 'image', { required: true });
    } catch (e) {
      errors.push(e.message);
    }
  }

  if (errors.length > 0) {
    throw new ValidationError('category', errors.join('; '));
  }

  return true;
};

/**
 * Image upload rules. The default matches the product-images bucket limits
 * (supabase-migrations/restrict-product-images-bucket.sql). SVG is allowed
 * because existing category icons are SVG; they are only ever rendered via
 * <img>/background-image, where embedded scripts do not run.
 */
export const IMAGE_UPLOAD_RULES = {
  default: {
    maxBytes: 10 * 1024 * 1024,
    types: ['image/jpeg', 'image/jpg', 'image/png', 'image/gif', 'image/webp', 'image/avif', 'image/svg+xml', 'image/heic', 'image/heif']
  },
  category: {
    maxBytes: 2 * 1024 * 1024,
    types: ['image/jpeg', 'image/png', 'image/webp', 'image/svg+xml']
  }
};

const EXTENSION_TYPES = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp',
  avif: 'image/avif', svg: 'image/svg+xml', heic: 'image/heic', heif: 'image/heif'
};

export const imageTypeForExtension = (ext) => EXTENSION_TYPES[String(ext || '').toLowerCase()] || '';

/**
 * Validate a file before uploading it. Throws ValidationError with an
 * Uzbek message suitable for showing to the admin.
 */
export const validateImageFile = (file, rules = IMAGE_UPLOAD_RULES.default) => {
  if (!file) throw new ValidationError('file', 'Fayl tanlanmagan');

  const ext = String(file.name || '').split('.').pop().toLowerCase();
  // Some browsers report an empty type (e.g. HEIC); fall back to the extension
  const type = file.type || EXTENSION_TYPES[ext] || '';

  if (!rules.types.includes(type)) {
    const allowed = [...new Set(rules.types.map(t => t.replace('image/', '').replace('+xml', '').toUpperCase()))].join(', ');
    throw new ValidationError('file', `Faqat rasm fayllari qabul qilinadi (${allowed})`);
  }

  if (typeof file.size === 'number' && file.size > rules.maxBytes) {
    throw new ValidationError('file', `Rasm hajmi ${Math.round(rules.maxBytes / 1024 / 1024)} MB dan oshmasligi kerak`);
  }

  return true;
};
