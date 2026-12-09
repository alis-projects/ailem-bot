import { supabase } from '../../lib/supabase';

// ============================================
// APP SETTINGS API
// ============================================

export const settingsAPI = {
  // Storefront settings (banners, sale banner, countdown). Customers may read
  // only these columns (secure-app-settings.sql); bonus percentages and the
  // inventory threshold are admin-only and come from getAdminSettings().
  async getSettings() {
    const { data, error } = await supabase
      .from('app_settings')
      .select('id, banners, sale_banner, sale_timer')
      .eq('id', 1)
      .single();

    // A failed read throws: callers keep what they already show (HomePage
    // keeps its cached banners). It used to return an English «Summer Sale»
    // banner and an expired timer, which the home page then cached.
    if (error) throw error;

    return {
      banners: data.banners || (data.sale_banner ? [data.sale_banner] : []),
      sale_banner: data.sale_banner,
      sale_timer: data.sale_timer
    };
  },

  // Admin: every setting (server checks admin rights: admin_get_settings).
  // Throws on refusal — the caller must not fall back to defaults and then
  // save them over the real values.
  async getAdminSettings() {
    const { data, error } = await supabase.rpc('admin_get_settings');
    if (error) throw error;
    if (data?.result !== 'ok' || !data.settings) {
      const err = new Error(`settings_${data?.result || 'failed'}`);
      err.code = data?.result || 'failed';
      throw err;
    }
    const s = data.settings;
    return {
      banners: s.banners || (s.sale_banner ? [s.sale_banner] : []),
      sale_banner: s.sale_banner,
      sale_timer: s.sale_timer,
      bonus_config: s.bonus_config || null,
      inventory: s.inventory || null
    };
  },

  // Admin: change settings on the server (admin_update_settings: admin check,
  // validation, audit row in the same transaction). Returns the saved row.
  async _adminUpdate(changes) {
    const { data, error } = await supabase.rpc('admin_update_settings', { p_changes: changes });
    if (error) throw error;
    if (data?.result !== 'ok') {
      const err = new Error(`settings_${data?.result || 'failed'}${data?.field ? `:${data.field}` : ''}`);
      err.code = data?.result || 'failed';
      err.field = data?.field || null;
      throw err;
    }
    return data.settings;
  },

  // Update bonus configuration ({ purchaseBonus, referralCommission }, 0..100)
  async updateBonusConfig(bonusConfig) {
    return (await this._adminUpdate({ bonus_config: bonusConfig })).bonus_config;
  },

  // Update inventory settings ({ low_stock_threshold })
  async updateInventorySettings(inventorySettings) {
    return (await this._adminUpdate({ inventory: inventorySettings })).inventory;
  }
};
