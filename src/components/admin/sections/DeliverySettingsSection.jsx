import React, { useState, useContext, useEffect, useMemo, useRef } from 'react';
import dynamic from 'next/dynamic';
const ReactQuill = dynamic(() => import('react-quill'), { ssr: false });
import 'react-quill/dist/quill.snow.css';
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
import { findPickupPointRate } from '../../../utils/deliveryCharge';
import { useToast } from '../../../context/ToastContext';
import { useConfirm } from '../../../context/ConfirmContext';
import { formatPrice, formatDate, loadFromLocalStorage, saveToLocalStorage } from '../../../utils/helpers';
import { calculateAnalytics, getRevenueChartData } from '../../../utils/analytics';
import { generateVariants, updateVariantStock, updateVariantImage, updateVariantPrice, getTotalVariantStock, getLowStockVariants, getOutOfStockVariants } from '../../../utils/variants';
import { settingsAPI, storageAPI, usersAPI } from '../../../services/api';
import { exportOrders, exportOrderItems, exportProducts, exportUsers, exportReviews } from '../../../utils/csvExport';
import { notifyUserOrderStatus, notifyReferrerReward, notifyAdminLowStock } from '../../../services/telegram';
import { notifyProductBackInStock } from '../../../services/stockNotifications';
import { printShippingLabel, printMultipleLabels } from '../../../utils/shippingLabel';
import { printPackingSlip, printMultiplePackingSlips } from '../../../utils/packingSlip';
import { supabase } from '../../../lib/supabase';
import ImageModal from '../../common/ImageModal';
import { checkUploadPermissions } from '../../../utils/checkUploadPermissions';

import { ErrorBoundary } from '../shared';

