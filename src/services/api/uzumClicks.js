import { supabase } from '../../lib/supabase';
import { fetchAllRows } from './shared';

// UZUM click analytics
export const uzumClicksAPI = {
  async track(productId) {
    try {
      await fetch('/api/uzum-click', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId }),
        keepalive: true,
      });
    } catch {
      // Analytics is best-effort and must not interrupt the marketplace link.
    }
  },

  async getStats() {
    // admin only (secure-uzum-clicks.sql); every page, not the first 1000
    const data = await fetchAllRows(() => supabase.from('uzum_clicks').select('product_id, clicked_at').order('id'));

    // Aggregate by product
    const stats = {};
    (data || []).forEach(click => {
      if (!stats[click.product_id]) {
        stats[click.product_id] = { count: 0, lastClicked: click.clicked_at };
      }
      stats[click.product_id].count++;
      if (click.clicked_at > stats[click.product_id].lastClicked) {
        stats[click.product_id].lastClicked = click.clicked_at;
      }
    });
    return stats;
  }
};
