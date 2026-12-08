import { supabase } from '../lib/supabase';
import { duplicateSkuMessage } from '../utils/variantSku';
import {
  validateProduct,
  validateCategory,
  validateShippingRate,
  imageTypeForExtension,
  validatePickupPoint,
  validateReview,
  normalizeCategoryName,
  validateImageFile,
  IMAGE_UPLOAD_RULES
} from '../utils/validation';
import { sortCategories } from '../utils/categories';
import { withReviewStats } from '../utils/reviewStats';

// ============================================
// COMBINED RPC — single round-trip for essential data
// ============================================

// Review columns anyone may read (secure-public-reviews-and-order-status.sql):
// no user_id / order_id of the author

// Every row of an admin list. PostgREST returns at most 1000 rows per request
// (Supabase default max-rows), so a plain select silently cut the list — and
// the dashboard totals — once a table grew past it. Pages of 1000 with a
// stable order (created_at, then id) until a short page.
const PAGE_SIZE = 1000;
export async function fetchAllRows(build, { pageSize = PAGE_SIZE, maxPages = 200 } = {}) {
  const rows = [];
  for (let page = 0; page < maxPages; page++) {
    const { data, error } = await build().range(page * pageSize, page * pageSize + pageSize - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < pageSize) return rows;
  }
  throw new Error('fetchAllRows: too many rows');
}

export const PUBLIC_REVIEW_COLUMNS = 'id, product_id, user_name, rating, comment, images, verified, approved, created_at';

export const essentialDataAPI = {
  // Fetches products + categories + reviews in ONE database call
  // Saves ~1.3s by eliminating extra network round-trips
  async getAll({ lightweight = true } = {}) {
    const { data, error } = await supabase
      .rpc('get_essential_data', { lightweight });

    if (error) throw error;
    if (!data || typeof data !== 'object') throw new Error('Invalid RPC response');

    // Map products to match app field names
    const products = (data.products || []).map(product => ({
      ...product,
      category: product.category_name,
      originalPrice: product.original_price,
      reviewCount: product.review_count,
      variants: product.variants || [],
      ...(product.a_plus_content !== undefined && { aPlusContent: product.a_plus_content }),
      ...(product.uzum_url !== undefined && { uzumUrl: product.uzum_url }),
    }));

    // Map reviews to match app field names
    const reviews = (data.reviews || []).map(review => ({
      ...review,
      productName: review.product_name || "Noma'lum mahsulot",
      productImage: review.product_image || null,
      date: review.created_at ? new Date(review.created_at).toISOString() : new Date().toISOString(),
      userId: review.user_id,
      productId: review.product_id,
      orderId: review.order_id,
      userName: review.user_name,
      createdAt: review.created_at
    }));

    // Attach approved reviews to each product
    const approvedReviews = reviews.filter(r => r.approved);
    products.forEach(product => {
      product.reviews = approvedReviews
        .filter(r => r.product_id === product.id)
        .map(r => ({
          id: r.id,
          userName: r.user_name,
          rating: r.rating,
          comment: r.comment,
          images: Array.isArray(r.images) ? r.images : [],
          verified: r.verified === true,
          date: r.created_at?.split('T')[0],
          approved: r.approved
        }));
    });
    // rating / reviewCount from the approved reviews (products.rating / review_count are not kept up to date)
    products.forEach((product, k) => { products[k] = withReviewStats(product); });

    return {
      products,
      categories: data.categories || [],
      reviews
    };
  }
};

// ============================================
// CATEGORIES API
// ============================================

// A Postgres SQLSTATE (5 chars) or PostgREST "PGRST..." code means the server
// answered, so the write definitely did or did not happen. Anything else
// (network failure, timeout, gateway error) leaves the outcome unknown.
export const isDefinitiveError = (error) =>
  !!error && (
    error.definitive === true ||
    error.name === 'ValidationError' ||
    /^[0-9A-Z]{5}$/.test(error.code || '') ||
    /^PGRST/.test(error.code || '')
  );

const tagged = (message, code, cause, definitive = true) =>
  Object.assign(new Error(message), { code, cause, definitive });

// Map Supabase/Postgres errors from category writes to messages the admin can act on
const categoryWriteError = (error) => {
  if (!error) return error;
  const text = `${error.message || ''} ${error.details || ''}`;
  if (error.code === 'PGRST202' || error.code === '42883') {
    return tagged('Ma\'lumotlar bazasi yangilanmagan: add-category-integrity.sql migratsiyasini ishga tushiring.', 'migration_required', error);
  }
  if (error.code === '23505') return tagged('Bunday nomli kategoriya allaqachon mavjud', 'category_duplicate', error);
  if (error.code === '23503' || text.includes('category_in_use')) {
    return tagged('Kategoriyada mahsulotlar bor. Avval ularni boshqa kategoriyaga o\'tkazing.', 'category_in_use', error);
  }
  if (error.code === '42501') return tagged('Ruxsat yo\'q: kategoriyalarni faqat administratorlar o\'zgartira oladi.', 'category_forbidden', error);
  // Stale data is raised as PT409 (PostgREST turns it into HTTP 409). Never use
  // 40001 for this: PostgREST does not return it as a normal error (the local
  // staging run got a 504 gateway timeout), which would look like an unknown outcome.
  if (error.code === 'PT409' || error.code === '40001' || /category(_order)?_stale/.test(text)) return tagged('Kategoriyalar boshqa joyda o\'zgartirilgan. Ma\'lumotlar yangilandi — qayta urinib ko\'ring.', 'category_stale', error);
  if (error.code === 'P0002') return tagged('Kategoriya topilmadi', 'category_not_found', error);
  // The save's operation id was already resolved (e.g. reported aborted): it was not applied
  if (error.code === '55000') return tagged('Kategoriya saqlanmadi. Qayta urinib ko\'ring.', 'category_not_saved', error);
  // .single() matched no row: missing id, or the UPDATE was filtered by RLS
  if (error.code === 'PGRST116') return tagged('Kategoriya topilmadi yoki o\'zgartirishga ruxsat yo\'q', 'category_not_updated', error);
  if (error.code === '22023' || error.code === '23514') return tagged('Kategoriya ma\'lumotlari noto\'g\'ri', 'category_invalid', error);
  if (isDefinitiveError(error)) return Object.assign(error, { definitive: true });
  return tagged('Server javobi olinmadi: amal bajarilgan-bajarilmagani noma\'lum.', 'outcome_unknown', error, false);
};

const normalizeCategoryInput = (input) => {
  const out = {};
  if (input.name !== undefined) out.name = normalizeCategoryName(input.name);
  if (input.image !== undefined) out.image = typeof input.image === 'string' ? input.image.trim() : input.image;
  if (input.visible !== undefined) out.visible = input.visible;
  if (input.sort_order !== undefined) out.sort_order = input.sort_order;
  return out;
};

export const categoriesAPI = {
  // Get all categories
  async getAll() {
    const { data, error } = await supabase
      .from('categories')
      .select('*')
      .order('created_at', { ascending: true });

    if (error) throw error;
    return sortCategories(data || []);
  },

  // Create (no id) or update a category through the admin_save_category RPC:
  // one transaction that also moves products on a rename. `opId` is a
  // client-generated UUID recorded in the same transaction, so an uncertain
  // outcome can later be resolved with resolveWrite(opId). `expectedName`
  // (updates) rejects edits based on stale data.
  async save({ opId, id = null, name, image, expectedName = null }) {
    const row = normalizeCategoryInput({ name, image });
    validateCategory(row);
    if (!opId) throw tagged('Operatsiya identifikatori yo\'q', 'category_invalid', null);

    const { data, error } = await supabase.rpc('admin_save_category', {
      p_op_id: opId,
      p_id: id,
      p_name: row.name,
      p_image: row.image,
      p_expected_name: expectedName
    });

    if (error) throw categoryWriteError(error);
    const saved = Array.isArray(data) ? data[0] : data;
    if (!saved?.id) throw tagged('Server javobi noto\'g\'ri: natija noma\'lum.', 'outcome_unknown', null, false);
    return saved;
  },

  // Definitive outcome of a save: 'committed' | 'aborted'. Waits on the server
  // while that save is still running. Anything else (network error, timeout,
  // odd answer) is 'unknown' — the caller must keep treating it as uncertain.
  async resolveWrite(opId) {
    try {
      const { data, error } = await supabase.rpc('resolve_category_write', { p_op_id: opId });
      if (error || (data !== 'committed' && data !== 'aborted')) return 'unknown';
      return data;
    } catch {
      return 'unknown';
    }
  },

  // Delete category — fails if no row was deleted (missing id or blocked by RLS)
  async delete(id) {
    const { data, error } = await supabase
      .from('categories')
      .delete()
      .eq('id', id)
      .select('id');

    if (error) throw categoryWriteError(error);
    if (!data || data.length === 0) {
      throw tagged('Kategoriya topilmadi yoki o\'chirishga ruxsat yo\'q', 'category_not_deleted', null);
    }
  },

  // Toggle category visibility
  async toggleVisibility(id, visible) {
    const { data, error } = await supabase
      .from('categories')
      .update({ visible })
      .eq('id', id)
      .select()
      .single();

    if (error) throw categoryWriteError(error);
    return data;
  },

  // Persist a full display order in one call. The RPC rejects missing,
  // duplicate, stale or forbidden ids and returns the number of rows updated.
  async reorder(orderedIds) {
    const { data, error } = await supabase.rpc('reorder_categories', { p_ids: orderedIds });
    if (error) throw categoryWriteError(error);
    if (data !== orderedIds.length) {
      throw tagged('Tartib saqlanganini tasdiqlab bo\'lmadi.', 'outcome_unknown', null, false);
    }
    return data;
  },

  // Number of products assigned to a category (membership is by category_name)
  async countProducts(categoryName) {
    const { count, error } = await supabase
      .from('products')
      .select('id', { count: 'exact', head: true })
      .eq('category_name', categoryName);

    if (error) throw error;
    return count || 0;
  }
};

