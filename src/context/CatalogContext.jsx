import { createContext, useState, useEffect, useMemo, useCallback } from 'react';
import { essentialDataAPI, categoriesAPI, productsAPI, reviewsAPI, isDefinitiveError } from '../services/api';
import { removeFromLocalStorage } from '../utils/helpers';
import { sortCategories, countProductsInCategory } from '../utils/categories';
import { categoryNameKey } from '../utils/validation';
import { newOperationId } from '../utils/operationId';
import { cleanupUnusedImage, cleanupUnusedImages } from '../utils/storageCleanup';
import { auditLogsAPI, logAuditAction, AUDIT_ACTIONS } from '../services/auditLog';
import { parseAuditJson } from '../utils/auditDisplay';
import { applyModeration } from '../utils/reviewStats';

const asArray = (value) => Array.isArray(value) ? value : [];

async function cleanupDeletedProductImages(productId) {
  // The catalog can omit the gallery and A+ content, or be stale. Use the
  // exact row captured by the delete RPC while it held the product lock.
  const product = await auditLogsAPI.getDeletedProductSnapshot(productId);
  if (!product) return;

  const aPlus = parseAuditJson(product.a_plus_content);
  const modules = Array.isArray(aPlus) ? aPlus : asArray(aPlus?.modules);
  const urls = [
    product.image,
    ...asArray(product.images),
    ...asArray(product.variants).map((variant) => variant?.image),
    ...modules.flatMap((module) => [module?.image, ...asArray(module?.images)]),
  ].filter((url) => typeof url === 'string' && url);

  await cleanupUnusedImages(urls);
}

export const CatalogContext = createContext();

