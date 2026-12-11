import { createContext, useState, useEffect, useCallback } from 'react';
import { shippingRatesAPI } from '../services/api';
import { storefrontAPI } from '../services/storefront';
import { findPickupPointRate } from '../utils/deliveryCharge';

export const ShippingRatesContext = createContext();

export const ShippingRatesProvider = ({ children, admin = false, enabled = true }) => {
  const [shippingRates, setShippingRates] = useState([]);
  const [loading, setLoading] = useState(enabled);
  const [loadError, setLoadError] = useState(false);

  // Writes: admin RPCs (add-delivery-admin-rpcs.sql) — validated and written
  // to «Audit tarixi» in the same transaction. State updates are functional,
  // so several adds in a row (one per region) all stay in the list.

  const loadShippingRates = useCallback(async (signal) => {
    setLoading(true);
    setLoadError(false);
    try {
      const rates = admin ? await shippingRatesAPI.getAll() : await storefrontAPI.getRates(signal);
      if (!signal?.aborted) setShippingRates(rates);
    } catch (error) {
      if (!signal?.aborted) {
        console.error('Failed to load shipping rates:', error);
        setLoadError(true);
      }
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [admin]);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    loadShippingRates(controller.signal);
    return () => controller.abort();
  }, [enabled, loadShippingRates]);

  const addShippingRate = async (rateData) => {
    const newRate = await shippingRatesAPI.create(rateData);
    setShippingRates(prev => [...prev.filter(r => r.id !== newRate.id), newRate]);
    return newRate;
  };

  const updateShippingRate = async (id, rateData) => {
    const updatedRate = await shippingRatesAPI.update(id, rateData);
    setShippingRates(prev => prev.map(rate => (rate.id === id ? updatedRate : rate)));
    return updatedRate;
  };

  // → { pointsWithoutRate }
  const deleteShippingRate = async (id) => {
    const res = await shippingRatesAPI.delete(id);
    setShippingRates(prev => prev.filter(rate => rate.id !== id));
    return res;
  };

  // Get rates by courier
  const getRatesByCourier = (courier) => {
    return shippingRates.filter(rate => rate.courier === courier);
  };

  return (
    <ShippingRatesContext.Provider
      value={{
        shippingRates,
        loading,
        loadError,
        addShippingRate,
        updateShippingRate,
        deleteShippingRate,
        getRatesByCourier,
        getRate: (courier, state) => findPickupPointRate(shippingRates, courier, state),
        loadShippingRates: () => loadShippingRates()
      }}
    >
      {children}
    </ShippingRatesContext.Provider>
  );
};
