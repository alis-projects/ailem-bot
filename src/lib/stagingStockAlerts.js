export function stagingStockAlertsEnabled(env = process.env) {
  return env.AILEM_STAGING_STOCK_ALERTS === '1' &&
    env.NEXT_PUBLIC_SUPABASE_URL === 'http://127.0.0.1:55721';
}