// ============================================
// PRODUCTS API
// ============================================

// A product save refused by the database because a pending payment holds
// stock of a variant that the save renames or removes
// (supabase-migrations/protect-reserved-variants.sql).
export function productSaveError(error) {
  if (error?.message === 'duplicate_variant_sku') {
    let dups = [];
    try { dups = JSON.parse(error.details || '[]'); } catch { dups = []; }
    const message = dups.length
      ? `Saqlanmadi: ${duplicateSkuMessage(dups)}`
      : "Saqlanmadi: bitta mahsulot ichida ikki variantning SKU'si bir xil.";
    return Object.assign(new Error(message), { code: 'duplicate_variant_sku', duplicates: dups, cause: error });
  }
  if (error?.message !== 'reserved_variant_changed') return error;
  let held = [];
  try { held = JSON.parse(error.details || '[]'); } catch { held = []; }
  const variants = [...new Set(held.filter(h => h.color && h.size).map(h => `${h.color} / ${h.size}`))];
  const orders = [...new Set(held.map(h => h.order).filter(Boolean))];
  const message = variants.length
    ? `Saqlanmadi: ${variants.map(v => `«${v}»`).join(', ')} varianti to'lov kutilayotgan buyurtma uchun band qilingan${orders.length ? ` (${orders.join(', ')})` : ''}. To'lov yakunlanmaguncha yoki bekor qilinmaguncha bu variantning nomini o'zgartirib yoki o'chirib bo'lmaydi. Narx, ombor va boshqa maydonlarni o'zgartirish mumkin.`
    : "Saqlanmadi: bu mahsulot to'lov kutilayotgan buyurtma uchun band qilingan. To'lov yakunlanmaguncha yoki bekor qilinmaguncha uni o'chirib bo'lmaydi.";
  return Object.assign(new Error(message), { code: 'reserved_variant_changed', variants, orders, cause: error });
}

// Admin product writes (add-product-admin-rpcs.sql): the change and its
// «Audit tarixi» row in ONE transaction. A refused or failed call leaves the
// product as it was and writes no journal row.
async function productRpc(fn, args) {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) {
    if (error.code === 'PGRST202' || /Could not find the function/i.test(error.message || '')) {
      throw Object.assign(new Error("Ma'lumotlar bazasi yangilanmagan: add-product-admin-rpcs.sql migratsiyasini ishga tushiring. Mahsulot saqlanmadi."), { code: 'migration_required' });
    }
    throw productSaveError(error);
  }
  const result = data?.result;
  if (result === 'ok') return data;
  if (result === 'stale') {
    throw Object.assign(new Error("Mahsulot siz ochganingizdan keyin o'zgargan (masalan, buyurtma uchun ombor band qilingan yoki boshqa admin saqlagan). Saqlanmadi: formani yopib, qayta oching."), { code: 'product_stale' });
  }
  if (result === 'forbidden') throw Object.assign(new Error("Ruxsat yo'q: administrator sifatida qayta kiring. Mahsulot saqlanmadi."), { code: 'forbidden' });
  if (result === 'not_found') throw Object.assign(new Error("Mahsulot topilmadi — u boshqa joyda o'chirilgan bo'lishi mumkin."), { code: 'product_not_found' });
  if (result === 'invalid') throw Object.assign(new Error(`Saqlanmadi: noto'g'ri maydonlar (${(data.errors || []).join(', ')}).`), { code: 'invalid', fields: data.errors || [] });
  throw Object.assign(new Error('Saqlanmadi: serverdan kutilmagan javob.'), { code: 'unknown' });
}

export const productsAPI = {
  // Get all products (accepts optional pre-fetched reviews to avoid duplicate fetch)
  async getAll(preloadedReviews, { lightweight = true } = {}) {
    // Lightweight: exclude heavy columns not needed for browsing/cart
    // Full: needed for admin panel editing (description, a_plus_content, images)
    const columns = lightweight
      ? 'id, name, price, original_price, image, stock, weight, category_name, material, colors, sizes, tags, badge, visible, variants, volume_pricing, rating, review_count, barcode, created_at'
      : '*';

    const { data: products, error } = await supabase
      .from('products')
      .select(columns)
      .order('created_at', { ascending: false });

    if (error) throw error;

    // Use pre-fetched reviews if provided, otherwise fetch them
    let reviews = preloadedReviews;
    if (!reviews) {
      const { data: reviewsData, error: reviewsError } = await supabase
        .from('reviews')
        .select(PUBLIC_REVIEW_COLUMNS)
        .eq('approved', true);

      if (reviewsError) console.error('Failed to fetch reviews:', reviewsError);
      reviews = reviewsData || [];
    }

    // Map database fields to match app expectations
    return products.map(product => {
      const productReviews = reviews?.filter(r => r.product_id === product.id) || [];

      return withReviewStats({
        ...product,
        category: product.category_name,
        originalPrice: product.original_price,
        reviewCount: product.review_count,
        variants: product.variants || [],
        ...(product.a_plus_content !== undefined && { aPlusContent: product.a_plus_content }),
        ...(product.uzum_url !== undefined && { uzumUrl: product.uzum_url }),
        reviews: productReviews.map(r => ({
          id: r.id,
          userName: r.user_name,
          rating: r.rating,
          comment: r.comment,
          images: Array.isArray(r.images) ? r.images : [],
          verified: r.verified === true,
          date: r.created_at?.split('T')[0],
          approved: r.approved
        }))
      });
    });
  },

  // Get single product
  async getById(id) {
    const { data, error } = await supabase
      .from('products')
      .select('*')
      .eq('id', id)
      .single();

    if (error) throw error;

    // Fetch reviews for this product
    const { data: reviews, error: reviewsError } = await supabase
      .from('reviews')
      .select(PUBLIC_REVIEW_COLUMNS)
      .eq('product_id', id)
      .eq('approved', true);

    if (reviewsError) console.error('Failed to fetch reviews:', reviewsError);

    // Map database fields to match app expectations
    // (rating / reviewCount from the approved reviews below)
    return withReviewStats({
      ...data,
      category: data.category_name,
      originalPrice: data.original_price,
      aPlusContent: data.a_plus_content,
      uzumUrl: data.uzum_url,
      variants: data.variants || [],
      reviews: (reviews || []).map(r => ({
        id: r.id,
        userName: r.user_name,
        rating: r.rating,
        comment: r.comment,
        images: Array.isArray(r.images) ? r.images : [],
        verified: r.verified === true,
        date: r.created_at?.split('T')[0],
        approved: r.approved
      }))
    });
  },

  // Create product
  //   meta: journal extras, e.g. { copied_from_id, copied_from_name } for «Nusxa»
  async create(product, { meta } = {}) {
    // Validate product data
    validateProduct(product);

    // Transform app fields to database fields
    const dbProduct = {
      name: product.name,
      description: product.description || null,
      price: product.price,
      original_price: product.originalPrice || (product.salePrice ? product.price : null),
      category_name: product.category,
      image: product.imageUrl || product.image,
      images: product.images || [],
      stock: product.stock || 0,
      weight: product.weight || null,
      badge: product.badge || null,
      material: product.material || null,
      colors: product.colors || [],
      sizes: product.sizes || [],
      tags: product.tags || [],
      variants: product.variants || [],
      volume_pricing: product.volume_pricing || null,
      barcode: product.barcode || null,
      uzum_url: product.uzumUrl || null,
      a_plus_content: product.aPlusContent || null,
      rating: 0,
      review_count: 0
    };

    // rating / review_count: column defaults (counted from approved reviews)
    delete dbProduct.rating;
    delete dbProduct.review_count;
    const { product: data } = await productRpc('admin_save_product', {
      p_id: null, p_data: dbProduct, p_expected_updated_at: null, p_meta: meta || {}
    });

    // Map database fields back to match app expectations
    return {
      ...data,
      category: data.category_name,
      originalPrice: data.original_price,
      reviewCount: data.review_count,
      variants: data.variants || [],
      uzumUrl: data.uzum_url,
      aPlusContent: data.a_plus_content,
      reviews: []
    };
  },

  // Update product
  async update(id, updates, { expectedUpdatedAt } = {}) {
    // Transform app fields to database fields
    const dbUpdates = {};

    if (updates.name !== undefined) dbUpdates.name = updates.name;
    if (updates.description !== undefined) dbUpdates.description = updates.description;
    if (updates.price !== undefined) dbUpdates.price = updates.price;
    if (updates.originalPrice !== undefined) dbUpdates.original_price = updates.originalPrice;
    if (updates.category !== undefined) dbUpdates.category_name = updates.category;
    if (updates.imageUrl !== undefined) dbUpdates.image = updates.imageUrl;
    if (updates.image !== undefined) dbUpdates.image = updates.image;
    if (updates.images !== undefined) dbUpdates.images = updates.images;
    if (updates.stock !== undefined) dbUpdates.stock = updates.stock;
    if (updates.weight !== undefined) dbUpdates.weight = updates.weight;
    if (updates.badge !== undefined) dbUpdates.badge = updates.badge;
    if (updates.material !== undefined) dbUpdates.material = updates.material;
    if (updates.colors !== undefined) dbUpdates.colors = updates.colors;
    if (updates.sizes !== undefined) dbUpdates.sizes = updates.sizes;
    if (updates.tags !== undefined) dbUpdates.tags = updates.tags;
    if (updates.variants !== undefined) dbUpdates.variants = updates.variants;
    if (updates.volume_pricing !== undefined) dbUpdates.volume_pricing = updates.volume_pricing;
    if (updates.barcode !== undefined) dbUpdates.barcode = updates.barcode;
    if (updates.uzumUrl !== undefined) dbUpdates.uzum_url = updates.uzumUrl;
    if (updates.aPlusContent !== undefined) dbUpdates.a_plus_content = updates.aPlusContent;

    // Wrap in try-catch with manual timeout tracking
    let timeoutId;
    let timedOut = false;

    const timeoutPromise = new Promise((_, reject) => {
      timeoutId = setTimeout(() => {
        timedOut = true;
        reject(new Error('Mahsulotni yangilash vaqti tugadi (60 soniya). Iltimos, qayta urinib ko\'ring.'));
      }, 60000);
    });

    try {
      // Optimistic concurrency: with expectedUpdatedAt the row is written only
      // if nobody changed it since the form loaded it (payments change stock
      // and bump updated_at), so stale stock is never written back.
      const updatePromise = productRpc('admin_save_product', {
        p_id: id, p_data: dbUpdates, p_expected_updated_at: expectedUpdatedAt || null, p_meta: {}
      });
      const result = await Promise.race([updatePromise, timeoutPromise]);
      clearTimeout(timeoutId);
      const data = result.product;

      // Fetch reviews (skip if main update timed out)
      let reviews = [];
      try {
        const reviewsResult = await Promise.race([
          supabase.from('reviews').select(PUBLIC_REVIEW_COLUMNS).eq('product_id', id).eq('approved', true),
          new Promise((resolve) => setTimeout(() => resolve({ data: [], error: null }), 10000))
        ]);
        reviews = reviewsResult.data || [];
      } catch (e) {
        console.error('Failed to fetch reviews:', e);
      }

      // Map database fields to match app expectations. rating / reviewCount
      // from the approved reviews, like getAll / getById (products.rating /
      // review_count are not kept up to date: a save showed 0 stars).
      return withReviewStats({
        ...data,
        category: data.category_name,
        originalPrice: data.original_price,
        variants: data.variants || [],
        uzumUrl: data.uzum_url,
        aPlusContent: data.a_plus_content,
        reviews: (reviews || []).map(r => ({
          id: r.id,
          userName: r.user_name,
          rating: r.rating,
          comment: r.comment,
          images: Array.isArray(r.images) ? r.images : [],
          verified: r.verified === true,
          date: r.created_at?.split('T')[0],
          approved: r.approved
        }))
      });
    } catch (err) {
      clearTimeout(timeoutId);
      throw err;
    }
  },

  // Delete product. Throws unless a row was really deleted (RLS or an already
  // deleted product return no error and no row): callers log only real deletes.
  async delete(id) {
    try {
      await productRpc('admin_delete_product', { p_id: id });
    } catch (e) {
      if (e.code === 'product_not_found' || e.code === 'forbidden') {
        throw Object.assign(new Error('Mahsulot o\'chirilmadi: u topilmadi yoki ruxsat yo\'q'), { code: 'product_not_deleted', cause: e });
      }
      throw e;
    }
  },

  // Toggle product visibility
  async toggleVisibility(id, visible) {
    const { product: data } = await productRpc('admin_set_product_visible', { p_id: id, p_visible: visible === true });

    // Map database fields back to app format
    return {
      ...data,
      category: data.category_name,
      originalPrice: data.original_price,
      reviewCount: data.review_count,
      variants: data.variants || [],
      uzumUrl: data.uzum_url,
      aPlusContent: data.a_plus_content
    };
  },

  // Get product by barcode (for cashier scanner)
  // Searches both product-level barcode and variant barcodes
  async getByBarcode(barcode) {
    // First, try to find by product-level barcode
    const { data: productByBarcode, error: productError } = await supabase
      .from('products')
      .select('*')
      .eq('barcode', barcode)
      .maybeSingle();

    if (productError && productError.code !== 'PGRST116') {
      throw productError;
    }

    if (productByBarcode) {
      return {
        ...productByBarcode,
        category: productByBarcode.category_name,
        originalPrice: productByBarcode.original_price,
        reviewCount: productByBarcode.review_count,
        variants: productByBarcode.variants || [],
        reviews: [],
        matchedVariant: null // No specific variant matched
      };
    }

    // If not found, search in variant barcodes
    // Get all products that have variants with barcodes
    const { data: allProducts, error: allError } = await supabase
      .from('products')
      .select('*')
      .not('variants', 'eq', '[]');

    if (allError) throw allError;

    // Search through variants for matching barcode
    for (const product of allProducts || []) {
      const variants = product.variants || [];
      const matchedVariant = variants.find(v => v.barcode === barcode);

      if (matchedVariant) {
        return {
          ...product,
          category: product.category_name,
          originalPrice: product.original_price,
          reviewCount: product.review_count,
          variants: variants,
          reviews: [],
          matchedVariant: matchedVariant // Include the matched variant info
        };
      }
    }

    // Not found anywhere
    return null;
  },

  // Update product barcode
  async updateBarcode(id, barcode) {
    const { data, error } = await supabase
      .from('products')
      .update({ barcode })
      .eq('id', id)
      .select()
      .single();

    if (error) throw error;
    return data;
  }
};

