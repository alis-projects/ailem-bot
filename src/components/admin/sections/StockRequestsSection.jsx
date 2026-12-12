import React, { useContext, useEffect, useEffectEvent, useMemo, useState } from 'react';
import { AlertCircle, RotateCw } from 'lucide-react';
import { supabase } from '../../../lib/supabase';
import { CatalogContext } from '../../../context/CatalogContext';
import { useToast } from '../../../context/ToastContext';
import { formatPrice } from '../../../utils/helpers';

const StockRequestsSection = () => {
  const { products, loading: catalogLoading, error: catalogError } = useContext(CatalogContext);
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [expandedProduct, setExpandedProduct] = useState(null);
  const toast = useToast();
  const showLoadError = useEffectEvent(() => toast.error("Zaxira so'rovlarini yuklashda xatolik"));

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);

    async function loadRequests() {
      try {
        // The admin catalog already has product metadata. Keep this query
        // independent of the browser's column privileges on products.
        const { data, error } = await supabase
          .from('stock_notifications')
          .select('id, product_id, variant_color, variant_size, created_at, users:user_id (name, phone, telegram_id)')
          .eq('notified', false)
          .order('created_at', { ascending: false })
          .abortSignal(controller.signal);

        if (error) throw error;
        if (!cancelled) setRequests(data || []);
      } catch (error) {
        if (cancelled) return;
        console.error('Error fetching stock requests:', error);
        if (!error.message?.includes('does not exist')) {
          showLoadError();
        }
      } finally {
        clearTimeout(timeout);
        if (!cancelled) setLoading(false);
      }
    }

    loadRequests();
    return () => {
      cancelled = true;
      clearTimeout(timeout);
      controller.abort();
    };
  }, []);

  const stockRequests = useMemo(() => {
    const productsById = new Map(products.map(product => [product.id, product]));
    const grouped = new Map();
    for (const request of requests) {
      const product = productsById.get(request.product_id);
      if (!product) continue;
      if (!grouped.has(product.id)) grouped.set(product.id, { product, requests: [] });
      grouped.get(product.id).requests.push(request);
    }
    return [...grouped.values()];
  }, [products, requests]);

  if (loading || (catalogLoading && requests.length > 0 && products.length === 0)) {
    return (
      <div className="flex items-center justify-center py-12">
        <RotateCw className="w-8 h-8 animate-spin" style={{ color: 'var(--accent)' }} />
      </div>
    );
  }

  if (catalogError && requests.length > 0 && stockRequests.length === 0) {
    return <p role="alert" className="a-card p-8 text-center">Zaxira so'rovlarining mahsulotlarini yuklab bo'lmadi.</p>;
  }

  if (stockRequests.length === 0) {
    return (
      <div className="a-card p-8 text-center">
        <AlertCircle className="w-16 h-16 mx-auto mb-4" style={{ color: 'var(--text-3)' }} />
        <h3 className="a-muted" style={{ fontSize: 16, fontWeight: 650, marginBottom: 8 }}>Zaxira so'rovlari yo'q</h3>
        <p className="a-faint">
          Hozircha tugagan mahsulotlarni kutayotgan mijozlar yo'q.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="rounded-lg p-6 text-white" style={{ background: 'linear-gradient(to right, var(--accent), var(--warn))' }}>
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-2xl font-bold mb-1">
              {stockRequests.reduce((sum, item) => sum + item.requests.length, 0)} ta kutayotgan mijoz
            </h3>
            <p className="text-white/90">
              {stockRequests.length} ta mahsulotda kutilayotgan so'rov bor
            </p>
          </div>
          <AlertCircle className="w-16 h-16 text-white/30" />
        </div>
      </div>

      <div className="a-card">
        <div className="overflow-x-auto">
          <table className="a-table">
            <thead>
              <tr>
                <th>Mahsulot</th>
                <th>Kutmoqda</th>
                <th>Narxi</th>
                <th>Amallar</th>
              </tr>
            </thead>
            <tbody>
              {stockRequests.map((item) => (
                <React.Fragment key={item.product.id}>
                  <tr>
                    <td>
                      <div className="flex items-center">
                        {item.product.image && (
                          <img
                            src={item.product.image}
                            alt={item.product.name}
                            className="w-12 h-12 rounded object-cover mr-3"
                          />
                        )}
                        <div>
                          <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--text)' }}>{item.product.name}</div>
                          <div className="a-faint" style={{ fontSize: 12 }}>ID: {item.product.id.slice(0, 8)}</div>
                        </div>
                      </div>
                    </td>
                    <td>
                      <span className="a-pill a-pill-danger">
                        {item.requests.length} ta mijoz
                      </span>
                    </td>
                    <td className="a-num" style={{ color: 'var(--text)' }}>
                      {formatPrice(item.product.price)}
                    </td>
                    <td>
                      <button
                        onClick={() => setExpandedProduct(expandedProduct === item.product.id ? null : item.product.id)}
                        style={{ color: 'var(--accent)', fontWeight: 500, fontSize: 13 }}
                      >
                        {expandedProduct === item.product.id ? 'Mijozlarni yashirish' : 'Mijozlarni ko\'rish'}
                      </button>
                    </td>
                  </tr>
                  {expandedProduct === item.product.id && (
                    <tr>
                      <td colSpan="4" style={{ background: 'var(--surface-2)' }}>
                        <div className="space-y-2">
                          <h4 style={{ fontWeight: 600, color: 'var(--text)', marginBottom: 12 }}>Kutayotgan mijozlar:</h4>
                          {item.requests.map((request) => (
                            <div key={request.id} className="flex items-center justify-between p-3 rounded" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
                              <div className="flex-1">
                                <div style={{ fontWeight: 500, color: 'var(--text)' }}>{request.users?.name || 'Noma\'lum'}</div>
                                <div className="a-muted" style={{ fontSize: 13 }}>{request.users?.phone || 'Telefon yo\'q'}</div>
                                {request.variant_color && (
                                  <div className="a-faint" style={{ fontSize: 12, marginTop: 4 }}>
                                    Variant: {request.variant_color}
                                    {request.variant_size && ` / ${request.variant_size}`}
                                  </div>
                                )}
                                <div className="a-faint" style={{ fontSize: 12, marginTop: 4 }}>
                                  So'ralgan: {new Date(request.created_at).toLocaleDateString('uz-UZ')}
                                </div>
                              </div>
                              <div className="a-faint" style={{ fontSize: 12 }}>
                                Telegram: {request.users?.telegram_id || "ko'rsatilmagan"}
                              </div>
                            </div>
                          ))}
                        </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="rounded-lg p-4" style={{ background: 'var(--info-weak)', border: '1px solid var(--info)' }}>
        <div className="flex">
          <AlertCircle className="w-5 h-5 mr-3 flex-shrink-0 mt-0.5" style={{ color: 'var(--info)' }} />
          <div className="a-muted" style={{ fontSize: 13 }}>
            <p style={{ fontWeight: 600, marginBottom: 4 }}>Qanday ishlaydi:</p>
            <ul className="list-disc list-inside space-y-1">
              <li>Bu ro&apos;yxatda avval saqlangan so&apos;rovlar ko&apos;rsatiladi. Mahsulot sahifasidan yangi so&apos;rov yuborib bo&apos;lmaydi.</li>
              <li>Zaxira to&apos;ldirilganda mijozlarga xabar yuborilmaydi.</li>
              <li>Qaysi mahsulotni birinchi zaxiraga qo'shishni belgilash uchun ushbu ro'yxatdan foydalaning</li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
};

export default StockRequestsSection;
