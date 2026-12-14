import { jsonNum } from './referralRate';
import { bannerButtonUrl } from '../utils/bannerButton';

export async function readPublicSettings(supabase) {
  const { data, error } = await supabase.from('app_settings')
    .select('banners, sale_banner, sale_timer, bonus_config').eq('id', 1).maybeSingle();
  if (error) throw error;

  const banners = Array.isArray(data?.banners) ? data.banners : [data?.sale_banner];
  const timer = data?.sale_timer;
  return {
    banners: banners.filter(banner => banner?.enabled === true).map(banner => {
      const buttonLabel = typeof banner.buttonLabel === 'string' ? banner.buttonLabel.trim() : '';
      const buttonUrl = buttonLabel && buttonLabel.length <= 30 ? bannerButtonUrl(banner.buttonUrl) : null;
      return {
        title: typeof banner.title === 'string' ? banner.title : '',
        subtitle: typeof banner.subtitle === 'string' ? banner.subtitle : '',
        imageUrl: typeof banner.imageUrl === 'string' ? banner.imageUrl : null,
        enabled: true,
        ...(buttonUrl ? { buttonLabel, buttonUrl } : {})
      };
    }),
    saleTimer: timer?.enabled === true && typeof timer.endDate === 'string'
      ? { enabled: true, endDate: timer.endDate } : null,
    // Match payment_internal.fulfill_order, including an explicitly saved 0.
    purchaseBonusPercent: jsonNum(data?.bonus_config?.purchaseBonus) ?? 1
  };
}

export async function readPublicPoints(supabase) {
  // Older schemas omit is_active. Inspect it if present, then allowlist the response.
  const { data, error } = await supabase.from('pickup_points').select('*')
    .eq('active', true).order('courier_service').order('city').order('id');
  if (error) throw error;
  return {
    points: data.filter(point => point.active === true && point.is_active !== false).map(point => ({
      id: point.id,
      name: point.name ?? null,
      courierService: point.courier_service ?? null,
      state: point.state ?? null,
      city: point.city ?? null,
      address: point.address ?? null,
      workingHours: point.working_hours ?? null,
      phone: point.phone ?? null
    }))
  };
}

export async function readPublicRates(supabase) {
  const { data, error } = await supabase.from('shipping_rates')
    .select('id, courier, state, first_kg, additional_kg, payment_type')
    .order('courier').order('state').order('id');
  if (error) throw error;
  return {
    rates: data.map(rate => ({
      id: rate.id,
      courier: rate.courier,
      state: rate.state,
      firstKg: rate.first_kg,
      additionalKg: rate.additional_kg,
      paymentType: rate.payment_type === 'postpaid' ? 'postpaid' : 'prepaid'
    }))
  };
}
