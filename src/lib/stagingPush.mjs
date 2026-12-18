const localHosts = new Set(['localhost', '127.0.0.1', '[::1]', 'host.docker.internal']);

export function stagingPushEnabled(env = process.env) {
  if (env.AILEM_STAGING_PUSH !== '1') return false;
  try {
    const url = new URL(env.NEXT_PUBLIC_SUPABASE_URL);
    return localHosts.has(url.hostname) &&
      ['http:', 'https:'].includes(url.protocol) &&
      url.origin === new URL(env.AILEM_STAGING_PUSH_DB_URL).origin;
  } catch {
    return false;
  }
}

export const pushPreferenceFields = {
  order: 'orders_since',
  chat: 'orders_since',
  review: 'reviews_since',
  new_product: 'marketing_since',
  sale: 'marketing_since',
  stock_alert: 'stock_since'
};

const titles = {
  order: 'Buyurtma holati yangilandi',
  chat: 'Yordam xizmatidan yangi javob',
  review: 'Xaridingiz haqida sharh qoldiring',
  new_product: 'Ailem’da yangi mahsulot',
  sale: 'Ailem’da yangi aksiya',
  stock_alert: 'Mahsulot yana omborda'
};

export function pushMessage(job, ttlSeconds, now = Date.now()) {
  const tag = job.notice_id;
  const ttl = Math.min(ttlSeconds, 86400);
  return {
    fid: job.fid,
    notification: { title: titles[job.kind], body: 'Bildirishnomani ko‘rish uchun Ailem’ni oching.' },
    data: { noticeId: tag },
    android: { priority: 'HIGH', ttl: `${ttl}s`, notification: { tag } },
    apns: {
      headers: {
        'apns-push-type': 'alert', 'apns-priority': '10', 'apns-collapse-id': tag,
        'apns-expiration': String(Math.floor(now / 1000) + ttl)
      },
      payload: { aps: { sound: 'default' } }
    }
  };
}
