import dynamic from 'next/dynamic';
import { AlertTriangle, X } from 'lucide-react';
import APlusEditor from '../../shared/APlusEditor';
import ProductGallery from './ProductGallery';
import ProductVariantsEditor from './ProductVariantsEditor';

const RichTextEditor = dynamic(() => import('../../shared/RichTextEditor'), { ssr: false });

export default function ProductForm({ categories, form }) {
  const {
    editingProduct, fullRecord, closeForm, startEdit, handleSubmit, formData, setFormData, formErrors,
    setFormErrors, handleTagInput, selectTagSuggestion, tagSuggestions, showTagSuggestions,
    setShowTagSuggestions, submitting, variantActions, gallery
  } = form;
  const { handleAxisTextChange, handleAxisFocus, commitAxisEdit, handleAxisKeyDown } = variantActions;

  return (
    <div className="a-card" style={{ padding: 24 }}>
      <div className="flex items-center justify-between mb-6">
        <h4 style={{ fontSize: 16, fontWeight: 650, letterSpacing: '-.01em', color: 'var(--text)', margin: 0 }}>
          {editingProduct ? 'Mahsulotni tahrirlash' : 'Yangi mahsulot qo\'shish'}
        </h4>
        <button
          type="button"
          onClick={closeForm}
          aria-label="Yopish"
          className="a-faint"
          style={{ background: 'none', border: 'none', cursor: 'pointer' }}
        >
          <X className="w-6 h-6" />
        </button>
      </div>

      {editingProduct && fullRecord.status === 'loading' && (
        <div role="status" className="a-muted text-sm py-8 text-center">
          Mahsulot ma'lumotlari yuklanmoqda...
        </div>
      )}

      {editingProduct && fullRecord.status === 'error' && (
        <div role="alert" className="p-4 rounded-lg text-sm" style={{ background: 'var(--danger-weak)', border: '1px solid var(--danger)', color: 'var(--danger)' }}>
          <div className="flex items-center gap-2" style={{ fontWeight: 600 }}>
            <AlertTriangle className="w-4 h-4" />
            Mahsulotni to'liq yuklab bo'lmadi. Saqlash bloklandi.
          </div>
          <p className="mt-1">{fullRecord.error}</p>
          <div className="flex gap-2 mt-3">
            <button type="button" className="a-btn" onClick={() => startEdit(editingProduct)}>
              Qayta urinish
            </button>
            <button type="button" className="a-btn" onClick={closeForm}>
              Yopish
            </button>
          </div>
        </div>
      )}

      {(!editingProduct || fullRecord.status === 'ready') && (
      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Product Information */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="md:col-span-2">
            <label className="a-muted" style={{ display: 'block', fontSize: 12.5, fontWeight: 500, marginBottom: 8 }}>Mahsulot nomi *</label>
            <input
              type="text"
              value={formData.name}
              onChange={(e) => {
                setFormData(prev => ({ ...prev, name: e.target.value }));
                if (formErrors.name) setFormErrors({ ...formErrors, name: null });
              }}
              className="a-input"
              style={formErrors.name ? { borderColor: 'var(--danger)', background: 'var(--danger-weak)' } : undefined}
              placeholder="Masalan: Choyshablar to'plami"
            />
            {formErrors.name && <p className="text-xs mt-1" style={{ color: 'var(--danger)' }}>{formErrors.name}</p>}
          </div>

          <div className="md:col-span-2">
            <div className="a-muted" style={{ fontSize: 12.5, fontWeight: 500, marginBottom: 8 }}>Tavsif</div>
            <RichTextEditor
              label="Tavsif"
              value={formData.description || ''}
              onChange={(value) => setFormData(prev => (prev.description === value ? prev : { ...prev, description: value }))}
              placeholder="Mahsulot haqida batafsil ma'lumot..."
            />
          </div>

          <div className="md:col-span-2">
            <label className="a-muted" style={{ display: 'block', fontSize: 12.5, fontWeight: 500, marginBottom: 8 }}>Material</label>
            <input
              type="text"
              value={formData.material}
              onChange={(e) => setFormData(prev => ({ ...prev, material: e.target.value }))}
              className="a-input"
              placeholder="Masalan: Paxta"
            />
          </div>

          <div>
            <label className="a-muted" style={{ display: 'block', fontSize: 12.5, fontWeight: 500, marginBottom: 8 }}>Ranglar</label>
            <input
              type="text"
              value={formData.colors}
              onChange={(e) => handleAxisTextChange('colors', e.target.value)}
              onFocus={() => handleAxisFocus('colors')}
              onBlur={() => commitAxisEdit('colors')}
              onKeyDown={handleAxisKeyDown}
              className="a-input"
              placeholder="Oq, Qora, Ko'k (vergul bilan ajratilgan)"
            />
          </div>

          <div>
            <label className="a-muted" style={{ display: 'block', fontSize: 12.5, fontWeight: 500, marginBottom: 8 }}>O'lchamlar</label>
            <input
              type="text"
              value={formData.sizes}
              onChange={(e) => handleAxisTextChange('sizes', e.target.value)}
              onFocus={() => handleAxisFocus('sizes')}
              onBlur={() => commitAxisEdit('sizes')}
              onKeyDown={handleAxisKeyDown}
              className="a-input"
              placeholder="Kichik, O'rta, Katta (vergul bilan ajratilgan)"
            />
          </div>

          <div className="md:col-span-2 relative">
            <label className="a-muted" style={{ display: 'block', fontSize: 12.5, fontWeight: 500, marginBottom: 8 }}>Teglar *</label>
            <input
              type="text"
              value={formData.tags}
              onChange={(e) => {
                handleTagInput(e.target.value);
                if (formErrors.tags) setFormErrors({ ...formErrors, tags: null });
              }}
              onFocus={() => {
                if (tagSuggestions.length > 0) setShowTagSuggestions(true);
              }}
              onBlur={() => {
                setTimeout(() => setShowTagSuggestions(false), 200);
              }}
              className="a-input"
              style={formErrors.tags ? { borderColor: 'var(--danger)', background: 'var(--danger-weak)' } : undefined}
              placeholder="choyshablar, paxta, hashamatli, yumshoq (vergul bilan ajratilgan)"
            />
            {showTagSuggestions && tagSuggestions.length > 0 && (
              <div className="absolute z-50 w-full mt-1 rounded-lg max-h-40 overflow-y-auto" style={{ background: 'var(--surface)', border: '1px solid var(--border)', boxShadow: 'var(--a-shadow)' }}>
                {tagSuggestions.map((tag, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => selectTagSuggestion(tag)}
                    className="w-full px-3 py-2 text-left text-sm last:border-b-0"
                    style={{ color: 'var(--text)', borderBottom: '1px solid var(--border)' }}
                  >
                    {tag}
                  </button>
                ))}
              </div>
            )}
            {formErrors.tags && <p className="text-xs mt-1" style={{ color: 'var(--danger)' }}>{formErrors.tags}</p>}
            <p className="a-faint text-xs mt-1">Teglar qidiruv uchun ishlatiladi - kalit so'zlarni vergul bilan ajrating</p>
          </div>
        </div>

        {/* Pricing and Details */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-4" style={{ borderTop: '1px solid var(--border)' }}>

        <div>
          <label className="a-muted" style={{ display: 'block', fontSize: 12.5, fontWeight: 500, marginBottom: 8 }}>Narxi (UZS) *</label>
          <input
            type="number"
            value={formData.price}
            onChange={(e) => {
              setFormData(prev => ({ ...prev, price: e.target.value }));
              if (formErrors.price) setFormErrors({ ...formErrors, price: null });
            }}
            className="a-input"
            style={formErrors.price ? { borderColor: 'var(--danger)', background: 'var(--danger-weak)' } : undefined}
          />
          {formErrors.price && <p className="text-xs mt-1" style={{ color: 'var(--danger)' }}>{formErrors.price}</p>}
        </div>

        <div>
          <label className="a-muted" style={{ display: 'block', fontSize: 12.5, fontWeight: 500, marginBottom: 8 }}>Chegirma narxi (UZS)</label>
          <input
            type="number"
            value={formData.salePrice}
            onChange={(e) => {
              setFormData(prev => ({ ...prev, salePrice: e.target.value }));
              if (formErrors.salePrice) setFormErrors({ ...formErrors, salePrice: null });
            }}
            className="a-input"
            style={formErrors.salePrice ? { borderColor: 'var(--danger)', background: 'var(--danger-weak)' } : undefined}
          />
          {formErrors.salePrice && <p className="text-xs mt-1" style={{ color: 'var(--danger)' }}>{formErrors.salePrice}</p>}
        </div>

        <div>
          <label className="a-muted" style={{ display: 'block', fontSize: 12.5, fontWeight: 500, marginBottom: 8 }}>Kategoriya *</label>
          <select
            value={formData.category}
            onChange={(e) => {
              setFormData(prev => ({ ...prev, category: e.target.value }));
              if (formErrors.category) setFormErrors({ ...formErrors, category: null });
            }}
            className="a-input"
            style={formErrors.category ? { borderColor: 'var(--danger)', background: 'var(--danger-weak)' } : undefined}
          >
            <option value="">Kategoriyani tanlang</option>
            {categories?.map(cat => (
              <option key={cat.id} value={cat.name}>{cat.name}</option>
            ))}
          </select>
          {formErrors.category && <p className="text-xs mt-1" style={{ color: 'var(--danger)' }}>{formErrors.category}</p>}
        </div>

        {(!formData.variants || formData.variants.length === 0) && (
          <div>
            <label className="a-muted" style={{ display: 'block', fontSize: 12.5, fontWeight: 500, marginBottom: 8 }}>Ombor miqdori *</label>
            <input
              type="number"
              value={formData.stock}
              onChange={(e) => {
                setFormData(prev => ({ ...prev, stock: e.target.value }));
                if (formErrors.stock) setFormErrors({ ...formErrors, stock: null });
              }}
              className="a-input"
              style={formErrors.stock ? { borderColor: 'var(--danger)', background: 'var(--danger-weak)' } : undefined}
            />
            {formErrors.stock && <p className="text-xs mt-1" style={{ color: 'var(--danger)' }}>{formErrors.stock}</p>}
          </div>
        )}

        <div>
          <label className="a-muted" style={{ display: 'block', fontSize: 12.5, fontWeight: 500, marginBottom: 8 }}>Vazni</label>
          <div className="relative">
            <input
              type="number"
              step="0.01"
              value={formData.weight}
              onChange={(e) => setFormData(prev => ({ ...prev, weight: e.target.value }))}
              className="a-input"
              style={{ paddingRight: 48 }}
              placeholder="Masalan: 1.5"
            />
            <span className="a-faint text-sm absolute right-3 top-1/2 -translate-y-1/2">kg</span>
          </div>
        </div>

        <div>
          <label className="a-muted" style={{ display: 'block', fontSize: 12.5, fontWeight: 500, marginBottom: 8 }}>Belgisi</label>
          <select
            value={formData.badge}
            onChange={(e) => setFormData(prev => ({ ...prev, badge: e.target.value }))}
            className="a-input"
          >
            <option value="">Yo'q</option>
            <option value="BEST SELLER">ENG KO'P SOTILGAN</option>
            <option value="NEW ARRIVAL">YANGI KELDI</option>
            <option value="SALE">CHEGIRMA</option>
            <option value="LIMITED">CHEKLANGAN</option>
            <option value="2+">2+ CHEGIRMA</option>
            <option value="3+">3+ CHEGIRMA</option>
            <option value="4+">4+ CHEGIRMA</option>
            <option value="5+">5+ CHEGIRMA</option>
          </select>
        </div>

        <div>
          <label className="a-muted" style={{ display: 'block', fontSize: 12.5, fontWeight: 500, marginBottom: 8 }}>Shtrix-kod (Barcode)</label>
          <input
            type="text"
            value={formData.barcode}
            onChange={(e) => setFormData(prev => ({ ...prev, barcode: e.target.value }))}
            className="a-input"
            placeholder="Masalan: 4750001234567"
          />
          <p className="a-faint text-xs mt-1">Kassir skaneri uchun mahsulot shtrix-kodi</p>
        </div>

        <div>
          <label className="a-muted" style={{ display: 'block', fontSize: 12.5, fontWeight: 500, marginBottom: 8 }}>UZUM havola</label>
          <input
            type="url"
            value={formData.uzumUrl}
            onChange={(e) => setFormData(prev => ({ ...prev, uzumUrl: e.target.value }))}
            className="a-input"
            placeholder="https://uzum.uz/uz/product/..."
          />
          <p className="a-faint text-xs mt-1">UZUM marketplace sahifasi havolasi</p>
        </div>

        <ProductVariantsEditor formData={formData} setFormData={setFormData} formErrors={formErrors} editingProduct={editingProduct} actions={variantActions} />

        <ProductGallery gallery={gallery} error={formErrors.images} />

        </div>

        {/* A+ Content Section */}
        <div className="md:col-span-2">
          <div className="rounded-lg p-4" style={{ border: '1px solid var(--border)' }}>
            <APlusEditor
              value={formData.aPlusContent}
              onChange={(value) => setFormData(prev => ({ ...prev, aPlusContent: value }))}
            />
          </div>
        </div>

        {formErrors.sku && (
          <div role="alert" className="md:col-span-2 rounded-lg p-3 text-sm" style={{ background: 'var(--danger-weak, #fef2f2)', border: '1px solid var(--danger)', color: 'var(--danger)' }}>
            {formErrors.sku}
          </div>
        )}

        {formErrors.save && (
          <div role="alert" className="md:col-span-2 rounded-lg p-3 text-sm" style={{ background: 'var(--danger-weak, #fef2f2)', border: '1px solid var(--danger)', color: 'var(--danger)' }}>
            {formErrors.save}
          </div>
        )}

        <div className="md:col-span-2 flex gap-4">
          <button
            type="submit"
            disabled={submitting}
            className={`a-btn a-btn-primary ${submitting ? 'opacity-50 cursor-wait' : ''}`}
            style={{ padding: '10px 24px' }}
          >
            {submitting && (
              <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
              </svg>
            )}
            {submitting ? 'Saqlanmoqda...' : (editingProduct ? 'Yangilash' : 'Qo\'shish')}
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={closeForm}
            className={`a-btn ${submitting ? 'opacity-50 cursor-not-allowed' : ''}`}
            style={{ padding: '10px 24px' }}
          >
            Bekor qilish
          </button>
        </div>
      </form>
      )}
    </div>
  );
}
