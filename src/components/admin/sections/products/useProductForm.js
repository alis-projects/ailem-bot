import { useMemo, useRef, useState } from 'react';
import { productsAPI } from '../../../../services/api';
import { notifyProductBackInStock } from '../../../../services/stockNotifications';
import { emptyProductForm, productToForm, productImages, stockError, formSnapshot } from '../../../../utils/productForm';
import { newDuplicateSkus, duplicateSkuMessage } from '../../../../utils/variantSku';
import { useAdminExitGuard, useBrowserExitGuard } from '../../exitGuard';
import { useProductGallery } from './useProductGallery';
import { useProductVariants } from './useProductVariants';

export function useProductForm({ products, orders, addProduct, updateProduct, confirm, toast, auditFailed }) {
  // Form state - all managed internally now
  const [showForm, setShowForm] = useState(false);
  const [editingProduct, setEditingProduct] = useState(null);
  const [formData, setFormData] = useState(emptyProductForm);
  // Form state + images as the form was opened; differs → unsaved changes
  const [baseline, setBaseline] = useState(null);
  // The product a «Nusxa» form was copied from ({ id, name }), for the audit log
  const copySourceRef = useRef(null);

  // Other local state
  const [submitting, setSubmitting] = useState(false);
  const [formErrors, setFormErrors] = useState({});
  const [tagSuggestions, setTagSuggestions] = useState([]);
  const [showTagSuggestions, setShowTagSuggestions] = useState(false);
  // Full-record load for editing: idle | loading | ready | error
  const [fullRecord, setFullRecord] = useState({ status: 'idle', error: null });
  const editRequestRef = useRef(0);

  const gallery = useProductGallery(toast);
  const { allImages, setAllImages, uploadingImage } = gallery;
  const variantActions = useProductVariants({
    formData, setFormData, formErrors, setFormErrors, editingProduct, orders, confirm, toast
  });

  // Get all existing tags from products for auto-suggest
  const allExistingTags = useMemo(() => {
    const tags = new Set();
    products.forEach(product => {
      if (product.tags) {
        product.tags.forEach(tag => tags.add(tag.toLowerCase()));
      }
    });
    return Array.from(tags).sort();
  }, [products]);

  // Handle tag input and suggestions
  const handleTagInput = (value) => {
    setFormData(prev => ({ ...prev, tags: value }));
    const tags = value.split(',');
    const currentTag = tags[tags.length - 1].trim().toLowerCase();

    if (currentTag.length >= 2) {
      const suggestions = allExistingTags.filter(tag =>
        tag.includes(currentTag) && !tags.slice(0, -1).map(t => t.trim().toLowerCase()).includes(tag)
      ).slice(0, 5);
      setTagSuggestions(suggestions);
      setShowTagSuggestions(suggestions.length > 0);
    } else {
      setShowTagSuggestions(false);
    }
  };

  const selectTagSuggestion = (tag) => {
    const tags = formData.tags.split(',').map(t => t.trim());
    tags[tags.length - 1] = tag;
    setFormData(prev => ({ ...prev, tags: tags.join(', ') + ', ' }));
    setShowTagSuggestions(false);
  };

  // Form validation
  const validateForm = () => {
    const errors = {};

    if (!formData.name.trim()) {
      errors.name = 'Mahsulot nomi kiritilishi shart';
    }

    if (!formData.price || parseFloat(formData.price) <= 0) {
      errors.price = 'Narx kiritilishi shart';
    }

    if (formData.salePrice && parseFloat(formData.salePrice) >= parseFloat(formData.price)) {
      errors.salePrice = 'Chegirma narxi asosiy narxdan kam bo\'lishi kerak';
    }

    if (!formData.category) {
      errors.category = 'Kategoriya tanlanishi shart';
    }

    if (!formData.tags.trim()) {
      errors.tags = 'Kamida bitta teg kiritilishi shart';
    }

    const hasVariants = formData.variants && formData.variants.length > 0;
    if (!hasVariants) {
      const stockProblem = stockError(formData.stock);
      if (stockProblem) errors.stock = stockProblem;
    }

    if (allImages.length === 0) {
      errors.images = 'Kamida bitta rasm yuklanishi shart';
    }

    if (hasVariants) {
      const variantKeys = formData.variants.map(v => `${v.color}-${v.size}`.trim().toLocaleLowerCase());
      const uniqueKeys = new Set(variantKeys);
      if (variantKeys.length !== uniqueKeys.size) {
        errors.variants = 'Takroriy variantlar mavjud';
      }
      // SKU must be unique within the product (the database refuses it too)
      const skuDups = newDuplicateSkus(formData.variants, editingProduct?.variants || []);
      if (skuDups.length > 0) errors.sku = duplicateSkuMessage(skuDups);
    }

    setFormErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    await saveForm();
  };

  // Saves the open form; true when the product was saved (and the form closed)
  const saveForm = async () => {
    // Never save an edit that did not start from the full database record
    if (editingProduct && fullRecord.status !== 'ready') {
      toast.error('Mahsulot to\'liq yuklanmadi. Saqlash mumkin emas.');
      return false;
    }

    if (!validateForm()) {
      toast.error('Formada xatolar bor. Belgilangan maydonlarni tekshiring.');
      return false;
    }

    try {
      setSubmitting(true);

      if (!addProduct || !updateProduct) {
        toast.error('Tizim tayyor emas. Iltimos, biroz kuting va qayta urinib ko\'ring.');
        return false;
      }

      const productData = {
        name: formData.name,
        description: formData.description,
        price: parseFloat(formData.salePrice || formData.price),
        originalPrice: formData.salePrice ? parseFloat(formData.price) : null,
        category: formData.category,
        imageUrl: allImages[0],
        images: allImages,
        weight: formData.weight ? parseFloat(formData.weight) : null,
        stock: formData.variants?.length > 0 ? (parseInt(formData.stock) || 0) : parseInt(formData.stock, 10),
        badge: formData.badge || null,
        material: formData.material || null,
        colors: formData.colors ? formData.colors.split(',').map(c => c.trim()).filter(c => c) :
          (formData.variants && formData.variants.length > 0
            ? [...new Set(formData.variants.map(v => v.color).filter(Boolean))]
            : []),
        sizes: formData.sizes ? formData.sizes.split(',').map(s => s.trim()).filter(s => s) :
          (formData.variants && formData.variants.length > 0
            ? [...new Set(formData.variants.map(v => v.size).filter(Boolean))]
            : []),
        tags: formData.tags ? formData.tags.split(',').map(t => t.trim().toLowerCase()).filter(t => t) : [],
        // Keep saved variant fields verbatim, including legacy bulk prices.
        variants: formData.variants || [],
        barcode: formData.barcode || null,
        uzumUrl: formData.uzumUrl || null,
        aPlusContent: formData.aPlusContent || null
      };

      if (editingProduct) {
        const oldStock = editingProduct.stock || 0;
        const newStock = productData.stock || 0;
        const stockIncreased = oldStock === 0 && newStock > 0;

        const variantsToNotify = [];
        if (productData.variants && productData.variants.length > 0) {
          productData.variants.forEach((newVariant) => {
            const oldVariant = editingProduct.variants?.find(
              v => v.color === newVariant.color && v.size === newVariant.size
            );
            const oldVarStock = oldVariant?.stock || 0;
            const newVarStock = newVariant.stock || 0;

            if (oldVarStock === 0 && newVarStock > 0) {
              variantsToNotify.push({
                color: newVariant.color,
                size: newVariant.size
              });
            }
          });
        }

        // expectedUpdatedAt: refuse if the product changed since the form loaded it
        await updateProduct(editingProduct.id, productData, { expectedUpdatedAt: editingProduct.updated_at, before: editingProduct, onAuditFailed: auditFailed('Mahsulot saqlandi') });

        if (stockIncreased || variantsToNotify.length > 0) {
          const productWithId = { ...productData, id: editingProduct.id };
          (async () => {
            try {
              if (stockIncreased && (!productData.variants || productData.variants.length === 0)) {
                await notifyProductBackInStock(productWithId);
              }
              for (const variant of variantsToNotify) {
                await notifyProductBackInStock(productWithId, variant.color, variant.size);
              }
            } catch (error) {
              console.error('❌ Failed to send stock notifications:', error);
            }
          })();
        }
      } else {
        await addProduct(productData, { copyOf: copySourceRef.current, onAuditFailed: auditFailed(copySourceRef.current ? 'Nusxa saqlandi' : 'Mahsulot qo\'shildi') });
      }

      toast.success(editingProduct ? 'Mahsulot yangilandi' : 'Mahsulot qo\'shildi');

      closeForm();
      return true;
    } catch (error) {
      console.error('❌ Failed to save product:', error);
      if (error?.code === 'reserved_variant_changed' || error?.code === 'product_stale' || error?.code === 'duplicate_variant_sku') {
        // Shown in the form next to the save button; the form keeps the edits
        setFormErrors(prev => ({ ...prev, save: error.message }));
        toast.error(error.message);
      } else {
        toast.error(`Mahsulotni saqlashda xatolik: ${error.message}`);
      }
      return false;
    } finally {
      setSubmitting(false);
    }
  };

  // The catalog in AdminContext may be the "lightweight" one (no description,
  // images, a_plus_content). Editing must start from the full database record,
  // otherwise saving writes those fields back empty. Saving stays blocked until
  // the full record has loaded.
  const startEdit = async (product) => {
    const requestId = ++editRequestRef.current;
    setEditingProduct(product);
    setFullRecord({ status: 'loading', error: null });
    setFormErrors({});
    setAllImages([]);
    setBaseline(null);
    copySourceRef.current = null;
    setShowForm(true);
    try {
      const full = await productsAPI.getById(product.id);
      if (requestId !== editRequestRef.current) return; // another product was opened or the form was closed
      if (!full || full.id !== product.id) throw new Error('Mahsulot topilmadi');
      fillFormFromProduct(full);
      setFullRecord({ status: 'ready', error: null });
    } catch (error) {
      if (requestId !== editRequestRef.current) return;
      console.error('❌ Failed to load full product:', error);
      setFullRecord({ status: 'error', error: error?.message || 'Noma\'lum xatolik' });
    }
  };

  const closeForm = () => {
    editRequestRef.current++; // ignore a full-record load that is still in flight
    setShowForm(false);
    setEditingProduct(null);
    setFormData(emptyProductForm());
    setAllImages([]);
    setFormErrors({});
    setFullRecord({ status: 'idle', error: null });
    setBaseline(null);
    copySourceRef.current = null;
  };

  const isFormDirty = showForm && baseline !== null && formSnapshot(formData, allImages) !== baseline;

  const settleUnsavedChanges = async (prompt = 'Yangi mahsulot ochishdan oldin') => {
    if (isFormDirty) {
      const choice = await confirm({
        title: 'Saqlanmagan o\'zgarishlar',
        message: `«${formData.name || 'Yangi mahsulot'}» kartasida saqlanmagan o'zgarishlar bor. ${prompt} ularni saqlaysizmi?`,
        type: 'warning',
        confirmText: 'Saqlash',
        extraText: 'O\'zgarishlarni bekor qilish',
        cancelText: 'Tahrirga qaytish'
      });
      if (choice === true) return saveForm(); // on errors the card stays open with them shown
      if (choice !== 'extra') return false;
    }
    return true;
  };

  const askToLeave = () => {
    if (submitting) {
      toast.info('Mahsulot saqlanmoqda, biroz kuting');
      return false;
    }
    if (uploadingImage) {
      toast.info('Rasm yuklanmoqda, biroz kuting');
      return false;
    }
    return settleUnsavedChanges("Bo'limdan chiqishdan oldin");
  };
  useAdminExitGuard(askToLeave);
  useBrowserExitGuard(isFormDirty || submitting || uploadingImage, askToLeave);

  // «Mahsulot qo'shish»: always a clean create form
  const openNewForm = async () => {
    if (!(await settleUnsavedChanges())) return;
    closeForm();
    const fresh = emptyProductForm();
    setFormData(fresh);
    setBaseline(formSnapshot(fresh, []));
    setShowForm(true);
  };

  const fillFormFromProduct = (product) => {
    setEditingProduct(product);
    const images = productImages(product);
    const form = productToForm(product);
    setAllImages(images);
    setFormData(form);
    setBaseline(formSnapshot(form, images));
  };

  // «Nusxa»: a new product from the FULL record of the original (the catalog in
  // the admin panel may be the lightweight one, without description/images/A+).
  // Prices stay as they are (regular + sale), barcodes and variant ids do not:
  // the database gives the copy's variants new ids on insert.
  const handleDuplicate = async (product) => {
    if (!(await settleUnsavedChanges())) return;
    const requestId = ++editRequestRef.current;
    let full;
    try {
      full = await productsAPI.getById(product.id);
      if (!full || full.id !== product.id) throw new Error('Mahsulot topilmadi');
    } catch (error) {
      console.error('❌ Failed to load product for copying:', error);
      toast.error(`Nusxa olish uchun mahsulot yuklanmadi: ${error?.message || ''}`);
      return;
    }
    if (requestId !== editRequestRef.current) return;
    const form = productToForm(full, { copy: true });
    const images = productImages(full);
    setEditingProduct(null); // Not editing, creating new
    copySourceRef.current = { id: full.id, name: full.name };
    setFullRecord({ status: 'idle', error: null });
    setFormErrors({});
    setAllImages(images);
    setFormData(form);
    setBaseline(formSnapshot(form, images));
    setShowForm(true);
    toast.info('Mahsulot nusxalandi. Tahrirlang va saqlang.');
  };

  return {
    showForm, openNewForm, startEdit, settleUnsavedChanges, handleDuplicate, closeForm, handleSubmit,
    editingProduct, fullRecord, formData, setFormData, formErrors, setFormErrors, submitting,
    handleTagInput, selectTagSuggestion, tagSuggestions, showTagSuggestions, setShowTagSuggestions,
    gallery, variantActions
  };
}
