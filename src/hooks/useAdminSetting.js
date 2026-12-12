import { useCallback, useEffect, useRef, useState } from 'react';
import { settingsAPI } from '../services/api';
import { DEFAULT_LOW_STOCK_THRESHOLD } from '../utils/inventory';
import { saveToLocalStorage } from '../utils/helpers';

const bonusConfig = (value) => ({
  purchaseBonus: Number(value?.purchaseBonus),
  referralCommission: Number(value?.referralCommission)
});

const SETTINGS = {
  bonus_config: {
    timeoutMessage: 'Request timeout',
    loadError: "Bonus sozlamalarini yuklab bo'lmadi",
    read(row) {
      const value = bonusConfig(row?.bonus_config);
      if (!Number.isFinite(value.purchaseBonus) || !Number.isFinite(value.referralCommission)) {
        throw new Error('bonus_config missing');
      }
      return value;
    },
    async write(next) {
      const result = await settingsAPI.updateBonusConfig(next);
      return bonusConfig({
        purchaseBonus: result?.purchaseBonus ?? next.purchaseBonus,
        referralCommission: result?.referralCommission ?? next.referralCommission
      });
    },
    cache(value) {
      saveToLocalStorage('bonusConfig', value);
    }
  },
  inventory: {
    timeoutMessage: "so'rov vaqti tugadi",
    read(row) {
      const raw = row?.inventory?.low_stock_threshold;
      const value = raw == null || String(raw).trim() === '' ? NaN : Number(raw);
      return Number.isInteger(value) && value >= 0 && value <= 1000 ? value : DEFAULT_LOW_STOCK_THRESHOLD;
    },
    async write(value) {
      await settingsAPI.updateInventorySettings({ low_stock_threshold: value });
      return value;
    }
  },
  promotions: {
    read(row) {
      return {
        banners: row.banners || (row.sale_banner ? [row.sale_banner] : []),
        saleTimer: row.sale_timer && typeof row.sale_timer === 'object' ? row.sale_timer : { endDate: '', enabled: false }
      };
    },
    async write(value) {
      // Keep both changes in the same audited update.
      await settingsAPI._adminUpdate({ banners: value.banners, sale_timer: value.saleTimer });
      return value;
    }
  }
};

async function readAdminSettings(timeoutMessage) {
  const read = settingsAPI.getAdminSettings();
  if (!timeoutMessage) return read;

  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(timeoutMessage)), 10000);
  });
  return Promise.race([read, timeout]).finally(() => clearTimeout(timer));
}

// Each form owns its draft; the hook tracks the last confirmed server value.
export function useAdminSetting(key, initializeDraft) {
  const setting = SETTINGS[key];
  const [saved, setSaved] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [saving, setSaving] = useState(false);
  const request = useRef(0);

  const load = useCallback(() => {
    const currentRequest = ++request.current;
    return readAdminSettings(setting.timeoutMessage)
      .then(row => {
        if (currentRequest !== request.current) return;
        const value = setting.read(row);
        setting.cache?.(value);
        setSaved(value);
        initializeDraft?.(value);
      })
      .catch(error => {
        if (currentRequest !== request.current) return;
        console.error(`Failed to load admin setting ${key}:`, error);
        setLoadError(setting.loadError || error?.message || 'xatolik');
      })
      .finally(() => {
        if (currentRequest === request.current) setLoading(false);
      });
  }, [initializeDraft, key, setting]);

  useEffect(() => {
    load();
    return () => { request.current += 1; };
  }, [load]);

  const reload = () => {
    setLoading(true);
    setLoadError(null);
    return load();
  };

  const save = async (value) => {
    setSaving(true);
    try {
      const stored = await setting.write(value);
      setting.cache?.(stored);
      setSaved(stored);
      return stored;
    } finally {
      setSaving(false);
    }
  };

  return { saved, loading, loadError, saving, reload, save };
}
