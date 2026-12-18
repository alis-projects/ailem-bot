import React, { useState, useCallback, useContext, useMemo, useRef } from 'react';
import { marked } from 'marked';

// Configure marked for proper line breaks
marked.setOptions({
  breaks: true,  // Convert \n to <br>
  gfm: true      // GitHub Flavored Markdown
});

import { t } from "../../../utils/translation-fallback";
import {
  Shield, Package, Star, Users as UsersIcon, CheckCircle, XCircle,
  Edit, Trash2, Plus, ChevronRight, Edit2, ShoppingBag, Truck, Gift,
  Image, MapPin, Clock, Phone, Copy, DollarSign, LayoutGrid, Upload,
  TrendingUp, TrendingDown, BarChart3, Calendar, AlertTriangle, AlertCircle,
  Menu, X, Home, Settings, Bell, Save, MoveUp, MoveDown, ImagePlus,
  Download, FileDown, RotateCw, Printer, Search, ClipboardList,
  MessageCircle
} from 'lucide-react';
import { AdminContext } from '../../../context/AdminContext';
import { PickupPointsContext } from '../../../context/PickupPointsContext';
import { ShippingRatesContext } from '../../../context/ShippingRatesContext';
import { useToast } from '../../../context/ToastContext';
import { useConfirm } from '../../../context/ConfirmContext';
import { useAdminExitGuard, useBrowserExitGuard } from '../exitGuard';
import { formatPrice, formatDate, loadFromLocalStorage, saveToLocalStorage } from '../../../utils/helpers';
import { generateVariants, updateVariantStock, updateVariantImage, updateVariantPrice, getTotalVariantStock, getLowStockVariants, getOutOfStockVariants } from '../../../utils/variants';
import { storageAPI } from '../../../services/api';
import { useAdminSetting } from '../../../hooks/useAdminSetting';
import { bannerButtonUrl } from '../../../utils/bannerButton';
import { notifyUserOrderStatus, notifyReferrerReward, notifyAdminLowStock } from '../../../services/telegram';
import { printShippingLabel, printMultipleLabels } from '../../../utils/shippingLabel';
import { printPackingSlip, printMultiplePackingSlips } from '../../../utils/packingSlip';
import { supabase } from '../../../lib/supabase';
import ImageModal from '../../common/ImageModal';
import { checkUploadPermissions } from '../../../utils/checkUploadPermissions';

import { ErrorBoundary } from '../shared';
import CustomerAnnouncements from './CustomerAnnouncements';

// «Aksiyalar» (banners + sale timer). Was defined inside DesktopAdminPanel:
// every parent re-render — e.g. a toast — remounted it and dropped unsaved edits.
// «YYYY-MM-DD HH:MM:SS» (Tashkent wall clock). Enabled timer needs a real date.
export function saleTimerError(timer) {
  if (!timer || timer.enabled === false) return null;
  const v = String(timer.endDate || '');
  if (!/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/.test(v) || Number.isNaN(new Date(v.replace(' ', 'T')).getTime())) {
    return "Aksiya taymeri yoqilgan, lekin tugash sanasi tanlanmagan. Sanani tanlang yoki taymerni o'chiring.";
  }
  return null;
}