// ============================================
// USERS API
// ============================================

export const usersAPI = {
  // Helper function to map database fields to app format
  _mapUserFromDB(user) {
    return {
      ...user,
      telegramId: user.telegram_id,
      photoUrl: user.photo_url,
      bonusPoints: user.bonus_points,
      referralCode: user.referral_code,
      referredBy: user.referred_by,
      totalOrders: user.total_orders,
      role: user.role || 'customer',
      createdAt: user.created_at,
      updatedAt: user.updated_at
    };
  },

  // Get user by ID
  async getById(userId) {
    const { data, error } = await supabase
      .from('users')
      .select('*')
      .eq('id', userId)
      .single();

    if (error) {
      if (error.code === 'PGRST116') return null; // Not found
      throw error;
    }
    return this._mapUserFromDB(data);
  },

  // Get the CALLER'S OWN user row (server, session cookie).
  // The signed-in customer's own row, through the server (/api/me) which takes
  // the identity from the httpOnly session cookie — customers never read
  // `users` directly (RLS: admin only, secure-users.sql). null when signed out.
  async getSelf() {
    const res = await fetch('/api/me', { credentials: 'same-origin', cache: 'no-store' });
    if (res.status === 401) return null;
    if (!res.ok) throw new Error(`me: ${res.status}`);
    const { user } = await res.json();
    return user ? this._mapUserFromDB(user) : null;
  },

  // Change the signed-in customer's own cart / favorites / phone / referredBy
  // (the only fields the server accepts). Throws on refusal.
  async updateSelf(fields) {
    const res = await fetch('/api/me', {
      method: 'PATCH',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(fields)
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(json.message || `me: ${res.status}`);
      err.code = json.error;
      err.status = res.status;
      throw err;
    }
    return json.user ? this._mapUserFromDB(json.user) : null;
  },

  // Get or create user by email or phone
  async getOrCreateByEmailOrPhone(userData) {
    // Try to find existing user by email or phone
    let query = supabase.from('users').select('*');

    if (userData.email) {
      query = query.eq('email', userData.email);
    } else if (userData.phone) {
      query = query.eq('phone', userData.phone);
    } else {
      throw new Error('Email or phone is required');
    }

    const { data: existingUser } = await query.maybeSingle();

    if (existingUser) return this._mapUserFromDB(existingUser);

    // Create new user
    const newUser = {
      name: userData.name,
      email: userData.email || null,
      phone: userData.phone || null,
      username: userData.username || userData.email || userData.phone,
      referral_code: userData.referralCode,
      bonus_points: 0,
      total_orders: 0
    };

    const { data, error } = await supabase
      .from('users')
      .insert([newUser])
      .select()
      .single();

    if (error) throw error;
    return this._mapUserFromDB(data);
  },

  // Get or create user by Telegram ID (legacy, keeping for compatibility)
  async getOrCreate(telegramUser) {
    // Try to get existing user
    const { data: existingUser } = await supabase
      .from('users')
      .select('*')
      .eq('telegram_id', telegramUser.telegramId)
      .maybeSingle();

    if (existingUser) {
      // Update existing user with latest Telegram data (name, photo, username might have changed)
      const updates = {
        name: telegramUser.name,
        username: telegramUser.username || existingUser.username,
        photo_url: telegramUser.photoUrl || existingUser.photo_url
      };

      const { data: updatedUser, error: updateError } = await supabase
        .from('users')
        .update(updates)
        .eq('id', existingUser.id)
        .select()
        .single();

      if (updateError) {
        console.error('Failed to update user:', updateError);
        return this._mapUserFromDB(existingUser); // Return existing user if update fails
      }

      return this._mapUserFromDB(updatedUser);
    }

    // Create new user
    const newUser = {
      telegram_id: telegramUser.telegramId,
      name: telegramUser.name,
      phone: telegramUser.phone || '',
      username: telegramUser.username || '',
      photo_url: telegramUser.photoUrl || '',
      referral_code: telegramUser.referralCode,
      referred_by: telegramUser.referredBy || null,
      bonus_points: 0,
      total_orders: 0
    };

    const { data, error } = await supabase
      .from('users')
      .insert([newUser])
      .select()
      .single();

    if (error) throw error;
    return this._mapUserFromDB(data);
  },

  // Admin: one customer's bonus account for the card in «Foydalanuvchilar» —
  // the whole bonus history, the debts and the numbers of the orders they
  // refer to. bonus_history / bonus_debts are readable by admins only (RLS);
  // for anyone else this returns empty lists.
  async getBonusAccount(userId, { limit = 1000 } = {}) {
    const [hRes, dRes] = await Promise.all([
      supabase.from('bonus_history')
        .select('id, kind, amount, balance_after, debt_id, debt_remaining_after, order_id, source, reason, actor, created_at')
        .eq('user_id', userId)
        .order('id', { ascending: true })
        .limit(limit + 1),
      supabase.from('bonus_debts')
        .select('id, order_id, role, amount, remaining, created_at')
        .eq('user_id', userId)
        .order('created_at', { ascending: true })
    ]);
    if (hRes.error) throw hRes.error;
    if (dRes.error) throw dRes.error;
    const complete = (hRes.data || []).length <= limit;
    const history = (hRes.data || []).slice(0, limit);
    const debts = dRes.data || [];
    const ids = [...new Set([...history.map(h => h.order_id), ...debts.map(d => d.order_id)].filter(Boolean))];
    let orderNumbers = {};
    if (ids.length) {
      const uuids = ids.filter(id => /^[0-9a-f-]{36}$/i.test(id));
      const res = uuids.length ? await supabase.from('orders').select('id, order_number').in('id', uuids) : { data: [] };
      if (res.error) throw res.error;
      orderNumbers = Object.fromEntries((res.data || []).map(o => [o.id, o.order_number]));
    }
    return { history, debts, orderNumbers, complete };
  },

  // Admin: change a customer's bonus balance by `delta` (server checks admin
  // rights, never below 0, one transaction). Returns { result, old, new }.
  async adjustBonus(userId, delta, reason) {
    const { data, error } = await supabase.rpc('admin_adjust_bonus', {
      p_user_id: userId, p_delta: delta, p_reason: reason || null
    });
    if (error) throw error;
    return data;
  },

  // The signed-in customer's own favorites / cart (through /api/me)
  async updateFavorites(_userId, favorites) {
    return this.updateSelf({ favorites });
  },

  async updateCart(_userId, cart) {
    return this.updateSelf({ cart });
  },

  // Get all users (admin)
  async getAll() {
    const data = await fetchAllRows(() => supabase.from('users').select('*').order('created_at', { ascending: false }).order('id'));
    return data.map(user => this._mapUserFromDB(user));
  },

  // Get user by ID (duplicate method, keeping for compatibility)
  async getById(userId) {
    const { data, error } = await supabase
      .from('users')
      .select('*')
      .eq('id', userId)
      .single();

    if (error) throw error;
    return this._mapUserFromDB(data);
  },

  // Update user data
  async update(userId, updates) {
    const { data, error } = await supabase
      .from('users')
      .update(updates)
      .eq('id', userId)
      .select()
      .single();

    if (error) throw error;
    return this._mapUserFromDB(data);
  },

  // Add favorite product
  async addFavorite(userId, productId) {
    // Get current favorites
    const user = await this.getById(userId);
    const favorites = user.favorites || [];

    if (!favorites.includes(productId)) {
      favorites.push(productId);
      return await this.update(userId, { favorites });
    }

    return user;
  },

  // Remove favorite product
  async removeFavorite(userId, productId) {
    const user = await this.getById(userId);
    const favorites = (user.favorites || []).filter(id => id !== productId);
    return await this.update(userId, { favorites });
  },

  // Increment referral count
  async incrementReferrals(userId) {
    const user = await this.getById(userId);
    const referrals = (user.referrals || 0) + 1;
    return await this.update(userId, { referrals });
  },

  // Get user by referral code
  async getByReferralCode(referralCode) {
    const { data, error } = await supabase
      .from('users')
      .select('*')
      .eq('referral_code', referralCode)
      .single();

    if (error) {
      if (error.code === 'PGRST116') {
        // No user found with this referral code
        return null;
      }
      throw error;
    }
    return data;
  },

  // Admin: change a user's role on the server (admin_set_user_role): admin
  // check, only 'customer' / 'cashier', and the «Audit tarixi» entry is written
  // in the same transaction — if it cannot be written the role stays.
  // Returns { role, previous, changed }; throws with .code when refused.
  async updateRole(userId, role) {
    const { data, error } = await supabase.rpc('admin_set_user_role', { p_user_id: userId, p_role: role });
    if (error) {
      const err = new Error(error.message || 'role_failed');
      err.code = 'server_error';
      err.cause = error;
      throw err;
    }
    if (data?.result === 'ok' || data?.result === 'unchanged') {
      return { role: data.new, previous: data.old, changed: data.result === 'ok' };
    }
    const err = new Error(`role_${data?.result || 'failed'}`);
    err.code = data?.result || 'failed';
    throw err;
  },

  // Get users by role
  async getByRole(role) {
    const { data, error } = await supabase
      .from('users')
      .select('*')
      .eq('role', role)
      .order('created_at', { ascending: false });

    if (error) throw error;
    return (data || []).map(user => this._mapUserFromDB(user));
  },

  // Get all cashiers
  async getCashiers() {
    return this.getByRole('cashier');
  }
};

// ============================================
// CHECKOUT (server-priced customer orders)
// ============================================

// Customer orders are priced and stored by app/api/orders (service role).
// The browser sends ids, quantities and the delivery choice only.
export class CheckoutError extends Error {
  constructor(code, message, status, quote, details) {
    super(message || code);
    this.name = 'CheckoutError';
    this.code = code;
    this.status = status;
    this.quote = quote || null;
    this.details = details || null;
  }
}

async function postOrders(payload) {
  let res;
  try {
    res = await fetch('/api/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
  } catch (e) {
    throw new CheckoutError('NETWORK', "Tarmoq xatosi. Qayta urinib ko'ring", 0);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new CheckoutError(data.error || 'SERVER_ERROR', data.message, res.status, data.quote, data.details);
  return data;
}

export const checkoutAPI = {
  // request: { userId, items: [{productId, color, size, quantity}], delivery, useBonusPoints }
  async quote(request) {
    const { quote } = await postOrders({ ...request, mode: 'quote' });
    return quote;
  },
  // Stores the order only if expectedTotal equals the server total;
  // otherwise throws CheckoutError('TOTAL_MISMATCH') carrying the new quote.
  async create(request, expectedTotal) {
    const { order } = await postOrders({ ...request, mode: 'create', expectedTotal });
    return order;
  }
};

// Build the checkout request from cart items and checkout form data
// account: 'user' for a signed-in customer — the server takes the identity
// from the httpOnly session cookie, never from an id in this request.
export function buildCheckoutRequest(user, cartItems, checkoutData) {
  return {
    account: user && !user.isGuest && user.telegramId ? 'user' : 'guest',
    items: (cartItems || []).map(item => ({
      productId: item.id,
      // permanent variant id when the cart line has one; old saved carts send
      // only colour/size and the server resolves them by name
      ...(item.variantId ? { variantId: item.variantId } : {}),
      color: item.selectedColor || null,
      size: item.selectedSize || null,
      quantity: item.quantity
    })),
    delivery: {
      courier: checkoutData?.courier,
      pickupPointId: checkoutData?.pickupPoint?.id ?? null,
      district: checkoutData?.district || null,
      address: checkoutData?.address || null,
      // BTS: region / city chosen for the price estimate (display only)
      ...(checkoutData?.btsCityCode ? { region: checkoutData.region || null, city: checkoutData.city || null, btsCityCode: checkoutData.btsCityCode } : {}),
      fullName: checkoutData?.fullName,
      phone: checkoutData?.phone
    },
    useBonusPoints: !!checkoutData?.useBonusPoints
  };
}

// ============================================
// ORDERS API
// ============================================

export const ordersAPI = {
  // Pending orders' numbers and items, fresh from the database (admin only).
  // Used before renaming a variant that unpaid orders may still refer to.
  async getPendingItems() {
    const { data, error } = await supabase
      .from('orders')
      .select('order_number, status, items')
      .eq('status', 'pending');
    if (error) throw error;
    return (data || []).map(o => ({ id: o.order_number, orderNumber: o.order_number, status: o.status, items: o.items }));
  },

  // Helper function to map database fields to app format
  _mapOrderFromDB(order) {
    return {
      ...order,
      // Keep database UUID as dbId for updates
      dbId: order.id,
      // Map order_number to id for display
      id: order.order_number || order.id,
      orderNumber: order.order_number,
      userId: order.user_id,
      userTelegramId: order.user_telegram_id, // Map Telegram ID for notifications
      userName: order.user_name,
      userPhone: order.user_phone,
      deliveryInfo: order.delivery_info,
      bonusDiscount: order.bonus_discount,
      bonusPointsUsed: order.bonus_points_used,
      deliveryFee: order.delivery_fee,
      paymeOrderId: order.payme_order_id,
      paymeTransactionId: order.payme_transaction_id,
      paymeState: order.payme_state ?? null,
      // Refund of a paid order (add-payme-refund.sql)
      refundedAt: order.refunded_at || null,
      refund: order.refund || null,
      returnReceivedAt: order.return_received_at || null,
      // Set by reconcile_payment_reservations(): check this order in the
      // Payme merchant cabinet (stock and bonus stay reserved until then)
      paymeReviewRequiredAt: order.payme_review_required_at || null,
      paymeReviewReason: order.payme_review_reason || null,
      clickOrderId: order.click_order_id,
      // Cash/POS payment fields
      paymentMethod: order.payment_method,
      cashReceived: order.cash_received,
      changeGiven: order.change_given,
      cashierId: order.cashier_id,
      cashierName: order.cashier_name,
      walkInCustomerId: order.walk_in_customer_id,
      walkInCustomerName: order.walk_in_customer_name,
      walkInCustomerPhone: order.walk_in_customer_phone,
      date: order.date || (order.created_at ? new Date(order.created_at).toISOString().split('T')[0] : ''),
      createdAt: order.created_at
    };
  },

  // Get all orders
  async getAll() {
    const data = await fetchAllRows(() => supabase.from('orders').select('*').order('created_at', { ascending: false }).order('id'));

    console.log('📦 Orders fetched from database (first 3):',
      (data || []).slice(0, 3).map(o => ({
        order_number: o.order_number,
        payment_method: o.payment_method,
        status: o.status
      }))
    );

    const mapped = (data || []).map(order => this._mapOrderFromDB(order));

    console.log('📦 Orders after mapping (first 3):',
      mapped.slice(0, 3).map(o => ({
        id: o.id,
        paymentMethod: o.paymentMethod,
        status: o.status
      }))
    );

    return mapped;
  },

  // Get orders by user
  async getByUserId(userId) {
    const { data, error } = await supabase
      .from('orders')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });

    if (error) throw error;
    return (data || []).map(order => this._mapOrderFromDB(order));
  },

  // Get single order
  async getById(id) {
    // Check if ID looks like a UUID (contains dashes in UUID pattern)
    const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);

    let data, error;

    if (isUUID) {
      // Query by UUID id field
      const result = await supabase
        .from('orders')
        .select('*')
        .eq('id', id)
        .maybeSingle();

      data = result.data;
      error = result.error;
    } else {
      // Query by order_number field (human-readable ID like "ORD-123-456")
      const result = await supabase
        .from('orders')
        .select('*')
        .eq('order_number', id)
        .maybeSingle();

      data = result.data;
      error = result.error;
    }

    if (error) throw error;
    if (!data) throw new Error(`Order not found: ${id}`);

    return this._mapOrderFromDB(data);
  },

  // ---- Own-data reads for anon/customer contexts (RLS blocks blanket SELECT) ----

  // The signed-in customer's own orders, through the server (/api/me/orders).
  async getUserOrdersSelf() {
    const res = await fetch('/api/me/orders', { credentials: 'same-origin', cache: 'no-store' });
    if (res.status === 401) return [];
    if (!res.ok) throw new Error(`me/orders: ${res.status}`);
    const { orders } = await res.json();
    return (orders || []).map(order => this._mapOrderFromDB(order));
  },

  // One order by ref (order_number or UUID) — payment-status polling. The
  // server returns the whole order to its owner (session), the status and
  // amounts to whoever has the order's status token (handed out when the
  // order was created, also in the Payme return link), and to anyone else
  // only the order number and status. → mapped order + .access
  async getSelfByRef(ref, statusToken = null) {
    const res = await fetch(`/api/orders/status?ref=${encodeURIComponent(String(ref))}`, {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: statusToken ? { 'x-order-token': statusToken } : {}
    });
    if (res.status === 404) throw new Error(`Order not found: ${ref}`);
    if (!res.ok) throw new Error(`orders/status: ${res.status}`);
    const { order, access } = await res.json();
    return { ...this._mapOrderFromDB(order), access: access || 'public' };
  },

  // A cashier's own POS orders (CashierMode today's-sales). Uses get_cashier_orders RPC.
  async getCashierOrders(cashierId) {
    const { data, error } = await supabase.rpc('get_cashier_orders', { p_cashier_id: cashierId });
    if (error) throw error;
    return (data || []).map(order => this._mapOrderFromDB(order));
  },

  // Create order
  async create(order) {
    // Generate UUID for id field - with fallback for environments without crypto.randomUUID
    const uuid = (typeof crypto !== 'undefined' && crypto.randomUUID)
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;

    // Transform app fields to database fields
    const dbOrder = {
      id: uuid, // Generate UUID for primary key
      order_number: order.id, // Store human-readable ID in order_number field
      user_id: order.userId,
      user_telegram_id: order.userTelegramId || null, // Add Telegram ID for notifications
      user_name: order.userName,
      user_phone: order.userPhone,
      items: order.items, // JSONB field
      delivery_info: order.deliveryInfo, // JSONB field
      courier: order.courier,
      subtotal: order.subtotal,
      bonus_discount: order.bonusDiscount || 0,
      bonus_points_used: order.bonusPointsUsed || 0,
      delivery_fee: order.deliveryFee,
      total: order.total,
      payme_order_id: order.paymeOrderId || null,
      click_order_id: order.clickOrderId || null, // Click order ID
      status: order.status || 'pending',
      // Cash/POS payment fields
      payment_method: order.payment_method || null,
      cash_received: order.cash_received || null,
      change_given: order.change_given || null,
      cashier_id: order.cashier_id || null,
      cashier_name: order.cashier_name || null,
      walk_in_customer_id: order.walk_in_customer_id || null,
      walk_in_customer_name: order.walk_in_customer_name || null,
      walk_in_customer_phone: order.walk_in_customer_phone || null
      // created_at is auto-generated by Supabase with default value
    };

    console.log('📤 Creating order in Supabase:', dbOrder);

    // No .select(): anon may insert orders but not read them back (SELECT was
    // revoked for customer privacy), and asking for the inserted row makes the
    // whole insert fail with 42501. Every key is generated here, so the order
    // is rebuilt from what was sent — only after the insert succeeded.
    const { error } = await supabase
      .from('orders')
      .insert([dbOrder]);

    if (error) {
      console.error('❌ Failed to create order:', error);
      throw error;
    }

    console.log('✅ Order created successfully:', dbOrder.id);

    // Map database fields back to app format
    return this._mapOrderFromDB({ ...dbOrder, created_at: new Date().toISOString() });
  },

  // Admin approval in one DB transaction (supabase-migrations/add-admin-approve-order.sql).
  // ref: order UUID or order number. Returns the function result object.
  async approveAsAdmin(ref) {
    const { data, error } = await supabase.rpc('admin_approve_order', { p_ref: String(ref) });
    if (error) throw error;
    return data;
  },


  // Admin rejection in the database (add-admin-approve-order.sql): refuses
  // orders that were already processed. Returns the function result object.
  async rejectAsAdmin(ref) {
    const { data, error } = await supabase.rpc('admin_reject_order', { p_ref: String(ref) });
    if (error) throw error;
    return data;
  },

  // The goods of a refunded, already shipped order came back: return them to
  // stock once (admin_confirm_return, add-payme-refund.sql). Returns the result.
  // Bonus operations of one order (bonus_history) and the debts they touch
  // (bonus_debts) — admins only (RLS)
  async getBonusRecords(orderDbId) {
    const { data: history, error } = await supabase
      .from('bonus_history')
      .select('id, user_id, kind, amount, debt_id, balance_after, debt_remaining_after, created_at')
      .eq('order_id', String(orderDbId))
      .order('id');
    if (error) throw error;
    const debtIds = [...new Set((history || []).map(h => h.debt_id).filter(Boolean))];
    let debts = [];
    if (debtIds.length) {
      const res = await supabase.from('bonus_debts').select('id, user_id, order_id, role, amount, remaining, created_at').in('id', debtIds);
      if (res.error) throw res.error;
      debts = res.data || [];
    }
    const orderIds = [...new Set(debts.map(d => d.order_id))];
    let numbers = {};
    if (orderIds.length) {
      const res = await supabase.from('orders').select('id, order_number').in('id', orderIds);
      numbers = Object.fromEntries((res.data || []).map(o => [o.id, o.order_number]));
    }
    // when the bonus history started (orders older than this have no history)
    let historyStart = null;
    const { data: first } = await supabase.from('bonus_history').select('created_at').order('created_at', { ascending: true }).limit(1);
    if (first && first[0]) historyStart = first[0].created_at;
    return { history: history || [], debts: debts.map(d => ({ ...d, orderNumber: numbers[d.order_id] || d.order_id })), historyStart };
  },

  // Recorded status changes of one order (order_status_events) — admins only
  async getStatusEvents(orderDbId) {
    const { data, error } = await supabase
      .from('order_status_events')
      .select('from_status, to_status, at, actor')
      .eq('order_id', String(orderDbId))
      .order('at');
    if (error) throw error;
    return data || [];
  },

  async confirmReturn(ref) {
    const { data, error } = await supabase.rpc('admin_confirm_return', { p_ref: String(ref) });
    if (error) throw error;
    return data;
  },

  // Admin: «Jo'natildi» / «Yetkazildi». The database allows only
  // approved → shipped → delivered and refuses when the order is no longer in
  // `expected` (admin_set_order_status). Returns { result, status, ... }:
  // ok / already / status_changed / not_allowed / not_found / forbidden.
  async setStatus(ref, expected, status) {
    const { data, error } = await supabase.rpc('admin_set_order_status', {
      p_ref: String(ref), p_expected: expected ?? null, p_status: status
    });
    if (error) throw error;
    return data;
  },

  // Delete order
  async delete(id) {
    const { error } = await supabase
      .from('orders')
      .delete()
      .eq('id', id);

    if (error) throw error;
  }
};

// ============================================
// REVIEWS API
// ============================================

export const reviewsAPI = {
  // Helper function to map database fields to app format
  _mapReviewFromDB(review) {
    return {
      ...review,
      productName: review.products?.name || "Noma'lum mahsulot",
      productImage: review.products?.image || null,
      date: review.created_at ? new Date(review.created_at).toISOString() : new Date().toISOString(),
      userId: review.user_id,
      productId: review.product_id,
      orderId: review.order_id,
      userName: review.user_name,
      createdAt: review.created_at
    };
  },

  // Get all reviews
  async getAll() {
    const { data, error } = await supabase
      .from('reviews')
      .select(`
        *,
        products:product_id (name, image)
      `)
      .order('created_at', { ascending: false });

    if (error) throw error;

    // Transform data to include product name, image and mapped fields
    return data.map(review => this._mapReviewFromDB(review));
  },

  // Get reviews by product
  async getByProductId(productId) {
    const { data, error } = await supabase
      .from('reviews')
      .select('*')
      .eq('product_id', productId)
      .order('created_at', { ascending: false });

    if (error) throw error;
    return data.map(review => this._mapReviewFromDB(review));
  },

  // Get approved reviews by product
  async getApprovedByProductId(productId) {
    const { data, error } = await supabase
      .from('reviews')
      .select(PUBLIC_REVIEW_COLUMNS)
      .eq('product_id', productId)
      .eq('approved', true)
      .order('created_at', { ascending: false });

    if (error) throw error;
    return data.map(review => this._mapReviewFromDB(review));
  },

  // Customer: submit a review through the server (/api/reviews). The server
  // takes the author from the session, checks the purchase and stores it as
  // waiting for moderation. Throws with .code (login_required,
  // purchase_required, already_reviewed, invalid_*).
  async submit({ productId, orderId, rating, comment, photoIds = [] }) {
    const res = await fetch('/api/reviews', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ productId, orderId, rating, comment, photoIds })
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(json.error || `reviews: ${res.status}`);
      err.code = json.error;
      err.status = res.status;
      throw err;
    }
    return this._mapOwnReview(json.review);
  },

  // Customer: upload one photo for a review of this product (server checks
  // the session, the right to review, size and real format). → { id, url }
  // Throws with .code (login_required, purchase_required, already_reviewed,
  // too_large, unsupported_type, too_many_photos, failed).
  async uploadPhoto(file, productId) {
    const form = new FormData();
    form.append('productId', productId);
    form.append('file', file);
    const res = await fetch('/api/review-photos', { method: 'POST', credentials: 'same-origin', body: form });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(json.error || `review-photos: ${res.status}`);
      err.code = json.error || (res.status === 413 ? 'too_large' : 'failed');
      err.status = res.status;
      throw err;
    }
    return json.photo;
  },

  // Customer: own reviews incl. those waiting for moderation ([] when signed out)
  // What the product page's review block shows this visitor (same rule as
  // POST /api/reviews): 'login' | 'can_write' | 'pending' | 'published' |
  // 'not_received'. Throws when the state is unknown (network / server).
  async getEligibility(productId) {
    const res = await fetch(`/api/reviews/eligibility?productId=${encodeURIComponent(productId)}`, { credentials: 'same-origin', cache: 'no-store' });
    if (!res.ok) throw new Error(`reviews/eligibility: ${res.status}`);
    const { state } = await res.json();
    if (!['login', 'can_write', 'pending', 'published', 'not_received'].includes(state)) throw new Error('reviews/eligibility: bad state');
    return state;
  },

  async getMine() {
    const res = await fetch('/api/me/reviews', { credentials: 'same-origin', cache: 'no-store' });
    if (res.status === 401) return [];
    if (!res.ok) throw new Error(`me/reviews: ${res.status}`);
    const { reviews } = await res.json();
    return (reviews || []).map(r => this._mapOwnReview(r));
  },

  _mapOwnReview(r) {
    return {
      ...r,
      productName: r.product_name || "Noma'lum mahsulot",
      productImage: r.product_image || null,
      date: r.created_at ? new Date(r.created_at).toISOString() : new Date().toISOString(),
      userId: r.user_id,
      productId: r.product_id,
      orderId: r.order_id,
      userName: r.user_name,
      createdAt: r.created_at
    };
  },

  // Create review (direct insert — admin tooling only; customers use submit)
  async create(review) {
    // Validate review data
    validateReview(review);

    const { data, error } = await supabase
      .from('reviews')
      .insert([review])
      .select()
      .single();

    if (error) throw error;
    return this._mapReviewFromDB(data);
  },

  // Approve / delete a review (admins). The server function changes the
  // review and writes the «Audit tarixi» row in one transaction.
  // → 'ok' | 'already_approved' (approve) | 'not_found' | 'forbidden'
  async approve(id) {
    const { data, error } = await supabase.rpc('admin_approve_review', { p_review_id: id });
    if (error) throw error;
    return data?.result || 'failed';
  },

  async delete(id) {
    const { data, error } = await supabase.rpc('admin_delete_review', { p_review_id: id });
    if (error) throw error;
    return data?.result || 'failed';
  }
};

// ============================================
// PICKUP POINTS API
// ============================================

export const pickupPointsAPI = {
  // Helper function to map database fields to app format
  _mapPickupPointFromDB(point) {
    return {
      id: point.id,
      courierService: point.courier_service,
      state: point.state,
      city: point.city,
      address: point.address,
      workingHours: point.working_hours,
      phone: point.phone,
      active: point.active
    };
  },

  // Get all active pickup points
  async getAll() {
    const { data, error } = await supabase
      .from('pickup_points')
      .select('*')
      .eq('active', true)
      .order('courier_service');

    if (error) throw error;

    return (data || []).map(point => this._mapPickupPointFromDB(point));
  },

  // Get all pickup points (including inactive - for admin)
  async getAllIncludingInactive() {
    const { data, error } = await supabase
      .from('pickup_points')
      .select('*')
      .order('courier_service');

    if (error) throw error;

    return (data || []).map(point => this._mapPickupPointFromDB(point));
  },

  // Get pickup points by courier service
  async getByCourier(courierService) {
    const { data, error } = await supabase
      .from('pickup_points')
      .select('*')
      .eq('courier_service', courierService)
      .eq('active', true)
      .order('city');

    if (error) throw error;

    return (data || []).map(point => this._mapPickupPointFromDB(point));
  },

  // Create (no id) / edit / switch on-off through admin_save_pickup_point:
  // validated, saved and written to «Audit tarixi» in one transaction
  // (add-delivery-admin-rpcs.sql). Only the given fields change.
  // → the point as saved, plus hasRate (false: no shipping price for its
  //   courier and region — checkout would charge 0 for delivery)
  async save(id, point) {
    const data = {};
    for (const k of ['courierService', 'state', 'city', 'address', 'workingHours', 'phone', 'active']) {
      if (point?.[k] !== undefined) data[k] = point[k];
    }
    const res = await deliveryRpc('admin_save_pickup_point', { p_id: id || null, p_data: data });
    return { ...this._mapPickupPointFromDB(res.point), hasRate: res.hasRate !== false };
  },
  async create(pickupPoint) {
    return this.save(null, pickupPoint);
  },
  async update(id, updates) {
    return this.save(id, updates);
  },
  async delete(id) {
    await deliveryRpc('admin_delete_pickup_point', { p_id: id });
    return true;
  }
};

