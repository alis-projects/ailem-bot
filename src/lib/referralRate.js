// The referral commission rate the server applies to new orders — the same
// rule as payment_internal.fulfill_order (fix-bonus-zero-percent.sql):
//   COALESCE(payment_internal.json_num(bonus_config -> 'referralCommission'), 3)
// A saved 0 means the commission is switched off; the default 3 applies only
// when the value is missing or not a number.

const DEFAULT_REFERRAL_COMMISSION = 3;

// payment_internal.json_num: a JSON number, or a string of digits with an
// optional fraction (up to 12 + 12 digits, surrounding spaces allowed)
export function jsonNum(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && /^\s*-?\d{1,12}(\.\d{1,12})?\s*$/.test(v)) return Number(v.trim());
  return null;
}

export function appliedReferralRate(bonusConfig) {
  const n = bonusConfig && typeof bonusConfig === 'object' ? jsonNum(bonusConfig.referralCommission) : null;
  return n ?? DEFAULT_REFERRAL_COMMISSION;
}

export async function readAppliedReferralRate(supabase) {
  const { data, error } = await supabase.from('app_settings')
    .select('bonus_config').eq('id', 1).maybeSingle();
  if (error) throw error;
  return appliedReferralRate(data?.bonus_config ?? null);
}