// «Olib ketish punktlari» and «Yetkazib berish narxlari» (were defined inside
// DesktopAdminPanel, so every parent re-render — e.g. a toast — remounted
// them and wiped an open form).
export function PickupPointsContent() {
  const toast = useToast();
  const confirm = useConfirm();
    const {
      pickupPoints,
      addPickupPoint,
      updatePickupPoint,
      deletePickupPoint,
      togglePickupPointStatus,
      duplicatePickupPoint
    } = useContext(PickupPointsContext);

    const [showForm, setShowForm] = useState(false);
    const [editingPoint, setEditingPoint] = useState(null);
    const [expandedCouriers, setExpandedCouriers] = useState(new Set());
    const [expandedStates, setExpandedStates] = useState(new Set());
    const [expandedCities, setExpandedCities] = useState(new Set());
    const [searchQuery, setSearchQuery] = useState('');
    const [formData, setFormData] = useState({
      name: '',
      courierService: '',
      state: '',
      city: '',
      address: '',
      workingHours: '09:00 - 20:00',
      phone: ''
    });

    // a point whose courier + region has no price in «Yetkazib berish narxlari»:
    // checkout refuses orders to it (same matching rule as checkout)
    const { shippingRates = [] } = useContext(ShippingRatesContext) || {};
    const hasRate = (point) => !!findPickupPointRate(shippingRates, point.courierService, point.state);
    const warnNoRate = (point) => toast.warning(`${point.courierService} — ${point.state}: bu kuryer va viloyat uchun yetkazib berish narxi yo'q. Narx qo'shilmaguncha bu punktga buyurtma berib bo'lmaydi.`);
    const runAction = async (fn, okText, errText) => {
      try {
        const res = await fn();
        if (okText) toast.success(okText);
        return res;
      } catch (error) {
        console.error(errText, error);
        toast.error(`${errText} ${error.message || ''}`.trim());
        return null;
      }
    };

    // Filter pickup points based on search query
    const filteredPickupPoints = useMemo(() => {
      if (!searchQuery.trim()) return pickupPoints;

      const query = searchQuery.toLowerCase().trim();
      return pickupPoints.filter(point =>
        point.courierService?.toLowerCase().includes(query) ||
        point.state?.toLowerCase().includes(query) ||
        point.city?.toLowerCase().includes(query) ||
        point.address?.toLowerCase().includes(query) ||
        point.phone?.toLowerCase().includes(query) ||
        point.workingHours?.toLowerCase().includes(query)
      );
    }, [pickupPoints, searchQuery]);

    // Extract unique values from existing pickup points
    const uniqueCouriers = [...new Set(pickupPoints.map(p => p.courierService))].sort();
    const uniqueStates = [...new Set(pickupPoints.map(p => p.state))].sort();
    const uniqueCities = [...new Set(pickupPoints.map(p => p.city))].sort();

    // Filter cities based on selected state
    const citiesForState = formData.state
      ? [...new Set(pickupPoints.filter(p => p.state === formData.state).map(p => p.city))].sort()
      : uniqueCities;

    // Group pickup points by courier → state → city (using filtered points)
    // old rows may have no courier / region / city: a readable group, not «null»
    const groupedPoints = filteredPickupPoints.map(p => ({
      ...p,
      courierService: p.courierService || "Kuryer ko'rsatilmagan",
      state: p.state || "Viloyat ko'rsatilmagan",
      city: p.city || "Shahar ko'rsatilmagan"
    })).reduce((acc, point) => {
      if (!acc[point.courierService]) {
        acc[point.courierService] = {};
      }
      if (!acc[point.courierService][point.state]) {
        acc[point.courierService][point.state] = {};
      }
      if (!acc[point.courierService][point.state][point.city]) {
        acc[point.courierService][point.state][point.city] = [];
      }
      acc[point.courierService][point.state][point.city].push(point);
      return acc;
    }, {});

    const toggleCourier = (courier) => {
      const newSet = new Set(expandedCouriers);
      if (newSet.has(courier)) {
        newSet.delete(courier);
        const newStatesSet = new Set(expandedStates);
        const newCitiesSet = new Set(expandedCities);
        Object.keys(groupedPoints[courier] || {}).forEach((state) => {
          newStatesSet.delete(`${courier}-${state}`);
          Object.keys(groupedPoints[courier][state] || {}).forEach((city) => {
            newCitiesSet.delete(`${courier}-${state}-${city}`);
          });
        });
        setExpandedStates(newStatesSet);
        setExpandedCities(newCitiesSet);
      } else {
        newSet.add(courier);
      }
      setExpandedCouriers(newSet);
    };

    const toggleState = (courier, state) => {
      const stateKey = `${courier}-${state}`;
      const newSet = new Set(expandedStates);
      if (newSet.has(stateKey)) {
        newSet.delete(stateKey);
        const newCitiesSet = new Set(expandedCities);
        Object.keys(groupedPoints[courier]?.[state] || {}).forEach((city) => {
          newCitiesSet.delete(`${courier}-${state}-${city}`);
        });
        setExpandedCities(newCitiesSet);
      } else {
        newSet.add(stateKey);
      }
      setExpandedStates(newSet);
    };

    const toggleCity = (courier, state, city) => {
      const cityKey = `${courier}-${state}-${city}`;
      const newSet = new Set(expandedCities);
      if (newSet.has(cityKey)) {
        newSet.delete(cityKey);
      } else {
        newSet.add(cityKey);
      }
      setExpandedCities(newSet);
    };

    const handleSubmit = async (e) => {
      console.log('🔥 Pickup point submit called!', { editingPoint, formData });
      e.preventDefault();

      if (!formData.name?.trim() || !formData.courierService?.trim() || !formData.state?.trim() || !formData.city?.trim() || !formData.address?.trim()) {
        console.error('❌ Validation failed - missing fields');
        toast.warning('Barcha majburiy maydonlarni to\'ldiring');
        return;
      }

      // Check if context functions are available
      if (!addPickupPoint || !updatePickupPoint) {
        console.error('❌ Pickup context functions not available:', { addPickupPoint, updatePickupPoint });
        toast.error('Tizim tayyor emas. Iltimos, biroz kuting va qayta urinib ko\'ring.');
        return;
      }

      try {
        if (editingPoint) {
          console.log('🔄 Updating pickup point:', editingPoint.id, formData);
          const saved = await updatePickupPoint(editingPoint.id, formData);
          if (saved?.hasRate === false && saved.active) warnNoRate(saved);
          console.log('✅ Pickup point updated successfully');
          toast.success('Olib ketish nuqtasi muvaffaqiyatli yangilandi');
        } else {
          console.log('➕ Creating new pickup point:', formData);
          const saved = await addPickupPoint(formData);
          if (saved?.hasRate === false) warnNoRate(saved);
          console.log('✅ Pickup point created successfully');
          toast.success('Olib ketish nuqtasi muvaffaqiyatli qo\'shildi');
        }

        setFormData({
          name: '',
          courierService: '',
          state: '',
          city: '',
          address: '',
          workingHours: '09:00 - 20:00',
          phone: ''
        });
        setEditingPoint(null);
        setShowForm(false);
      } catch (error) {
        console.error('❌ Failed to save pickup point:', error);
        console.error('Error details:', {
          message: error.message,
          stack: error.stack,
          name: error.name,
          fullError: error
        });
        toast.error(`Olib ketish nuqtasi saqlanmadi. ${error.message}`);
      }
    };

    const handleEdit = (point) => {
      setEditingPoint(point);
      setFormData({
        name: point.name || '',
        courierService: point.courierService,
        state: point.state,
        city: point.city,
        address: point.address,
        workingHours: point.workingHours,
        phone: point.phone || ''
      });
      setShowForm(true);
    };

    const handleDelete = async (pointId) => {
      const confirmed = await confirm({
        title: 'Olib ketish nuqtasini o\'chirish',
        message: 'Ushbu olib ketish nuqtasini o\'chirishga ishonchingiz komilmi?',
        type: 'danger',
        confirmText: 'O\'chirish',
        cancelText: 'Bekor qilish'
      });
      if (confirmed) {
        try {
          await deletePickupPoint(pointId);
          toast.success('Olib ketish nuqtasi muvaffaqiyatli o\'chirildi');
        } catch (error) {
          console.error('Failed to delete pickup point:', error);
          toast.error('Olib ketish nuqtasini o\'chirishda xatolik. Qayta urinib ko\'ring.');
        }
      }
    };

    return (
      <div>
        <div className="flex gap-4 mb-4">
          {!showForm && (
            <button
              onClick={() => setShowForm(true)}
              className="a-btn a-btn-primary"
            >
              <Plus className="w-5 h-5" />
              Olib ketish nuqtasi qo'shish
            </button>
          )}

          <div className="flex-1 relative">
            <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-5 h-5 a-faint" />
            <input
              type="text"
              placeholder="Kuryer, viloyat, shahar, manzil, telefon yoki ish vaqti bo'yicha qidirish..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="a-input"
              style={{ paddingLeft: 38 }}
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery('')}
                className="absolute right-3 top-1/2 transform -translate-y-1/2 a-faint hover:opacity-70"
              >
                <X className="w-5 h-5" />
              </button>
            )}
          </div>
        </div>

        {searchQuery && (
          <div className="mb-4 text-sm a-muted">
            "{searchQuery}" bo'yicha {filteredPickupPoints.length} ta olib ketish nuqtasi topildi
          </div>
        )}

        {showForm && (
          <div className="a-card mb-4">
            <div className="a-card-h">
              <h3>
                {editingPoint ? 'Olib ketish nuqtasini tahrirlash' : 'Yangi olib ketish nuqtasi qo\'shish'}
              </h3>
            </div>
            <form onSubmit={handleSubmit} className="grid grid-cols-2 gap-4" style={{ padding: 16 }}>
              <div className="col-span-2">
                <label className="block text-sm font-semibold mb-1 a-muted">Punkt nomi *</label>
                <input
                  type="text"
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  className="a-input"
                  placeholder="Masalan: Chilonzor 91-bo'lim"
                  required
                />
              </div>
              <div>
                <label className="block text-sm font-semibold mb-1 a-muted">Kuryer xizmati *</label>
                <input
                  list="courier-list"
                  type="text"
                  value={formData.courierService}
                  onChange={(e) => setFormData({ ...formData, courierService: e.target.value })}
                  className="a-input"
                  placeholder="Masalan: Yandex, Uzum, Express24"
                  required
                />
                <datalist id="courier-list">
                  {uniqueCouriers.map(courier => (
                    <option key={courier} value={courier} />
                  ))}
                </datalist>
              </div>

              <div>
                <label className="block text-sm font-semibold mb-1 a-muted">Viloyat/Hudud *</label>
                <input
                  list="state-list"
                  type="text"
                  value={formData.state}
                  onChange={(e) => setFormData({ ...formData, state: e.target.value, city: '' })}
                  className="a-input"
                  placeholder="Masalan: Toshkent viloyati"
                  required
                />
                <datalist id="state-list">
                  {uniqueStates.map(state => (
                    <option key={state} value={state} />
                  ))}
                </datalist>
              </div>

              <div>
                <label className="block text-sm font-semibold mb-1 a-muted">Shahar *</label>
                <input
                  list="city-list"
                  type="text"
                  value={formData.city}
                  onChange={(e) => setFormData({ ...formData, city: e.target.value })}
                  className="a-input"
                  placeholder="Masalan: Toshkent"
                  required
                />
                <datalist id="city-list">
                  {citiesForState.map(city => (
                    <option key={city} value={city} />
                  ))}
                </datalist>
              </div>

              <div>
                <label className="block text-sm font-semibold mb-1 a-muted">Telefon raqami</label>
                <input
                  type="tel"
                  value={formData.phone}
                  onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                  className="a-input"
                  placeholder="+998 XX XXX XXXX"
                />
              </div>

              <div>
                <label className="block text-sm font-semibold mb-1 a-muted">Ish vaqti *</label>
                <input
                  list="hours-list"
                  type="text"
                  value={formData.workingHours}
                  onChange={(e) => setFormData({ ...formData, workingHours: e.target.value })}
                  className="a-input"
                  placeholder="Masalan: 09:00 - 20:00"
                  required
                />
                <datalist id="hours-list">
                  <option value="09:00 - 20:00" />
                  <option value="08:00 - 22:00" />
                  <option value="10:00 - 19:00" />
                  <option value="24/7" />
                </datalist>
              </div>

              <div className="col-span-2">
                <label className="block text-sm font-semibold mb-1 a-muted">Manzil *</label>
                <textarea
                  value={formData.address}
                  onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                  className="a-input"
                  rows="2"
                  placeholder="Olib ketish nuqtasining to'liq manzili"
                  required
                />
              </div>

              <div className="col-span-2 flex gap-2">
                <button
                  type="submit"
                  className="a-btn a-btn-primary flex-1 justify-center"
                >
                  {editingPoint ? 'Olib ketish nuqtasini yangilash' : 'Olib ketish nuqtasi qo\'shish'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowForm(false);
                    setEditingPoint(null);
                    setFormData({
                      name: '',
                      courierService: '',
                      state: '',
                      city: '',
                      address: '',
                      workingHours: '09:00 - 20:00',
                      phone: ''
                    });
                  }}
                  className="a-btn"
                >
                  Bekor qilish
                </button>
              </div>
            </form>
          </div>
        )}

        <div className="grid gap-4">
          {Object.keys(groupedPoints).length === 0 ? (
            <div className="a-card p-12 text-center">
              <MapPin className="w-20 h-20 a-faint mx-auto mb-4" />
              <p className="a-muted text-lg">Olib ketish nuqtalari topilmadi</p>
            </div>
          ) : (
            Object.entries(groupedPoints).map(([courier, stateGroups]) => {
              const isCourierExpanded = expandedCouriers.has(courier);
              const totalPoints = Object.values(stateGroups).reduce((sum, cityGroups) =>
                sum + Object.values(cityGroups).reduce((citySum, addresses) => citySum + addresses.length, 0), 0
              );

              return (
                <div key={courier} className="a-card" style={{ overflow: 'hidden' }}>
                  <button
                    onClick={() => toggleCourier(courier)}
                    className="w-full flex items-center gap-3 p-4 transition-colors"
                  >
                    <ChevronRight className={`w-5 h-5 a-faint transition-transform ${
                      isCourierExpanded ? 'rotate-90' : ''
                    }`} />
                    <div className="w-12 h-12 rounded-full flex items-center justify-center flex-shrink-0" style={{ background: 'var(--accent)' }}>
                      <Truck className="w-6 h-6 text-white" />
                    </div>
                    <div className="flex-1 text-left">
                      <h2 className="text-lg font-bold" style={{ color: 'var(--text)' }}>{courier}</h2>
                      <p className="text-sm a-faint">{totalPoints} ta olib ketish nuqtasi</p>
                    </div>
                  </button>

                  {isCourierExpanded && (
                    <div className="px-4 pb-4 space-y-2">
                      {Object.entries(stateGroups).map(([state, cityGroups]) => {
                        const isStateExpanded = expandedStates.has(`${courier}-${state}`);
                        const statePoints = Object.values(cityGroups).reduce((sum, addresses) => sum + addresses.length, 0);

                        return (
                          <div key={state} className="rounded-lg overflow-hidden" style={{ background: 'var(--surface-2)', border: '1px solid var(--border)' }}>
                            <button
                              onClick={() => toggleState(courier, state)}
                              className="w-full flex items-center gap-2 p-3 transition-colors"
                            >
                              <ChevronRight className={`w-4 h-4 a-faint transition-transform ${
                                isStateExpanded ? 'rotate-90' : ''
                              }`} />
                              <MapPin className="w-5 h-5 flex-shrink-0" style={{ color: 'var(--accent)' }} />
                              <div className="flex-1 text-left">
                                <h3 className="font-bold" style={{ color: 'var(--text)' }}>{state}</h3>
                                <p className="text-xs a-faint">{statePoints} ta manzil</p>
                              </div>
                            </button>

                            {isStateExpanded && (
                              <div className="px-3 pb-3 space-y-2">
                                {Object.entries(cityGroups).map(([city, addresses]) => {
                                  const isCityExpanded = expandedCities.has(`${courier}-${state}-${city}`);

                                  return (
                                    <div key={city} className="rounded-lg overflow-hidden" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
                                      <button
                                        onClick={() => toggleCity(courier, state, city)}
                                        className="w-full flex items-center gap-2 p-3 transition-colors"
                                      >
                                        <ChevronRight className={`w-4 h-4 a-faint transition-transform ${
                                          isCityExpanded ? 'rotate-90' : ''
                                        }`} />
                                        <div className="w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0" style={{ background: 'var(--ok)' }}>
                                          <MapPin className="w-4 h-4 text-white" />
                                        </div>
                                        <div className="flex-1 text-left">
                                          <h4 className="font-semibold" style={{ color: 'var(--text)' }}>{city}</h4>
                                          <p className="text-xs a-faint">{addresses.length} ta manzil</p>
                                        </div>
                                      </button>

                                      {isCityExpanded && (
                                        <div className="px-3 pb-3 space-y-2">
                                          {addresses.map((point) => (
                                            <div key={point.id} className="rounded-lg p-3" style={{ background: 'var(--surface-2)', border: '1px solid var(--border)' }}>
                                              <div className="flex items-start justify-between mb-2">
                                                <div className="flex-1">
                                                  <div className="flex items-center gap-2 mb-2">
                                                    <span className={`a-pill ${point.active ? 'a-pill-ok' : 'a-pill-danger'}`}>
                                                      {point.active ? 'Faol' : 'Faol emas'}
                                                    </span>
                                                    {point.active && !hasRate(point) && (
                                                      <span className="a-pill a-pill-danger" title="Yetkazib berish narxlari bo'limida bu kuryer va viloyat uchun narx yo'q — bu punktga buyurtma berib bo'lmaydi">Narx yo'q</span>
                                                    )}
                                                    {point.name && <span className="text-sm font-semibold" style={{ color: 'var(--text)' }}>{point.name}</span>}
                                                  </div>
                                                  <p className="font-medium mb-1" style={{ color: 'var(--text)' }}>{point.address}</p>
                                                  <div className="flex items-center gap-3 text-sm a-muted">
                                                    <span className="flex items-center gap-1">
                                                      <Clock className="w-4 h-4" />
                                                      {point.workingHours}
                                                    </span>
                                                    <span className="flex items-center gap-1">
                                                      <Phone className="w-4 h-4" />
                                                      {point.phone}
                                                    </span>
                                                  </div>
                                                </div>
                                                <div className="flex gap-2">
                                                  <button
                                                    onClick={() => runAction(() => togglePickupPointStatus(point.id), point.active ? "Punkt o'chirildi (mijozlarga ko'rinmaydi)" : 'Punkt yoqildi', "Holat o'zgartirilmadi.")}
                                                    className="a-btn"
                                                    style={point.active ? { color: 'var(--warn)' } : { color: 'var(--ok)' }}
                                                  >
                                                    {point.active ? 'O\'chirish' : 'Yoqish'}
                                                  </button>
                                                  <button
                                                    onClick={() => handleEdit(point)}
                                                    className="a-btn"
                                                    style={{ color: 'var(--accent)' }}
                                                  >
                                                    <Edit className="w-4 h-4" />
                                                  </button>
                                                  <button
                                                    onClick={() => runAction(() => duplicatePickupPoint(point.id), "Nusxa qo'shildi", "Nusxa qo'shilmadi.")}
                                                    title="Nusxa olish"
                                                    className="a-btn"
                                                  >
                                                    <Copy className="w-4 h-4" />
                                                  </button>
                                                  <button
                                                    onClick={() => handleDelete(point.id)}
                                                    className="a-btn"
                                                    style={{ color: 'var(--danger)' }}
                                                  >
                                                    <Trash2 className="w-4 h-4" />
                                                  </button>
                                                </div>
                                              </div>
                                            </div>
                                          ))}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    );
  }

export function ShippingRatesContent() {
  const toast = useToast();
  const confirm = useConfirm();
    const {
      shippingRates,
      addShippingRate,
      updateShippingRate,
      deleteShippingRate
    } = useContext(ShippingRatesContext);
    const { pickupPoints = [] } = useContext(PickupPointsContext) || {};

    const [showForm, setShowForm] = useState(false);
    const [editingRate, setEditingRate] = useState(null);
    const [expandedCouriers, setExpandedCouriers] = useState(new Set());
    const [formData, setFormData] = useState({
      courier: '',
      state: '',
      firstKg: '',
      additionalKg: '',
      paymentType: 'prepaid'
    });

    // Get unique couriers and states from existing rates
    const uniqueCouriers = [...new Set(shippingRates.map(r => r.courier))].sort();
    const uniqueStates = [...new Set(shippingRates.map(r => r.state))].sort();

    const handleSubmit = async (e) => {
      console.log('🔥 Shipping rate submit called!', { editingRate, formData });
      e.preventDefault();

      if (!formData.courier || !formData.state || !formData.firstKg) {
        console.error('❌ Validation failed - missing fields');
        toast.warning('Barcha majburiy maydonlarni to\'ldiring');
        return;
      }

      // Check if context functions are available
      if (!addShippingRate || !updateShippingRate) {
        console.error('❌ Shipping context functions not available:', { addShippingRate, updateShippingRate });
        toast.error('Tizim tayyor emas. Iltimos, biroz kuting va qayta urinib ko\'ring.');
        return;
      }

      // the server checks the numbers (0 or a positive whole number); spaces
      // typed as thousands separators are dropped
      const amount = (v) => String(v ?? '').replace(/\s/g, '');
      const rateData = {
        courier: formData.courier.trim(),
        firstKg: amount(formData.firstKg),
        additionalKg: amount(formData.additionalKg) || '0',
        paymentType: formData.paymentType
      };

      if (editingRate) {
        try {
          await updateShippingRate(editingRate.id, { ...rateData, state: formData.state.trim() });
          toast.success('Yetkazib berish narxi yangilandi');
          setFormData({ courier: '', state: '', firstKg: '', additionalKg: '', paymentType: 'prepaid' });
          setEditingRate(null);
          setShowForm(false);
        } catch (error) {
          console.error('Failed to save shipping rate:', error);
          toast.error(`Yetkazib berish narxi saqlanmadi. ${error.message}`);
        }
        return;
      }

      // Adding: one rate per region (comma-separated). Each one is saved on
      // its own; regions that failed stay in the form, the saved ones are
      // listed, so a retry does not create duplicates.
      const states = [...new Set(formData.state.split(',').map(s => s.trim()).filter(Boolean))];
      const saved = [];
      const failed = [];
      for (const state of states) {
        try {
          await addShippingRate({ ...rateData, state });
          saved.push(state);
        } catch (error) {
          console.error('Failed to add shipping rate:', state, error);
          failed.push({ state, message: error.message });
        }
      }
      if (saved.length) toast.success(`Narx qo'shildi: ${saved.join(', ')}`);
      if (failed.length) {
        toast.error(`Saqlanmadi: ${failed.map(f => `${f.state} — ${f.message}`).join('; ')}`);
        setFormData({ ...formData, state: failed.map(f => f.state).join(', ') });
        return;
      }
      setFormData({ courier: '', state: '', firstKg: '', additionalKg: '', paymentType: 'prepaid' });
      setShowForm(false);
    };

    const handleEdit = (rate) => {
      setEditingRate(rate);
      setFormData({
        courier: rate.courier,
        state: rate.state,
        firstKg: rate.firstKg.toString(),
        additionalKg: rate.additionalKg.toString(),
        paymentType: rate.paymentType || 'prepaid'
      });
      setShowForm(true);
    };

    const handleDelete = async (rateId) => {
      const rate = shippingRates.find(r => r.id === rateId);
      const points = rate ? pickupPoints.filter(p => p.active && p.courierService === rate.courier && p.state?.trim().toLowerCase() === rate.state?.trim().toLowerCase()).length : 0;
      const confirmed = await confirm({
        title: 'Yetkazib berish narxini o\'chirish',
        message: rate
          ? `${rate.courier} — ${rate.state} narxi o'chiriladi.${points ? ` Bu viloyatda ${points} ta faol punkt bor: narx bo'lmasa, ularga buyurtma berib bo'lmaydi.` : ''}`
          : 'Ushbu yetkazib berish narxini o\'chirishga ishonchingiz komilmi?',
        type: 'danger',
        confirmText: 'O\'chirish',
        cancelText: 'Bekor qilish'
      });
      if (!confirmed) return;
      try {
        const res = await deleteShippingRate(rateId);
        toast.success('Yetkazib berish narxi o\'chirildi');
        if (res?.pointsWithoutRate > 0) toast.warning(`${res.pointsWithoutRate} ta faol punkt narxsiz qoldi — ularga buyurtma berib bo'lmaydi.`);
      } catch (error) {
        console.error('Failed to delete shipping rate:', error);
        toast.error(`Narx o'chirilmadi. ${error.message}`);
      }
    };

    const toggleCourier = (courier) => {
      const newSet = new Set(expandedCouriers);
      if (newSet.has(courier)) {
        newSet.delete(courier);
      } else {
        newSet.add(courier);
      }
      setExpandedCouriers(newSet);
    };

    const groupedRates = shippingRates.reduce((acc, rate) => {
      if (!acc[rate.courier]) {
        acc[rate.courier] = [];
      }
      acc[rate.courier].push(rate);
      return acc;
    }, {});

    return (
      <div>
        {!showForm && (
          <button
            onClick={() => setShowForm(true)}
            className="a-btn a-btn-primary mb-4"
          >
            <Plus className="w-5 h-5" />
            Yetkazib berish narxi qo'shish
          </button>
        )}

        {showForm && (
          <div className="a-card mb-4">
            <div className="a-card-h">
              <h3>
                {editingRate ? 'Yetkazib berish narxini tahrirlash' : 'Yangi yetkazib berish narxi qo\'shish'}
              </h3>
            </div>
            <form onSubmit={handleSubmit} className="grid grid-cols-2 gap-4" style={{ padding: 16 }}>
              <div>
                <label className="block text-sm font-semibold mb-1 a-muted">Kuryer xizmati *</label>
                <input
                  list="courier-rates-list"
                  type="text"
                  value={formData.courier}
                  onChange={(e) => setFormData({ ...formData, courier: e.target.value })}
                  className="a-input"
                  placeholder="Masalan: BTS, Yandex, Starex"
                  required
                />
                <datalist id="courier-rates-list">
                  {uniqueCouriers.map(courier => (
                    <option key={courier} value={courier} />
                  ))}
                </datalist>
              </div>

              <div>
                <label className="block text-sm font-semibold mb-1 a-muted">
                  Viloyat/Hudud * {!editingRate && <span className="text-xs a-faint">(bir nechtasi uchun vergul bilan ajrating)</span>}
                </label>
                <input
                  list="state-rates-list"
                  type="text"
                  value={formData.state}
                  onChange={(e) => setFormData({ ...formData, state: e.target.value })}
                  className="a-input"
                  placeholder={editingRate ? "Masalan: Toshkent viloyati" : "Masalan: Toshkent viloyati, Samarqand viloyati"}
                  required
                />
                <datalist id="state-rates-list">
                  {uniqueStates.map(state => (
                    <option key={state} value={state} />
                  ))}
                </datalist>
                {!editingRate && (
                  <p className="text-xs a-faint mt-1">
                    💡 Maslahat: Bir nechta hudud uchun narxlarni birdaniga yaratish uchun ularni vergul bilan ajrating
                  </p>
                )}
              </div>

              <div>
                <label className="block text-sm font-semibold mb-1 a-muted">Birinchi KG narxi (UZS) *</label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={formData.firstKg}
                  onChange={(e) => setFormData({ ...formData, firstKg: e.target.value })}
                  className="a-input"
                  placeholder="Masalan: 15000"
                  required
                />
              </div>

              <div>
                <label className="block text-sm font-semibold mb-1 a-muted">Qo'shimcha KG narxi (UZS)</label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={formData.additionalKg}
                  onChange={(e) => setFormData({ ...formData, additionalKg: e.target.value })}
                  className="a-input"
                  placeholder="Masalan: 5000 (qat'iy narx uchun 0)"
                />
              </div>

              <div className="col-span-2">
                <label className="block text-sm font-semibold mb-1 a-muted">To'lov usuli *</label>
                <select
                  value={formData.paymentType}
                  onChange={(e) => setFormData({ ...formData, paymentType: e.target.value })}
                  className="a-input"
                  required
                >
                  <option value="prepaid">Oldindan to'lov (Mijoz mahsulot bilan onlayn to'laydi)</option>
                  <option value="postpaid">Olib ketishda to'lash (Mijoz olib ketish punktida to'laydi)</option>
                </select>
                <p className="text-xs a-faint mt-1">
                  💡 Mijozlar ushbu kuryer orqali yetkazib berishni qanday to'lashini tanlang
                </p>
              </div>

              <div className="col-span-2 flex gap-2">
                <button
                  type="submit"
                  className="a-btn a-btn-primary flex-1 justify-center"
                >
                  {editingRate ? 'Narxni yangilash' : 'Narx qo\'shish'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowForm(false);
                    setEditingRate(null);
                    setFormData({ courier: '', state: '', firstKg: '', additionalKg: '', paymentType: 'prepaid' });
                  }}
                  className="a-btn"
                >
                  Bekor qilish
                </button>
              </div>
            </form>
          </div>
        )}

        <div className="grid gap-4">
          {Object.keys(groupedRates).length === 0 ? (
            <div className="a-card p-12 text-center">
              <Truck className="w-20 h-20 a-faint mx-auto mb-4" />
              <p className="a-muted text-lg">Yetkazib berish narxlari sozlanmagan</p>
            </div>
          ) : (
            Object.entries(groupedRates).map(([courier, rates]) => {
              const isCourierExpanded = expandedCouriers.has(courier);

              return (
                <div key={courier} className="a-card" style={{ overflow: 'hidden' }}>
                  <button
                    onClick={() => toggleCourier(courier)}
                    className="w-full flex items-center gap-3 p-6 transition-colors"
                  >
                    <ChevronRight className={`w-5 h-5 a-faint transition-transform ${
                      isCourierExpanded ? 'rotate-90' : ''
                    }`} />
                    <Truck className="w-6 h-6" style={{ color: 'var(--accent)' }} />
                    <div className="flex-1 text-left">
                      <h3 className="text-xl font-bold" style={{ color: 'var(--text)' }}>{courier}</h3>
                      <p className="text-sm a-faint">{rates.length} ta yetkazib berish narxi</p>
                    </div>
                  </button>

                  {isCourierExpanded && (
                    <div className="px-6 pb-6 grid gap-3">
                      {rates.map((rate) => (
                        <div key={rate.id} className="rounded-lg p-4 flex items-center justify-between" style={{ background: 'var(--surface-2)', border: '1px solid var(--border)' }}>
                          <div className="flex-1">
                            <div className="flex items-center gap-2 mb-2">
                              <p className="font-semibold" style={{ color: 'var(--text)' }}>{rate.state}</p>
                              <span className={`a-pill ${rate.paymentType === 'postpaid' ? 'a-pill-warn' : 'a-pill-ok'}`}>
                                {rate.paymentType === 'postpaid' ? 'Olib ketishda to\'lash' : 'Oldindan to\'lov'}
                              </span>
                            </div>
                            <div className="flex gap-6 text-sm a-muted">
                              <div>
                                <span className="font-medium">Birinchi KG:</span> {formatPrice(rate.firstKg)}
                              </div>
                              <div>
                                <span className="font-medium">Qo'shimcha KG:</span> {rate.additionalKg > 0 ? formatPrice(rate.additionalKg) : 'Qat\'iy narx'}
                              </div>
                            </div>
                          </div>
                          <div className="flex gap-2">
                            <button
                              onClick={() => handleEdit(rate)}
                              className="a-btn"
                              style={{ color: 'var(--accent)' }}
                            >
                              <Edit className="w-5 h-5" />
                            </button>
                            <button
                              onClick={() => handleDelete(rate.id)}
                              className="a-btn"
                              style={{ color: 'var(--danger)' }}
                            >
                              <Trash2 className="w-5 h-5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    );
  }