// ============================================
// STORAGE API (Image Upload)
// ============================================

// Extract storage path from full Supabase URL
// e.g. "https://xxx.supabase.co/storage/v1/object/public/product-images/products/123.jpg" → "products/123.jpg"
export const extractStoragePath = (url) => {
  if (!url) return null;
  const marker = '/product-images/';
  const idx = url.indexOf(marker);
  if (idx === -1) return null;
  return url.substring(idx + marker.length);
};

// Like extractStoragePath, but only for objects in THIS project's public
// product-images bucket. Foreign URLs that merely contain "/product-images/"
// return null so they are never deleted.
export const extractOwnedStoragePath = (url, bucket = 'product-images') => {
  const base = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/+$/, '');
  if (!url || !base) return null;
  const prefix = `${base}/storage/v1/object/public/${bucket}/`;
  if (!url.startsWith(prefix)) return null;
  let path;
  try {
    path = decodeURIComponent(url.slice(prefix.length).split(/[?#]/)[0]);
  } catch {
    return null; // malformed encoding: never treat as ours
  }
  if (!path || path.split('/').includes('..')) return null;
  return path;
};

export const storageAPI = {
  // Upload image to Supabase Storage. `rules` = { types, maxBytes } (see IMAGE_UPLOAD_RULES)
  async uploadImage(file, folder = 'products', bucket = 'product-images', rules = IMAGE_UPLOAD_RULES.default) {
    validateImageFile(file, rules);
    try {
      // Generate unique filename
      const fileExt = file.name.split('.').pop().toLowerCase();
      const fileName = `${folder}/${Date.now()}-${Math.random().toString(36).substring(7)}.${fileExt}`;

      console.log(`📤 Uploading to Supabase Storage: ${bucket}/${fileName}`);
      console.log(`📄 File type: ${file.type}, Extension: ${fileExt}`);

      // Content type = what validateImageFile accepted: some browsers report
      // an empty type (e.g. HEIC), then the extension decides. An empty type
      // would be refused by the bucket's allowed_mime_types
      // (restrict-product-images-bucket.sql).
      const contentType = fileExt === 'svg' ? 'image/svg+xml' : (file.type || imageTypeForExtension(fileExt));

      // Upload file
      const { data, error } = await supabase.storage
        .from(bucket)
        .upload(fileName, file, {
          cacheControl: '3600',
          upsert: false,
          contentType: contentType
        });

      if (error) {
        console.error('❌ Supabase upload error:', error);
        console.error('Error details:', {
          message: error.message,
          statusCode: error.statusCode,
          error: error.error
        });
        // Provide user-friendly error messages
        if (error.message?.includes('Bucket not found')) {
          throw new Error('Storage bucket not configured. Please create "product-images" bucket in Supabase.');
        }
        if (error.message?.includes('not allowed') || error.statusCode === 403) {
          throw new Error('Storage permission denied. Check Supabase storage policies.');
        }
        if (error.message?.includes('JWT') || error.message?.includes('token')) {
          throw new Error('Session expired. Please refresh the page.');
        }
        throw new Error(error.message || 'Upload failed');
      }

      // Get public URL
      const { data: { publicUrl } } = supabase.storage
        .from(bucket)
        .getPublicUrl(fileName);

      console.log('✅ Image uploaded successfully:', publicUrl);

      return {
        path: fileName,
        url: publicUrl,
        bucket: bucket
      };
    } catch (err) {
      console.error('❌ Failed to upload image:', err);
      throw err;
    }
  },

  // Upload product image to public bucket
  async uploadProductImage(file, rules) {
    return await this.uploadImage(file, 'products', 'product-images', rules);
  },

  // Category images go to their own folder with stricter rules
  async uploadCategoryImage(file) {
    return await this.uploadImage(file, 'categories', 'product-images', IMAGE_UPLOAD_RULES.category);
  },

  // Reference status of a storage URL by canonical object identity
  // (bucket + decoded path; query strings/encodings ignored), checked in the
  // database (storage_reference_status RPC). Returns
  // { status: 'referenced' | 'unreferenced' | 'unknown', bucket, path }.
  // Any error or unexpected answer is 'unknown' — never 'unreferenced'.
  async referenceStatus(url) {
    try {
      const { data, error } = await supabase.rpc('storage_reference_status', { p_url: url });
      if (error || !data || !['referenced', 'unreferenced', 'unknown'].includes(data.status)) {
        return { status: 'unknown', bucket: null, path: null };
      }
      return { status: data.status, bucket: data.bucket ?? null, path: data.path ?? null };
    } catch {
      return { status: 'unknown', bucket: null, path: null };
    }
  },

  // Upload multiple images
  async uploadMultipleImages(files, folder = 'products') {
    const uploadPromises = Array.from(files).map(file =>
      this.uploadImage(file, folder)
    );
    return await Promise.all(uploadPromises);
  },

  // Delete image from Supabase Storage
  async deleteImage(path) {
    try {
      console.log('🗑️ Deleting image from Supabase Storage:', path);

      const { data, error } = await supabase.storage
        .from('product-images')
        .remove([path]);

      if (error) throw error;
      // Storage reports success with an empty list when nothing was removed
      // (object missing, or refused by a storage policy)
      if (Array.isArray(data) && data.length === 0) {
        throw Object.assign(new Error('Rasm o\'chirilmadi'), { code: 'storage_not_removed' });
      }

      console.log('✅ Image deleted successfully');
    } catch (err) {
      console.error('❌ Failed to delete image:', err);
      throw err;
    }
  },

  // Get public URL for existing image
  getPublicUrl(path) {
    const { data: { publicUrl } } = supabase.storage
      .from('product-images')
      .getPublicUrl(path);

    return publicUrl;
  }
};

// ============================================
// APP SETTINGS API
// ============================================

export const settingsAPI = {
  // Storefront settings (banners, sale banner, countdown). Customers may read
  // only these columns (secure-app-settings.sql); bonus percentages and the
  // inventory threshold are admin-only and come from getAdminSettings().
  async getSettings() {
    const { data, error } = await supabase
      .from('app_settings')
      .select('id, banners, sale_banner, sale_timer')
      .eq('id', 1)
      .single();

    // A failed read throws: callers keep what they already show (HomePage
    // keeps its cached banners). It used to return an English «Summer Sale»
    // banner and an expired timer, which the home page then cached.
    if (error) throw error;

    return {
      banners: data.banners || (data.sale_banner ? [data.sale_banner] : []),
      sale_banner: data.sale_banner,
      sale_timer: data.sale_timer
    };
  },

  // Admin: every setting (server checks admin rights: admin_get_settings).
  // Throws on refusal — the caller must not fall back to defaults and then
  // save them over the real values.
  async getAdminSettings() {
    const { data, error } = await supabase.rpc('admin_get_settings');
    if (error) throw error;
    if (data?.result !== 'ok' || !data.settings) {
      const err = new Error(`settings_${data?.result || 'failed'}`);
      err.code = data?.result || 'failed';
      throw err;
    }
    const s = data.settings;
    return {
      banners: s.banners || (s.sale_banner ? [s.sale_banner] : []),
      sale_banner: s.sale_banner,
      sale_timer: s.sale_timer,
      bonus_config: s.bonus_config || null,
      inventory: s.inventory || null
    };
  },

  // Admin: change settings on the server (admin_update_settings: admin check,
  // validation, audit row in the same transaction). Returns the saved row.
  async _adminUpdate(changes) {
    const { data, error } = await supabase.rpc('admin_update_settings', { p_changes: changes });
    if (error) throw error;
    if (data?.result !== 'ok') {
      const err = new Error(`settings_${data?.result || 'failed'}${data?.field ? `:${data.field}` : ''}`);
      err.code = data?.result || 'failed';
      err.field = data?.field || null;
      throw err;
    }
    return data.settings;
  },

  // Update banners array (new format)
  async updateBanners(banners) {
    return (await this._adminUpdate({ banners })).banners;
  },

  // Update single banner settings (legacy support)
  async updateBanner(banner) {
    return (await this._adminUpdate({ sale_banner: banner })).sale_banner;
  },

  // Update timer settings
  async updateTimer(timer) {
    return (await this._adminUpdate({ sale_timer: timer })).sale_timer;
  },

  // Update bonus configuration ({ purchaseBonus, referralCommission }, 0..100)
  async updateBonusConfig(bonusConfig) {
    return (await this._adminUpdate({ bonus_config: bonusConfig })).bonus_config;
  },

  // Update inventory settings ({ low_stock_threshold })
  async updateInventorySettings(inventorySettings) {
    return (await this._adminUpdate({ inventory: inventorySettings })).inventory;
  }
};

// ============================================
// SHIPPING RATES API
// ============================================

// ---- delivery admin writes (add-delivery-admin-rpcs.sql)
const mapShippingRate = (rate) => ({
  id: rate.id,
  courier: rate.courier,
  state: rate.state,
  firstKg: rate.first_kg,
  additionalKg: rate.additional_kg,
  paymentType: rate.payment_type || 'prepaid' // Default to prepaid for backward compatibility
});

const DELIVERY_FIELD_UZ = {
  courier: 'kuryer xizmati', courier_service: 'kuryer xizmati', state: 'viloyat', city: 'shahar',
  address: 'manzil', firstKg: "birinchi kg narxi (0 yoki musbat butun son)",
  additionalKg: "qo'shimcha kg narxi (0 yoki musbat butun son)", paymentType: "to'lov turi", active: 'holat', data: "ma'lumotlar"
};

export class DeliveryWriteError extends Error {
  constructor(message, code, extra = {}) {
    super(message);
    this.name = 'DeliveryWriteError';
    this.code = code;
    Object.assign(this, extra);
  }
}

async function deliveryRpc(fn, args) {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) {
    if (error.code === 'PGRST202' || /Could not find the function/i.test(error.message || '')) {
      throw new DeliveryWriteError("Ma'lumotlar bazasi yangilanmagan: add-delivery-admin-rpcs.sql migratsiyasini ishga tushiring.", 'migration_required');
    }
    throw new DeliveryWriteError(`Saqlanmadi: server xatosi (${error.code || error.message || "noma'lum"}). Qayta urinib ko'ring.`, 'server', { cause: error });
  }
  const result = data?.result;
  if (result === 'ok') return data;
  if (result === 'forbidden') throw new DeliveryWriteError("Ruxsat yo'q: administrator sifatida qayta kiring.", 'forbidden');
  if (result === 'not_found') throw new DeliveryWriteError("Yozuv topilmadi — u boshqa joyda o'chirilgan bo'lishi mumkin. Sahifani yangilang.", 'not_found');
  if (result === 'duplicate') throw new DeliveryWriteError(`${data.courier} — ${data.state}: bu kuryer va viloyat uchun narx allaqachon bor.`, 'duplicate', { courier: data.courier, state: data.state });
  if (result === 'invalid') {
    const fields = (data.errors || []).map(f => DELIVERY_FIELD_UZ[f] || f);
    throw new DeliveryWriteError(`Noto'g'ri yoki bo'sh: ${fields.join(', ')}.`, 'invalid', { fields: data.errors || [] });
  }
  throw new DeliveryWriteError("Saqlanmadi: serverdan kutilmagan javob.", 'unknown');
}

export const shippingRatesAPI = {
  // Get all shipping rates
  async getAll() {
    const { data, error } = await supabase
      .from('shipping_rates')
      .select('*')
      .order('courier', { ascending: true });

    if (error) throw error;

    return (data || []).map(mapShippingRate);
  },

  // Create (no id) / edit a rate through admin_save_shipping_rate: validated,
  // saved and written to «Audit tarixi» in one transaction
  // (add-delivery-admin-rpcs.sql). The browser has no direct write access.
  async save(id, rate) {
    const data = {};
    for (const k of ['courier', 'state', 'firstKg', 'additionalKg', 'paymentType']) {
      if (rate?.[k] !== undefined) data[k] = rate[k];
    }
    const res = await deliveryRpc('admin_save_shipping_rate', { p_id: id || null, p_data: data });
    return mapShippingRate(res.rate);
  },
  async create(rate) {
    return this.save(null, rate);
  },
  async update(id, updates) {
    return this.save(id, updates);
  },

  // → { pointsWithoutRate }: active pickup points of that courier and region
  async delete(id) {
    const res = await deliveryRpc('admin_delete_shipping_rate', { p_id: id });
    return { pointsWithoutRate: Number(res.pointsWithoutRate) || 0 };
  }
};

// ============================================
// MIGRATION HELPERS
// ============================================

export const migrationAPI = {
  // Migrate products from localStorage to Supabase
  async migrateProducts(products) {
    // Transform products to match database schema
    const productsToInsert = products.map(product => ({
      name: product.name,
      description: product.description,
      price: product.price,
      original_price: product.originalPrice || null,
      category_name: product.category,
      image: product.image,
      images: product.images || [product.image],
      stock: product.stock,
      badge: product.badge || null,
      material: product.material || null,
      colors: product.colors || [],
      sizes: product.sizes || [],
      tags: product.tags || [],
      rating: product.rating || 0,
      review_count: product.reviewCount || 0
    }));

    const { data, error } = await supabase
      .from('products')
      .insert(productsToInsert)
      .select();

    if (error) throw error;
    return data;
  }
};

// ============================================
// REFERRALS API
// ============================================

export const referralsAPI = {
  // Create a new referral when a user signs up with a referral code
  async createReferral(referrerId, referredId, referralCode) {
    const { data, error } = await supabase
      .from('referrals')
      .insert([{
        referrer_id: referrerId,
        referred_id: referredId,
        referral_code: referralCode,
        status: 'pending'
      }])
      .select()
      .single();

    if (error) throw error;
    return data;
  },

  // Get all referrals for a user (as referrer)
  async getUserReferrals(userId) {
    const { data, error } = await supabase
      .from('referrals')
      .select(`
        *,
        referred:referred_id (
          id,
          name,
          telegram_id,
          created_at
        )
      `)
      .eq('referrer_id', userId)
      .order('created_at', { ascending: false });

    if (error) throw error;
    return data;
  },

  // Get referral stats for a user
  async getReferralStats(userId) {
    const { data, error } = await supabase
      .from('referrals')
      .select('status, reward_amount')
      .eq('referrer_id', userId);

    if (error) throw error;

    const stats = {
      total: data.length,
      pending: data.filter(r => r.status === 'pending').length,
      completed: data.filter(r => r.status === 'completed').length,
      rewarded: data.filter(r => r.status === 'rewarded').length,
      totalEarnings: data
        .filter(r => r.status === 'rewarded')
        .reduce((sum, r) => sum + (r.reward_amount || 0), 0)
    };

    return stats;
  },

  // Check if user was referred
  async getUserReferralInfo(userId) {
    const { data, error } = await supabase
      .from('referrals')
      .select(`
        *,
        referrer:referrer_id (
          id,
          name,
          referral_code
        )
      `)
      .eq('referred_id', userId)
      .single();

    if (error && error.code !== 'PGRST116') throw error; // PGRST116 = no rows
    return data;
  },

  // Generate share link for product
  generateShareLink(botUsername, userId, productId = null) {
    const user = userId;
    // Format: /start=ref_USERID or /start=ref_USERID_prod_PRODUCTID
    const param = productId
      ? `ref_${user}_prod_${productId}`
      : `ref_${user}`;

    return `https://t.me/${botUsername}?start=${param}`;
  }
};

// ============================================
// STOCK NOTIFICATIONS API
// ============================================

const normVariant = (v) => (v === null || v === undefined || String(v).trim() === '' ? null : String(v).trim().toLowerCase());
// does a «Omborda bo'lganda xabar bering» request match the restocked variant?
export function subscriptionMatches(row, variantColor = null, variantSize = null) {
  const color = normVariant(variantColor);
  const size = normVariant(variantSize);
  if (color === null && size === null) return true;            // product without variants
  const rc = normVariant(row?.variant_color);
  const rs = normVariant(row?.variant_size);
  return (rc === null || rc === color) && (rs === null || rs === size);
}

export const stockNotificationsAPI = {
  // The signed-in customer's own subscriptions go through the server
  // (/api/stock-notifications): it takes the customer from the session
  // cookie. `userId` is kept in the signatures for the callers and ignored.
  async _self(method, productId, variantColor, variantSize) {
    const target = { productId, color: variantColor ?? null, size: variantSize ?? null };
    const url = method === 'GET'
      ? `/api/stock-notifications?${new URLSearchParams({ product_id: productId, ...(target.color ? { color: target.color } : {}), ...(target.size ? { size: target.size } : {}) })}`
      : '/api/stock-notifications';
    const res = await fetch(url, {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      headers: method === 'GET' ? undefined : { 'Content-Type': 'application/json' },
      body: method === 'GET' ? undefined : JSON.stringify(target)
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(json.error || `stock-notifications: ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return json;
  },

  // Subscribe the signed-in customer
  async subscribe(_userId, productId, variantColor = null, variantSize = null) {
    const r = await this._self('POST', productId, variantColor, variantSize);
    return { alreadySubscribed: !!r.alreadySubscribed };
  },

  // Unsubscribe the signed-in customer
  async unsubscribe(_userId, productId, variantColor = null, variantSize = null) {
    await this._self('DELETE', productId, variantColor, variantSize);
    return true;
  },

  // Is the signed-in customer subscribed?
  async isSubscribed(_userId, productId, variantColor = null, variantSize = null) {
    const r = await this._self('GET', productId, variantColor, variantSize);
    return !!r.subscribed;
  },

  // Get all active notifications for a user
  async getUserNotifications(userId) {
    const { data, error } = await supabase
      .from('stock_notifications')
      .select(`
        *,
        product:products (
          id,
          name,
          image,
          price
        )
      `)
      .eq('user_id', userId)
      .eq('notified', false)
      .order('created_at', { ascending: false });

    if (error) throw error;
    return data || [];
  },

  // Get all users waiting for a specific product/variant
  // Waiting customers for a product, or for one variant of it.
  // Variant restock: requests for that colour + size, and requests that did
  // not name a colour / size (any variant will do). Before: a variant with no
  // size sent variant_size=eq.undefined and nobody was notified.
  async getSubscribersForProduct(productId, variantColor = null, variantSize = null) {
    const { data, error } = await supabase
      .from('stock_notifications')
      .select(`
        *,
        user:users (
          id,
          telegram_id,
          name
        )
      `)
      .eq('product_id', productId)
      .eq('notified', false);
    if (error) throw error;
    return (data || []).filter(row => subscriptionMatches(row, variantColor, variantSize));
  },

  // Mark notifications as sent
  async markAsNotified(notificationIds) {
    const { error } = await supabase
      .from('stock_notifications')
      .update({ notified: true })
      .in('id', notificationIds);

    if (error) throw error;
    return true;
  }
};

// ============================================
// WALK-IN CUSTOMERS API
// ============================================

export const walkInCustomersAPI = {
  // Get all walk-in customers
  async getAll() {
    const { data, error } = await supabase
      .from('walk_in_customers')
      .select('*')
      .order('updated_at', { ascending: false });

    if (error) throw error;
    return data || [];
  },

  // Search customers by phone or name
  async search(query) {
    if (!query || query.length < 2) return [];

    const { data, error } = await supabase
      .from('walk_in_customers')
      .select('*')
      .or(`phone.ilike.%${query}%,name.ilike.%${query}%`)
      .order('updated_at', { ascending: false })
      .limit(10);

    if (error) throw error;
    return data || [];
  },

  // Get customer by phone (exact match)
  async getByPhone(phone) {
    const { data, error } = await supabase
      .from('walk_in_customers')
      .select('*')
      .eq('phone', phone)
      .maybeSingle();

    if (error) throw error;
    return data;
  },

  // Get customer by ID
  async getById(id) {
    const { data, error } = await supabase
      .from('walk_in_customers')
      .select('*')
      .eq('id', id)
      .single();

    if (error) throw error;
    return data;
  },

  // Create new walk-in customer
  async create(customer) {
    if (!customer.name || !customer.phone) {
      throw new Error('Name and phone are required');
    }

    const { data, error } = await supabase
      .from('walk_in_customers')
      .insert([{
        name: customer.name,
        phone: customer.phone,
        notes: customer.notes || null
      }])
      .select()
      .single();

    if (error) {
      // Handle duplicate phone number
      if (error.code === '23505') {
        throw new Error('Bu telefon raqami bilan mijoz mavjud');
      }
      throw error;
    }
    return data;
  },

  // Update customer info
  async update(id, updates) {
    const dbUpdates = {};
    if (updates.name !== undefined) dbUpdates.name = updates.name;
    if (updates.phone !== undefined) dbUpdates.phone = updates.phone;
    if (updates.notes !== undefined) dbUpdates.notes = updates.notes;

    const { data, error } = await supabase
      .from('walk_in_customers')
      .update(dbUpdates)
      .eq('id', id)
      .select()
      .single();

    if (error) {
      if (error.code === '23505') {
        throw new Error('Bu telefon raqami bilan boshqa mijoz mavjud');
      }
      throw error;
    }
    return data;
  },

  // Delete customer
  async delete(id) {
    const { error } = await supabase
      .from('walk_in_customers')
      .delete()
      .eq('id', id);

    if (error) throw error;
  },

  // Update customer stats after order (called after checkout)
  async updateStatsAfterOrder(phone, orderTotal) {
    const { error } = await supabase.rpc('update_walk_in_customer_stats', {
      p_phone: phone,
      p_order_total: orderTotal
    });

    if (error) {
      console.error('Failed to update walk-in customer stats:', error);
      // Don't throw - this is a non-critical operation
    }
  }
};

// UZUM click analytics
export const uzumClicksAPI = {
  async track(productId) {
    await supabase.from('uzum_clicks').insert([{ product_id: productId }]);
  },

  async getStats() {
    // admin only (secure-uzum-clicks.sql); every page, not the first 1000
    const data = await fetchAllRows(() => supabase.from('uzum_clicks').select('product_id, clicked_at').order('id'));

    // Aggregate by product
    const stats = {};
    (data || []).forEach(click => {
      if (!stats[click.product_id]) {
        stats[click.product_id] = { count: 0, lastClicked: click.clicked_at };
      }
      stats[click.product_id].count++;
      if (click.clicked_at > stats[click.product_id].lastClicked) {
        stats[click.product_id].lastClicked = click.clicked_at;
      }
    });
    return stats;
  }
};