export const CatalogProvider = ({ children }) => {
  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [reviews, setReviews] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Review management
  // Customer review: through the server (author from the session, purchase
  // checked, waits for moderation). The catalog only carries approved reviews,
  // so the customer's own ones are merged in from /api/me/reviews.
  const mergeOwnReviews = useCallback((own) => {
    if (!own?.length) return;
    // the customer's own copy wins over the catalog copy of the same review
    // (the catalog carries no author id — secure-public-reviews-and-order-status.sql)
    setReviews(prev => {
      const ownIds = new Set(own.map(r => r.id));
      return [...own, ...prev.filter(r => !ownIds.has(r.id))];
    });
  }, []);

  // Phase 1: Essential data (products, categories, reviews) — single RPC call
  // lightweight=true (default) for customer browsing, false for admin panel
  const loadCatalog = useCallback(async ({ lightweight = true } = {}) => {
    try {
      setLoading(true);
      setError(null);

      console.log('🔄 Loading essential data from Supabase (single RPC)...');

      const { products: productsData, categories: categoriesData, reviews: reviewsData } =
        await essentialDataAPI.getAll({ lightweight });

      console.log('✅ Essential data loaded:', {
        products: productsData?.length || 0,
        categories: categoriesData?.length || 0,
        reviews: reviewsData?.length || 0
      });

      setProducts(productsData || []);
      setReviews(reviewsData || []);
      // the signed-in customer's own reviews (incl. pending) — background
      // (never allowed to break the catalog load, even a synchronous error)
      Promise.resolve()
        .then(() => reviewsAPI.getMine())
        .then(own => mergeOwnReviews(own))
        .catch(() => {});

      // Shared display order comes from the database (categories.sort_order).
      // The old per-browser 'categoryOrder' preference is no longer used.
      setCategories(sortCategories(categoriesData || []));
      removeFromLocalStorage('categoryOrder');
    } catch (err) {
      console.error('❌ Failed to load essential data:', err);
      setError(err.message);
    } finally {
      setLoading(false);
      console.log('✅ Essential loading complete — UI unblocked');
    }
  }, [mergeOwnReviews]);

  useEffect(() => {
    const isAdmin = window.location.search.includes('admin=true');
    loadCatalog({ lightweight: !isAdmin });
  }, [loadCatalog]);

  // Product management. Every successful admin change is written to the audit
  // log (who/when are stamped by the database from the verified session); a
  // failed or refused save throws before logging, so it leaves no entry.
  // Stock taken by payments/order approval is changed by database functions,
  // not here, and is not logged as an admin product edit.
  // The audit entry is sent AFTER the change succeeded and is not awaited: a
  // slow or failed entry never delays, fails or undoes the saved change (so
  // the admin always sees it saved and does not repeat it). When the entry
  // could not be written, options.onAuditFailed(entry) is called.
  const logProductAudit = (entry, onAuditFailed) => {
    logAuditAction(entry).then(ok => {
      if (!ok && onAuditFailed) onAuditFailed(entry);
    });
  };

  //   options.copyOf: { id, name } of the product this one was copied from
  const addProduct = async (product, { copyOf = null, onAuditFailed } = {}) => {
    try {
      // product + journal row («product.create» / «product.copy») in one
      // database transaction (add-product-admin-rpcs.sql)
      const newProduct = await productsAPI.create(product, {
        meta: copyOf ? { copied_from_id: copyOf.id, copied_from_name: copyOf.name } : {}
      });
      // Add new product at the beginning to match descending created_at order
      setProducts(prev => [newProduct, ...prev]);
      return newProduct;
    } catch (err) {
      console.error('Failed to add product:', err);
      throw err;
    }
  };

  //   options.expectedUpdatedAt: see productsAPI.update
  //   options.before: the full record the edit started from (the form loads it);
  //     the audit entry lists only the fields that changed against it
  const updateProduct = async (productId, updates, { before = null, onAuditFailed, ...options } = {}) => {
    try {
      const previous = before || products.find(p => p.id === productId) || null;
      const updatedProduct = await productsAPI.update(productId, updates, options);
      setProducts(prev =>
        prev.map(product =>
          product.id === productId ? updatedProduct : product
        )
      );
      // the journal row («product.update», changed fields only) was written by
      // the database in the same transaction as the change
      return updatedProduct;
    } catch (err) {
      console.error('Failed to update product:', err);
      throw err;
    }
  };

  const deleteProduct = async (productId) => {
    try {
      await productsAPI.delete(productId);
      setProducts(prev => prev.filter(product => product.id !== productId));
      // The delete is committed. Storage cleanup is best effort and checks
      // each file for remaining references before removing it.
      cleanupDeletedProductImages(productId).catch((error) => {
        console.error('Failed to clean up deleted product images:', error);
      });
    } catch (err) {
      console.error('Failed to delete product:', err);
      throw err;
    }
  };

  const addReview = async (productId, review) => {
    const created = await reviewsAPI.submit({
      productId,
      orderId: review.orderId || null,
      rating: review.rating,
      comment: review.comment,
      photoIds: review.photoIds || []
    });
    mergeOwnReviews([created]);
    return created;
  };

  // Review moderation on the server (admin_approve_review / admin_delete_review):
  // change + «Audit tarixi» row in one transaction. Returns 'ok', or
  // 'already_approved' / 'not_found' when someone else got there first (no
  // journal row, local list brought in line). Throws on refusal / failure —
  // then nothing changed on the server and the local list stays as it was.
  const approveReview = async (reviewId) => {
    const result = await reviewsAPI.approve(reviewId);
    const review = reviews.find(r => r.id === reviewId);
    if (result === 'ok' || result === 'already_approved') {
      setReviews(prev => prev.map(r => (r.id === reviewId ? { ...r, approved: true } : r)));
      // card / «Ommabop» / recommendations in this session follow at once
      if (review) setProducts(prev => applyModeration(prev, review, 'approve'));
      return result;
    }
    if (result === 'not_found') {
      setReviews(prev => prev.filter(r => r.id !== reviewId));
      if (review) setProducts(prev => applyModeration(prev, review, 'delete'));
      return result;
    }
    const err = new Error(`review_approve_${result}`);
    err.code = result;
    throw err;
  };

  const deleteReview = async (reviewId) => {
    const result = await reviewsAPI.delete(reviewId);
    const review = reviews.find(r => r.id === reviewId);
    if (result === 'ok' || result === 'not_found') {
      setReviews(prev => prev.filter(r => r.id !== reviewId));
      if (review) setProducts(prev => applyModeration(prev, review, 'delete'));
      return result;
    }
    const err = new Error(`review_delete_${result}`);
    err.code = result;
    throw err;
  };

  // Category management
  // Membership is by name (products.category / category_name). Renames run as
  // one database transaction (admin_save_category RPC) that also moves the
  // products; deletion is refused while products remain. Storage cleanup only
  // runs after the database change has succeeded.

  // Reload products + categories from the server without toggling `loading`
  // (which would unmount the admin panel). Used after outcomes the client
  // cannot know (network failure mid-write) or that prove it is stale.
  const refreshCatalog = async () => {
    const { products: productsData, categories: categoriesData } =
      await essentialDataAPI.getAll({ lightweight: false });
    const catalog = { products: productsData || [], categories: sortCategories(categoriesData || []) };
    setProducts(catalog.products);
    setCategories(catalog.categories);
    return catalog;
  };

  // Refresh when the outcome is unknown or our copy is stale; returns an
  // accurate error for the caller either way.
  // 'Not found / nothing changed' can also mean our request already took
  // effect (a retried delivery after a lost response) — refresh for those too.
  const REFRESH_CODES = ['category_stale', 'category_not_deleted', 'category_not_updated', 'category_not_found'];
  const reconcileAfterFailure = async (err) => {
    if (isDefinitiveError(err) && !REFRESH_CODES.includes(err.code)) return err;
    let refreshed = false;
    try {
      refreshed = !!(await refreshCatalog());
    } catch (refreshErr) {
      console.error('❌ Failed to refresh catalog after an uncertain write:', refreshErr);
    }
    if (isDefinitiveError(err)) return err;
    return Object.assign(
      new Error(refreshed
        ? 'Saqlash natijasi aniq emas. Ma\'lumotlar serverdan qayta yuklandi — natijani tekshiring.'
        : 'Saqlash natijasi aniq emas va ma\'lumotlarni yangilab bo\'lmadi. Sahifani yangilang.'),
      { code: 'outcome_unknown', definitive: false, refreshed, cause: err }
    );
  };

  // Save through admin_save_category with an operation id. If the response
  // is lost, ask the database for the real outcome of that operation
  // (resolve_category_write waits while the save is still in flight):
  //   committed → refresh and report success; aborted → definitive failure;
  //   unknown   → propagate (reconcileAfterFailure → 'outcome_unknown').
  // Callers that hold images for this save keep the hold on 'outcome_unknown'.
  const saveCategoryRecord = async (payload) => {
    try {
      return { row: await categoriesAPI.save(payload), catalog: null };
    } catch (err) {
      if (isDefinitiveError(err)) throw err;
      const outcome = await categoriesAPI.resolveWrite(payload.opId);
      if (outcome === 'aborted') {
        throw Object.assign(new Error('Kategoriya saqlanmadi (aloqa uzildi). Qayta urinib ko\'ring.'),
          { code: 'category_not_saved', definitive: true, cause: err });
      }
      if (outcome !== 'committed') throw err;
      return { row: null, catalog: await refreshCatalog() };
    }
  };

  const addCategory = async (category, { opId = newOperationId() } = {}) => {
    try {
      const { row, catalog } = await saveCategoryRecord({ opId, name: category.name, image: category.image });
      const key = categoryNameKey(category.name);
      const newCategory = row || catalog.categories.find(c => categoryNameKey(c.name) === key);
      if (!newCategory) throw Object.assign(new Error('Saqlangan kategoriya topilmadi'), { code: 'outcome_unknown', definitive: false });
      if (row) setCategories(prev => sortCategories([...prev, newCategory]));
      await logAuditAction({
        action: AUDIT_ACTIONS.CATEGORY_CREATE,
        entityType: 'category',
        entityId: newCategory.id,
        newData: newCategory
      });
      return newCategory;
    } catch (err) {
      console.error('Failed to add category:', err);
      throw await reconcileAfterFailure(err);
    }
  };

  const updateCategory = async (categoryId, updates, { opId = newOperationId() } = {}) => {
    try {
      const oldCategory = categories.find(c => c.id === categoryId);
      // One transaction for the category and (on a rename) its products
      const { row, catalog } = await saveCategoryRecord({
        opId,
        id: categoryId,
        name: updates.name ?? oldCategory?.name,
        image: updates.image ?? oldCategory?.image,
        expectedName: oldCategory?.name ?? null
      });
      const updatedCategory = row || catalog.categories.find(c => c.id === categoryId);
      if (!updatedCategory) throw Object.assign(new Error('Saqlangan kategoriya topilmadi'), { code: 'outcome_unknown', definitive: false });

      if (row) {
        if (oldCategory && updatedCategory.name !== oldCategory.name) {
          setProducts(prev => prev.map(p =>
            p.category === oldCategory.name
              ? { ...p, category: updatedCategory.name, category_name: updatedCategory.name }
              : p
          ));
        }
        setCategories(prev => sortCategories(
          prev.map(category => category.id === categoryId ? updatedCategory : category)
        ));
      }

      await logAuditAction({
        action: AUDIT_ACTIONS.CATEGORY_UPDATE,
        entityType: 'category',
        entityId: categoryId,
        oldData: oldCategory || null,
        newData: updatedCategory
      });

      // Replaced image: remove the old object only if nothing else uses it
      // (skipped while a caller still holds it for this save)
      if (oldCategory?.image && oldCategory.image !== updatedCategory.image) {
        cleanupUnusedImage(oldCategory.image).catch(() => {});
      }
      return updatedCategory;
    } catch (err) {
      console.error('Failed to update category:', err);
      throw await reconcileAfterFailure(err);
    }
  };

  const deleteCategory = async (categoryId) => {
    try {
      const category = categories.find(c => c.id === categoryId);
      if (!category) throw new Error('Kategoriya topilmadi');

      // Refuse to orphan products (client state and database)
      const localCount = countProductsInCategory(products, category.name);
      const productCount = localCount > 0 ? localCount : await categoriesAPI.countProducts(category.name);
      if (productCount > 0) {
        throw Object.assign(
          new Error(`Bu kategoriyada ${productCount} ta mahsulot bor. Avval ularni boshqa kategoriyaga o'tkazing.`),
          { code: 'category_in_use', productCount }
        );
      }

      await categoriesAPI.delete(categoryId);
      setCategories(prev => prev.filter(c => c.id !== categoryId));

      await logAuditAction({
        action: AUDIT_ACTIONS.CATEGORY_DELETE,
        entityType: 'category',
        entityId: categoryId,
        oldData: category
      });

      // Record is gone; now clean up its image if unreferenced (never throws)
      if (category.image) {
        cleanupUnusedImage(category.image).catch(() => {});
      }
    } catch (err) {
      console.error('Failed to delete category:', err);
      throw err.code === 'category_in_use' && err.productCount ? err : await reconcileAfterFailure(err);
    }
  };

  // Persist a new display order for everyone (reorder_categories RPC).
  // Optimistic; on any failure the local order is reverted (and refreshed
  // from the server when the outcome is unknown or the list was stale).
  // Only a confirmed success is audit-logged.
  const reorderCategories = async (reorderedCategories) => {
    const previous = categories;
    const withOrder = reorderedCategories.map((c, i) => ({ ...c, sort_order: i + 1 }));
    setCategories(withOrder);
    try {
      await categoriesAPI.reorder(withOrder.map(c => c.id));
    } catch (err) {
      console.error('Failed to reorder categories:', err);
      setCategories(previous);
      throw await reconcileAfterFailure(err);
    }
    await logAuditAction({
      action: AUDIT_ACTIONS.CATEGORY_REORDER,
      entityType: 'category',
      entityId: 'order',
      oldData: previous.map(c => c.id),
      newData: withOrder.map(c => c.id)
    });
  };

  const toggleCategoryVisibility = async (categoryId, visible) => {
    try {
      const oldCategory = categories.find(c => c.id === categoryId);
      const updatedCategory = await categoriesAPI.toggleVisibility(categoryId, visible);
      setCategories(prev =>
        prev.map(category =>
          category.id === categoryId ? updatedCategory : category
        )
      );
      await logAuditAction({
        action: AUDIT_ACTIONS.CATEGORY_VISIBILITY,
        entityType: 'category',
        entityId: categoryId,
        oldData: { visible: oldCategory?.visible !== false },
        newData: { visible }
      });
      return updatedCategory;
    } catch (err) {
      console.error('Failed to toggle category visibility:', err);
      throw await reconcileAfterFailure(err);
    }
  };

  const toggleProductVisibility = async (productId, visible, { onAuditFailed } = {}) => {
    try {
      const previous = products.find(p => p.id === productId);
      const updatedProduct = await productsAPI.toggleVisibility(productId, visible);
      setProducts(prev =>
        prev.map(product =>
          product.id === productId ? { ...product, visible } : product
        )
      );
      // «product.publish» / «product.hide»: written by admin_set_product_visible
      return updatedProduct;
    } catch (err) {
      console.error('Failed to toggle product visibility:', err);
      throw err;
    }
  };

  const contextValue = useMemo(() => ({
    products,
    categories,
    reviews,
    loading,
    error,
    loadCatalog,
    refreshCatalog,
    addProduct,
    updateProduct,
    deleteProduct,
    toggleProductVisibility,
    addCategory,
    updateCategory,
    deleteCategory,
    reorderCategories,
    toggleCategoryVisibility,
    addReview,
    approveReview,
    deleteReview,
  }), [products, categories, reviews, loading, error, loadCatalog]);

  return <CatalogContext.Provider value={contextValue}>{children}</CatalogContext.Provider>;
};
