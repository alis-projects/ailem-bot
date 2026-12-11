import { useRef } from 'react';
import { ordersAPI, storageAPI } from '../../../../services/api';
import { updateVariantStock, updateVariantImage, updateVariantPrice } from '../../../../utils/variants';
import { parseAxis, axisValues, diffAxis, applyAxisChange, variantsRemovedBy, removeVariant, pruneAxisText } from '../../../../utils/variantEdit';

export function useProductVariants({ formData, setFormData, formErrors, setFormErrors, editingProduct, orders, confirm, toast }) {
  // «Ranglar»/«O'lchamlar» text when the field got focus: the edit is applied
  // to the variants once, when the field is left (see utils/variantEdit.js)
  const axisFocusRef = useRef({});

  // Typing only changes the text; the variants change once, on leaving the field
  const handleAxisTextChange = (field, value) => {
    setFormData(prev => ({ ...prev, [field]: value }));
  };

  const handleAxisFocus = (field) => {
    axisFocusRef.current[field] = formData[field];
  };

  // Apply the colour/size list edit to the existing variants: rename in place
  // (every other field kept), add new combinations, or remove the variants of
  // removed values after a confirmation. See utils/variantEdit.js.
  const commitAxisEdit = async (field) => {
    const before = axisFocusRef.current[field];
    delete axisFocusRef.current[field];
    const current = formData[field];
    if (before === undefined || before === current) return;

    const axis = field === 'colors' ? 'color' : 'size';
    const otherAxis = axis === 'color' ? 'size' : 'color';
    const otherField = field === 'colors' ? 'sizes' : 'colors';
    const revert = () => setFormData(prev => ({ ...prev, [field]: before }));

    const change = diffAxis(parseAxis(before), parseAxis(current));
    if (change.type === 'invalid') {
      toast.error(change.error);
      revert();
      return;
    }
    if (change.type === 'none') return;

    const variants = formData.variants || [];
    const otherValues = variants.length ? axisValues(variants, otherAxis) : parseAxis(formData[otherField]);

    if (change.type === 'rename' && editingProduct) {
      // Unpaid OLD orders (lines without a permanent variantId) carry the old
      // name: they could no longer be paid. Lines with variantId follow the
      // variant through a rename, so they are not counted. Warn first.
      const oldNames = new Set(change.renames.map(([from]) => from.trim().toLocaleLowerCase()));
      const itemAxis = (item) => (axis === 'color' ? (item.color || item.selectedColor) : (item.size || item.selectedSize));
      // Fresh from the database: the orders list in the admin panel may be old
      let pending = orders || [];
      try {
        pending = await ordersAPI.getPendingItems();
      } catch (error) {
        console.error('Failed to load pending orders, using the loaded list:', error);
      }
      const affected = pending.filter(o => o.status === 'pending' && Array.isArray(o.items) && o.items.some(item =>
        (item.productId || item.id || item.product_id) === editingProduct.id &&
        !(item.variantId || item.variant_id) &&
        oldNames.has(String(itemAxis(item) || '').trim().toLocaleLowerCase())));
      if (affected.length > 0) {
        const ok = await confirm({
          title: 'To\'lanmagan buyurtmalar bor',
          message: `${affected.length} ta to'lanmagan buyurtmada eski nom ishlatilgan (${affected.slice(0, 5).map(o => o.orderNumber || o.id).join(', ')}${affected.length > 5 ? ', …' : ''}). Nomi o'zgarsa, ularni to'lab bo'lmaydi, band qilingan dona esa bekor qilinganda omborga qaytmaydi. Avval ularni yakunlash tavsiya etiladi. Baribir o'zgartirasizmi?`,
          type: 'warning',
          confirmText: "O'zgartirish"
        });
        if (!ok) {
          revert();
          return;
        }
      }
    }

    if (change.type === 'remove') {
      const gone = variantsRemovedBy(variants, axis, change);
      if (gone.length > 0) {
        const stock = gone.reduce((sum, v) => sum + (Number(v.stock) || 0), 0);
        const ok = await confirm({
          title: "Variantlarni o'chirish",
          message: `${gone.length} ta variant o'chiriladi: ${gone.map(v => `${v.color} / ${v.size}`).join(', ')}. Omborda jami ${stock} dona. Boshqa variantlar o'zgarmaydi.`,
          type: 'danger',
          confirmText: "O'chirish"
        });
        if (!ok) {
          revert();
          return;
        }
      }
    }

    setFormData(prev => ({ ...prev, variants: applyAxisChange(prev.variants || [], axis, change, otherValues) }));
    if (change.type === 'rename' && variants.length > 0) {
      toast.info(`${change.renames.map(([from, to]) => `«${from}» → «${to}»`).join(', ')}: narx, ombor, rasm, shtrix-kod va hajm narxlari saqlandi`);
    }
  };

  const handleAxisKeyDown = (e) => {
    // Enter must not submit the form before the edit is applied
    if (e.key === 'Enter') {
      e.preventDefault();
      e.currentTarget.blur();
    }
  };

  // Remove exactly one variant; the others stay as they are
  const handleRemoveVariant = async (variant) => {
    const stock = Number(variant.stock) || 0;
    const ok = await confirm({
      title: "Variantni o'chirish",
      message: `«${variant.color} / ${variant.size}» varianti o'chiriladi${stock > 0 ? ` (omborda ${stock} dona)` : ''}. Boshqa variantlar o'zgarmaydi.`,
      type: 'danger',
      confirmText: "O'chirish"
    });
    if (!ok) return;
    setFormData(prev => {
      const variants = removeVariant(prev.variants, variant.color, variant.size);
      return {
        ...prev,
        variants,
        colors: pruneAxisText(prev.colors, variants, 'color'),
        sizes: pruneAxisText(prev.sizes, variants, 'size')
      };
    });
  };

  const handleVariantStockChange = (color, size, newStock) => {
    const updatedVariants = updateVariantStock(formData.variants, color, size, parseInt(newStock) || 0);
    setFormData(prev => ({ ...prev, variants: updatedVariants }));
  };

  const handleVariantPriceChange = (color, size, newPrice) => {
    // A cleared field means «no own price» (null → the product price is used),
    // not 0. Only a positive number is the variant's own price.
    const n = parseFloat(newPrice);
    const updatedVariants = updateVariantPrice(formData.variants, color, size, Number.isFinite(n) && n > 0 ? n : null);
    setFormData(prev => ({ ...prev, variants: updatedVariants }));
  };

  const handleVariantSkuChange = (color, size, sku) => {
    setFormData(prev => ({
      ...prev,
      variants: prev.variants.map(v => (v.color?.toLowerCase() === color.toLowerCase() && v.size?.toLowerCase() === size.toLowerCase()
        ? { ...v, sku: sku.toUpperCase() }
        : v))
    }));
    if (formErrors.sku) setFormErrors(prev => ({ ...prev, sku: null }));
  };

  const handleVariantBarcodeChange = (color, size, barcode) => {
    const updatedVariants = formData.variants.map(v => {
      if (v.color?.toLowerCase() === color.toLowerCase() && v.size?.toLowerCase() === size.toLowerCase()) {
        return { ...v, barcode: barcode || null };
      }
      return v;
    });
    setFormData(prev => ({ ...prev, variants: updatedVariants }));
  };

  const handleVariantImageChange = (color, size, imageUrl) => {
    const updatedVariants = updateVariantImage(formData.variants, color, size, imageUrl);
    setFormData(prev => ({ ...prev, variants: updatedVariants }));
  };

  const handleVariantImageUpload = async (color, size, file) => {
    if (!file) return;

    try {
      const result = await storageAPI.uploadProductImage(file);
      handleVariantImageChange(color, size, result.url);
    } catch (error) {
      console.error('Upload error:', error);
      toast.error('Variant rasmini yuklashda xatolik: ' + error.message);
    }
  };

  return {
    handleAxisTextChange, handleAxisFocus, commitAxisEdit, handleAxisKeyDown, handleRemoveVariant,
    handleVariantStockChange, handleVariantPriceChange, handleVariantSkuChange, handleVariantBarcodeChange,
    handleVariantImageChange, handleVariantImageUpload
  };
}
