import { useEffect, useMemo, useState } from 'react';
import { ordersAPI } from '../services/api';
import { calculateAnalytics } from '../utils/analytics';

export function useAdminAnalytics(orders, users, products, { lowStockThreshold, includeBonus = false } = {}) {
  const [loaded, setLoaded] = useState(null);
  const [failed, setFailed] = useState(null);

  useEffect(() => {
    let cancelled = false;
    Promise.resolve().then(() => ordersAPI.getAnalyticsEvidence({ includeBonus }))
      .then(evidence => {
        if (!cancelled) {
          setLoaded({ orders, evidence });
          setFailed(null);
        }
      })
      .catch(error => {
        if (!cancelled) {
          console.error('Failed to load analytics evidence:', error);
          setFailed(orders);
        }
      });
    return () => { cancelled = true; };
  }, [orders, includeBonus]);

  const analytics = useMemo(() => calculateAnalytics(orders, users, products, {
    lowStockThreshold, ...loaded?.evidence
  }), [orders, users, products, lowStockThreshold, loaded]);
  return { analytics, loading: loaded?.orders !== orders && failed !== orders, error: failed === orders };
}
