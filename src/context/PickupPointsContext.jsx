import { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { pickupPointsAPI } from '../services/api';
import { AdminSessionContext } from './AdminSessionContext';

export const PickupPointsContext = createContext();

export const PickupPointsProvider = ({ children }) => {
  const adminId = useContext(AdminSessionContext)?.adminId;
  const [pickupPoints, setPickupPoints] = useState([]);
  const [loading, setLoading] = useState(true);

  // Writes: admin RPCs (add-delivery-admin-rpcs.sql) — validated and written
  // to «Audit tarixi» in the same transaction. State updates are functional.

  useEffect(() => {
    let cancelled = false;

    async function loadPickupPoints() {
      setLoading(true);
      try {
        const data = adminId ? await pickupPointsAPI.getAllIncludingInactive() : await pickupPointsAPI.getAll();
        if (!cancelled) setPickupPoints(data);
      } catch (err) {
        console.error('Failed to load pickup points:', err);
        if (!cancelled) setPickupPoints([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    if (!adminId) setPickupPoints(previous => previous.filter(point => point.active));
    loadPickupPoints();
    return () => { cancelled = true; };
  }, [adminId]);

  // → the saved point (with hasRate)
  const addPickupPoint = async (pickupPoint) => {
    const saved = await pickupPointsAPI.create({ ...pickupPoint, active: true });
    setPickupPoints(prev => [...prev, saved]);
    return saved;
  };

  const updatePickupPoint = async (id, updatedData) => {
    const saved = await pickupPointsAPI.update(id, updatedData);
    setPickupPoints(prev => prev.map(point => (point.id === id ? saved : point)));
    return saved;
  };

  const deletePickupPoint = async (id) => {
    await pickupPointsAPI.delete(id);
    setPickupPoints(prev => prev.filter(point => point.id !== id));
  };

  const togglePickupPointStatus = async (id) => {
    const point = pickupPoints.find(p => p.id === id);
    if (!point) return null;
    return updatePickupPoint(id, { active: !point.active });
  };

  // copy of a point (same fields), switched on; the admin then edits the copy
  const duplicatePickupPoint = async (id) => {
    const point = pickupPoints.find(p => p.id === id);
    if (!point) return null;
    const { id: _id, hasRate: _h, active: _a, ...data } = point;
    return addPickupPoint(data);
  };

  // Get unique courier services
  const getCourierServices = useCallback(() => {
    return [...new Set(pickupPoints.filter(point => point.active).map(point => point.courierService))].sort();
  }, [pickupPoints]);

  // Get states by courier service (all in Uzbek now)
  const getStatesByCourier = useCallback((courierService) => {
    return [...new Set(
      pickupPoints
        .filter(point =>
          point.courierService === courierService &&
          point.active
        )
        .map(point => point.state)
    )].sort();
  }, [pickupPoints]);

  // Get cities by courier and state (all in Uzbek now)
  const getCitiesByCourierAndState = useCallback((courierService, state) => {
    return [...new Set(
      pickupPoints
        .filter(point =>
          point.courierService === courierService &&
          point.state === state &&
          point.active
        )
        .map(point => point.city)
    )].sort();
  }, [pickupPoints]);

  // Get pickup points by courier, state, and city (all in Uzbek now)
  const getPickupPointsByCourierStateCity = useCallback((courierService, state, city) => {
    return pickupPoints.filter(point =>
      point.courierService === courierService &&
      point.state === state &&
      point.city === city &&
      point.active
    );
  }, [pickupPoints]);

  return (
    <PickupPointsContext.Provider
      value={{
        pickupPoints,
        loading,
        addPickupPoint,
        updatePickupPoint,
        deletePickupPoint,
        togglePickupPointStatus,
        duplicatePickupPoint,
        getCourierServices,
        getStatesByCourier,
        getCitiesByCourierAndState,
        getPickupPointsByCourierStateCity
      }}
    >
      {children}
    </PickupPointsContext.Provider>
  );
};
