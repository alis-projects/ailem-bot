import { supabase } from '../../lib/supabase';
import { duplicateSkuMessage } from '../../utils/variantSku';
import { validateProduct, validateCategory, normalizeCategoryName } from '../../utils/validation';
import { sortCategories } from '../../utils/categories';
import { withReviewStats } from '../../utils/reviewStats';
import { PUBLIC_REVIEW_COLUMNS } from './shared';

// ============================================
// COMBINED RPC — single round-trip for essential data
// ============================================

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
