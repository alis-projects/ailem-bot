import { AlertTriangle, ImagePlus, Trash2, X } from 'lucide-react';
import { getTotalVariantStock } from '../../../../utils/variants';
import { newDuplicateSkus, normalizeSku } from '../../../../utils/variantSku';

export default function ProductVariantsEditor({ formData, setFormData, formErrors, editingProduct, actions }) {
  const {
    handleVariantImageChange, handleVariantImageUpload, handleRemoveVariant, handleVariantPriceChange,
    handleVariantStockChange, handleVariantSkuChange, handleVariantBarcodeChange
  } = actions;

  if (formData.variants.length === 0) return null;

  return (
    <div className="md:col-span-2 rounded-lg p-4" style={{ background: 'var(--surface-2)', border: `1px solid ${formErrors.variants ? 'var(--danger)' : 'var(--border)'}` }}>
      <div className="flex items-center justify-between mb-3">
        <label className="block text-sm" style={{ fontWeight: 700, color: formErrors.variants ? 'var(--danger)' : 'var(--text)' }}>
          Variant inventarizatsiyasi ({formData.variants.length} ta variant)
        </label>
        <span className="text-xs font-medium" style={{ color: formErrors.variants ? 'var(--danger)' : 'var(--text-2)' }}>
          Jami: {getTotalVariantStock(formData.variants)} dona
        </span>
      </div>
      {formErrors.variants && (
        <div className="mb-3 p-2 rounded text-xs flex items-center gap-2" style={{ background: 'var(--danger-weak)', border: '1px solid var(--danger)', color: 'var(--danger)' }}>
          <AlertTriangle className="w-4 h-4" />
          {formErrors.variants}
        </div>
      )}
      <p className="text-xs mb-3" style={{ color: formErrors.variants ? 'var(--danger)' : 'var(--text-2)' }}>
        Har bir rang + o'lcham kombinatsiyasi uchun miqdorni kiriting
      </p>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 max-h-96 overflow-y-auto">
        {formData.variants.map((variant) => (
          <div
            key={`${variant.color}|${variant.size}`}
            className="flex items-start gap-3 p-3 rounded transition-colors"
            style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
          >
            <div className="flex-shrink-0">
              {variant.image ? (
                <div className="relative w-16 h-16 rounded overflow-hidden" style={{ border: '2px solid var(--accent)' }}>
                  <img
                    src={variant.image}
                    alt={`${variant.color} - ${variant.size}`}
                    className="w-full h-full object-cover"
                  />
                  <button
                    type="button"
                    onClick={() => handleVariantImageChange(variant.color, variant.size, null)}
                    className="absolute top-0 right-0 text-white p-0.5 rounded-bl"
                    style={{ background: 'var(--danger)' }}
                    title="Rasmni o'chirish"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ) : (
                <label className="w-16 h-16 flex items-center justify-center rounded cursor-pointer transition-colors" style={{ border: '2px dashed var(--border)' }}>
                  <ImagePlus className="w-6 h-6 a-faint" />
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => e.target.files[0] && handleVariantImageUpload(variant.color, variant.size, e.target.files[0])}
                    className="hidden"
                  />
                </label>
              )}
            </div>

            <div className="flex-1">
              <div className="text-sm font-medium mb-2 flex items-center justify-between gap-2">
                <span>
                  <span style={{ color: 'var(--text)' }}>{variant.color}</span>
                  <span className="a-faint mx-1">•</span>
                  <span style={{ color: 'var(--text)' }}>{variant.size}</span>
                </span>
                <button
                  type="button"
                  onClick={() => handleRemoveVariant(variant)}
                  className="p-1 rounded"
                  style={{ color: 'var(--danger)' }}
                  title="Variantni o'chirish"
                  aria-label={`Variantni o'chirish: ${variant.color} / ${variant.size}`}
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
              <div className="flex flex-col gap-2">
                <div className="flex items-center gap-2">
                  <span className="a-muted text-xs w-12">Narxi:</span>
                  <input
                    type="number"
                    min="0"
                    value={variant.price || ''}
                    onChange={(e) => handleVariantPriceChange(variant.color, variant.size, e.target.value)}
                    className="a-input text-sm"
                    style={{ width: 96, padding: '4px 8px' }}
                    placeholder={formData.salePrice || formData.price || '0'}
                  />
                  <span className="a-faint text-xs">UZS</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="a-muted text-xs w-12">Ombor:</span>
                  <input
                    type="number"
                    min="0"
                    value={variant.stock}
                    onChange={(e) => handleVariantStockChange(variant.color, variant.size, e.target.value)}
                    className="a-input text-sm"
                    style={{ width: 96, padding: '4px 8px' }}
                    placeholder="0"
                  />
                  <span className="a-faint text-xs">dona</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="a-muted text-xs w-12">SKU:</span>
                  <input
                    type="text"
                    aria-label={`SKU: ${variant.color} / ${variant.size}`}
                    value={variant.sku || ''}
                    onChange={(e) => handleVariantSkuChange(variant.color, variant.size, e.target.value)}
                    className="a-input text-sm font-mono"
                    style={{ width: 112, padding: '4px 8px', ...(formErrors.sku && newDuplicateSkus(formData.variants, editingProduct?.variants || []).some(d => d.sku === normalizeSku(variant.sku)) ? { borderColor: 'var(--danger)' } : {}) }}
                    placeholder="SKU"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <span className="a-muted text-xs w-12">Shtrix:</span>
                  <input
                    type="text"
                    value={variant.barcode || ''}
                    onChange={(e) => handleVariantBarcodeChange(variant.color, variant.size, e.target.value)}
                    className="a-input text-sm font-mono"
                    style={{ width: 112, padding: '4px 8px' }}
                    placeholder="Shtrix-kod"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <span className="a-muted text-xs w-12">Vazni:</span>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={variant.weight || ''}
                    onChange={(e) => {
                      const updatedVariants = formData.variants.map(v => {
                        if (v.color?.toLowerCase() === variant.color.toLowerCase() && v.size?.toLowerCase() === variant.size.toLowerCase()) {
                          return { ...v, weight: e.target.value ? parseFloat(e.target.value) : null };
                        }
                        return v;
                      });
                      setFormData(prev => ({ ...prev, variants: updatedVariants }));
                    }}
                    className="a-input text-sm"
                    style={{ width: 80, padding: '4px 8px' }}
                    placeholder={formData.weight || '0.5'}
                  />
                  <span className="a-faint text-xs">kg</span>
                </div>
              </div>
              {variant.image && (
                <div className="mt-1 text-xs flex items-center gap-1" style={{ color: 'var(--ok)' }}>
                  <ImagePlus className="w-3 h-3" />
                  Maxsus rasm o'rnatilgan
                </div>
              )}
            </div>
          </div>
        ))}
      </div>

      <div className="mt-3 p-2 rounded" style={{ background: 'var(--warn-weak)', border: '1px solid var(--warn)' }}>
        <p className="text-xs" style={{ color: 'var(--warn)' }}>
          💡 <strong>Eslatma:</strong> Har bir variant uchun alohida narx va ombor qoldig'ini belgilashingiz mumkin.
          Agar narx bo'sh qoldirilsa, asosiy narx ishlatiladi.
        </p>
      </div>
    </div>
  );
}
