import { AlertTriangle, ChevronRight, ImagePlus, Upload, X } from 'lucide-react';

export default function ProductGallery({ gallery, error }) {
  const {
    allImages, uploadingImage, showUrlInput, setShowUrlInput, imageUrl, setImageUrl,
    handleAddImageUrl, handleMultiImageUpload, handleRemoveImage, handleMoveImage
  } = gallery;

  return (
    <div className="md:col-span-2">
      <label className="a-muted" style={{ display: 'block', fontSize: 12.5, fontWeight: 500, marginBottom: 8 }}>
        Mahsulot rasmlari * {allImages.length > 0 && <span className="a-faint font-normal">({allImages.length} ta rasm)</span>}
      </label>

      {error && (
        <div className="mb-3 p-2 rounded text-xs flex items-center gap-2" style={{ background: 'var(--danger-weak)', border: '1px solid var(--danger)', color: 'var(--danger)' }}>
          <AlertTriangle className="w-4 h-4" />
          {error}
        </div>
      )}

      {allImages.length > 0 && (
        <div className="mb-4 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
          {allImages.map((imgUrl, index) => (
            <div key={index} className="relative group">
              <div className="aspect-square rounded-lg overflow-hidden" style={{ border: '2px solid var(--border)', background: 'var(--surface-2)' }}>
                <img
                  src={imgUrl}
                  alt={`Mahsulot ${index + 1}`}
                  className="w-full h-full object-cover"
                  onError={(e) => {
                    e.target.src = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="100" height="100"%3E%3Crect fill="%23ddd" width="100" height="100"/%3E%3Ctext fill="%23999" x="50%25" y="50%25" text-anchor="middle" dy=".3em"%3EXato%3C/text%3E%3C/svg%3E';
                  }}
                />
              </div>

              {index === 0 && (
                <div className="absolute top-1 left-1 bg-accent text-white text-xs px-2 py-1 rounded font-medium">
                  Asosiy
                </div>
              )}

              <div className="absolute inset-0 bg-black bg-opacity-0 group-hover:bg-opacity-50 transition-all flex items-center justify-center gap-1 opacity-0 group-hover:opacity-100">
                {index > 0 && (
                  <button
                    type="button"
                    onClick={() => handleMoveImage(index, index - 1)}
                    className="p-1.5 rounded-lg transition-colors"
                    style={{ background: 'var(--surface)', color: 'var(--text)' }}
                    title="Chapga ko'chirish"
                  >
                    <ChevronRight className="w-4 h-4 rotate-180" />
                  </button>
                )}
                {index < allImages.length - 1 && (
                  <button
                    type="button"
                    onClick={() => handleMoveImage(index, index + 1)}
                    className="p-1.5 rounded-lg transition-colors"
                    style={{ background: 'var(--surface)', color: 'var(--text)' }}
                    title="O'ngga ko'chirish"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleRemoveImage(index)}
                  className="p-1.5 rounded-lg text-white transition-colors"
                  style={{ background: 'var(--danger)' }}
                  title="Rasmni o'chirish"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="flex gap-2 flex-wrap">
        <label className={`a-btn a-btn-primary flex-1 min-w-[200px] justify-center ${uploadingImage ? 'opacity-50 cursor-wait' : ''}`} style={{ padding: '12px 16px' }}>
          <Upload className="w-5 h-5" />
          <span>{uploadingImage ? 'Yuklanmoqda...' : (allImages.length === 0 ? 'Rasmlarni yuklash' : 'Rasm qo\'shish')}</span>
          <input
            type="file"
            accept="image/*"
            multiple
            onChange={handleMultiImageUpload}
            className="hidden"
            disabled={uploadingImage}
          />
        </label>

        <button
          type="button"
          onClick={() => setShowUrlInput(!showUrlInput)}
          className="a-btn"
          style={{ padding: '12px 16px' }}
        >
          <ImagePlus className="w-5 h-5" />
          <span>URL orqali</span>
        </button>
      </div>

      {showUrlInput && (
        <div className="mt-3 flex gap-2">
          <input
            type="url"
            value={imageUrl}
            onChange={(e) => setImageUrl(e.target.value)}
            placeholder="Rasm URL manzilini kiriting..."
            className="a-input flex-1"
          />
          <button
            type="button"
            onClick={handleAddImageUrl}
            className="a-btn text-white"
            style={{ background: 'var(--ok)', borderColor: 'var(--ok)' }}
          >
            Qo'shish
          </button>
          <button
            type="button"
            onClick={() => {
              setShowUrlInput(false);
              setImageUrl('');
            }}
            className="a-btn"
          >
            Bekor
          </button>
        </div>
      )}

      <p className="a-faint text-xs mt-2">
        {allImages.length === 0 ? 'Kamida bitta rasm yuklang. ' : ''}
        Birinchi rasm asosiy mahsulot rasmi bo'ladi. Tartibni o'zgartirish uchun strelkalarni bosing.
      </p>
    </div>
  );
}