export function PromotionsContent() {
  const toast = useToast();
  const confirm = useConfirm();
    const [banners, setBanners] = useState([]);
    const [saleTimer, setSaleTimer] = useState(null);

    const [uploadingImage, setUploadingImage] = useState(null);
    const [editingBannerIndex, setEditingBannerIndex] = useState(null);
    const initializeDraft = useCallback((value) => {
      setBanners(value.banners);
      setSaleTimer(value.saleTimer);
    }, []);
    const { saved, loading, loadError, saving, reload, save } = useAdminSetting('promotions', initializeDraft);
    const hasUnsavedChanges = saved !== null && (
      JSON.stringify(banners) !== JSON.stringify(saved.banners) ||
      JSON.stringify(saleTimer) !== JSON.stringify(saved.saleTimer)
    );

    // Leaving the section / logging out / reload with unsaved changes asks first
    const askToLeave = async () => {
      if (saving) {
        toast.info('Aksiyalar saqlanmoqda, biroz kuting');
        return false;
      }
      if (uploadingImage !== null) {
        toast.info('Rasm yuklanmoqda, biroz kuting');
        return false;
      }
      if (!hasUnsavedChanges) return true;
      return confirm({
        title: "Saqlanmagan o'zgarishlar",
        message: "Bannerlar yoki taymerdagi o'zgarishlar saqlanmagan. Ularni bekor qilib chiqasizmi?",
        type: 'warning',
        confirmText: 'Chiqish',
        cancelText: 'Qolish'
      });
    };
    useAdminExitGuard(askToLeave);
    useBrowserExitGuard(hasUnsavedChanges || saving || uploadingImage !== null, askToLeave);

    const handleSaveAll = async () => {
      if (saving) return;
      const timerError = saleTimerError(saleTimer);
      if (timerError) {
        toast.error(timerError);
        return;
      }
      const invalidButton = banners.findIndex(banner => {
        const label = typeof banner.buttonLabel === 'string' ? banner.buttonLabel.trim() : '';
        const url = typeof banner.buttonUrl === 'string' ? banner.buttonUrl.trim() : '';
        return (url && !label) || (label && (label.length > 30 || !bannerButtonUrl(url)));
      });
      if (invalidButton !== -1) {
        setEditingBannerIndex(invalidButton);
        toast.error("Tugma matni va havolasini tekshiring. Manzil sifatida katalog, mahsulot yoki HTTPS havolasini kiriting.");
        return;
      }
      try {
        await save({ banners, saleTimer });
        toast.success('Aksiyalar muvaffaqiyatli saqlandi!');
      } catch (error) {
        console.error('Failed to save settings:', error);
        toast.error('Sozlamalarni saqlashda xatolik. Qayta urinib ko\'ring.');
      }
    };

    const handleDiscardChanges = async () => {
      const confirmed = await confirm({
        title: 'O\'zgarishlarni bekor qilish',
        message: 'Barcha saqlanmagan o\'zgarishlarni bekor qilmoqchimisiz?',
        type: 'warning',
        confirmText: 'Bekor qilish',
        cancelText: 'Yo\'q'
      });
      if (confirmed) {
        initializeDraft(saved);
      }
    };

    const handleAddBanner = () => {
      setBanners([...banners, {
        title: 'Yangi banner',
        subtitle: 'Reklama xabaringizni qo\'shing',
        imageUrl: 'https://images.unsplash.com/photo-1522771739844-6a9f6d5f14af?w=800&h=400&fit=crop',
        enabled: true
      }]);
      setEditingBannerIndex(banners.length);
    };

    // functional: an upload that finishes later must not undo edits made meanwhile
    const handleUpdateBanner = (index, updates) => {
      setBanners(prev => prev.map((b, i) => (i === index ? { ...b, ...updates } : b)));
    };

    const handleDeleteBanner = async (index) => {
      const confirmed = await confirm({
        title: 'Bannerni o\'chirish',
        message: 'Ushbu bannerni o\'chirishga ishonchingiz komilmi?',
        type: 'danger',
        confirmText: 'O\'chirish',
        cancelText: 'Bekor qilish'
      });
      if (confirmed) {
        setBanners(banners.filter((_, i) => i !== index));
        if (editingBannerIndex === index) {
          setEditingBannerIndex(null);
        }
      }
    };

    const handleMoveBanner = (index, direction) => {
      const newBanners = [...banners];
      const targetIndex = direction === 'up' ? index - 1 : index + 1;
      if (targetIndex < 0 || targetIndex >= banners.length) return;
      [newBanners[index], newBanners[targetIndex]] = [newBanners[targetIndex], newBanners[index]];
      setBanners(newBanners);
    };

    const handleImageUpload = async (e, bannerIndex) => {
      const file = e.target.files[0];
      if (!file) return;

      // Check file size (max 5MB)
      if (file.size > 5 * 1024 * 1024) {
        toast.warning('Rasm hajmi 5MB dan kam bo\'lishi kerak');
        return;
      }

      // Check file type
      if (!file.type.startsWith('image/')) {
        toast.warning('Iltimos, rasm faylini yuklang');
        return;
      }

      setUploadingImage(bannerIndex);

      try {
        console.log('📤 Uploading banner image to Supabase...', {
          fileName: file.name,
          fileSize: file.size,
          fileType: file.type
        });

        // Add timeout to prevent infinite hanging (30 seconds)
        const uploadPromise = storageAPI.uploadImage(file, 'banners');
        const timeoutPromise = new Promise((_, reject) =>
          setTimeout(() => reject(new Error('Upload timeout - please check your internet connection and try again')), 60000)
        );

        const result = await Promise.race([uploadPromise, timeoutPromise]);

        handleUpdateBanner(bannerIndex, { imageUrl: result.url });
        console.log('✅ Banner image uploaded:', result.url);
      } catch (error) {
        console.error('Upload error:', error);
        toast.error('Rasm yuklashda xatolik: ' + error.message);
      } finally {
        setUploadingImage(null);
      }
    };

    if (!loading && loadError) {
      return (
        <div role="alert" className="a-card" style={{ padding: 16 }}>
          <p className="font-semibold" style={{ color: 'var(--danger)' }}>Aksiyalar yuklanmadi — o'zgartirish mumkin emas</p>
          <p className="text-sm a-muted" style={{ margin: '4px 0 12px' }}>Saqlangan bannerlar ustidan bo'sh ro'yxat yozilmasligi uchun tahrirlash yopildi. ({loadError})</p>
          <button className="a-btn a-btn-primary" onClick={reload}>Qayta yuklash</button>
        </div>
      );
    }

    if (loading) {
      return (
        <div className="flex items-center justify-center p-12">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2" style={{ borderColor: 'var(--accent)' }}></div>
        </div>
      );
    }

    return (
      <div className="max-w-6xl space-y-6">
        {/* Save Bar - Sticky at top */}
        {hasUnsavedChanges && (
          <div className="rounded-lg p-4 flex items-center justify-between sticky top-4 z-10" style={{ background: 'var(--warn-weak)', borderLeft: '4px solid var(--warn)' }}>
            <div className="flex items-center gap-3">
              <AlertCircle className="w-5 h-5" style={{ color: 'var(--warn)' }} />
              <div>
                <p className="font-semibold" style={{ color: 'var(--text)' }}>Saqlanmagan o'zgarishlar bor</p>
                <p className="text-sm a-muted">Chiqishdan oldin o'zgarishlarni saqlashni unutmang</p>
              </div>
            </div>
            <div className="flex gap-2">
              <button
                onClick={handleDiscardChanges}
                className="a-btn"
              >
                Bekor qilish
              </button>
              <button
                onClick={handleSaveAll}
                disabled={saving}
                className="a-btn a-btn-primary disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {saving ? (
                  <>
                    <div className="animate-spin rounded-full h-4 w-4 border-2 border-white border-t-transparent"></div>
                    Saqlanmoqda...
                  </>
                ) : (
                  <>
                    <Save className="w-4 h-4" />
                    O'zgarishlarni saqlash
                  </>
                )}
              </button>
            </div>
          </div>
        )}

        <CustomerAnnouncements />

        {/* Homepage Banners Carousel */}
        <div className="a-card p-6">
          <div className="flex items-center justify-between mb-6">
            <div>
              <h3 className="text-xl font-bold flex items-center gap-2" style={{ color: 'var(--text)' }}>
                <Image className="w-6 h-6" style={{ color: 'var(--accent)' }} />
                Bosh sahifa bannerlari karuseli
              </h3>
              <p className="text-sm a-muted mt-1">Avtomatik almashinuvchi reklama bannerlarini boshqaring</p>
            </div>
            <button
              onClick={handleAddBanner}
              className="a-btn a-btn-primary"
            >
              <Plus className="w-4 h-4" />
              Banner qo'shish
            </button>
          </div>

          {banners.length === 0 ? (
            <div className="rounded-lg p-12 text-center" style={{ background: 'var(--surface-2)', border: '1px solid var(--border)' }}>
              <Image className="w-16 h-16 a-faint mx-auto mb-4" />
              <p className="a-muted text-lg mb-4">Bannerlar sozlanmagan</p>
              <button
                onClick={handleAddBanner}
                className="a-btn a-btn-primary inline-flex"
              >
                <Plus className="w-4 h-4" />
                Birinchi bannerni yarating
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {banners.map((banner, index) => (
                <div key={index} className="rounded-lg p-5" style={{ background: 'var(--surface-2)', border: '1px solid var(--border)' }}>
                  <div className="flex items-start gap-4">
                    {/* Banner Preview Thumbnail */}
                    <div className="flex-shrink-0 w-40 h-24 rounded-lg overflow-hidden" style={{ border: '1px solid var(--border)' }}>
                      <div className="relative w-full h-full">
                        <img
                          src={banner.imageUrl}
                          alt={banner.title}
                          className="w-full h-full object-cover"
                          onError={(e) => e.target.src = 'https://via.placeholder.com/300x150?text=Banner'}
                        />
                        <div className="absolute inset-0 bg-gradient-to-b from-transparent to-black/60 flex items-end p-2">
                          <p className="text-white text-xs font-semibold truncate">{banner.title}</p>
                        </div>
                        {!banner.enabled && (
                          <span className="a-pill a-pill-danger absolute top-1 right-1">
                            O'chirilgan
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Banner Details & Controls */}
                    <div className="flex-1 space-y-3">
                      {editingBannerIndex === index ? (
                        <>
                          {/* Edit Mode */}
                          <div className="grid grid-cols-2 gap-3">
                            <div>
                              <label htmlFor={`banner-title-${index}`} className="block text-xs font-semibold mb-1 a-muted">Banner sarlavhasi</label>
                              <input
                                type="text"
                                id={`banner-title-${index}`}
                                value={banner.title ?? ''}
                                maxLength={60}
                                onChange={(e) => handleUpdateBanner(index, { title: e.target.value })}
                                className="a-input"
                                placeholder="Banner sarlavhasi"
                              />
                            </div>
                            <div>
                              <label htmlFor={`banner-subtitle-${index}`} className="block text-xs font-semibold mb-1 a-muted">Qo‘shimcha matn</label>
                              <input
                                type="text"
                                id={`banner-subtitle-${index}`}
                                value={banner.subtitle ?? ''}
                                maxLength={140}
                                onChange={(e) => handleUpdateBanner(index, { subtitle: e.target.value })}
                                className="a-input"
                                placeholder="Banner uchun qo‘shimcha matn"
                              />
                            </div>
                          </div>
                          <div className="grid grid-cols-2 gap-3">
                            <div>
                              <label htmlFor={`banner-button-label-${index}`} className="block text-xs font-semibold mb-1 a-muted">Tugma matni</label>
                              <input
                                id={`banner-button-label-${index}`}
                                type="text"
                                value={banner.buttonLabel ?? ''}
                                maxLength={30}
                                onChange={(e) => handleUpdateBanner(index, { buttonLabel: e.target.value })}
                                className="a-input"
                                placeholder="Xarid qilish"
                              />
                            </div>
                            <div>
                              <label htmlFor={`banner-button-url-${index}`} className="block text-xs font-semibold mb-1 a-muted">Tugma havolasi</label>
                              <input
                                id={`banner-button-url-${index}`}
                                type="text"
                                inputMode="url"
                                value={banner.buttonUrl ?? ''}
                                maxLength={2048}
                                onChange={(e) => handleUpdateBanner(index, { buttonUrl: e.target.value })}
                                className="a-input"
                                placeholder="/shop"
                              />
                              <p className="mt-1 text-xs a-muted">Bo‘sh qoldirilsa, katalog ochiladi.</p>
                            </div>
                          </div>
                          <div>
                            <label className="block text-xs font-semibold mb-1 a-muted">Rasm URL manzili</label>
                            <div className="flex gap-2">
                              <input
                                type="text"
                                value={banner.imageUrl}
                                onChange={(e) => handleUpdateBanner(index, { imageUrl: e.target.value })}
                                className="a-input flex-1"
                                placeholder="Rasm URL manzilini joylashtiring"
                              />
                              <input
                                type="file"
                                accept="image/*"
                                onChange={(e) => handleImageUpload(e, index)}
                                disabled={uploadingImage === index}
                                className="hidden"
                                id={`banner-upload-${index}`}
                              />
                              <label
                                htmlFor={`banner-upload-${index}`}
                                className="a-btn cursor-pointer"
                                style={uploadingImage === index ? { cursor: 'not-allowed', opacity: 0.6 } : undefined}
                              >
                                {uploadingImage === index ? (
                                  <div className="animate-spin rounded-full h-4 w-4 border-2 border-t-transparent" style={{ borderColor: 'var(--accent)', borderTopColor: 'transparent' }}></div>
                                ) : (
                                  <Upload className="w-4 h-4" />
                                )}
                              </label>
                            </div>
                          </div>
                          <div className="flex gap-2">
                            <button
                              onClick={() => setEditingBannerIndex(null)}
                              className="a-btn a-btn-primary"
                            >
                              Tahrirlashni tugatish
                            </button>
                          </div>
                        </>
                      ) : (
                        <>
                          {/* View Mode */}
                          <div>
                            <h4 className="font-bold" style={{ color: 'var(--text)' }}>{banner.title}</h4>
                            <p className="text-sm a-muted">{banner.subtitle}</p>
                            {banner.buttonLabel && <span className="a-pill">{banner.buttonLabel}</span>}
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => handleUpdateBanner(index, { enabled: !banner.enabled })}
                              className="relative inline-flex h-6 w-11 items-center rounded-full transition-colors"
                              style={{ background: banner.enabled ? 'var(--ok)' : 'var(--border-strong)' }}
                            >
                              <span
                                className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                                  banner.enabled ? 'translate-x-6' : 'translate-x-1'
                                }`}
                              />
                            </button>
                            <span className="text-xs a-muted">
                              {banner.enabled ? 'Yoqilgan' : 'O\'chirilgan'}
                            </span>
                          </div>
                        </>
                      )}
                    </div>

                    {/* Action Buttons */}
                    <div className="flex flex-col gap-1">
                      {editingBannerIndex !== index && (
                        <button
                          onClick={() => setEditingBannerIndex(index)}
                          className="a-btn"
                          style={{ color: 'var(--accent)' }}
                          title="Bannerni tahrirlash"
                        >
                          <Edit2 className="w-4 h-4" />
                        </button>
                      )}
                      {index > 0 && (
                        <button
                          onClick={() => handleMoveBanner(index, 'up')}
                          className="a-btn"
                          title="Yuqoriga ko'chirish"
                        >
                          <MoveUp className="w-4 h-4" />
                        </button>
                      )}
                      {index < banners.length - 1 && (
                        <button
                          onClick={() => handleMoveBanner(index, 'down')}
                          className="a-btn"
                          title="Pastga ko'chirish"
                        >
                          <MoveDown className="w-4 h-4" />
                        </button>
                      )}
                      <button
                        onClick={() => handleDeleteBanner(index)}
                        className="a-btn"
                        style={{ color: 'var(--danger)' }}
                        title="Bannerni o'chirish"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {banners.length > 0 && (
            <div className="mt-4 p-4 rounded-lg" style={{ background: 'var(--info-weak)' }}>
              <p className="text-xs font-medium mb-1" style={{ color: 'var(--info)' }}>💡 Karusel ko'rinishi</p>
              <p className="text-sm" style={{ color: 'var(--info)' }}>
                {banners.filter(b => b.enabled).length === 0 && 'Hech qanday banner yoqilmagan. Karuselni ko\'rsatish uchun kamida bitta bannerni yoqing.'}
                {banners.filter(b => b.enabled).length === 1 && 'Bitta banner yoqilgan. U statik banner sifatida ko\'rsatiladi.'}
                {banners.filter(b => b.enabled).length > 1 && `${banners.filter(b => b.enabled).length} ta banner yoqilgan. Ular har 5 soniyada avtomatik almashadi va surish qo'llab-quvvatlanadi.`}
              </p>
            </div>
          )}
        </div>

        {/* Sale Timer */}
        <div className="a-card p-6">
          <div className="flex items-center justify-between mb-6">
            <h3 className="text-xl font-bold flex items-center gap-2" style={{ color: 'var(--text)' }}>
              <Clock className="w-6 h-6" style={{ color: 'var(--accent)' }} />
              Teskari sanoq taymeri
            </h3>
            <div className="flex items-center gap-2">
              <span className="text-sm a-faint">Holat:</span>
              <span className={`a-pill ${saleTimer.enabled ? 'a-pill-ok' : 'a-pill-danger'}`}>
                {saleTimer.enabled ? 'Faol' : 'Faol emas'}
              </span>
            </div>
          </div>

          <div className="grid md:grid-cols-2 gap-6">
            <div className="space-y-5">
              <div className="rounded-lg p-4" style={{ background: 'var(--surface-2)', border: '1px solid var(--border)' }}>
                <div className="flex items-center justify-between">
                  <div>
                    <label className="font-semibold" style={{ color: 'var(--text)' }}>Taymer holati</label>
                    <p className="text-sm a-faint mt-1">Bosh sahifada teskari sanoqni ko'rsatish</p>
                  </div>
                  <button
                    onClick={() => setSaleTimer({ ...saleTimer, enabled: !saleTimer.enabled })}
                    className="relative inline-flex h-7 w-12 items-center rounded-full transition-colors"
                    style={{ background: saleTimer.enabled ? 'var(--ok)' : 'var(--border-strong)' }}
                  >
                    <span
                      className={`inline-block h-5 w-5 transform rounded-full bg-white transition-transform ${
                        saleTimer.enabled ? 'translate-x-6' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-sm font-semibold mb-2 a-muted">
                  Aksiya tugash sanasi va vaqti
                </label>
                <input
                  type="datetime-local"
                  value={String(saleTimer.endDate || '').replace(' ', 'T').slice(0, 16)}
                  onChange={(e) => {
                    // cleared input → '' (save refuses it), never ":00"
                    const newValue = e.target.value ? e.target.value.replace('T', ' ') + ':00' : '';
                    setSaleTimer({ ...saleTimer, endDate: newValue });
                  }}
                  className="a-input"
                />
                <div className="mt-2 p-3 rounded-lg" style={{ background: 'var(--info-weak)' }}>
                  <p className="text-xs font-medium" style={{ color: 'var(--info)' }}>📅 Tanlangan sana:</p>
                  <p className="text-sm font-semibold" style={{ color: 'var(--info)' }}>
                    {saleTimerError({ ...saleTimer, enabled: true }) ? "sana tanlanmagan" : new Date(String(saleTimer.endDate).replace(' ', 'T')).toLocaleString('uz-UZ', {
                      weekday: 'long',
                      year: 'numeric',
                      month: 'long',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit'
                    })}
                  </p>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-center rounded-xl p-8" style={{ background: 'var(--accent-weak)', border: '1px solid var(--border)' }}>
              <div className="text-center">
                <div className="relative inline-block mb-4">
                  <Calendar className="w-16 h-16" style={{ color: 'var(--accent)' }} />
                  <div className="absolute -top-1 -right-1 w-6 h-6 rounded-full flex items-center justify-center text-white text-xs font-bold animate-pulse" style={{ background: 'var(--accent)' }}>
                    !
                  </div>
                </div>
                <p className="text-sm a-muted mb-2 font-medium">Aksiya tugashiga</p>
                <p className="text-4xl font-bold" style={{ color: 'var(--accent)' }}>
                  {saleTimerError({ ...saleTimer, enabled: true }) ? '—' : Math.ceil((new Date(String(saleTimer.endDate).replace(' ', 'T')) - new Date()) / (1000 * 60 * 60 * 24))}
                </p>
                <p className="text-lg font-semibold a-muted mt-1">kun qoldi</p>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }
