// Admin API client — the /api/admin/* routes write with the service role
// after checking that the caller's Supabase session is an admin's.
import { supabase } from '../lib/supabase';

async function apiCall(endpoint, options = {}) {
  const url = `/api${endpoint}`;
  const { data } = await supabase.auth.getSession();
  const accessToken = data?.session?.access_token;
  if (!accessToken) throw new Error('Admin session required');

  const response = await fetch(url, {
    ...options,
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
      ...options.headers
    }
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Request failed' }));
    throw new Error(error.error || `HTTP ${response.status}`);
  }

  return response.json();
}

// Pickup Points API
export const adminPickupPointsAPI = {
  async getAll() {
    return apiCall('/admin/pickup-points');
  },

  async create(data) {
    return apiCall('/admin/pickup-points', {
      method: 'POST',
      body: JSON.stringify(data)
    });
  },

  async update(id, data) {
    return apiCall(`/admin/pickup-points?id=${id}`, {
      method: 'PUT',
      body: JSON.stringify(data)
    });
  },

  async delete(id) {
    return apiCall(`/admin/pickup-points?id=${id}`, {
      method: 'DELETE'
    });
  }
};

// Shipping Rates API
export const adminShippingRatesAPI = {
  async getAll() {
    return apiCall('/admin/shipping-rates');
  },

  async create(data) {
    return apiCall('/admin/shipping-rates', {
      method: 'POST',
      body: JSON.stringify(data)
    });
  },

  async update(id, data) {
    return apiCall(`/admin/shipping-rates?id=${id}`, {
      method: 'PUT',
      body: JSON.stringify(data)
    });
  },

  async delete(id) {
    return apiCall(`/admin/shipping-rates?id=${id}`, {
      method: 'DELETE'
    });
  }
};
