import { useEffect, useMemo, useState } from 'react';
import CustomDropdown from '../common/CustomDropdown';
import { formatPrice } from '../../utils/helpers';
import { BTS_ESTIMATE_LABEL, BTS_ESTIMATE_NOTE, BTS_UNAVAILABLE_MESSAGE } from '../../utils/deliveryCharge';

// BTS at checkout: region / city from BTS's own directory and an ESTIMATE of
// the delivery price from the Ailem server (/api/delivery/bts). The estimate
// is only information — the order total never includes it, and when it cannot
// be obtained the buyer is told so (never «0» or «Bepul»).
// onCityChange({ regionName, cityName, cityCode } | null)

const itemsOf = (cartItems) => (cartItems || []).map(item => ({
  productId: item.id,
  ...(item.variantId ? { variantId: item.variantId } : {}),
  color: item.selectedColor || null,
  size: item.selectedSize || null,
  quantity: item.quantity
}));

export default function BtsEstimate({ cartItems, onCityChange, fetchImpl = (...a) => fetch(...a) }) {
  const [regions, setRegions] = useState(null);   // null = loading, [] after failure
  const [regionName, setRegionName] = useState('');
  const [cities, setCities] = useState([]);
  const [cityName, setCityName] = useState('');
  const [estimate, setEstimate] = useState({ state: 'idle' }); // idle | loading | ok | unavailable
  const [dirFailed, setDirFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    fetchImpl('/api/delivery/bts', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then(j => { if (alive) setRegions(Array.isArray(j.regions) ? j.regions : []); })
      .catch(() => { if (alive) { setRegions([]); setDirFailed(true); } });
    return () => { alive = false; };
  }, []);

  const region = regions?.find(r => r.name === regionName) || null;
  useEffect(() => {
    setCities([]); setCityName(''); onCityChange?.(null);
    if (!region) return undefined;
    let alive = true;
    fetchImpl(`/api/delivery/bts?regionCode=${encodeURIComponent(region.code)}`, { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then(j => { if (alive) setCities(Array.isArray(j.cities) ? j.cities : []); })
      .catch(() => { if (alive) { setCities([]); setEstimate({ state: 'unavailable' }); } });
    return () => { alive = false; };
  }, [region?.code]);

  const city = cities.find(c => c.name === cityName) || null;
  const items = useMemo(() => itemsOf(cartItems), [cartItems]);
  const itemsKey = JSON.stringify(items);
  useEffect(() => {
    if (!city) { setEstimate({ state: 'idle' }); return undefined; }
    onCityChange?.({ regionName: region?.name || '', cityName: city.name, cityCode: city.code });
    let alive = true;
    setEstimate({ state: 'loading' });
    fetchImpl('/api/delivery/bts', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items, receiverCityCode: city.code })
    })
      .then(async r => {
        const j = await r.json().catch(() => ({}));
        const e = j?.estimate;
        const ok = r.ok && e && ((Number(e.branch) > 0) || (Number(e.courier) > 0));
        if (alive) setEstimate(ok ? { state: 'ok', branch: Number(e.branch) > 0 ? Number(e.branch) : null, courier: Number(e.courier) > 0 ? Number(e.courier) : null } : { state: 'unavailable' });
      })
      .catch(() => { if (alive) setEstimate({ state: 'unavailable' }); });
    return () => { alive = false; };
  }, [city?.code, itemsKey]);

  if (dirFailed) {
    return <p className="text-sm text-gray-600" data-bts-estimate="unavailable">{BTS_UNAVAILABLE_MESSAGE}</p>;
  }

  return (
    <div className="space-y-3" data-bts-estimate-block>
      <div>
        <label className="block text-sm font-semibold text-gray-700 mb-2">Viloyat (taxminiy narx uchun)</label>
        <CustomDropdown
          value={regionName}
          onChange={setRegionName}
          options={(regions || []).map(r => r.name)}
          placeholder={regions === null ? 'Yuklanmoqda...' : '-- Viloyatni tanlang --'}
        />
      </div>
      {region && (
        <div>
          <label className="block text-sm font-semibold text-gray-700 mb-2">Shahar / tuman</label>
          <CustomDropdown
            value={cityName}
            onChange={setCityName}
            options={cities.map(c => c.name)}
            placeholder="-- Shaharni tanlang --"
          />
        </div>
      )}
      {estimate.state === 'loading' && <p className="text-sm text-gray-500" data-bts-estimate="loading">Narx hisoblanmoqda...</p>}
      {estimate.state === 'ok' && (
        <div className="bg-gray-50 border border-gray-200 rounded-lg p-3 text-sm" data-bts-estimate="ok">
          {estimate.branch && <p className="font-medium text-gray-800">{BTS_ESTIMATE_LABEL} (BTS filialigacha): ~{formatPrice(estimate.branch)}</p>}
          {estimate.courier && <p className="font-medium text-gray-800">{BTS_ESTIMATE_LABEL} (kuryer bilan): ~{formatPrice(estimate.courier)}</p>}
          <p className="text-xs text-gray-500 mt-1">{BTS_ESTIMATE_NOTE}</p>
        </div>
      )}
      {estimate.state === 'unavailable' && <p className="text-sm text-gray-600" data-bts-estimate="unavailable">{BTS_UNAVAILABLE_MESSAGE}</p>}
    </div>
  );
}
